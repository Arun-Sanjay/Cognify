// The placement test (decision 5; docs/learning-protocol.md "Placement"):
// placement_start, placement_resume, placement_answer, placement_pause,
// placement_abandon and placement_result.
//
// The test is learner/placementSession.ts's PlacementSession on the learner
// model and the graph's placement item bank; answers are graded by code
// (gradeAnswer.ts). The app never hears right or wrong while the test runs
// (each answer gets "Got it."), nor which question is the held-out one: the
// question view is the presented item and its number, nothing more.
//
// The session on screen is kept in memory (learningCommandState.ts). After a
// bridge restart or a graph reload it is gone, but the placement's progress
// is in learner.sqlite, so the next answer or resume carries on in a new
// sitting and asks the same question again (the choice is deterministic).

import type { CompiledItem } from "../graph/compileGraph.js";
import type { PlacementRecord } from "../learner/learnerStore.js";
import { placementResultFormat, type PlacementResult } from "../learner/placement.js";
import { PlacementSession } from "../learner/placementSession.js";
import { gradeAnswer } from "./gradeAnswer.js";
import { presentItem } from "./itemPresentation.js";
import { learningCommandState } from "./learningCommandState.js";
import type { LearningCommandContext } from "./learningCommands.js";
import {
  LearningCommandError,
  type PlacementAbandonCommand,
  type PlacementAnswerCommand,
  type PlacementAnswerReply,
  type PlacementPauseCommand,
  type PlacementResultCommand,
  type PlacementResultReply,
  type PlacementResultView,
  type PlacementResumeCommand,
  type PlacementSkillNote,
  type PlacementStartCommand,
  type PlacementState,
  type PlacementStateReply,
} from "./learningProtocol.js";
import { placementFacts, syncStudentReviewCards } from "./learnerViews.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";

/** The only thing the student hears after an answer (decision 5). */
export const placementAcknowledgement = "Got it.";

const placementWords = {
  inProgress: "You have a placement test under way. Carry on with it, or start again.",
  noPlacement: "There's no placement test to carry on.",
  noResult: "There's no finished placement test yet.",
  notFinished: "That placement test isn't finished yet.",
  finished: "That placement test is already finished.",
  abandoned: "That placement test was set aside.",
  notOnScreen: "That question isn't the one on screen any more.",
  routeChanged: "Your route changed since that test started, so it was set aside. Start a new one.",
  noItems: "There are no placement questions for your route yet.",
  cannotCheck: "Cognify couldn't check this one. Try writing it another way, or choose I don't know.",
} as const;

// MARK: Views

function strandName(graph: LearningGraph | null, skillId: string): string | null {
  const strandId = graph?.skill(skillId)?.strand;
  return strandId ? (graph?.strand(strandId)?.name ?? null) : null;
}

function sessionState(runtime: LearningRuntime, session: PlacementSession): PlacementState {
  const record = runtime.store.getPlacement(session.placementId);
  const progress = session.progress();
  const question = session.finished ? undefined : session.nextQuestion();
  const item = question ? runtime.graph?.item(question.itemId) : undefined;
  return {
    placementId: session.placementId,
    status: session.finished ? "finished" : "in-progress",
    startedAt: record?.startedAt ?? progress.sittings[0]?.startedAt ?? runtime.now().toISOString(),
    answeredCount: progress.answers.length,
    aboutTotal: progress.parameters.maxQuestions,
    sitting: progress.sittings.at(-1)?.sitting ?? 1,
    // The purpose (held-out or not) never leaves the bridge: the view is the item and its number.
    question: question && item ? { questionNumber: question.questionNumber, item: presentItem(item), strandName: strandName(runtime.graph, question.skillId) } : null,
  };
}

/** A placement with no sitting open: paused when still in progress. */
function recordState(record: PlacementRecord): PlacementState {
  const facts = placementFacts(record);
  return {
    placementId: record.placementId,
    status: record.status === "in-progress" ? "paused" : record.status,
    startedAt: record.startedAt,
    answeredCount: facts.answeredCount,
    aboutTotal: facts.aboutTotal,
    sitting: facts.sitting,
    question: null,
  };
}

