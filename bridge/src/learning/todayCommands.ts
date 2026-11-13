// Today (decision 10; docs/learning-protocol.md "Today"): today_get and
// set_exam_date.
//
// The hero says what to do now, in this order: the map isn't ready; pick a
// route; finish the placement test under way; take one; then today's
// session, planned as the tutor will plan it (tutor/sessionPlanner.ts, plan
// §6.4: a quick win, due reviews at most 30%, one or two outer-fringe
// skills, a problem on your own, closing retrieval), or "all caught up"
// when it has nothing new and nothing due. The rest is the record: due
// reviews, the streak (learningActivity.ts), the gaps fixed this week, the
// exam countdown, and progress by strand, by week and against placement.
//
// Works with no graph and no student: the hero says which.
//
// today_get may name the session length the student uses on Learn
// (`sessionMinutes`), so the plan Today shows is the one Learn starts.

import type { PlacementResult } from "../learner/placement.js";
import { placementResultFormat } from "../learner/placement.js";
import type { LearnerModel } from "../learner/learnerModel.js";
import type { PlacementRecord, StudentRecord } from "../learner/learnerStore.js";
import type { LearnerSnapshot } from "../learner/learnerTypes.js";
import { readReviewCards, reviewQueue, type ReviewQueue } from "../reviews/reviewCards.js";
import { planTutorSession } from "../tutor/sessionPlanner.js";
import { dailyActivity, startOfLocalWeek, streakSummary, weeklyMinutes, type DailyActivity } from "./learningActivity.js";
import type { LearningCommandContext } from "./learningCommands.js";
import {
  LearningCommandError,
  type ActiveMisconception,
  type GapsFixed,
  type PlacementComparison,
  type ProgressSummary,
  type SetExamDateCommand,
  type SetExamDateReply,
  type StrandProgress,
  type TodayGetCommand,
  type TodayGetReply,
  type TodayHero,
  type TodaySummary,
} from "./learningProtocol.js";
import { isMasteredStatus, placementFacts, syncStudentReviewCards } from "./learnerViews.js";
import { graphStatusMessages, type LearningGraph, type LearningRuntime } from "./learningRuntime.js";
import { planPreviewItem } from "./planPreview.js";

/** Today's session length, as the tutor plans it by default (tutorSessions.ts defaultTutorSessionMinutes). */
export const todaySessionMinutes = 30;

/** The lengths a session may be planned at, as the tutor clamps them (tutorSessions.ts). */
export const todaySessionMinutesRange = Object.freeze({ minimum: 5, maximum: 120 });

/** today_get's sessionMinutes, rounded and kept in range; the default when missing or not a number. */
export function todaySessionMinutesFor(requested: unknown): number {
  if (typeof requested !== "number" || !Number.isFinite(requested)) return todaySessionMinutes;
  return Math.min(todaySessionMinutesRange.maximum, Math.max(todaySessionMinutesRange.minimum, Math.round(requested)));
}

function hero(state: TodayHero["state"], fields: Partial<TodayHero> = {}): TodayHero {
  return {
    state,
    estimatedMinutes: null,
    planPreview: [],
    placementAnsweredCount: null,
    placementAboutTotal: null,
    nextReviewAt: null,
    message: null,
    ...fields,
  };
}

/** What the last tutor session asked the next plan to skip or carry on (the step machine's summary). */
function lastTutorSummary(runtime: LearningRuntime, studentId: string): { deferredSkillIds: Set<string>; resumeSkillId: string | undefined } {
  const session = runtime.store
    .listSessions(studentId)
    .filter((candidate) => candidate.kind === "tutor" && candidate.summary)
    .at(-1);
  const summary = (session?.summary ?? {}) as { deferredSkillIds?: unknown; resumeSkillId?: unknown };
  const deferred = Array.isArray(summary.deferredSkillIds) ? summary.deferredSkillIds.filter((id): id is string => typeof id === "string") : [];
  return { deferredSkillIds: new Set(deferred), resumeSkillId: typeof summary.resumeSkillId === "string" ? summary.resumeSkillId : undefined };
}

function sessionHero(
  runtime: LearningRuntime,
  graph: LearningGraph,
  model: LearnerModel,
  studentId: string,
  snapshot: LearnerSnapshot,
  queue: ReviewQueue,
  sessionMinutes: number,
): TodayHero {
  const { deferredSkillIds, resumeSkillId } = lastTutorSummary(runtime, studentId);
  const plan = planTutorSession({
    graph: model.graph,
    snapshot,
    goalSkillIds: model.goalSkillIds(studentId),
    dueReviews: queue.due.map((review) => ({ skillId: review.skillId, dueAt: review.dueAt })),
    now: runtime.now(),
    sessionMinutes,
    deferredSkillIds,
    resumeSkillId,
    hasPracticeItems: (skillId) => graph.gradableItemsForSkill(skillId).length > 0,
  });
  const hasWork = plan.segments.some((segment) => segment.kind === "new-skill" || segment.kind === "review");
  if (!hasWork) return hero("all-caught-up", { nextReviewAt: queue.nextDueAt });
  const name = (skillId: string) => graph.skill(skillId)?.name ?? skillId;
  return hero("ready", { estimatedMinutes: plan.estimatedMinutes, planPreview: plan.segments.map((segment) => planPreviewItem(segment, name)) });
}

