// Tutor sessions inside chats (Phase 5, plan §5 and §6.4;
// docs/learning-protocol.md "Tutor sessions"). The engine (bridge/src/tutor)
// owns the lesson; this file runs it against the real learner model and
// keeps one session per chat:
//
//   start_tutor_session → plan (planTutorSession: the learner snapshot, due
//     reviews, last session's deferred and unfinished skills), a learner-store
//     session of kind "tutor", the step machine's state, saved as
//     tutor-session.json in the chat's folder (so it moves and is deleted
//     with the chat) and restored after a restart.
//   every turn of the chat → `beginTurn`: the student's action becomes an
//     engine event (an answer is graded first by code, gradeAnswer.ts, with a
//     chosen distractor's misconception passed on), the engine advances
//     (recording evidence through LearnerModel.recordAttempt), the state is
//     saved, and the turn gets its brief (turnBrief.ts) and the answer
//     guard's policy (answerGuard.ts). The app hears answer_graded,
//     tutor_state, learner_updated "tutor" and, at the end,
//     tutor_session_finished.
//   the reply's end → `finishTurn`: Claude's [[hint:n]] and the sentences the
//     guard held go back to the engine for the next brief.
//
// The explanation language (plan rule 22; tutorLanguage.ts): each brief's
// language section comes from the student's profile (learner_set_language)
// and the terms of the step, glossed once per session; the reply's glosses,
// the student's own use of the English terms and their right answers go in
// the per-student ledger. A word answer is guarded in every language the
// glossary gives it. When a session ends, the next English stage may be
// offered (tutor_session_finished.englishStageSuggestion), never applied.
//
// main.ts decides what a turn is (send_message, or a tutor command with the
// same turn fields) and runs the reply; nothing here talks to Claude.
//
// One student per Mac: a session belongs to the local student who started
// it. Every chat's operations run one at a time, in order.

import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "../chatStore.js";
import { forbiddenAnswerForms } from "../languages/glossaryTerms.js";
import { isExplanationLanguage, type EnglishStage, type GlossaryTerm } from "../languages/languageTypes.js";
import { creditStrongPrerequisites, rateReviewCard, reviewQueue } from "../reviews/reviewCards.js";
import { reviewRatingFor } from "../reviews/reviewRating.js";
import type { CompiledItem } from "../graph/compileGraph.js";
import type { RecordAttemptResult } from "../learner/learnerModel.js";
import type { AnswerGuardPolicy } from "../tutor/answerGuard.js";
import { planTutorSession, type TutorSessionPlan } from "../tutor/sessionPlanner.js";
import {
  advanceTutorSession,
  createTutorSession,
  currentTutorTurn,
  restoreTutorSession,
  summariseTutorSession,
  type LastExchange,
  type TutorEffect,
  type TutorEngineContext,
  type TutorEvent,
  type TutorSessionState,
  type TutorTurn,
} from "../tutor/stepMachine.js";
import { answerGuardPolicyForTurn, composeTurnBrief } from "../tutor/turnBrief.js";
import type { ExplanationLanguage, HintLevel, MisconceptionDescription, TutorPracticeItem } from "../tutor/tutorTypes.js";
import { answerFeedbackFrom, gradeAnswer, type GradedAnswer } from "./gradeAnswer.js";
import { presentItem } from "./itemPresentation.js";
import {
  LearningCommandError,
  type AnswerFeedback,
  type LearnerAnswer,
  type LearningBridgeEvent,
  type PresentedItem,
  type TutorHelpKind,
  type TutorPracticeCard,
  type TutorSessionSummaryView,
  type TutorStateView,
} from "./learningProtocol.js";
import { readLanguageProfile, readTermExposure } from "./languageProfileStore.js";
import { syncStudentReviewCards } from "./learnerViews.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";
import {
  englishStageSuggestionFor,
  planTurnLanguage,
  recordReplyGlosses,
  recordStudentTurn,
  sessionLanguageProfile,
  termsInPlayForTurn,
  termsOfProblem,
  type TutorGlossary,
} from "./tutorLanguage.js";
import { answerTextForBrief, tutorPracticeItemFor } from "./tutorPracticeItems.js";
import { practiceCardFor, tutorSessionSummaryViewOf, tutorStateViewOf, type TutorViewContext } from "./tutorStateView.js";

export const tutorSessionFileName = "tutor-session.json";
export const tutorSessionIndexFileName = "tutor-sessions.json";
export const defaultTutorSessionMinutes = 30;
/** What a session's first turn shows as the student's message (the app's tutor_continue opens every session). */
export const tutorFirstTurnDisplayText = "Let's start.";
/** How much of a prepared explanation the next brief quotes (what they just heard). */
const preparedTeachUnitQuoteCharacters = 600;

/** What the student did this turn. */
export type TutorTurnAction =
  | { kind: "answer"; itemId: string; answer: LearnerAnswer; timeTakenMs: number | null }
  | { kind: "dont-know"; itemId: string }
  | { kind: "help"; helpKind: TutorHelpKind }
  | { kind: "continue" }
  /** An ordinary message in the tutor chat (send_message, typed or spoken). */
  | { kind: "message"; text: string };

/** A prepared concept unit (a ready lesson of the subject) that teaches the skill: played instead of Claude's reply. */
export type PreparedTeachUnit = {
  lessonId: string;
  unitId: string;
  title: string;
  /** The unit's narration, markers included, played through the reply pipeline. */
  narration: string;
  skillId: string;
  skillName: string;
};

export type PreparedTeachUnitFinder = (request: {
  projectId: string | null;
  skillId: string;
  skillName: string;
  /** 0 for the first explanation; each re-teach is a new angle (the angle-th concept unit, if there is one). */
  angle: number;
}) => Promise<PreparedTeachUnit | null>;

/** What main.ts needs to run one turn of a tutor chat. */
export type TutorTurnPlan = {
  chatSessionId: string;
  /** The note added to the student's message (null: none this turn). */
  brief: string | null;
  /** What the answer guard protects in Claude's reply (null: nothing to protect). */
  guardPolicy: AnswerGuardPolicy | null;
  /** The card this turn should put up ([[practice:id]]), and the open item Claude may bring back. */
  expectedCard: { cardToShowItemId: string | null; openItemId: string | null };
  /** Played instead of Claude's reply (the step machine said teach, and the subject has a prepared unit). */
  preparedTeachUnit: PreparedTeachUnit | null;
  tutor: TutorStateView;
  /** submit_answer and tutor_dont_know: the grade. */
  feedback: AnswerFeedback | null;
  /** This turn started the session: its message is shown as `tutorFirstTurnDisplayText`. */
  isFirstTurn: boolean;
};

/** What Claude's reply said, for the engine (rule 7's [[hint:n]] check, rule 8's held sentences). */
export type TutorReplyReport = {
  turnId: string;
  reportedHintLevel: HintLevel | null;
  heldSentenceCount: number;
  /** Items whose card the reply put up with [[practice:id]]. */
  shownCardItemIds: readonly string[];
  /** What the reply showed and said (held sentences aren't in it): the glosses it gave count. */
  replyText?: string;
};

type PreparedTeachUnitHeard = { skillName: string; title: string; spokenText: string };

/** tutor-session.json, in the chat's folder. */
export type TutorSessionFile = {
  formatVersion: 1;
  chatSessionId: string;
  /** The subject the chat was started in (prepared teach units come from its lessons). */
  projectId: string | null;
  createdAt: string;
  /** When the student last picked this session's language on Learn: a choice in Settings wins only if it's newer. */
  languagePickedAt?: string;
  state: TutorSessionState;
  /** Each item as the student first saw it, so cards survive a changed graph. */
  presentedItemsById: Record<string, PresentedItem>;
  skillNamesById: Record<string, string>;
  /** A prepared explanation played instead of a reply; the next brief says so, once. */
  preparedTeachUnitHeard: PreparedTeachUnitHeard | null;
  /** Skills with a "language" diagnosis this session (rule 6): their briefs drop one English stage. */
  languageDiagnosedSkillIds: string[];
  /** Each graded answer's diagnosis, in order (null when it was right): the next-stage offer reads them. */
  itemDiagnoses: (string | null)[];
};

