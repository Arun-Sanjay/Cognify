// What the app sees of a tutor session (TutorStateView, TutorPracticeCard,
// TutorSessionSummaryView in learningProtocol.ts), read from the engine's
// saved state. Pure: the same state always gives the same view.
//
// Nothing here gives an answer away: a card carries the PresentedItem the
// student saw (no answer, solution or verify block) and only the solution
// steps a faded example shows worked.

import type { PlannedSegment } from "../tutor/sessionPlanner.js";
import { plannedSegmentTitle } from "./planPreview.js";
import { currentTutorTurn, type ItemRun, type SegmentOutcome, type TutorSessionState } from "../tutor/stepMachine.js";
import type {
  PresentedItem,
  TutorPracticeCard,
  TutorSegmentView,
  TutorSessionSummaryView,
  TutorStateView,
} from "./learningProtocol.js";

/** What the view needs besides the engine's state (kept in the chat's tutor-session.json). */
export type TutorViewContext = {
  chatSessionId: string;
  /** Each item as the student first saw it (the graph may change under a saved session). */
  presentedItemsById: Readonly<Record<string, PresentedItem>>;
  /** Names of the plan's skills when the session started. */
  skillNamesById: Readonly<Record<string, string>>;
  createdAt: string;
};

/** Today's words for each part ("Quick win: …", "New: …"), so the plan reads alike before and during a session. */
export const segmentTitle = plannedSegmentTitle;

function segmentSkillIds(segment: PlannedSegment): string[] {
  return segment.kind === "retrieval" ? [...segment.skillIds] : [segment.skillId];
}

/** A segment's result: a retrieval segment is "wrong" if any of its questions was. */
function segmentResult(outcomes: readonly SegmentOutcome[], index: number): SegmentOutcome["result"] | null {
  const own = outcomes.filter((outcome) => outcome.segmentIndex === index);
  if (own.length === 0) return null;
  if (own.length > 1 && own.some((outcome) => outcome.result === "wrong")) return "wrong";
  return own.at(-1)!.result;
}

export function tutorStateViewOf(state: TutorSessionState, context: TutorViewContext): TutorStateView {
  const turn = currentTutorTurn(state);
  const nameOf = skillNameLookup(context);
  const frame = turn.frame;
  const segments: TutorSegmentView[] = state.plan.segments.map((segment, index) => ({
    index,
    kind: segment.kind,
    skillIds: segmentSkillIds(segment),
    title: segmentTitle(segment, nameOf),
    estimatedMinutes: segment.estimatedMinutes,
    state:
      state.status === "finished" || index < state.segmentIndex
        ? "done"
        : index === state.segmentIndex && state.status === "running"
          ? "current"
          : "upcoming",
    result: segmentResult(state.outcomes, index),
  }));
  return {
    chatSessionId: context.chatSessionId,
    tutorSessionId: state.sessionId,
    status: state.status,
    language: state.language,
    startedAt: state.startedAt ?? context.createdAt,
    updatedAt: state.updatedAt,
    sessionMinutes: state.plan.sessionMinutes,
    estimatedMinutes: state.plan.estimatedMinutes,
    segments,
    segmentNumber: Math.min(state.segmentIndex + 1, Math.max(1, state.plan.segments.length)),
    segmentCount: state.plan.segments.length,
    step: frame?.step ?? null,
    skillId: frame?.skillId ?? null,
    skillName: frame ? frame.skillName : null,
    returnsToSkillName: turn.returnsToSkillName,
    card: turn.item ? practiceCardOf(state, turn.item, frame?.skillName ?? nameOf(turn.item.item.skillId), context) : null,
    allowedHintLevel: turn.allowedHintLevel,
    maximumHintLevel: turn.maximumHintLevel,
    mayRevealAnswer: turn.mayRevealAnswer,
    remediation: turn.remediation.status,
    retrieval:
      turn.retrievalQuestionNumber !== null && turn.retrievalQuestionCount !== null
        ? { questionNumber: turn.retrievalQuestionNumber, questionCount: turn.retrievalQuestionCount }
        : null,
  };
}

/** The open item's card, or null when it isn't the one on screen (or the session has none). */
export function practiceCardFor(state: TutorSessionState, itemId: string, context: TutorViewContext): TutorPracticeCard | null {
  const itemRun = state.stack.at(-1)?.item ?? null;
  if (!itemRun || itemRun.item.itemId !== itemId) return null;
  return practiceCardOf(state, itemRun, state.stack.at(-1)!.skillName, context);
}

function practiceCardOf(state: TutorSessionState, itemRun: ItemRun, skillName: string, context: TutorViewContext): TutorPracticeCard | null {
  const presented = context.presentedItemsById[itemRun.item.itemId];
  if (!presented) return null;
  const segment = state.plan.segments[state.segmentIndex];
  const detail =
    segment?.kind === "retrieval"
      ? `Question ${state.retrievalIndex + 1} of ${segment.skillIds.length}`
      : state.plan.segments.length > 0
        ? `${Math.min(state.segmentIndex + 1, state.plan.segments.length)} of ${state.plan.segments.length}`
        : null;
  return {
    itemId: itemRun.item.itemId,
    skillId: itemRun.item.skillId,
    skillName,
    detail,
    item: presented,
    purpose: itemRun.purpose,
    offersHelp: itemRun.ladder.helpMode === "on" && itemRun.purpose !== "worked-example",
    shownStepsMarkdown: itemRun.item.solutionSteps.slice(0, Math.max(0, itemRun.shownStepCount)).map((step) => step.text),
  };
}

export function tutorSessionSummaryViewOf(state: TutorSessionState, context: TutorViewContext): TutorSessionSummaryView {
  const nameOf = skillNameLookup(context);
  const startedAt = state.startedAt ?? context.createdAt;
  const minutes = Math.max(0, Math.round((Date.parse(state.updatedAt) - Date.parse(startedAt)) / 60_000));
  const stopped = state.outcomes.find((outcome) => outcome.result === "stopped" && outcome.kind === "new-skill");
  return {
    chatSessionId: context.chatSessionId,
    tutorSessionId: state.sessionId,
    endedEarly: state.endedEarly,
    minutes,
    segments: state.outcomes.map((outcome) => ({ kind: outcome.kind, skillId: outcome.skillId, skillName: nameOf(outcome.skillId), result: outcome.result })),
    masteredSkillIds: [...new Set(state.outcomes.filter((outcome) => outcome.result === "mastered").map((outcome) => outcome.skillId))],
    deferredSkillIds: [...state.deferredSkillIds],
    resumeSkillId: stopped?.skillId ?? null,
  };
}

function skillNameLookup(context: TutorViewContext): (skillId: string) => string {
  return (skillId) => context.skillNamesById[skillId] ?? skillId;
}