function skillNote(graph: LearningGraph | null, skillId: string, fallback?: { name?: string; cluster?: string; strand?: string; grade?: number; gradeLabel?: string }): PlacementSkillNote {
  const skill = graph?.skill(skillId);
  return {
    skillId,
    name: skill?.name ?? fallback?.name ?? skillId,
    clusterId: skill?.cluster ?? fallback?.cluster ?? "",
    strandId: skill?.strand ?? fallback?.strand ?? "",
    grade: skill?.grade ?? fallback?.grade ?? 0,
    gradeLabel: skill?.gradeLabel ?? fallback?.gradeLabel ?? "",
  };
}

/**
 * "Where your foundations break", from the stored result. Never the
 * held-out question: the result's `heldOut` and `answers` stay in the bridge.
 */
export function placementResultView(record: PlacementRecord, graph: LearningGraph | null): PlacementResultView {
  const result = record.result as PlacementResult | null;
  if (!result || result.format !== placementResultFormat) throw new LearningCommandError("conflict", placementWords.notFinished);
  return {
    placementId: record.placementId,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt ?? record.startedAt,
    questionsAsked: result.questionsAsked,
    scopeSize: result.scopeSize,
    classifiedShare: result.classifiedShare,
    knownCount: result.knownSkillIds.length,
    unknownCount: result.unknownSkillIds.length,
    uncertainCount: result.uncertainSkillIds.length,
    foundationBreaks: result.foundationBreaks.map((foundationBreak) => ({
      ...skillNote(graph, foundationBreak.skillId, foundationBreak),
      neverTaughtBefore: foundationBreak.priorBasis === "route-gap",
      unlockedGoalSkillCount: foundationBreak.unlockedGoalSkillCount,
    })),
    clusters: result.clusters.map((cluster) => ({
      clusterId: cluster.clusterId,
      name: graph?.cluster(cluster.clusterId)?.name ?? cluster.clusterId,
      strandId: cluster.strand,
      verdict: cluster.verdict,
      skillCount: cluster.skillCount,
      knownCount: cluster.knownCount,
      unknownCount: cluster.unknownCount,
      uncertainCount: cluster.uncertainCount,
      gapsFromGradeLabel: cluster.gapsFromGradeLabel,
      routeGapCount: cluster.routeGapCount,
      gapSkillIds: cluster.gapSkills.map((skill) => skill.skillId),
    })),
    gapsByGrade: result.gapsByGrade.map((grade) => ({ ...grade })),
    nextSkills: result.nextSkills.map((candidate) => ({ ...skillNote(graph, candidate.skillId), unlockedGoalSkillCount: candidate.unlockedGoalSkillCount })),
    readySkillIds: [...result.outerFringeSkillIds],
  };
}

// MARK: Sessions

function studentPlacement(runtime: LearningRuntime, studentId: string, placementId: string): PlacementRecord {
  const record = runtime.store.getPlacement(placementId);
  if (!record || record.studentId !== studentId) throw new LearningCommandError("no-placement", placementWords.noPlacement);
  return record;
}

function closeOpenSittings(runtime: LearningRuntime, placementId: string, studentId: string): void {
  for (const session of runtime.store.listSessions(studentId)) {
    if (session.placementId === placementId && session.endedAt === null) runtime.store.endSession(session.sessionId, { endedAt: runtime.now() });
  }
}

/**
 * Sets an in-progress placement aside (abandoned): its answers stay in the
 * evidence log, because they are real evidence. Used by placement_abandon,
 * a forced restart and a route change.
 */
function abandonRecord(context: LearningCommandContext, record: PlacementRecord): void {
  const { runtime } = context;
  const state = learningCommandState(runtime);
  if (state.placement?.placementId === record.placementId && !state.placement.finished) {
    state.placement.abandon();
  } else {
    runtime.store.transaction(() => {
      runtime.store.finishPlacement(record.placementId, { status: "abandoned", finishedAt: runtime.now() });
      closeOpenSittings(runtime, record.placementId, record.studentId);
    });
  }
  if (state.placement?.placementId === record.placementId) state.placement = null;
}

