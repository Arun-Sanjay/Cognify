// Dispatches every learning command except the tutor's (those go to
// tutorCommands.ts from main.ts) to the file that answers it:
//
//   graphCommands.ts      graph_get
//   learnerCommands.ts    learner_get, routes_list, learner_enrol, learner_change_route,
//                         learner_export, learner_erase, learner_set_language
//   placementCommands.ts  placement_start, placement_resume, placement_answer,
//                         placement_pause, placement_abandon, placement_result
//   practiceCommands.ts   practice_next, practice_submit, practice_hint
//   reviewCommands.ts     review_next, review_submit, review_hint
//   todayCommands.ts      today_get, set_exam_date
//
// Before each command the runtime checks whether graph.json changed (a stat,
// decision 3) and, if it did, the app is told (graph_updated, and
// learner_updated "rebuilt" when a student's cache was rebuilt with it).
// A handler throws LearningCommandError for anything the app should hear
// about; main.ts turns it into ok: false with the message and the code.

import { handleGraphGet } from "./graphCommands.js";
import { handleSkillForecastGet } from "./forecastCommands.js";
import {
  handleLearnerChangeRoute,
  handleLearnerEnrol,
  handleLearnerErase,
  handleLearnerExport,
  handleLearnerGet,
  handleLearnerSetLanguage,
  handleRoutesList,
} from "./learnerCommands.js";
import type { LearningBridgeEvent, LearningCommand, LearningCommandType, LearningReplyByCommand } from "./learningProtocol.js";
import type { LearningRuntime } from "./learningRuntime.js";
import {
  handlePlacementAbandon,
  handlePlacementAnswer,
  handlePlacementPause,
  handlePlacementResult,
  handlePlacementResume,
  handlePlacementStart,
} from "./placementCommands.js";
import { handlePracticeHint, handlePracticeNext, handlePracticeSubmit } from "./practiceCommands.js";
import { handleReviewHint, handleReviewNext, handleReviewSubmit } from "./reviewCommands.js";
import { handleSetExamDate, handleTodayGet } from "./todayCommands.js";

export type LearningEventEmitter = (event: LearningBridgeEvent) => void;

/** What every handler gets besides its command. */
export type LearningCommandContext = {
  runtime: LearningRuntime;
  /** Sends an event to the app (learner_updated after anything that changes the student). */
  emitEvent: LearningEventEmitter;
};

/** The runtime, or a function that opens it on first use (main.ts opens it lazily, never blocking "ready"). */
export type LearningRuntimeSource = LearningRuntime | (() => LearningRuntime);

export type LearningCommandHandlerFor<Command extends LearningCommand> = (
  command: Command,
  context: LearningCommandContext,
) => LearningReplyByCommand[Command["type"]] | Promise<LearningReplyByCommand[Command["type"]]>;

export type LearningCommandHandlers = {
  [Type in LearningCommandType]: LearningCommandHandlerFor<Extract<LearningCommand, { type: Type }>>;
};

/** Which function answers which command. */
export const learningCommandHandlers: LearningCommandHandlers = {
  graph_get: handleGraphGet,
  learner_get: handleLearnerGet,
  routes_list: handleRoutesList,
  learner_enrol: handleLearnerEnrol,
  learner_change_route: handleLearnerChangeRoute,
  placement_start: handlePlacementStart,
  placement_resume: handlePlacementResume,
  placement_answer: handlePlacementAnswer,
  placement_pause: handlePlacementPause,
  placement_abandon: handlePlacementAbandon,
  placement_result: handlePlacementResult,
  practice_next: handlePracticeNext,
  practice_submit: handlePracticeSubmit,
  practice_hint: handlePracticeHint,
  review_next: handleReviewNext,
  review_submit: handleReviewSubmit,
  review_hint: handleReviewHint,
  today_get: handleTodayGet,
  skill_forecast_get: handleSkillForecastGet,
  set_exam_date: handleSetExamDate,
  learner_export: handleLearnerExport,
  learner_erase: handleLearnerErase,
  learner_set_language: handleLearnerSetLanguage,
};

export function resolveLearningRuntime(source: LearningRuntimeSource): LearningRuntime {
  return typeof source === "function" ? source() : source;
}

/** Reloads graph.json when it changed and tells the app. Tutor commands call this too. */
export function announceGraphChanges(runtime: LearningRuntime, emitEvent: LearningEventEmitter): void {
  const { changed } = runtime.refreshGraph();
  if (!changed) return;
  emitEvent({ type: "event", event: "graph_updated", graph: runtime.graphStatus });
  if (runtime.localStudent()) emitEvent({ type: "event", event: "learner_updated", reason: "rebuilt", changedSkillIds: [] });
}

/**
 * The handler main.ts calls for every LearningCommand: resolves the runtime,
 * notices a changed graph, and runs the command's function. `handlers` is
 * for tests.
 */
export function createLearningCommandHandler(
  runtime: LearningRuntimeSource,
  emitEvent: LearningEventEmitter,
  handlers: LearningCommandHandlers = learningCommandHandlers,
): (command: LearningCommand) => Promise<unknown> {
  return async (command) => {
    const resolvedRuntime = resolveLearningRuntime(runtime);
    announceGraphChanges(resolvedRuntime, emitEvent);
    const handler = handlers[command.type] as (command: LearningCommand, context: LearningCommandContext) => unknown;
    return await handler(command, { runtime: resolvedRuntime, emitEvent });
  };
}
