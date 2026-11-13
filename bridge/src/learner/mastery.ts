// Mastery, statuses, the knowledge-space fringes, and what to teach or probe
// next (plan §6.2 "Mastery", "The placement test" step 8, "Choosing the next
// skill").
//
// "Known" everywhere below means the probability says so (knowledge class
// "known", p ≥ knowledge.knownAtOrAbove). Mastery is stricter: it also needs
// direct, unaided evidence, so inference and placement alone never master a
// skill.

import type { LearnerGraphView, SkillEdge } from "./graphView.js";
import { ancestorSkillIds, compareStrings } from "./graphView.js";
import type { LearnerModelParameters } from "./learnerParameters.js";
import type {
  AttemptOutcome,
  EvidencePhase,
  KnowledgeClass,
  LearnerSnapshot,
  MasteryStatus,
  SkillMasterySnapshot,
} from "./learnerTypes.js";

/** What the mastery rule reads about one attempt at the skill itself. */
export type DirectAttemptSummary = {
  evidenceId: number;
  itemId: string;
  outcome: AttemptOutcome;
  hintsUsed: number;
  misconceptionIds: readonly string[];
  phase: EvidencePhase;
  recordedAt: string;
  sessionId: string | null;
};

export type MasteryRequirement =
  | "probability"
  | "unaidedAttempts"
  | "distinctItems"
  | "lastAttemptCorrect"
  | "noRecentMisconception";

export type MasteryRuleCheck = {
  met: boolean;
  /** Empty when met; otherwise what's still missing, for "2 more questions" in the UI. */
  unmetRequirements: MasteryRequirement[];
  probabilityThreshold: number;
  unaidedAttempts: number;
  distinctUnaidedItems: number;
};

/** 0.95, or 0.98 for a gateway skill. */
export function masteryProbabilityThreshold(isGateway: boolean, mastery: LearnerModelParameters["mastery"]): number {
  return isGateway ? mastery.gatewayProbabilityThreshold : mastery.probabilityThreshold;
}

/**
 * The mastery rule: p at or above the threshold, AND at least 3 unaided
 * direct attempts on at least 2 different items (only work without hints
 * earns credit, §5 rule 12), AND the latest direct attempt correct, AND no
 * misconception tagged on the last 3 direct attempts. `directAttempts` are
 * oldest first and exclude held-out questions.
 */
export function checkMasteryRule(
  input: { probability: number; isGateway: boolean; directAttempts: readonly DirectAttemptSummary[] },
  mastery: LearnerModelParameters["mastery"],
): MasteryRuleCheck {
  const probabilityThreshold = masteryProbabilityThreshold(input.isGateway, mastery);
  const unaided = input.directAttempts.filter((attempt) => attempt.hintsUsed === 0);
  const distinctUnaidedItems = new Set(unaided.map((attempt) => attempt.itemId)).size;
  const latest = input.directAttempts.at(-1);
  const unmetRequirements: MasteryRequirement[] = [];
  if (!(input.probability >= probabilityThreshold)) unmetRequirements.push("probability");
  if (unaided.length < mastery.minimumUnaidedAttempts) unmetRequirements.push("unaidedAttempts");
  if (distinctUnaidedItems < mastery.minimumDistinctItems) unmetRequirements.push("distinctItems");
  if (latest?.outcome !== "correct") unmetRequirements.push("lastAttemptCorrect");
  if (activeMisconceptionIds(input.directAttempts, mastery.misconceptionFreeRecentAttempts).length > 0) {
    unmetRequirements.push("noRecentMisconception");
  }
  return { met: unmetRequirements.length === 0, unmetRequirements, probabilityThreshold, unaidedAttempts: unaided.length, distinctUnaidedItems };
}

/** Misconceptions tagged on any of the last `recentAttemptCount` direct attempts, sorted. */
export function activeMisconceptionIds(directAttempts: readonly DirectAttemptSummary[], recentAttemptCount: number): string[] {
  const recent = recentAttemptCount > 0 ? directAttempts.slice(-recentAttemptCount) : [];
  return [...new Set(recent.flatMap((attempt) => attempt.misconceptionIds))].sort(compareStrings);
}

export function classifyKnowledge(probability: number, knowledge: LearnerModelParameters["knowledge"]): KnowledgeClass {
  if (probability >= knowledge.knownAtOrAbove) return "known";
  if (probability <= knowledge.unknownAtOrBelow) return "unknown";
  return "uncertain";
}

