// Wire protocol between the Swift app and the bridge.
//
// Transport: newline-delimited JSON. The app writes commands to the bridge's
// stdin; the bridge writes replies and events to stdout. Everything the
// bridge wants to log goes to stderr so stdout stays a clean JSON stream.
//
// Every command carries a `requestId`. The bridge answers each command with
// exactly one `reply` carrying the same `requestId`. Streaming output for a
// turn arrives as separate `event` lines that reference the turn's `turnId`.

import type { LearningBridgeEvent, LearningCommand, LearningErrorCode, TutorCommand } from "./learning/learningProtocol.js";

export type CompanionModelAlias = "sonnet" | "opus" | "haiku";

/** How the user produced a message. Controls the reply style the persona uses. */
export type TurnInputMode = "voice" | "typed";

/**
 * Where the reply is shown, when it isn't the ordinary chat: "board" while
 * "Teach on the Board" is showing (the board full screen, the voice teaching,
 * a slim bar to type). send_message and every tutor turn command carry it.
 */
export type MessagePresentation = "board";

/** Only the exact value counts: anything else (an older or newer app's) is the ordinary chat. */
export function isBoardPresentation(value: unknown): value is MessagePresentation {
  return value === "board";
}

export type ChatSummary = {
  sessionId: string;
  /** Folder name if the user renamed it, otherwise the auto-generated title. */
  displayTitle: string;
  folderPath: string;
  createdAt: string;
  updatedAt: string;
  /** The last message, flattened to one line for chat rows; null for an empty chat. */
  previewText: string | null;
  lastMessageRole: "user" | "assistant" | null;
  lastMessageAt: string | null;
  /**
   * When the user last had this chat on screen. The chat is unread when its
   * last message is a reply newer than this. Chats from before Phase 2 count
   * as read up to their last message.
   */
  lastReadAt: string;
  /** Absolute path of the newest screenshot's display-1 image (for the row thumbnail). */
  latestScreenshotPath: string | null;
  /** The project the chat belongs to (its folder is in that project's chats/), or null. Phase 6. */
  projectId: string | null;
};

export type ChatMessageRecord = {
  role: "user" | "assistant";
  text: string;
  inputMode?: TurnInputMode;
  /** Only on assistant messages: whether the reply completed or was cut off. */
  completionStatus?: "completed" | "interrupted" | "error";
  /**
   * Screenshots belonging to this message, by per-chat number: on a user
   * message the ones attached with the screenshot chord (fn+S), on an assistant message
   * the ones Claude took during the reply.
   */
  screenshotNumbers?: number[];
  /** Only on assistant messages: canvases Claude opened or drew on during the reply. */
  canvasNumbers?: number[];
  /** A lesson turn's text (the narration of this unit, Phase 6). */
  lessonUnitId?: string;
  timestamp: string;
};

/** A rectangle in AppKit global screen coordinates (points, origin bottom-left of the main display). */
export type ScreenFrame = { x: number; y: number; width: number; height: number };

/** One display's image within a capture, as the app hands it to the bridge. */
export type CapturedDisplayImage = {
  /** JPEG written by the app to its staging folder; the bridge moves it into the chat folder. */
  stagedFilePath: string;
  /** The display the mouse cursor was on. Always first in a capture. */
  isCursorDisplay: boolean;
  displayName: string;
  pixelWidth: number;
  pixelHeight: number;
  frame: ScreenFrame;
};

/** Every connected display captured at one moment; becomes one numbered screenshot. */
export type CapturedScreenSet = {
  capturedAt: string;
  displays: CapturedDisplayImage[];
};

export type StoredScreenshotDisplay = {
  /** File name inside the chat's screenshots/ folder. Changes when the screenshot is named. */
  fileName: string;
  isCursorDisplay: boolean;
  displayName: string;
  pixelWidth: number;
  pixelHeight: number;
  frame: ScreenFrame;
};

export type StoredScreenshot = {
  /** Per-chat number, starting at 1. Never reused. */
  number: number;
  createdAt: string;
  /** "manual": the screenshot chord (fn+S). "claude": the take_screenshot tool. */
  source: "manual" | "claude";
  /** Short description from background naming; null until named (or when naming is off). */
  description: string | null;
  displays: StoredScreenshotDisplay[];
};

