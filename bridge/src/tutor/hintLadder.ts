// The hint ladder for one practice item (plan §5 rules 7, 9, 10, 11, 12).
//
//   0 "What do you think?" → 1 point at the spot → 2 name the principle
//   → 3 a partial or analogous step → 4 show the step, then a your-turn problem
//
// The rules this module enforces, in code rather than in the persona:
// - The final answer never comes before an attempt plus levels 1 and 2
//   (`mayRevealAnswer`). Level 4 is the same gate: showing the step that is
//   stuck can be showing the answer.
// - Don't stonewall (rule 9): before any attempt the ladder still climbs to 2
//   (3 on a brand-new topic); "give me an example" is always answered with a
//   worked example of a near-identical problem; after two failed attempts the
//   step machine switches to a worked example and fades it.
// - Showing an answer never ends the loop (rule 10): a level-4 decision or a
//   shown solution sets `solutionShown`, and the step machine follows it with
//   a near-identical your-turn problem.
// - Gaming (rule 11): rapid hint requests with no attempt between them, or a
//   repeated "just tell me", don't climb the ladder. The decision asks for any
//   partial attempt and offers an example plus a near-identical problem, and
//   the signal is kept for the session log. Asking for an example is never
//   gaming, however soon it comes: an example is rule 11's own remedy, so
//   it's always given (the first real-Claude run had "Example" pressed right
//   after a hint answered with "give me just the sign first").
// - Mastery credit only from unaided work (rule 12): `aidBeforeNextAttempt`
//   counts every kind of help (hints, the engine's feedback after a wrong
//   answer, a shown example, the shown steps of a faded example), and the
//   learner model credits mastery only from attempts with 0.
//
// The state is plain JSON (it persists with the session). Every function
// returns a new state and never changes the one it was given.

import type { AttemptOutcome } from "../learner/learnerTypes.js";
import { millisecondsBetween, type HintLevel } from "./tutorTypes.js";

/** "off": the end-of-session no-help problem and retrieval questions (rules 12, 13). */
export type HelpMode = "on" | "off";

/** What the student asked for: a hint, an example, or the answer ("just tell me"). */
export type HelpRequestKind = "hint" | "example" | "answer";

export type GamingSignal = "rapid-hint-requests" | "repeated-just-tell-me";

export type LadderAttempt = { at: string; outcome: AttemptOutcome };

/** A level of help given on this item: decided by the engine, given as feedback, or reported by Claude ([[hint:n]]). */
export type LadderHint = { at: string; level: HintLevel; source: "request" | "feedback" | "claude-report" };

export type LadderRequest = { at: string; kind: HelpRequestKind };

export type HintLadderState = {
  itemId: string;
  presentedAt: string;
  helpMode: HelpMode;
  /** The student has never been taught this skill before: the ladder starts higher (rule 9). */
  topicIsNew: boolean;
  /** Help the item came with: 1 for a faded example's shown steps or a your-turn right after a shown solution. */
  builtInAid: number;
  attempts: LadderAttempt[];
  hints: LadderHint[];
  requests: LadderRequest[];
  /** A worked example of a near-identical problem was shown for this item. */
  exampleShown: boolean;
  /** This item's own solution (or its stuck step) was shown: a your-turn problem must follow (rule 10). */
  solutionShown: boolean;
  /** No more attempts on this item: a check item after its attempt, or moved on. */
  closed: boolean;
  /** The level the current turn may use (the brief's "hints up to"); null while help is off. */
  turnLevel: HintLevel | null;
  gamingSignals: { at: string; signal: GamingSignal }[];
};

export type HelpDecision =
  /** Give this level of hint. `askForAttempt`: "just tell me" before it's allowed: also ask for any partial attempt. */
  | { kind: "give-hint"; level: HintLevel; askForAttempt: boolean }
  /** Level 4: show the stuck step (it may be the answer); a your-turn problem follows. */
  | { kind: "show-step"; level: 4 }
  /** A worked example of a near-identical problem; then this item is their turn. */
  | { kind: "worked-example"; reason: "asked-for-example" | "two-failed-attempts" }
  /** Ask for any partial attempt (even the first line) and offer a hint or an example. */
  | {
      kind: "ask-for-attempt";
      reason: "gaming" | "top-of-ladder-before-attempt" | "your-turn-after-example";
      offer: "hint-or-example" | "example-then-your-turn";
      gamingSignal?: GamingSignal;
    }
  /** Help is switched off for this problem: encourage a try; it's gone through after the attempt. */
  | { kind: "help-off" };

