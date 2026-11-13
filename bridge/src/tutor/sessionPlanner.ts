// Today's session plan (plan §6.4, §5 rules 12–15 and 20), built from the
// learner model's snapshot. Pure: the same snapshot, graph and clock always
// give the same plan.
//
// A plan is, in order:
//   1. a quick win at the student's verified level (rule 20): a skill they
//      already know, ideally one today's new skill stands on;
//   2. due reviews, at most 30% of the session (§6.2 "Session mix"),
//      interleaved so look-alike problem types sit next to each other
//      (rule 14);
//   3. one or two outer-fringe skills (what they're ready for now), in
//      different clusters when there are two (breadth, rule 15);
//   4. one problem with help switched off (rule 12);
//   5. closing retrieval: 2–4 no-notes questions on today's and earlier
//      topics (rule 13).
//
// Rule 15 also caps remediation at about 5–7 minutes per item
// (`remediationCapStatus`, used by the step machine) and tracks syllabus
// coverage (`syllabusCoverage`): Eedi's 2026 trial saw no exam-wide gain
// because tutored students covered fewer topics. A skill whose cap was hit
// is deferred: it isn't one of today's new skills, so the session moves on
// to something else and the skill comes back another day.

import { compareStrings, type LearnerGraphView } from "../learner/graphView.js";
import { rankNextSkills, type NextSkillCandidate } from "../learner/mastery.js";
import type { LearnerSnapshot, SkillMasterySnapshot } from "../learner/learnerTypes.js";
import { millisecondsBetween } from "./tutorTypes.js";

/** Minutes each kind of segment is planned to take *(my design; tune with the pilot)*. */
export type SessionTiming = {
  quickWinMinutes: number;
  reviewMinutes: number;
  /** A skill they've never been taught: brief, teach, worked example, faded practice, check. */
  freshSkillMinutes: number;
  /** A skill they've started before: brief, practice, check. */
  returningSkillMinutes: number;
  noHelpCheckMinutes: number;
  retrievalQuestionMinutes: number;
  /** Due reviews take at most this share of the session (§6.2). */
  maximumReviewShare: number;
  minimumRetrievalQuestions: number;
  maximumRetrievalQuestions: number;
  /** At most this many retrieval questions are on today's skills; the rest are earlier topics. */
  maximumRetrievalOnTodaysSkills: number;
  maximumNewSkills: number;
  /** An earlier topic must have been practised at least this long ago to be asked in retrieval (spacing). */
  minimumRetrievalGapHours: number;
};

export const defaultSessionTiming: SessionTiming = Object.freeze({
  quickWinMinutes: 2,
  reviewMinutes: 3,
  freshSkillMinutes: 12,
  returningSkillMinutes: 7,
  noHelpCheckMinutes: 3,
  retrievalQuestionMinutes: 1.5,
  maximumReviewShare: 0.3,
  minimumRetrievalQuestions: 2,
  maximumRetrievalQuestions: 4,
  maximumRetrievalOnTodaysSkills: 2,
  maximumNewSkills: 2,
  minimumRetrievalGapHours: 8,
});

export type PlannedSegment =
  | { kind: "quick-win"; skillId: string; estimatedMinutes: number; reason: "prerequisite-of-todays-skill" | "verified-skill" }
  | { kind: "review"; skillId: string; estimatedMinutes: number; dueAt: string | null }
  | {
      kind: "new-skill";
      skillId: string;
      estimatedMinutes: number;
      /** Never taught before: the full teach → worked example → faded practice path. */
      fresh: boolean;
      unlockedGoalSkillCount: number;
      cluster: string;
    }
  | { kind: "no-help-check"; skillId: string; estimatedMinutes: number }
  | { kind: "retrieval"; skillIds: string[]; estimatedMinutes: number };

export type PlannedSegmentKind = PlannedSegment["kind"];

export type TutorSessionPlan = {
  plannedAt: string;
  sessionMinutes: number;
  segments: PlannedSegment[];
  estimatedMinutes: number;
  /** The reviews' share of the estimated time (never above `maximumReviewShare` of the session). */
  reviewShare: number;
  coverage: SyllabusCoverage;
  /** Why something the plan usually has is missing ("nothing verified yet for a quick win"). */
  notes: string[];
};

