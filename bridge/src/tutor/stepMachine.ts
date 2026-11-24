// The step state machine: the engine owns the lesson (plan §5 rule 1, §6.4).
//
// A session runs the plan's segments in order (sessionPlanner.ts). A new
// skill goes through
//
//   brief ─► teach ─► worked example ─► guided practice ─► independent check ─► mastered / checked
//              ▲          (faded: last step blank → more blanks → solve it yourself)
//              │                     │ wrong ──► classify ──► prerequisite probe (≤ 2 levels) ─┐
//              └─ re-teach from another angle ◄── misconception ◄─────────────────────────────┘
//
// and quick wins, reviews, the no-help problem and retrieval are single
// items. Prerequisite probes and the short lessons they lead to are frames
// pushed on a stack above the segment's skill; finishing one returns to the
// frame below (rule 5).
//
// How it is used, per student turn:
//   1. `advanceTutorSession(state, event, context)` with what happened
//      (an answer graded by code, a help request, "continue", Claude's
//      [[hint:n]] report, the end of the session). For an answer it first
//      calls `context.recordAttempt` with the evidence (phase, hints used,
//      after instruction), so the learner model is current before the engine
//      decides what comes next (mastery, probes).
//   2. `currentTutorTurn(state)` says what Claude must do now; turnBrief.ts
//      writes it as the turn's note, and answerGuard.ts protects the answer
//      in Claude's reply.
//
// The state is plain JSON (`TutorSessionState`): it is saved after every
// event and picks up after a restart. Items are copied into it, so a session
// never depends on the item bank staying the same.
//
// Rules enforced here: 1 (the engine owns the steps), 5 (diagnose before
// teaching), 6 (language failures get a rephrase, not a re-teach), 9 (two
// failed attempts or a brand-new topic → worked example, then fading), 10 (a
// shown answer is followed by a your-turn problem), 11 (gaming is logged),
// 12 (credit only from unaided work; every session ends with a problem with
// help off), 13 (closing retrieval) and 15 (the remediation cap).

import type { LearnerGraphView } from "../learner/graphView.js";
import type { RecordAttemptInput } from "../learner/learnerModel.js";
import type { AttemptOutcome, EvidenceGrader, EvidencePhase } from "../learner/learnerTypes.js";
import {
  aidBeforeNextAttempt,
  closeLadder,
  decideHelpRequest,
  defaultHintLadderParameters,
  failedAttemptCount,
  giveFeedbackAfterWrongAnswer,
  markSolutionShown,
  mayRevealAnswer,
  maximumHintLevel,
  recordLadderAttempt,
  recordReportedHint,
  shouldSwitchToWorkedExample,
  startHintLadder,
  type GamingSignal,
  type HelpDecision,
  type HelpMode,
  type HelpRequestKind,
  type HintLadderParameters,
  type HintLadderState,
} from "./hintLadder.js";
import { stepsGivingAnswerAway } from "./answerGuard.js";
import { choosePracticeItem, type ItemPurpose } from "./practiceItemChoice.js";
import {
  defaultRemediationCap,
  remediationCapStatus,
  type PlannedSegment,
  type PlannedSegmentKind,
  type RemediationCap,
  type RemediationCapStatus,
  type TutorSessionPlan,
} from "./sessionPlanner.js";
import type { ErrorClass, ExplanationLanguage, HintLevel, MisconceptionDescription, TutorPracticeItem } from "./tutorTypes.js";

// MARK: State

export const tutorSessionSchemaVersion = 1;

export type TutorStep =
  /** What they'll learn and why it matters for where they're going. */
  | "brief"
  /** A concept unit (voice + board); `teachAngle` > 0 is a re-teach from another angle. */
  | "teach"
  /** A near-identical problem walked through in full. */
  | "worked-example"
  /** Faded examples, then "solve it yourself". */
  | "guided-practice"
  /** One problem with no hints offered; only this kind of success is mastery evidence. */
  | "independent-check"
  /** One question on an earlier skill, help off, to find where the foundation breaks. */
  | "prerequisite-probe"
  /** A single-item segment: quick win, review, the no-help problem, a retrieval question. */
  | "practice"
  /** Ended: the check passed and the learner model's mastery rule holds. */
  | "mastered"
  /** Ended: the check passed; the mastery rule still wants more unaided work, in later sessions. */
  | "checked"
  /** Ended: the remediation cap moved on (rule 15); the skill comes back another day. */
  | "deferred"
  /** Ended: a single-item segment, a probe or a short prerequisite lesson. */
  | "done";

/** Faded worked examples (rule 9): full → last step blank → more blanks → solve it yourself. */
export type FadeStage = "full-example" | "last-step-blank" | "more-blanks" | "solve-yourself";
const fadeOrder: readonly FadeStage[] = ["full-example", "last-step-blank", "more-blanks", "solve-yourself"];

export type FrameRole = "segment" | "probe" | "prerequisite-lesson";

/** One item on screen and everything that happened on it. */
export type ItemRun = {
  item: TutorPracticeItem;
  purpose: ItemPurpose;
  fadeStage: FadeStage;
  /** Solution steps shown worked; the rest are the student's to do. */
  shownStepCount: number;
  /** Comes right after a shown solution (rule 10): near-identical, and not unaided. */
  isYourTurn: boolean;
  /**
   * Already on screen earlier this session: the skill had no fresh item left
   * for this step, so the least recently used one came back (never the one
   * just solved). The brief says they've seen it. Older saved sessions lack it.
   */
  seenEarlierThisSession?: boolean;
  /**
   * After this one the frame ends whatever the answer, as this step:
   * "deferred" for the remediation cap's last problem (rule 15), "done" for
   * the your-turn after a closing problem or a missed quick win or review.
   */
  endsFrameAs: "deferred" | "done" | null;
  ladder: HintLadderState;
  /** What the student wrote, as given (their answers): repeating it back is never a leak. */
  studentWork: string[];
  presentedAt: string;
};

export type SkillFrame = {
  role: FrameRole;
  skillId: string;
  skillName: string;
  step: TutorStep;
  /** Never taught before: the full path, and the ladder starts higher (rule 9). */
  fresh: boolean;
  /** 0 for the first explanation; each re-teach takes a new angle. */
  teachAngle: number;
  /** The misconception a re-teach targets. */
  reteachMisconceptionId: string | null;
  fadeStage: FadeStage;
  item: ItemRun | null;
  /** 0 for the segment's own skill; 1 or 2 below it for a probe or prerequisite lesson. */
  levelsDown: number;
  /** Wrong answers on this skill in this frame since its last right one. */
  failedSinceCorrect: number;
  lastAnswerCorrect: boolean | null;
  /** The frame's first answer: what a single-item segment's outcome reports. */
  firstAnswerCorrect: boolean | null;
};

export type WrongAnswerDiagnosis = {
  errorClass: ErrorClass | "undiagnosed";
  /** Why, in a few words, for the log and the brief. */
  reason: string;
  misconceptionId?: string;
  /** For a missing prerequisite: the skill to probe. */
  prerequisiteSkillId?: string;
};

/** What just happened, for this turn's brief. Replaced by every event. */
export type LastExchange = {
  at: string;
  event: TutorEvent["type"];
  answer?: { itemId: string; text: string | null; outcome: AttemptOutcome; gradedBy: EvidenceGrader; attemptNumber: number; unaided: boolean };
  diagnosis?: WrongAnswerDiagnosis;
  /** The rung given as feedback right after a wrong answer (rule 17). */
  feedbackLevel?: HintLevel | null;
  helpDecision?: HelpDecision;
  /** A near-identical problem to show worked in full this turn (an example, rule 9's switch). */
  exampleItem?: TutorPracticeItem;
  /** That example was already shown earlier this session (no fresh one was left). */
  exampleSeenEarlier?: boolean;
  /** A closed item to go through this turn, before the one now on screen. */
  walkthroughItem?: TutorPracticeItem;
  /** How the turn connects to what came before. */
  transition?: TurnTransition;
  /** Claude used more help than allowed in its last reply. */
  hintOverAllowed?: { reported: HintLevel; allowed: HintLevel | null };
  /** The answer guard cut this many sentences from Claude's last reply. */
  sentencesHeldLastReply?: number;
};