type TutorSessionIndexFile = {
  formatVersion: 1;
  sessions: Array<{ tutorSessionId: string; chatSessionId: string; studentId: string; startedAt: string }>;
};

/** A new session's plan, ready to be put in a chat (start_tutor_session creates the chat in between). */
export type PreparedTutorSession = {
  studentId: string;
  plan: TutorSessionPlan;
  language: ExplanationLanguage;
  /** The chat's name: "Maths session · Solve a quadratic by factorising". */
  chatTitle: string;
  skillNamesById: Record<string, string>;
  /** The skill the student asked for (focusSkillId) when the plan starts on it. */
  focusSkillId: string | null;
};

export type TutorSessionsOptions = {
  runtime: () => LearningRuntime;
  chatFolderPath: (chatSessionId: string) => Promise<string>;
  emitEvent: (event: LearningBridgeEvent) => void;
  /** tutor-sessions.json: which chat holds which session (for "pick up today's unfinished session"). */
  indexFilePath: string;
  findPreparedTeachUnit?: PreparedTeachUnitFinder;
  /** Defaults to the runtime's clock. */
  now?: () => Date;
  /** Tests and the offline audit only: the clock moves this much at each turn (scripted students answer in milliseconds). */
  simulatedMillisecondsPerTurn?: number;
  /** The maths glossary (languages/glossary.ts), loaded once; null or left out: no terms to gloss, word answers in English only. */
  glossary?: () => TutorGlossary | null;
  log?: (line: string) => void;
};

/** This turn's language, kept until its reply ends (the glosses the reply gave go in the ledger). */
type ReplyLanguage = { turnId: string; studentId: string; tutorSessionId: string; language: ExplanationLanguage; terms: GlossaryTerm[] };

export class TutorSessions {
  private readonly cachedFiles = new Map<string, TutorSessionFile>();
  private readonly chatQueues = new Map<string, Promise<unknown>>();
  private practiceItemsCache: { graph: LearningGraph; itemsBySkillId: Map<string, TutorPracticeItem[]> } | null = null;
  private simulatedClockOffsetMilliseconds = 0;
  private readonly replyLanguageByChat = new Map<string, ReplyLanguage>();

  constructor(private readonly options: TutorSessionsOptions) {}

  private now(): Date {
    const now = this.options.now ? this.options.now() : this.options.runtime().now();
    return this.simulatedClockOffsetMilliseconds === 0 ? now : new Date(now.getTime() + this.simulatedClockOffsetMilliseconds);
  }

  private log(line: string): void {
    (this.options.log ?? ((text) => console.error(text)))(line);
  }

  private glossary(): TutorGlossary | null {
    try {
      return this.options.glossary?.() ?? null;
    } catch (error) {
      this.log(`[tutor] the glossary isn't available: ${String(error)}`);
      return null;
    }
  }

  // MARK: Reading

  /**
   * Whether the chat holds a tutor session (running, waiting to start, or
   * finished). Never opens the learning data: a normal chat must work even
   * when learner.sqlite can't be opened.
   */
  async hasSession(chatSessionId: string): Promise<boolean> {
    return (await this.readFile(chatSessionId)) !== null;
  }

  /** The chat's session as the app sees it; null for a chat without one. */
  get(chatSessionId: string): Promise<TutorStateView | null> {
    return this.runInChat(chatSessionId, async () => {
      const file = await this.readFile(chatSessionId);
      return file ? tutorStateViewOf(file.state, viewContextOf(file)) : null;
    });
  }

  /** The open item's card, for a [[practice:id]] in the reply (from what's in memory; null when it isn't open). */
  cardFor(chatSessionId: string, itemId: string): TutorPracticeCard | null {
    const file = this.cachedFiles.get(chatSessionId);
    return file ? practiceCardFor(file.state, itemId, viewContextOf(file)) : null;
  }

  // MARK: Starting

  /**
   * Today's unfinished session of the local student, if there is one
   * (start_tutor_session picks it up). With `focusSkillId` (the Map's "Learn
   * this"), only a session that teaches that skill counts: asking for
   * another skill starts a new session.
   */
  async findResumableSession(options: { focusSkillId?: string | null } = {}): Promise<{ chatSessionId: string } | null> {
    const student = this.options.runtime().localStudent();
    if (!student) return null;
    const today = localDateString(this.now());
    const index = await this.readIndex();
    const candidates = index.sessions
      .filter((entry) => entry.studentId === student.studentId && localDateString(new Date(entry.startedAt)) === today)
      .sort((first, second) => second.startedAt.localeCompare(first.startedAt));
    for (const candidate of candidates) {
      const file = await this.readFile(candidate.chatSessionId).catch(() => null);
      if (!file || file.state.status === "finished" || file.state.sessionId !== candidate.tutorSessionId) continue;
      const focusSkillId = options.focusSkillId;
      if (focusSkillId && !file.state.plan.segments.some((segment) => segment.kind === "new-skill" && segment.skillId === focusSkillId)) continue;
      return { chatSessionId: candidate.chatSessionId };
    }
    return null;
  }

  /**
   * Plans a new session for the local student (it isn't saved anywhere
   * yet). `language` left out: the student's saved profile. `focusSkillId`:
   * the session starts on that skill (the Map's "Learn this"). Errors:
   * no-student, graph-missing, graph-not-ready, no-items, not-found (a focus
   * skill the map doesn't have).
   */
  prepareNewSession(input: { sessionMinutes?: number | null; language?: ExplanationLanguage | null; focusSkillId?: string | null }): PreparedTutorSession {
    const runtime = this.options.runtime();
    const student = runtime.requireStudent();
    const graph = runtime.requireGraph();
    const model = runtime.requireModel();
    const now = this.now();
    const sessionMinutes = clampSessionMinutes(input.sessionMinutes);
    const focusSkillId = input.focusSkillId?.trim() || null;
    if (focusSkillId) {
      if (!graph.skill(focusSkillId)) throw new LearningCommandError("not-found", "That skill isn't in the maths map any more.");
      if (this.practiceItemsFor(graph, focusSkillId).length === 0) {
        throw new LearningCommandError("no-items", "There's nothing to practise on that skill yet, so a session can't start on it.");
      }
    }
    // A skill mastered since the last look gets its review card first, so the plan sees the same queue Today shows.
    this.syncReviewCards(runtime, student.studentId);
    // The same inputs as Today's "Start today's session" preview (todayCommands.ts), so the session is the plan they saw.
    const previous = this.previousSessionMemory(runtime, student.studentId);
    const dueReviews = reviewQueue({ model, studentId: student.studentId, now, isReviewable: (skillId) => this.practiceItemsFor(graph, skillId).length > 0 }).due.map(
      (review) => ({ skillId: review.skillId, dueAt: review.dueAt }),
    );
    const plan = planTutorSession({
      graph: graph.learnerView,
      snapshot: model.snapshot(student.studentId, { at: now }),
      goalSkillIds: model.goalSkillIds(student.studentId),
      dueReviews,
      now,
      sessionMinutes,
      deferredSkillIds: previous.deferredSkillIds,
      hasPracticeItems: (skillId) => this.practiceItemsFor(graph, skillId).length > 0,
      ...(previous.resumeSkillId ? { resumeSkillId: previous.resumeSkillId } : {}),
      ...(focusSkillId ? { focusSkillId } : {}),
    });
    if (plan.segments.length === 0) {
      throw new LearningCommandError("no-items", "There's nothing ready to practise yet. Once the maths map has questions for your route, a session can start.");
    }
    const skillNamesById: Record<string, string> = {};
    for (const segment of plan.segments) {
      for (const skillId of segment.kind === "retrieval" ? segment.skillIds : [segment.skillId]) {
        skillNamesById[skillId] = graph.skill(skillId)?.name ?? skillId;
      }
    }
    const firstNewSkill = plan.segments.find((segment) => segment.kind === "new-skill");
    // A folder name too (chatStore.makeSafeFolderName turns ":" into a space), so a middle dot, not a colon.
    const chatTitle = firstNewSkill ? `Maths session · ${skillNamesById[firstNewSkill.skillId]}` : "Maths session";
    // Left out, the language the student chose in Settings (English until they choose).
    const language = input.language ?? readLanguageProfile(runtime, student.studentId).explanationLanguage;
    return {
      studentId: student.studentId,
      plan,
      language,
      chatTitle,
      skillNamesById,
      focusSkillId: focusSkillId && firstNewSkill?.skillId === focusSkillId ? focusSkillId : null,
    };
  }