export type SessionPlannerInput = {
  graph: LearnerGraphView;
  snapshot: LearnerSnapshot;
  /** The route's goal skills (LearnerModel.goalSkillIds). */
  goalSkillIds: readonly string[];
  /** Skills whose review is due, most overdue first (LearnerStore.dueReviewSkillIds, with due times when known). */
  dueReviews: readonly { skillId: string; dueAt?: string | null }[];
  now: Date;
  sessionMinutes?: number;
  /** Skills that hit the remediation cap recently: not one of today's new skills. */
  deferredSkillIds?: ReadonlySet<string>;
  /** Only skills with practice items can be planned; without this, every skill is assumed to have some. */
  hasPracticeItems?: (skillId: string) => boolean;
  /** The skill the last session stopped part-way through: continued first while it's still ready to learn. */
  resumeSkillId?: string;
  /**
   * The skill the student asked to learn (the Map's "Learn this"): today's
   * first new skill, even outside the outer fringe, deferred, or known (they
   * asked; the step machine probes the foundations under it if they
   * struggle). Ignored when it has no practice items. It wins over
   * `resumeSkillId`.
   */
  focusSkillId?: string;
  timing?: Partial<SessionTiming>;
};

/** Builds today's plan. Never throws on an empty or brand-new student: it plans what it can and says why. */
export function planTutorSession(input: SessionPlannerInput): TutorSessionPlan {
  const timing: SessionTiming = { ...defaultSessionTiming, ...input.timing };
  const sessionMinutes = input.sessionMinutes ?? 30;
  const hasItems = input.hasPracticeItems ?? (() => true);
  const deferred = input.deferredSkillIds ?? new Set<string>();
  const notes: string[] = [];
  const usedSkillIds = new Set<string>();

  // 3 first (the quick win leans on it), then the rest in plan order.
  const newSkills = chooseNewSkills(input, timing, sessionMinutes, deferred, hasItems, notes);
  for (const segment of newSkills) usedSkillIds.add(segment.skillId);

  const quickWin = chooseQuickWin(input, newSkills[0]?.skillId, usedSkillIds, hasItems, timing);
  if (quickWin) usedSkillIds.add(quickWin.skillId);
  else notes.push("No quick win: nothing is verified as known yet.");

  const reviewBudgetMinutes = timing.maximumReviewShare * sessionMinutes;
  const maximumReviews = Math.floor(reviewBudgetMinutes / timing.reviewMinutes + 1e-9);
  const dueReviews = input.dueReviews.filter((review) => !usedSkillIds.has(review.skillId) && hasItems(review.skillId));
  const reviews = interleaveReviews(dueReviews, input.graph).slice(0, maximumReviews);
  const waitingReviews = dueReviews.length - reviews.length;
  if (waitingReviews > 0) {
    notes.push(`${waitingReviews} due review${waitingReviews === 1 ? " waits" : "s wait"} for another session (reviews are at most ${Math.round(timing.maximumReviewShare * 100)}% of a session).`);
  }
  for (const review of reviews) usedSkillIds.add(review.skillId);

  const noHelpSkillId = newSkills[0]?.skillId ?? reviews[0]?.skillId ?? quickWin?.skillId;
  if (!noHelpSkillId) notes.push("No no-help problem: there is nothing to practise yet.");

  const retrievalSkillIds = chooseRetrieval(input, newSkills.map((segment) => segment.skillId), usedSkillIds, hasItems, timing);
  if (retrievalSkillIds.length < timing.minimumRetrievalQuestions) {
    notes.push(`Closing retrieval has ${retrievalSkillIds.length} question${retrievalSkillIds.length === 1 ? "" : "s"}: not enough practised skills yet for ${timing.minimumRetrievalQuestions}.`);
  }

  const segments: PlannedSegment[] = [];
  if (quickWin) segments.push(quickWin);
  for (const review of reviews) {
    segments.push({ kind: "review", skillId: review.skillId, estimatedMinutes: timing.reviewMinutes, dueAt: review.dueAt ?? null });
  }
  segments.push(...newSkills);
  if (noHelpSkillId) segments.push({ kind: "no-help-check", skillId: noHelpSkillId, estimatedMinutes: timing.noHelpCheckMinutes });
  if (retrievalSkillIds.length > 0) {
    segments.push({ kind: "retrieval", skillIds: retrievalSkillIds, estimatedMinutes: retrievalSkillIds.length * timing.retrievalQuestionMinutes });
  }

  const estimatedMinutes = roundMinutes(segments.reduce((total, segment) => total + segment.estimatedMinutes, 0));
  const reviewMinutes = reviews.length * timing.reviewMinutes;
  return {
    plannedAt: input.now.toISOString(),
    sessionMinutes,
    segments,
    estimatedMinutes,
    reviewShare: estimatedMinutes > 0 ? roundMinutes(reviewMinutes / estimatedMinutes) : 0,
    coverage: syllabusCoverage(input.graph, input.snapshot, input.goalSkillIds),
    notes,
  };
}