export type TurnTransition =
  | "segment-started"
  | "probe-started"
  | "probe-correct"
  | "probe-wrong"
  | "prerequisite-lesson-started"
  | "returned-from-prerequisite"
  | "rephrase"
  | "reteach"
  | "worked-example-switch"
  | "your-turn"
  | "aided-check"
  | "skill-mastered"
  | "skill-checked"
  | "deferred-by-cap"
  | "segment-finished"
  | "session-ended-early"
  /** The planned minutes are up: on to the closing problem and recall (a normal end, not an early one). */
  | "time-up"
  | "session-finished";

export type TutorLogEntry =
  | { kind: "gaming"; at: string; itemId: string; skillId: string; signal: GamingSignal }
  | { kind: "hint-over-allowed"; at: string; itemId: string; reported: HintLevel; allowed: HintLevel | null }
  /** The answer guard held sentences of a reply back (rule 8). */
  | { kind: "answer-held"; at: string; itemId: string | null; sentences: number }
  | { kind: "diagnosis"; at: string; itemId: string; skillId: string; errorClass: ErrorClass | "undiagnosed"; reason: string }
  | { kind: "remediation-cap"; at: string; skillId: string; elapsedMs: number }
  | { kind: "segment-skipped"; at: string; segmentIndex: number; reason: string }
  /** A skill ran out of usable items for a step; the step was skipped. */
  | { kind: "no-item"; at: string; skillId: string; purpose: ItemPurpose }
  | { kind: "ignored-event"; at: string; event: TutorEvent["type"]; reason: string };

export type SegmentOutcome = {
  segmentIndex: number;
  kind: PlannedSegmentKind;
  skillId: string;
  result: "mastered" | "checked" | "correct" | "wrong" | "deferred" | "skipped" | "stopped";
};

export type TutorSessionState = {
  schemaVersion: typeof tutorSessionSchemaVersion;
  /** The learner store's session (LearnerStore.startSession), stamped on every evidence row. */
  sessionId: string;
  studentId: string;
  language: ExplanationLanguage;
  plan: TutorSessionPlan;
  status: "not-started" | "running" | "finished";
  segmentIndex: number;
  /** Inside a retrieval segment: which of its skills is being asked. */
  retrievalIndex: number;
  /** The segment's skill at the bottom; probes and prerequisite lessons above it. */
  stack: SkillFrame[];
  /** The first wrong answer of the remediation now running on the segment (rule 15); null when none. */
  remediationStartedAt: string | null;
  /** The item whose miss started that remediation: what the cap goes through before moving on. */
  remediationItem: TutorPracticeItem | null;
  usedItemIds: string[];
  /** Skills taught (a teach unit, an example, feedback) since their last recorded attempt. */
  instructedSkillIds: string[];
  /** Skills the remediation cap moved on from this session (next session's planner skips them). */
  deferredSkillIds: string[];
  lastExchange: LastExchange | null;
  /** The card Claude must put on screen this turn ([[practice:id]]); null when none is new. */
  cardToShowItemId: string | null;
  /** A [[hint:n]] over the allowed level, carried to the next turn's brief. */
  pendingHintOverAllowed: LastExchange["hintOverAllowed"] | null;
  /** Sentences the answer guard held from the last reply, carried to the next turn's brief. */
  pendingSentencesHeld: number;
  outcomes: SegmentOutcome[];
  log: TutorLogEntry[];
  endedEarly: boolean;
  startedAt: string | null;
  updatedAt: string;
};

// MARK: Events, context, effects

/** A grade from code (answer key or CAS), with Claude's soft labels (rule 4). */
export type GradedAnswer = {
  outcome: AttemptOutcome;
  /** c; defaults from the outcome. */
  gradedCorrectness?: number;
  gradedBy: EvidenceGrader;
  /** A CAS-matched distractor's misconception, or Claude's label of the working. */
  misconceptionIds?: readonly string[];
  firstErrorStep?: number | null;
  /** Claude's soft label: the working broke on this prerequisite skill. */
  suspectedPrerequisiteSkillId?: string | null;
};

export type TutorEvent =
  | { type: "start"; at: string }
  /** The student is ready to go on (after a brief, a teach unit or a worked example). */
  | { type: "continue"; at: string }
  /**
   * The student said something that isn't an answer, a help request or "go
   * on" (a question, a remark): nothing moves; the brief says to answer it
   * and come back to the step. Sorting an utterance into these is the
   * on-device model's job (plan §3).
   */
  | { type: "conversation"; at: string }
  | { type: "answer"; at: string; itemId: string; grade: GradedAnswer; answerText?: string | null; timeTakenMs?: number | null }
  | { type: "help-request"; at: string; kind: HelpRequestKind }
  /** Claude's [[hint:n]] from the reply that just ended. */
  | { type: "hint-reported"; at: string; level: HintLevel }
  /** The answer guard held `sentences` of the reply that just ended. */
  | { type: "reply-guarded"; at: string; sentences: number }
  /**
   * The student stops, or the time is up: go to the closing problem and
   * retrieval. `reason` "time-up" (the planned minutes have passed) skips
   * the rest the same way but isn't an early end: the session finishes as
   * done, not "ended early".
   */
  | { type: "end-session"; at: string; reason?: "student" | "time-up" }
  /**
   * The student pressed End: the session finishes now, without the closing
   * problem and retrieval (integration: the app's End button, end_tutor_session).
   * What was left is recorded as stopped or skipped, like an early end.
   */
  | { type: "stop"; at: string };

/** What the engine reads from the rest of the bridge. Tests pass fakes. */
export interface TutorEngineContext {
  graph: LearnerGraphView;
  /** A skill's practice items, each with a verified solution. */
  itemsForSkill(skillId: string): readonly TutorPracticeItem[];
  /** The learner model's P(known) now. */
  skillProbability(skillId: string): number;
  /** knowledge.knownAtOrAbove of the learner parameters. */
  knownThreshold: number;
  /** LearnerModel.choosePrerequisiteProbe. */
  choosePrerequisiteProbe(failingSkillId: string, levelsDownSoFar: number): { skillId: string; levelsDown: number } | undefined;
  /** LearnerModel.recordAttempt (the engine calls it before deciding what's next). */
  recordAttempt(input: RecordAttemptInput): void;
  /** LearnerModel.masteryCheck(...).met, read after the attempt was recorded. */
  masteryRuleMet(skillId: string): boolean;
  /** Items the student saw in earlier sessions (reviews and checks prefer others). */
  itemsSeenBefore?: ReadonlySet<string>;
  misconception?(misconceptionId: string): MisconceptionDescription | undefined;
  /** Whether this item (a word problem's bare twin) was answered right before, this session or earlier. */
  answeredCorrectlyBefore?(itemId: string): boolean;
  remediationCap?: RemediationCap;
  ladderParameters?: HintLadderParameters;
}

export type TutorEffect =
  /** Put this item's card on screen (the brief asks Claude to write [[practice:id]] where it sets the problem). */
  | { kind: "show-item"; itemId: string; skillId: string; purpose: ItemPurpose; helpMode: HelpMode }
  /** A teach step started: play the prepared concept unit for the skill if there is one. */
  | { kind: "teach"; skillId: string; angle: number; misconceptionId: string | null }
  | { kind: "log"; entry: TutorLogEntry }
  | { kind: "session-finished"; summary: TutorSessionSummary };

