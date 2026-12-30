// Entry point for the Cognify bridge process.
//
// The Swift app launches this once (`node dist/src/main.js`) and keeps it
// running for the app's lifetime. It reads newline-delimited JSON commands
// from stdin and writes replies/events to stdout (see protocol.ts). When the
// app quits, stdin closes and the bridge backs up the active transcript and exits.
//
// Phase 6 adds projects (projectStore.ts), their materials (materials/),
// background prep with Opus (prep/prepRunner.ts) and the live lesson player
// (lessons/lessonPlayer.ts). This file wires them together:
//   - a chat in a project gets the project's section of the persona and the
//     materials tools plus queue_prep; its Claude session starts again
//     (resuming the same transcript) when the project's instructions or
//     materials change, or the chat moves;
//   - a lesson unit is a "lesson turn": the bridge plays the prepared text
//     itself through the same marker pipeline as a reply (text, canvas,
//     guide), so drawings land on the spoken word; Claude only comes in when
//     the user talks, with a note about the lesson on every message, and its
//     [[lesson:…]] markers move the lesson on once its reply has ended.
//
// Learning (Phases 3–6; docs/learning-protocol.md): the learning runtime
// (learner.sqlite, the compiled graph, the learner model) opens after
// "ready", in the background, or on the first learning command. Learning
// commands go to learning/learningCommands.ts and the tutor's to
// learning/tutorCommands.ts. The blocks marked "Learning" were written by the
// learning contract and are bridge-tutor's to grow.
//
// Tutor sessions (Phase 5; learning/tutorSessions.ts): a chat that holds a
// tutor session (tutor-session.json in its folder) gets the persona's tutor
// section, and every turn of it (send_message, or a tutor command carrying
// the same turn fields) is planned by the engine first: the student's action
// is applied (an answer graded by code), the engine's brief goes after the
// message like the lesson note, and Claude's reply runs through the answer
// guard (tutor/answerGuard.ts) on its way out, so a sentence that gives the
// answer away too early is never spoken, shown or saved. [[practice:id]] puts
// the engine's card up at its place in the reply; [[hint:n]] goes back to the
// engine. The guard is only on Claude's replies, never on a lesson's own text.
// Every other chat works exactly as before.
//
// Explanation languages (plan rule 22, Phase 7): the maths glossary
// (graph/glossary/maths-terms.yaml) is loaded once; if it has errors the
// bridge logs them and runs without glosses. A tutor turn's brief carries
// the language section (learning/tutorLanguage.ts). Any other turn of a
// student who chose Kannada, Hindi or a mix carries a short note saying so
// (languages/languageBrief.ts, standalone), phrased as the student's own
// choice, which the persona's "unless they ask for another language" honours.
// English students' messages are unchanged.

import { parseCanvasMarker, parseDrawMarker } from "./canvasMarkers.js";
import { latexOfCosine, latexOfSine } from "./canvasFigures.js";
import { CanvasStore, type AppCanvasState, type CanvasMarkerOutcome, type CanvasReconcileResult, type CanvasTurnContext } from "./canvasStore.js";
import { parseGuideMarker } from "./guideMarkers.js";
import { describeGuideForClaude, GuideStore, type GuideChange } from "./guideStore.js";
import { parsePointMarker, ReplyMarkerStreamParser, type ReplyStreamPiece } from "./replyMarkers.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import {
  appSupportDirectory,
  chatIndexFilePath,
  chatsRootDirectory,
  claudeSessionWorkingDirectory,
  compiledGraphFilePath,
  knowledgeTracingModelFilePath,
  latencyLogFilePath,
  learnerDatabaseFilePath,
  pdfHelperPath,
  prepQueueFilePath,
  projectsRootDirectory,
} from "./bridgePaths.js";
import { ChatStore } from "./chatStore.js";
import { ClaudeChatSession, claudeSessionsAreEphemeral, type UserMessageContent } from "./claudeChatSession.js";
import { claudeAuthenticationForChat, describeClaudeAuthentication, setChatClaudeSignIn } from "./claudeAuthentication.js";
import { backUpTranscript, ensureTranscriptAvailableForResume } from "./claudeTranscriptFiles.js";
import { buildCompanionSystemPrompt, formatUserMessageWithInputMode, type CompanionProjectContext } from "./companionPersona.js";
import { createCompanionToolServer, makeScreenshotContent, type ClaudePrepRequest, type CompanionToolContext } from "./companionToolServer.js";
import { lessonTextDeltas } from "./lessons/lessonNarration.js";
import { LessonPlayer, parseLessonMarker, type LessonMarker, type LessonTurnRequest } from "./lessons/lessonPlayer.js";
import { createLearningCommandHandler } from "./learning/learningCommands.js";
import { closeActivitySessions } from "./learning/learningCommandState.js";
import { isLearningCommand, isTutorCommand, LearningCommandError, type TutorTurnFields } from "./learning/learningProtocol.js";
import { LearningRuntime } from "./learning/learningRuntime.js";
import { createTutorCommandHandler, tutorCommandHandlers, type TutorChatHost, type TutorTurnRunResult } from "./learning/tutorCommands.js";
import { ScriptedClaudeChatSession, scriptedClaudeSettingsFromEnvironment } from "./learning/tutorScriptedClaude.js";
import { languageProfileBeforeEnrolment, readLanguageProfile, readTermExposure } from "./learning/languageProfileStore.js";
import { GlossaryError, loadGlossary } from "./languages/glossary.js";
import { buildLanguageBrief } from "./languages/languageBrief.js";
import { effectiveEnglishStage, type GlossaryTerm } from "./languages/languageTypes.js";
import { emptyExposureLedger } from "./languages/termExposure.js";
import {
  TutorSessions,
  tutorFirstTurnDisplayText,
  tutorSessionIndexFileName,
  type PreparedTeachUnit,
  type TutorTurnAction,
  type TutorTurnPlan,
} from "./learning/tutorSessions.js";
import { AnswerGuard, AnswerGuardStream, type GuardedPiece } from "./tutor/answerGuard.js";
import { checkPracticeMarker, parseHintMarker, parsePracticeMarker, TutorReplyMarkers } from "./tutor/tutorMarkers.js";
import { describeMaterialImageWithHaiku } from "./materials/imageDescriber.js";
import { MaterialIndex } from "./materials/materialIndex.js";
import { PrepRunner } from "./prep/prepRunner.js";
import { ProjectStore } from "./projectStore.js";
import type {
  BridgeCommand,
  BridgeOutgoingLine,
  CapturedScreenSet,
  CompanionModelAlias,
  PrepJob,
  PrepJobStatus,
  StoredMaterial,
  StoredScreenshot,
  TurnInputMode,
  TurnLatencyMeasurement,
  MessagePresentation,
} from "./protocol.js";
import { isBoardPresentation } from "./protocol.js";
import { boardLectureNote } from "./boardLectureNote.js";
import { describeScreenshotForFileName } from "./screenshotNamer.js";
import { locateTargetOnScreen } from "./screenTargetLocator.js";
import { ScreenshotStore } from "./screenshotStore.js";

const bridgeVersion = "0.7.0";

/** How long take_screenshot waits for the app (a first-time permission prompt can take a while). */
const screenCaptureTimeoutMilliseconds = 20_000;

/**
 * After a project's instructions or materials change, the active chat's
 * session is started again this long after the last change (indexing a
 * folder changes materials many times in a row), so the next message
 * doesn't pay the cold start.
 */
const projectContextRefreshDelayMilliseconds = 4_000;
/** project_updated events for one project are coalesced over this long (adding ten files is one update). */
const projectUpdateCoalescingMilliseconds = 300;

/** The turn in progress: which screenshots point markers may use. */
type CurrentTurnState = {
  sessionId: string;
  turnId: string;
  /** "user": Claude's reply to a message. "lesson": a prepared lesson unit the bridge plays itself. */
  source: "user" | "lesson";
  /** Taken by Claude or attached by the user during this turn; only these can be pointed at. */
  screenshotsByNumber: Map<number, StoredScreenshot>;
  /** Only the ones Claude took, recorded on the reply in messages.jsonl. */
  takenScreenshotNumbers: number[];
  /** Splits the reply stream into text and markers ([[point:…]], [[guide:…]], [[step:…]], [[canvas:…]], [[draw:…]], [[lesson:…]]). */
  replyMarkerParser: ReplyMarkerStreamParser;
  /** The reply text streamed so far (markers removed), and its length at the last point (null: no point yet). */
  streamedText: string;
  streamedTextLengthAtLastPoint: number | null;
  /** Guide markers from this reply, applied in order. */
  pendingGuideChanges: Promise<void>;
  previousPieceWasMarker: boolean;
  /**
   * Every piece of the reply goes out through this chain, in order. Canvas
   * markers take a moment (the layout, a file write); text written after
   * one waits for its event, so the app sees the drawing at its exact place
   * in the text and draws it when the voice gets there.
   */
  outputChain: Promise<void>;
  /** Canvases Claude opened or drew on in this reply (recorded on it, for the chat's chips). */
  canvasNumbers: number[];
  /** The canvas this reply's draw markers go on (see CanvasTurnContext.drawingCanvas). */
  drawingCanvas: { number: number | null };
  /** [[lesson:…]] markers in Claude's reply, applied by the lesson player once the reply has ended. */
  lessonMarkers: LessonMarker[];
  /** A turn of a tutor chat: the engine's plan for it, and its reply's guard and markers (null in any other chat). */
  tutorReply: TutorReplyState | null;
};

/** One reply of a tutor chat on its way out (see the file header, "Tutor sessions"). */
type TutorReplyState = {
  plan: TutorTurnPlan;
  /** Built once, before the reply starts (the guard's setup takes about 75 ms). Passes everything when nothing is protected. */
  guardStream: AnswerGuardStream<ReplyStreamPiece>;
  hintMarkers: TutorReplyMarkers;
  shownCardItemIds: string[];
  /** Sentences (and drawn labels) the guard held: never spoken, shown or saved. */
  heldCount: number;
};

/** What main.ts uses of a chat's Claude session: the real one, or the scripted stand-in (COGNIFY_SCRIPTED_CLAUDE, tests only). */
type CompanionChatSession = ClaudeChatSession | ScriptedClaudeChatSession;

function makeCurrentTurnState(sessionId: string, turnId: string, source: CurrentTurnState["source"]): CurrentTurnState {
  return {
    sessionId,
    turnId,
    source,
    screenshotsByNumber: new Map(),
    takenScreenshotNumbers: [],
    replyMarkerParser: new ReplyMarkerStreamParser(),
    streamedText: "",
    streamedTextLengthAtLastPoint: null,
    pendingGuideChanges: Promise.resolve(),
    previousPieceWasMarker: false,
    outputChain: Promise.resolve(),
    canvasNumbers: [],
    drawingCanvas: { number: null },
    lessonMarkers: [],
    tutorReply: null,
  };
}

/**
 * A lesson turn the player asked for, from then until the app has finished
 * presenting it (lesson_turn_presented) or the user cut in. Its text streams
 * in a second or two; the app speaks it for much longer, so it can be cut off
 * long after its turn_finished.
 */
type LessonTurnRecord = {
  sessionId: string;
  turnId: string;
  unitId: string;
  /** Cut off or superseded: it stops streaming (or never starts). */
  isCancelled: boolean;
  /** The player was told it was cut off. A message right after may still report more of it heard. */
  hasReportedInterruption: boolean;
  /** The app said it finished playing it. */
  wasPresented: boolean;
  /** What it streamed, once it started (null: it never did). */
  turnState: CurrentTurnState | null;
};

/** What a chat's Claude session is built from: its project's part of the persona, and the project for its tools. */
type ChatSessionContext = {
  projectId: string | null;
  systemPrompt: string;
  /**
   * Changes when the project's name, instructions or set of materials
   * change, which restarts the session with the new prompt. Indexing
   * progress (a status or page count) doesn't: search reports that itself.
   */
  contextKey: string;
  projectDefaultModel: CompanionModelAlias | null;
};

/** A message from the app, on its way to becoming a turn. */
type UserTurnRequest = {
  sessionId: string;
  messageText: string;
  inputMode: TurnInputMode;
  attachedScreenSets: CapturedScreenSet[];
  aboutStepId?: string;
  requestedTurnId?: string;
  interruptedReplyHeardText?: string;
  canvasState?: AppCanvasState;
  liveCanvasScreenSet?: CapturedScreenSet;
  /** The lesson turn this message cut off (taken the moment it arrived), if any. */
  lessonTurnCutOffOnArrival: LessonTurnRecord | null;
  /** A tutor command's action (an answer, a hint request, "go on"); a plain message in a tutor chat has none. */
  tutorAction?: TutorTurnAction;
  /** "board" while "Teach on the Board" is showing: the board-lecture note, and stage pages for new boards. */
  presentation?: MessagePresentation;
};

/** What startTurn replies with: send_message's fields, and a tutor turn's state once its action is applied. */
type StartedTurn = {
  turnId: string;
  attachedScreenshotNumbers: number[];
  tutorResult: Omit<TutorTurnRunResult, "turnId"> | null;
};

/** Spoken words required between two points in one reply, so the pointer never races ahead of the voice. */
const minimumWordsBetweenPoints = 4;

type PendingScreenCapture = {
  resolve: (screenSet: CapturedScreenSet) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
};

/** Tests and the offline audit harness only (COGNIFY_SCRIPTED_CLAUDE): scripted replies instead of Claude Code. */
const scriptedClaudeSettings = scriptedClaudeSettingsFromEnvironment();
/** The real-Claude audit only (COGNIFY_EPHEMERAL_CLAUDE_SESSIONS=1): no transcripts written, looked for or restored. */
const ephemeralClaudeSessions = claudeSessionsAreEphemeral();