// MARK: - Quick Step Guide

/** One step of a Quick Step Guide. IDs ("s1", "s2"…) are never reused within a guide. */
export type GuideStep = {
  id: string;
  text: string;
  /** The visible label of the control the step is about ("Sync", "Export"), or null. */
  target: string | null;
  done: boolean;
  /** Who last changed the step's text or target (ticks don't count). */
  changedBy: "claude" | "user";
  changedAt: string;
};

/** A chat's living to-do list of steps to perform (see guideStore.ts). */
export type QuickStepGuide = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The number the next new step's ID gets. */
  nextStepNumber: number;
  steps: GuideStep[];
};

export type ReplacedQuickStepGuide = QuickStepGuide & {
  replacedAt: string;
  /** new_task: Claude started a new list. chat_switched: the user moved to another chat. closed: the user closed it. */
  replacedBecause: "new_task" | "chat_switched" | "closed";
};

/**
 * The canvas the app has open and the IDs of Claude's elements it actually
 * drew there (its last applied change). Sent with send_message and with the
 * tutor's turn commands (learning/learningProtocol.ts TutorTurnFields).
 */
export type AppCanvasStateRecord = {
  openCanvasNumber: number | null;
  appliedClaudeElementIds: string[];
  /** Canvases the app showed since the last message: one Claude opened that isn't here never appeared. */
  shownCanvasNumbers?: number[];
};

// MARK: - Commands (app → bridge)

