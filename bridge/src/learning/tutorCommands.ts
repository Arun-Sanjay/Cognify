// The tutor session inside a chat (decision 9; docs/learning-protocol.md
// "Tutor sessions"): start_tutor_session, submit_answer, tutor_dont_know,
// tutor_help, tutor_continue, end_tutor_session and tutor_get. main.ts sends
// every TutorCommand here.
//
// The sessions themselves (plan, engine, grading, the saved state, the
// events) are learning/tutorSessions.ts. What only main.ts can do comes in
// through `TutorChatHost`: creating and opening the chat, and running a turn
// of it. A turn command (submit_answer, tutor_dont_know, tutor_help,
// tutor_continue) carries send_message's turn fields (TutorTurnFields), so
// main.ts runs it exactly like a message (turnId from the app, displayText
// saved as the user's message, voice, canvas, pointing and guides as in any
// chat), with the action applied first and the engine's brief and answer
// guard on Claude's reply. It replies once the action is applied
// (TutorActionReply), before Claude's reply ends.

import { announceGraphChanges, resolveLearningRuntime, type LearningEventEmitter, type LearningRuntimeSource } from "./learningCommands.js";
import {
  type AnswerFeedback,
  type EndTutorSessionCommand,
  type EndTutorSessionReply,
  type StartTutorSessionCommand,
  type StartTutorSessionReply,
  type SubmitAnswerCommand,
  type TutorActionReply,
  type TutorCommand,
  type TutorCommandType,
  type TutorContinueCommand,
  type TutorDontKnowCommand,
  type TutorGetCommand,
  type TutorGetReply,
  type TutorHelpCommand,
  type TutorReplyByCommand,
  type TutorStateView,
  type TutorTurnFields,
} from "./learningProtocol.js";
import type { LearningRuntime } from "./learningRuntime.js";
import type { TutorSessions, TutorTurnAction } from "./tutorSessions.js";
import { isBoardPresentation, type ChatSummary } from "../protocol.js";

/** What a tutor turn gives back once its action is applied (its reply streams on as events). */
export type TutorTurnRunResult = { turnId: string; tutor: TutorStateView; feedback: AnswerFeedback | null };

/** What only main.ts can do for the tutor: chats and their turns. */
export interface TutorChatHost {
  /** A new chat for the session (in the subject when projectId is given), named `title`. */
  createTutorChat(request: { projectId: string | null; title: string }): Promise<ChatSummary>;
  chatSummary(chatSessionId: string): Promise<ChatSummary>;
  /** Makes it the chat with the warm Claude session (with the tutor's part of the persona). */
  openTutorChat(chatSessionId: string): Promise<void>;
  /** Runs one turn of the chat like send_message, with `action` applied first. */
  runTutorTurn(fields: TutorTurnFields, action: TutorTurnAction): Promise<TutorTurnRunResult>;
}

export type TutorServices = { sessions: TutorSessions; host: TutorChatHost };

/** What the tutor's handlers get. `services` is main.ts's (tests of the dispatch leave it out). */
export type TutorCommandContext = {
  runtime: LearningRuntime;
  emitEvent: LearningEventEmitter;
  services?: TutorServices;
};

export type TutorCommandHandlerFor<Command extends TutorCommand> = (
  command: Command,
  context: TutorCommandContext,
) => TutorReplyByCommand[Command["type"]] | Promise<TutorReplyByCommand[Command["type"]]>;

export type TutorCommandHandlers = {
  [Type in TutorCommandType]: TutorCommandHandlerFor<Extract<TutorCommand, { type: Type }>>;
};

function requireServices(context: TutorCommandContext): TutorServices {
  if (!context.services) throw new Error("The tutor isn't wired into this bridge");
  return context.services;
}

/**
 * Plans today's session and puts it in a new chat (or picks up today's
 * unfinished one). The app opens the chat, shows Learn, then sends
 * tutor_continue for the first turn. `focusSkillId` (the Map's "Learn
 * this") starts the session on that skill; today's unfinished session is
 * picked up only if it teaches that skill. `language` left out: the
 * student's saved profile. A session picked up carries on in `language`
 * when one is given (the one on Learn now), else in the language chosen in
 * Settings since it began.
 */
