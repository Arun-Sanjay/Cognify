// What free practice and reviews share (decisions 6 and 8): one item on
// screen as a LearningAttempt, from first look to the worked solution.
//
// - Items: the skill's gradable items, freshest first (never seen, then the
//   longest ago, never one shown earlier this session unless nothing else
//   is left), then nearest the difficulty the moment calls for.
// - Grading is code only (gradeAnswer.ts). An unreadable or ungradable
//   answer records nothing and the student can try again; a graded one is
//   one evidence row. The attempt is over when right, after "I don't know",
//   or after its last try, and only then does the worked solution go out.
// - Mastery credit (plan §5 rule 12): `hintsUsed` is the highest hint level
//   given; a try after a wrong answer counts as aided too (at least 1),
//   because "Not quite" is help, as in the tutor engine. Otherwise two tries
//   at one item would earn two unaided attempts.
// - Instruction: a hint, a wrong answer's feedback, or the worked solution
//   after a miss teaches the skill, so the student's next attempt at it
//   "follows instruction" and the learner model applies its learning step
//   (learnerTypes.ts `afterInstruction`).
// - The hint ladder follows plan §5 rule 7 ("the final answer never comes
//   before an attempt plus levels 1–2"), as the tutor's hintLadder.ts
//   mayRevealAnswer does: before a graded try, only the idea and the first
//   step, and neither when it states the answer (`hintLevelAllowed`); after
//   one, the rest, in order. A review has one try, so it never shows the
//   worked solution before its answer.
// - The worked solution ends the attempt (rule 10: showing the answer never
//   ends the loop): no graded try is left to copy it into, so a copied
//   answer can't count toward mastery, and free practice puts a question
//   like it up next (practiceCommands.ts, "your turn").

import { randomUUID } from "node:crypto";
import type { CompiledItem } from "../graph/compileGraph.js";
import { compareStrings } from "../learner/graphView.js";
import type { RecordAttemptResult } from "../learner/learnerModel.js";
import type { SkillMasterySnapshot } from "../learner/learnerTypes.js";
import { answerFeedbackFrom, gradeAnswer, type GradedAnswer } from "./gradeAnswer.js";
import { hintGivesAnswerAway, practiceHint, practiceHintLevels, presentItem } from "./itemPresentation.js";
import {
  activitySessionFor,
  learningCommandState,
  rememberAttempt,
  type AttemptPhase,
  type OpenAttempt,
  type PracticeMemory,
  type ReviewMemory,
} from "./learningCommandState.js";
import type { LearningCommandContext } from "./learningCommands.js";
import {
  LearningCommandError,
  type AnswerFeedback,
  type AttemptMode,
  type ItemHint,
  type LearnerAnswer,
  type LearningAttempt,
  type ReviewCardInfo,
  type SkillStateChange,
} from "./learningProtocol.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";
import { isMasteredStatus } from "./learnerViews.js";
import { misconceptionPatterns } from "./misconceptionPatterns.js";
import { validTime } from "./placementCommands.js";

export const attemptWords = {
  expired: "That question has expired. Here's a fresh one.",
  finished: "That question is already done.",
  noMoreHints: "There are no more hints for this one.",
  hintsOff: "This one is a quick check on your own, so hints are off.",
  tryFirst: "Have a go first: more help comes after a try.",
} as const;

// MARK: Choosing an item

/** When each of the student's items was last answered (milliseconds), from the evidence log. */
export function lastAnsweredAt(runtime: LearningRuntime, studentId: string): Map<string, number> {
  const latest = new Map<string, number>();
  for (const evidence of runtime.store.listEvidence(studentId)) latest.set(evidence.itemId, Date.parse(evidence.recordedAt));
  return latest;
}

/**
 * The freshest item (never answered, then answered longest ago; one shown in
 * this session only when nothing else is left), nearest `targetDifficulty`.
 */
