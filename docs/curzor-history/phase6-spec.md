# Phase 6 build contract: projects and prep mode

The implementation contract for Phase 6 ("a teacher that prepares"). The user's prompt is in "Curzor Build Plan - All Phases by Claude.md" → Phase 6; the decisions behind this are in `docs/build-plan-phases-5-7-4.md` → Phase 6. Several builders work from this file in parallel: **every shared name below is fixed**. Don't rename, don't add required fields, and keep to your own files (see Ownership).

## What the user gets

1. **Projects**: like projects in the Claude app. A project groups chats and holds instructions (how to teach this subject, my level, exam focus), materials (PDFs, slides, notes, images, linked Obsidian folders including Excalidraw drawings), and defaults (model). Every chat in a project gets the instructions and can search and read the materials. Answers drawn from materials cite them as file + page/slide.
2. **Prep**: choose a task type (Explain: teach me a topic; Work: guide me through doing something in an app; Edit: help me improve or fix something I made), give a request (and optionally a narrower focus: "only slow start"). Opus prepares in the background. With "check the plan first", the plan (units, order, focus, sources) is shown; the user removes, reorders, adds, changes focus and approves. Then a concept sheet and every unit are prepared. The island shows progress; a macOS notification says when it's ready. Interrupted prep resumes. Prep can be queued ahead, including by Claude in a project chat ("before tomorrow, prepare X").
3. **Lessons**: an ordered list of units (`concept`: narration + a canvas built in sync; `walkthrough`: guide steps with targets in a real app + narration; `check`: questions with a rubric; `video`: reserved for Phase 7), a concept sheet, saved as readable JSON + markdown in the project folder.
4. **Live lesson**: starting a lesson plays its units in a chat. The voice narrates, the canvas builds in sync, walkthroughs fill the guide (and drive the pointer). Controls: play/pause, previous/next, progress, jump to a unit. Push-to-talk pauses and answers from the materials with citations, then offers to carry on. Check units: Claude asks, evaluates, re-explains from another angle when wrong, moves on when right (or on skip). Progress is saved per chat (quit and resume at the same unit). Struggles are recorded in the project; the next prep in that project accounts for them.

## Storage

```
~/Documents/Curzor/projects/<Project Name>/        folder name = the project's display name (renamable, never parsed)
  .curzor-project.json      { formatVersion: 1, projectId, createdAt }              identity (like a chat's)
  instructions.md           the project's instructions (plain markdown, the user edits it)
  settings.json             { defaultModel: "sonnet" | "opus" | "haiku" | null }
  links.json                { formatVersion: 1, links: [{ linkId, path, title }] }  folders indexed in place (Obsidian)
  materials/                files the user added (copied in)
  materials/.index/
    index.json              { formatVersion: 1, materials: StoredMaterial[] }
    <materialId>.json       { materialId, pages: MaterialPage[] }                   extracted text, one record per page/slide/section
  chats/<chat folder>/      the project's chats (same layout and rules as ~/Documents/Curzor/chats)
  lessons/<NNN Title>/
    plan.json               LessonPlan
    lesson.json             Lesson
    concept-sheet.md
    prep.json               PrepJob (its state; the queue file only lists jobs)
  learner-notes.json        { formatVersion: 1, notes: LearnerNote[] }
~/Library/Application Support/Curzor/prep-queue.json   { formatVersion: 1, jobs: [{ jobId, projectId, lessonFolderName }] }
<chat folder>/lesson-progress.json                       LessonProgress (a chat playing a lesson)
```

`CURZOR_PROJECTS_DIRECTORY` overrides the projects root (harness), like `CURZOR_CHATS_DIRECTORY`.

Chats in a project live in `projects/<name>/chats/`. The chat index (`chat-index.json`) records every chat's folder path wherever it is; the rescan looks in `chats/` and in every `projects/*/chats/`. A chat's project is the project folder it sits in. Moving a chat moves its folder (the bridge closes its session first).

## Protocol additions (bridge/src/protocol.ts: copy exactly)

```ts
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
```

Commands (add to `BridgeCommand`; every one replies once):

```ts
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
  | { type: "get_lesson_progress"; requestId: string; sessionId: string }                         // → { progress: LessonProgress | null }
```

`create_chat` becomes `{ type: "create_chat"; requestId: string; projectId?: string | null }`. `ChatSummary` gains `projectId: string | null`. `send_message` is unchanged; a chat playing a lesson gets the lesson context automatically.