export type BridgeCommand =
  // Learning (Phases 3–6): the graph, the student, placement, practice,
  // reviews, Today, export and erasure (learning/learningCommands.ts), and
  // the tutor session inside a chat (learning/tutorCommands.ts). The types
  // and the guide: learning/learningProtocol.ts, docs/learning-protocol.md.
  | LearningCommand
  | TutorCommand
  | { type: "list_chats"; requestId: string }
  /** In a project (Phase 6) when projectId is given. */
  | { type: "create_chat"; requestId: string; projectId?: string | null }
  /** Loads a chat's message history and warms its Claude session so the next turn is fast. */
  | { type: "open_chat"; requestId: string; sessionId: string }
  | {
      type: "send_message";
      requestId: string;
      sessionId: string;
      text: string;
      inputMode: TurnInputMode;
      /** Screenshot-chord (fn+S) captures queued since the last message, oldest first. */
      attachedScreenSets?: CapturedScreenSet[];
      /** Asked from the guide about this step: Claude is told which step it's about. */
      aboutStepId?: string;
      /**
       * The app's own name for the turn (used as turnId in every event of it),
       * so the app can ignore late events from a reply it has moved on from.
       */
      turnId?: string;
      /**
       * The previous reply was spoken and the user cut it off: what they had
       * heard of it, so Claude can answer and offer to carry on from there.
       */
      interruptedReplyHeardText?: string;
      /**
       * The canvas the app has open and the IDs of Claude's elements it
       * actually drew there (its last applied change). The bridge follows the
       * app: anything Claude wrote that isn't in this list wasn't drawn.
       */
      canvasState?: AppCanvasStateRecord;
      /**
       * The user drew over the live screen: a capture that includes their
       * drawing (saved as a screenshot and shown to Claude as such).
       */
      liveCanvasScreenSet?: CapturedScreenSet;
      /**
       * Sent while "Teach on the Board" is showing: Claude teaches one part
       * aloud as the board builds (boardLectureNote.ts), and boards made from
       * then on use the stage's page. Left out, the chat is back in the window.
       */
      presentation?: MessagePresentation;
    }
  /** Interrupts the in-progress turn for a chat, if any. */
  | { type: "cancel_turn"; requestId: string; sessionId: string }
  | { type: "set_model"; requestId: string; model: CompanionModelAlias }
  /** How a chat's Claude signs in (the Terminal | API switch at the top of a chat). Reply: { mode }. */
  | { type: "get_chat_sign_in"; requestId: string; sessionId: string }
  /** Sets it; the chat's session starts again with it, resuming its conversation. Reply: { mode }. */
  | { type: "set_chat_sign_in"; requestId: string; sessionId: string; mode: "api_key" | "subscription" }
  /** Returns the active session's init details (tools, model, credential source). Used by the harness. */
  | { type: "get_session_diagnostics"; requestId: string; sessionId: string }
  /** The app's answer to a capture_screens_requested event. */
  | {
      type: "screens_captured";
      requestId: string;
      captureRequestId: string;
      screenSet?: CapturedScreenSet;
      errorMessage?: string;
    }
  | { type: "set_preferences"; requestId: string; screenshotNamingEnabled: boolean; obsidianVaultPath?: string | null }
  | { type: "list_screenshots"; requestId: string; sessionId: string }
  /** The user has seen this chat up to now (it was on screen). Replies with { chat }. */
  | { type: "mark_read"; requestId: string; sessionId: string }
  /**
   * Renames the chat: its folder becomes the new title (folder names are the
   * user-visible title, never parsed). Replies with { chat }.
   */
  | { type: "rename_chat"; requestId: string; sessionId: string; title: string }
  /** Closes the chat's session if it's open and moves its folder to the Trash. */
  | { type: "delete_chat"; requestId: string; sessionId: string }
  // The Quick Step Guide. Every command replies with { guide } (null when the
  // chat has none) and emits guide_updated. `guideId` is the guide the user
  // was looking at: step IDs restart at s1 in a new guide, so a tick made
  // just as Claude replaced the list must not land on the new one.
  | { type: "get_guide"; requestId: string; sessionId: string }
  | { type: "set_guide_step_done"; requestId: string; sessionId: string; stepId: string; done: boolean; guideId?: string }
  | { type: "edit_guide_step"; requestId: string; sessionId: string; stepId: string; text: string; guideId?: string }
  /** Adds a step after `afterStepId`, or at the end when it's null. */
  | { type: "add_guide_step"; requestId: string; sessionId: string; afterStepId: string | null; text: string; guideId?: string }
  | { type: "remove_guide_step"; requestId: string; sessionId: string; stepId: string; guideId?: string }
  /** The steps' new order: every current step ID exactly once. */
  | { type: "reorder_guide_steps"; requestId: string; sessionId: string; stepIds: string[]; guideId?: string }
  /** Retires the current guide (kept in the file's replaced list). */
  | { type: "retire_guide"; requestId: string; sessionId: string; reason: "chat_switched" | "closed" }
  /** Brings back the most recently replaced guide (the current one, if any, is retired as closed). */
  | { type: "restore_previous_guide"; requestId: string; sessionId: string }
  // Canvases (Phase 5; canvasStore.ts). The app shows them and sends every
  // change back with save_canvas; Claude draws through reply markers.
  | { type: "list_canvases"; requestId: string; sessionId: string }
  /** Replies with { canvas, scene, skeletons, userChangesThrough }: the saved scene plus Claude's elements laid out. */
  | { type: "get_canvas"; requestId: string; sessionId: string; canvasNumber: number }
  /** A blank board the user opens. Replies with { canvas }; it becomes the active canvas. */
  | { type: "new_canvas"; requestId: string; sessionId: string; title?: string }
  /** The canvas the app has open (null: none). The active canvas is described to Claude each turn. */
  | { type: "set_active_canvas"; requestId: string; sessionId: string; canvasNumber: number | null }
  | {
      type: "save_canvas";
      requestId: string;
      sessionId: string;
      canvasNumber: number;
      /** Excalidraw's elements and files, as on screen. */
      scene: { elements: Array<Record<string, unknown>>; files?: Record<string, unknown> };
      /** The scene rendered (PNG, base64), what Claude sees when the user changed it. */
      snapshotPngBase64?: string;
      /** False when the change was Claude's own elements being drawn. */
      changedByUser: boolean;
      /** What the user did to Claude's elements since the last save, in order, as the page measured it. */
      userChanges?: CanvasUserChangeRecord[];
      /**
       * The app's number for these changes (increasing, across relaunches).
       * Every later canvas event says the newest one it includes
       * (`userChangesThrough`), so the app knows which of the user's changes
       * Claude's drawing already has and which it must still lay over it.
       */
      userChangeSequence?: number;
    }
  /** Writes the canvas into the Obsidian vault as an Excalidraw drawing. Replies with { filePath }. */
  | { type: "export_canvas_to_obsidian"; requestId: string; sessionId: string; canvasNumber: number }
  /**
   * Step pointing's last resort: Haiku looks at these staged captures for the
   * step's target. Replies with { found: { x, y, displayIndex } | null }, x and y
   * in AppKit global coordinates. The app deletes the captures afterwards.
   */
  | { type: "locate_on_screen"; requestId: string; targetLabel: string; stepText: string; displays: CapturedDisplayImage[] }
  // Projects, materials, prep and lessons (Phase 6; docs/phase6-spec.md).
  | { type: "list_projects"; requestId: string }                                                   // → { projects: ProjectSummary[] }
  | { type: "create_project"; requestId: string; name: string }                                    // → { project }
  | { type: "update_project"; requestId: string; projectId: string; name?: string; instructions?: string; defaultModel?: CompanionModelAlias | null } // → { project }
  | { type: "list_materials"; requestId: string; projectId: string }                               // → { materials: StoredMaterial[] }
  /** Copies the files into materials/ and indexes them in the background (material_updated events). */
  | { type: "add_materials"; requestId: string; projectId: string; filePaths: string[] }           // → { materials: StoredMaterial[] } (status "indexing")
  | { type: "remove_material"; requestId: string; projectId: string; materialId: string }          // → {}
  /** A folder indexed in place (an Obsidian vault folder); re-indexed when files change. */
  | { type: "link_folder"; requestId: string; projectId: string; folderPath: string }              // → { materials: StoredMaterial[] }
  | { type: "get_material_page"; requestId: string; projectId: string; materialId: string; pageNumber: number } // → { material: StoredMaterial; page: MaterialPage | null }
  /** create_chat gains an optional projectId; move_chat moves a chat in or out of a project (null). */
  | { type: "move_chat"; requestId: string; sessionId: string; projectId: string | null }          // → { chat }
  | { type: "list_lessons"; requestId: string; projectId: string }                                 // → { lessons: LessonSummary[] }
  | { type: "get_lesson"; requestId: string; projectId: string; lessonId: string }                 // → { lesson: Lesson | null; plan: LessonPlan | null; job: PrepJob | null }
  | {
      type: "start_prep";
      requestId: string;
      projectId: string;
      taskType: PrepTaskType;
      request: string;
      focus: string | null;
      materialIds: string[] | null;
      verifyPlan: boolean;
    }                                                                                               // → { job: PrepJob }
  /** The user's edited plan; preparation continues. */
  | { type: "approve_prep_plan"; requestId: string; jobId: string; plan: LessonPlan }              // → { job }
  | { type: "cancel_prep"; requestId: string; jobId: string }                                      // → { job }
  | { type: "list_prep_jobs"; requestId: string }                                                  // → { jobs: PrepJob[] } (queued and running first)
  /** Plays a prepared lesson in this chat (which must be in the lesson's project). */
  | { type: "start_lesson"; requestId: string; sessionId: string; projectId: string; lessonId: string } // → { progress: LessonProgress }
  | {
      type: "lesson_control";
      requestId: string;
      sessionId: string;
      action: "play" | "pause" | "next" | "previous" | "jump" | "stop";
      /** For "jump". */
      unitIndex?: number;
    }                                                                                               // → { progress: LessonProgress | null }
  /** The app finished playing a lesson turn's audio (or showing it, when not spoken). */
  | { type: "lesson_turn_presented"; requestId: string; sessionId: string; turnId: string }       // → {}
  | { type: "get_lesson_progress"; requestId: string; sessionId: string }                         // → { progress: LessonProgress | null };