  /** Puts a prepared session in its new chat: the learner-store session, the state file and the index. */
  createSession(chatSessionId: string, projectId: string | null, prepared: PreparedTutorSession): Promise<TutorStateView> {
    return this.runInChat(chatSessionId, async () => {
      const runtime = this.options.runtime();
      await this.stopUnfinishedSessions(prepared.studentId, chatSessionId);
      const now = this.now();
      const learnerSession = runtime.store.startSession({ studentId: prepared.studentId, kind: "tutor", startedAt: now });
      const state = createTutorSession({
        sessionId: learnerSession.sessionId,
        studentId: prepared.studentId,
        plan: prepared.plan,
        language: prepared.language,
        at: now.toISOString(),
      });
      const file: TutorSessionFile = {
        formatVersion: 1,
        chatSessionId,
        projectId,
        createdAt: now.toISOString(),
        state,
        presentedItemsById: {},
        skillNamesById: { ...prepared.skillNamesById },
        preparedTeachUnitHeard: null,
        languageDiagnosedSkillIds: [],
        itemDiagnoses: [],
      };
      await this.writeFile(file);
      await this.addToIndex({ tutorSessionId: learnerSession.sessionId, chatSessionId, studentId: prepared.studentId, startedAt: now.toISOString() });
      this.log(
        `[tutor] ${chatSessionId.slice(0, 8)}: planned ${prepared.plan.segments.map((segment) => segment.kind).join(", ")} (about ${prepared.plan.estimatedMinutes} min, ${prepared.language})${prepared.focusSkillId ? `, starting on ${prepared.focusSkillId} as asked` : ""}`,
      );
      const view = tutorStateViewOf(state, viewContextOf(file));
      this.options.emitEvent({ type: "event", event: "tutor_state", sessionId: chatSessionId, tutor: view });
      return view;
    });
  }

  // MARK: Turns

