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
// main.ts decides what a turn is (send_message, or a tutor command with the
// same turn fields) and runs the reply; nothing here talks to Claude.
//
// One student per Mac: a session belongs to the local student who started
// it. Every chat's operations run one at a time, in order.

import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "../chatStore.js";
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
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";
import { answerTextForBrief, tutorPracticeItemFor } from "./tutorPracticeItems.js";
import { practiceCardFor, tutorSessionSummaryViewOf, tutorStateViewOf, type TutorViewContext } from "./tutorStateView.js";

export const tutorSessionFileName = "tutor-session.json";
export const tutorSessionIndexFileName = "tutor-sessions.json";
export const defaultTutorSessionMinutes = 30;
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
};

/** What Claude's reply said, for the engine (rule 7's [[hint:n]] check, rule 8's held sentences). */
export type TutorReplyReport = {
  turnId: string;
  reportedHintLevel: HintLevel | null;
  heldSentenceCount: number;
  /** Items whose card the reply put up with [[practice:id]]. */
  shownCardItemIds: readonly string[];
};

type PreparedTeachUnitHeard = { skillName: string; title: string; spokenText: string };

/** tutor-session.json, in the chat's folder. */
export type TutorSessionFile = {
  formatVersion: 1;
  chatSessionId: string;
  /** The subject the chat was started in (prepared teach units come from its lessons). */
  projectId: string | null;
  createdAt: string;
  state: TutorSessionState;
  /** Each item as the student first saw it, so cards survive a changed graph. */
  presentedItemsById: Record<string, PresentedItem>;
  skillNamesById: Record<string, string>;
  /** A prepared explanation played instead of a reply; the next brief says so, once. */
  preparedTeachUnitHeard: PreparedTeachUnitHeard | null;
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
  log?: (line: string) => void;
};

export class TutorSessions {
  private readonly cachedFiles = new Map<string, TutorSessionFile>();
  private readonly chatQueues = new Map<string, Promise<unknown>>();
  private practiceItemsCache: { graph: LearningGraph; itemsBySkillId: Map<string, TutorPracticeItem[]> } | null = null;
  private simulatedClockOffsetMilliseconds = 0;

  constructor(private readonly options: TutorSessionsOptions) {}

  private now(): Date {
    const now = this.options.now ? this.options.now() : this.options.runtime().now();
    return this.simulatedClockOffsetMilliseconds === 0 ? now : new Date(now.getTime() + this.simulatedClockOffsetMilliseconds);
  }