Events (add to `BridgeEvent`):

```ts
  | { type: "event"; event: "project_updated"; project: ProjectSummary }
  | { type: "event"; event: "material_updated"; projectId: string; material: StoredMaterial }
  | { type: "event"; event: "prep_updated"; job: PrepJob }
  | { type: "event"; event: "lesson_progress"; sessionId: string; progress: LessonProgress | null }
```

`turn_started` gains `source: "user" | "lesson"` (always sent). A lesson turn's `turnId` is the bridge's own (`lesson-<uuid>`). The app adopts it as the active turn, speaks it as a voice reply, and answers `lesson_turn_presented` when its audio has finished playing (or straight away when there's no voice). Its text, canvas and guide events work exactly like a reply's (they go through the same `ReplyMarkerStreamParser` and `outputChain`). Its text is saved to `messages.jsonl` as an assistant message with `inputMode: "voice"` and `lessonUnitId`. Add `lessonUnitId?: string` to `ChatMessageRecord`.

## Bridge modules (TypeScript, `bridge/src/`)

- **`projectStore.ts`** (`ProjectStore`): projects root, identity files, rename (folder), instructions, settings, `links.json`, learner notes, lessons folder helpers. Resolves projects by `projectId` with rescan-by-identity (like `ChatStore`). `projectIdForChatFolder(folderPath)`.
- **`chatStore.ts`** (changes): rescan covers `chatsRootDirectory` and `<projects>/*/chats`. `createChat(projectFolderPath?)`. `moveChat(sessionId, destinationChatsDirectory)`. `ChatSummary.projectId` comes from the folder's location (via a resolver the bridge injects, so chatStore doesn't import projectStore).
- **`materials/extractText.ts`**: one function per kind, returning `MaterialPage[]`:
  - PDF: `pdftotext -layout -f N -l N` is too slow per page. Use `tools/curzor-pdf.swift` (PDFKit), compiled with `swiftc -O tools/curzor-pdf.swift -o bridge/bin/curzor-pdf` by `npm run build:tools`. Subcommands: `curzor-pdf text <file>` prints `{ pageCount, pages: [{ number, label, text }] }` (label: the PDF page label if it has one, else `p. N`); `curzor-pdf render <file> <pageNumber> <out.png> <maxPixels>`. If the helper is missing, fall back to `/opt/homebrew/bin/pdftotext` (whole file, split on form feeds).
  - Slides: `.pptx` via `/usr/bin/unzip -p` (`ppt/slides/slideN.xml` in slide order, the text of `<a:t>` elements, plus that slide's notes); label `slide N`. `.key` and `.pages` aren't readable: failed, with "Export it as a PDF and add that".
  - Documents: `.docx .doc .rtf .rtfd .odt .html` via `/usr/bin/textutil -convert txt -stdout`; split into sections of about 500 words at paragraph breaks, label `§ N`.
  - Notes: `.md .txt` (Obsidian notes too): split at headings (`#`…`###`), label `§ <heading>` (or `§ N`). Strip YAML front matter.
  - Drawings: `.excalidraw` (JSON) and `.excalidraw.md` (Obsidian; the "Text Elements" section, or `compressed-json` decoded with `lz-string`'s `decompressFromBase64`): every text element; one page.
  - Images: `.png .jpg .jpeg .heic .gif .webp`: a description from a one-shot Haiku query (like `screenshotNamer.ts`: no tools, `persistSession: false`, same isolation) of what's in it, all text visible in it included. One page, label `image`.
- **`materials/materialIndex.ts`** (`MaterialIndex`): add, remove, link a folder (walk it for supported files, skip `.obsidian`, `.trash`, `node_modules`, hidden folders), re-index changed files (size or mtime), status events via a callback. BM25 search over pages: lowercase, split on non-letters/digits, drop English stopwords, light stemming (strip `'s`, plural `s`/`es`, `ing`, `ed` when the stem keeps ≥ 3 letters), k1 = 1.2, b = 0.75. A title match boosts. Phrase queries in quotes must all match. `search(projectId, query, limit, materialIds?)`. `readPages(projectId, materialId, fromPage, toPage)` (at most 5 pages per call). `renderPage(projectId, materialId, pageNumber)` → PNG base64 (PDF via the helper; images as themselves; others null).
- **Tools** (`companionToolServer.ts`, project chats only): `search_materials({ query, limit? })`, `read_material_pages({ materialId, fromPage, toPage? })`, `view_material_page({ materialId, pageNumber })` (an image block), `queue_prep({ request, taskType?, focus? })` (queues a prep job, `queuedBy: "claude"`, `verifyPlan: false`; replies with what was queued). Update the persona's `currentAbilities`.
- **Persona** (`companionPersona.ts`): a project section added only for project chats (`buildCompanionSystemPrompt(projectContext)`): the project's name and instructions, its materials (title, kind, pages), how to use the tools, and citations. **Citation format:** a markdown link right after the claim, `[Kurose & Ross, p. 245](cite:m3?page=245)`: link text is the material's short title and page label, the target is `cite:<materialId>?page=<n>`. Typed: cite every claim taken from the materials. Voice: say the source in words now and then ("it's in chapter 3 of your Kurose"), and keep the links out of what's spoken (the app's speech filter drops `cite:` link targets anyway). Don't invent page numbers: cite only what search/read returned.
- **`prep/lessonSchema.ts`**: zod schemas for `LessonPlan` and each unit type (the structured output Opus fills, `outputFormat: { type: "json_schema", schema }`, plus validation: one repair attempt that sends the validation errors back). `validateLesson(lesson)`. Canvas markers in a concept narration must parse (`parseCanvasMarker`, `parseDrawMarker`) and the narration must open a board.
- **`prep/prepRunner.ts`** (`PrepRunner`): the queue (one job at a time, in order), persisted after every stage so a restart resumes at the first unfinished stage: plan → (awaiting_approval if verifyPlan) → concept sheet → each unit → ready. Each stage is a one-shot `query()` with `model: "opus"`, the materials tools (an in-process MCP server limited to this project, `maxTurns` ~24), the project's instructions, learner notes and (for units) the concept sheet and the plan, `persistSession: false`, `settingSources: []`, subscription-only env (reuse `makeSubscriptionOnlyEnvironment`, `isolatedSessionFlagSettings`). Emits `prep_updated` on every change. `cancel` stops the running query (AbortController). Lessons get folders `lessons/<NNN Title>/`.
- **`lessons/lessonPlayer.ts`** (`LessonPlayer`): `lesson-progress.json` per chat. Presenting a unit = a lesson turn:
  - concept: the narration, streamed through the reply pipeline in sentence-sized `text_delta`s (the markers draw the canvas in step with the voice);
  - walkthrough: `[[guide:new|<title>]]` + `[[step:add|…|target=…]]` markers, then the narration;
  - check: the current question (spoken), then `waiting_for_answer`.
  After `lesson_turn_presented`: concept/walkthrough → unit done, next unit (if playing); the last unit → `finished`.
  - **During a lesson every user message** carries a lesson note (`describeLessonForClaude`): the lesson's title and units, where they are, the narration of the current unit so far (what they heard), the concept sheet (first ~2000 characters), and instructions:
    - answer from the materials with citations;
    - after a question mid-unit, offer to carry on;
    - in a check, evaluate against the rubric and write `[[lesson:passed]]` or `[[lesson:retry]]` (re-explain from `otherAngle`, a different angle than before, then ask again) and `[[lesson:struggle|concept|note]]` for what they got wrong;
    - `[[lesson:resume]]` when they say to carry on, `[[lesson:skip]]` when they ask to skip.
  - **Lesson markers** (`[[lesson:…]]`, add to `replyMarkers.ts` openings) are applied by the player after Claude's turn ends: passed → next question or next unit; retry → attempts + 1, the learner note is recorded; resume → present the rest of the unit from the sentence after `heardCharacterCount`; skip → next unit.
  - Push-to-talk during a lesson turn: the app cancels the turn as usual; the player marks the lesson `paused` with `heardCharacterCount`, the app's `interruptedReplyHeardText` length when available, else 0.
  - Learner notes go to the project's `learner-notes.json`; the next prep's planning prompt includes the latest 30.

## Swift (Curzor/)

- **`ClaudeBridgeClient.swift`**: the types (Codable mirrors of the protocol types the app reads: `ProjectSummary`, `StoredMaterial`, `MaterialSearchHit` isn't needed, `LessonPlan`, `LessonPlanUnit`, `LessonSummary`, `PrepJob`, `LessonProgress`, `Lesson` with units decoded as an enum over `type`) and one method per command; events `projectUpdated`, `materialUpdated`, `prepUpdated`, `lessonProgress`; `turnStarted` gains `source`.
- **`ProjectsSession.swift`** (`@MainActor final class ProjectsSession: ObservableObject`, owned by the coordinator like `CanvasSession`): projects, each project's materials, lessons and prep jobs, the active chat's lesson progress; methods for every command above; local notifications for finished prep (`UNUserNotificationCenter`, asked the first time a prep starts).
- **Full window**: the sidebar groups chats by project (a section per project with its chats and a "New Chat in <project>" row; ungrouped chats under "Chats"); a project row opens the **project page** in the detail pane (`ProjectPageView.swift`): name (rename), instructions (TextEditor, saved on a pause), default model, materials (status, pages, remove, drop files to add, "Link a Folder…"), lessons (status, progress, Start / Open plan / Cancel), "Prepare a Lesson…" → **`PrepSheetView.swift`** (task type, request, focus, materials, "Check the plan first"). An awaiting-approval job opens **`LessonPlanEditorView.swift`**: units in order (drag to reorder, delete, add a unit (type, title, focus), edit focus), Approve. Chat context menu: Move to Project.
- **Lesson controls** (`LessonControlsView.swift`): in the full window above the composer and in the expanded island under the chat title while the active chat has lesson progress: title, unit k of n as dots (tap to jump), previous, play/pause, next, stop. Compact island footer: a running prep's progress ("Preparing … 3/7").
- **Citations**: `MarkdownMessageView.swift` renders `cite:` links as small chips; clicking opens `MaterialViewerWindow.swift` (PDFKit `PDFView` at that page for PDFs; Quick Look / `NSWorkspace.open` for others). `SpokenReplyTextFilter` drops `cite:` link targets and keeps the link text.
- **Coordinator**: a `turn_started` with `source == "lesson"` is adopted (it's the active turn, spoken as voice); when its audio finishes (`onReplyPlaybackFinished`) or straight away without a voice, send `lesson_turn_presented`. Push-to-talk during a lesson turn → the usual interrupt.

## Ownership (parallel builders)

| Builder | Owns (creates or edits) |
|---|---|
| A: projects & materials | `bridge/src/projectStore.ts`, `bridge/src/materials/*`, `tools/curzor-pdf.swift`, `bridge/package.json` (`build:tools`, the `lz-string` dependency), `bridge/src/chatStore.ts`, `bridge/test/projects.test.ts`, `bridge/test/materials.test.ts`, `bridge/test/fixtures/materials/*` |
| B: prep & lessons | `bridge/src/prep/*`, `bridge/src/lessons/*`, `bridge/test/prep.test.ts`, `bridge/test/lessons.test.ts` |
| C: Swift UI | `Curzor/ProjectsSession.swift`, `Curzor/ProjectPageView.swift`, `Curzor/PrepSheetView.swift`, `Curzor/LessonPlanEditorView.swift`, `Curzor/LessonControlsView.swift`, `Curzor/MaterialViewerWindow.swift`, and the Phase 6 parts of `FullAppView.swift`, `CompanionIslandView.swift`, `MarkdownMessageView.swift`, `SpokenReplyTextFilter.swift`, `ConversationView.swift` |
| Integrator (after A and B) | `bridge/src/main.ts`, `bridge/src/companionToolServer.ts`, `bridge/src/companionPersona.ts`, `bridge/src/replyMarkers.ts`, `bridge/src/claudeChatSession.ts`, `bridge/harness/bridgeHarness.ts` |
| Lead (before everyone) | `bridge/src/protocol.ts`, `Curzor/ClaudeBridgeClient.swift`, the coordinator's Phase 6 wiring |

Conventions (AGENTS.md "Code Style"): long, specific names; comments explain why; stdout is the protocol (log with `console.error`); atomic writes (`writeJsonFileAtomically`); one change at a time per file (per-key promise chains, like `GuideStore`); never `xcodebuild`; Swift typechecks with the command in AGENTS.md.

## Module APIs (fixed: builders code against these signatures)

Builders A and B work at the same time, so B codes against A's API below, and the Integrator against both. Keep these exact names and shapes (add private helpers freely).

```ts
// bridge/src/bridgePaths.ts (A adds)
export const projectsRootDirectory: string;            // CURZOR_PROJECTS_DIRECTORY ?? ~/Documents/Curzor/projects
export const prepQueueFilePath: string;                // <appSupportDirectory>/prep-queue.json
export const pdfHelperPath: string;                    // <bridge>/bin/curzor-pdf (may not exist: then the pdftotext fallback)

// bridge/src/projectStore.ts (A)
export class ProjectStore {
  constructor(projectsRootDirectory: string);
  listProjects(): Promise<ProjectSummary[]>;
  getProject(projectId: string): Promise<ProjectSummary>;                 // throws "No project …" when unknown
  createProject(name: string): Promise<ProjectSummary>;                   // name clash → " 2"
  updateProject(projectId: string, changes: { name?: string; instructions?: string; defaultModel?: CompanionModelAlias | null }): Promise<ProjectSummary>;
  projectFolderPath(projectId: string): Promise<string>;
  projectChatsDirectory(projectId: string): Promise<string>;              // <project>/chats, created
  /** The project a chat folder sits in (its parent is a project's chats/), or null. Sync: path arithmetic + an in-memory map refreshed by list/rescan. */
  projectIdForChatFolder(chatFolderPath: string): string | null;
  readInstructions(projectId: string): Promise<string>;
  listLinks(projectId: string): Promise<Array<{ linkId: string; path: string; title: string }>>;
  addLink(projectId: string, folderPath: string): Promise<{ linkId: string; path: string; title: string }>;
  lessonsDirectory(projectId: string): Promise<string>;                   // <project>/lessons, created
  createLessonFolder(projectId: string, title: string): Promise<{ folderName: string; folderPath: string }>; // "NNN Title", NNN never reused
  lessonFolderPath(projectId: string, folderName: string): Promise<string>;
  readLearnerNotes(projectId: string, limit?: number): Promise<LearnerNote[]>;   // newest last
  addLearnerNote(projectId: string, note: LearnerNote): Promise<void>;
  /** Counts for ProjectSummary come from injected counters so this file imports neither materials nor chats. */
  setCounters(counters: { materialCount(projectId: string): Promise<number>; chatCount(projectId: string): Promise<number>; lessonCount(projectId: string): Promise<number> }): void;
}

// bridge/src/materials/materialIndex.ts (A)
export class MaterialIndex {
  constructor(projectStore: ProjectStore, options: {
    pdfHelperPath: string | null;
    /** One-shot Haiku description of an image (all its visible text included); the bridge passes the real one, tests a fake. */
    describeImage: (imagePath: string) => Promise<string>;
    onMaterialUpdated: (projectId: string, material: StoredMaterial) => void;
  });
  listMaterials(projectId: string): Promise<StoredMaterial[]>;
  addMaterials(projectId: string, filePaths: string[]): Promise<StoredMaterial[]>;      // copied in, status "indexing"; indexes in the background
  removeMaterial(projectId: string, materialId: string): Promise<void>;
  linkFolder(projectId: string, folderPath: string): Promise<StoredMaterial[]>;
  refreshLinkedFolders(projectId: string): Promise<StoredMaterial[]>;                   // re-index changed, add new, drop deleted
  getMaterialPage(projectId: string, materialId: string, pageNumber: number): Promise<{ material: StoredMaterial; page: MaterialPage | null }>;
  search(projectId: string, query: string, limit?: number, materialIds?: string[] | null): Promise<MaterialSearchHit[]>;   // default limit 8
  readPages(projectId: string, materialId: string, fromPage: number, toPage?: number): Promise<{ material: StoredMaterial; pages: MaterialPage[] }>; // at most 5
  renderPage(projectId: string, materialId: string, pageNumber: number): Promise<{ mimeType: "image/png" | "image/jpeg"; base64: string } | null>;
  /** Resolves when no indexing is running (tests, harness). */
  whenIdle(): Promise<void>;
}

// bridge/src/materials/materialTools.ts (A): the materials tools, shared by project chats (Integrator) and prep (B)
export function createMaterialTools(materialIndex: MaterialIndex, projectId: string): Array<SdkMcpToolDefinition>;  // search_materials, read_material_pages, view_material_page
export function describeMaterialsForPrompt(materials: StoredMaterial[]): string;  // "m1 Kurose & Ross (pdf, 852 pages); …"

// bridge/src/chatStore.ts (A changes)
//   new ChatStore(chatsRootDirectory, indexFilePath, { projectsRootDirectory, projectIdForChatFolder })   (keep the existing constructor's arguments, add this options object last)
//   createChat(options?: { chatsDirectory?: string }): Promise<ChatSummary>;   // a project's chats/ when given
//   moveChat(sessionId: string, destinationChatsDirectory: string): Promise<ChatSummary>;
//   ChatSummary.projectId from projectIdForChatFolder(folderPath); rescan covers chatsRootDirectory and every <projects>/*/chats.

// bridge/src/prep/lessonSchema.ts (B)
export const lessonPlanSchema: z.ZodType<LessonPlan>;
export const conceptUnitSchema, walkthroughUnitSchema, checkUnitSchema;   // without unitId/sources where Opus doesn't fill them (B decides; documented in the file)
export function validateLesson(lesson: Lesson): string[];                  // [] when valid; canvas markers in concept narrations must parse and open a board
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown>; // for outputFormat: { type: "json_schema", schema }

// bridge/src/prep/prepRunner.ts (B)
export type PrepStageQuery = (request: { prompt: string; systemPrompt: string; outputSchema: Record<string, unknown>; projectId: string; abortSignal: AbortSignal }) => Promise<unknown>; // the structured output
export class PrepRunner {
  constructor(deps: {
    projectStore: ProjectStore;
    materialIndex: MaterialIndex;
    queueFilePath: string;
    emitJobUpdated: (job: PrepJob) => void;
    /** Runs one stage with Opus (default: the real query() with the project's material tools); tests inject a fake. */
    runStageQuery?: PrepStageQuery;
  });
  start(): Promise<void>;                                                    // resumes the queue after a restart
  startPrep(request: { projectId: string; taskType: PrepTaskType; request: string; focus: string | null; materialIds: string[] | null; verifyPlan: boolean; queuedBy: "user" | "claude" }): Promise<PrepJob>;
  approvePlan(jobId: string, plan: LessonPlan): Promise<PrepJob>;
  cancel(jobId: string): Promise<PrepJob>;
  listJobs(): Promise<PrepJob[]>;
  listLessons(projectId: string): Promise<LessonSummary[]>;
  getLesson(projectId: string, lessonId: string): Promise<{ lesson: Lesson | null; plan: LessonPlan | null; job: PrepJob | null }>;
  readConceptSheet(projectId: string, lessonId: string): Promise<string | null>;
  whenIdle(): Promise<void>;
}

// bridge/src/lessons/lessonPlayer.ts (B)
export type LessonMarker =
  | { action: "passed" } | { action: "retry" } | { action: "struggle"; concept: string; note: string } | { action: "resume" } | { action: "skip" };
export function parseLessonMarker(rawMarker: string): LessonMarker | null;   // "[[lesson:passed]]", "[[lesson:struggle|slow start|thought ssthresh halves cwnd]]"
export type LessonTurnRequest = { sessionId: string; unitId: string; text: string };  // text: may hold [[canvas:…]] [[draw:…]] [[guide:…]] [[step:…]] markers
export class LessonPlayer {
  constructor(deps: {
    projectStore: ProjectStore;
    prepRunner: PrepRunner;
    chatFolderPath: (sessionId: string) => Promise<string>;
    /** main.ts streams it as a lesson turn (turn_started source "lesson") and returns its turnId. */
    presentLessonTurn: (request: LessonTurnRequest) => Promise<string>;
    emitProgress: (sessionId: string, progress: LessonProgress | null) => void;
  });
  startLesson(sessionId: string, projectId: string, lessonId: string): Promise<LessonProgress>;
  control(sessionId: string, action: "play" | "pause" | "next" | "previous" | "jump" | "stop", unitIndex?: number): Promise<LessonProgress | null>;
  turnPresented(sessionId: string, turnId: string): Promise<void>;
  /** A lesson turn was cut off (push-to-talk): paused at what was heard. */
  turnInterrupted(sessionId: string, turnId: string, heardCharacterCount: number): Promise<void>;
  getProgress(sessionId: string): Promise<LessonProgress | null>;
  /** The note every user message in a lesson chat carries (null when no lesson is playing there). */
  describeLessonForClaude(sessionId: string): Promise<string | null>;
  /** After a Claude turn in a lesson chat ends: apply its [[lesson:…]] markers. */
  applyLessonMarkers(sessionId: string, markers: LessonMarker[]): Promise<void>;
}
```