// MARK: The parts of a plan

/**
 * One or two outer-fringe skills, best first (mastery.ts `rankNextSkills`),
 * skipping deferred skills and skills without items. The second must be in a
 * different cluster from the first (breadth over depth, rule 15) and must fit
 * in the time left after the fixed parts.
 */
function chooseNewSkills(
  input: SessionPlannerInput,
  timing: SessionTiming,
  sessionMinutes: number,
  deferred: ReadonlySet<string>,
  hasItems: (skillId: string) => boolean,
  notes: string[],
): Extract<PlannedSegment, { kind: "new-skill" }>[] {
  const ranked = rankNextSkills({ graph: input.graph, snapshot: input.snapshot, goalSkillIds: input.goalSkillIds });
  const focus = focusCandidate(input, ranked, hasItems, notes);
  const eligible = ranked.filter((candidate) => hasItems(candidate.skillId) && !deferred.has(candidate.skillId) && candidate.skillId !== focus?.skillId);
  if (focus) eligible.unshift(focus);
  if (eligible.length === 0 && ranked.length === 0) {
    notes.push(input.goalSkillIds.length === 0 ? "No new skill: the student has no route yet." : "No new skill: every goal skill is known.");
    return [];
  }
  const skippedAsDeferred = ranked.filter((candidate) => deferred.has(candidate.skillId)).map((candidate) => candidate.skillId);
  if (skippedAsDeferred.length > 0) notes.push(`Deferred for now (remediation cap): ${skippedAsDeferred.join(", ")}.`);
  if (eligible.length === 0) {
    notes.push("No new skill: every ready skill is deferred or has no practice items.");
    return [];
  }

  // The skill they asked for goes first; otherwise the skill left part-way last time, while it's still ready to learn.
  const resumed = focus ?? (input.resumeSkillId ? eligible.find((candidate) => candidate.skillId === input.resumeSkillId) : undefined);
  const ordered = resumed ? [resumed, ...eligible.filter((candidate) => candidate !== resumed)] : eligible;

  const fixedMinutes =
    timing.quickWinMinutes +
    Math.min(input.dueReviews.length * timing.reviewMinutes, timing.maximumReviewShare * sessionMinutes) +
    timing.noHelpCheckMinutes +
    timing.minimumRetrievalQuestions * timing.retrievalQuestionMinutes;
  let minutesLeft = sessionMinutes - fixedMinutes;
  const chosen: Extract<PlannedSegment, { kind: "new-skill" }>[] = [];
  for (const candidate of ordered) {
    if (chosen.length >= timing.maximumNewSkills) break;
    const segment = newSkillSegment(candidate, input, timing);
    const isFirst = chosen.length === 0;
    if (!isFirst && segment.cluster === chosen[0].cluster) continue;
    // The first new skill always goes in (a session that teaches nothing new isn't a tutor session); the second only if it fits.
    if (!isFirst && segment.estimatedMinutes > minutesLeft) break;
    chosen.push(segment);
    minutesLeft -= segment.estimatedMinutes;
  }
  return chosen;
}

/** The skill the student asked for as a candidate (its ranked entry when it's in the outer fringe), or undefined. */
function focusCandidate(
  input: SessionPlannerInput,
  ranked: readonly NextSkillCandidate[],
  hasItems: (skillId: string) => boolean,
  notes: string[],
): NextSkillCandidate | undefined {
  const skillId = input.focusSkillId;
  if (!skillId) return undefined;
  const skill = input.graph.skill(skillId);
  if (!skill || !hasItems(skillId)) {
    notes.push(`The skill asked for (${skillId}) ${skill ? "has no practice items yet" : "isn't in the graph"}: planned as usual.`);
    return undefined;
  }
  return ranked.find((candidate) => candidate.skillId === skillId) ?? { skillId, unlockedGoalSkillCount: 0, grade: skill.grade, hasActiveMisconception: false };
}

function newSkillSegment(candidate: NextSkillCandidate, input: SessionPlannerInput, timing: SessionTiming): Extract<PlannedSegment, { kind: "new-skill" }> {
  const fresh = isFreshSkill(input.snapshot.get(candidate.skillId));
  return {
    kind: "new-skill",
    skillId: candidate.skillId,
    estimatedMinutes: fresh ? timing.freshSkillMinutes : timing.returningSkillMinutes,
    fresh,
    unlockedGoalSkillCount: candidate.unlockedGoalSkillCount,
    cluster: input.graph.skill(candidate.skillId)?.cluster ?? "",
  };
}

/**
 * Never taught: no tutor or review attempts yet (status "learning" means
 * there are some; placement questions don't teach, so they don't count).
 */