// MARK: - Replies and events (bridge → app)

export type BridgeReply =
  | { type: "reply"; requestId: string; ok: true; data?: unknown }
  /** `errorCode`: set by learning and tutor commands (learningErrorCodes), so the app can tell "not enrolled yet" from a failure. */
  | { type: "reply"; requestId: string; ok: false; error: string; errorCode?: LearningErrorCode };

export type TurnLatencyMeasurement = {
  /** The concrete model ID Claude Code resolved the alias to, e.g. claude-sonnet-5-5. */
  resolvedModel: string;
  modelAlias: CompanionModelAlias;
  inputMode: TurnInputMode;
  /** Whether this turn had to spawn and initialize a Claude Code process first. */
  sessionWasColdStarted: boolean;
  /** Milliseconds from the bridge receiving send_message to the first text token. */
  firstTokenMilliseconds: number | null;
  /** Milliseconds from send_message to the first complete sentence of text. */
  firstSentenceMilliseconds: number | null;
  /** Milliseconds from send_message to the turn's final result message. */
  totalMilliseconds: number;
};

export type BridgeEvent =
  | { type: "event"; event: "ready"; bridgeVersion: string }
  /** `source`: "lesson" for a lesson turn the bridge started itself (its turnId is "lesson-…"; Phase 6). */
  | { type: "event"; event: "turn_started"; sessionId: string; turnId: string; source: "user" | "lesson" }
  | { type: "event"; event: "text_delta"; sessionId: string; turnId: string; text: string }
  | {
      type: "event";
      event: "turn_finished";
      sessionId: string;
      turnId: string;
      completionStatus: "completed" | "interrupted" | "error";
      fullText: string;
      errorMessage?: string;
      calledToolNames: string[];
      latency: TurnLatencyMeasurement;
    }
  | { type: "event"; event: "chat_updated"; chat: ChatSummary }
  | { type: "event"; event: "chat_deleted"; sessionId: string }
  /**
   * Claude called take_screenshot: the app captures every display and
   * answers with a screens_captured command carrying the same captureRequestId.
   */
  | { type: "event"; event: "capture_screens_requested"; sessionId: string; captureRequestId: string }
  | { type: "event"; event: "screenshot_saved"; sessionId: string; screenshot: StoredScreenshot; folderPath: string }
  /**
   * Claude pointed (a [[point:…]] marker in its reply, at this place in the
   * text stream). The point is already converted to AppKit global
   * coordinates; `displayFrame` is the display it lies on.
   */
  | {
      type: "event";
      event: "point_at";
      sessionId: string;
      turnId: string;
      screenshotNumber: number;
      x: number;
      y: number;
      displayFrame: ScreenFrame;
      label: string;
    }
  /**
   * The chat's guide changed: by Claude (a marker in the streaming reply) or
   * by the user (a guide command). `changedStepIds` are steps whose text or
   * target just changed, for a brief highlight.
   */
  | {
      type: "event";
      event: "guide_updated";
      sessionId: string;
      guide: QuickStepGuide | null;
      changedBy: "claude" | "user";
      changedStepIds: string[];
    }
  /**
   * Claude opened a canvas ([[canvas:new …]] or [[canvas:open N]]), at this
   * place in the reply. `scene` is the saved scene when an existing canvas
   * reopens; `skeletons` are Claude's elements (see canvas_changed).
   */
  | {
      type: "event";
      event: "canvas_opened";
      sessionId: string;
      turnId: string | null;
      canvas: CanvasSummaryRecord;
      scene: { elements: Array<Record<string, unknown>>; files?: Record<string, unknown> } | null;
      skeletons: Array<Record<string, unknown>>;
      /** The newest save_canvas.userChangeSequence these skeletons include. */
      userChangesThrough: number;
    }
  /**
   * Claude's drawing changed (a [[draw:…]] marker, at this place in the
   * reply). `skeletons` is every Claude element as it should look now
   * (Excalidraw element skeletons, IDs starting "cognify:"); the app replaces
   * its Claude elements with these and leaves the user's alone. `revealIds`
   * are the ones that just appeared, for the draw-in animation.
   */
  | {
      type: "event";
      event: "canvas_changed";
      sessionId: string;
      turnId: string | null;
      canvasNumber: number;
      skeletons: Array<Record<string, unknown>>;
      revealIds: string[];
      /** The newest save_canvas.userChangeSequence these skeletons include. */
      userChangesThrough: number;
    }
  | { type: "event"; event: "canvas_closed"; sessionId: string; turnId: string | null; canvasNumber: number }
  | { type: "event"; event: "bridge_error"; message: string }
  // Phase 6
  | { type: "event"; event: "project_updated"; project: ProjectSummary }
  | { type: "event"; event: "material_updated"; projectId: string; material: StoredMaterial }
  | { type: "event"; event: "prep_updated"; job: PrepJob }
  | { type: "event"; event: "lesson_progress"; sessionId: string; progress: LessonProgress | null }
  // Learning (learning/learningProtocol.ts): learner_updated, graph_updated,
  // and the tutor's practice_item, answer_graded, tutor_state, tutor_session_finished.
  | LearningBridgeEvent;