// Which way Claude Code signs in (claudeAuthentication.ts: an API key from the repo's .env, or the
// terminal subscription login). Logged once at launch; a problem here also fails each session with the same message.
try {
  console.error(`[bridge] Claude sign-in: ${describeClaudeAuthentication()}`);
} catch (error) {
  console.error(`[bridge] Claude sign-in: ${String(error)}`);
}

function writeOutgoingLine(outgoingLine: BridgeOutgoingLine): void {
  process.stdout.write(JSON.stringify(outgoingLine) + "\n");
}

class BridgeController {
  // The project summary's counts are left to the store's own count of the files
  // on disk; setCounters is deliberately not called. The real counters would
  // deadlock: updateProject builds its summary inside the project's change
  // chain, and listMaterials and listLessons resolve the project's folder,
  // which waits for that chain. And listChats rescans every chat per project.
  private readonly projectStore = new ProjectStore(projectsRootDirectory);
  private readonly chatStore = new ChatStore(chatsRootDirectory, chatIndexFilePath, {
    projectsRootDirectory,
    // A chat's project is the project folder it sits in.
    projectIdForChatFolder: (chatFolderPath) => this.projectStore.projectIdForChatFolder(chatFolderPath),
  });
  private readonly screenshotStore = new ScreenshotStore((sessionId) => this.chatStore.resolveChatFolderPath(sessionId));
  private readonly guideStore = new GuideStore((sessionId) => this.chatStore.resolveChatFolderPath(sessionId));
  private readonly canvasStore = new CanvasStore((sessionId) => this.chatStore.resolveChatFolderPath(sessionId));
  private readonly materialIndex = new MaterialIndex(this.projectStore, {
    pdfHelperPath,
    describeImage: describeMaterialImageWithHaiku,
    onMaterialUpdated: (projectId, material) => this.handleMaterialUpdated(projectId, material),
    onMaterialRemoved: (projectId) => this.handleMaterialRemoved(projectId),
  });
  private readonly prepRunner = new PrepRunner({
    projectStore: this.projectStore,
    materialIndex: this.materialIndex,
    queueFilePath: prepQueueFilePath,
    emitJobUpdated: (job) => this.handlePrepJobUpdated(job),
  });
  private readonly lessonPlayer = new LessonPlayer({
    projectStore: this.projectStore,
    prepRunner: this.prepRunner,
    chatFolderPath: (sessionId) => this.chatStore.resolveChatFolderPath(sessionId),
    presentLessonTurn: (lessonTurnRequest) => this.presentLessonTurn(lessonTurnRequest),
    emitProgress: (sessionId, progress) => writeOutgoingLine({ type: "event", event: "lesson_progress", sessionId, progress }),
  });
  /** Where "Send to Obsidian" writes canvases (the app's Settings). */
  private obsidianVaultPath: string | null = null;
  private screenshotNamingEnabled = true;
  private currentTurn: CurrentTurnState | null = null;
  private readonly pendingScreenCapturesByRequestId = new Map<string, PendingScreenCapture>();
  /** Only one chat has a warm Claude Code process at a time; switching chats swaps it. */
  private activeChatSession: CompanionChatSession | null = null;
  /** What the active session was built from (its project), to know when it must start again. */
  private activeChatSessionContext: ChatSessionContext | null = null;
  private selectedModelAlias: CompanionModelAlias = "sonnet";
  private nextTurnNumber = 1;
  /** Saving the previous turn's reply; the next turn waits for it so the message log stays in order. */
  private previousTurnBookkeeping: Promise<void> = Promise.resolve();
  /**
   * Chat switches and turn starts each run one at a time. Two sends at once
   * (a typed message and a guide question, say) would otherwise both pass the
   * "is a turn running?" check and one reply would be lost; two quick chat
   * opens would leave a Claude Code process nobody closes. Lesson turns and
   * chat moves go through the turn queue too.
   */
  private chatActivationQueue: Promise<unknown> = Promise.resolve();
  private turnStartQueue: Promise<unknown> = Promise.resolve();
  /** The newest lesson turn in each chat, until a message of the user's follows it. */
  private readonly latestLessonTurnBySessionId = new Map<string, LessonTurnRecord>();
  /**
   * Messages that arrived for a chat and haven't started their turn yet. A
   * lesson turn asked for meanwhile (Claude's previous reply moved the
   * lesson on) never plays: the user's newer message comes first.
   */
  private readonly pendingUserMessageCountBySessionId = new Map<string, number>();
  private readonly projectUpdateTimerByProjectId = new Map<string, NodeJS.Timeout>();
  private projectContextRefreshTimer: NodeJS.Timeout | null = null;
  /** Each prep job's last status seen, so project_updated goes out when one starts or finishes, not on every unit. */
  private readonly lastSeenPrepStatusByJobId = new Map<string, PrepJobStatus>();

  // MARK: Learning (the learning contract; bridge-tutor's from here)

  private learningRuntimeInstance: LearningRuntime | null = null;
  /** Why learner.sqlite wouldn't open, and when: tried again at most once a minute. */
  private learningRuntimeFailure: { message: string; at: number } | null = null;
  private readonly learningCommandHandler = createLearningCommandHandler(() => this.learningRuntime(), writeOutgoingLine);
  /** Tutor sessions in chats: each chat's tutor-session.json, the engine, its briefs and events. */
  private readonly tutorSessions = new TutorSessions({
    runtime: () => this.learningRuntime(),
    chatFolderPath: (sessionId) => this.chatStore.resolveChatFolderPath(sessionId),
    emitEvent: writeOutgoingLine,
    indexFilePath: path.join(appSupportDirectory, tutorSessionIndexFileName),
    findPreparedTeachUnit: (request) => this.findPreparedTeachUnit(request),
    glossary: () => this.glossary(),
    ...(scriptedClaudeSettings?.secondsPerTutorTurn ? { simulatedMillisecondsPerTurn: scriptedClaudeSettings.secondsPerTutorTurn * 1000 } : {}),
  });
  private readonly tutorCommandHandler = createTutorCommandHandler(() => this.learningRuntime(), writeOutgoingLine, tutorCommandHandlers, {
    sessions: this.tutorSessions,
    host: this.makeTutorChatHost(),
  });

  /** The learning runtime, opened on first use. Its failure is a learning error, never the bridge's. */
  private learningRuntime(): LearningRuntime {
    if (this.learningRuntimeInstance) return this.learningRuntimeInstance;
    const failure = this.learningRuntimeFailure;
    if (failure && Date.now() - failure.at < 60_000) {
      throw new LearningCommandError("learner-data-unavailable", `Cognify couldn't open its learning data: ${failure.message}`);
    }
    try {
      this.learningRuntimeInstance = LearningRuntime.open({ databasePath: learnerDatabaseFilePath, graphFilePath: compiledGraphFilePath, knowledgeTracingModelPath: knowledgeTracingModelFilePath });
      this.learningRuntimeFailure = null;
      console.error(`[learning] opened ${learnerDatabaseFilePath}; graph ${this.learningRuntimeInstance.graphStatus.status}`);
      return this.learningRuntimeInstance;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.learningRuntimeFailure = { message, at: Date.now() };
      console.error(`[learning] couldn't open ${learnerDatabaseFilePath}: ${message}`);
      throw new LearningCommandError("learner-data-unavailable", `Cognify couldn't open its learning data: ${message}`);
    }
  }

  /** The maths glossary, read once (undefined until then); null when it can't be used. */
  private loadedGlossary: readonly GlossaryTerm[] | null | undefined = undefined;

  /**
   * The checked glossary terms. A file with errors (GlossaryError) or no file
   * is logged once, and the tutor runs without glosses (word answers then
   * guarded in English only); nothing else changes.
   */
  private glossary(): readonly GlossaryTerm[] | null {
    if (this.loadedGlossary !== undefined) return this.loadedGlossary;
    try {
      this.loadedGlossary = loadGlossary();
      console.error(`[languages] glossary: ${this.loadedGlossary.length} terms`);
    } catch (error) {
      this.loadedGlossary = null;
      console.error(
        error instanceof GlossaryError
          ? `[languages] WARNING the glossary has errors, so explanations run without glosses:\n${error.message}`
          : `[languages] WARNING couldn't read the glossary, so explanations run without glosses: ${String(error)}`,
      );
    }
    return this.loadedGlossary;
  }

  /** After "ready": open the learner data and the graph in the background, so the first learning command is quick. */
  startLearningInBackground(): void {
    if (scriptedClaudeSettings) console.error("[bridge] WARNING scripted Claude replies (COGNIFY_SCRIPTED_CLAUDE): tests and the offline audit only");
    if (ephemeralClaudeSessions) console.error("[bridge] WARNING ephemeral Claude sessions (COGNIFY_EPHEMERAL_CLAUDE_SESSIONS): no transcripts, nothing resumes; audits only");
    setImmediate(() => {
      try {
        this.learningRuntime();
      } catch {
        // Already logged; each learning command reports it.
      }
      this.glossary();
    });
  }

  // MARK: Tutor sessions (Phase 5)

  /** What the tutor's commands need from here: the session's chat, and its turns. */
  private makeTutorChatHost(): TutorChatHost {
    return {
      createTutorChat: async ({ projectId, title }) => {
        const chatsDirectory = projectId ? await this.projectStore.projectChatsDirectory(projectId) : undefined;
        const createdChat = await this.chatStore.createChat(chatsDirectory ? { chatsDirectory } : {});
        // Named for the session: its first message ("Let's start.") makes a poor title.
        const chat = await this.chatStore.renameChat(createdChat.sessionId, title).catch((error) => {
          console.error(`[tutor] couldn't name the session's chat: ${String(error)}`);
          return createdChat;
        });
        writeOutgoingLine({ type: "event", event: "chat_updated", chat });
        this.emitProjectUpdatedSoon(chat.projectId);
        return chat;
      },
      chatSummary: (chatSessionId) => this.chatStore.getChatSummary(chatSessionId),
      openTutorChat: async (chatSessionId) => {
        // Starts it again if it was open with the ordinary persona (the tutor's section joins its prompt).
        await this.activateChatSession(chatSessionId, { refreshContext: true });
      },
      runTutorTurn: (fields, action) => this.runTutorTurnCommand(fields, action),
    };
  }

  /** A tutor command's turn: queued like send_message, with its action applied once it's this turn's go. */
  private runTutorTurnCommand(fields: TutorTurnFields, action: TutorTurnAction): Promise<TutorTurnRunResult> {
    const lessonTurnCutOffOnArrival = this.takeLessonTurnCutOffByMessage(fields.sessionId);
    this.changePendingUserMessageCount(fields.sessionId, 1);
    const turnStart = this.turnStartQueue
      .catch(() => {})
      .then(() =>
        this.startTurn({
          sessionId: fields.sessionId,
          messageText: fields.displayText,
          inputMode: fields.inputMode,
          attachedScreenSets: [],
          requestedTurnId: fields.turnId,
          interruptedReplyHeardText: fields.interruptedReplyHeardText,
          canvasState: fields.canvasState,
          lessonTurnCutOffOnArrival,
          tutorAction: action,
          presentation: isBoardPresentation(fields.presentation) ? fields.presentation : undefined,
        }),
      )
      .finally(() => this.changePendingUserMessageCount(fields.sessionId, -1));
    this.turnStartQueue = turnStart;
    return turnStart.then((startedTurn) => {
      if (!startedTurn.tutorResult) throw new LearningCommandError("no-tutor-session", "This chat has no tutor session.");
      return { turnId: startedTurn.turnId, ...startedTurn.tutorResult };
    });
  }

  /**
   * The engine's plan for this turn of a tutor chat, or null for any other
   * chat. A tutor command's failure (an answer to a problem that's gone, no
   * session) fails the command; a plain message in a tutor chat always goes,
   * without a brief if the engine can't be reached.
   */
  private async planTutorTurn(request: UserTurnRequest, turnId: string): Promise<TutorTurnPlan | null> {
    const turnContext = { inputMode: request.inputMode };
    if (request.tutorAction) return this.tutorSessions.beginTurn(request.sessionId, request.tutorAction, turnId, turnContext);
    if (!(await this.tutorSessions.hasSession(request.sessionId).catch(() => false))) return null;
    try {
      return await this.tutorSessions.beginTurn(request.sessionId, { kind: "message", text: request.messageText }, turnId, turnContext);
    } catch (error) {
      console.error(`[tutor] ${request.sessionId.slice(0, 8)}: the message goes without a brief: ${String(error)}`);
      return null;
    }
  }

  /**
   * A note for a turn with no tutor brief, when the student chose Kannada,
   * Hindi or a mix (and hasn't moved all the way to English): their choice,
   * so the persona's "unless they ask for another language" applies. Null
   * for English, before anyone chose, or when the learning data can't be
   * read (the message then goes as it always did).
   */
  private standaloneLanguageNote(sessionId: string, inputMode: TurnInputMode): string | null {
    try {
      const runtime = this.learningRuntime();
      const student = runtime.localStudent();
      const profile = student ? readLanguageProfile(runtime, student.studentId) : languageProfileBeforeEnrolment(runtime);
      if (profile.explanationLanguage === "english" || effectiveEnglishStage(profile) >= 3) return null;
      const ledger = student ? readTermExposure(runtime, student.studentId) : emptyExposureLedger();
      return buildLanguageBrief(profile, [], ledger, { sessionId, standalone: true, inputMode });
    } catch {
      return null;
    }
  }

  private makeTutorReplyState(plan: TutorTurnPlan): TutorReplyState {
    let guard: AnswerGuard | null = null;
    if (plan.guardPolicy) {
      try {
        guard = new AnswerGuard(plan.guardPolicy);
      } catch (error) {
        // A guard that can't be built must not take the reply down; logged so the audit finds it.
        console.error(`[tutor] WARNING couldn't build the answer guard for ${plan.expectedCard.openItemId ?? "this turn"}: ${String(error)}`);
      }
    }
    return { plan, guardStream: new AnswerGuardStream<ReplyStreamPiece>(guard), hintMarkers: new TutorReplyMarkers(), shownCardItemIds: [], heldCount: 0 };
  }