export function isFreshSkill(row: SkillMasterySnapshot | undefined): boolean {
  return row === undefined || row.status !== "learning";
}

/** Verified level: the probability says known, and the status agrees (mastered, due or known). */
function isVerifiedKnown(row: SkillMasterySnapshot | undefined): boolean {
  return row !== undefined && row.knowledge === "known" && (row.status === "mastered" || row.status === "due" || row.status === "known");
}

/**
 * A quick win (rule 20): a skill the student is verified to know. Best is a
 * known essential prerequisite of today's first new skill (the warm-up then
 * leads into it); otherwise the known skill in scope with the highest
 * probability, lower grade first on ties. Not a skill used elsewhere today.
 */
function chooseQuickWin(
  input: SessionPlannerInput,
  firstNewSkillId: string | undefined,
  usedSkillIds: ReadonlySet<string>,
  hasItems: (skillId: string) => boolean,
  timing: SessionTiming,
): Extract<PlannedSegment, { kind: "quick-win" }> | undefined {
  const dueSkillIds = new Set(input.dueReviews.map((review) => review.skillId));
  const usable = (skillId: string) =>
    !usedSkillIds.has(skillId) && !dueSkillIds.has(skillId) && hasItems(skillId) && isVerifiedKnown(input.snapshot.get(skillId));
  const byStrength = (first: string, second: string) =>
    (input.snapshot.get(second)?.probability ?? 0) - (input.snapshot.get(first)?.probability ?? 0) ||
    (input.graph.skill(first)?.grade ?? 0) - (input.graph.skill(second)?.grade ?? 0) ||
    compareStrings(first, second);

  if (firstNewSkillId) {
    const prerequisites = input.graph
      .prerequisites(firstNewSkillId)
      .filter((edge) => edge.strength === "essential" && usable(edge.skillId))
      .map((edge) => edge.skillId)
      .sort(byStrength);
    if (prerequisites[0]) {
      return { kind: "quick-win", skillId: prerequisites[0], estimatedMinutes: timing.quickWinMinutes, reason: "prerequisite-of-todays-skill" };
    }
  }
  const known = input.graph
    .skills()
    .map((skill) => skill.skillId)
    .filter(usable)
    .sort(byStrength);
  return known[0] ? { kind: "quick-win", skillId: known[0], estimatedMinutes: timing.quickWinMinutes, reason: "verified-skill" } : undefined;
}

/**
 * Interleaving (rule 14): keep the due order (most overdue first), but never
 * two reviews from the same cluster in a row while another cluster is
 * waiting, and prefer a different cluster of the same strand next (look-alike
 * problem types that must be told apart).
 */
export function interleaveReviews<Review extends { skillId: string }>(dueReviews: readonly Review[], graph: LearnerGraphView): Review[] {
  const pending = [...dueReviews];
  const ordered: Review[] = [];
  while (pending.length > 0) {
    const previous = ordered.at(-1) ? graph.skill(ordered.at(-1)!.skillId) : undefined;
    const clusterOf = (review: Review) => graph.skill(review.skillId)?.cluster ?? review.skillId;
    const strandOf = (review: Review) => graph.skill(review.skillId)?.strand ?? "";
    const otherCluster = pending.filter((review) => !previous || clusterOf(review) !== previous.cluster);
    const lookAlike = previous ? otherCluster.find((review) => strandOf(review) === previous.strand) : undefined;
    const next = lookAlike ?? otherCluster[0] ?? pending[0];
    ordered.push(next);
    pending.splice(pending.indexOf(next), 1);
  }
  return ordered;
}

/**
 * Closing retrieval (rule 13): up to `maximumRetrievalOnTodaysSkills` on
 * today's new skills, then earlier topics: skills taught before (learning,
 * mastered or due) and last practised at least `minimumRetrievalGapHours`
 * ago, the longest-unpractised first (spacing), never one already in today's
 * plan. 2–4 questions when there's enough to ask about.
 */
function chooseRetrieval(
  input: SessionPlannerInput,
  todaysSkillIds: readonly string[],
  usedSkillIds: ReadonlySet<string>,
  hasItems: (skillId: string) => boolean,
  timing: SessionTiming,
): string[] {
  const today = todaysSkillIds.slice(0, timing.maximumRetrievalOnTodaysSkills);
  const latestPractice = new Date(input.now.getTime() - timing.minimumRetrievalGapHours * 3_600_000).toISOString();
  const earlier = [...input.snapshot.values()]
    .filter(
      (row) =>
        (row.status === "learning" || row.status === "mastered" || row.status === "due") &&
        row.lastDirectAttemptAt !== null &&
        millisecondsBetween(row.lastDirectAttemptAt, latestPractice) >= 0 &&
        !usedSkillIds.has(row.skillId) &&
        hasItems(row.skillId) &&
        input.graph.skill(row.skillId) !== undefined,
    )
    .sort(
      (first, second) =>
        Date.parse(first.lastDirectAttemptAt!) - Date.parse(second.lastDirectAttemptAt!) || compareStrings(first.skillId, second.skillId),
    )
    .map((row) => row.skillId);
  return [...today, ...earlier].slice(0, timing.maximumRetrievalQuestions);
}