/** The status order documented on `MasteryStatus` (learnerTypes.ts). */
export function masteryStatus(input: {
  masteryRuleMet: boolean;
  reviewDue: boolean;
  /** Any direct tutor or review attempt: the tutor has been working on it. */
  hasTeachingAttempts: boolean;
  knowledge: KnowledgeClass;
  essentialPrerequisitesKnown: boolean;
}): MasteryStatus {
  if (input.masteryRuleMet) return input.reviewDue ? "due" : "mastered";
  if (input.hasTeachingAttempts) return "learning";
  if (input.knowledge === "known") return "known";
  if (input.essentialPrerequisitesKnown) return "ready";
  return input.knowledge;
}

/** Whether the snapshot says the student knows the skill (a missing skill isn't known). */
export function isSkillKnown(snapshot: LearnerSnapshot, skillId: string): boolean {
  return snapshot.get(skillId)?.knowledge === "known";
}

/** Every essential prerequisite known (true for a skill with none). */
export function essentialPrerequisitesKnown(graph: LearnerGraphView, skillId: string, isKnown: (skillId: string) => boolean): boolean {
  return graph.prerequisites(skillId).every((edge) => edge.strength !== "essential" || isKnown(edge.skillId));
}

/**
 * The outer fringe (KST): skills not known whose essential prerequisites
 * are all known, i.e. what the student is ready to learn now. Includes
 * skills already being learned. Sorted by skill ID.
 */
export function outerFringeSkillIds(graph: LearnerGraphView, snapshot: LearnerSnapshot, scope?: ReadonlySet<string>): string[] {
  const isKnown = (skillId: string) => isSkillKnown(snapshot, skillId);
  return graph
    .skills()
    .map((skill) => skill.skillId)
    .filter((skillId) => (!scope || scope.has(skillId)) && !isKnown(skillId) && essentialPrerequisitesKnown(graph, skillId, isKnown));
}

/**
 * The inner fringe (KST): known skills that no known skill requires
 * essentially, i.e. the top edge of what the student knows (taking one away
 * still leaves a consistent knowledge state). Sorted by skill ID.
 */
export function innerFringeSkillIds(graph: LearnerGraphView, snapshot: LearnerSnapshot, scope?: ReadonlySet<string>): string[] {
  const isKnown = (skillId: string) => isSkillKnown(snapshot, skillId);
  return graph
    .skills()
    .map((skill) => skill.skillId)
    .filter(
      (skillId) =>
        (!scope || scope.has(skillId)) &&
        isKnown(skillId) &&
        !graph.dependents(skillId).some((edge) => edge.strength === "essential" && isKnown(edge.skillId)),
    );
}

export type NextSkillCandidate = {
  skillId: string;
  /** Not-yet-known goal skills that are this skill or stand on it through essential edges. */
  unlockedGoalSkillCount: number;
  grade: number;
  hasActiveMisconception: boolean;
};

/**
 * The outer-fringe skills on the way to the goals, best first: the one that
 * unlocks the most not-yet-known goal skills; ties go to the lower grade,
 * then to a skill with an active misconception, then by skill ID. Candidates
 * are limited to the goals and their ancestors (the route's scope). The
 * session planner takes the first one or two.
 */
export function rankNextSkills(input: {
  graph: LearnerGraphView;
  snapshot: LearnerSnapshot;
  goalSkillIds: readonly string[];
  excludedSkillIds?: ReadonlySet<string>;
}): NextSkillCandidate[] {
  const { graph, snapshot } = input;
  const scope = new Set([...input.goalSkillIds, ...ancestorSkillIds(graph, input.goalSkillIds)]);
  const unlockCountBySkillId = new Map<string, number>();
  for (const goalSkillId of new Set(input.goalSkillIds)) {
    if (isSkillKnown(snapshot, goalSkillId)) continue;
    for (const skillId of [goalSkillId, ...ancestorSkillIds(graph, [goalSkillId], { essentialOnly: true })]) {
      unlockCountBySkillId.set(skillId, (unlockCountBySkillId.get(skillId) ?? 0) + 1);
    }
  }
  const candidates = outerFringeSkillIds(graph, snapshot, scope)
    .filter((skillId) => !input.excludedSkillIds?.has(skillId))
    .map((skillId): NextSkillCandidate => ({
      skillId,
      unlockedGoalSkillCount: unlockCountBySkillId.get(skillId) ?? 0,
      grade: graph.skill(skillId)?.grade ?? Number.POSITIVE_INFINITY,
      hasActiveMisconception: (snapshot.get(skillId)?.activeMisconceptionIds.length ?? 0) > 0,
    }));
  return candidates.sort(
    (first, second) =>
      second.unlockedGoalSkillCount - first.unlockedGoalSkillCount ||
      first.grade - second.grade ||
      Number(second.hasActiveMisconception) - Number(first.hasActiveMisconception) ||
      compareStrings(first.skillId, second.skillId),
  );
}