  private log(line: string): void {
    (this.options.log ?? ((text) => console.error(text)))(line);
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

  /** Today's unfinished session of the local student, if there is one (start_tutor_session picks it up). */
  async findResumableSession(): Promise<{ chatSessionId: string } | null> {
    const student = this.options.runtime().localStudent();
    if (!student) return null;
    const today = localDateString(this.now());
    const index = await this.readIndex();
    const candidates = index.sessions
      .filter((entry) => entry.studentId === student.studentId && localDateString(new Date(entry.startedAt)) === today)
      .sort((first, second) => second.startedAt.localeCompare(first.startedAt));
    for (const candidate of candidates) {
      const file = await this.readFile(candidate.chatSessionId).catch(() => null);
      if (file && file.state.status !== "finished" && file.state.sessionId === candidate.tutorSessionId) return { chatSessionId: candidate.chatSessionId };
    }
    return null;
  }

  /**
   * Plans a new session for the local student (it isn't saved anywhere
   * yet). Errors: no-student, graph-missing, graph-not-ready, no-items.
   */
  prepareNewSession(input: { sessionMinutes?: number | null; language?: ExplanationLanguage | null }): PreparedTutorSession {
    const runtime = this.options.runtime();
    const student = runtime.requireStudent();
    const graph = runtime.requireGraph();
    const model = runtime.requireModel();
    const now = this.now();
    const sessionMinutes = clampSessionMinutes(input.sessionMinutes);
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
    return { studentId: student.studentId, plan, language: input.language ?? "english", chatTitle, skillNamesById };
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
      };
      await this.writeFile(file);
      await this.addToIndex({ tutorSessionId: learnerSession.sessionId, chatSessionId, studentId: prepared.studentId, startedAt: now.toISOString() });
      this.log(`[tutor] ${chatSessionId.slice(0, 8)}: planned ${prepared.plan.segments.map((segment) => segment.kind).join(", ")} (about ${prepared.plan.estimatedMinutes} min)`);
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
  beginTurn(chatSessionId: string, action: TutorTurnAction, turnId: string): Promise<TutorTurnPlan> {
    return this.runInChat(chatSessionId, async () => {
      if (this.options.simulatedMillisecondsPerTurn) this.simulatedClockOffsetMilliseconds += this.options.simulatedMillisecondsPerTurn;
      const file = await this.requireFile(chatSessionId);
      const wasFinished = file.state.status === "finished";
      if (wasFinished && action.kind !== "message") {
        throw new LearningCommandError("conflict", "This session has finished. Start a new one from Today.");
      }
      const runtime = this.options.runtime();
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
            events.push({ type: kind, at });
            if (kind === "conversation" && isAnswerable(turnBefore)) {
              extraBriefLines.push("If their message answers the problem, don't say whether it's right: ask them to put it in the card, so it gets checked.");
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
      file.state = state;
      this.rememberNames(file);
      // A review segment's first answer is a real review: its card is rated (the same rule as review_submit).
      const creditedSkillIds = graded ? this.rateReviewAnswer(runtime, file, recorded, graded.grade.verdict) : [];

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
      if (!wasFinished) {
        if (file.preparedTeachUnitHeard) {
          const heard = file.preparedTeachUnitHeard;
          extraBriefLines.push(`Last turn the app played a prepared explanation of ${heard.skillName} (“${heard.title}”). They heard: “${heard.spokenText}” Build on it; don't repeat it.`);
          file.preparedTeachUnitHeard = null;
        }
        brief = withExtraLines(composeTurnBrief(turn, { misconception }), extraBriefLines);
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
      if (state.status === "finished" && !wasFinished) {
        this.options.emitEvent({ type: "event", event: "tutor_session_finished", sessionId: chatSessionId, summary: tutorSessionSummaryViewOf(state, viewContext) });
      }

      const openItem = turn.item;
      return {
        chatSessionId,
        brief,
        guardPolicy: preparedTeachUnit ? null : answerGuardPolicyForTurn(turn),
        expectedCard: { cardToShowItemId: state.cardToShowItemId, openItemId: openItem ? openItem.item.itemId : null },
        preparedTeachUnit,
        tutor: view,
        feedback,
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
        this.options.emitEvent({ type: "event", event: "tutor_session_finished", sessionId: chatSessionId, summary: tutorSessionSummaryViewOf(file.state, viewContext) });
        this.options.emitEvent({ type: "event", event: "learner_updated", reason: "tutor", changedSkillIds: [] });
      }
      const viewContext = viewContextOf(file);
      return { tutor: tutorStateViewOf(file.state, viewContext), summary: tutorSessionSummaryViewOf(file.state, viewContext) };
    });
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
        // The engine's summary at the top (Today's plan reads deferredSkillIds and resumeSkillId there), and the app's view.
        summary: { ...engineSummary, view: tutorSessionSummaryViewOf(file.state, viewContextOf(file)) },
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

/** "okay", "yes, carry on", "got it" and friends, in English and the Kannada and Hindi a student would say. */
const goAheadPattern =
  /^(?:(?:ok(?:ay)?|k|yes|yeah|yep|yup|sure|alright|all right|right|ready|i'?m ready|go on|go ahead|carry on|continue|next|got it|i got it|makes sense|let'?s go|let'?s do it|let'?s start|start|cool|fine|nice|haan|haan ji|ha|sari|houdu|hoon|theek hai|thik hai|chalo|ಸರಿ|ಹೌದು|ಆಯ್ತು|हाँ|ठीक है|चलो)[\s,.!]*)+$/iu;

/**
 * Sorting an ordinary message (plan §3 gives this to the on-device model
 * later): a short go-ahead while the step waits for one (a brief, a teach
 * unit, a worked example) moves the lesson on; anything else is
 * conversation, and the step stays where it is.
 */
export function classifyStudentMessage(text: string, turn: TutorTurn): "continue" | "conversation" {
  const step = turn.frame?.step;
  const waitsForGoAhead = step === "brief" || step === "teach" || (step === "worked-example" && !isAnswerable(turn));
  if (!waitsForGoAhead) return "conversation";
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.includes("?") || trimmed.split(/\s+/).length > 6) return "conversation";
  return goAheadPattern.test(trimmed) ? "continue" : "conversation";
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