/** One thing the user did to Claude's elements (canvasStore.ts CanvasUserChange). */
export type CanvasUserChangeRecord =
  | { kind: "moved"; id: string; x: number; y: number; width: number; height: number; resized: boolean }
  | { kind: "erased"; id: string }
  | { kind: "restored"; id: string }
  | { kind: "relabeled"; id: string; text: string }
  | { kind: "restyled"; id: string; strokeColor: string; backgroundColor: string }
  | { kind: "clearedEverything" };

/** A canvas as the app lists and shows it (canvasStore.ts CanvasSummary). */
export type CanvasSummaryRecord = {
  number: number;
  title: string;
  background:
    | { kind: "board" }
    | { kind: "screenshot"; screenshotNumber: number; displayNumber: number; imagePixelWidth: number; imagePixelHeight: number; imagePath?: string }
    | { kind: "live"; mainDisplayHeight: number };
  theme: "dark" | "light";
  createdBy: "claude" | "user";
  updatedAt: string;
};

export type BridgeOutgoingLine = BridgeReply | BridgeEvent;

// MARK: - Projects (Phase 6)

export type ProjectSummary = {
  projectId: string;
  /** The folder name. */
  name: string;
  folderPath: string;
  createdAt: string;
  updatedAt: string;
  instructions: string;
  defaultModel: CompanionModelAlias | null;
  materialCount: number;
  chatCount: number;
  lessonCount: number;
};