export type TutorSessionSummary = {
  sessionId: string;
  endedEarly: boolean;
  outcomes: SegmentOutcome[];
  deferredSkillIds: string[];
  /** The new skill left part-way (the next plan's `resumeSkillId`). */
  resumeSkillId: string | null;
  gamingSignals: number;
  hintsOverAllowed: number;
  /** Sentences the answer guard held back over the session. */
  sentencesHeld: number;
};

// MARK: Starting

export function createTutorSession(input: {
  sessionId: string;
  studentId: string;
  plan: TutorSessionPlan;
  language?: ExplanationLanguage;
  at: string;
}): TutorSessionState {
  return {
    schemaVersion: tutorSessionSchemaVersion,
    sessionId: input.sessionId,
    studentId: input.studentId,
    language: input.language ?? "english",
    plan: input.plan,
    status: "not-started",
    segmentIndex: 0,
    retrievalIndex: 0,
    stack: [],
    remediationStartedAt: null,
    remediationItem: null,
    usedItemIds: [],
    instructedSkillIds: [],
    deferredSkillIds: [],
    lastExchange: null,
    cardToShowItemId: null,
    pendingHintOverAllowed: null,
    pendingSentencesHeld: 0,
    outcomes: [],
    log: [],
    endedEarly: false,
    startedAt: null,
    updatedAt: input.at,
  };
}

/** Reads a saved state back, refusing one from another schema version. */
export function restoreTutorSession(json: string): TutorSessionState {
  const state = JSON.parse(json) as TutorSessionState;
  if (state?.schemaVersion !== tutorSessionSchemaVersion) {
    throw new Error(`a tutor session saved with schema ${String(state?.schemaVersion)} can't be restored by schema ${tutorSessionSchemaVersion}`);
  }
  return state;
}

// MARK: Advancing

/**
 * Applies one event and returns the next state and what the bridge must do.
 * Never changes `state`. An event that doesn't fit the current step (an
 * answer to an item that isn't on screen, a help request with nothing open)
 * changes nothing and is logged. "continue" while an answer is awaited is a
 * conversation turn: nothing moves, and the brief says the problem is still
 * open.
 */
export function advanceTutorSession(
  state: TutorSessionState,
  event: TutorEvent,
  context: TutorEngineContext,
): { state: TutorSessionState; effects: TutorEffect[] } {
  const run = new SessionRun(structuredClone(state), event, context);
  run.apply();
  return { state: run.state, effects: run.effects };
}

/** One event's work on a private copy of the state. */
class SessionRun {
  readonly effects: TutorEffect[] = [];
  private readonly cap: RemediationCap;
  private readonly ladderParameters: HintLadderParameters;

  constructor(
    readonly state: TutorSessionState,
    private readonly event: TutorEvent,
    private readonly context: TutorEngineContext,
  ) {
    this.cap = context.remediationCap ?? defaultRemediationCap;
    this.ladderParameters = context.ladderParameters ?? defaultHintLadderParameters;
  }

  apply(): void {
    const { state, event } = this;
    state.updatedAt = event.at;
    // Reports about Claude's reply that just ended: kept for the next turn's brief; the turn itself doesn't move.
    if (event.type === "hint-reported") return this.handleHintReport(event);
    if (event.type === "reply-guarded") return this.handleReplyGuarded(event);

    state.cardToShowItemId = null;
    state.lastExchange = { at: event.at, event: event.type };
    if (state.pendingHintOverAllowed) {
      state.lastExchange.hintOverAllowed = state.pendingHintOverAllowed;
      state.pendingHintOverAllowed = null;
    }
    if (state.pendingSentencesHeld > 0) {
      state.lastExchange.sentencesHeldLastReply = state.pendingSentencesHeld;
      state.pendingSentencesHeld = 0;
    }
    if (state.status === "finished") return this.ignore("the session has finished");

    switch (event.type) {
      case "start":
        if (state.status !== "not-started") return this.ignore("the session has already started");
        state.status = "running";
        state.startedAt = event.at;
        return this.startSegment();
      case "continue":
        if (state.status !== "running") return this.ignore("the session hasn't started");
        return this.handleContinue();
      case "conversation":
        return;
      case "answer":
        if (state.status !== "running") return this.ignore("the session hasn't started");
        return this.handleAnswer(event);
      case "help-request":
        if (state.status !== "running") return this.ignore("the session hasn't started");
        return this.handleHelpRequest(event);
      case "end-session":
        return this.handleEndSession(event.reason === "time-up");
      case "stop":
        return this.handleStop();
    }
  }

  // MARK: Segments

  private get segment(): PlannedSegment | undefined {
    return this.state.plan.segments[this.state.segmentIndex];
  }

  private get top(): SkillFrame | undefined {
    return this.state.stack.at(-1);
  }

  /** Starts the segment at segmentIndex (skipping any that can't run), or finishes the session. */
  private startSegment(): void {
    const { state } = this;
    while (state.segmentIndex < state.plan.segments.length) {
      const segment = this.segment!;
      state.stack = [];
      state.remediationStartedAt = null;
      state.remediationItem = null;
      const skillId = segment.kind === "retrieval" ? segment.skillIds[state.retrievalIndex] : segment.skillId;
      if (skillId === undefined) {
        state.segmentIndex += 1;
        state.retrievalIndex = 0;
        continue;
      }
      if (segment.kind === "new-skill") {
        state.stack.push(this.newFrame("segment", skillId, { step: "brief", fresh: segment.fresh, levelsDown: 0 }));
        this.setTransition("segment-started");
        return;
      }
      const frame = this.newFrame("segment", skillId, { step: "practice", fresh: false, levelsDown: 0 });
      state.stack.push(frame);
      if (this.presentItem(frame, segment.kind)) {
        this.setTransition("segment-started");
        return;
      }
      this.skipSegment(`no practice item left for ${skillId}`);
    }
    this.finishSession();
  }

  private skipSegment(reason: string): void {
    const { state } = this;
    const segment = this.segment!;
    this.log({ kind: "segment-skipped", at: this.event.at, segmentIndex: state.segmentIndex, reason });
    this.recordOutcome("skipped", segment.kind === "retrieval" ? segment.skillIds[state.retrievalIndex] : segment.skillId);
    this.moveToNextSegmentPosition();
  }

  /** After a segment's frame ends: the next retrieval question, or the next segment. */
  private moveToNextSegmentPosition(): void {
    const { state } = this;
    const segment = this.segment;
    state.stack = [];
    state.remediationStartedAt = null;
    state.remediationItem = null;
    if (segment?.kind === "retrieval" && state.retrievalIndex + 1 < segment.skillIds.length) {
      state.retrievalIndex += 1;
    } else {
      state.segmentIndex += 1;
      state.retrievalIndex = 0;
    }
  }

  private recordOutcome(result: SegmentOutcome["result"], skillId: string): void {
    const segment = this.segment;
    if (!segment) return;
    this.state.outcomes.push({ segmentIndex: this.state.segmentIndex, kind: segment.kind, skillId, result });
  }

  private finishSession(): void {
    const { state } = this;
    state.status = "finished";
    state.stack = [];
    this.setTransition(state.endedEarly ? "session-ended-early" : "session-finished");
    this.effects.push({ kind: "session-finished", summary: summariseTutorSession(state) });
  }

  // MARK: Continue