export type HintLadderParameters = {
  /** A help request this soon after the previous one, with no attempt between, is a rapid request (rule 11). */
  rapidRequestWindowMs: number;
  /** Failed attempts (wrong, partial, "I don't know") before switching to a worked example (rule 9). */
  failedAttemptsBeforeWorkedExample: number;
};

export const defaultHintLadderParameters: HintLadderParameters = Object.freeze({
  rapidRequestWindowMs: 15_000,
  failedAttemptsBeforeWorkedExample: 2,
});

export function startHintLadder(input: {
  itemId: string;
  at: string;
  helpMode: HelpMode;
  topicIsNew: boolean;
  builtInAid?: number;
}): HintLadderState {
  return {
    itemId: input.itemId,
    presentedAt: input.at,
    helpMode: input.helpMode,
    topicIsNew: input.topicIsNew,
    builtInAid: input.builtInAid ?? 0,
    attempts: [],
    hints: [],
    requests: [],
    exampleShown: false,
    solutionShown: false,
    closed: false,
    turnLevel: input.helpMode === "off" ? null : 0,
    gamingSignals: [],
  };
}

// MARK: Reading the ladder

/** Real attempts: an answer of any kind except "I don't know". */
export function attemptCount(state: HintLadderState): number {
  return state.attempts.filter((attempt) => attempt.outcome !== "dont-know").length;
}

/** Attempts that weren't right, "I don't know" included (rule 9 counts them). */
export function failedAttemptCount(state: HintLadderState): number {
  return state.attempts.filter((attempt) => attempt.outcome !== "correct").length;
}

export function isSolved(state: HintLadderState): boolean {
  return state.attempts.at(-1)?.outcome === "correct";
}

/** The highest level given so far; -1 before any. */
export function highestLevelGiven(state: HintLadderState): number {
  return state.hints.reduce((highest, hint) => Math.max(highest, hint.level), -1);
}

function hasGivenLevel(state: HintLadderState, level: HintLevel): boolean {
  return state.hints.some((hint) => hint.level === level);
}

/**
 * The most help any turn may give on this item now (the ladder's ceiling):
 * - help off: nothing beyond "what do you think?" until the item is closed;
 * - solved or closed: anything (the attempt is in; going through it is fine);
 * - no attempt yet: level 2, or 3 on a brand-new topic (don't stonewall);
 * - after an attempt: level 3, and 4 once levels 1 and 2 have both been given.
 */
export function maximumHintLevel(state: HintLadderState): HintLevel | null {
  if (state.closed || isSolved(state)) return 4;
  if (state.helpMode === "off") return null;
  if (attemptCount(state) === 0) return state.topicIsNew ? 3 : 2;
  return hasGivenLevel(state, 1) && hasGivenLevel(state, 2) ? 4 : 3;
}

/**
 * Whether the final answer (and the key intermediate results) may be shown
 * or said now. Never before an attempt plus levels 1 and 2 (rule 7), except
 * once they have solved it themselves or the item is closed (its one attempt
 * is in, or the remediation cap moved on: rule 15), when it is gone through.
 */
export function mayRevealAnswer(state: HintLadderState): boolean {
  if (isSolved(state) || state.closed) return true;
  if (state.helpMode === "off") return false;
  return attemptCount(state) > 0 && hasGivenLevel(state, 1) && hasGivenLevel(state, 2);
}

/** Two failed attempts: switch to a worked example and fade it (rule 9). */
export function shouldSwitchToWorkedExample(state: HintLadderState, parameters: HintLadderParameters = defaultHintLadderParameters): boolean {
  return state.helpMode === "on" && !isSolved(state) && failedAttemptCount(state) >= parameters.failedAttemptsBeforeWorkedExample;
}