export type MaterialKind = "pdf" | "slides" | "document" | "note" | "image" | "drawing";

export type StoredMaterial = {
  /** "m1", "m2"… per project, never reused. */
  materialId: string;
  /** Shown to the user and in citations. */
  title: string;
  fileName: string;
  /** Absolute path of the file (in materials/, or inside a linked folder). */
  filePath: string;
  /** Set for files found in a linked folder. */
  linkId: string | null;
  kind: MaterialKind;
  pageCount: number;
  status: "indexing" | "indexed" | "failed";
  errorMessage: string | null;
  /** The file's size and modification time when indexed (re-indexed when they change). */
  sourceSize: number;
  sourceModifiedAt: string;
  indexedAt: string | null;
};

export type MaterialPage = {
  /** 1-based page, slide or section number. */
  number: number;
  /** What a citation calls it: "p. 245", "slide 12", "§ Slow start". */
  label: string;
  text: string;
};

export type MaterialSearchHit = {
  materialId: string;
  title: string;
  pageNumber: number;
  pageLabel: string;
  score: number;
  /** About 300 characters around the best match. */
  snippet: string;
};

export type PrepTaskType = "explain" | "work" | "edit";

export type LessonUnitType = "concept" | "walkthrough" | "check" | "video";

export type LessonSourceReference = { materialId: string; title: string; pageNumber: number; pageLabel: string };

export type LessonPlanUnit = {
  /** "u1", "u2"… stable through plan edits. */
  unitId: string;
  type: LessonUnitType;
  title: string;
  /** What this unit covers and how (one or two sentences). */
  focus: string;
  sources: LessonSourceReference[];
  estimatedMinutes: number;
};

export type LessonPlan = {
  title: string;
  summary: string;
  units: LessonPlanUnit[];
};