  private handleContinue(): void {
    const frame = this.top;
    if (!frame) return this.startSegment();
    if (this.state.remediationStartedAt && this.capStatus().status === "move-on" && frame.step !== "practice") return this.moveOnByCap();
    switch (frame.step) {
      case "brief":
        if (frame.fresh || frame.role === "prerequisite-lesson") return this.startTeach(frame, 0, null);
        frame.fadeStage = "solve-yourself";
        return this.startGuidedPractice(frame);
      case "teach":
        return this.startWorkedExample(frame);
      case "worked-example":
        if (frame.fadeStage === "full-example") frame.fadeStage = "last-step-blank";
        // A short prerequisite lesson goes straight to one problem of their own.
        if (frame.role === "prerequisite-lesson") frame.fadeStage = "solve-yourself";
        return this.startGuidedPractice(frame);
      default:
        // An answer is awaited and the student said something else: a conversation turn. Nothing moves;
        // the brief says the item is still open (lastExchange was cleared above).
        return;
    }
  }

  private startTeach(frame: SkillFrame, angle: number, misconceptionId: string | null): void {
    frame.step = "teach";
    frame.teachAngle = angle;
    frame.reteachMisconceptionId = misconceptionId;
    frame.item = null;
    this.markInstructed(frame.skillId);
    this.effects.push({ kind: "teach", skillId: frame.skillId, angle, misconceptionId });
  }

  /** A near-identical problem walked through in full; nothing is asked of the student on it. */
  private startWorkedExample(frame: SkillFrame, options: { avoidAnswerOf?: TutorPracticeItem } = {}): void {
    frame.step = "worked-example";
    frame.fadeStage = "full-example";
    const presented = this.presentItem(frame, "worked-example", { differentAnswerFrom: options.avoidAnswerOf });
    if (!presented) {
      // No example to show: straight to faded practice rather than a dead end.
      frame.fadeStage = "last-step-blank";
      return this.startGuidedPractice(frame);
    }
    frame.item!.ladder = markSolutionShown(closeLadder(frame.item!.ladder));
    this.markInstructed(frame.skillId);
  }

  private startGuidedPractice(frame: SkillFrame, options: { yourTurn?: boolean; avoidAnswerOf?: TutorPracticeItem } = {}): void {
    frame.step = "guided-practice";
    if (!this.presentItem(frame, "guided", { yourTurn: options.yourTurn, differentAnswerFrom: options.avoidAnswerOf })) {
      this.endFrameWithoutItems(frame);
    }
  }

  private startIndependentCheck(frame: SkillFrame): void {
    frame.step = "independent-check";
    if (!this.presentItem(frame, "independent-check")) {
      // Nothing unseen left to check with: the run ends as practised, not checked.
      this.log({ kind: "no-item", at: this.event.at, skillId: frame.skillId, purpose: "independent-check" });
      this.finishFrame(frame, "done");
    }
  }

  // MARK: Answers

  private handleAnswer(event: Extract<TutorEvent, { type: "answer" }>): void {
    const frame = this.top;
    const itemRun = frame?.item;
    if (!frame || !itemRun || itemRun.item.itemId !== event.itemId) return this.ignore(`no item ${event.itemId} is waiting for an answer`);
    if (itemRun.purpose === "worked-example" || itemRun.ladder.closed) return this.ignore(`${event.itemId} isn't asking for an answer`);

    const attemptNumber = itemRun.ladder.attempts.length + 1;
    const hintsUsed = aidBeforeNextAttempt(itemRun.ladder);
    // Read before the attempt is recorded: a slip is judged on what the model believed before this miss.
    const probabilityBefore = this.context.skillProbability(frame.skillId);
    this.context.recordAttempt(this.attemptRecord(frame, itemRun, event, hintsUsed));
    this.state.instructedSkillIds = this.state.instructedSkillIds.filter((skillId) => skillId !== frame.skillId);
    itemRun.ladder = recordLadderAttempt(itemRun.ladder, { at: event.at, outcome: event.grade.outcome });
    if (event.answerText) itemRun.studentWork.push(event.answerText);
    this.state.lastExchange!.answer = {
      itemId: event.itemId,
      text: event.answerText ?? null,
      outcome: event.grade.outcome,
      gradedBy: event.grade.gradedBy,
      attemptNumber,
      unaided: hintsUsed === 0,
    };

    frame.firstAnswerCorrect ??= event.grade.outcome === "correct";
    if (event.grade.outcome === "correct") return this.handleCorrectAnswer(frame, itemRun, hintsUsed);
    return this.handleWrongAnswer(frame, itemRun, event.grade, probabilityBefore);
  }

  private attemptRecord(
    frame: SkillFrame,
    itemRun: ItemRun,
    event: Extract<TutorEvent, { type: "answer" }>,
    hintsUsed: number,
  ): RecordAttemptInput {
    const phase: EvidencePhase = itemRun.purpose === "probe" ? "probe" : itemRun.purpose === "review" ? "review" : "tutor";
    return {
      studentId: this.state.studentId,
      skillId: frame.skillId,
      itemId: itemRun.item.itemId,
      itemKind: itemRun.item.kind,
      phase,
      outcome: event.grade.outcome,
      gradedCorrectness: event.grade.gradedCorrectness,
      gradedBy: event.grade.outcome === "dont-know" ? "none" : event.grade.gradedBy,
      firstErrorStep: event.grade.firstErrorStep ?? null,
      misconceptionIds: [...(event.grade.misconceptionIds ?? [])],
      hintsUsed,
      timeTakenMs: event.timeTakenMs ?? null,
      afterInstruction: this.state.instructedSkillIds.includes(frame.skillId),
      sessionId: this.state.sessionId,
      guessOverride: itemRun.item.guessOverride ?? null,
      slipOverride: itemRun.item.slipOverride ?? null,
      recordedAt: new Date(event.at),
    };
  }

  private handleCorrectAnswer(frame: SkillFrame, itemRun: ItemRun, hintsUsed: number): void {
    frame.failedSinceCorrect = 0;
    frame.lastAnswerCorrect = true;
    if (frame.role === "segment" && !itemRun.endsFrameAs) {
      this.state.remediationStartedAt = null;
      this.state.remediationItem = null;
    }

    if (itemRun.endsFrameAs) return this.finishFrame(frame, itemRun.endsFrameAs);
    // Rule 10: they got here after being shown how; a near-identical problem of their own comes next.
    if (itemRun.ladder.solutionShown && !itemRun.isYourTurn) return this.presentYourTurn(frame, itemRun.item, { walkthrough: false });

    switch (frame.step) {
      case "prerequisite-probe":
        return this.finishFrame(frame, "done", "probe-correct");
      case "practice":
        return this.finishFrame(frame, "done");
      case "guided-practice": {
        if (frame.role === "prerequisite-lesson") return this.finishFrame(frame, "done");
        if (frame.fadeStage === "solve-yourself") return this.startIndependentCheck(frame);
        frame.fadeStage = fadeOrder[Math.min(fadeOrder.indexOf(frame.fadeStage) + 1, fadeOrder.length - 1)];
        return this.startGuidedPractice(frame);
      }
      case "independent-check":
        if (hintsUsed > 0) {
          // Asked for help on the check: it doesn't count (rule 12); one more of their own, then a fresh check.
          this.setTransition("aided-check");
          frame.fadeStage = "solve-yourself";
          return this.startGuidedPractice(frame);
        }
        return this.finishFrame(frame, this.context.masteryRuleMet(frame.skillId) ? "mastered" : "checked");
      default:
        return this.ignore(`an answer arrived in ${frame.step}`);
    }
  }