export function chooseFreshItem(input: {
  items: readonly CompiledItem[];
  lastAnsweredAt: ReadonlyMap<string, number>;
  shownThisSession: ReadonlySet<string>;
  targetDifficulty: number;
  /** Asked before the rest while one hasn't been shown this session (questions that check a mix-up). */
  preferredItemIds?: ReadonlySet<string>;
  /** Never these (the item just shown). */
  excludedItemIds?: ReadonlySet<string>;
}): CompiledItem | undefined {
  const candidates = input.items.filter((item) => !input.excludedItemIds?.has(item.id));
  const pool = candidates.length > 0 ? candidates : [...input.items];
  const freshness = (item: CompiledItem) => (input.shownThisSession.has(item.id) ? 2 : input.lastAnsweredAt.has(item.id) ? 1 : 0);
  const isPreferred = (item: CompiledItem) => Number(input.preferredItemIds?.has(item.id) === true && !input.shownThisSession.has(item.id));
  return [...pool].sort(
    (first, second) =>
      isPreferred(second) - isPreferred(first) ||
      freshness(first) - freshness(second) ||
      (input.lastAnsweredAt.get(first.id) ?? 0) - (input.lastAnsweredAt.get(second.id) ?? 0) ||
      Math.abs(first.difficulty - input.targetDifficulty) - Math.abs(second.difficulty - input.targetDifficulty) ||
      first.difficulty - second.difficulty ||
      compareStrings(first.id, second.id),
  )[0];
}

/** Easier items for a shaky skill, harder ones once it's nearly known (difficulty 1–3). */
export function practiceDifficultyFor(probability: number | undefined): number {
  if (probability === undefined || probability < 0.4) return 1;
  return probability < 0.75 ? 2 : 3;
}

// MARK: Attempts

/**
 * Whether the hint at `level` may be given now (plan §5 rule 7, the tutor's
 * `mayRevealAnswer`): after a graded try, any rung (the ladder climbs one
 * rung at a time, so 1 and 2 come before the worked solution); before one,
 * only the idea and the first step, and not even those when they state the
 * answer. "I don't know" ends the attempt, and an unreadable answer isn't a
 * try, so neither opens the ladder.
 */
export function hintLevelAllowed(graph: LearningGraph, attempt: OpenAttempt, level: number): boolean {
  if (attempt.triesUsed >= 1) return true;
  if (level > 2) return false;
  const hint = practiceHint(attempt.item, graph.skill(attempt.skillId), level);
  return hint !== null && !hintGivesAnswerAway(attempt.item, hint);
}

/** The next rung of the ladder, and whether it may be given yet. */
function nextHintRung(graph: LearningGraph, attempt: OpenAttempt): { level: number; allowed: boolean } | null {
  if (attempt.finished || !attempt.hintsAllowed) return null;
  const highestGiven = Math.max(0, ...attempt.hintsGiven.map((hint) => hint.level));
  const level = practiceHintLevels(attempt.item).find((candidate) => candidate > highestGiven);
  return level === undefined ? null : { level, allowed: hintLevelAllowed(graph, attempt, level) };
}

export function attemptView(graph: LearningGraph, attempt: OpenAttempt): LearningAttempt {
  const presented = presentItem(attempt.item);
  const skill = graph.skill(attempt.skillId);
  const rung = nextHintRung(graph, attempt);
  const nextHintLevel = rung?.allowed ? rung.level : null;
  // A rung held back until a try only comes if a wrong try would leave the attempt open.
  const moreHintsAfterTry = rung !== null && !rung.allowed && attempt.maximumTries - attempt.triesUsed >= 2;
  return {
    attemptId: attempt.attemptId,
    mode: attempt.mode,
    item: presented,
    skill: {
      skillId: attempt.skillId,
      name: skill?.name ?? attempt.skillId,
      gradeLabel: skill?.gradeLabel ?? "",
      clusterName: skill ? (graph.cluster(skill.cluster)?.name ?? null) : null,
    },
    detail: attempt.detail,
    triesUsed: attempt.triesUsed,
    maximumTries: attempt.maximumTries,
    hintsGiven: attempt.hintsGiven.map((hint) => ({ ...hint })),
    nextHintLevel,
    moreHintsAfterTry,
    finished: attempt.finished,
    review: attempt.review,
    startedAt: attempt.startedAt,
  };
}