export type ConceptUnit = {
  unitId: string;
  type: "concept";
  title: string;
  sources: LessonSourceReference[];
  /** Spoken-style narration with canvas markers ([[canvas:new board …]] first, then [[draw:…]] after the sentences that introduce each thing). */
  narration: string;
};

export type WalkthroughUnit = {
  unitId: string;
  type: "walkthrough";
  title: string;
  sources: LessonSourceReference[];
  /** The app the steps are done in ("Obsidian"). */
  appName: string;
  /** Spoken-style; says the first steps and that the rest are in the guide. */
  narration: string;
  steps: Array<{ text: string; target: string | null }>;
};

export type CheckQuestion = {
  questionId: string;
  question: string;
  idealAnswer: string;
  /** What a right answer must contain, point by point. */
  rubric: string[];
  hints: string[];
  commonMistakes: string[];
  /** A different way to explain it when the answer is wrong. */
  otherAngle: string;
};

export type CheckUnit = {
  unitId: string;
  type: "check";
  title: string;
  sources: LessonSourceReference[];
  questions: CheckQuestion[];
};

/** Phase 7 fills this in (Remotion lecture scenes). */
export type VideoSceneUnit = {
  unitId: string;
  type: "video";
  title: string;
  sources: LessonSourceReference[];
  scene: Record<string, unknown>;
};

export type LessonUnit = ConceptUnit | WalkthroughUnit | CheckUnit | VideoSceneUnit;

export type Lesson = {
  formatVersion: 1;
  lessonId: string;
  projectId: string;
  /** Folder inside lessons/ ("003 TCP congestion control"). */
  folderName: string;
  title: string;
  taskType: PrepTaskType;
  request: string;
  focus: string | null;
  summary: string;
  createdAt: string;
  preparedAt: string | null;
  units: LessonUnit[];
};

export type LessonSummary = {
  lessonId: string;
  projectId: string;
  folderName: string;
  title: string;
  taskType: PrepTaskType;
  unitCount: number;
  /** The prep job's status, or "ready" for a finished lesson. */
  status: PrepJobStatus;
  createdAt: string;
};

export type PrepJobStatus = "queued" | "planning" | "awaiting_approval" | "preparing" | "ready" | "failed" | "cancelled";

export type PrepJob = {
  jobId: string;
  projectId: string;
  lessonId: string;
  lessonFolderName: string;
  taskType: PrepTaskType;
  request: string;
  focus: string | null;
  /** null: every material in the project. */
  materialIds: string[] | null;
  /** Show the plan for approval before preparing the units. */
  verifyPlan: boolean;
  status: PrepJobStatus;
  /** Units prepared so far / in the plan (0/0 while planning). */
  unitsDone: number;
  unitsTotal: number;
  /** What it's doing now, for the island: "Planning", "Concept sheet", "Unit 3 of 7: Slow start". */
  currentActivity: string;
  createdAt: string;
  updatedAt: string;
  errorMessage: string | null;
  /** Who queued it: the user (prep sheet) or Claude (queue_prep, from a chat). */
  queuedBy: "user" | "claude";
};

export type LearnerNote = {
  at: string;
  lessonId: string | null;
  unitTitle: string | null;
  /** The concept they struggled with, in a few words. */
  concept: string;
  note: string;
};

export type LessonPlaybackState = "not_started" | "presenting" | "paused" | "waiting_for_answer" | "finished";

export type LessonProgress = {
  formatVersion: 1;
  projectId: string;
  lessonId: string;
  lessonFolderName: string;
  lessonTitle: string;
  unitCount: number;
  currentUnitIndex: number;
  /** Check units: the question being asked. */
  currentQuestionIndex: number;
  /** Wrong answers to the current question so far. */
  attemptsOnCurrentQuestion: number;
  state: LessonPlaybackState;
  /**
   * How much of the current unit's narration was heard before a pause
   * (characters of its marker-free text), so playing again continues from
   * the next sentence.
   */
  heardCharacterCount: number;
  completedUnitIds: string[];
  startedAt: string;
  updatedAt: string;
};