  private handleWrongAnswer(frame: SkillFrame, itemRun: ItemRun, grade: GradedAnswer, probabilityBefore: number): void {
    const previousAnswerCorrect = frame.lastAnswerCorrect === true;
    frame.failedSinceCorrect += 1;
    frame.lastAnswerCorrect = false;
    if (this.state.remediationStartedAt === null) {
      this.state.remediationStartedAt = this.event.at;
      this.state.remediationItem = this.state.stack[0]?.item?.item ?? itemRun.item;
    }

    if (itemRun.endsFrameAs) return this.finishFrame(frame, itemRun.endsFrameAs);
    if (frame.step === "prerequisite-probe") return this.handleFailedProbe(frame, itemRun);
    if (this.capStatus().status === "move-on") return this.moveOnByCap();

    if (itemRun.ladder.helpMode === "off") {
      // The no-help problem or a retrieval question: one attempt, then it's gone through, then their turn (rule 10).
      itemRun.ladder = markSolutionShown(closeLadder(itemRun.ladder));
      return this.presentYourTurn(frame, itemRun.item, { walkthrough: true, endsFrameAs: "done" });
    }

    const diagnosis = this.diagnose(frame, itemRun, grade, { probabilityBefore, previousAnswerCorrect });
    this.state.lastExchange!.diagnosis = diagnosis;
    this.log({ kind: "diagnosis", at: this.event.at, itemId: itemRun.item.itemId, skillId: frame.skillId, errorClass: diagnosis.errorClass, reason: diagnosis.reason });
    if (diagnosis.errorClass === "language") {
      // Rule 6: the maths was fine; rephrase or translate the same problem. No re-teach, and no maths help given.
      this.setTransition("rephrase");
      return;
    }
    // Feedback after a wrong answer is teaching: the next try follows instruction (BKT's learning step).
    this.markInstructed(frame.skillId);

    if (frame.step === "practice") return this.remediateSingleItem(frame, itemRun);

    switch (diagnosis.errorClass) {
      case "slip":
        this.giveFeedback(itemRun);
        return;
      case "misconception":
        itemRun.ladder = closeLadder(itemRun.ladder);
        this.setTransition("reteach");
        return this.startTeach(frame, frame.teachAngle + 1, diagnosis.misconceptionId ?? null);
      case "missing-prerequisite":
        if (this.startProbe(frame, diagnosis.prerequisiteSkillId!)) return;
        itemRun.ladder = closeLadder(itemRun.ladder);
        this.setTransition("reteach");
        return this.startTeach(frame, frame.teachAngle + 1, null);
      case "undiagnosed":
        if (shouldSwitchToWorkedExample(itemRun.ladder, this.ladderParameters)) return this.switchToWorkedExample(frame, itemRun);
        this.giveFeedback(itemRun);
        return;
    }
  }

  /**
   * Quick wins and reviews stay short: feedback on the first miss; on the
   * second a worked near-identical example and one problem of their own, then
   * the segment ends (a missed review sends the skill back to learning in the
   * learner model, and the planner brings it back).
   */
  private remediateSingleItem(frame: SkillFrame, itemRun: ItemRun): void {
    if (failedAttemptCount(itemRun.ladder) < this.ladderParameters.failedAttemptsBeforeWorkedExample) {
      this.giveFeedback(itemRun);
      return;
    }
    itemRun.ladder = closeLadder(itemRun.ladder);
    const example = this.showExample(frame, itemRun.item);
    this.presentYourTurn(frame, itemRun.item, { walkthrough: false, endsFrameAs: "done", avoidAnswerOf: example, excludedItemIds: example ? [example.itemId] : [] });
    this.setTransition("worked-example-switch");
  }

  /** Rule 9: two failed attempts → a worked near-identical example, then fading from the last step. */
  private switchToWorkedExample(frame: SkillFrame, itemRun: ItemRun): void {
    itemRun.ladder = closeLadder(itemRun.ladder);
    this.setTransition("worked-example-switch");
    this.startWorkedExample(frame, { avoidAnswerOf: itemRun.item });
  }

  private giveFeedback(itemRun: ItemRun): void {
    const feedback = giveFeedbackAfterWrongAnswer(itemRun.ladder, this.event.at);
    itemRun.ladder = feedback.state;
    this.state.lastExchange!.feedbackLevel = feedback.level;
  }

  /** Rule 5's classification, in this order: language, misconception, slip, missing prerequisite. */
  private diagnose(
    frame: SkillFrame,
    itemRun: ItemRun,
    grade: GradedAnswer,
    before: { probabilityBefore: number; previousAnswerCorrect: boolean },
  ): WrongAnswerDiagnosis {
    const canProbeDeeper = frame.levelsDown < 2;
    const prerequisiteIds = this.context.graph.prerequisites(frame.skillId).map((edge) => edge.skillId);
    const labelled = grade.suspectedPrerequisiteSkillId ?? undefined;
    const learnerProbe = canProbeDeeper ? this.context.choosePrerequisiteProbe(frame.skillId, frame.levelsDown) : undefined;
    const bareFormItemId = itemRun.item.bareFormItemId;
    return classifyWrongAnswer({
      item: itemRun.item,
      grade,
      failedAttemptsOnItem: failedAttemptCount(itemRun.ladder),
      failedSinceCorrectOnSkill: frame.failedSinceCorrect,
      skillProbability: before.probabilityBefore,
      knownThreshold: this.context.knownThreshold,
      previousAttemptOnSkillCorrect: before.previousAnswerCorrect,
      bareFormSolved: bareFormItemId !== undefined && (this.context.answeredCorrectlyBefore?.(bareFormItemId) ?? false),
      prerequisiteProbeSkillId:
        canProbeDeeper && labelled && prerequisiteIds.includes(labelled) ? labelled : learnerProbe?.skillId,
      labelledPrerequisite: canProbeDeeper && labelled !== undefined && prerequisiteIds.includes(labelled),
    });
  }

  // MARK: Prerequisite probes (rule 5, §6.2)

  /** Pushes a one-question probe on `skillId` above `frame`. False when the skill has no item to ask. */
  private startProbe(frame: SkillFrame, skillId: string): boolean {
    const probe = this.newFrame("probe", skillId, { step: "prerequisite-probe", fresh: false, levelsDown: frame.levelsDown + 1 });
    this.state.stack.push(probe);
    if (!this.presentItem(probe, "probe")) {
      this.state.stack.pop();
      return false;
    }
    if (frame.item) frame.item.ladder = closeLadder(frame.item.ladder);
    this.setTransition("probe-started");
    return true;
  }

  private handleFailedProbe(frame: SkillFrame, itemRun: ItemRun): void {
    itemRun.ladder = closeLadder(itemRun.ladder);
    this.setTransition("probe-wrong");
    if (this.capStatus().status === "move-on") return this.moveOnByCap();
    const deeper = frame.levelsDown < 2 ? this.context.choosePrerequisiteProbe(frame.skillId, frame.levelsDown) : undefined;
    if (deeper && this.startProbe(frame, deeper.skillId)) return;
    // The foundation breaks here: a short lesson on this skill, then back up.
    this.becomePrerequisiteLesson(frame);
  }

  private becomePrerequisiteLesson(frame: SkillFrame): void {
    frame.role = "prerequisite-lesson";
    frame.step = "brief";
    frame.fresh = true;
    frame.item = null;
    frame.fadeStage = "full-example";
    frame.failedSinceCorrect = 0;
    this.setTransition("prerequisite-lesson-started");
  }

  // MARK: Ending frames

