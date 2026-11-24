// What bridge-learning's commands keep in memory between commands, per
// learning runtime: the placement test on screen, the practice and review
// items on screen (attempts), and the learner-store sessions free practice
// and reviews are recorded in.
//
// All of it belongs to one graph and one student: when the runtime's
// generation moves (graph.json reloaded, or the student erased) it is
// dropped, and an attempt id the app still holds is then "not-found"
// (docs/learning-protocol.md). A placement in progress isn't lost, because
// its progress is in learner.sqlite: the next placement command resumes it.
//
// Free practice and reviews have no "start" or "end" command, so their
// sessions are opened by the first recorded answer and closed after a quiet
// spell (`idleSessionMinutes`), ending at the last answer, so session time
// is time spent answering, not time the app sat open.

import type { CompiledItem } from "../graph/compileGraph.js";
import type { PlacementSession } from "../learner/placementSession.js";
import type { SessionKind } from "../learner/learnerSchema.js";
import type { AttemptMode, ItemHint, ReviewCardInfo } from "./learningProtocol.js";
import type { LearningRuntime } from "./learningRuntime.js";

export type LearningCommandSettings = {
  /** The placement test's seed for its held-out question; by default it comes from the placement's id. */
  placementSeed?: number;
  /** A practice or review session ends after this long without an answer. */
  idleSessionMinutes: number;
  /** Items in one practice set: "Class 8 · 2 of 5". */
  practiceSetSize: number;
  /** Graded tries per practice item before the worked solution (the contract suggests 2). */
  practiceTries: number;
  /** Open attempts kept; the oldest go first (an attempt the app abandoned never finishes). */
  maximumOpenAttempts: number;
};

export const defaultLearningCommandSettings: LearningCommandSettings = Object.freeze({
  idleSessionMinutes: 30,
  practiceSetSize: 5,
  practiceTries: 2,
  maximumOpenAttempts: 50,
});

/** The evidence phase an attempt records: practice is "tutor", a prerequisite check "probe", a review "review". */
export type AttemptPhase = "tutor" | "probe" | "review";

/** A practice or review item on screen, from first look to the worked solution. */
export type OpenAttempt = {
  attemptId: string;
  mode: AttemptMode;
  studentId: string;
  item: CompiledItem;
  skillId: string;
  phase: AttemptPhase;
  detail: string | null;
  triesUsed: number;
  maximumTries: number;
  hintsGiven: ItemHint[];
  /** Off for a prerequisite check: it asks what the student can do on their own. */
  hintsAllowed: boolean;
  /** A try was wrong: the next is aided (the feedback is help) and follows instruction. */
  hadWrongTry: boolean;
  /** The worked solution was given as a hint: the attempt is over (no try left to copy it into). */
  solutionShown: boolean;
  /** A question like one whose solution was just shown (plan §5 rule 10); one of these never brings another. */
  isYourTurn: boolean;
  finished: boolean;
  review: ReviewCardInfo | null;
  startedAt: string;
};

/** A learner-store session opened by free practice or reviews. */
export type ActivitySession = {
  sessionId: string;
  studentId: string;
  lastActivityAt: Date;
};

/**
 * A prerequisite check in progress (plan §6.2 "Prerequisite probe"): after
 * two misses at `forSkillId`, one question on its weakest prerequisite, at
 * most two levels down.
 */
export type ProbeChain = {
  forSkillId: string;
  probeSkillId: string;
  levelsDown: number;
  /** Probed skills that were missed, top first: the deepest is where the gap is. */
  missedSkillIds: string[];
};

/** A gap a probe found: its items come first, while the student practises `forSkillId`. */
export type PrerequisiteDetour = {
  gapSkillId: string;
  forSkillId: string;
  served: number;
  /** The detour ends with a right answer at the gap recorded after this evidence row. */
  afterEvidenceId: number | null;
};

export type PracticeMemory = {
  session: ActivitySession | null;
  /** The skill being practised and how many of its set have been shown. */
  focus: { skillId: string; served: number } | null;
  probe: ProbeChain | null;
  detour: PrerequisiteDetour | null;
  /** Skills already probed in this session: one probe chain per skill per session. */
  probedSkillIds: Set<string>;
  /** Items shown in this session (answered or not), so a skipped one isn't shown straight back. */
  shownItemIds: Set<string>;
  /**
   * A question like the one just finished without a right answer (its
   * solution was shown: I don't know, the last try wrong, or the worked
   * solution as a hint): plan §5 rule 10, "a 'your turn' problem always
   * follows". Served the next time the set's skill itself comes up, before
   * the set moves on; dropped when practice moves to another skill.
   */
  yourTurn: { skillId: string; afterItemId: string; difficulty: number } | null;
};

export type ReviewMemory = {
  session: ActivitySession | null;
  /** Reviews finished in this session: "Review 3 of 5". */
  finishedCount: number;
  lastSkillId: string | null;
  shownItemIds: Set<string>;
};

export type LearningCommandState = {
  generation: number;
  settings: LearningCommandSettings;
  placement: PlacementSession | null;
  attempts: Map<string, OpenAttempt>;
  practice: PracticeMemory;
  review: ReviewMemory;
  /**
   * Skills the student was just taught in free practice (a hint, a wrong
   * answer's feedback, a worked solution after a miss): their next attempt
   * follows instruction, so the learner model applies its learning step.
   */
  instructedSkillIds: Set<string>;
};