  /**
   * Applies the student's action before Claude replies and says how the
   * turn should go. Runs after the previous reply's `finishTurn` (main.ts
   * waits for the previous turn's bookkeeping first). Errors:
   * no-tutor-session, conflict (an answer to a problem that isn't open, or a
   * finished session), not-found (the problem left the maths map),
   * no-student, graph-missing.
   */
  beginTurn(chatSessionId: string, action: TutorTurnAction, turnId: string, turnContext: { inputMode?: "voice" | "typed" } = {}): Promise<TutorTurnPlan> {
    return this.runInChat(chatSessionId, async () => {
      if (this.options.simulatedMillisecondsPerTurn) this.simulatedClockOffsetMilliseconds += this.options.simulatedMillisecondsPerTurn;
      const file = await this.requireFile(chatSessionId);
      const wasFinished = file.state.status === "finished";
      if (wasFinished && action.kind !== "message") {
        throw new LearningCommandError("conflict", "This session has finished. Start a new one from Today.");
      }
      const runtime = this.options.runtime();
      if (!wasFinished) this.followLanguageChosenInSettings(runtime, file);
      const graph = runtime.requireGraph({ ready: false });
      const model = runtime.requireModel({ ready: false });
      const student = runtime.localStudent();
      if (!student || student.studentId !== file.state.studentId) {
        throw new LearningCommandError("no-student", "This session belongs to a student who isn't on this Mac any more.");
      }
      const at = this.now().toISOString();
      const recorded: RecordAttemptResult[] = [];
      const context = this.engineContext(runtime, graph, file.state.studentId, recorded);
      const misconception = misconceptionLookup(graph);
      const extraBriefLines: string[] = [];
      const events: TutorEvent[] = [];
      let graded: { item: CompiledItem; answer: LearnerAnswer; grade: GradedAnswer } | null = null;
      const turnBefore = currentTutorTurn(file.state);
      const segmentIndexBefore = file.state.segmentIndex;
      const isFirstTurn = file.state.status === "not-started";
      const glossary = this.glossary();
      // The terms the student was looking at when they acted (their message's English uses count for these).
      const termsBefore = this.safely(() => termsInPlayForTurn(turnBefore, graph, glossary), []);

      if (file.state.status === "not-started") {
        if (action.kind === "answer" || action.kind === "dont-know") throw new LearningCommandError("conflict", "The session hasn't started yet.");
        events.push({ type: "start", at });
      } else if (!wasFinished) {
        switch (action.kind) {
          case "continue":
            events.push({ type: "continue", at });
            break;
          case "help":
            events.push({ type: "help-request", at, kind: action.helpKind === "hint" || action.helpKind === "example" || action.helpKind === "answer" ? action.helpKind : "hint" });
            break;
          case "message": {
            const kind = classifyStudentMessage(action.text, turnBefore);
            events.push({ type: kind === "conversation" ? "conversation" : "continue", at });
            if (kind === "conversation" && isAnswerable(turnBefore)) {
              extraBriefLines.push("If their message answers the problem, don't say whether it's right: ask them to put it in the card, so it gets checked.");
            }
            if (kind === "answers-check-question") {
              extraBriefLines.push("Their message answers the question you asked to check they followed: say in a sentence whether it's on track (put it right gently if not), then carry on.");
            }
            break;
          }
          case "answer":
          case "dont-know": {
            const itemRun = turnBefore.item;
            if (!itemRun || itemRun.item.itemId !== action.itemId || !isAnswerable(turnBefore)) {
              throw new LearningCommandError("conflict", "That problem isn't open any more.");
            }
            const item = graph.item(action.itemId);
            if (!item) throw new LearningCommandError("not-found", "That problem isn't in the maths map any more.");
            const answer: LearnerAnswer = action.kind === "answer" ? action.answer : { kind: "dont-know" };
            const grade = gradeAnswer(item, answer, { misconception: (id) => graph.misconception(id) });
            graded = { item, answer, grade };
            if (grade.evidence === null) {
              // Unreadable or not checkable by code: nothing is recorded, nothing moves (decision 6).
              events.push({ type: "conversation", at });
              extraBriefLines.push(
                grade.verdict === "unreadable"
                  ? `Their answer ${answerTextForBrief(item, answer) ?? ""} couldn't be read as maths, so it wasn't checked or counted. Ask them to check how they typed it and send it again; don't say whether it's right.`
                  : "Their answer can't be checked by the app, so it wasn't counted. Say so in a few words and carry on with the problem.",
              );
              if (grade.checkMessage) this.log(`[tutor] ${chatSessionId.slice(0, 8)}: ${action.itemId} ${grade.verdict}: ${grade.checkMessage}`);
            } else {
              events.push({
                type: "answer",
                at,
                itemId: action.itemId,
                grade: {
                  outcome: grade.evidence.outcome,
                  gradedCorrectness: grade.evidence.gradedCorrectness,
                  gradedBy: grade.evidence.gradedBy,
                  misconceptionIds: grade.evidence.misconceptionIds,
                },
                answerText: answerTextForBrief(item, answer),
                timeTakenMs: action.kind === "answer" ? action.timeTakenMs : null,
              });
            }
            break;
          }
        }
      }

      let state = file.state;
      const effects: TutorEffect[] = [];
      for (const event of events) {
        const advanced = advanceTutorSession(state, event, context);
        state = advanced.state;
        effects.push(...advanced.effects);
      }
      // The session's time is up and a new part just began: go to the closing problem and recall instead (the engine's
      // end-session, as a time-up, which isn't an early end), so a 10-minute session ends near 10 minutes. Mid-problem
      // it waits for the next boundary. The answer that ended the part stays this turn's: its review rating, its
      // diagnosis, the brief's "Their answer" line and a walkthrough all still need it.
      if (sessionTimeIsUp(state, segmentIndexBefore, Date.parse(at))) {
        const exchangeOfThisTurn = state.lastExchange;
        const advanced = advanceTutorSession(state, { type: "end-session", at, reason: "time-up" }, context);
        state = advanced.state;
        state.lastExchange = withThisTurnKept(exchangeOfThisTurn, state.lastExchange);
        effects.push(...advanced.effects);
        extraBriefLines.push("Today's time is nearly up, so this is the last problem, then quick recall. Say so in a few words.");
        this.log(`[tutor] ${chatSessionId.slice(0, 8)}: the session's ${state.plan.sessionMinutes} minutes are up; on to the closing problem`);
      }
      file.state = state;
      this.rememberNames(file);
      // A review segment's first answer is a real review: its card is rated (the same rule as review_submit).
      const creditedSkillIds = graded ? this.rateReviewAnswer(runtime, file, recorded, graded.grade.verdict) : [];
      // A skill mastered by this answer gets its review card now; a failed review's card lapses.
      if (recorded.length > 0) this.syncReviewCards(runtime, file.state.studentId);
      if (graded?.grade.evidence) this.rememberDiagnosis(file, state, turnBefore);
      const correctItem = graded && graded.grade.verdict === "correct" ? turnBefore.item?.item : undefined;
      this.safely(
        () =>
          recordStudentTurn(runtime, file.state.studentId, {
            messageText: action.kind === "message" ? action.text : null,
            termsBefore,
            correctAnswerTerms: correctItem ? termsOfProblem(correctItem, graph, glossary) : [],
            at,
          }),
        undefined,
      );

      let preparedTeachUnit: PreparedTeachUnit | null = null;
      const movedOn = events.some((event) => event.type === "start" || event.type === "continue");
      for (const effect of effects) {
        switch (effect.kind) {
          case "show-item": {
            const item = graph.item(effect.itemId);
            if (item && !file.presentedItemsById[effect.itemId]) file.presentedItemsById[effect.itemId] = presentItem(item);
            break;
          }
          case "teach":
            // Only a plain "go on" plays a prepared unit: after a wrong answer Claude must answer what they did first.
            if (movedOn && this.options.findPreparedTeachUnit && !preparedTeachUnit) {
              preparedTeachUnit = await this.options
                .findPreparedTeachUnit({ projectId: file.projectId, skillId: effect.skillId, skillName: file.skillNamesById[effect.skillId] ?? effect.skillId, angle: effect.angle })
                .catch((error) => {
                  this.log(`[tutor] couldn't look for a prepared explanation of ${effect.skillId}: ${String(error)}`);
                  return null;
                });
            }
            break;
          case "log":
            this.log(`[tutor] ${chatSessionId.slice(0, 8)}: ${describeLogEntry(effect.entry)}`);
            break;
          case "session-finished":
            this.finishInLearnerStore(runtime, file, effect.summary);
            break;
        }
      }

      // The brief for this turn (null once a finished session has had its closing turn).
      const turn = currentTutorTurn(state);
      let brief: string | null = null;
      this.replyLanguageByChat.delete(chatSessionId);
      if (!wasFinished) {
        if (file.preparedTeachUnitHeard) {
          const heard = file.preparedTeachUnitHeard;
          extraBriefLines.push(`Last turn the app played a prepared explanation of ${heard.skillName} (“${heard.title}”). They heard: “${heard.spokenText}” Build on it; don't repeat it.`);
          file.preparedTeachUnitHeard = null;
        }
        const languageSection = this.languageSectionFor(runtime, graph, file, turn, turnId, glossary, turnContext.inputMode);
        brief = withExtraLines(composeTurnBrief(turn, { misconception, ...(languageSection ? { languageSection } : {}) }), extraBriefLines);
      }
      if (preparedTeachUnit) {
        file.preparedTeachUnitHeard = {
          skillName: preparedTeachUnit.skillName,
          title: preparedTeachUnit.title,
          spokenText: spokenTextPreview(preparedTeachUnit.narration),
        };
        this.log(`[tutor] ${chatSessionId.slice(0, 8)}: plays the prepared explanation "${preparedTeachUnit.title}" for ${preparedTeachUnit.skillId}`);
      }
      await this.writeFile(file);

      const viewContext = viewContextOf(file);
      const view = tutorStateViewOf(state, viewContext);
      let feedback: AnswerFeedback | null = null;
      if (graded) {
        const itemId = graded.item.id;
        const recordedThis = recorded.some((result) => result.evidence.itemId === itemId);
        const goneThrough = state.lastExchange?.walkthroughItem?.itemId === itemId;
        const stillOpenAndAllowed = turn.item?.item.itemId === itemId && turn.mayRevealAnswer;
        const includeSolution = graded.grade.verdict === "correct" || goneThrough || stillOpenAndAllowed;
        const grade =
          includeSolution && graded.grade.verdict !== "correct"
            ? gradeAnswer(graded.item, graded.answer, { revealAnswer: true, misconception: (id) => graph.misconception(id) })
            : graded.grade;
        feedback = answerFeedbackFrom(itemId, grade, { includeSolution, recorded: recordedThis });
        this.options.emitEvent({ type: "event", event: "answer_graded", sessionId: chatSessionId, turnId, feedback });
      }
      this.options.emitEvent({ type: "event", event: "tutor_state", sessionId: chatSessionId, tutor: view });
      if (recorded.length > 0) {
        const changedSkillIds = [...new Set([...recorded.flatMap((result) => [result.evidence.skillId, ...result.changedSkills.map((row) => row.skillId)]), ...creditedSkillIds])];
        this.options.emitEvent({ type: "event", event: "learner_updated", reason: "tutor", changedSkillIds });
      }
      if (state.status === "finished" && !wasFinished) this.emitSessionFinished(runtime, file);

      const openItem = turn.item;
      return {
        chatSessionId,
        brief,
        guardPolicy: preparedTeachUnit ? null : answerGuardPolicyForTurn(turn, glossary ? { answerForms: (words) => forbiddenAnswerForms(words, glossary) } : {}),
        expectedCard: { cardToShowItemId: state.cardToShowItemId, openItemId: openItem ? openItem.item.itemId : null },
        preparedTeachUnit,
        tutor: view,
        feedback,
        isFirstTurn,
      };
    });
  }