/** Puts an item on screen as a new attempt. */
export function openAttempt(
  context: LearningCommandContext,
  input: {
    mode: AttemptMode;
    studentId: string;
    item: CompiledItem;
    phase: AttemptPhase;
    detail: string | null;
    maximumTries: number;
    hintsAllowed: boolean;
    review: ReviewCardInfo | null;
    memory: PracticeMemory | ReviewMemory;
    /** A question like one whose solution was just shown (rule 10). */
    isYourTurn?: boolean;
  },
): OpenAttempt {
  const state = learningCommandState(context.runtime);
  const attempt: OpenAttempt = {
    attemptId: `${input.mode}-${randomUUID()}`,
    mode: input.mode,
    studentId: input.studentId,
    item: input.item,
    skillId: input.item.skill,
    phase: input.phase,
    detail: input.detail,
    triesUsed: 0,
    maximumTries: input.maximumTries,
    hintsGiven: [],
    hintsAllowed: input.hintsAllowed,
    hadWrongTry: false,
    solutionShown: false,
    isYourTurn: input.isYourTurn ?? false,
    finished: false,
    review: input.review,
    startedAt: context.runtime.now().toISOString(),
  };
  rememberAttempt(state, attempt);
  input.memory.shownItemIds.add(input.item.id);
  return attempt;
}

/** The open attempt for an id from the app (not-found after a restart or a graph reload). */
export function attemptFor(context: LearningCommandContext, attemptId: string, mode: AttemptMode): OpenAttempt {
  const student = context.runtime.requireStudent();
  const attempt = learningCommandState(context.runtime).attempts.get(attemptId);
  if (!attempt || attempt.mode !== mode || attempt.studentId !== student.studentId) throw new LearningCommandError("not-found", attemptWords.expired);
  return attempt;
}

/**
 * The next rung of the item's hint ladder (decision 6: from its own
 * solution, never Claude), if rule 7 allows it now (`hintLevelAllowed`). The
 * worked solution ends the attempt: it is the answer, so no try is left.
 */
export function giveHint(context: LearningCommandContext, attempt: OpenAttempt): ItemHint {
  if (attempt.finished) throw new LearningCommandError("conflict", attemptWords.finished);
  if (!attempt.hintsAllowed) throw new LearningCommandError("conflict", attemptWords.hintsOff);
  const graph = context.runtime.requireGraph({ ready: false });
  const rung = nextHintRung(graph, attempt);
  if (rung && !rung.allowed) throw new LearningCommandError("conflict", attemptWords.tryFirst);
  const hint = rung === null ? null : practiceHint(attempt.item, graph.skill(attempt.skillId), rung.level);
  if (!hint) throw new LearningCommandError("conflict", attemptWords.noMoreHints);
  attempt.hintsGiven.push(hint);
  learningCommandState(context.runtime).instructedSkillIds.add(attempt.skillId);
  if (hint.isFullSolution) {
    attempt.solutionShown = true;
    attempt.finished = true;
  }
  return hint;
}

export type SubmittedAnswer = {
  graded: GradedAnswer;
  feedback: AnswerFeedback;
  /** The evidence row's result; null when nothing was recorded (unreadable, or code can't grade it). */
  recorded: RecordAttemptResult | null;
  /** What the evidence row says about help (0 unaided). */
  hintsUsed: number;
  /** The skill's row before the answer, for the change the reply reports. */
  before: SkillMasterySnapshot | undefined;
};

/** The guess an mcq's own number of choices gives (the kind's 0.25 assumes four), as placement uses. */
function guessOverrideFor(item: CompiledItem): number | null {
  const choiceCount = item.kind === "mcq" ? (item.choices?.length ?? 0) : 0;
  return choiceCount >= 2 && choiceCount !== 4 ? 1 / choiceCount : null;
}

/**
 * Grades one try and, when it can be graded, records it as evidence in the
 * free practice or review session. Updates the attempt (tries, finished).
 */
