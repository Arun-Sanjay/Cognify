// Free practice outside tutor sessions (decision 6; docs/learning-protocol.md
// "Free practice"): practice_next, practice_submit and practice_hint. Never
// calls Claude: grading and hints come from the item itself
// (learningAttempts.ts), and evidence is phase "tutor" in a learner-store
// session of kind "practice".
//
// Which skill:
// - the one asked for (from the Map, say);
// - otherwise the set under way (5 items, "Class 8 · 2 of 5") until it ends
//   or the skill is mastered, then the learner model's best next skill (the
//   outer fringe toward the route's goals), then a known skill whose mastery
//   isn't shown yet, weakest first ("shaky known ones").
//
// The prerequisite probe (plan §6.2, §5 rule 5): after two misses at a skill
// in this session, one question with no help on its weakest prerequisite
// (the learner model picks it); a miss there probes one level further down,
// at most two. The deepest missed prerequisite is the gap, and its items come
// first (a short detour) until the student gets one right. One probe chain
// per skill per session, so a skill that is simply hard isn't probed again
// and again.

import type { LearnerModel } from "../learner/learnerModel.js";
import type { LearnerSnapshot } from "../learner/learnerTypes.js";
import {
  attemptFor,
  attemptView,
  changedSkillIds,
  chooseFreshItem,
  giveHint,
  lastAnsweredAt,
  openAttempt,
  practiceDifficultyFor,
  skillChangeAfter,
  submitAnswer,
} from "./learningAttempts.js";
import { currentActivitySessionId, learningCommandState, type AttemptPhase, type LearningCommandState } from "./learningCommandState.js";
import type { LearningCommandContext } from "./learningCommands.js";
import type {
  AttemptHintReply,
  AttemptSubmitReply,
  PracticeEmptyReason,
  PracticeHintCommand,
  PracticeNextCommand,
  PracticeNextReply,
  PracticeSubmitCommand,
} from "./learningProtocol.js";
import { isMasteredStatus, syncStudentReviewCards } from "./learnerViews.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";

const practiceWords = {
  unknownSkill: "That skill isn't in the maths map.",
  noItemsAnywhere: "There are no practice questions in the maths map yet.",
  noItemsFor: (name: string) => `There are no practice questions for ${name} yet.`,
  nothingReady: "Nothing is ready to practise yet. The placement test will find where to start.",
} as const;

function emptyReply(emptyReason: PracticeEmptyReason, message: string): PracticeNextReply {
  return { attempt: null, emptyReason, message };
}

function hasItems(graph: LearningGraph, skillId: string): boolean {
  return graph.gradableItemsForSkill(skillId).length > 0;
}

function skillName(graph: LearningGraph, skillId: string): string {
  return graph.skill(skillId)?.name ?? skillId;
}

/** The bridge's pick when the app names no skill (see the header). */
function chooseSkill(graph: LearningGraph, model: LearnerModel, snapshot: LearnerSnapshot, state: LearningCommandState, studentId: string): string | null {
  const focus = state.practice.focus;
  const usable = (skillId: string) => graph.skill(skillId) !== undefined && hasItems(graph, skillId);
  if (focus && focus.served < state.settings.practiceSetSize && usable(focus.skillId) && !isMasteredStatus(snapshot.get(focus.skillId)?.status)) {
    return focus.skillId;
  }
  // A set just ended: something else now, if there is anything else.
  const preferOther = (skillIds: string[]) => skillIds.find((skillId) => skillId !== focus?.skillId) ?? skillIds[0] ?? null;
  const ready = model
    .rankNextSkills(studentId)
    .map((candidate) => candidate.skillId)
    .filter(usable);
  if (ready.length > 0) return preferOther(ready);
  const shaky = [...snapshot.values()]
    .filter((row) => row.knowledge === "known" && !isMasteredStatus(row.status) && usable(row.skillId))
    .sort(
      (first, second) =>
        first.probability - second.probability ||
        (graph.skill(first.skillId)?.grade ?? 0) - (graph.skill(second.skillId)?.grade ?? 0) ||
        (first.skillId < second.skillId ? -1 : first.skillId > second.skillId ? 1 : 0),
    )
    .map((row) => row.skillId);
  return preferOther(shaky);
}