  /**
   * After Claude's reply (or a prepared unit) ends: its [[hint:n]] and the
   * sentences the guard held go to the engine, for the next brief. Returns
   * the card this turn should have put up when the reply never did, so the
   * bridge sends it anyway.
   */
  finishTurn(chatSessionId: string, report: TutorReplyReport): Promise<TutorPracticeCard | null> {
    return this.runInChat(chatSessionId, async () => {
      const file = await this.readFile(chatSessionId);
      if (!file) return null;
      this.recordGlossesOfReply(chatSessionId, report);
      const expectedItemId = file.state.cardToShowItemId;
      if (file.state.status === "running") {
        const at = this.now().toISOString();
        const events: TutorEvent[] = [];
        if (report.reportedHintLevel !== null) events.push({ type: "hint-reported", at, level: report.reportedHintLevel });
        if (report.heldSentenceCount > 0) events.push({ type: "reply-guarded", at, sentences: report.heldSentenceCount });
        if (events.length > 0) {
          try {
            const runtime = this.options.runtime();
            const graph = runtime.requireGraph({ ready: false });
            const context = this.engineContext(runtime, graph, file.state.studentId, []);
            for (const event of events) file.state = advanceTutorSession(file.state, event, context).state;
            await this.writeFile(file);
          } catch (error) {
            this.log(`[tutor] ${chatSessionId.slice(0, 8)}: couldn't record the reply's hint and held sentences: ${String(error)}`);
          }
        }
      }
      if (!expectedItemId || report.shownCardItemIds.includes(expectedItemId)) return null;
      return practiceCardFor(file.state, expectedItemId, viewContextOf(file));
    });
  }

  /** The End button (end_tutor_session): the session finishes now. A finished one is just read back. */
  end(chatSessionId: string): Promise<{ tutor: TutorStateView; summary: TutorSessionSummaryView }> {
    return this.runInChat(chatSessionId, async () => {
      const file = await this.requireFile(chatSessionId);
      if (file.state.status !== "finished") {
        const runtime = this.options.runtime();
        const graph = runtime.requireGraph({ ready: false });
        const advanced = advanceTutorSession(file.state, { type: "stop", at: this.now().toISOString() }, this.engineContext(runtime, graph, file.state.studentId, []));
        file.state = advanced.state;
        for (const effect of advanced.effects) {
          if (effect.kind === "session-finished") this.finishInLearnerStore(runtime, file, effect.summary);
        }
        await this.writeFile(file);
        const viewContext = viewContextOf(file);
        this.options.emitEvent({ type: "event", event: "tutor_state", sessionId: chatSessionId, tutor: tutorStateViewOf(file.state, viewContext) });
        this.emitSessionFinished(runtime, file);
        this.options.emitEvent({ type: "event", event: "learner_updated", reason: "tutor", changedSkillIds: [] });
      }
      const viewContext = viewContextOf(file);
      return { tutor: tutorStateViewOf(file.state, viewContext), summary: tutorSessionSummaryViewOf(file.state, viewContext) };
    });
  }

  /**
   * start_tutor_session picked up today's session: it explains in the
   * language the student starts it in now (`language`, the one on Learn),
   * or else the one chosen in Settings since it began. Returns the view.
   */
  resumeInLanguage(chatSessionId: string, language: ExplanationLanguage | null): Promise<TutorStateView | null> {
    return this.runInChat(chatSessionId, async () => {
      const file = await this.readFile(chatSessionId);
      if (!file) return null;
      if (file.state.status !== "finished") {
        const before = file.state.language;
        if (language && isExplanationLanguage(language) && language !== before) {
          file.state = { ...file.state, language };
          file.languagePickedAt = this.now().toISOString();
          this.log(`[tutor] ${chatSessionId.slice(0, 8)}: picked up in ${language} (it was in ${before})`);
        } else {
          this.followLanguageChosenInSettings(this.options.runtime(), file);
        }
        if (file.state.language !== before) {
          await this.writeFile(file);
          this.options.emitEvent({ type: "event", event: "tutor_state", sessionId: chatSessionId, tutor: tutorStateViewOf(file.state, viewContextOf(file)) });
        }
      }
      return tutorStateViewOf(file.state, viewContextOf(file));
    });
  }

  // MARK: Language, reviews and the finished event

  /**
   * A language chosen in Settings (or on Learn) after the session began wins
   * over the one it began in, from this turn on: the brief, the glosses and
   * the app's voice (which follows the saved profile) then agree. A language
   * given to start_tutor_session that differs from Settings holds until the
   * student chooses again. Never fails a turn.
   */
  private followLanguageChosenInSettings(runtime: LearningRuntime, file: TutorSessionFile): void {
    this.safely(() => {
      const saved = readLanguageProfile(runtime, file.state.studentId);
      if (!saved.changedAt || saved.explanationLanguage === file.state.language) return;
      if (!(Date.parse(saved.changedAt) > Date.parse(file.languagePickedAt ?? file.createdAt))) return;
      this.log(`[tutor] ${file.chatSessionId.slice(0, 8)}: the student chose ${saved.explanationLanguage} since the session began (it was in ${file.state.language}); explaining in ${saved.explanationLanguage} from now`);
      file.state = { ...file.state, language: saved.explanationLanguage };
    }, undefined);
  }

  /**
   * This turn's language section (tutorLanguage.ts): the profile the session
   * explains in, the step's terms and what the student has seen of them. It
   * remembers the terms until the reply ends, for the glosses it gives. Null
   * (the engine's one-line description) if the language data can't be read.
   */
  private languageSectionFor(
    runtime: LearningRuntime,
    graph: LearningGraph,
    file: TutorSessionFile,
    turn: TutorTurn,
    turnId: string,
    glossary: TutorGlossary | null,
    inputMode: "voice" | "typed" | undefined,
  ): string | null {
    return this.safely<string | null>(() => {
      const studentId = file.state.studentId;
      const terms = termsInPlayForTurn(turn, graph, glossary);
      const skillId = turn.frame?.skillId;
      const plan = planTurnLanguage({
        profile: sessionLanguageProfile(runtime, studentId, file.state.language),
        terms,
        ledger: readTermExposure(runtime, studentId),
        sessionId: file.state.sessionId,
        ...(inputMode ? { inputMode } : {}),
        turn,
        languageDiagnosisThisTopic: skillId !== undefined && file.languageDiagnosedSkillIds.includes(skillId),
      });
      if (terms.length > 0) this.replyLanguageByChat.set(file.chatSessionId, { turnId, studentId, tutorSessionId: file.state.sessionId, language: file.state.language, terms });
      return plan.text;
    }, null);
  }

  /** The glosses Claude's reply gave (the English and its Kannada or Hindi side by side) count for this session. */
  private recordGlossesOfReply(chatSessionId: string, report: TutorReplyReport): void {
    const pending = this.replyLanguageByChat.get(chatSessionId);
    if (!pending || pending.turnId !== report.turnId) return;
    this.replyLanguageByChat.delete(chatSessionId);
    const replyText = report.replyText ?? "";
    if (replyText.trim().length === 0) return;
    const glossed = this.safely(
      () =>
        recordReplyGlosses(this.options.runtime(), pending.studentId, {
          replyText,
          terms: pending.terms,
          language: pending.language,
          sessionId: pending.tutorSessionId,
          at: this.now().toISOString(),
        }),
      [],
    );
    if (glossed.length > 0) this.log(`[tutor] ${chatSessionId.slice(0, 8)}: the reply glossed ${glossed.join(", ")}`);
  }

  /** A graded answer's diagnosis (null when right); a "language" one marks its skill for the rest of the session. */
  private rememberDiagnosis(file: TutorSessionFile, state: TutorSessionState, turnBefore: TutorTurn): void {
    const answer = state.lastExchange?.answer;
    if (!answer) return;
    const diagnosis = state.lastExchange?.diagnosis;
    file.itemDiagnoses.push(answer.outcome === "correct" ? null : (diagnosis?.errorClass ?? "undiagnosed"));
    const skillId = turnBefore.frame?.skillId ?? turnBefore.item?.item.skillId;
    if (diagnosis?.errorClass === "language" && skillId && !file.languageDiagnosedSkillIds.includes(skillId)) file.languageDiagnosedSkillIds.push(skillId);
  }

  /** New review cards for skills mastered since the last look (learnerViews.ts); never fails a turn. */
  private syncReviewCards(runtime: LearningRuntime, studentId: string): void {
    try {
      syncStudentReviewCards(runtime, studentId);
    } catch (error) {
      this.log(`[tutor] couldn't bring the review cards up to date: ${String(error)}`);
    }
  }