  /** Ends the top frame and goes back to the one below, or ends the segment. */
  private finishFrame(frame: SkillFrame, endStep: TutorStep, transition?: TurnTransition): void {
    const { state } = this;
    frame.step = endStep;
    state.stack.pop();
    const below = this.top;
    if (!below) {
      if (endStep === "deferred") {
        state.deferredSkillIds = [...new Set([...state.deferredSkillIds, frame.skillId])];
        this.setTransition("deferred-by-cap");
      } else if (endStep === "mastered") this.setTransition("skill-mastered");
      else if (endStep === "checked") this.setTransition("skill-checked");
      else this.setTransition(transition ?? "segment-finished");
      this.recordOutcome(segmentResult(endStep, frame, this.segment?.kind), frame.skillId);
      this.moveToNextSegmentPosition();
      return this.startNextFrameOrSegment();
    }
    // Back from a probe or a prerequisite lesson.
    if (transition === "probe-correct") {
      this.setTransition("probe-correct");
      // The probed skill is fine: the gap is in the skill below. A probe below becomes its lesson; the segment's skill is re-taught.
      if (below.role === "probe") return this.becomePrerequisiteLesson(below);
      return this.startTeach(below, below.teachAngle + 1, null);
    }
    this.setTransition("returned-from-prerequisite");
    if (below.role === "probe") return this.becomePrerequisiteLesson(below);
    below.fadeStage = "full-example";
    return this.startWorkedExample(below);
  }

  private startNextFrameOrSegment(): void {
    const transition = this.state.lastExchange?.transition;
    this.startSegment();
    // Keep what the segment that just ended says (mastered, deferred…) over "segment-started".
    if (transition && this.state.lastExchange && this.state.status === "running") this.state.lastExchange.transition = transition;
  }

  /** A skill with no items left for the next step: end it as practised. */
  private endFrameWithoutItems(frame: SkillFrame): void {
    this.log({ kind: "no-item", at: this.event.at, skillId: frame.skillId, purpose: "guided" });
    this.finishFrame(frame, "done");
  }

  // MARK: The remediation cap (rule 15)

  private capStatus(): RemediationCapStatus {
    return remediationCapStatus(this.state.remediationStartedAt, this.event.at, this.cap);
  }

  /**
   * Past the cap: drop any probes, go through the segment's problem, give one
   * your-turn problem, and after it move on (the skill is deferred).
   */
  private moveOnByCap(): void {
    const { state } = this;
    const segmentFrame = state.stack[0];
    this.log({ kind: "remediation-cap", at: this.event.at, skillId: segmentFrame.skillId, elapsedMs: this.capStatus().elapsedMs });
    state.stack = [segmentFrame];
    const failedItem = state.remediationItem ?? segmentFrame.item?.item ?? null;
    if (!failedItem) return this.finishFrame(segmentFrame, "deferred");
    if (segmentFrame.item) segmentFrame.item.ladder = closeLadder(segmentFrame.item.ladder);
    if (segmentFrame.step !== "practice") segmentFrame.step = "guided-practice";
    this.presentYourTurn(segmentFrame, failedItem, { walkthrough: true, endsFrameAs: "deferred" });
    // Said after presentYourTurn's own "your-turn", so the brief knows to go through it and move on.
    if (state.lastExchange?.transition === "your-turn") this.setTransition("deferred-by-cap");
  }

  // MARK: Help requests

  private handleHelpRequest(event: Extract<TutorEvent, { type: "help-request" }>): void {
    const frame = this.top;
    const itemRun = frame?.item;
    if (!frame || !itemRun || itemRun.purpose === "worked-example" || itemRun.ladder.closed) {
      return this.ignore(`no problem is waiting for an answer (step ${frame?.step ?? "none"})`);
    }
    if (this.state.remediationStartedAt && this.capStatus().status === "move-on" && itemRun.ladder.helpMode === "on") return this.moveOnByCap();

    const decided = decideHelpRequest(itemRun.ladder, { at: event.at, kind: event.kind }, this.ladderParameters);
    itemRun.ladder = decided.state;
    this.state.lastExchange!.helpDecision = decided.decision;
    if (decided.decision.kind === "ask-for-attempt" && decided.decision.gamingSignal) {
      this.log({ kind: "gaming", at: event.at, itemId: itemRun.item.itemId, skillId: frame.skillId, signal: decided.decision.gamingSignal });
    }
    if (decided.decision.kind === "worked-example") this.showExample(frame, itemRun.item);
    if (decided.decision.kind === "give-hint" || decided.decision.kind === "show-step" || decided.decision.kind === "worked-example") {
      this.markInstructed(frame.skillId);
    }
  }

  /** Puts a worked near-identical example in this turn (the open item stays theirs). Undefined when none is left. */
  private showExample(frame: SkillFrame, openItem: TutorPracticeItem): TutorPracticeItem | undefined {
    const example = choosePracticeItem({
      items: this.context.itemsForSkill(frame.skillId),
      purpose: "worked-example",
      usedThisSession: new Set(this.state.usedItemIds),
      usedInOrder: this.state.usedItemIds,
      seenBefore: this.context.itemsSeenBefore,
      answeredCorrectly: this.context.answeredCorrectlyBefore,
      justSolvedItemId: this.justSolvedItemId(),
      like: openItem,
      differentAnswerFrom: openItem,
    });
    if (!example) {
      this.log({ kind: "no-item", at: this.event.at, skillId: frame.skillId, purpose: "worked-example" });
      return undefined;
    }
    const seenEarlier = this.state.usedItemIds.includes(example.itemId);
    this.state.usedItemIds.push(example.itemId);
    this.state.lastExchange!.exampleItem = example;
    if (seenEarlier) this.state.lastExchange!.exampleSeenEarlier = true;
    return example;
  }

  /** The item this event just answered right: a reused item is never that one. */
  private justSolvedItemId(): string | undefined {
    const answer = this.state.lastExchange?.answer;
    return answer && answer.outcome === "correct" ? answer.itemId : undefined;
  }

  // MARK: Claude's hint reports

  private handleHintReport(event: Extract<TutorEvent, { type: "hint-reported" }>): void {
    const itemRun = this.top?.item;
    if (!itemRun) return;
    // Integration: a report over the allowed level is logged and named in the
    // next brief, but counted at the allowed level, so Claude can't climb the
    // ladder past the engine. It still counts as help (at least level 1), so
    // the next attempt earns no mastery credit (rule 12).
    const allowedLevel = itemRun.ladder.turnLevel;
    const overAllowed = allowedLevel === null ? event.level > 0 : event.level > allowedLevel;
    const countedLevel: HintLevel = overAllowed ? (Math.max(1, allowedLevel ?? 0) as HintLevel) : event.level;
    const report = recordReportedHint(itemRun.ladder, { at: event.at, level: countedLevel });
    itemRun.ladder = report.state;
    if (event.level > 0) this.markInstructed(this.top!.skillId);
    if (overAllowed) {
      this.log({ kind: "hint-over-allowed", at: event.at, itemId: itemRun.item.itemId, reported: event.level, allowed: allowedLevel });
      this.state.pendingHintOverAllowed = { reported: event.level, allowed: allowedLevel };
    }
  }

  private handleReplyGuarded(event: Extract<TutorEvent, { type: "reply-guarded" }>): void {
    if (!(event.sentences > 0)) return;
    this.log({ kind: "answer-held", at: event.at, itemId: this.top?.item?.item.itemId ?? null, sentences: event.sentences });
    this.state.pendingSentencesHeld += event.sentences;
  }

  // MARK: Ending the session