/**
 * How much help comes before the next attempt on this item, for the learner
 * model's `hintsUsed`: hints at level 1 and up (level 0 is only "what do you
 * think?"), the engine's feedback, Claude's reported hints, a shown example,
 * a shown solution, and the item's built-in aid. Only 0 earns mastery credit.
 */
export function aidBeforeNextAttempt(state: HintLadderState): number {
  const hintsWithContent = state.hints.filter((hint) => hint.level >= 1).length;
  return hintsWithContent + state.builtInAid + Number(state.exampleShown) + Number(state.solutionShown);
}

// MARK: Changing the ladder

/** An answer arrived (graded by code). Opens a new turn at the level already reached. */
export function recordLadderAttempt(state: HintLadderState, attempt: LadderAttempt): HintLadderState {
  const next: HintLadderState = { ...state, attempts: [...state.attempts, attempt] };
  return { ...next, turnLevel: levelToStayAt(next) };
}

/**
 * After a wrong answer: immediate, specific feedback (rule 17) is the next
 * rung, at least 1 ("look at this step"). Returns null when help is off (the
 * problem is gone through after it closes instead).
 */
export function giveFeedbackAfterWrongAnswer(state: HintLadderState, at: string): { state: HintLadderState; level: HintLevel | null } {
  const ceiling = maximumHintLevel(state);
  if (ceiling === null || state.closed) return { state: { ...state, turnLevel: ceiling }, level: null };
  const level = clampLevel(Math.max(1, highestLevelGiven(state) + 1), ceiling);
  return { state: { ...state, hints: [...state.hints, { at, level, source: "feedback" }], turnLevel: level }, level };
}

/** The student asked for help: decide what this turn gives, and what to log. */
export function decideHelpRequest(
  state: HintLadderState,
  request: LadderRequest,
  parameters: HintLadderParameters = defaultHintLadderParameters,
): { state: HintLadderState; decision: HelpDecision } {
  // An example request is what rule 11 offers a gaming student: it's answered, never counted as gaming.
  const gamingSignal = request.kind === "example" ? undefined : detectGaming(state, request, parameters);
  const withRequest: HintLadderState = {
    ...state,
    requests: [...state.requests, request],
    gamingSignals: gamingSignal ? [...state.gamingSignals, { at: request.at, signal: gamingSignal }] : state.gamingSignals,
  };

  if (state.helpMode === "off" && !state.closed && !isSolved(state)) {
    return { state: { ...withRequest, turnLevel: null }, decision: { kind: "help-off" } };
  }
  if (gamingSignal) {
    // No climb: ask for anything at all, and offer a worked near-identical problem instead of this one's answer.
    return {
      state: { ...withRequest, turnLevel: levelToStayAt(withRequest) },
      decision: { kind: "ask-for-attempt", reason: "gaming", offer: "example-then-your-turn", gamingSignal },
    };
  }

  const attemptedSinceExample = state.attempts.some((attempt) => millisecondsBetween(lastExampleTime(state), attempt.at) >= 0);
  if (request.kind === "example") {
    if (state.exampleShown && !attemptedSinceExample) {
      return {
        state: { ...withRequest, turnLevel: levelToStayAt(withRequest) },
        decision: { kind: "ask-for-attempt", reason: "your-turn-after-example", offer: "hint-or-example" },
      };
    }
    return {
      state: { ...withRequest, exampleShown: true, turnLevel: levelToStayAt(withRequest) },
      decision: { kind: "worked-example", reason: "asked-for-example" },
    };
  }

  if (shouldSwitchToWorkedExample(state, parameters) && !state.exampleShown) {
    return {
      state: { ...withRequest, exampleShown: true, turnLevel: levelToStayAt(withRequest) },
      decision: { kind: "worked-example", reason: "two-failed-attempts" },
    };
  }

  if (request.kind === "answer" && mayRevealAnswer(state)) return showStep(withRequest, request.at);

  const ceiling = maximumHintLevel(state) ?? 0;
  const highest = highestLevelGiven(state);
  // The very first request on a topic they've met before opens with "what do you think?" (level 0).
  const firstRung = state.topicIsNew || attemptCount(state) > 0 ? 1 : 0;
  const nextLevel = Math.max(firstRung, highest + 1);
  if (nextLevel > ceiling) {
    if (ceiling === 4) return showStep(withRequest, request.at);
    // At the top of what's allowed before an attempt: never a dead end; an example is always on offer.
    return {
      state: { ...withRequest, turnLevel: clampLevel(highest, ceiling) },
      decision: { kind: "ask-for-attempt", reason: "top-of-ladder-before-attempt", offer: "hint-or-example" },
    };
  }
  const level = clampLevel(nextLevel, ceiling);
  if (level === 4) return showStep(withRequest, request.at);
  return {
    state: { ...withRequest, hints: [...withRequest.hints, { at: request.at, level, source: "request" }], turnLevel: level },
    decision: { kind: "give-hint", level, askForAttempt: request.kind === "answer" },
  };
}