  /**
   * A skill's prepared teach unit: a concept unit of a ready lesson in the
   * session's subject (or, outside a subject, in any subject) whose title,
   * request or focus names the skill (its ID, or its name). The angle-th
   * concept unit is a re-teach from another angle; none means Claude
   * teaches from the brief.
   */
  private async findPreparedTeachUnit(request: { projectId: string | null; skillId: string; skillName: string; angle: number }): Promise<PreparedTeachUnit | null> {
    const projectIds = request.projectId ? [request.projectId] : (await this.projectStore.listProjects()).map((project) => project.projectId);
    const skillName = request.skillName.trim().toLowerCase();
    const namesSkill = (text: string | null | undefined) =>
      typeof text === "string" && (text.includes(request.skillId) || (skillName.length >= 4 && text.toLowerCase().includes(skillName)));
    for (const projectId of projectIds) {
      const lessons = await this.prepRunner.listLessons(projectId).catch(() => []);
      for (const summary of lessons) {
        if (summary.status !== "ready") continue;
        const { lesson } = await this.prepRunner.getLesson(projectId, summary.lessonId).catch(() => ({ lesson: null }));
        if (!lesson || !(namesSkill(lesson.title) || namesSkill(lesson.request) || namesSkill(lesson.focus))) continue;
        const conceptUnits = lesson.units.filter((unit): unit is Extract<typeof unit, { type: "concept" }> => unit.type === "concept");
        const unit = conceptUnits[request.angle];
        if (!unit) continue;
        return { lessonId: lesson.lessonId, unitId: unit.unitId, title: unit.title, narration: unit.narration, skillId: request.skillId, skillName: request.skillName };
      }
    }
    return null;
  }

  /**
   * Plays a prepared teach unit as this turn's reply, the way the lesson
   * player plays a unit (lessonTextDeltas, a sentence and its markers at a
   * time, through the same marker pipeline), so the board builds in step
   * with the voice. No Claude call; the next brief says what they heard.
   */
  private async playPreparedTeachUnit(currentTurn: CurrentTurnState, unit: PreparedTeachUnit, inputMode: TurnInputMode) {
    const startedAtMilliseconds = Date.now();
    let firstTextMilliseconds: number | null = null;
    for (const lessonTextDelta of lessonTextDeltas(unit.narration)) {
      if (this.currentTurn !== currentTurn) break; // a newer message took over
      this.feedReplyPieces(currentTurn, currentTurn.replyMarkerParser.feed(lessonTextDelta));
      await currentTurn.outputChain;
      if (firstTextMilliseconds === null && currentTurn.streamedText.length > 0) firstTextMilliseconds = Date.now() - startedAtMilliseconds;
      await new Promise((resolve) => setImmediate(resolve));
    }
    const completionStatus: "completed" | "interrupted" = this.currentTurn === currentTurn ? "completed" : "interrupted";
    return {
      completionStatus,
      fullText: currentTurn.streamedText,
      errorMessage: undefined as string | undefined,
      calledToolNames: [] as string[],
      latency: {
        resolvedModel: "lesson",
        modelAlias: this.activeChatSession?.currentModelAlias ?? this.selectedModelAlias,
        inputMode,
        sessionWasColdStarted: false,
        firstTokenMilliseconds: firstTextMilliseconds,
        firstSentenceMilliseconds: firstTextMilliseconds,
        totalMilliseconds: Date.now() - startedAtMilliseconds,
      } satisfies TurnLatencyMeasurement,
    };
  }

  /**
   * Pieces from the marker parser go out in order. In a tutor chat they pass
   * the answer guard first: a sentence that gives the answer away is held
   * (counted and logged, never sent), and a marker comes out right after
   * the sentence it followed. `isEndOfReply` judges what's left.
   */
  private feedReplyPieces(currentTurn: CurrentTurnState, pieces: ReplyStreamPiece[], isEndOfReply = false): void {
    const tutorReply = currentTurn.tutorReply;
    if (!tutorReply) {
      for (const piece of pieces) this.enqueueReplyStreamPiece(currentTurn, piece);
      return;
    }
    const guarded: GuardedPiece<ReplyStreamPiece>[] = [];
    for (const piece of pieces) {
      guarded.push(...(piece.kind === "text" ? tutorReply.guardStream.feedText(piece.text) : tutorReply.guardStream.feedMarker(piece, visibleTextOfMarker(piece))));
    }
    if (isEndOfReply) guarded.push(...tutorReply.guardStream.finish());
    for (const guardedPiece of guarded) {
      switch (guardedPiece.kind) {
        case "text":
          this.enqueueReplyStreamPiece(currentTurn, { kind: "text", text: guardedPiece.text });
          break;
        case "marker":
          this.enqueueReplyStreamPiece(currentTurn, guardedPiece.marker);
          break;
        case "held":
          tutorReply.heldCount += 1;
          console.error(`[tutor] held a sentence of ${currentTurn.turnId}: ${guardedPiece.verdict.reason}`);
          break;
        case "held-marker":
          tutorReply.heldCount += 1;
          console.error(`[tutor] held a ${guardedPiece.marker.kind === "marker" ? guardedPiece.marker.name : ""} marker of ${currentTurn.turnId}: ${guardedPiece.verdict.reason}`);
          break;
      }
    }
  }

  async initialize(): Promise<void> {
    this.canvasStore.screenshotImagePathFinder = (sessionId, screenshotNumber, displayNumber) =>
      this.screenshotStore.imageFilePath(sessionId, screenshotNumber, displayNumber);
    await fs.mkdir(appSupportDirectory, { recursive: true });
    await fs.mkdir(claudeSessionWorkingDirectory, { recursive: true });
    await this.chatStore.initialize();
    // Preps queued or cut off by the last quit carry on, one at a time, in the background.
    await this.prepRunner.start().catch((error) => console.error(`[prep] couldn't resume the prep queue: ${String(error)}`));
  }