/** The best next skill (`rankNextSkills`' first), or undefined when every goal is known. */
export function chooseNextSkill(input: Parameters<typeof rankNextSkills>[0]): NextSkillCandidate | undefined {
  return rankNextSkills(input)[0];
}

/** An attempt that wasn't right: wrong, partial, or "I don't know". */
export function isFailedAttempt(attempt: Pick<DirectAttemptSummary, "outcome">): boolean {
  return attempt.outcome !== "correct";
}

/** Failed attempts since the latest correct one (all of them if none was correct). */
export function failedAttemptsSinceLastCorrect(directAttempts: readonly DirectAttemptSummary[]): number {
  let failed = 0;
  for (let index = directAttempts.length - 1; index >= 0 && isFailedAttempt(directAttempts[index]); index -= 1) failed += 1;
  return failed;
}

/**
 * After 2 failed attempts at a skill (since its last correct one), the tutor
 * asks one question on its weakest prerequisite (§5 rule 5, §6.2). Pass the
 * attempts of the current session to count only those.
 */
export function needsPrerequisiteProbe(
  directAttempts: readonly DirectAttemptSummary[],
  prerequisiteProbe: LearnerModelParameters["prerequisiteProbe"],
): boolean {
  return failedAttemptsSinceLastCorrect(directAttempts) >= prerequisiteProbe.failedAttemptsBeforeProbe;
}

export type PrerequisiteProbeTarget = {
  skillId: string;
  /** 1 for a direct prerequisite of the skill that first failed, 2 for one below that. */
  levelsDown: number;
  /** The skill whose prerequisite this is. */
  probedForSkillId: string;
  probability: number;
};

/**
 * Which prerequisite to probe after `failingSkillId` failed: the weakest
 * (lowest p) direct prerequisite that isn't mastered. Ties go to essential
 * edges, then the stronger edge (conf × weight), then the lower grade, then
 * skill ID. `levelsDownSoFar` is how far below the originally failing skill
 * `failingSkillId` already is (0 for that skill itself): when its probe fails
 * too, call again with the probed skill and levelsDownSoFar + 1, and the
 * chain stops `maxLevelsDown` below the start (§6.2: at most 2 levels, which
 * is how Catch-up finds the class-7 gap behind a class-10 failure).
 * Undefined when there is nothing left to probe: the gap is in the skill itself.
 */
export function choosePrerequisiteProbe(
  input: { graph: LearnerGraphView; snapshot: LearnerSnapshot; failingSkillId: string; levelsDownSoFar?: number },
  prerequisiteProbe: LearnerModelParameters["prerequisiteProbe"],
): PrerequisiteProbeTarget | undefined {
  const levelsDown = (input.levelsDownSoFar ?? 0) + 1;
  if (levelsDown > prerequisiteProbe.maxLevelsDown) return undefined;
  const probabilityOf = (skillId: string) => input.snapshot.get(skillId)?.probability ?? 0.5;
  const isMastered = (skillId: string) => {
    const status = input.snapshot.get(skillId)?.status;
    return status === "mastered" || status === "due";
  };
  const edgeStrength = (edge: SkillEdge) => edge.conf * edge.weight;
  const candidates = input.graph
    .prerequisites(input.failingSkillId)
    .filter((edge) => !isMastered(edge.skillId))
    .sort(
      (first, second) =>
        probabilityOf(first.skillId) - probabilityOf(second.skillId) ||
        Number(second.strength === "essential") - Number(first.strength === "essential") ||
        edgeStrength(second) - edgeStrength(first) ||
        (input.graph.skill(first.skillId)?.grade ?? 0) - (input.graph.skill(second.skillId)?.grade ?? 0) ||
        compareStrings(first.skillId, second.skillId),
    );
  const weakest = candidates[0];
  if (!weakest) return undefined;
  return { skillId: weakest.skillId, levelsDown, probedForSkillId: input.failingSkillId, probability: probabilityOf(weakest.skillId) };
}

/** Snapshots as a map keyed by skill ID (what the functions above take). */
export function snapshotFromRows(rows: Iterable<SkillMasterySnapshot>): LearnerSnapshot {
  return new Map([...rows].map((row) => [row.skillId, row]));
}