function storedResult(record: PlacementRecord): PlacementResult | null {
  const result = record.result as PlacementResult | null;
  return result?.format === placementResultFormat ? result : null;
}

/**
 * Gaps the student closed this week (Monday onwards): skills first mastered
 * this week that their placement before then found unknown, or, with no
 * placement before then, that their old syllabus never taught (route gaps).
 * A skill mastered while a placement test ran was known all along: the test
 * found it, nobody fixed it.
 */
function gapsFixedThisWeek(runtime: LearningRuntime, graph: LearningGraph, model: LearnerModel, student: StudentRecord, snapshot: LearnerSnapshot): GapsFixed {
  const now = runtime.now().toISOString();
  const weekStart = startOfLocalWeek(runtime.now()).getTime();
  const placements = runtime.store.listPlacements(student.studentId);
  const finished = placements.filter((placement) => placement.status === "finished" && placement.finishedAt);
  const priors = model.routePriors(student.studentId).priorBySkillId;
  const skills: GapsFixed["skills"] = [];
  for (const card of readReviewCards(runtime.store, student.studentId).values()) {
    const fixedAt = card.record.firstMasteredAt;
    if (Date.parse(fixedAt) < weekStart || !isMasteredStatus(snapshot.get(card.skillId)?.status)) continue;
    const skill = graph.skill(card.skillId);
    if (!skill) continue;
    if (placements.some((placement) => placement.startedAt <= fixedAt && fixedAt <= (placement.finishedAt ?? now))) continue;
    const placementBefore = finished.filter((placement) => placement.finishedAt! <= fixedAt).at(-1);
    const result = placementBefore ? storedResult(placementBefore) : null;
    const wasGap = result ? result.unknownSkillIds.includes(card.skillId) : priors.get(card.skillId)?.basis === "route-gap";
    if (wasGap) skills.push({ skillId: card.skillId, name: skill.name, fromGradeLabel: skill.gradeLabel, fixedAt });
  }
  skills.sort((first, second) => second.fixedAt.localeCompare(first.fixedAt) || (first.skillId < second.skillId ? -1 : 1));
  return { count: skills.length, skills };
}

function strandProgress(graph: LearningGraph, model: LearnerModel, studentId: string, snapshot: LearnerSnapshot): StrandProgress[] {
  const scope = model.scopeSkillIds(studentId);
  const strands: StrandProgress[] = [];
  for (const strand of graph.content.strands) {
    const skillIds = graph.content.skills.filter((skill) => skill.strand === strand.id && scope.has(skill.id)).map((skill) => skill.id);
    if (skillIds.length === 0) continue;
    const masteredCount = skillIds.filter((skillId) => isMasteredStatus(snapshot.get(skillId)?.status)).length;
    const knownCount = skillIds.filter((skillId) => snapshot.get(skillId)?.status === "known").length;
    strands.push({ strandId: strand.id, name: strand.name, skillCount: skillIds.length, masteredCount, knownCount, share: (masteredCount + knownCount) / skillIds.length });
  }
  return strands;
}

/** Misconceptions still showing in recent attempts, most recently seen first. */
function activeMisconceptions(runtime: LearningRuntime, graph: LearningGraph, studentId: string, snapshot: LearnerSnapshot): ActiveMisconception[] {
  const active = [...snapshot.values()].filter((row) => row.activeMisconceptionIds.length > 0);
  if (active.length === 0) return [];
  const lastSeen = new Map<string, string>();
  for (const evidence of runtime.store.listEvidence(studentId)) {
    for (const misconceptionId of evidence.misconceptionIds) lastSeen.set(`${evidence.skillId}\u0000${misconceptionId}`, evidence.recordedAt);
  }
  const notes: ActiveMisconception[] = [];
  for (const row of active) {
    for (const misconceptionId of row.activeMisconceptionIds) {
      notes.push({
        misconceptionId,
        text: graph.misconception(misconceptionId)?.text ?? "",
        skillId: row.skillId,
        skillName: graph.skill(row.skillId)?.name ?? row.skillId,
        lastSeenAt: lastSeen.get(`${row.skillId}\u0000${misconceptionId}`) ?? row.lastDirectAttemptAt ?? "",
      });
    }
  }
  return notes.sort((first, second) => second.lastSeenAt.localeCompare(first.lastSeenAt) || (first.misconceptionId < second.misconceptionId ? -1 : 1));
}