  async handleCommand(command: BridgeCommand): Promise<void> {
    try {
      const replyData = await this.executeCommand(command);
      writeOutgoingLine({ type: "reply", requestId: command.requestId, ok: true, data: replyData });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[bridge] command ${command.type} failed: ${errorMessage}`);
      // Learning: the code tells the app "not enrolled yet" or "map not ready" from a real failure.
      const errorCode = error instanceof LearningCommandError ? error.code : undefined;
      writeOutgoingLine({ type: "reply", requestId: command.requestId, ok: false, error: errorMessage, ...(errorCode ? { errorCode } : {}) });
    }
  }

  private async executeCommand(command: BridgeCommand): Promise<unknown> {
    // Learning: the learner, placement, practice, reviews, Today; then the tutor.
    if (isLearningCommand(command)) return this.learningCommandHandler(command);
    if (isTutorCommand(command)) return this.tutorCommandHandler(command);
    switch (command.type) {
      case "list_chats":
        return { chats: await this.chatStore.listChats() };

      case "create_chat": {
        const chatsDirectory = command.projectId ? await this.projectStore.projectChatsDirectory(command.projectId) : undefined;
        const createdChat = await this.chatStore.createChat(chatsDirectory ? { chatsDirectory } : {});
        await this.activateChatSession(createdChat.sessionId);
        this.emitProjectUpdatedSoon(createdChat.projectId);
        return { chat: createdChat };
      }

      case "open_chat": {
        const chat = await this.chatStore.getChatSummary(command.sessionId);
        const messages = await this.chatStore.readMessages(command.sessionId);
        await this.activateChatSession(command.sessionId);
        return { chat, messages };
      }

      case "send_message": {
        // The message cuts off a lesson unit playing in this chat, even one
        // whose text finished streaming long ago (the voice may still be on it).
        const lessonTurnCutOffOnArrival = this.takeLessonTurnCutOffByMessage(command.sessionId);
        this.changePendingUserMessageCount(command.sessionId, 1);
        const turnStart = this.turnStartQueue
          .catch(() => {})
          .then(() =>
            this.startTurn({
              sessionId: command.sessionId,
              messageText: command.text,
              inputMode: command.inputMode,
              attachedScreenSets: command.attachedScreenSets ?? [],
              aboutStepId: command.aboutStepId,
              requestedTurnId: command.turnId,
              interruptedReplyHeardText: command.interruptedReplyHeardText,
              canvasState: command.canvasState,
              liveCanvasScreenSet: command.liveCanvasScreenSet,
              lessonTurnCutOffOnArrival,
              presentation: isBoardPresentation(command.presentation) ? command.presentation : undefined,
            }),
          )
          .finally(() => this.changePendingUserMessageCount(command.sessionId, -1));
        this.turnStartQueue = turnStart;
        return turnStart;
      }

      case "locate_on_screen":
        return { found: await locateTargetOnScreen(command.targetLabel, command.stepText, command.displays) };

      case "get_guide":
        return { guide: await this.guideStore.getGuide(command.sessionId) };
      case "set_guide_step_done":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.setStepDone(command.sessionId, command.stepId, command.done, command.guideId));
      case "edit_guide_step":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.editStep(command.sessionId, command.stepId, command.text, command.guideId));
      case "add_guide_step":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.addStep(command.sessionId, command.afterStepId, command.text, command.guideId));
      case "remove_guide_step":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.removeStep(command.sessionId, command.stepId, command.guideId));
      case "reorder_guide_steps":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.reorderSteps(command.sessionId, command.stepIds, command.guideId));
      case "retire_guide":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.retireGuide(command.sessionId, command.reason));
      case "restore_previous_guide":
        return this.applyUserGuideChange(command.sessionId, this.guideStore.restorePreviousGuide(command.sessionId));

      case "screens_captured": {
        const pendingScreenCapture = this.pendingScreenCapturesByRequestId.get(command.captureRequestId);
        if (!pendingScreenCapture) return {}; // Already timed out.
        this.pendingScreenCapturesByRequestId.delete(command.captureRequestId);
        clearTimeout(pendingScreenCapture.timeout);
        if (command.screenSet && command.screenSet.displays.length > 0) {
          pendingScreenCapture.resolve(command.screenSet);
        } else {
          pendingScreenCapture.reject(new Error(command.errorMessage ?? "The app captured no displays"));
        }
        return {};
      }

      case "set_preferences":
        this.screenshotNamingEnabled = command.screenshotNamingEnabled;
        if (command.obsidianVaultPath !== undefined) this.obsidianVaultPath = command.obsidianVaultPath;
        return {};

      case "list_canvases":
        return { canvases: await this.canvasStore.listCanvases(command.sessionId) };
      case "get_canvas": {
        const canvas = await this.canvasStore.getCanvas(command.sessionId, command.canvasNumber);
        if (!canvas) throw new Error(`This chat has no canvas ${command.canvasNumber}`);
        return { canvas: canvas.summary, scene: canvas.scene, skeletons: canvas.skeletons, userChangesThrough: canvas.userChangesThrough };
      }
      case "new_canvas":
        return { canvas: await this.canvasStore.newUserCanvas(command.sessionId, command.title?.trim() || "Sketch") };
      case "set_active_canvas":
        await this.canvasStore.setActiveCanvas(command.sessionId, command.canvasNumber);
        return {};
      case "save_canvas":
        await this.canvasStore.saveScene(
          command.sessionId,
          command.canvasNumber,
          command.scene,
          command.snapshotPngBase64 ?? null,
          command.changedByUser,
          command.userChanges ?? null,
          command.userChangeSequence ?? null,
        );
        return {};
      case "export_canvas_to_obsidian": {
        if (!this.obsidianVaultPath) throw new Error("Choose your Obsidian vault in Settings first");
        const chat = await this.chatStore.getChatSummary(command.sessionId);
        return { filePath: await this.canvasStore.exportToObsidian(command.sessionId, command.canvasNumber, this.obsidianVaultPath, chat.displayTitle) };
      }

      case "list_screenshots":
        return { screenshots: await this.screenshotStore.listScreenshots(command.sessionId) };

      case "mark_read": {
        const chat = await this.chatStore.markRead(command.sessionId);
        writeOutgoingLine({ type: "event", event: "chat_updated", chat });
        return { chat };
      }

      case "rename_chat": {
        const chat = await this.chatStore.renameChat(command.sessionId, command.title);
        writeOutgoingLine({ type: "event", event: "chat_updated", chat });
        return { chat };
      }

      case "delete_chat": {
        const projectIdOfDeletedChat = (await this.chatStore.getChatSummary(command.sessionId).catch(() => null))?.projectId ?? null;
        const lessonTurnOfDeletedChat = this.latestLessonTurnBySessionId.get(command.sessionId);
        if (lessonTurnOfDeletedChat) lessonTurnOfDeletedChat.isCancelled = true;
        this.latestLessonTurnBySessionId.delete(command.sessionId);
        if (this.activeChatSession?.sessionId === command.sessionId) {
          const deletedChatSession = this.activeChatSession;
          this.activeChatSession = null;
          this.activeChatSessionContext = null;
          deletedChatSession.close();
        }
        await this.chatStore.deleteChat(command.sessionId);
        writeOutgoingLine({ type: "event", event: "chat_deleted", sessionId: command.sessionId });
        this.emitProjectUpdatedSoon(projectIdOfDeletedChat);
        return {};
      }

      case "cancel_turn": {
        // A lesson unit the app is still playing is cut off too, however long ago its text finished streaming.
        const cutOffLessonTurn = this.latestLessonTurnBySessionId.get(command.sessionId);
        if (cutOffLessonTurn) cutOffLessonTurn.isCancelled = true;
        if (this.activeChatSession?.sessionId === command.sessionId) {
          await this.activeChatSession.interruptActiveTurn();
        }
        if (cutOffLessonTurn) await this.reportLessonTurnCutOff(cutOffLessonTurn, 0);
        return {};
      }

      case "get_chat_sign_in":
        return { mode: claudeAuthenticationForChat(command.sessionId).mode };

      case "set_chat_sign_in": {
        setChatClaudeSignIn(command.sessionId, command.mode);
        // The chat on screen starts again with it now (never mid-reply: its next message picks it up).
        if (this.activeChatSession?.sessionId === command.sessionId) await this.activateChatSession(command.sessionId, { refreshContext: true });
        return { mode: claudeAuthenticationForChat(command.sessionId).mode };
      }

      case "set_model":
        this.selectedModelAlias = command.model;
        await this.activeChatSession?.setModel(command.model);
        return { model: command.model };

      case "get_session_diagnostics":
        if (this.activeChatSession?.sessionId !== command.sessionId) {
          throw new Error("That chat is not the active session");
        }
        // Waits for the process to be warm. Diagnostics are null until the first
        // turn, because Claude Code only sends its init message once a turn starts.
        await this.activeChatSession.warmUp();
        return { diagnostics: this.activeChatSession.diagnostics };

      // MARK: Projects and materials (Phase 6)

      case "list_projects":
        return { projects: await this.projectStore.listProjects() };

      case "create_project": {
        const project = await this.projectStore.createProject(command.name);
        writeOutgoingLine({ type: "event", event: "project_updated", project });
        return { project };
      }

      case "update_project":
        return this.updateProject(command.projectId, { name: command.name, instructions: command.instructions, defaultModel: command.defaultModel });

      case "list_materials": {
        const materials = await this.materialIndex.listMaterials(command.projectId);
        // Picks up edits in linked folders (and files dropped into materials/ in Finder); changes come as material_updated.
        this.refreshLinkedFoldersInBackground(command.projectId);
        return { materials };
      }

      case "add_materials": {
        const materials = await this.materialIndex.addMaterials(command.projectId, command.filePaths);
        this.emitProjectUpdatedSoon(command.projectId);
        return { materials };
      }

      case "remove_material":
        await this.materialIndex.removeMaterial(command.projectId, command.materialId);
        this.emitProjectUpdatedSoon(command.projectId);
        this.scheduleProjectContextRefresh(command.projectId);
        return {};

      case "link_folder": {
        const materials = await this.materialIndex.linkFolder(command.projectId, command.folderPath);
        this.emitProjectUpdatedSoon(command.projectId);
        return { materials };
      }

      case "get_material_page":
        return this.materialIndex.getMaterialPage(command.projectId, command.materialId, command.pageNumber);

      case "move_chat": {
        const chatMove = this.turnStartQueue.catch(() => {}).then(() => this.moveChat(command.sessionId, command.projectId));
        this.turnStartQueue = chatMove;
        return chatMove;
      }

      // MARK: Prep (Phase 6)

      case "list_lessons":
        return { lessons: await this.prepRunner.listLessons(command.projectId) };

      case "get_lesson":
        return this.prepRunner.getLesson(command.projectId, command.lessonId);

      case "start_prep":
        return {
          job: await this.prepRunner.startPrep({
            projectId: command.projectId,
            taskType: command.taskType,
            request: command.request,
            focus: command.focus,
            materialIds: command.materialIds,
            verifyPlan: command.verifyPlan,
            queuedBy: "user",
          }),
        };

      case "approve_prep_plan":
        return { job: await this.prepRunner.approvePlan(command.jobId, command.plan) };

      case "cancel_prep":
        return { job: await this.prepRunner.cancel(command.jobId) };

      case "list_prep_jobs":
        return { jobs: await this.prepRunner.listJobs() };

      // MARK: Lessons (Phase 6)

      case "start_lesson":
        // Warm the chat's session now, so a question asked during the first unit is answered fast.
        await this.activateChatSession(command.sessionId);
        return { progress: await this.lessonPlayer.startLesson(command.sessionId, command.projectId, command.lessonId) };

      case "lesson_control": {
        // Pausing or stopping cuts the unit off where it is (what was heard comes with the next message, if any).
        // Moving to another unit supersedes it (presentLessonTurn).
        if (command.action === "pause" || command.action === "stop") {
          const playingLessonTurn = this.latestLessonTurnBySessionId.get(command.sessionId);
          if (playingLessonTurn) playingLessonTurn.isCancelled = true;
          if (command.action === "stop") this.latestLessonTurnBySessionId.delete(command.sessionId);
        }
        return { progress: await this.lessonPlayer.control(command.sessionId, command.action, command.unitIndex) };
      }

      case "lesson_turn_presented": {
        const lessonTurn = this.latestLessonTurnBySessionId.get(command.sessionId);
        if (lessonTurn?.turnId === command.turnId) lessonTurn.wasPresented = true;
        await this.lessonPlayer.turnPresented(command.sessionId, command.turnId);
        return {};
      }

      case "get_lesson_progress":
        return { progress: await this.lessonPlayer.getProgress(command.sessionId) };
    }
  }

  // MARK: Chat sessions

  /**
   * Makes `sessionId` the chat with the warm Claude Code process. Closes the
   * previous chat's process (after backing up its transcript) and pre-warms
   * the new one in the background so the first message is fast.
   *
   * `refreshContext`: also start the chat's session again (resuming the same
   * transcript) if its project's part of the prompt changed since it started
   * (instructions, materials, or the chat moved). Never while it's replying.
   */
  private activateChatSession(sessionId: string, options: { refreshContext?: boolean } = {}): Promise<CompanionChatSession> {
    const activation = this.chatActivationQueue.catch(() => {}).then(() => this.activateChatSessionNow(sessionId, options.refreshContext ?? false));
    this.chatActivationQueue = activation;
    return activation;
  }

  private async activateChatSessionNow(sessionId: string, refreshContext: boolean): Promise<CompanionChatSession> {
    const currentSessionOfThisChat = this.activeChatSession?.sessionId === sessionId ? this.activeChatSession : null;
    if (currentSessionOfThisChat && !refreshContext) return currentSessionOfThisChat;

    const sessionContext = await this.buildChatSessionContext(sessionId);
    if (currentSessionOfThisChat) {
      if (this.activeChatSessionContext?.contextKey === sessionContext.contextKey) return currentSessionOfThisChat;
      // Never cut a reply off for this, and never under a message that's about to start: its turn picks the change up.
      if (currentSessionOfThisChat.hasTurnInProgress) return currentSessionOfThisChat;
      console.error(`[bridge] starting ${sessionId.slice(0, 8)}'s Claude session again: its project's instructions or materials changed`);
    }

    if (this.activeChatSession) {
      const previousChatSession = this.activeChatSession;
      this.activeChatSession = null;
      this.activeChatSessionContext = null;
      previousChatSession.close();
      // A lesson playing in the chat the user left is paused where it is.
      if (previousChatSession.sessionId !== sessionId) this.cutOffLessonTurnQuietly(previousChatSession.sessionId);
      await this.backUpTranscriptQuietly(previousChatSession.sessionId);
    }

    // An ephemeral run (claudeSessionsAreEphemeral: audits only) never looks in, or copies into, Claude Code's transcripts.
    const transcriptAvailability = ephemeralClaudeSessions
      ? "no_transcript_exists"
      : await ensureTranscriptAvailableForResume(sessionId, await this.chatStore.transcriptBackupPath(sessionId));

    // The same chat starting again keeps its model; otherwise the project's default, or the app's choice.
    const modelAlias = currentSessionOfThisChat?.currentModelAlias ?? sessionContext.projectDefaultModel ?? this.selectedModelAlias;
    const chatSession: CompanionChatSession = scriptedClaudeSettings
      ? new ScriptedClaudeChatSession({ sessionId, modelAlias, systemPrompt: sessionContext.systemPrompt }, scriptedClaudeSettings)
      : new ClaudeChatSession({
          sessionId,
          modelAlias,
          startMode: transcriptAvailability === "no_transcript_exists" ? "create_with_preassigned_id" : "resume_existing",
          mcpServers: { cognify: createCompanionToolServer(this.makeToolContext(sessionId, sessionContext.projectId)) },
          systemPrompt: sessionContext.systemPrompt,
        });
    this.activeChatSession = chatSession;
    this.activeChatSessionContext = sessionContext;

    chatSession.warmUp().catch((error) => {
      console.error(`[bridge] pre-warm failed for ${sessionId}: ${String(error)}`);
    });
    // Edits in the project's linked folders since the last look show up in this chat's searches.
    if (sessionContext.projectId && !currentSessionOfThisChat) this.refreshLinkedFoldersInBackground(sessionContext.projectId);
    return chatSession;
  }

  /**
   * The chat's project (from where its folder is) and the persona with that
   * project's section, and the tutor's section when the chat holds a tutor
   * session (Phase 5; the key then changes too, so the session starts again
   * with it). Every other chat's prompt is exactly as before.
   */
  private async buildChatSessionContext(sessionId: string): Promise<ChatSessionContext> {
    const projectId = this.projectStore.projectIdForChatFolder(await this.chatStore.resolveChatFolderPath(sessionId));
    const isTutorChat = await this.tutorSessions.hasSession(sessionId).catch(() => false);
    const promptOptions = isTutorChat ? { tutorSession: true } : {};
    // The sign-in is part of the key: switching a chat between Terminal and API starts its session again.
    const keyPrefix = (isTutorChat ? "tutor session|" : "") + `sign-in ${claudeAuthenticationForChat(sessionId).mode}|`;
    if (projectId) {
      try {
        const [project, materials] = await Promise.all([this.projectStore.getProject(projectId), this.materialIndex.listMaterials(projectId)]);
        const projectContext: CompanionProjectContext = { name: project.name, instructions: project.instructions, materials };
        return {
          projectId,
          systemPrompt: buildCompanionSystemPrompt(projectContext, promptOptions),
          contextKey:
            keyPrefix +
            JSON.stringify([
              projectId,
              project.name,
              project.instructions,
              materials.map((material) => [material.materialId, material.title, material.kind, material.status === "failed"]),
            ]),
          projectDefaultModel: project.defaultModel,
        };
      } catch (error) {
        // The next message tries again (its context key will differ once the project reads).
        console.error(`[bridge] couldn't read project ${projectId} for chat ${sessionId.slice(0, 8)}; starting it without the project: ${String(error)}`);
      }
    }
    return { projectId: null, systemPrompt: buildCompanionSystemPrompt(null, promptOptions), contextKey: `${keyPrefix}no project`, projectDefaultModel: null };
  }

  /**
   * After a project's instructions or materials change, the active chat (if
   * it's in that project) starts its session again once things settle, so
   * its next reply knows. Skipped while a reply runs or a message waits: its
   * turn picks the change up itself.
   */
  private scheduleProjectContextRefresh(projectId: string): void {
    if (this.activeChatSessionContext?.projectId !== projectId) return;
    if (this.projectContextRefreshTimer) clearTimeout(this.projectContextRefreshTimer);
    this.projectContextRefreshTimer = setTimeout(() => {
      this.projectContextRefreshTimer = null;
      const sessionId = this.activeChatSession?.sessionId;
      if (!sessionId || (this.pendingUserMessageCountBySessionId.get(sessionId) ?? 0) > 0) return;
      this.activateChatSession(sessionId, { refreshContext: true }).catch((error) =>
        console.error(`[bridge] couldn't start ${sessionId.slice(0, 8)}'s session again: ${String(error)}`),
      );
    }, projectContextRefreshDelayMilliseconds);
    this.projectContextRefreshTimer.unref();
  }

  private changePendingUserMessageCount(sessionId: string, change: 1 | -1): void {
    const pendingCount = (this.pendingUserMessageCountBySessionId.get(sessionId) ?? 0) + change;
    if (pendingCount > 0) this.pendingUserMessageCountBySessionId.set(sessionId, pendingCount);
    else this.pendingUserMessageCountBySessionId.delete(sessionId);
  }

  // MARK: Turns

  /**
   * Starts a turn and replies immediately with its turnId. The reply text
   * streams afterwards as text_delta events, ending with turn_finished.
   */
  private async startTurn(request: UserTurnRequest): Promise<StartedTurn> {
    const { sessionId, messageText, inputMode, attachedScreenSets, aboutStepId, requestedTurnId, interruptedReplyHeardText, canvasState, liveCanvasScreenSet } = request;
    const chatSessionBeforeRefresh = await this.activateChatSession(sessionId);
    // Interrupt any reply still streaming before logging the new user message,
    // so messages.jsonl keeps the order user → (partial) reply → user.
    await chatSessionBeforeRefresh.interruptActiveTurn();
    await this.previousTurnBookkeeping;

    // The lesson unit this message cut off is paused at what the user heard
    // of it. One the previous reply asked for while this message waited
    // (Claude moved the lesson on) never played: it's paused at its start.
    const lessonTurnsCutOff = [request.lessonTurnCutOffOnArrival, this.takeLessonTurnCutOffByMessage(sessionId)].filter(
      (lessonTurn): lessonTurn is LessonTurnRecord => lessonTurn !== null,
    );
    for (const lessonTurn of lessonTurnsCutOff) {
      const heardCharacterCount =
        lessonTurn.turnState && interruptedReplyHeardText !== undefined ? heardCharacterCountInStreamedText(lessonTurn.turnState.streamedText, interruptedReplyHeardText) : 0;
      await this.reportLessonTurnCutOff(lessonTurn, heardCharacterCount);
    }
    // What they heard of a lesson unit is in the lesson's note; the general "you were cut off" note is for Claude's own replies.
    const interruptedReplyWasLessonTurn = lessonTurnsCutOff.some((lessonTurn) => lessonTurn.turnState !== null && !lessonTurn.wasPresented);

    // The project may have changed since the session started (instructions, materials, a move): start it again with the new prompt.
    const chatSession = await this.activateChatSession(sessionId, { refreshContext: true });

    // The app names the turn itself, so it can ignore late events from a
    // reply it already moved on from (see CompanionCoordinator).
    const turnId = requestedTurnId && requestedTurnId.length <= 80 ? requestedTurnId : `turn-${this.nextTurnNumber++}`;
    // Tutor chats: the student's action is applied now, after the previous
    // reply's hints and held sentences reached the engine (its bookkeeping,
    // awaited above), and before anything of this turn is saved.
    const tutorTurnPlan = await this.planTutorTurn(request, turnId);
    // A session's first turn (the app's tutor_continue) reads as the student saying "Let's start." (decision C5).
    const shownMessageText = tutorTurnPlan?.isFirstTurn && request.tutorAction?.kind === "continue" ? tutorFirstTurnDisplayText : messageText;
    // No brief (an ordinary chat, a finished session): the student's chosen language still travels, as a note.
    const languageNote = tutorTurnPlan?.brief ? null : this.standaloneLanguageNote(sessionId, inputMode);
    // Teach on the Board: boards made from now on fit the stage (and the window's again once a message comes without it).
    const isOnBoard = isBoardPresentation(request.presentation);
    await this.canvasStore.setPagePresetForNewBoards(sessionId, isOnBoard ? "stage" : "window").catch((error) => {
      console.error(`[canvas] couldn't set the board page for ${sessionId.slice(0, 8)}: ${String(error)}`);
    });
    const boardNote = isOnBoard
      ? boardLectureNote({ isTutorChat: tutorTurnPlan !== null || (await this.tutorSessions.hasSession(sessionId).catch(() => false)) })
      : null;
    const currentTurn = makeCurrentTurnState(sessionId, turnId, "user");
    currentTurn.tutorReply = tutorTurnPlan ? this.makeTutorReplyState(tutorTurnPlan) : null;
    this.currentTurn = currentTurn;

    const attachedScreenshots = await this.saveAttachedScreenSets(sessionId, attachedScreenSets);
    for (const attachedScreenshot of attachedScreenshots) currentTurn.screenshotsByNumber.set(attachedScreenshot.number, attachedScreenshot);
    // The live screen with the user's drawing on it: a screenshot of this turn, labelled as such.
    const liveCanvasScreenshot = liveCanvasScreenSet ? (await this.saveAttachedScreenSets(sessionId, [liveCanvasScreenSet]))[0] ?? null : null;
    if (liveCanvasScreenshot) currentTurn.screenshotsByNumber.set(liveCanvasScreenshot.number, liveCanvasScreenshot);
    const lessonNote = await this.lessonPlayer.describeLessonForClaude(sessionId).catch((error) => {
      console.error(`[lesson] couldn't describe the lesson for ${sessionId.slice(0, 8)}: ${String(error)}`);
      return null;
    });
    const userMessageContent = await this.makeUserMessageContent({
      sessionId,
      messageText: shownMessageText,
      inputMode,
      attachedScreenshots,
      aboutStepId,
      interruptedReplyHeardText: interruptedReplyWasLessonTurn ? undefined : interruptedReplyHeardText,
      canvasState,
      liveCanvasScreenshot,
      lessonNote,
      tutorBrief: tutorTurnPlan?.brief ?? languageNote,
      boardNote,
    });
    // Claude draws on the canvas the app has open now (reconciled just above), until its own markers say otherwise.
    currentTurn.drawingCanvas.number = await this.canvasStore.getActiveCanvasNumber(sessionId).catch(() => null);

    const chatAfterUserMessage = await this.chatStore.appendMessage(sessionId, {
      role: "user",
      text: shownMessageText,
      inputMode,
      ...(attachedScreenshots.length > 0 ? { screenshotNumbers: attachedScreenshots.map((screenshot) => screenshot.number) } : {}),
      timestamp: new Date().toISOString(),
    });
    writeOutgoingLine({ type: "event", event: "chat_updated", chat: chatAfterUserMessage });
    writeOutgoingLine({ type: "event", event: "turn_started", sessionId, turnId, source: "user" });

    // A prepared teach unit is this turn's reply (no Claude call); otherwise Claude replies.
    const preparedTeachUnit = tutorTurnPlan?.preparedTeachUnit ?? null;
    const replyOutcome = preparedTeachUnit
      ? this.playPreparedTeachUnit(currentTurn, preparedTeachUnit, inputMode)
      : chatSession.sendTurn({
          userMessageContent,
          inputMode,
          callbacks: {
            onTextDelta: (text) => this.feedReplyPieces(currentTurn, currentTurn.replyMarkerParser.feed(text)),
          },
        });
    this.previousTurnBookkeeping = replyOutcome
      .then(async (rawTurnOutcome) => {
        this.feedReplyPieces(currentTurn, currentTurn.replyMarkerParser.finish(), true);
        // Markers apply in the background, in order; finish them before the turn ends.
        await currentTurn.outputChain;
        await currentTurn.pendingGuideChanges;
        await this.finishTutorReply(currentTurn);
        // What was shown and spoken: the reply without its point markers.
        const turnOutcome = { ...rawTurnOutcome, fullText: currentTurn.streamedText };
        // Save even partial (interrupted) replies so the log matches what the
        // user heard, and errors so the chat shows the turn failed. A turn
        // interrupted before it said anything leaves nothing to save.
        if (turnOutcome.fullText.length > 0 || turnOutcome.completionStatus === "error") {
          const chatAfterReply = await this.chatStore.appendMessage(sessionId, {
            role: "assistant",
            text: turnOutcome.fullText,
            inputMode,
            completionStatus: turnOutcome.completionStatus,
            ...(currentTurn.takenScreenshotNumbers.length > 0
              ? { screenshotNumbers: currentTurn.takenScreenshotNumbers }
              : {}),
            ...(currentTurn.canvasNumbers.length > 0 ? { canvasNumbers: currentTurn.canvasNumbers } : {}),
            ...(preparedTeachUnit ? { lessonUnitId: preparedTeachUnit.unitId } : {}),
            timestamp: new Date().toISOString(),
          });
          writeOutgoingLine({ type: "event", event: "chat_updated", chat: chatAfterReply });
        }
        await this.backUpTranscriptQuietly(sessionId);
        await appendLatencyMeasurement(sessionId, turnOutcome.completionStatus, turnOutcome.latency);
        writeOutgoingLine({
          type: "event",
          event: "turn_finished",
          sessionId,
          turnId,
          completionStatus: turnOutcome.completionStatus,
          fullText: turnOutcome.fullText,
          errorMessage: turnOutcome.errorMessage,
          calledToolNames: turnOutcome.calledToolNames,
          latency: turnOutcome.latency,
        });
        await this.applyLessonMarkersOfReply(currentTurn, turnOutcome.completionStatus);
      })
      .catch((error) => {
        writeOutgoingLine({ type: "event", event: "bridge_error", message: `Turn ${turnId} failed: ${String(error)}` });
        // The app waits for turn_finished to leave its "thinking" state, so always send one.
        writeOutgoingLine({
          type: "event",
          event: "turn_finished",
          sessionId,
          turnId,
          completionStatus: "error",
          fullText: "",
          errorMessage: String(error),
          calledToolNames: [],
          latency: {
            resolvedModel: this.selectedModelAlias,
            modelAlias: this.selectedModelAlias,
            inputMode,
            sessionWasColdStarted: false,
            firstTokenMilliseconds: null,
            firstSentenceMilliseconds: null,
            totalMilliseconds: 0,
          },
        });
      });

    return {
      turnId,
      attachedScreenshotNumbers: attachedScreenshots.map((screenshot) => screenshot.number),
      tutorResult: tutorTurnPlan ? { tutor: tutorTurnPlan.tutor, feedback: tutorTurnPlan.feedback } : null,
    };
  }

  /**
   * A tutor chat's reply has ended: Claude's [[hint:n]] and the held
   * sentences go back to the engine, and the card this turn should have put
   * up goes out now if the reply never wrote its [[practice:id]] (cut off,
   * or forgotten). Before turn_finished, so the app ties it to this turn.
   */
  private async finishTutorReply(currentTurn: CurrentTurnState): Promise<void> {
    const tutorReply = currentTurn.tutorReply;
    if (!tutorReply) return;
    if (tutorReply.hintMarkers.malformed.length > 0) console.error(`[tutor] dropped malformed tutor markers: ${tutorReply.hintMarkers.malformed.join(" ")}`);
    try {
      const unshownCard = await this.tutorSessions.finishTurn(currentTurn.sessionId, {
        turnId: currentTurn.turnId,
        reportedHintLevel: tutorReply.hintMarkers.highestReportedHint,
        heldSentenceCount: tutorReply.heldCount,
        shownCardItemIds: tutorReply.shownCardItemIds,
        replyText: currentTurn.streamedText,
      });
      if (unshownCard) {
        console.error(`[tutor] the reply never put up ${unshownCard.itemId}'s card; showing it at the end`);
        writeOutgoingLine({ type: "event", event: "practice_item", sessionId: currentTurn.sessionId, turnId: currentTurn.turnId, card: unshownCard });
      }
    } catch (error) {
      console.error(`[tutor] couldn't finish ${currentTurn.turnId}'s tutor reply: ${String(error)}`);
    }
  }

  /**
   * After Claude's reply in a lesson chat: its [[lesson:…]] markers move the
   * lesson on (the next question, the next unit, carrying on). The player
   * presents the next unit itself (presentLessonTurn), after this reply's
   * turn_finished. A reply cut off by the user doesn't move the lesson (their
   * next message decides), but what they struggled with is still recorded.
   */
  private async applyLessonMarkersOfReply(currentTurn: CurrentTurnState, completionStatus: "completed" | "interrupted" | "error"): Promise<void> {
    const lessonMarkers = completionStatus === "completed" ? currentTurn.lessonMarkers : currentTurn.lessonMarkers.filter((marker) => marker.action === "struggle");
    if (lessonMarkers.length === 0) return;
    try {
      await this.lessonPlayer.applyLessonMarkers(currentTurn.sessionId, lessonMarkers);
    } catch (error) {
      console.error(`[lesson] couldn't apply ${lessonMarkers.map((marker) => marker.action).join(", ")} in ${currentTurn.sessionId.slice(0, 8)}: ${String(error)}`);
    }
  }

  // MARK: Lesson turns

  /**
   * The lesson player's presentLessonTurn: plays a prepared unit's text as a
   * lesson turn (turn_started with source "lesson"), through the same marker
   * pipeline as Claude's replies, and resolves with its turnId once it has
   * started. It waits its place behind any turn in progress (and interrupts a
   * reply Claude is still writing in this chat). Never awaited by the player
   * inside its own queue, so waiting here can't deadlock with a reply's
   * bookkeeping calling applyLessonMarkers.
   */
  private presentLessonTurn(lessonTurnRequest: LessonTurnRequest): Promise<string> {
    const { sessionId } = lessonTurnRequest;
    const lessonTurn: LessonTurnRecord = {
      sessionId,
      turnId: `lesson-${randomUUID()}`,
      unitId: lessonTurnRequest.unitId,
      isCancelled: false,
      hasReportedInterruption: false,
      wasPresented: false,
      turnState: null,
    };
    // A newer unit (next, jump, the next question) supersedes the one playing. The player has moved on, so it isn't reported.
    const supersededLessonTurn = this.latestLessonTurnBySessionId.get(sessionId);
    if (supersededLessonTurn) supersededLessonTurn.isCancelled = true;
    this.latestLessonTurnBySessionId.set(sessionId, lessonTurn);

    if ((this.pendingUserMessageCountBySessionId.get(sessionId) ?? 0) > 0) {
      // A message of theirs is waiting to start: it comes first, and this unit never plays (startTurn reports it, paused at its start).
      lessonTurn.isCancelled = true;
      console.error(`[lesson] ${sessionId.slice(0, 8)}: unit ${lessonTurnRequest.unitId} held back, a message of the user's comes first`);
      return Promise.resolve(lessonTurn.turnId);
    }
    const lessonTurnStart = this.turnStartQueue.catch(() => {}).then(() => this.startLessonTurn(lessonTurn, lessonTurnRequest.text));
    this.turnStartQueue = lessonTurnStart;
    return lessonTurnStart.then(() => lessonTurn.turnId);
  }

  private async startLessonTurn(lessonTurn: LessonTurnRecord, lessonText: string): Promise<void> {
    const { sessionId, turnId } = lessonTurn;
    if (lessonTurn.isCancelled) return;
    // Claude may still be answering in this chat (they pressed Next mid-reply): the unit supersedes it, like a new message.
    if (this.activeChatSession?.sessionId === sessionId) await this.activeChatSession.interruptActiveTurn();
    await this.previousTurnBookkeeping;
    if (lessonTurn.isCancelled) return;

    const currentTurn = makeCurrentTurnState(sessionId, turnId, "lesson");
    currentTurn.drawingCanvas.number = await this.canvasStore.getActiveCanvasNumber(sessionId).catch(() => null);
    lessonTurn.turnState = currentTurn;
    this.currentTurn = currentTurn;
    writeOutgoingLine({ type: "event", event: "turn_started", sessionId, turnId, source: "lesson" });

    this.previousTurnBookkeeping = this.streamLessonTurn(lessonTurn, currentTurn, lessonText).catch((error) => {
      writeOutgoingLine({ type: "event", event: "bridge_error", message: `Lesson turn ${turnId} failed: ${String(error)}` });
      writeOutgoingLine({
        type: "event",
        event: "turn_finished",
        sessionId,
        turnId,
        completionStatus: "error",
        fullText: currentTurn.streamedText,
        errorMessage: String(error),
        calledToolNames: [],
        latency: this.makeLessonTurnLatency(0, null),
      });
    });
  }

  /**
   * Streams a lesson turn's text one sentence (and the markers after it) at
   * a time, like a reply: the voice speaks it as it arrives, and each drawing
   * goes out at its place in the text, so the app draws it when the voice
   * gets there. Saved to messages.jsonl as a voice reply that records its unit.
   */
  private async streamLessonTurn(lessonTurn: LessonTurnRecord, currentTurn: CurrentTurnState, lessonText: string): Promise<void> {
    const { sessionId, turnId } = currentTurn;
    const startedAtMilliseconds = Date.now();
    let firstTextMilliseconds: number | null = null;
    for (const lessonTextDelta of lessonTextDeltas(lessonText)) {
      if (lessonTurn.isCancelled) break;
      for (const piece of currentTurn.replyMarkerParser.feed(lessonTextDelta)) this.enqueueReplyStreamPiece(currentTurn, piece);
      await currentTurn.outputChain;
      if (firstTextMilliseconds === null && currentTurn.streamedText.length > 0) firstTextMilliseconds = Date.now() - startedAtMilliseconds;
      // Lets a cancel_turn that arrived meanwhile stop the rest.
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (!lessonTurn.isCancelled) {
      for (const piece of currentTurn.replyMarkerParser.finish()) this.enqueueReplyStreamPiece(currentTurn, piece);
    }
    await currentTurn.outputChain;
    await currentTurn.pendingGuideChanges;

    const completionStatus = lessonTurn.isCancelled ? "interrupted" : "completed";
    const fullText = currentTurn.streamedText;
    if (fullText.length > 0) {
      const chatAfterLessonTurn = await this.chatStore.appendMessage(sessionId, {
        role: "assistant",
        text: fullText,
        inputMode: "voice",
        completionStatus,
        ...(currentTurn.canvasNumbers.length > 0 ? { canvasNumbers: currentTurn.canvasNumbers } : {}),
        lessonUnitId: lessonTurn.unitId,
        timestamp: new Date().toISOString(),
      });
      writeOutgoingLine({ type: "event", event: "chat_updated", chat: chatAfterLessonTurn });
    }
    writeOutgoingLine({
      type: "event",
      event: "turn_finished",
      sessionId,
      turnId,
      completionStatus,
      fullText,
      calledToolNames: [],
      latency: this.makeLessonTurnLatency(Date.now() - startedAtMilliseconds, firstTextMilliseconds),
    });
  }

  /** A lesson turn involves no model; its "latency" is how long the bridge took to stream it. */
  private makeLessonTurnLatency(totalMilliseconds: number, firstTextMilliseconds: number | null): TurnLatencyMeasurement {
    return {
      resolvedModel: "lesson",
      modelAlias: this.activeChatSession?.currentModelAlias ?? this.selectedModelAlias,
      inputMode: "voice",
      sessionWasColdStarted: false,
      firstTokenMilliseconds: firstTextMilliseconds,
      firstSentenceMilliseconds: firstTextMilliseconds,
      totalMilliseconds,
    };
  }

  /** The chat's newest lesson turn, cut off by a message of the user's (taken out: what follows is their conversation). */
  private takeLessonTurnCutOffByMessage(sessionId: string): LessonTurnRecord | null {
    const lessonTurn = this.latestLessonTurnBySessionId.get(sessionId);
    if (!lessonTurn) return null;
    this.latestLessonTurnBySessionId.delete(sessionId);
    lessonTurn.isCancelled = true;
    return lessonTurn.wasPresented ? null : lessonTurn;
  }

  /**
   * Tells the player a lesson turn was cut off before the app finished
   * presenting it, with how much of its text was heard. A cancel reports 0
   * (the app doesn't say), and the message right after reports what the
   * user actually heard; the player keeps the larger.
   */
  private async reportLessonTurnCutOff(lessonTurn: LessonTurnRecord, heardCharacterCount: number): Promise<void> {
    if (lessonTurn.wasPresented) return;
    if (lessonTurn.hasReportedInterruption && heardCharacterCount <= 0) return;
    lessonTurn.hasReportedInterruption = true;
    try {
      await this.lessonPlayer.turnInterrupted(lessonTurn.sessionId, lessonTurn.turnId, heardCharacterCount);
    } catch (error) {
      console.error(`[lesson] couldn't pause ${lessonTurn.sessionId.slice(0, 8)}'s lesson: ${String(error)}`);
    }
  }

  /** The user left the chat (or it moved): a lesson unit playing there is paused where it was. */
  private cutOffLessonTurnQuietly(sessionId: string): void {
    const lessonTurn = this.latestLessonTurnBySessionId.get(sessionId);
    if (!lessonTurn) return;
    lessonTurn.isCancelled = true;
    void this.reportLessonTurnCutOff(lessonTurn, 0);
  }

  // MARK: Projects

  private async updateProject(
    projectId: string,
    changes: { name?: string; instructions?: string; defaultModel?: CompanionModelAlias | null },
  ) {
    const projectBeforeChange = await this.projectStore.getProject(projectId);
    const isRename = changes.name !== undefined && changes.name.trim() !== projectBeforeChange.name;
    // A rename moves the folder the active chat writes into: let a reply being saved there finish first.
    if (isRename && this.activeChatSessionContext?.projectId === projectId) await this.previousTurnBookkeeping;
    const project = await this.projectStore.updateProject(projectId, changes);
    writeOutgoingLine({ type: "event", event: "project_updated", project });

    if (project.folderPath !== projectBeforeChange.folderPath) {
      // Its chats moved with it: their rows need the new folder paths (thumbnails).
      for (const chat of (await this.chatStore.listChats()).filter((candidate) => candidate.projectId === projectId)) {
        writeOutgoingLine({ type: "event", event: "chat_updated", chat });
      }
    }
    // A new default model applies to the project's chat that's open now.
    if (changes.defaultModel && this.activeChatSessionContext?.projectId === projectId && this.activeChatSession) {
      await this.activeChatSession.setModel(changes.defaultModel);
    }
    this.scheduleProjectContextRefresh(projectId);
    return { project };
  }

  /**
   * Moves a chat into a project (or out of every project: null). Nothing may
   * write into its folder while it moves, so the chat's Claude session closes
   * first (a reply in progress ends and is saved). If it was the open chat,
   * its session starts again with the new project's prompt and tools,
   * resuming the same transcript. Runs in the turn queue, so no message
   * starts during the move.
   */
  private async moveChat(sessionId: string, destinationProjectId: string | null) {
    const chatBeforeMove = await this.chatStore.getChatSummary(sessionId);
    if (chatBeforeMove.projectId === destinationProjectId) return { chat: chatBeforeMove };
    const destinationChatsDirectory = destinationProjectId ? await this.projectStore.projectChatsDirectory(destinationProjectId) : chatsRootDirectory;

    this.cutOffLessonTurnQuietly(sessionId);
    const chatWasOpen = await this.closeChatSessionIfActive(sessionId);
    await this.previousTurnBookkeeping;
    const movedChat = await this.chatStore.moveChat(sessionId, destinationChatsDirectory);
    console.error(`[bridge] moved chat ${sessionId.slice(0, 8)} ${destinationProjectId ? `into project ${destinationProjectId.slice(0, 8)}` : "out of its project"}`);

    // A lesson plays in a chat of its own project.
    const lessonProgress = await this.lessonPlayer.getProgress(sessionId).catch(() => null);
    if (lessonProgress && lessonProgress.projectId !== destinationProjectId) {
      await this.lessonPlayer.control(sessionId, "stop").catch((error) => console.error(`[lesson] couldn't stop the moved chat's lesson: ${String(error)}`));
    }

    writeOutgoingLine({ type: "event", event: "chat_updated", chat: movedChat });
    this.emitProjectUpdatedSoon(chatBeforeMove.projectId);
    this.emitProjectUpdatedSoon(destinationProjectId);
    if (chatWasOpen) await this.activateChatSession(sessionId);
    return { chat: movedChat };
  }

  /** Closes the chat's Claude session if it's the active one (its transcript backed up); true when it was. */
  private closeChatSessionIfActive(sessionId: string): Promise<boolean> {
    const closing = this.chatActivationQueue.catch(() => {}).then(async () => {
      if (this.activeChatSession?.sessionId !== sessionId) return false;
      const closingChatSession = this.activeChatSession;
      this.activeChatSession = null;
      this.activeChatSessionContext = null;
      closingChatSession.close();
      await this.backUpTranscriptQuietly(sessionId);
      return true;
    });
    this.chatActivationQueue = closing;
    return closing;
  }

  /** Counts on the project's row changed (a material or chat came or went, a lesson was queued or finished). */
  private emitProjectUpdatedSoon(projectId: string | null): void {
    if (!projectId || this.projectUpdateTimerByProjectId.has(projectId)) return;
    const timer = setTimeout(() => {
      this.projectUpdateTimerByProjectId.delete(projectId);
      this.projectStore.getProject(projectId).then(
        (project) => writeOutgoingLine({ type: "event", event: "project_updated", project }),
        (error) => console.error(`[bridge] project_updated for ${projectId.slice(0, 8)} failed: ${String(error)}`),
      );
    }, projectUpdateCoalescingMilliseconds);
    timer.unref();
    this.projectUpdateTimerByProjectId.set(projectId, timer);
  }

  private handleMaterialUpdated(projectId: string, material: StoredMaterial): void {
    writeOutgoingLine({ type: "event", event: "material_updated", projectId, material });
    this.scheduleProjectContextRefresh(projectId);
  }

  /** A material left the project (removed, or its linked file was deleted): there's no event of its own, so the project's counts tell the app. */
  private handleMaterialRemoved(projectId: string): void {
    this.emitProjectUpdatedSoon(projectId);
    this.scheduleProjectContextRefresh(projectId);
  }

  private refreshLinkedFoldersInBackground(projectId: string): void {
    this.materialIndex
      .refreshLinkedFolders(projectId)
      .catch((error) => console.error(`[materials] refreshing ${projectId.slice(0, 8)}'s linked folders failed: ${String(error)}`));
  }

  private handlePrepJobUpdated(job: PrepJob): void {
    writeOutgoingLine({ type: "event", event: "prep_updated", job });
    const previousStatus = this.lastSeenPrepStatusByJobId.get(job.jobId);
    this.lastSeenPrepStatusByJobId.set(job.jobId, job.status);
    // A new lesson folder, or one becoming ready: the project's lesson count and its time change.
    if (previousStatus === undefined || (previousStatus !== job.status && (job.status === "ready" || job.status === "failed" || job.status === "cancelled"))) {
      this.emitProjectUpdatedSoon(job.projectId);
    }
  }

  /** queue_prep: Claude queued a lesson from a project chat ("before tomorrow, prepare X"). */
  private async queuePrepForClaude(projectId: string, prepRequest: ClaudePrepRequest): Promise<{ job: PrepJob; prepsAhead: number }> {
    const job = await this.prepRunner.startPrep({
      projectId,
      taskType: prepRequest.taskType,
      request: prepRequest.request,
      focus: prepRequest.focus,
      materialIds: null,
      verifyPlan: false,
      queuedBy: "claude",
    });
    const jobs = await this.prepRunner.listJobs();
    const jobPosition = jobs.findIndex((listedJob) => listedJob.jobId === job.jobId);
    const prepsAhead = jobs
      .slice(0, Math.max(0, jobPosition))
      .filter((listedJob) => listedJob.status === "queued" || listedJob.status === "planning" || listedJob.status === "preparing").length;
    return { job, prepsAhead };
  }

  // MARK: Screenshots

  /** What the cognify tools need, bound to one chat (and its project, for the materials tools and queue_prep). */
  private makeToolContext(sessionId: string, projectId: string | null): CompanionToolContext {
    return {
      sessionId,
      screenshotStore: this.screenshotStore,
      captureAndSaveScreenshot: async () => {
        // The turn that asked: if it's cancelled before the capture comes
        // back, the screenshot still joins the chat but not the next turn.
        const requestingTurn = this.currentTurn?.sessionId === sessionId ? this.currentTurn : null;
        const capturedScreenSet = await this.requestScreenCaptureFromApp(sessionId);
        const screenshot = await this.saveScreenshot(sessionId, capturedScreenSet, "claude");
        if (requestingTurn && this.currentTurn === requestingTurn) {
          requestingTurn.screenshotsByNumber.set(screenshot.number, screenshot);
          requestingTurn.takenScreenshotNumbers.push(screenshot.number);
        }
        return screenshot;
      },
      ...(projectId
        ? {
            project: {
              projectId,
              materialIndex: this.materialIndex,
              queuePrep: (prepRequest: ClaudePrepRequest) => this.queuePrepForClaude(projectId, prepRequest),
            },
          }
        : {}),
    };
  }

  // MARK: Guide

  private emitGuideUpdated(sessionId: string, guideChange: GuideChange, changedBy: "claude" | "user"): void {
    writeOutgoingLine({
      type: "event",
      event: "guide_updated",
      sessionId,
      guide: guideChange.guide,
      changedBy,
      changedStepIds: guideChange.changedStepIds,
    });
  }

  /** Runs a user's guide command; replies with the guide and tells every view. */
  private async applyUserGuideChange(sessionId: string, guideChangePromise: Promise<GuideChange | null>) {
    const guideChange = await guideChangePromise;
    if (guideChange) this.emitGuideUpdated(sessionId, guideChange, "user");
    return { guide: guideChange ? guideChange.guide : await this.guideStore.getGuide(sessionId) };
  }

  // MARK: Pointing

  /** Pieces go out strictly in order, each after the one before it has been handled. */
  private enqueueReplyStreamPiece(currentTurn: CurrentTurnState, piece: ReplyStreamPiece): void {
    currentTurn.outputChain = currentTurn.outputChain
      .then(() => this.handleReplyStreamPiece(currentTurn, piece))
      .catch((error) => console.error(`[bridge] reply piece failed: ${String(error)}`));
  }

  /**
   * Reply text goes out as text_delta. A point marker becomes a point_at
   * event at that place in the text; a guide marker changes the chat's guide;
   * a canvas or draw marker changes the drawing (and its event goes out
   * before any text after it); a lesson marker is kept for the lesson player.
   */
  private async handleReplyStreamPiece(currentTurn: CurrentTurnState, piece: ReplyStreamPiece): Promise<void> {
    const { sessionId, turnId } = currentTurn;
    if (piece.kind === "text") {
      // Text around a removed marker: "go. [[marker]] Then" would leave two
      // spaces, and markers on their own lines a stack of blank lines.
      // (lessons/lessonNarration.ts's spokenTextOf mirrors this tidying exactly.)
      let text = piece.text;
      if (currentTurn.previousPieceWasMarker) {
        if (/\s$/.test(currentTurn.streamedText)) text = text.replace(/^ +/, "");
        if (/\n\n$/.test(currentTurn.streamedText) || currentTurn.streamedText.length === 0) text = text.replace(/^\s+/, "");
        else if (/\n$/.test(currentTurn.streamedText)) text = text.replace(/^\s*\n/, "\n").replace(/^\n\s+/, "\n");
      }
      currentTurn.previousPieceWasMarker = false;
      if (text.length === 0) return;
      currentTurn.streamedText += text;
      writeOutgoingLine({ type: "event", event: "text_delta", sessionId, turnId, text });
      return;
    }
    currentTurn.previousPieceWasMarker = true;
    if (piece.name === "canvas" || piece.name === "draw") {
      await this.applyCanvasMarker(currentTurn, piece.raw, piece.name);
      return;
    }
    if (piece.name === "practice" || piece.name === "hint") return this.applyTutorMarker(currentTurn, piece.name, piece.raw);
    if (piece.name === "lesson") {
      // Only Claude moves a lesson on; a prepared unit's text never does.
      if (currentTurn.source === "lesson") return void console.error(`[lesson] ignored a lesson marker in a lesson's own text: ${piece.raw}`);
      const lessonMarker = parseLessonMarker(piece.raw);
      if (!lessonMarker) return void console.error(`[lesson] dropped a malformed marker: ${piece.raw}`);
      currentTurn.lessonMarkers.push(lessonMarker);
      return;
    }
    if (piece.name === "guide" || piece.name === "step") {
      const guideMarker = parseGuideMarker(piece.raw);
      if (!guideMarker) {
        console.error(`[guide] dropped a malformed marker: ${piece.raw}`);
        return;
      }
      currentTurn.pendingGuideChanges = currentTurn.pendingGuideChanges
        .then(() => this.guideStore.applyClaudeMarker(sessionId, guideMarker))
        .then((guideChange) => {
          if (guideChange) this.emitGuideUpdated(sessionId, guideChange, "claude");
        })
        .catch((error) => console.error(`[guide] couldn't apply ${piece.raw}: ${String(error)}`));
      return;
    }

    const pointMarker = parsePointMarker(piece.raw);
    if (!pointMarker) {
      console.error(`[point] dropped a malformed marker: ${piece.raw}`);
      return;
    }
    const { screenshotNumber, displayNumber, imageX, imageY, label } = pointMarker;
    const dropPoint = (reason: string) => console.error(`[point] dropped "${label}": ${reason}`);
    if (currentTurn.streamedTextLengthAtLastPoint !== null) {
      const wordsSinceLastPoint = currentTurn.streamedText
        .slice(currentTurn.streamedTextLengthAtLastPoint)
        .split(/\s+/)
        .filter(Boolean).length;
      if (wordsSinceLastPoint < minimumWordsBetweenPoints) return dropPoint("came right after the previous point");
    }
    const screenshot = currentTurn.screenshotsByNumber.get(screenshotNumber);
    if (!screenshot) return dropPoint(`screenshot ${screenshotNumber} isn't from this turn`);
    const display = screenshot.displays[displayNumber - 1];
    if (!display) return dropPoint(`screenshot ${screenshotNumber} has no display ${displayNumber}`);
    if (imageX < 0 || imageY < 0 || imageX > display.pixelWidth || imageY > display.pixelHeight) {
      return dropPoint(`(${imageX}, ${imageY}) is outside the ${display.pixelWidth}×${display.pixelHeight} image`);
    }

    // Image pixels (top-left origin) → AppKit global points (bottom-left origin).
    const globalX = display.frame.x + (imageX / display.pixelWidth) * display.frame.width;
    const globalY = display.frame.y + display.frame.height - (imageY / display.pixelHeight) * display.frame.height;
    currentTurn.streamedTextLengthAtLastPoint = currentTurn.streamedText.length;
    writeOutgoingLine({
      type: "event",
      event: "point_at",
      sessionId,
      turnId,
      screenshotNumber,
      x: globalX,
      y: globalY,
      displayFrame: display.frame,
      label,
    });
  }

  // MARK: Tutor markers

  /**
   * [[practice:id]] puts the engine's card up here in the reply (practice_item
   * at this place in the text, so the app shows it when the voice gets
   * there); only the card the engine chose this turn, or the one already
   * open, is honoured. [[hint:n]] is kept for the engine (finishTutorReply).
   * Outside a tutor chat both are dropped, logged.
   */
  private applyTutorMarker(currentTurn: CurrentTurnState, markerName: "practice" | "hint", rawMarker: string): void {
    const tutorReply = currentTurn.tutorReply;
    if (!tutorReply) return void console.error(`[tutor] dropped a tutor marker outside a tutor session: ${rawMarker}`);
    if (markerName === "hint") {
      const hintMarker = parseHintMarker(rawMarker);
      tutorReply.hintMarkers.add("hint", rawMarker);
      if (hintMarker) console.error(`[tutor] ${currentTurn.turnId} reported hint level ${hintMarker.level}`);
      return;
    }
    const practiceMarker = parsePracticeMarker(rawMarker);
    if (!practiceMarker) return void console.error(`[tutor] dropped a malformed marker: ${rawMarker}`);
    const check = checkPracticeMarker(practiceMarker, tutorReply.plan.expectedCard);
    if (!check.accepted) return void console.error(`[tutor] refused ${rawMarker}: ${check.reason === "other-item" ? "not the engine's problem" : "no card this turn"}`);
    if (tutorReply.shownCardItemIds.includes(check.itemId)) return;
    const card = this.tutorSessions.cardFor(currentTurn.sessionId, check.itemId);
    if (!card) return void console.error(`[tutor] no card for ${check.itemId} (the problem isn't open)`);
    tutorReply.shownCardItemIds.push(check.itemId);
    writeOutgoingLine({ type: "event", event: "practice_item", sessionId: currentTurn.sessionId, turnId: currentTurn.turnId, card });
  }

  // MARK: Canvas

  private makeCanvasTurnContext(currentTurn: CurrentTurnState): CanvasTurnContext {
    return {
      thisTurnScreenshots: currentTurn.screenshotsByNumber,
      findScreenshot: (screenshotNumber) => this.screenshotStore.getScreenshot(currentTurn.sessionId, screenshotNumber),
      screenshotImagePath: (screenshot, displayNumber) => this.screenshotStore.imageFilePath(currentTurn.sessionId, screenshot.number, displayNumber),
      drawingCanvas: currentTurn.drawingCanvas,
    };
  }

  private async applyCanvasMarker(currentTurn: CurrentTurnState, rawMarker: string, markerName: "canvas" | "draw"): Promise<void> {
    const { sessionId, turnId } = currentTurn;
    let outcome: CanvasMarkerOutcome;
    try {
      if (markerName === "canvas") {
        const canvasMarker = parseCanvasMarker(rawMarker);
        if (!canvasMarker) return void console.error(`[canvas] dropped a malformed marker: ${rawMarker}`);
        outcome = await this.canvasStore.applyCanvasMarker(sessionId, canvasMarker, this.makeCanvasTurnContext(currentTurn));
      } else {
        const drawMarker = parseDrawMarker(rawMarker);
        if (!drawMarker) return void console.error(`[canvas] dropped a malformed marker: ${rawMarker}`);
        outcome = await this.canvasStore.applyDrawMarker(sessionId, drawMarker, this.makeCanvasTurnContext(currentTurn));
      }
    } catch (error) {
      return void console.error(`[canvas] couldn't apply ${rawMarker}: ${String(error)}`);
    }
    const touchedCanvasNumber = outcome.kind === "opened" ? outcome.canvas.number : outcome.kind === "changed" || outcome.kind === "closed" ? outcome.canvasNumber : null;
    if (touchedCanvasNumber !== null && !currentTurn.canvasNumbers.includes(touchedCanvasNumber)) currentTurn.canvasNumbers.push(touchedCanvasNumber);
    switch (outcome.kind) {
      case "ignored":
        console.error(`[canvas] ignored ${rawMarker}: ${outcome.reason}`);
        return;
      case "opened":
        writeOutgoingLine({ type: "event", event: "canvas_opened", sessionId, turnId, canvas: outcome.canvas, scene: outcome.scene, skeletons: outcome.skeletons, userChangesThrough: outcome.userChangesThrough });
        return;
      case "changed":
        writeOutgoingLine({
          type: "event",
          event: "canvas_changed",
          sessionId,
          turnId,
          canvasNumber: outcome.canvasNumber,
          skeletons: outcome.skeletons,
          revealIds: outcome.revealIds,
          userChangesThrough: outcome.userChangesThrough,
        });
        return;
      case "closed":
        writeOutgoingLine({ type: "event", event: "canvas_closed", sessionId, turnId, canvasNumber: outcome.canvasNumber });
        return;
    }
  }

  /** Asks the app to capture every display; resolves with the staged images. */
  private requestScreenCaptureFromApp(sessionId: string): Promise<CapturedScreenSet> {
    const captureRequestId = randomUUID();
    return new Promise<CapturedScreenSet>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingScreenCapturesByRequestId.delete(captureRequestId);
        reject(new Error("The app didn't answer the screenshot request in time"));
      }, screenCaptureTimeoutMilliseconds);
      this.pendingScreenCapturesByRequestId.set(captureRequestId, { resolve, reject, timeout });
      writeOutgoingLine({ type: "event", event: "capture_screens_requested", sessionId, captureRequestId });
    });
  }

  private async sendChatUpdate(sessionId: string): Promise<void> {
    try {
      writeOutgoingLine({ type: "event", event: "chat_updated", chat: await this.chatStore.getChatSummary(sessionId) });
    } catch (error) {
      console.error(`[bridge] chat update for ${sessionId} failed: ${String(error)}`);
    }
  }

  private async saveScreenshot(
    sessionId: string,
    capturedScreenSet: CapturedScreenSet,
    source: StoredScreenshot["source"],
  ): Promise<StoredScreenshot> {
    const { screenshot, folderPath } = await this.screenshotStore.saveScreenSet(sessionId, capturedScreenSet, source);
    writeOutgoingLine({ type: "event", event: "screenshot_saved", sessionId, screenshot, folderPath });
    void this.sendChatUpdate(sessionId); // the row's thumbnail is now this screenshot
    void this.nameScreenshotInBackground(sessionId, screenshot.number);
    return screenshot;
  }

  /** Screenshot-chord captures (fn+S, or Right Option+S). One that can't be saved is skipped rather than blocking the message. */
  private async saveAttachedScreenSets(sessionId: string, attachedScreenSets: CapturedScreenSet[]): Promise<StoredScreenshot[]> {
    const savedScreenshots: StoredScreenshot[] = [];
    for (const attachedScreenSet of attachedScreenSets) {
      try {
        savedScreenshots.push(await this.saveScreenshot(sessionId, attachedScreenSet, "manual"));
      } catch (error) {
        console.error(`[screenshots] could not save an attached capture: ${String(error)}`);
      }
    }
    return savedScreenshots;
  }

  /**
   * The text with its [voice]/[typed] marker and the app's metadata notes
   * (the guide, the canvas, an interrupted reply, a playing lesson),
   * followed by any attached screenshots' images.
   */
  private async makeUserMessageContent(params: {
    sessionId: string;
    messageText: string;
    inputMode: TurnInputMode;
    attachedScreenshots: StoredScreenshot[];
    aboutStepId?: string;
    interruptedReplyHeardText?: string;
    canvasState?: AppCanvasState;
    liveCanvasScreenshot: StoredScreenshot | null;
    /** describeLessonForClaude's note (null: no lesson playing in this chat). */
    lessonNote: string | null;
    /** The tutor engine's brief for this turn, or the student's chosen language as a note (null: nothing to say). */
    tutorBrief?: string | null;
    /** Teach on the Board's note (boardLectureNote.ts), last; null off the board. */
    boardNote?: string | null;
  }): Promise<UserMessageContent> {
    const { sessionId, messageText, inputMode, attachedScreenshots, aboutStepId, interruptedReplyHeardText, canvasState, liveCanvasScreenshot, lessonNote, tutorBrief, boardNote } = params;
    // The guide as it is now (with the user's ticks and edits) travels with
    // every message, so Claude never works from the version it first wrote.
    const guide = await this.guideStore.getGuide(sessionId);
    const aboutStep = aboutStepId ? guide?.steps.find((step) => step.id === aboutStepId) : undefined;
    const messageTextForClaude = aboutStep
      ? `${messageText}\n\n(Asked from the Quick Step Guide about step ${aboutStep.id}: "${aboutStep.text}". Metadata from the app.)`
      : messageText;
    const guideContext = guide ? `\n\n${describeGuideForClaude(guide)}` : "";

    // The open canvas as it is now (what was drawn, the user's own drawings),
    // and a picture of it when the user changed it.
    const canvasReconcile = await this.canvasStore
      .reconcileHiddenElements(sessionId, canvasState ?? null)
      .catch((): CanvasReconcileResult => ({ hiddenDescriptions: [], neverShownCanvases: [] }));
    const activeCanvas = await this.canvasStore.getActiveCanvas(sessionId).catch(() => null);
    // (Live canvases: the screenshot with the drawing on it is the picture.)
    const canvasSnapshot = activeCanvas?.canvas.changedByUserSinceClaudeLooked && activeCanvas.canvas.background.kind !== "live"
      ? await this.canvasStore.readSnapshot(sessionId, activeCanvas.canvas.number)
      : null;
    const latestScreenshot = (await this.screenshotStore.listScreenshots(sessionId).catch(() => [])).at(-1) ?? null;
    const canvasNotes: string[] = [];
    if (activeCanvas) {
      canvasNotes.push(
        this.canvasStore.describeForClaude(activeCanvas.canvas, activeCanvas.scene, canvasReconcile.hiddenDescriptions, {
          hasPicture: activeCanvas.canvas.background.kind === "live" ? liveCanvasScreenshot !== null : canvasSnapshot !== null,
          latestScreenshot: liveCanvasScreenshot ?? latestScreenshot,
        }),
      );
    }
    for (const neverShown of canvasReconcile.neverShownCanvases) {
      const { number, title } = neverShown;
      canvasNotes.push(
        neverShown.isNew
          ? `(Canvas ${number} "${title}" never appeared: the voice was cut off before it opened. To show it, write [[canvas:open ${number}]] and its markers again. Metadata from the app.)`
          : `(What you drew on canvas ${number} "${title}" in your last reply never appeared: the voice was cut off before you opened it. Not drawn: ${neverShown.hiddenDescriptions.join(", ")}. To show it, write [[canvas:open ${number}]] and those markers again. Metadata from the app.)`,
      );
    }
    const otherCanvases = (await this.canvasStore.listCanvasTitles(sessionId).catch(() => [])).filter((canvas) => canvas.number !== activeCanvas?.canvas.number);
    if (otherCanvases.length > 0 && (activeCanvas || canvasReconcile.neverShownCanvases.length > 0)) {
      canvasNotes.push(`(Other canvases in this chat: ${otherCanvases.slice(-8).map((canvas) => `${canvas.number} "${canvas.title}"`).join(", ")}; [[canvas:open N]] brings one back.)`);
    }
    const canvasContext = canvasNotes.length > 0 ? `\n\n${canvasNotes.join("\n")}` : "";
    if (activeCanvas) await this.canvasStore.markSeenByClaude(sessionId, activeCanvas.canvas.number).catch(() => {});

    // The user pressed the talk key while Claude was speaking.
    const interruptionContext = interruptedReplyHeardText !== undefined
      ? `\n\n(The user cut your previous spoken reply off with the talk key${interruptedReplyHeardText.trim() ? `; they had heard up to: "${interruptedReplyHeardText.trim().slice(-400)}"` : " before hearing any of it"}. Answer what they asked first. Then end with one short line offering to pick up where you stopped, naming what's left ("want me to finish the handshake?"): this is the one time you end on an offer. Metadata from the app.)`
      : "";
    // A lesson playing in this chat: where they are, what they heard, and what to do (lessonPlayer.ts composeLessonNote).
    const lessonContext = lessonNote ? `\n\n${lessonNote}` : "";
    // A tutor session's turn brief (tutor/turnBrief.ts), the same way as the lesson's note.
    const tutorContext = tutorBrief ? `\n\n${tutorBrief}` : "";
    // Teach on the Board: how long to teach and how to use the board, after the brief (whose step still rules).
    const boardContext = boardNote ? `\n\n${boardNote}` : "";
    const markedMessageText =
      formatUserMessageWithInputMode(messageTextForClaude, inputMode) + guideContext + canvasContext + interruptionContext + lessonContext + tutorContext + boardContext;
    if (liveCanvasScreenshot) {
      const contentBlocks: Array<Record<string, unknown>> = [{ type: "text", text: markedMessageText }];
      await this.appendScreenshotBlocks(contentBlocks, sessionId, attachedScreenshots, "attached by the user");
      contentBlocks.push({ type: "text", text: `(Screenshot ${liveCanvasScreenshot.number}, taken just now, shows the screen with the user's drawing on it.)` });
      await this.appendScreenshotBlocks(contentBlocks, sessionId, [liveCanvasScreenshot], "the user's drawing on their screen");
      return contentBlocks;
    }
    if (attachedScreenshots.length === 0 && !canvasSnapshot) return markedMessageText;
    if (attachedScreenshots.length === 0 && canvasSnapshot) {
      return [
        { type: "text", text: markedMessageText },
        { type: "text", text: `(Canvas ${activeCanvas!.canvas.number} as it is now, with the user's changes:)` },
        { type: "image", source: { type: "base64", media_type: "image/png", data: canvasSnapshot } },
      ];
    }

    const attachedNumbers = attachedScreenshots.map((screenshot) => screenshot.number).join(" and ");
    const contentBlocks: Array<Record<string, unknown>> = [
      { type: "text", text: markedMessageText },
      {
        type: "text",
        text: `(The user attached screenshot${attachedScreenshots.length === 1 ? "" : "s"} ${attachedNumbers} with their screenshot shortcut, taken just before this message.)`,
      },
    ];
    for (const attachedScreenshot of attachedScreenshots) {
      const screenshotImages = (await this.screenshotStore.readScreenshotImages(sessionId, attachedScreenshot.number)) ?? [];
      for (const toolContentBlock of makeScreenshotContent(attachedScreenshot, screenshotImages, "attached by the user")) {
        contentBlocks.push(
          toolContentBlock.type === "image"
            ? { type: "image", source: { type: "base64", media_type: toolContentBlock.mimeType, data: toolContentBlock.data } }
            : toolContentBlock,
        );
      }
    }
    if (canvasSnapshot) {
      contentBlocks.push({ type: "text", text: `(Canvas ${activeCanvas!.canvas.number} as it is now, with the user's changes:)` });
      contentBlocks.push({ type: "image", source: { type: "base64", media_type: "image/png", data: canvasSnapshot } });
    }
    return contentBlocks;
  }

  /** Adds screenshots' images (each display labelled) to a message's content blocks. */
  private async appendScreenshotBlocks(contentBlocks: Array<Record<string, unknown>>, sessionId: string, screenshots: StoredScreenshot[], ageDescription: string): Promise<void> {
    for (const screenshot of screenshots) {
      const screenshotImages = (await this.screenshotStore.readScreenshotImages(sessionId, screenshot.number)) ?? [];
      for (const toolContentBlock of makeScreenshotContent(screenshot, screenshotImages, ageDescription)) {
        contentBlocks.push(
          toolContentBlock.type === "image"
            ? { type: "image", source: { type: "base64", media_type: toolContentBlock.mimeType, data: toolContentBlock.data } }
            : toolContentBlock,
        );
      }
    }
  }

  /** Gives the screenshot a descriptive file name (off the turn's critical path). */
  private async nameScreenshotInBackground(sessionId: string, screenshotNumber: number): Promise<void> {
    if (!this.screenshotNamingEnabled) return;
    try {
      const screenshotImages = await this.screenshotStore.readScreenshotImages(sessionId, screenshotNumber);
      const cursorDisplayImage = screenshotImages?.[0];
      if (!cursorDisplayImage) return;
      const description = await describeScreenshotForFileName(cursorDisplayImage.base64JpegData);
      if (!description) return;
      const namedScreenshot = await this.screenshotStore.nameScreenshot(sessionId, screenshotNumber, description);
      if (namedScreenshot) {
        const folderPath = path.join(await this.chatStore.resolveChatFolderPath(sessionId), "screenshots");
        writeOutgoingLine({ type: "event", event: "screenshot_saved", sessionId, screenshot: namedScreenshot, folderPath });
        void this.sendChatUpdate(sessionId); // the thumbnail's file was renamed
      }
    } catch (error) {
      console.error(`[screenshots] naming screenshot ${screenshotNumber} failed: ${String(error)}`);
    }
  }

  private async backUpTranscriptQuietly(sessionId: string): Promise<void> {
    // Ephemeral sessions write no transcript, so there's none to back up (or to look for).
    if (ephemeralClaudeSessions) return;
    try {
      await backUpTranscript(sessionId, await this.chatStore.transcriptBackupPath(sessionId));
    } catch (error) {
      console.error(`[bridge] transcript backup failed for ${sessionId}: ${String(error)}`);
    }
  }

  async shutDown(): Promise<void> {
    const activeChatSession = this.activeChatSession;
    this.activeChatSession = null;
    this.activeChatSessionContext = null;
    // A lesson unit being played is cut off where it is (the player saves it as paused on the next launch anyway).
    for (const lessonTurn of this.latestLessonTurnBySessionId.values()) lessonTurn.isCancelled = true;
    if (activeChatSession) {
      // Closing ends a streaming turn as interrupted; let its partial reply
      // and the index update reach the disk before the process exits.
      activeChatSession.close();
      await Promise.race([this.previousTurnBookkeeping, new Promise((resolve) => setTimeout(resolve, 3_000))]);
      await this.backUpTranscriptQuietly(activeChatSession.sessionId);
    }
    // Learning: open practice and review sessions end at their last answer (not left open across the quit),
    // then learner.sqlite's WAL is checkpointed so the file on its own is complete.
    try {
      if (this.learningRuntimeInstance) closeActivitySessions(this.learningRuntimeInstance);
    } catch (error) {
      console.error(`[learning] couldn't close the open practice and review sessions: ${String(error)}`);
    }
    try {
      this.learningRuntimeInstance?.close();
    } catch (error) {
      console.error(`[learning] couldn't close the learner data: ${String(error)}`);
    }
  }
}