/**
 * Claude's [[hint:n]]: the level it says it used. Over the turn's level is a
 * violation (logged by the caller); either way the help counts as given.
 */
export function recordReportedHint(
  state: HintLadderState,
  report: { at: string; level: HintLevel },
): { state: HintLadderState; allowedLevel: HintLevel | null; overAllowed: boolean } {
  const allowedLevel = state.turnLevel;
  const overAllowed = allowedLevel === null ? report.level > 0 : report.level > allowedLevel;
  const alreadyCounted = state.hints.some((hint) => hint.level === report.level && hint.source !== "claude-report");
  const hints = alreadyCounted || report.level === 0 ? state.hints : [...state.hints, { at: report.at, level: report.level, source: "claude-report" as const }];
  // A level 4 used (allowed or not) showed the step: a your-turn problem must follow.
  return { state: { ...state, hints, solutionShown: state.solutionShown || report.level === 4 }, allowedLevel, overAllowed };
}

/** The item's own solution was gone through (a walkthrough after it closed, rule 9's full example). */
export function markSolutionShown(state: HintLadderState): HintLadderState {
  return { ...state, solutionShown: true, turnLevel: 4 };
}

/** No more attempts on this item. */
export function closeLadder(state: HintLadderState): HintLadderState {
  return { ...state, closed: true, turnLevel: 4 };
}

// MARK: Internals

function showStep(state: HintLadderState, at: string): { state: HintLadderState; decision: HelpDecision } {
  return {
    state: { ...state, hints: [...state.hints, { at, level: 4, source: "request" }], solutionShown: true, turnLevel: 4 },
    decision: { kind: "show-step", level: 4 },
  };
}

/** A new turn without a request: stay at the level already reached (0 before any help). */
function levelToStayAt(state: HintLadderState): HintLevel | null {
  const ceiling = maximumHintLevel(state);
  if (ceiling === null) return null;
  return clampLevel(Math.max(0, highestLevelGiven(state)), ceiling);
}

function clampLevel(level: number, ceiling: HintLevel): HintLevel {
  return Math.max(0, Math.min(level, ceiling)) as HintLevel;
}

function lastExampleTime(state: HintLadderState): string {
  const exampleRequests = state.requests.filter((request) => request.kind === "example");
  return exampleRequests.at(-1)?.at ?? state.presentedAt;
}

/** Rule 11's two signals, judged on the requests since the last attempt (or since the item appeared). */
function detectGaming(state: HintLadderState, request: LadderRequest, parameters: HintLadderParameters): GamingSignal | undefined {
  const lastAttemptAt = state.attempts.at(-1)?.at ?? state.presentedAt;
  const requestsSinceAttempt = state.requests.filter((earlier) => millisecondsBetween(lastAttemptAt, earlier.at) >= 0);
  if (request.kind === "answer" && requestsSinceAttempt.some((earlier) => earlier.kind === "answer")) return "repeated-just-tell-me";
  const previous = requestsSinceAttempt.at(-1);
  if (previous && millisecondsBetween(previous.at, request.at) <= parameters.rapidRequestWindowMs) return "rapid-hint-requests";
  return undefined;
}