/** The weakest prerequisite to check, if it has questions (the learner model's choice, plan §6.2). */
function probeTarget(graph: LearningGraph, model: LearnerModel, studentId: string, skillId: string, levelsDownSoFar: number) {
  const target = model.choosePrerequisiteProbe(studentId, skillId, levelsDownSoFar);
  return target && hasItems(graph, target.skillId) ? target : undefined;
}

type PracticeTarget = { skillId: string; phase: AttemptPhase; detail: string; countsInSet: boolean };

/** What to put on screen while practising `baseSkillId`: a detour, a probe, or the skill itself. */
function practiceTarget(runtime: LearningRuntime, graph: LearningGraph, model: LearnerModel, studentId: string, baseSkillId: string): PracticeTarget {
  const state = learningCommandState(runtime);
  const memory = state.practice;
  const baseName = skillName(graph, baseSkillId);

  const detour = memory.detour;
  if (detour && detour.forSkillId === baseSkillId) {
    const latest = model.directAttempts(studentId, detour.gapSkillId).at(-1);
    const fixed = latest !== undefined && latest.outcome === "correct" && latest.evidenceId > (detour.afterEvidenceId ?? 0);
    if (fixed || detour.served >= state.settings.practiceSetSize) {
      memory.detour = null;
    } else {
      detour.served += 1;
      return { skillId: detour.gapSkillId, phase: "tutor", detail: `${graph.gradeLabel(detour.gapSkillId)} · Needed for: ${baseName}`, countsInSet: false };
    }
  }

  const probe = memory.probe;
  if (probe && probe.forSkillId === baseSkillId) return { skillId: probe.probeSkillId, phase: "probe", detail: `Quick check · Needed for: ${baseName}`, countsInSet: false };

  const sessionId = currentActivitySessionId(state, memory, studentId, runtime.now());
  if (sessionId && !memory.probedSkillIds.has(baseSkillId) && model.needsPrerequisiteProbe(studentId, baseSkillId, { sessionId })) {
    const target = probeTarget(graph, model, studentId, baseSkillId, 0);
    if (target) {
      memory.probe = { forSkillId: baseSkillId, probeSkillId: target.skillId, levelsDown: target.levelsDown, missedSkillIds: [] };
      return { skillId: target.skillId, phase: "probe", detail: `Quick check · Needed for: ${baseName}`, countsInSet: false };
    }
    // Nothing below it to check: the gap is in the skill itself.
    memory.probedSkillIds.add(baseSkillId);
  }

  const served = memory.focus?.skillId === baseSkillId ? memory.focus.served : 0;
  return { skillId: baseSkillId, phase: "tutor", detail: `${graph.gradeLabel(baseSkillId)} · ${served + 1} of ${state.settings.practiceSetSize}`, countsInSet: true };
}

/** After a prerequisite check: go one level down, or end the chain and detour to the gap it found. */
function advanceProbe(graph: LearningGraph, model: LearnerModel, state: LearningCommandState, studentId: string, probedSkillId: string, correct: boolean): void {
  const memory = state.practice;
  const probe = memory.probe;
  if (!probe || probe.probeSkillId !== probedSkillId) return;
  let gapSkillId: string | null;
  if (correct) {
    // Known: the gap is the skill just above (or the practised skill itself, with nothing missed below).
    gapSkillId = probe.missedSkillIds.at(-1) ?? null;
  } else {
    probe.missedSkillIds.push(probedSkillId);
    const deeper = probeTarget(graph, model, studentId, probedSkillId, probe.levelsDown);
    if (deeper) {
      probe.probeSkillId = deeper.skillId;
      probe.levelsDown = deeper.levelsDown;
      return;
    }
    gapSkillId = probedSkillId;
  }
  memory.probedSkillIds.add(probe.forSkillId);
  memory.probe = null;
  if (gapSkillId) {
    memory.detour = { gapSkillId, forSkillId: probe.forSkillId, served: 0, afterEvidenceId: model.store.latestEvidenceId(studentId) };
  }
}