  /** tutor_session_finished, with the next English stage to offer when it's time (never applied here). */
  private emitSessionFinished(runtime: LearningRuntime, file: TutorSessionFile): void {
    const englishStageSuggestion = this.safely<EnglishStage | null>(() => englishStageSuggestionFor(runtime, file.state.studentId), null);
    this.options.emitEvent({
      type: "event",
      event: "tutor_session_finished",
      sessionId: file.chatSessionId,
      summary: tutorSessionSummaryViewOf(file.state, viewContextOf(file)),
      englishStageSuggestion,
    });
  }

  /** Language and review bookkeeping must never take a turn down: logged, with a fallback. */
  private safely<Value>(operation: () => Value, fallback: Value): Value {
    try {
      return operation();
    } catch (error) {
      this.log(`[tutor] ${String(error)}`);
      return fallback;
    }
  }

  // MARK: The engine's context

  private engineContext(runtime: LearningRuntime, graph: LearningGraph, studentId: string, recorded: RecordAttemptResult[]): TutorEngineContext {
    const model = runtime.requireModel({ ready: false });
    let evidenceCache: { seen: Set<string>; correct: Set<string> } | null = null;
    const evidence = () => {
      if (!evidenceCache) {
        const rows = runtime.store.listEvidence(studentId);
        evidenceCache = {
          seen: new Set(rows.map((row) => row.itemId)),
          correct: new Set(rows.filter((row) => row.outcome === "correct").map((row) => row.itemId)),
        };
      }
      return evidenceCache;
    };
    const misconception = misconceptionLookup(graph);
    return {
      graph: graph.learnerView,
      itemsForSkill: (skillId) => this.practiceItemsFor(graph, skillId),
      skillProbability: (skillId) => model.skill(studentId, skillId)?.probability ?? 0.5,
      knownThreshold: runtime.parameters.knowledge.knownAtOrAbove,
      choosePrerequisiteProbe: (failingSkillId, levelsDownSoFar) => {
        const target = model.choosePrerequisiteProbe(studentId, failingSkillId, levelsDownSoFar);
        return target ? { skillId: target.skillId, levelsDown: target.levelsDown } : undefined;
      },
      recordAttempt: (input) => {
        recorded.push(model.recordAttempt(input));
        evidenceCache = null;
      },
      masteryRuleMet: (skillId) => model.masteryCheck(studentId, skillId).met,
      get itemsSeenBefore() {
        return evidence().seen;
      },
      misconception,
      answeredCorrectlyBefore: (itemId) => evidence().correct.has(itemId),
    };
  }

  /** A skill's items as the engine sees them: code-graded, reviewed ones only (built once per loaded graph). */
  private practiceItemsFor(graph: LearningGraph, skillId: string): TutorPracticeItem[] {
    if (this.practiceItemsCache?.graph !== graph) this.practiceItemsCache = { graph, itemsBySkillId: new Map() };
    const cache = this.practiceItemsCache.itemsBySkillId;
    let items = cache.get(skillId);
    if (!items) {
      items = graph
        .gradableItemsForSkill(skillId)
        .map(tutorPracticeItemFor)
        // An item without a verified answer can't be tutored (the guard and the brief need it).
        .filter((item) => item.answerLatex.length > 0);
      cache.set(skillId, items);
    }
    return items;
  }

  /**
   * Rates the skill's review card after the first answer on a review item
   * (reviews/reviewCards.ts, as review_submit does): wrong Again, helped
   * Hard, right Good, right and fast Easy; Good and Easy also credit strong
   * prerequisites. Returns the credited skills.
   */
  private rateReviewAnswer(runtime: LearningRuntime, file: TutorSessionFile, recorded: readonly RecordAttemptResult[], verdict: GradedAnswer["verdict"]): string[] {
    const review = recorded.find((result) => result.evidence.phase === "review");
    if (!review || file.state.lastExchange?.answer?.attemptNumber !== 1) return [];
    const { evidence } = review;
    try {
      const at = new Date(evidence.recordedAt);
      const rating = reviewRatingFor({ verdict, hintsUsed: evidence.hintsUsed, timeTakenMs: evidence.timeTakenMs, itemKind: evidence.itemKind });
      const card = rateReviewCard({ store: runtime.store, studentId: evidence.studentId, skillId: evidence.skillId, rating, at, evidenceId: evidence.evidenceId });
      if (!card) return [];
      this.log(`[tutor] ${file.chatSessionId.slice(0, 8)}: review of ${evidence.skillId} rated ${rating}`);
      return rating === "good" || rating === "easy" ? creditStrongPrerequisites({ model: runtime.requireModel({ ready: false }), studentId: evidence.studentId, skillId: evidence.skillId, at }) : [];
    } catch (error) {
      this.log(`[tutor] couldn't rate the review of ${evidence.skillId}: ${String(error)}`);
      return [];
    }
  }

  // MARK: Ending, and what the next plan remembers

  private finishInLearnerStore(runtime: LearningRuntime, file: TutorSessionFile, engineSummary: ReturnType<typeof summariseTutorSession>): void {
    try {
      runtime.store.endSession(file.state.sessionId, {
        endedAt: new Date(file.state.updatedAt),
        // The engine's summary at the top (Today's plan reads deferredSkillIds and resumeSkillId there), the graded
        // answers' diagnoses (the next-stage offer reads them), and the app's view.
        summary: { ...engineSummary, itemDiagnoses: [...file.itemDiagnoses], view: tutorSessionSummaryViewOf(file.state, viewContextOf(file)) },
      });
    } catch (error) {
      this.log(`[tutor] couldn't close learner session ${file.state.sessionId}: ${String(error)}`);
    }
  }

  /**
   * What the last tutor session asked the next plan to skip (rule 15's
   * deferred skills) or carry on with (the skill it stopped part-way
   * through): the same rule as Today's preview.
   */
  private previousSessionMemory(runtime: LearningRuntime, studentId: string): { deferredSkillIds: Set<string>; resumeSkillId: string | null } {
    const last = runtime.store
      .listSessions(studentId)
      .filter((session) => session.kind === "tutor" && session.summary)
      .at(-1);
    const summary = engineSummaryOf(last?.summary);
    return { deferredSkillIds: new Set(summary?.deferredSkillIds ?? []), resumeSkillId: summary?.resumeSkillId ?? null };
  }

  /** Older unfinished sessions of the student are stopped when a new one starts, so their learner sessions close. */
  private async stopUnfinishedSessions(studentId: string, exceptChatSessionId: string): Promise<void> {
    const index = await this.readIndex();
    for (const entry of index.sessions) {
      if (entry.studentId !== studentId || entry.chatSessionId === exceptChatSessionId) continue;
      const file = await this.readFile(entry.chatSessionId).catch(() => null);
      if (!file || file.state.status === "finished" || file.state.sessionId !== entry.tutorSessionId) continue;
      try {
        const runtime = this.options.runtime();
        const graph = runtime.requireGraph({ ready: false });
        const advanced = advanceTutorSession(file.state, { type: "stop", at: this.now().toISOString() }, this.engineContext(runtime, graph, studentId, []));
        file.state = advanced.state;
        for (const effect of advanced.effects) if (effect.kind === "session-finished") this.finishInLearnerStore(runtime, file, effect.summary);
        await this.writeFile(file);
        this.log(`[tutor] stopped the unfinished session in ${entry.chatSessionId.slice(0, 8)}: a new one started`);
      } catch (error) {
        this.log(`[tutor] couldn't stop the unfinished session in ${entry.chatSessionId.slice(0, 8)}: ${String(error)}`);
      }
    }
  }

  private rememberNames(file: TutorSessionFile): void {
    for (const frame of file.state.stack) file.skillNamesById[frame.skillId] ??= frame.skillName;
  }

  // MARK: Files