export async function handleStartTutorSession(command: StartTutorSessionCommand, context: TutorCommandContext): Promise<StartTutorSessionReply> {
  const { sessions, host } = requireServices(context);
  const focusSkillId = typeof command.focusSkillId === "string" && command.focusSkillId.trim().length > 0 ? command.focusSkillId.trim() : null;
  const resumable = await sessions.findResumableSession({ focusSkillId });
  if (resumable) {
    const chat = await host.chatSummary(resumable.chatSessionId).catch(() => null);
    const tutor = chat ? await sessions.resumeInLanguage(chat.sessionId, command.language ?? null) : null;
    if (chat && tutor) {
      await host.openTutorChat(chat.sessionId);
      return { chat, tutor, resumed: true };
    }
  }
  const prepared = sessions.prepareNewSession({ sessionMinutes: command.sessionMinutes, language: command.language, focusSkillId });
  const projectId = command.projectId ?? null;
  const chat = await host.createTutorChat({ projectId, title: prepared.chatTitle });
  const tutor = await sessions.createSession(chat.sessionId, chat.projectId ?? projectId, prepared);
  await host.openTutorChat(chat.sessionId);
  return { chat, tutor, resumed: false };
}

function turnFieldsOf(command: TutorTurnFields): TutorTurnFields {
  return {
    requestId: command.requestId,
    sessionId: command.sessionId,
    turnId: command.turnId,
    inputMode: command.inputMode,
    displayText: command.displayText,
    ...(command.canvasState ? { canvasState: command.canvasState } : {}),
    ...(command.interruptedReplyHeardText !== undefined ? { interruptedReplyHeardText: command.interruptedReplyHeardText } : {}),
    ...(isBoardPresentation(command.presentation) ? { presentation: command.presentation } : {}),
  };
}

export async function handleSubmitAnswer(command: SubmitAnswerCommand, context: TutorCommandContext): Promise<TutorActionReply> {
  const { host } = requireServices(context);
  return host.runTutorTurn(turnFieldsOf(command), { kind: "answer", itemId: command.itemId, answer: command.answer, timeTakenMs: command.timeTakenMs ?? null });
}

export async function handleTutorDontKnow(command: TutorDontKnowCommand, context: TutorCommandContext): Promise<TutorActionReply> {
  const { host } = requireServices(context);
  return host.runTutorTurn(turnFieldsOf(command), { kind: "dont-know", itemId: command.itemId });
}

export async function handleTutorHelp(command: TutorHelpCommand, context: TutorCommandContext): Promise<TutorActionReply> {
  const { host } = requireServices(context);
  return host.runTutorTurn(turnFieldsOf(command), { kind: "help", helpKind: command.kind });
}

export async function handleTutorContinue(command: TutorContinueCommand, context: TutorCommandContext): Promise<TutorActionReply> {
  const { host } = requireServices(context);
  return host.runTutorTurn(turnFieldsOf(command), { kind: "continue" });
}

export async function handleEndTutorSession(command: EndTutorSessionCommand, context: TutorCommandContext): Promise<EndTutorSessionReply> {
  const { sessions } = requireServices(context);
  return sessions.end(command.sessionId);
}

export async function handleTutorGet(command: TutorGetCommand, context: TutorCommandContext): Promise<TutorGetReply> {
  const { sessions } = requireServices(context);
  return { tutor: await sessions.get(command.sessionId) };
}

export const tutorCommandHandlers: TutorCommandHandlers = {
  start_tutor_session: handleStartTutorSession,
  submit_answer: handleSubmitAnswer,
  tutor_dont_know: handleTutorDontKnow,
  tutor_help: handleTutorHelp,
  tutor_continue: handleTutorContinue,
  end_tutor_session: handleEndTutorSession,
  tutor_get: handleTutorGet,
};

export function createTutorCommandHandler(
  runtime: LearningRuntimeSource,
  emitEvent: LearningEventEmitter,
  handlers: TutorCommandHandlers = tutorCommandHandlers,
  services?: TutorServices,
): (command: TutorCommand) => Promise<unknown> {
  return async (command) => {
    const resolvedRuntime = resolveLearningRuntime(runtime);
    announceGraphChanges(resolvedRuntime, emitEvent);
    const handler = handlers[command.type] as (command: TutorCommand, context: TutorCommandContext) => unknown;
    return await handler(command, { runtime: resolvedRuntime, emitEvent, ...(services ? { services } : {}) });
  };
}