/**
 * What a marker would put on screen: a drawn label or note, a canvas title,
 * a guide step and its target, a pointer's label (the fields after the first
 * "|", without options like shape= or color=). The answer guard judges these
 * like a sentence, so the board can't show an answer the voice may not say.
 * Lesson and tutor markers show nothing.
 */
function visibleTextOfMarker(piece: ReplyStreamPiece): string | undefined {
  if (piece.kind !== "marker" || piece.name === "lesson" || piece.name === "practice" || piece.name === "hint") return undefined;
  const fields = piece.raw.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|").slice(1);
  const shown = fields
    .map((field) => field.trim())
    // A figure's window ("x=-1..5") and its flags put no words on the board.
    .filter((field) => field.length > 0 && !/^(?:shape|color|under|style)\s*=|^[xy]\s*=.*\.\.|^(?:dashed|guides|result|shaded|open)$/i.test(field))
    .map((field) => field.replace(/^(?:target|title|labels|sides)\s*=\s*/i, ""));
  // The unit circle writes its values itself, so they're judged too.
  const drawMarker = piece.name === "draw" ? parseDrawMarker(piece.raw) : null;
  if (drawMarker?.action === "figure" && drawMarker.figure.kind === "unitcircle") shown.push(latexOfCosine(drawMarker.figure.degrees), latexOfSine(drawMarker.figure.degrees));
  return shown.length > 0 ? shown.join(". ") : undefined;
}