/** The known share of the latest placement's scope, then and now. */
function placementComparison(runtime: LearningRuntime, studentId: string, snapshot: LearnerSnapshot): PlacementComparison | null {
  const latest = runtime.store
    .listPlacements(studentId)
    .filter((placement) => placement.status === "finished")
    .at(-1);
  const result = latest ? storedResult(latest) : null;
  if (!result) return null;
  const scope = [...result.knownSkillIds, ...result.unknownSkillIds, ...result.uncertainSkillIds];
  if (scope.length === 0) return null;
  const knownNow = scope.filter((skillId) => snapshot.get(skillId)?.knowledge === "known").length;
  return { knownShareAtPlacement: result.knownSkillIds.length / scope.length, knownShareNow: knownNow / scope.length };
}

export function todaySummary(runtime: LearningRuntime, options: { sessionMinutes?: number | null } = {}): TodaySummary {
  const now = runtime.now();
  const graph = runtime.graph;
  const student = runtime.localStudent();
  const activity: DailyActivity = student
    ? dailyActivity(runtime.store.listSessions(student.studentId), runtime.store.listEvidence(student.studentId), now)
    : { minutesByDay: new Map(), activeDays: new Set() };
  const summary: TodaySummary = {
    graph: runtime.graphStatus,
    generatedAt: now.toISOString(),
    hero: hero("graph-not-ready", { message: runtime.graphStatus.message ?? graphStatusMessages.building }),
    dueReviews: { count: 0, skills: [] },
    streak: streakSummary(activity, now),
    gapsFixedThisWeek: { count: 0, skills: [] },
    exam: student ? runtime.exam(student.studentId) : null,
    progress: { strands: [], weeklyMinutes: weeklyMinutes(activity, now), activeMisconceptions: [], placementComparison: null },
  };
  const model = runtime.learnerModel;
  if (!graph || !model || !graph.isReady()) return summary;
  if (!student || !student.routeId || !graph.route(student.routeId)) return { ...summary, hero: hero("needs-route") };

  syncStudentReviewCards(runtime, student.studentId);
  const snapshot = model.snapshot(student.studentId, { at: now });
  const queue = reviewQueue({
    model,
    studentId: student.studentId,
    now,
    isReviewable: (skillId) => graph.gradableItemsForSkill(skillId).length > 0,
  });
  const progress: ProgressSummary = {
    ...summary.progress,
    strands: strandProgress(graph, model, student.studentId, snapshot),
    activeMisconceptions: activeMisconceptions(runtime, graph, student.studentId, snapshot),
    placementComparison: placementComparison(runtime, student.studentId, snapshot),
  };
  const placements = runtime.store.listPlacements(student.studentId);
  const inProgress = placements.filter((placement) => placement.status === "in-progress").at(-1);
  let todayHero: TodayHero;
  if (inProgress) {
    const facts = placementFacts(inProgress);
    todayHero = hero("placement-in-progress", { placementAnsweredCount: facts.answeredCount, placementAboutTotal: facts.aboutTotal });
  } else if (!placements.some((placement) => placement.status === "finished")) {
    todayHero = hero("needs-placement");
  } else {
    todayHero = sessionHero(runtime, graph, model, student.studentId, snapshot, queue, todaySessionMinutesFor(options.sessionMinutes));
  }
  return {
    ...summary,
    hero: todayHero,
    dueReviews: {
      count: queue.due.length,
      skills: queue.due.map((review) => ({
        skillId: review.skillId,
        name: graph.skill(review.skillId)?.name ?? review.skillId,
        gradeLabel: graph.gradeLabel(review.skillId),
        dueAt: review.dueAt,
      })),
    },
    gapsFixedThisWeek: gapsFixedThisWeek(runtime, graph, model, student, snapshot),
    progress,
  };
}

export function handleTodayGet(command: TodayGetCommand, context: LearningCommandContext): TodayGetReply {
  return { today: todaySummary(context.runtime, { sessionMinutes: command.sessionMinutes }) };
}

export function handleSetExamDate(command: SetExamDateCommand, context: LearningCommandContext): SetExamDateReply {
  const { runtime, emitEvent } = context;
  if (command.date !== null && typeof command.date !== "string") throw new LearningCommandError("invalid-request", "The exam date must be YYYY-MM-DD, or nothing to clear it.");
  const label = typeof command.label === "string" ? command.label : null;
  const student = runtime.requireStudent();
  const exam = runtime.setExam(student.studentId, command.date, label);
  emitEvent({ type: "event", event: "learner_updated", reason: "exam-date", changedSkillIds: [] });
  return { exam };
}