/** For a route change: abandons the student's placement in progress, if any, and says which. */
export function setAsidePlacementInProgress(context: LearningCommandContext, studentId: string): string | null {
  const record = context.runtime.store
    .listPlacements(studentId)
    .filter((placement) => placement.status === "in-progress")
    .at(-1);
  if (!record) return null;
  abandonRecord(context, record);
  return record.placementId;
}

/** The session for an in-progress placement: the open one, or a new sitting of it. */
function sessionFor(context: LearningCommandContext, record: PlacementRecord): PlacementSession {
  const { runtime } = context;
  const state = learningCommandState(runtime);
  if (state.placement?.placementId === record.placementId && !state.placement.finished) return state.placement;
  const student = runtime.requireStudent();
  if (student.routeId !== record.routeId) {
    abandonRecord(context, record);
    throw new LearningCommandError("no-placement", placementWords.routeChanged);
  }
  const graph = runtime.requireGraph();
  const model = runtime.requireModel();
  let session: PlacementSession;
  try {
    session = PlacementSession.resume({ model, itemBank: graph.placementItemBank(), placementId: record.placementId, now: runtime.now });
  } catch (error) {
    throw new LearningCommandError("conflict", `Cognify couldn't carry on that placement test: ${(error as Error).message}`);
  }
  state.placement = session;
  return session;
}

function announcePlacement(context: LearningCommandContext): void {
  context.emitEvent({ type: "event", event: "learner_updated", reason: "placement", changedSkillIds: [] });
}

/** Whether the route's scope has any question the test may ask. */
function scopeHasQuestions(runtime: LearningRuntime, studentId: string): boolean {
  const model = runtime.requireModel();
  const bank = runtime.requireGraph().placementItemBank();
  for (const skillId of model.scopeSkillIds(studentId)) {
    if (bank.itemsForSkill(skillId).some((item) => item.itemKind !== "worked")) return true;
  }
  return false;
}

// MARK: Commands

export function handlePlacementStart(command: PlacementStartCommand, context: LearningCommandContext): PlacementStateReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const graph = runtime.requireGraph();
  const model = runtime.requireModel();
  const state = learningCommandState(runtime);
  const current = PlacementSession.resumablePlacement(model, student.studentId);
  if (current) {
    if (!command.abandonCurrent) throw new LearningCommandError("placement-in-progress", placementWords.inProgress);
    abandonRecord(context, current);
  }
  if (!scopeHasQuestions(runtime, student.studentId)) throw new LearningCommandError("no-items", placementWords.noItems);
  const session = PlacementSession.start({
    model,
    itemBank: graph.placementItemBank(),
    studentId: student.studentId,
    now: runtime.now,
    // A fixed seed: a new student on the same route who gives the same answers
    // always gets the same test (the owner demos it from a written answer key).
    seed: state.settings.placementSeed ?? 7,
  });
  state.placement = session;
  const placement = sessionState(runtime, session);
  announcePlacement(context);
  return { placement };
}

export function handlePlacementResume(command: PlacementResumeCommand, context: LearningCommandContext): PlacementStateReply {
  void command;
  const { runtime } = context;
  const student = runtime.requireStudent();
  const model = runtime.requireModel();
  const state = learningCommandState(runtime);
  const open = state.placement;
  if (open && open.studentId === student.studentId && !open.finished) return { placement: sessionState(runtime, open) };
  const record = PlacementSession.resumablePlacement(model, student.studentId);
  if (!record) throw new LearningCommandError("no-placement", placementWords.noPlacement);
  const session = sessionFor(context, record);
  announcePlacement(context);
  return { placement: sessionState(runtime, session) };
}

