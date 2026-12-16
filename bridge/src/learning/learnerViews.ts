// The student as the app sees them (learner_get, and every reply that
// carries a LearnerStateReply): who they are, every skill's state, their
// fringe and next skills, and their latest placement. Shared by
// learnerCommands.ts and the other command files.

import type { LearnerModel } from "../learner/learnerModel.js";
import type { PlacementRecord, StudentRecord } from "../learner/learnerStore.js";
import { masteryStatuses, type MasteryStatus } from "../learner/learnerTypes.js";
import { defaultPlacementParameters, placementProgressFormat, placementResultFormat, type PlacementProgress, type PlacementResult } from "../learner/placement.js";
import { speechChoiceFor } from "../languages/speechLanguages.js";
import { readReviewCards, syncReviewCards, type ReviewSyncResult } from "../reviews/reviewCards.js";
import { languageProfileBeforeEnrolment, readLanguageProfile } from "./languageProfileStore.js";
import type { LanguageProfile, LearnerSkillState, LearnerStateReply, LearningStudent, PlacementOverview, SpeechChoice } from "./learningProtocol.js";
import { protocolTrackFor, type LearningRuntime } from "./learningRuntime.js";
import { misconceptionPatterns } from "./misconceptionPatterns.js";

/** At most this many next skills (the contract's "at most 5"). */
export const nextSkillCount = 5;

export function isMasteredStatus(status: MasteryStatus | undefined): boolean {
  return status === "mastered" || status === "due";
}

export function studentView(runtime: LearningRuntime, student: StudentRecord): LearningStudent {
  return {
    studentId: student.studentId,
    track: protocolTrackFor(student.track),
    routeId: student.routeId,
    routeName: student.routeId ? (runtime.graph?.route(student.routeId)?.name ?? null) : null,
    createdAt: student.createdAt,
    exam: runtime.exam(student.studentId),
    profileAnswers: runtime.profileAnswers(student.studentId),
  };
}

/**
 * The language explanations are in, and its speech settings: the student's
 * saved profile (English at their track's default until they choose), or,
 * before anyone has enrolled, the choice kept for whoever enrols next.
 */
export function languageView(runtime: LearningRuntime, student: StudentRecord | null): { languageProfile: LanguageProfile; speech: SpeechChoice } {
  const languageProfile = student ? readLanguageProfile(runtime, student.studentId) : languageProfileBeforeEnrolment(runtime);
  return { languageProfile, speech: speechChoiceFor(languageProfile.explanationLanguage) };
}

/**
 * Keeps the student's review cards in step with their mastery before
 * anything reads it (reviewCards.ts). Needs the learner model; a missing
 * graph has no mastery to follow.
 */
export function syncStudentReviewCards(runtime: LearningRuntime, studentId: string): ReviewSyncResult | null {
  const model = runtime.learnerModel;
  if (!model) return null;
  return syncReviewCards({ model, studentId, now: runtime.now() });
}

/** What a placement record says about its progress, whatever stage it reached. */
export function placementFacts(record: PlacementRecord): { answeredCount: number; aboutTotal: number; sitting: number } {
  // In progress or abandoned, the row holds the test's progress; finished, its result.
  const stored = record.result as { format?: unknown } | null;
  const aboutTotal = defaultPlacementParameters.maxQuestions;
  if (stored?.format === placementProgressFormat) {
    const progress = stored as Partial<PlacementProgress>;
    return {
      answeredCount: progress.answers?.length ?? 0,
      aboutTotal: progress.parameters?.maxQuestions ?? aboutTotal,
      sitting: progress.sittings?.at(-1)?.sitting ?? 1,
    };
  }
  if (stored?.format === placementResultFormat) {
    const result = stored as Partial<PlacementResult>;
    return { answeredCount: result.questionsAsked ?? result.answers?.length ?? 0, aboutTotal, sitting: result.sittings ?? 1 };
  }
  return { answeredCount: 0, aboutTotal, sitting: 1 };
}

export function placementOverview(record: PlacementRecord): PlacementOverview {
  const facts = placementFacts(record);
  return {
    placementId: record.placementId,
    status: record.status,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    answeredCount: facts.answeredCount,
    aboutTotal: facts.aboutTotal,
  };
}

function emptyStatusCounts(): Record<string, number> {
  return Object.fromEntries(masteryStatuses.map((status) => [status, 0]));
}

/** learner_get's reply: works with no graph (no skills) and no student (null, the app shows track setup). */
export function learnerStateReply(runtime: LearningRuntime): LearnerStateReply {
  const student = runtime.localStudent();
  const empty: LearnerStateReply = {
    graph: runtime.graphStatus,
    student: null,
    skills: [],
    statusCounts: {},
    goalSkillIds: [],
    readySkillIds: [],
    nextSkillIds: [],
    latestPlacement: null,
    ...languageView(runtime, student),
  };
  if (!student) return empty;
  const latestPlacement = runtime.store.listPlacements(student.studentId).at(-1);
  const reply: LearnerStateReply = { ...empty, student: studentView(runtime, student), latestPlacement: latestPlacement ? placementOverview(latestPlacement) : null };
  const model = runtime.learnerModel;
  if (!model) return reply;
  syncStudentReviewCards(runtime, student.studentId);
  return { ...reply, ...modelState(runtime, model, student.studentId) };
}

function modelState(
  runtime: LearningRuntime,
  model: LearnerModel,
  studentId: string,
): Pick<LearnerStateReply, "skills" | "statusCounts" | "goalSkillIds" | "readySkillIds" | "nextSkillIds"> {
  const snapshot = model.snapshot(studentId, { at: runtime.now() });
  const scope = model.scopeSkillIds(studentId);
  const cards = readReviewCards(runtime.store, studentId);
  const graph = runtime.graph;
  const misconceptionIds = new Map<string, string[]>();
  for (const pattern of graph ? misconceptionPatterns(graph, runtime.store.listEvidence(studentId)) : []) {
    misconceptionIds.set(pattern.skillId, [...(misconceptionIds.get(pattern.skillId) ?? []), pattern.misconceptionId]);
  }
  const statusCounts = emptyStatusCounts();
  const skills: LearnerSkillState[] = [];
  for (const row of snapshot.values()) {
    statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    const dueAt = isMasteredStatus(row.status) ? (cards.get(row.skillId)?.dueAt ?? null) : null;
    skills.push({
      skillId: row.skillId,
      probability: row.probability,
      status: row.status,
      knowledge: row.knowledge,
      dueAt: dueAt ? dueAt.toISOString() : null,
      isDue: row.status === "due",
      directAttempts: row.directAttempts,
      unaidedAttempts: row.unaidedAttempts,
      // The same list as Today's "Misconceptions to fix", not the mastery rule's last three attempts.
      activeMisconceptionIds: misconceptionIds.get(row.skillId) ?? [],
      lastPractisedAt: row.lastDirectAttemptAt,
      inScope: scope.has(row.skillId),
    });
  }
  return {
    skills,
    statusCounts,
    goalSkillIds: [...model.goalSkillIds(studentId)],
    readySkillIds: model.outerFringe(studentId),
    nextSkillIds: model
      .rankNextSkills(studentId)
      .slice(0, nextSkillCount)
      .map((candidate) => candidate.skillId),
  };
}