  private async filePath(chatSessionId: string): Promise<string> {
    return path.join(await this.options.chatFolderPath(chatSessionId), tutorSessionFileName);
  }

  /** The chat's session file (cached), or null when the chat has none (or is gone). */
  private async readFile(chatSessionId: string): Promise<TutorSessionFile | null> {
    const cached = this.cachedFiles.get(chatSessionId);
    if (cached) return cached;
    let filePath: string;
    try {
      filePath = await this.filePath(chatSessionId);
    } catch {
      return null;
    }
    let text: string;
    try {
      text = await fs.readFile(filePath, "utf8");
    } catch (error) {
      if (isFileNotFoundError(error)) return null;
      throw error;
    }
    try {
      const parsed = JSON.parse(text) as TutorSessionFile;
      const file: TutorSessionFile = {
        formatVersion: 1,
        chatSessionId,
        projectId: parsed.projectId ?? null,
        createdAt: parsed.createdAt,
        state: restoreTutorSession(JSON.stringify(parsed.state)),
        presentedItemsById: parsed.presentedItemsById ?? {},
        skillNamesById: parsed.skillNamesById ?? {},
        preparedTeachUnitHeard: parsed.preparedTeachUnitHeard ?? null,
        languageDiagnosedSkillIds: Array.isArray(parsed.languageDiagnosedSkillIds) ? parsed.languageDiagnosedSkillIds : [],
        itemDiagnoses: Array.isArray(parsed.itemDiagnoses) ? parsed.itemDiagnoses : [],
      };
      this.cachedFiles.set(chatSessionId, file);
      return file;
    } catch (error) {
      // A file from another schema, or broken: the chat behaves as an ordinary chat, and says why in the log.
      this.log(`[tutor] couldn't read ${filePath}: ${String(error)}`);
      return null;
    }
  }

  private async requireFile(chatSessionId: string): Promise<TutorSessionFile> {
    const file = await this.readFile(chatSessionId);
    if (!file) throw new LearningCommandError("no-tutor-session", "This chat has no tutor session.");
    return file;
  }

  private async writeFile(file: TutorSessionFile): Promise<void> {
    this.cachedFiles.set(file.chatSessionId, file);
    await writeJsonFileAtomically(await this.filePath(file.chatSessionId), file);
  }

  private async readIndex(): Promise<TutorSessionIndexFile> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.options.indexFilePath, "utf8")) as Partial<TutorSessionIndexFile>;
      return { formatVersion: 1, sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [] };
    } catch {
      return { formatVersion: 1, sessions: [] };
    }
  }

  private async addToIndex(entry: TutorSessionIndexFile["sessions"][number]): Promise<void> {
    const index = await this.readIndex();
    // The newest 200 are plenty to find today's.
    index.sessions = [...index.sessions.filter((existing) => existing.chatSessionId !== entry.chatSessionId), entry].slice(-200);
    await fs.mkdir(path.dirname(this.options.indexFilePath), { recursive: true });
    await writeJsonFileAtomically(this.options.indexFilePath, index);
  }

  private runInChat<Result>(chatSessionId: string, operation: () => Promise<Result>): Promise<Result> {
    const previous = this.chatQueues.get(chatSessionId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.chatQueues.set(chatSessionId, next);
    void next.finally(() => {
      if (this.chatQueues.get(chatSessionId) === next) this.chatQueues.delete(chatSessionId);
    }).catch(() => {});
    return next;
  }
}

// MARK: Helpers

function viewContextOf(file: TutorSessionFile): TutorViewContext {
  return { chatSessionId: file.chatSessionId, presentedItemsById: file.presentedItemsById, skillNamesById: file.skillNamesById, createdAt: file.createdAt };
}

function misconceptionLookup(graph: LearningGraph): (misconceptionId: string) => MisconceptionDescription | undefined {
  return (misconceptionId) => {
    const found = graph.misconception(misconceptionId);
    return found ? { misconceptionId: found.misconceptionId, text: found.text, remediation: found.remediation } : undefined;
  };
}

/** An item on screen that's waiting for an answer (not a worked example, not closed). */
function isAnswerable(turn: TutorTurn): boolean {
  const itemRun = turn.item;
  return itemRun !== null && itemRun.purpose !== "worked-example" && !itemRun.ladder.closed;
}

/** "okay", "yes please", "understood", "got it" and friends, in English and the Kannada and Hindi (and their Latin spellings) a student would say. */
const goAheadPhrases = [
  // English
  "ok", "okay", "okey", "k", "kk", "yes", "yeah", "yep", "yup", "ya", "yah", "sure", "sure thing", "alright", "all right", "right", "ready", "i'm ready", "im ready", "i am ready",
  "go on", "go ahead", "carry on", "continue", "next", "next one", "got it", "i got it", "gotcha", "makes sense", "that makes sense", "it makes sense", "understood", "i understand",
  "i understood", "understand", "i get it", "get it", "i see", "ah", "oh", "ohh", "aha", "cool", "fine", "nice", "great", "good", "perfect", "sounds good", "let's go", "lets go",
  "let's do it", "lets do it", "let's start", "lets start", "let's try", "lets try", "let's see", "start", "please", "yes please", "ok please", "okay please", "done", "proceed",
  "move on", "show me", "go", "i think so", "think so", "clear", "it's clear", "that's clear", "thanks", "thank you", "ty", "of course", "definitely", "absolutely",
  // Hindi, Hinglish
  "haan", "haan ji", "han", "ha", "haa", "ji", "ji haan", "theek hai", "thik hai", "theek", "thik", "chalo", "chalo theek hai", "samajh gaya", "samajh gayi", "samajh gaya hoon",
  "samjha", "samjhi", "samajh aa gaya", "samajh aaya", "aage", "aage chalo", "aage badho", "badhiya", "accha", "acha", "achha", "bilkul",
  "हाँ", "हां", "हाँ जी", "जी", "जी हाँ", "ठीक है", "ठीक", "चलो", "समझ गया", "समझ गई", "समझ गयी", "समझ आ गया", "समझ आया", "आगे", "आगे बढ़ो", "आगे चलो", "बढ़िया", "अच्छा", "बिल्कुल", "धन्यवाद",
  // Kannada, Kanglish
  "sari", "houdu", "hoon", "hu", "artha aaytu", "artha aitu", "artha aayitu", "gottaytu", "gottayitu", "aaytu", "aitu", "mundhe", "munde", "chennagide",
  "ಸರಿ", "ಹೌದು", "ಆಯ್ತು", "ಆಯಿತು", "ಅರ್ಥ ಆಯ್ತು", "ಅರ್ಥ ಆಯಿತು", "ಅರ್ಥವಾಯಿತು", "ಅರ್ಥವಾಯ್ತು", "ಗೊತ್ತಾಯ್ತು", "ಗೊತ್ತಾಯಿತು", "ಓಕೆ", "ಮುಂದೆ", "ಮುಂದುವರಿಸಿ", "ಹಾಂ", "ಹೂಂ", "ಚೆನ್ನಾಗಿದೆ", "ಧನ್ಯವಾದ",
].map((phrase) => phrase.normalize("NFC"));
const goAheadPattern = new RegExp(
  `^(?:(?:${[...goAheadPhrases].sort((first, second) => second.length - first.length).map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]?").replace(/ /g, "\\s+")).join("|")})[\\s,.!।…\\p{Extended_Pictographic}]*)+$`,
  "iu",
);

/**
 * Doubt, a "no", or a request to hear it again: never a go-ahead, however
 * short. Negations and "again" anywhere; a question word only at the start
 * ("how does that work", but not "it tells you how many parts").
 */