const statesByRuntime = new WeakMap<LearningRuntime, LearningCommandState>();
const settingsByRuntime = new WeakMap<LearningRuntime, Partial<LearningCommandSettings>>();

function emptyPractice(): PracticeMemory {
  return { session: null, focus: null, probe: null, detour: null, probedSkillIds: new Set(), shownItemIds: new Set(), yourTurn: null };
}

function emptyReview(): ReviewMemory {
  return { session: null, finishedCount: 0, lastSkillId: null, shownItemIds: new Set() };
}

/** Tests pin the seed and the sizes; the app uses the defaults. */
export function configureLearningCommands(runtime: LearningRuntime, settings: Partial<LearningCommandSettings>): void {
  settingsByRuntime.set(runtime, { ...settingsByRuntime.get(runtime), ...settings });
  const state = statesByRuntime.get(runtime);
  if (state) state.settings = { ...defaultLearningCommandSettings, ...settingsByRuntime.get(runtime) };
}

/** The runtime's command state, fresh after a graph reload or an erasure. */
export function learningCommandState(runtime: LearningRuntime): LearningCommandState {
  const existing = statesByRuntime.get(runtime);
  if (existing && existing.generation === runtime.generation) return existing;
  if (existing) closeActivitySessions(runtime, existing);
  const state: LearningCommandState = {
    generation: runtime.generation,
    settings: { ...defaultLearningCommandSettings, ...settingsByRuntime.get(runtime) },
    placement: null,
    attempts: new Map(),
    practice: emptyPractice(),
    review: emptyReview(),
    instructedSkillIds: new Set(),
  };
  statesByRuntime.set(runtime, state);
  return state;
}

/** Forgets everything (after an erasure, which doesn't move the generation when no graph is loaded). */
export function resetLearningCommandState(runtime: LearningRuntime): void {
  const existing = statesByRuntime.get(runtime);
  if (existing) closeActivitySessions(runtime, existing);
  statesByRuntime.delete(runtime);
}

/**
 * Ends the open practice and review sessions at their last answer (main.ts
 * may call this before closing the runtime, so a quit leaves no session
 * open). Safe after an erasure: a session that is gone is skipped.
 */
export function closeActivitySessions(runtime: LearningRuntime, state: LearningCommandState | undefined = statesByRuntime.get(runtime)): void {
  if (!state) return;
  for (const memory of [state.practice, state.review]) {
    if (memory.session) endActivitySession(runtime, memory.session);
    memory.session = null;
  }
}

function endActivitySession(runtime: LearningRuntime, session: ActivitySession): void {
  const stored = runtime.store.getSession(session.sessionId);
  if (!stored || stored.endedAt !== null) return;
  runtime.store.endSession(session.sessionId, { endedAt: session.lastActivityAt });
}

/**
 * The session to record an answer in: the open one, or a new one when there
 * is none, it is another student's, or it has been quiet for too long.
 */
export function activitySessionFor(
  runtime: LearningRuntime,
  state: LearningCommandState,
  memory: PracticeMemory | ReviewMemory,
  kind: Extract<SessionKind, "practice" | "review">,
  studentId: string,
  now: Date,
): ActivitySession {
  const current = memory.session;
  const idleMilliseconds = state.settings.idleSessionMinutes * 60_000;
  if (current && current.studentId === studentId && now.getTime() - current.lastActivityAt.getTime() <= idleMilliseconds) return current;
  if (current) {
    endActivitySession(runtime, current);
    resetSessionMemory(memory);
  }
  const started = runtime.store.startSession({ studentId, kind, startedAt: now });
  memory.session = { sessionId: started.sessionId, studentId, lastActivityAt: now };
  return memory.session;
}

/** The session that would be used now, without opening one (for "two misses in this session"). */
export function currentActivitySessionId(state: LearningCommandState, memory: PracticeMemory | ReviewMemory, studentId: string, now: Date): string | null {
  const current = memory.session;
  if (!current || current.studentId !== studentId) return null;
  return now.getTime() - current.lastActivityAt.getTime() <= state.settings.idleSessionMinutes * 60_000 ? current.sessionId : null;
}

/** Ends a quiet session now (reviews do when nothing more is due). */
export function endActivitySessionNow(runtime: LearningRuntime, memory: PracticeMemory | ReviewMemory): void {
  if (!memory.session) return;
  endActivitySession(runtime, memory.session);
  memory.session = null;
  resetSessionMemory(memory);
}

function resetSessionMemory(memory: PracticeMemory | ReviewMemory): void {
  if ("probedSkillIds" in memory) {
    memory.probe = null;
    memory.detour = null;
    memory.probedSkillIds.clear();
    memory.shownItemIds.clear();
  } else {
    memory.finishedCount = 0;
    memory.lastSkillId = null;
    memory.shownItemIds.clear();
  }
}

/** Keeps an attempt, letting the oldest go once there are too many. */
export function rememberAttempt(state: LearningCommandState, attempt: OpenAttempt): void {
  state.attempts.set(attempt.attemptId, attempt);
  while (state.attempts.size > state.settings.maximumOpenAttempts) {
    const oldest = state.attempts.keys().next().value;
    if (oldest === undefined) break;
    state.attempts.delete(oldest);
  }
}