export function handlePracticeNext(command: PracticeNextCommand, context: LearningCommandContext): PracticeNextReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const graph = runtime.requireGraph();
  const model = runtime.requireModel();
  const state = learningCommandState(runtime);
  const memory = state.practice;
  syncStudentReviewCards(runtime, student.studentId);
  const snapshot = model.snapshot(student.studentId, { at: runtime.now() });

  let baseSkillId: string;
  if (command.skillId) {
    const skill = graph.skill(command.skillId);
    if (!skill) return emptyReply("unknown-skill", practiceWords.unknownSkill);
    if (!hasItems(graph, skill.id)) return emptyReply("no-items", practiceWords.noItemsFor(skill.name));
    baseSkillId = skill.id;
  } else {
    const chosen = chooseSkill(graph, model, snapshot, state, student.studentId);
    if (!chosen) return graph.counts().items === 0 ? emptyReply("no-items", practiceWords.noItemsAnywhere) : emptyReply("nothing-ready", practiceWords.nothingReady);
    baseSkillId = chosen;
  }
  if (!memory.focus || memory.focus.skillId !== baseSkillId || memory.focus.served >= state.settings.practiceSetSize) {
    memory.focus = { skillId: baseSkillId, served: 0 };
  }

  const target = practiceTarget(runtime, graph, model, student.studentId, baseSkillId);
  const previous = [...state.attempts.values()].filter((open) => open.mode === "practice").at(-1);
  const item = chooseFreshItem({
    items: graph.gradableItemsForSkill(target.skillId),
    lastAnsweredAt: lastAnsweredAt(runtime, student.studentId),
    shownThisSession: memory.shownItemIds,
    targetDifficulty: target.phase === "probe" ? 1 : practiceDifficultyFor(snapshot.get(target.skillId)?.probability),
    excludedItemIds: previous ? new Set([previous.item.id]) : undefined,
  });
  if (!item) return emptyReply("no-items", practiceWords.noItemsFor(skillName(graph, target.skillId)));
  if (target.countsInSet && memory.focus) memory.focus.served += 1;
  const isProbe = target.phase === "probe";
  const attempt = openAttempt(context, {
    mode: "practice",
    studentId: student.studentId,
    item,
    phase: target.phase,
    detail: target.detail,
    // A prerequisite check is one question with no help: it asks what the student can do alone.
    maximumTries: isProbe ? 1 : state.settings.practiceTries,
    hintsAllowed: !isProbe,
    review: null,
    memory,
  });
  return { attempt: attemptView(graph, attempt), emptyReason: null, message: null };
}

export function handlePracticeSubmit(command: PracticeSubmitCommand, context: LearningCommandContext): AttemptSubmitReply {
  const { runtime, emitEvent } = context;
  const attempt = attemptFor(context, command.attemptId, "practice");
  const state = learningCommandState(runtime);
  const submitted = submitAnswer(context, attempt, command.answer, command.timeTakenMs, state.practice);
  const graph = runtime.requireGraph();
  if (submitted.recorded) {
    syncStudentReviewCards(runtime, attempt.studentId);
    if (attempt.finished && attempt.phase === "probe") {
      advanceProbe(graph, runtime.requireModel(), state, attempt.studentId, attempt.skillId, submitted.graded.verdict === "correct");
    }
    emitEvent({ type: "event", event: "learner_updated", reason: "practice", changedSkillIds: changedSkillIds(submitted) });
  }
  return { attempt: attemptView(graph, attempt), feedback: submitted.feedback, skillChange: skillChangeAfter(runtime, submitted, attempt.skillId) };
}

export function handlePracticeHint(command: PracticeHintCommand, context: LearningCommandContext): AttemptHintReply {
  const attempt = attemptFor(context, command.attemptId, "practice");
  const hint = giveHint(context, attempt);
  return { attempt: attemptView(context.runtime.requireGraph({ ready: false }), attempt), hint };
}