  /**
   * On to the closing problem and recall, skipping what's left before them.
   * The part under way is recorded as stopped (a new skill is picked up next
   * time). `timeUp`: the planned minutes are up, which is a normal finish,
   * so the session isn't marked as ended early.
   */
  private handleEndSession(timeUp: boolean): void {
    const { state } = this;
    if (state.status !== "running") {
      if (!timeUp) state.endedEarly = true;
      return this.finishSession();
    }
    const closingIndex = state.plan.segments.findIndex((segment, index) => index >= state.segmentIndex && (segment.kind === "no-help-check" || segment.kind === "retrieval"));
    const currentKind = this.segment?.kind;
    if (currentKind === "no-help-check" || currentKind === "retrieval") return this.ignore("already closing the session");
    if (!timeUp) state.endedEarly = true;
    const frame = state.stack[0];
    if (frame) this.recordOutcome("stopped", frame.skillId);
    for (let index = state.segmentIndex + 1; index < (closingIndex === -1 ? state.plan.segments.length : closingIndex); index += 1) {
      const segment = state.plan.segments[index];
      this.log({ kind: "segment-skipped", at: this.event.at, segmentIndex: index, reason: timeUp ? "the session's time was up" : "the session ended early" });
      state.outcomes.push({ segmentIndex: index, kind: segment.kind, skillId: segment.kind === "retrieval" ? segment.skillIds[0] : segment.skillId, result: "skipped" });
    }
    state.stack = [];
    state.remediationStartedAt = null;
    state.remediationItem = null;
    state.retrievalIndex = 0;
    if (closingIndex === -1) return this.finishSession();
    state.segmentIndex = closingIndex;
    this.startSegment();
    this.setTransition(timeUp ? "time-up" : "session-ended-early");
  }

  /** The End button: finish now, with what was left recorded as stopped (the segment on) or skipped (the rest). */
  private handleStop(): void {
    const { state } = this;
    state.endedEarly = true;
    if (state.status === "running") {
      const frame = state.stack[0];
      if (frame) this.recordOutcome("stopped", frame.skillId);
      for (let index = state.segmentIndex + (frame ? 1 : 0); index < state.plan.segments.length; index += 1) {
        const segment = state.plan.segments[index];
        this.log({ kind: "segment-skipped", at: this.event.at, segmentIndex: index, reason: "the session was stopped" });
        state.outcomes.push({ segmentIndex: index, kind: segment.kind, skillId: segment.kind === "retrieval" ? segment.skillIds[0] : segment.skillId, result: "skipped" });
      }
    }
    state.remediationStartedAt = null;
    state.remediationItem = null;
    this.finishSession();
  }

  // MARK: Items

  private newFrame(role: FrameRole, skillId: string, options: { step: TutorStep; fresh: boolean; levelsDown: number }): SkillFrame {
    return {
      role,
      skillId,
      skillName: this.context.graph.skill(skillId)?.name ?? skillId,
      step: options.step,
      fresh: options.fresh,
      teachAngle: 0,
      reteachMisconceptionId: null,
      fadeStage: options.fresh ? "full-example" : "solve-yourself",
      item: null,
      levelsDown: options.levelsDown,
      failedSinceCorrect: 0,
      lastAnswerCorrect: null,
      firstAnswerCorrect: null,
    };
  }

  /**
   * Chooses and shows an item for `frame`. The item's help mode, fade and
   * built-in aid follow from the purpose and the frame's fade stage.
   */
  private presentItem(
    frame: SkillFrame,
    purpose: ItemPurpose | PlannedSegmentKind,
    options: {
      yourTurn?: boolean;
      like?: TutorPracticeItem;
      differentAnswerFrom?: TutorPracticeItem;
      endsFrameAs?: ItemRun["endsFrameAs"];
      excludedItemIds?: readonly string[];
    } = {},
  ): boolean {
    const itemPurpose: ItemPurpose = purpose === "new-skill" ? "guided" : purpose;
    // Never the item just on screen, nor one whose solution this turn shows.
    const excluded = new Set([...(options.excludedItemIds ?? []), ...(frame.item ? [frame.item.item.itemId] : [])]);
    const item = choosePracticeItem({
      items: this.context.itemsForSkill(frame.skillId),
      purpose: itemPurpose,
      usedThisSession: new Set(this.state.usedItemIds),
      usedInOrder: this.state.usedItemIds,
      seenBefore: this.context.itemsSeenBefore,
      answeredCorrectly: this.context.answeredCorrectlyBefore,
      justSolvedItemId: this.justSolvedItemId(),
      like: options.like,
      differentAnswerFrom: options.differentAnswerFrom,
      excludedItemIds: excluded,
    });
    if (!item) {
      this.log({ kind: "no-item", at: this.event.at, skillId: frame.skillId, purpose: itemPurpose });
      return false;
    }
    const helpMode: HelpMode = itemPurpose === "probe" || itemPurpose === "no-help-check" || itemPurpose === "retrieval" ? "off" : "on";
    const fadeStage = itemPurpose === "worked-example" ? "full-example" : itemPurpose === "guided" ? frame.fadeStage : "solve-yourself";
    const shownStepCount = shownStepCountFor(item, fadeStage);
    // A faded example's shown steps, or a your-turn right after a shown solution, are help: no mastery credit (rule 12).
    const builtInAid = shownStepCount > 0 || options.yourTurn ? 1 : 0;
    const seenEarlierThisSession = this.state.usedItemIds.includes(item.itemId);
    frame.item = {
      item,
      purpose: options.yourTurn ? "your-turn" : itemPurpose,
      fadeStage,
      shownStepCount,
      isYourTurn: options.yourTurn ?? false,
      ...(seenEarlierThisSession ? { seenEarlierThisSession } : {}),
      endsFrameAs: options.endsFrameAs ?? null,
      ladder: startHintLadder({ itemId: item.itemId, at: this.event.at, helpMode, topicIsNew: frame.fresh, builtInAid }),
      studentWork: [],
      presentedAt: this.event.at,
    };
    this.state.usedItemIds.push(item.itemId);
    this.state.cardToShowItemId = item.itemId;
    this.effects.push({ kind: "show-item", itemId: item.itemId, skillId: frame.skillId, purpose: frame.item.purpose, helpMode });
    return true;
  }

  /**
   * Rule 10: after an answer was shown, a near-identical problem of their own.
   * `walkthrough`: the shown item is gone through in this same turn first.
   */
  private presentYourTurn(
    frame: SkillFrame,
    shownItem: TutorPracticeItem,
    options: { walkthrough: boolean; endsFrameAs?: ItemRun["endsFrameAs"]; avoidAnswerOf?: TutorPracticeItem; excludedItemIds?: readonly string[] },
  ): void {
    if (options.walkthrough) this.state.lastExchange!.walkthroughItem = shownItem;
    this.markInstructed(frame.skillId);
    const presented = this.presentItem(frame, "your-turn", {
      yourTurn: true,
      like: shownItem,
      differentAnswerFrom: options.avoidAnswerOf ?? shownItem,
      endsFrameAs: options.endsFrameAs,
      excludedItemIds: [shownItem.itemId, ...(options.excludedItemIds ?? [])],
    });
    if (!presented) {
      // No near-identical problem left: going through it ends this frame.
      return this.finishFrame(frame, options.endsFrameAs ?? "done");
    }
    this.setTransition("your-turn");
  }

  // MARK: Small helpers

  private markInstructed(skillId: string): void {
    if (!this.state.instructedSkillIds.includes(skillId)) this.state.instructedSkillIds.push(skillId);
  }

  private setTransition(transition: TurnTransition): void {
    if (this.state.lastExchange) this.state.lastExchange.transition = transition;
  }

  private log(entry: TutorLogEntry): void {
    this.state.log.push(entry);
    this.effects.push({ kind: "log", entry });
  }

  private ignore(reason: string): void {
    this.log({ kind: "ignored-event", at: this.event.at, event: this.event.type, reason });
  }
}

// MARK: Pure helpers (exported for tests and the brief)