// MARK: Coverage (rule 15)

export type ClusterCoverage = {
  cluster: string;
  strand: string;
  goalSkillIds: string[];
  /** Goal skills known (placement or inference) or mastered. */
  known: number;
  /** Goal skills being worked on (tutor or review attempts, not known yet). */
  learning: number;
  /** Goal skills nobody has touched. */
  untouched: number;
};

export type SyllabusCoverage = {
  goalSkillCount: number;
  knownGoalSkillCount: number;
  /** Known or being learned: the share of the syllabus the tutoring has reached. */
  startedGoalSkillCount: number;
  /** startedGoalSkillCount / goalSkillCount (0 without goals). */
  startedShare: number;
  clusters: ClusterCoverage[];
};

/** How much of the route's goal syllabus is known or under way, by cluster (sorted by cluster ID). */
export function syllabusCoverage(graph: LearnerGraphView, snapshot: LearnerSnapshot, goalSkillIds: readonly string[]): SyllabusCoverage {
  const byCluster = new Map<string, ClusterCoverage>();
  let known = 0;
  let learning = 0;
  const uniqueGoals = [...new Set(goalSkillIds)];
  for (const goalSkillId of uniqueGoals) {
    const skill = graph.skill(goalSkillId);
    const clusterId = skill?.cluster ?? "";
    let cluster = byCluster.get(clusterId);
    if (!cluster) {
      cluster = { cluster: clusterId, strand: skill?.strand ?? "", goalSkillIds: [], known: 0, learning: 0, untouched: 0 };
      byCluster.set(clusterId, cluster);
    }
    cluster.goalSkillIds.push(goalSkillId);
    const row = snapshot.get(goalSkillId);
    if (row?.knowledge === "known" || row?.status === "mastered" || row?.status === "due") {
      cluster.known += 1;
      known += 1;
    } else if (row?.status === "learning") {
      cluster.learning += 1;
      learning += 1;
    } else {
      cluster.untouched += 1;
    }
  }
  const clusters = [...byCluster.values()].sort((first, second) => compareStrings(first.cluster, second.cluster));
  for (const cluster of clusters) cluster.goalSkillIds.sort(compareStrings);
  return {
    goalSkillCount: uniqueGoals.length,
    knownGoalSkillCount: known,
    startedGoalSkillCount: known + learning,
    startedShare: uniqueGoals.length > 0 ? roundMinutes((known + learning) / uniqueGoals.length) : 0,
    clusters,
  };
}

// MARK: The remediation cap (rule 15)

export type RemediationCap = {
  /** From here the turn brief says to wrap the item up: the ladder may go to the worked solution. */
  wrapUpAfterMs: number;
  /** From here the solution is gone through, one your-turn problem follows, and the skill is deferred. */
  moveOnAfterMs: number;
};

/** About 5–7 minutes of remediation per item (rule 15). */
export const defaultRemediationCap: RemediationCap = Object.freeze({ wrapUpAfterMs: 5 * 60_000, moveOnAfterMs: 7 * 60_000 });

export type RemediationCapStatus = { status: "none" | "within" | "wrap-up" | "move-on"; elapsedMs: number };

/**
 * Where an item's remediation stands. It starts at the first wrong answer
 * (or "I don't know") on the item and runs through hints, re-teaching and
 * prerequisite probes until the item is answered right.
 */
export function remediationCapStatus(startedAt: string | null, at: string, cap: RemediationCap = defaultRemediationCap): RemediationCapStatus {
  if (startedAt === null) return { status: "none", elapsedMs: 0 };
  const elapsedMs = Math.max(0, millisecondsBetween(startedAt, at));
  if (elapsedMs >= cap.moveOnAfterMs) return { status: "move-on", elapsedMs };
  if (elapsedMs >= cap.wrapUpAfterMs) return { status: "wrap-up", elapsedMs };
  return { status: "within", elapsedMs };
}

// MARK: Helpers

function roundMinutes(value: number): number {
  return Math.round(value * 100) / 100;
}