/**
 * Where what the user heard ends in a turn's streamed text. The app counts
 * what it spoke in its own speakable text (code blocks and link targets
 * dropped, whitespace its own, Unicode scalars rather than UTF-16 units), so
 * this counts words, not characters: the end of the heard text's last word
 * in the streamed text. A word cut off partway counts as heard (the player
 * says a sentence again if it was cut before its end).
 */
function heardCharacterCountInStreamedText(streamedText: string, heardText: string): number {
  const heardWordCount = heardText.split(/\s+/).filter(Boolean).length;
  if (heardWordCount === 0) return 0;
  const wordPattern = /\S+/g;
  let wordsSeen = 0;
  for (let wordMatch = wordPattern.exec(streamedText); wordMatch; wordMatch = wordPattern.exec(streamedText)) {
    wordsSeen += 1;
    if (wordsSeen === heardWordCount) return wordMatch.index + wordMatch[0].length;
  }
  return streamedText.length;
}

async function appendLatencyMeasurement(
  sessionId: string,
  completionStatus: string,
  latency: TurnLatencyMeasurement,
): Promise<void> {
  const latencyRecord = { timestamp: new Date().toISOString(), sessionId, completionStatus, ...latency };
  console.error(
    `[latency] ${latency.resolvedModel} ${latency.inputMode}${latency.sessionWasColdStarted ? " (cold)" : ""}: ` +
      `first token ${latency.firstTokenMilliseconds ?? "-"}ms, first sentence ${latency.firstSentenceMilliseconds ?? "-"}ms, ` +
      `total ${latency.totalMilliseconds}ms`,
  );
  await fs.appendFile(latencyLogFilePath, JSON.stringify(latencyRecord) + "\n").catch(() => {});
}

async function runBridge(): Promise<void> {
  const bridgeController = new BridgeController();
  await bridgeController.initialize();
  writeOutgoingLine({ type: "event", event: "ready", bridgeVersion });
  bridgeController.startLearningInBackground();

  const stdinLineReader = createInterface({ input: process.stdin });
  stdinLineReader.on("line", (line) => {
    if (line.trim().length === 0) return;
    let command: BridgeCommand;
    try {
      command = JSON.parse(line) as BridgeCommand;
    } catch {
      writeOutgoingLine({ type: "event", event: "bridge_error", message: `Unparseable command line: ${line}` });
      return;
    }
    // Commands run concurrently so cancel_turn can arrive while a turn streams.
    void bridgeController.handleCommand(command);
  });

  // The app closing our stdin means it quit (or crashed): save and exit.
  stdinLineReader.on("close", async () => {
    await bridgeController.shutDown();
    process.exit(0);
  });
}

runBridge().catch((error) => {
  console.error(`[bridge] fatal startup error: ${String(error)}`);
  process.exit(1);
});