const doubtPattern = new RegExp(
  [
    String.raw`\b(?:not|don'?t|dont|didn'?t|didnt|doesn'?t|isn'?t|can'?t|cannot|no|nope|nah|wait|confus\w*|lost|again|repeat|slower|stuck|unclear|unsure|nahi|nahin|nai|dobara|kyun|kaise|illa|gottilla|aagilla|matte|yaake)\b`,
    String.raw`^\s*(?:why|how|what|which|who|when|where|can|could|would|should|is|are|do|does|did|will|explain|tell me|huh|hmm+|umm+|sorry|kya|enu|hege)\b`,
    "नहीं|नही|मत|फिर से|दोबारा|क्यों|कैसे|मुश्किल|^\\s*क्या|ಇಲ್ಲ|ಗೊತ್ತಿಲ್ಲ|ಆಗಿಲ್ಲ|ಆಗಲಿಲ್ಲ|ಮತ್ತೆ|ಯಾಕೆ|ಹೇಗೆ|ಕಷ್ಟ|^\\s*ಏನು",
  ].join("|").normalize("NFC"),
  "iu",
);

/** How an ordinary message moves the lesson: on, not at all, or on after Claude answers it (it answered the teach step's check question). */
export type StudentMessageKind = "continue" | "conversation" | "answers-check-question";

/**
 * Sorting an ordinary message (plan §3 gives this to the on-device model
 * later), while the step waits for a go-ahead (a brief, a teach unit, a
 * worked example):
 * - a question, a doubt or a "no" is conversation: the step stays, and the
 *   brief has Claude answer it first;
 * - a go-ahead ("okay", "yes please", "understood", "समझ गया", "ಅರ್ಥ ಆಯ್ತು")
 *   moves the lesson on;
 * - at a teach step, anything else answers the question Claude asked to
 *   check they followed (the persona forbids "got it?", so it's about the
 *   idea): the lesson moves on, and the brief has Claude say whether it's on
 *   track first. Before this, answering that question kept the step at
 *   teach, and Claude explained again every turn;
 * - at a brief or a worked example, a second remark in a row moves on too,
 *   rather than going round again.
 * With no step waiting (a problem open), everything is conversation.
 */
export function classifyStudentMessage(text: string, turn: TutorTurn): StudentMessageKind {
  const step = turn.frame?.step;
  const waitsForGoAhead = step === "brief" || step === "teach" || (step === "worked-example" && !isAnswerable(turn));
  if (!waitsForGoAhead) return "conversation";
  const trimmed = text.normalize("NFC").trim();
  if (trimmed.length === 0 || /[?？]/.test(trimmed) || doubtPattern.test(trimmed)) return "conversation";
  if (trimmed.split(/\s+/).length <= 8 && goAheadPattern.test(trimmed)) return "continue";
  if (step === "teach") return "answers-check-question";
  return turn.lastExchange?.event === "conversation" ? "continue" : "conversation";
}

/**
 * The exchange after a time-up jump, with this turn's answer kept: the
 * answer, its diagnosis and feedback, an example or walkthrough the answer
 * brought, and the reports carried from the last reply. The jump's own
 * transition stands, unless the answer finished the skill (mastered or
 * checked), which the brief should still say.
 */
function withThisTurnKept(answered: LastExchange | null, afterJump: LastExchange | null): LastExchange | null {
  if (!answered || !afterJump) return afterJump;
  const kept: LastExchange = { ...afterJump };
  if (answered.answer) kept.answer = answered.answer;
  if (answered.diagnosis) kept.diagnosis = answered.diagnosis;
  if (answered.feedbackLevel !== undefined) kept.feedbackLevel = answered.feedbackLevel;
  if (answered.walkthroughItem) kept.walkthroughItem = answered.walkthroughItem;
  if (answered.exampleItem) kept.exampleItem = answered.exampleItem;
  if (answered.exampleSeenEarlier) kept.exampleSeenEarlier = answered.exampleSeenEarlier;
  if (answered.hintOverAllowed) kept.hintOverAllowed = answered.hintOverAllowed;
  if (answered.sentencesHeldLastReply) kept.sentencesHeldLastReply = answered.sentencesHeldLastReply;
  if (answered.transition === "skill-mastered" || answered.transition === "skill-checked") kept.transition = answered.transition;
  return kept;
}

/**
 * The planned minutes have passed since the session started, and this turn
 * just moved it into a new part that isn't the closing problem or recall
 * (`segmentIndexBefore` is where it was before the turn). The plan is sized
 * to fit; this catches a session that ran long.
 */
function sessionTimeIsUp(state: TutorSessionState, segmentIndexBefore: number, nowMilliseconds: number): boolean {
  if (state.status !== "running" || state.segmentIndex <= segmentIndexBefore || !state.startedAt) return false;
  const kind = state.plan.segments[state.segmentIndex]?.kind;
  if (kind === undefined || kind === "no-help-check" || kind === "retrieval") return false;
  if (!state.plan.segments.some((segment, index) => index > state.segmentIndex && (segment.kind === "no-help-check" || segment.kind === "retrieval"))) return false;
  return nowMilliseconds - Date.parse(state.startedAt) >= state.plan.sessionMinutes * 60_000;
}

function withExtraLines(brief: string | null, extraLines: readonly string[]): string | null {
  if (!brief || extraLines.length === 0) return brief;
  const lines = brief.split("\n");
  const nowIndex = lines.findIndex((line) => line.startsWith("Now: "));
  if (nowIndex === -1) return [...lines, ...extraLines].join("\n");
  return [...lines.slice(0, nowIndex), ...extraLines, ...lines.slice(nowIndex)].join("\n");
}

/** What a prepared narration says, markers removed, cut for the next brief. */
function spokenTextPreview(narration: string): string {
  const spoken = narration.replace(/\[\[[^\]\n]*\]\]+/g, "").replace(/\s+/g, " ").trim();
  return spoken.length > preparedTeachUnitQuoteCharacters ? `${spoken.slice(0, preparedTeachUnitQuoteCharacters).trimEnd()}…` : spoken;
}

/** A stored session summary's deferred and resume skills (only well-formed values). */
function engineSummaryOf(summary: unknown): { deferredSkillIds: string[]; resumeSkillId: string | null } | null {
  if (!summary || typeof summary !== "object") return null;
  const { deferredSkillIds, resumeSkillId } = summary as { deferredSkillIds?: unknown; resumeSkillId?: unknown };
  return {
    deferredSkillIds: Array.isArray(deferredSkillIds) ? deferredSkillIds.filter((skillId): skillId is string => typeof skillId === "string") : [],
    resumeSkillId: typeof resumeSkillId === "string" ? resumeSkillId : null,
  };
}

function clampSessionMinutes(minutes: number | null | undefined): number {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) return defaultTutorSessionMinutes;
  return Math.min(120, Math.max(5, Math.round(minutes)));
}

/** YYYY-MM-DD in the Mac's own calendar. */
function localDateString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function describeLogEntry(entry: Extract<TutorEffect, { kind: "log" }>["entry"]): string {
  switch (entry.kind) {
    case "gaming":
      return `gaming signal ${entry.signal} on ${entry.itemId}`;
    case "hint-over-allowed":
      return `Claude reported hint level ${entry.reported} on ${entry.itemId}; ${entry.allowed === null ? "help was off" : `level ${entry.allowed} was allowed`} (counted at the allowed level)`;
    case "answer-held":
      return `the answer guard held ${entry.sentences} sentence(s)${entry.itemId ? ` on ${entry.itemId}` : ""}`;
    case "diagnosis":
      return `${entry.itemId}: ${entry.errorClass} (${entry.reason})`;
    case "remediation-cap":
      return `remediation cap on ${entry.skillId} after ${Math.round(entry.elapsedMs / 60_000)} min`;
    case "segment-skipped":
      return `segment ${entry.segmentIndex + 1} skipped: ${entry.reason}`;
    case "no-item":
      return `no ${entry.purpose} item left for ${entry.skillId}`;
    case "ignored-event":
      return `ignored ${entry.event}: ${entry.reason}`;
  }
}