export function submitAnswer(
  context: LearningCommandContext,
  attempt: OpenAttempt,
  answer: LearnerAnswer,
  timeTakenMs: number | null,
  memory: PracticeMemory | ReviewMemory,
): SubmittedAnswer {
  const { runtime } = context;
  if (attempt.finished) throw new LearningCommandError("conflict", attemptWords.finished);
  const graph = runtime.requireGraph();
  const model = runtime.requireModel();
  const state = learningCommandState(runtime);
  const highestHint = Math.max(0, ...attempt.hintsGiven.map((hint) => hint.level));
  const hintsUsed = attempt.hadWrongTry ? Math.max(1, highestHint) : highestHint;
  const lastTry = answer.kind === "dont-know" || attempt.triesUsed + 1 >= attempt.maximumTries;
  const graded = gradeAnswer(attempt.item, answer, { revealAnswer: lastTry, misconception: (id) => graph.misconception(id) });
  if (!graded.evidence) {
    return { graded, feedback: answerFeedbackFrom(attempt.item.id, graded, { includeSolution: false, recorded: false }), recorded: null, hintsUsed, before: undefined };
  }
  const now = runtime.now();
  const session = activitySessionFor(runtime, state, memory, attempt.mode === "review" ? "review" : "practice", attempt.studentId, now);
  const before = model.skill(attempt.studentId, attempt.skillId);
  const recorded = model.recordAttempt({
    studentId: attempt.studentId,
    skillId: attempt.skillId,
    itemId: attempt.item.id,
    itemKind: attempt.item.kind,
    phase: attempt.phase,
    outcome: graded.evidence.outcome,
    gradedCorrectness: graded.evidence.gradedCorrectness,
    gradedBy: graded.evidence.gradedBy,
    misconceptionIds: graded.evidence.misconceptionIds,
    hintsUsed,
    timeTakenMs: validTime(timeTakenMs),
    afterInstruction: attempt.hadWrongTry || state.instructedSkillIds.has(attempt.skillId),
    sessionId: session.sessionId,
    guessOverride: guessOverrideFor(attempt.item),
    recordedAt: now,
  });
  session.lastActivityAt = now;
  state.instructedSkillIds.delete(attempt.skillId);
  attempt.triesUsed += 1;
  const over = graded.verdict === "correct" || graded.verdict === "dont-know" || attempt.triesUsed >= attempt.maximumTries;
  if (over) {
    attempt.finished = true;
    // The worked solution after a miss is the lesson the next attempt follows.
    if (graded.verdict !== "correct") state.instructedSkillIds.add(attempt.skillId);
  } else {
    attempt.hadWrongTry = true;
  }
  const feedback = answerFeedbackFrom(attempt.item.id, graded, { includeSolution: over, recorded: true });
  if (feedback.misconception) {
    const { misconceptionId } = feedback.misconception;
    const pattern = misconceptionPatterns(graph, runtime.store.listEvidence(attempt.studentId)).find((candidate) => candidate.misconceptionId === misconceptionId);
    feedback.misconception = { ...feedback.misconception, evidenceCount: pattern?.evidenceCount ?? null };
  }
  return { graded, feedback, recorded, hintsUsed, before };
}

/** How the skill moved, read after anything that follows the answer (review cards). */
export function skillChangeAfter(runtime: LearningRuntime, submitted: SubmittedAnswer, skillId: string): SkillStateChange | null {
  if (!submitted.recorded || !submitted.before) return null;
  const model = runtime.requireModel();
  const after = model.skill(submitted.recorded.evidence.studentId, skillId);
  if (!after) return null;
  return {
    skillId,
    statusBefore: submitted.before.status,
    statusAfter: after.status,
    probabilityBefore: submitted.before.probability,
    probabilityAfter: after.probability,
    becameMastered: !isMasteredStatus(submitted.before.status) && isMasteredStatus(after.status),
  };
}

/** The skills an answer moved, for learner_updated. */
export function changedSkillIds(submitted: SubmittedAnswer, extra: readonly string[] = []): string[] {
  return [...new Set([...(submitted.recorded?.changedSkills.map((row) => row.skillId) ?? []), ...extra])];
}