export function handlePlacementAnswer(command: PlacementAnswerCommand, context: LearningCommandContext): PlacementAnswerReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const graph = runtime.requireGraph();
  runtime.requireModel();
  const record = studentPlacement(runtime, student.studentId, command.placementId);
  if (record.status === "finished") throw new LearningCommandError("conflict", placementWords.finished);
  if (record.status === "abandoned") throw new LearningCommandError("conflict", placementWords.abandoned);
  const session = sessionFor(context, record);
  const question = session.nextQuestion();
  if (!question) throw new LearningCommandError("conflict", placementWords.finished);
  if (question.itemId !== command.itemId) throw new LearningCommandError("conflict", placementWords.notOnScreen);
  const item: CompiledItem | undefined = graph.item(question.itemId);
  if (!item) throw new LearningCommandError("conflict", placementWords.notOnScreen);

  const graded = gradeAnswer(item, command.answer, { misconception: (id) => graph.misconception(id) });
  if (!graded.evidence) {
    // Nothing is recorded: the student fixes the answer, or says they don't know.
    throw new LearningCommandError("invalid-request", graded.verdict === "unreadable" ? graded.feedbackMarkdown : placementWords.cannotCheck);
  }
  const outcome = session.answer({
    itemId: question.itemId,
    outcome: graded.evidence.outcome,
    gradedBy: graded.evidence.gradedBy,
    gradedCorrectness: graded.evidence.gradedCorrectness,
    misconceptionIds: graded.evidence.misconceptionIds,
    timeTakenMs: validTime(command.timeTakenMs),
  });
  syncStudentReviewCards(runtime, student.studentId);
  const placement = sessionState(runtime, session);
  let result: PlacementResultView | null = null;
  if (outcome.result) {
    const finished = runtime.store.getPlacement(session.placementId);
    if (finished) result = placementResultView(finished, graph);
    learningCommandState(runtime).placement = null;
    announcePlacement(context);
  }
  return { placement, acknowledgement: placementAcknowledgement, result };
}

export function handlePlacementPause(command: PlacementPauseCommand, context: LearningCommandContext): PlacementStateReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const record = studentPlacement(runtime, student.studentId, command.placementId);
  if (record.status !== "in-progress") return { placement: recordState(record) };
  const state = learningCommandState(runtime);
  if (state.placement?.placementId === record.placementId) {
    state.placement.pause();
    state.placement = null;
  } else {
    closeOpenSittings(runtime, record.placementId, student.studentId);
  }
  announcePlacement(context);
  return { placement: recordState(studentPlacement(runtime, student.studentId, command.placementId)) };
}

export function handlePlacementAbandon(command: PlacementAbandonCommand, context: LearningCommandContext): PlacementStateReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const record = studentPlacement(runtime, student.studentId, command.placementId);
  if (record.status === "finished") throw new LearningCommandError("conflict", placementWords.finished);
  if (record.status === "in-progress") {
    abandonRecord(context, record);
    announcePlacement(context);
  }
  return { placement: recordState(studentPlacement(runtime, student.studentId, command.placementId)) };
}

export function handlePlacementResult(command: PlacementResultCommand, context: LearningCommandContext): PlacementResultReply {
  const { runtime } = context;
  const student = runtime.requireStudent();
  const record = command.placementId
    ? studentPlacement(runtime, student.studentId, command.placementId)
    : runtime.store
        .listPlacements(student.studentId)
        .filter((placement) => placement.status === "finished")
        .at(-1);
  if (!record) throw new LearningCommandError("no-placement", placementWords.noResult);
  if (record.status !== "finished") throw new LearningCommandError("conflict", placementWords.notFinished);
  return { result: placementResultView(record, runtime.graph) };
}

/** A time the learner model accepts: a whole, non-negative number of milliseconds, or nothing. */
export function validTime(timeTakenMs: number | null | undefined): number | null {
  return typeof timeTakenMs === "number" && Number.isFinite(timeTakenMs) && timeTakenMs >= 0 ? Math.round(timeTakenMs) : null;
}