/** How many of an item's solution steps a fade stage shows worked. */
export function shownStepsFor(fadeStage: FadeStage, stepCount: number): number {
  switch (fadeStage) {
    case "full-example":
      return stepCount;
    case "last-step-blank":
      return Math.max(0, stepCount - 1);
    case "more-blanks":
      return Math.max(0, Math.min(stepCount - 2, Math.floor(stepCount / 2)));
    case "solve-yourself":
      return 0;
  }
}

/**
 * The steps a faded item shows worked: the fade stage's count, but never a
 * step that already gives the answer away ("x = 8/2" before "x = 4"), or the
 * blank would be no blank at all and the answer guard would cut the step.
 */
export function shownStepCountFor(item: TutorPracticeItem, fadeStage: FadeStage): number {
  const fadeCount = shownStepsFor(fadeStage, item.solutionSteps.length);
  if (fadeStage === "full-example" || fadeCount === 0) return fadeCount;
  const firstGivingAway = stepsGivingAnswerAway(item).indexOf(true);
  return firstGivingAway === -1 ? fadeCount : Math.min(fadeCount, firstGivingAway);
}

/**
 * Rule 5: why was it wrong? Decided in this order, each needing evidence:
 * 1. language: a word problem whose bare twin they solved (rule 6);
 * 2. misconception: a known wrong idea was matched (a CAS-matched distractor
 *    or Claude's label of the working);
 * 3. slip: the first miss on this item, on a skill they have (known by the
 *    model, or their previous attempt at it was right); never "I don't know";
 * 4. missing prerequisite: Claude's label names a direct prerequisite, or
 *    two misses on the skill since its last right answer (the learner
 *    model's probe rule) with a prerequisite left to probe.
 * Otherwise "undiagnosed": feedback and another try, and after two failed
 * attempts a worked example (rule 9).
 */
export function classifyWrongAnswer(input: {
  item: TutorPracticeItem;
  grade: GradedAnswer;
  /** Failed attempts on this item, this one included. */
  failedAttemptsOnItem: number;
  /** Failed attempts on the skill in this frame since its last right one, this one included. */
  failedSinceCorrectOnSkill: number;
  skillProbability: number;
  knownThreshold: number;
  previousAttemptOnSkillCorrect: boolean;
  bareFormSolved: boolean;
  /** What a probe would ask about (Claude's labelled prerequisite, or the learner model's weakest). */
  prerequisiteProbeSkillId: string | undefined;
  /** Claude's label named a direct prerequisite of the skill. */
  labelledPrerequisite: boolean;
  failedAttemptsBeforeProbe?: number;
}): WrongAnswerDiagnosis {
  const { grade } = input;
  if (input.item.presentation === "word-problem" && input.bareFormSolved) {
    return { errorClass: "language", reason: "solved the bare equation but not the word problem" };
  }
  const misconceptionId = grade.misconceptionIds?.[0];
  if (misconceptionId) return { errorClass: "misconception", reason: `matched misconception ${misconceptionId}`, misconceptionId };
  const hasSkill = input.skillProbability >= input.knownThreshold || input.previousAttemptOnSkillCorrect;
  if (input.failedAttemptsOnItem === 1 && grade.outcome !== "dont-know" && hasSkill) {
    return { errorClass: "slip", reason: "first miss on a skill they have" };
  }
  if (input.prerequisiteProbeSkillId) {
    if (input.labelledPrerequisite) {
      return { errorClass: "missing-prerequisite", reason: `the working broke on ${input.prerequisiteProbeSkillId}`, prerequisiteSkillId: input.prerequisiteProbeSkillId };
    }
    if (input.failedSinceCorrectOnSkill >= (input.failedAttemptsBeforeProbe ?? 2)) {
      return { errorClass: "missing-prerequisite", reason: `${input.failedSinceCorrectOnSkill} misses in a row: probe ${input.prerequisiteProbeSkillId}`, prerequisiteSkillId: input.prerequisiteProbeSkillId };
    }
  }
  return { errorClass: "undiagnosed", reason: "no evidence yet of why" };
}

function segmentResult(endStep: TutorStep, frame: SkillFrame, kind: PlannedSegmentKind | undefined): SegmentOutcome["result"] {
  switch (endStep) {
    case "mastered":
      return "mastered";
    case "checked":
      return "checked";
    case "deferred":
      return "deferred";
    default: {
      // A single item reports its first answer (what came after was help); a skill run its last.
      const answer = kind === "new-skill" ? frame.lastAnswerCorrect : frame.firstAnswerCorrect;
      return answer === false ? "wrong" : "correct";
    }
  }
}

export function summariseTutorSession(state: TutorSessionState): TutorSessionSummary {
  const stopped = state.outcomes.find((outcome) => outcome.result === "stopped" && outcome.kind === "new-skill");
  return {
    sessionId: state.sessionId,
    endedEarly: state.endedEarly,
    outcomes: state.outcomes,
    deferredSkillIds: state.deferredSkillIds,
    resumeSkillId: stopped?.skillId ?? null,
    gamingSignals: state.log.filter((entry) => entry.kind === "gaming").length,
    hintsOverAllowed: state.log.filter((entry) => entry.kind === "hint-over-allowed").length,
    sentencesHeld: state.log.reduce((total, entry) => total + (entry.kind === "answer-held" ? entry.sentences : 0), 0),
  };
}

// MARK: The current turn

/** Everything the turn brief and the answer guard need about the turn Claude is about to take. */
export type TutorTurn = {
  status: TutorSessionState["status"];
  segment: PlannedSegment | null;
  segmentNumber: number;
  segmentCount: number;
  frame: SkillFrame | null;
  /** The frame below a probe or prerequisite lesson: the skill to go back to. */
  returnsToSkillName: string | null;
  item: ItemRun | null;
  /** The card to put on screen in this turn ([[practice:id]]). */
  cardToShowItemId: string | null;
  /** The most help this turn may give; null while help is off. */
  allowedHintLevel: HintLevel | null;
  /** The ceiling the ladder allows on this item now (the brief's "never beyond"). */
  maximumHintLevel: HintLevel | null;
  /** The open item's answer may be said now. */
  mayRevealAnswer: boolean;
  lastExchange: LastExchange | null;
  remediation: RemediationCapStatus;
  language: ExplanationLanguage;
  retrievalQuestionNumber: number | null;
  retrievalQuestionCount: number | null;
};

/** What Claude must do now, read from the state (nothing changes). */
export function currentTutorTurn(state: TutorSessionState, cap: RemediationCap = defaultRemediationCap): TutorTurn {
  const frame = state.stack.at(-1) ?? null;
  const below = state.stack.length > 1 ? state.stack[state.stack.length - 2] : null;
  const item = frame?.item ?? null;
  const answerable = item !== null && item.purpose !== "worked-example";
  const segment = state.status === "running" ? state.plan.segments[state.segmentIndex] ?? null : null;
  return {
    status: state.status,
    segment,
    segmentNumber: state.segmentIndex + 1,
    segmentCount: state.plan.segments.length,
    frame,
    returnsToSkillName: below?.skillName ?? null,
    item,
    cardToShowItemId: state.cardToShowItemId,
    allowedHintLevel: answerable ? item.ladder.turnLevel : null,
    maximumHintLevel: answerable ? maximumHintLevel(item.ladder) : null,
    mayRevealAnswer: item === null || item.purpose === "worked-example" || mayRevealAnswer(item.ladder),
    lastExchange: state.lastExchange,
    remediation: remediationCapStatus(state.remediationStartedAt, state.updatedAt, cap),
    language: state.language,
    retrievalQuestionNumber: segment?.kind === "retrieval" ? state.retrievalIndex + 1 : null,
    retrievalQuestionCount: segment?.kind === "retrieval" ? segment.skillIds.length : null,
  };
}
