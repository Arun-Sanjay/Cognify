# Cognify - Agent Instructions

<!-- Single source of truth for AI coding agents. CLAUDE.md is a symlink to this file. -->

> **Fork note.** Cognify was forked from Curzor (`../clickly/curzor`) at commit 74af62b on 2026-11-13. The plan is `docs/cognify-plan.md`; `docs/curzor-history/` holds Curzor's build docs, unedited. Never edit, build or run anything in the Curzor checkout, and never touch Curzor's data (`~/Documents/Curzor`, `~/Library/Application Support/Curzor`). Cognify has its own bundle ID and data folders, so the two apps run side by side. The architecture below is what Cognify inherited from Curzor, renamed.

## Overview

Cognify is a personal AI companion for macOS, built for one user on one machine. It is never shipped or distributed.

It lives in the menu bar and the notch (no Dock icon unless its window or Settings is open). Hold **fn** (🌐) to talk; release to send (Settings can make it Right Option instead). Replies are spoken in the user's own ElevenLabs voice while they stream, and a small Violet companion rides next to the mouse cursor showing what it's doing. Claude can look at the screen when a question needs it (every display), go back to earlier screenshots by number, and point at things: the companion flies to the spot. **fn+S** queues a screenshot for the next message. The chats live in the notch island (hover to see them, click one to open it and type) and in the full Cognify window; Settings holds the model, voice, keys and permissions. The menu bar icon's menu is just Open Cognify, Settings…, Quit.

Claude runs as **Claude Code through the Claude Agent SDK on the user's Claude subscription login**. There is no Anthropic API key anywhere. A long-running Node "bridge" process owns every Claude session and all chat storage; the Swift app talks to it over stdin/stdout.

The open-source Clicky app (`../clickly/clicky`, farzaa/clicky) was used as **reference only** for platform techniques. Cognify is its own codebase; never edit the Clicky clone.

## Roadmap

Cognify's phases are in `docs/cognify-plan.md` §9 (decisions in §3). **Phase 0, "Make it Cognify", is in progress:**

1. ✅ Rename (2026-11-13): app, target, bundle ID `com.arunsanjay.cognify`, the `Cognify/` folder, `cognify.local.json`, data folders (`~/Documents/Cognify`, `~/Library/Application Support/Cognify`, including `claude-workspace`), `COGNIFY_*` overrides, the `cognify-canvas://` scheme, the `cognify` MCP server, the persona's name; deployment target macOS 27.0 (the macOS 15 and 26 availability checks and the pre-glass fallbacks are gone; the speech player uses the throwing AVAudioEngine calls). Typechecks, `npm test` and the canvas check pass; not yet run in the app.
2. ✅ Hold fn (🌐) for push-to-talk (2026-11-13): hold fn to talk, tap it for a spoken guide's next steps (or to stop a reply), fn+S queues a screenshot. Settings → Shortcuts can switch to Right Option (saved, applied live). While macOS's "Press 🌐 key to" isn't Do Nothing, Settings and the island say so, with a button to Keyboard settings. Curzor keeps Control+Option, so the two apps run side by side (while Curzor runs, hovering the notch opens only Curzor's island). A press does nothing until fn has been held alone for 150 ms, and only a clean release stops a reply, so fn+arrow, fn+Delete and the F-keys stay free. See "The talk key" under Voice Pipeline. Typechecks; not yet run in the app.
3. ✅ Carry over the three Curzor fixes (plan §6.5) (not yet run in the app): drawing marks written without `draw:` or as `[[[draw:` are repaired, marker-shaped text is kept out of speech, and the TTS socket takes 16 MiB messages.

Phase 0 checks (2026-11-13, after the review fixes): `npm test` 148/148, Swift typecheck 0 errors and 0 warnings, canvas check 22/22, swift-checks 60/60, `npm run harness` 91/91; xcodegen leaves the project unchanged. Nothing has run in the app yet.

Phase 1 checks ("ink and living light", see Look and feel; 2026-11-13, after the review fixes): Swift typecheck 0 errors and 0 warnings, swift-checks 60/60, the bridge's tests 148/148 (a private build), 52/52 UI snapshots rendered and looked at; xcodegen lists every `Cognify/*.swift`, `EdgeGlow.metal` and the AccentColor setting. The persona harness wasn't run after its subject wording. Nothing has run in the app yet.

### Inherited from Curzor (built before the fork)

Phase 1 (Claude Code companion core), built in order, each step working before the next:

1. ✅ Text-only bridge with resumable chats — bridge, chat storage, panel chat UI, bridge harness
2. ✅ Voice — Scribe realtime STT, sentence-streaming TTS, hotkey cancels instantly, latency measured
3. ✅ Screenshots — `take_screenshot` / `view_screenshot` tools, Ctrl+Option+S pending queue (fn+S in Cognify), all monitors with the cursor's marked primary, per-chat numbering, background naming (toggleable)
4. ✅ Pointing — `[[point:…]]` markers in the reply (was a `point_at` tool until 2026-10-17), only against a screenshot from the current turn
5. ✅ Cleanup — nothing to remove (Cognify never had Clicky's Worker, PostHog or Sparkle; verified by search); docs pass done

Phase 1 is complete in the bridge harness. Screen capture and the pointer animation can only be verified in the app (they need Cognify's Screen Recording permission).

Phase 2 (UI: Dynamic Island + full app), in this order. HeyClicky's layout and behavior were replicated first; the user then asked for their own look, **"Pro Black"**: it should feel like Apple made it for the MacBook Pro and match the Pro Black wallpaper (approved 2026-10-16, details in `DesignSystem.swift`).

1. ✅ Design tokens: `DesignSystem.swift`, Pro Black
2. ✅ Chat row: `ChatRowView.swift`, one component for every list
3. ✅ Mini + compact island: `CompanionIslandController.swift`, `CompanionIslandView.swift`
4. ✅ Expanded island (sidebar + conversation, typing without opening the full app): `ConversationView.swift` + `ExpandedIslandContent` (user confirmed on screen 2026-10-17)
5. ✅ Full app window + chat view (markdown via swift-markdown, inline screenshots, queue indicator, model picker, rename/delete, settings): `AppWindowControllers.swift`, `FullAppView.swift`, `SettingsView.swift`, `MarkdownMessageView.swift` (user confirmed on screen 2026-10-17)
6. ✅ Transitions and polish (user confirmed on screen 2026-10-17):
   - App icon in Pro Black, rendered by `tools/make_app_icon.swift` into `Cognify/Assets.xcassets`.
   - Pop-out morph: the window starts over the expanded island's frame and grows to its own (`FullAppWindowController.show(growingFrom:)`).
   - Cut/Copy/Paste/Select All/Undo in the island's text fields: `IslandPanel.performKeyEquivalent` sends them down the responder chain, because the island takes typing without activating Cognify, so the menu bar isn't in play.
   - Code boxes have Save… (`NSSavePanel`; Claude still can't write files). The persona tells Claude to put a requested file in one language-tagged block, with a four-backtick outer fence when the file has code blocks of its own; harness check "file request → whole file in one tagged code block". The island stays open while the Save dialog is up.
   - Voice never reads code blocks: `SpokenReplyTextFilter` drops fenced blocks from what goes to ElevenLabs (it streams; only a line starting with backticks or tildes is held until it's clear). The persona tells Claude to still write a requested file as a block by voice and say one short line about it; harness check "voice file request → block plus a short spoken line".
   - Voice never reads marker-shaped text (Cognify Phase 0, 2026-11-13): `SpokenReplyTextFilter`'s stages run code fences → `MarkerShapedTextSpeechFilter` → citation links. After `[[` the text is held until `]]` (a line break, or 600 characters, lets it go as it was). The span is dropped if it starts with a marker word and a colon (`point`, `guide`, `step`, `canvas`, `draw`, `lesson`), with a mark verb and a number (`box 5,…`; also `circle`, `line`, `label`, `arrow-to`), or holds three or more comma-separated numbers; a span the reply ends inside is dropped by the same test. Anything else is spoken without its brackets (`[[Daily note]]` → "Daily note"). Why: in Curzor (2026-11-12) Claude wrote canvas marks without `draw:`, the bridge let them through as text, and the voice read every coordinate aloud. Checks: `tools/swift-checks/run.sh`, which feeds that real reply in 1-, 2- and 5-character chunks and whole.
   - Full window sidebar is a `List(.sidebar)` (keeps rows inside the floating sidebar's margins), 270–400 pt wide; a row's name has layout priority over its time.
   - Dock icon: `AppWindowPresence` sets `NSApp.applicationIconImage` when switching to `.regular` (the tile was blank on macOS 26 otherwise).
   - Claude's state: "Starting Claude…" or "Claude isn't available: …" above the composer, and "Claude unavailable" in the compact island's header.
7. ✅ Old menu bar panel removed; the status item is a menu: Open Cognify / Settings… / Quit (`StatusItemController.swift`). First launch with missing permissions opens Settings. (user confirmed on screen 2026-10-17)

Phase 3 (Quick Step Guide, spec from the user 2026-10-17), in this order:

1. ✅ Lists from the chat + persistence (bridge only, harness `guide` mode 10/10): `guideMarkers.ts`, `guideStore.ts`
2. ✅ Island display: `QuickStepGuideView.swift` (mini wings: current step + progress; compact opens with the guide card on top of the chats; expanded island under the chat list; full window inspector). Ticking from the card already works (one command); step 4 adds asking from the guide
3. ✅ Floating guide panel: `FloatingGuidePanel.swift` (pop-out button or drag the guide's header out of the island; never steals focus; remembers its position; dock back or close; closes when the chat changes)
3b. ✅ Reveal and spoken steps (the user, 2026-10-18): a new guide opens the island by itself showing just the steps, with a countdown bar and Keep; by voice, Claude says the first three steps and a tap of the talk key (Control+Option in Curzor, fn in Cognify) gets the next three
4. ✅ Ticking and asking from the guide: hover a step → ask button → a field under the step (typed, the field's hold-to-talk mic, or the talk key, fn, while it's open), sent with `aboutStepId`. The answer streams in under the step; over 280 characters or with code it says "Answered in the chat" (Open, in the floating guide, opens the expanded island). Only where steps wrap (sidebar, inspector, floating); compact and reveal keep fixed one-line rows
5. ✅ In-place edits (only where steps wrap): double-click a step's text or right-click → Edit Step / Add Step Below / Ask / Delete Step; "Add a step" at the end; drag a step onto another's place to reorder (`GuideStepDragItem`, Cognify's own exported type `com.arunsanjay.cognify.guide-step`, declared in project.yml, so it never drops into other apps). Claude's later edits and additions glow for 4 s (`recentlyChangedGuideStepIDs` from `changedStepIds`; a new guide's own steps don't, `guideCreatedDuringTurnID`)
6. ✅ Step pointing (`GuideStepTargetFinder.swift`): a step's `target` is found on screen by Accessibility (the user's app's tree: titles, descriptions, values of on-screen elements and its menu bar's top items; ~tens of ms), then Vision text recognition on a fresh capture without Cognify's windows (~hundreds of ms), then Haiku (`locate_on_screen`, `bridge/src/screenTargetLocator.ts`, ~3 s; on the user's System Settings screenshot it hit "Software Update" within 5 px and said "none" for a missing "Sync"). Hover a step for 0.3 s → Accessibility and text only, quiet if they miss; click its text or target chip → all three, and "Can't see “X” on screen…" if none finds it; ticking a step points at the next step's target the same way. Matching: case, accents, a trailing "…"/":" ignored, whole words only, an exact label wins, ties go to the smaller element
7. ✅ Computer-use compatibility test and report (for Phase 4): `docs/curzor-history/phase4-computer-use-report.md`. Built-in computer use is interactive-CLI only (not in Agent SDK sessions); it hides every app except the host terminal (Cognify included); its synthetic key events pass through our push-to-talk tap; it consumes Esc globally during its turn. Recommendation: our own Accessibility-first control tools via SDK MCP tools. Live check by the user pending

Out of scope in Phase 3: Claude ticking steps by watching the screen, Claude performing steps, canvas, prep mode, agents.

**Phases 5, 6, 7 and 4** (the user's "Curzor Build Plan: All Phases", handed over 2026-11-07 to be built without them; build order 5 → 6 → 7 → 4, Phase 4 last because it controls the real mouse and keyboard). The plan asks to plan first and push back; the decisions and push-back are in `docs/curzor-history/build-plan-phases-5-7-4.md`.

0. ✅ Fix pass (2026-11-07, from a full review): a new chat now resumes after its Claude Code process dies (it used to retry with the same `sessionId` and fail forever); turns are named by the app (`send_message.turnId`) and a superseded or cancelled reply is settled locally, so its late `turn_finished`, text and points never land on the next turn; a bridge crash mid-reply ends the turn instead of leaving "thinking"; sends and chat opens run one at a time in the bridge; a failed guide command no longer breaks every later send; guide commands carry `guideId`; an unclosed marker drops only itself; one bad line in `messages.jsonl` no longer makes a chat unopenable; the event tap runs on its own thread; a quick Control+Option tap never reports a "silent microphone"; Control+Option+S and other apps' Control+Option shortcuts no longer cut a reply off; guide ask/edit fields keep the island open and own Esc, and show in only the card they were opened from; the island no longer flickers or eats clicks on displays without a notch; a click on the compact header pins it; the Dock icon goes away after closing a minimized window; dragging a step down lands where the line shows; the conversation stops jumping to the bottom while you scroll up; voice levels redraw only the bars. Offline tests: `npm test`. Harness: `recovery`.

Phase 5 (canvas, spec from the user's build plan; see "Canvas (Phase 5)" below):

1. ✅ Canvas layer, format, persistence: `canvas-web/` (Excalidraw 0.18.1 in a web view), `CanvasWebView.swift`, `bridge/src/canvasStore.ts` (`canvases/` per chat, plain `.excalidraw` files)
2. ✅ Claude's building blocks + automatic layout: `canvasMarkers.ts`, `canvasLayout.ts` (flowchart, tree, cycle, sequence, timeline, stack, compare; never overlapping, unit-tested; text width calibrated against Excalidraw in headless Chrome)
3. ✅ Blank board: the full window's right pane beside the chat, and the expanded island (Chat | Canvas)
4. ✅ Screenshot annotation: `[[canvas:new screenshot N|…]]`, marks in that screenshot's pixels
5. ✅ Live-screen drawing: `LiveCanvasOverlayController.swift`, one transparent click-through panel per display
6. ✅ Voice sync + interrupt: canvas events at their place in the text, drawn when the voice gets there; an interrupt holds back what wasn't drawn, Claude answers, offers to carry on, and carrying on draws the rest (harness `canvas` 8/8)
7. ✅ Manual tools and Claude seeing edits: select, pen, box, circle, arrow, text, eraser, colors, undo/redo; the scene and a PNG go with the next message; the user's shapes are u1, u2… and Claude's arrows connect to them

Phase 6 (projects + prep, contract `docs/curzor-history/phase6-spec.md`; see "Projects, Prep and Lessons (Phase 6)" below). Built 2026-11-07…09 without the user, checked by the harness 2026-11-12. Not yet checked on screen by the user.

1. ✅ Projects: folders with instructions, default model, linked folders and their own chats; move a chat in and out (`projectStore.ts`, `chatStore.ts`)
2. ✅ Materials: text from PDF (PDFKit helper, page labels), slides, documents, notes, Excalidraw and images (Haiku); BM25 search; the materials tools; citations as chips that open the page (`materials/`, `MaterialViewerWindow.swift`)
3. ✅ Prep: Opus in the background, one job at a time, resumable stages, "check the plan first" with the plan editor, `queue_prep` from a chat, notifications (`prep/`, `PrepSheetView.swift`, `LessonPlanEditorView.swift`)
4. ✅ Live lessons: lesson turns through the reply pipeline (canvas on the spoken word, walkthroughs in the guide), pause on push-to-talk and resume from what was heard, checks with retry/passed/struggle, progress survives a restart, learner notes feed the next prep (`lessons/`, `LessonControlsView.swift`)
5. Full window: chats grouped by project, the project page, Move to Project; island prep progress (`ProjectPageView.swift`, `ProjectsSession.swift`). Written and typechecks; not yet run in the app (the Swift parts of 2–4 too: citation chips, the prep sheet, the plan editor, lesson controls)

Harness: `projects` 13/13, `lessons` 12/12, `prep` 6/6 (plan check → approve an edited plan → concept sheet and units by Opus → ready, about 2.5 min for a two-unit lesson). Offline: `npm test` 136/136.

Curzor's own next phases (7, lectures and agents; 4, computer use) are not Cognify's roadmap: what comes next is Phase 0 above, then the plan's phases.

## Architecture

```
Cognify.app (Swift, menu bar)                       bridge/ (Node + TypeScript, Claude Agent SDK)
──────────────────────────────                     ──────────────────────────────────────────────
hold fn ────────▶ PushToTalkAudioRecorder           one warm Claude Code process for the active chat
                    └─▶ ElevenLabsScribeTranscriber  custom persona, no built-in tools, dontAsk
                          └─ transcript ───────────▶ send_message (voice | typed)
Island / window text field ────────────────────────▶ send_message (typed)
fn+S ─▶ ScreenCaptureService ─ queue ──────────────▶ send_message(attachedScreenSets)
ScreenCaptureService ◀── capture_screens_requested ─ take_screenshot tool
                     ───── screens_captured ───────▶ saved as the chat's next screenshot
ElevenLabsStreamingSpeechPlayer ◀── text_delta ───── streamed reply
Cursor overlay ◀── point_at (global coordinates) ─── [[point:…]] marker in the reply
Panel + cursor overlay ◀── chat_updated / turn_finished / screenshot_saved
                    ⇅ newline-delimited JSON over the bridge's stdin/stdout
```

- **App type**: menu bar only (`LSUIElement`), not sandboxed (it launches the bridge and writes `~/Documents/Cognify`).
- **UI**: SwiftUI hosted in AppKit panels. A borderless non-activating `NSPanel` for the notch island; one transparent click-through `NSPanel` per display for the cursor companion; ordinary `NSWindow`s for the full window and Settings.
- **Concurrency**: every type is `@MainActor` by default (`SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`). Code that runs on the audio thread or a websocket queue is explicitly `nonisolated` and keeps its mutable state on a private serial queue.
- **Models**: Claude Code aliases `sonnet` (default), `opus`, `haiku`, switched mid-session with `setModel`.

### Claude Bridge (`bridge/`)

The app launches it once (`node bridge/dist/src/main.js`) and keeps it running; it exits when its stdin closes (app quit), backing up the active transcript first.

**Transport**: newline-delimited JSON. Every command carries a `requestId` and gets exactly one `reply`; turn output streams as `event` lines (`turn_started`, `text_delta`, `turn_finished`, `chat_updated`). `bridge/src/protocol.ts` is the source of truth; `ClaudeBridgeClient.swift` mirrors it. Logging goes to stderr only (forwarded to the Xcode console with a 🌉 prefix).

**Sessions**: one warm Claude Code process for the *active* chat. `query()` runs in streaming-input mode (the prompt is an async queue the bridge keeps pushing into), and `startup()` pre-warms the process when a chat is opened (cold start is ~3 s). Switching chats closes the old process and warms the new one. Sending while a reply streams interrupts it first and keeps `messages.jsonl` ordered; sends (and chat activations) run one at a time, so two at once can't both pass the "is a turn running?" check, and a turn registers itself before the cold-start wait so an interrupt or a second send during those ~3 s sees it. A turn can never hang: if Claude Code exits mid-reply, fails to start, or sends nothing for 90 s, the turn ends with `completionStatus: "error"` and the next message starts a fresh process on the same session (each process gets its own input queue, so a dead one can't swallow the next message). The fresh process resumes whenever a transcript exists, even for a chat that started with `sessionId` (Claude Code refuses to create a session whose ID is in use; harness check "a new chat recovers after Claude Code dies, and remembers").

**Turn IDs come from the app** (`send_message.turnId`, echoed in every event of the turn). When a new message supersedes a reply, or the hotkey cancels it, the app settles that reply locally (its text so far becomes an interrupted message, as the bridge saves it) and stops treating its turn as active, so its late text, points and `turn_finished` are ignored rather than applied to the next turn.

**Session configuration** (`claudeChatSession.ts`), every item verified by the harness:
- `systemPrompt: { type: "custom", snapshot: false }` fully replaces Claude Code's coding-agent prompt with the companion persona (`companionPersona.ts`); `snapshot: false` lets existing chats pick up persona and tool changes from later steps.
- Each user message is prefixed `[voice]` or `[typed]`. Voice replies are spoken-style (usually one or two sentences, under about 40 words; no markdown; never read code aloud; the first sentence is the answer); typed replies are just as direct, with markdown only when it helps and full explanations only when asked.
- **Persona: a friend, short.** Three versions so far (history at the top of `companionPersona.ts`):
  1. A "companion and teacher". Too much; "can you move the mouse?" got 127 words.
  2. "Answer what was asked and stop." Short, but the user found it "robotic and weird", "like Claude Code".
  3. Now a friend with a personality: warm, a bit playful, honest with opinions, never flattering, short by default. It reacts like a person ("oof, that's annoying"), varies its openers, and never wraps up with "hope that helps" or "want me to...". No coding-agent phrasing ("I'll", "Here's what I found"). Built from research into Clicky's open-source voice prompt, ChatGPT's voice mode and personality presets, OpenAI's voice prompting guide, the ElevenLabs agent and TTS guides, and Hume EVI. A misheard word whose meaning is clear from context ("loss" for "laws") is answered as meant, without pointing it out (the user, 2026-10-17: that's the dictation's mistake, not theirs; Claude already understands it, it only needed to stop saying so). Only a transcript that really doesn't make sense gets a casual "didn't catch that"; English unless asked otherwise.
  - Check changes with `npm run harness -- persona`. It checks word budgets, claimed abilities, and assistant phrases.
- **No hidden thinking** (`thinking: { type: "disabled" }`). In a step-by-step pointing request, Sonnet explained step one only in its thinking (7.6 s of silence), then pointed at step two, and only spoke after the last point.
- **The persona states what Cognify can and can't do** (`currentAbilities` in `companionPersona.ts`). Update it whenever a tool is added. Claude Code attaches a coding-agent environment note to every user message (working directory, shell, OS, plus the date and the account email). There is no SDK option to remove it with a custom prompt, and the first persona read it as "I have a shell and can edit files". The persona says these notes grant no abilities.
- `tools: []` removes every built-in tool. The only tools are the in-process MCP server `cognify` (`companionToolServer.ts`): `mcp__cognify__take_screenshot` and `mcp__cognify__view_screenshot`, each with `alwaysLoad: true` (Claude Code can otherwise defer MCP tools behind its ToolSearch tool, which `tools: []` removes).
- `settingSources: []`, `strictMcpConfig: true`, and flag settings `disableClaudeAiConnectors: true`, `syncClaudeAiSkills: false`, `syncClaudeAiPlugins: false`. Without these the account's claude.ai connectors (Gmail, Drive, Canva…) are injected as tools even with `tools: []`.
- `permissionMode: "dontAsk"` + `allowedTools: ["mcp__cognify__*"]`: anything not pre-approved is denied, never prompted, so a headless session can never stall.
- `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` are stripped (Claude Code prefers an API key over the subscription when one is present). Init reports `apiKeySource: "none"` on the subscription.

**Session IDs**: the bridge generates each chat's UUID and passes it as `sessionId` on first launch, so the chat folder exists before Claude has ever replied; afterwards it uses `resume`. Verified: resume keeps the same session ID (only `forkSession` issues a new one), so one ID identifies a chat forever.

### Screenshots and Pointing

**Capture** (`ScreenCaptureService.swift`, in the app because the Screen Recording permission belongs to Cognify.app): ScreenCaptureKit's `SCScreenshotManager`, every display, Cognify's own windows excluded, mouse cursor included. Each display is a JPEG (quality 0.82) of at most **2000 px on its long edge**, never upscaled. Why 2000: Claude 4.7+ models see up to 2576 px, but once a request carries more than 20 images the API rejects any image over 2000 px. Claude Code resends the whole chat every turn, so a screenshot-heavy chat would start failing. At 2000 px Claude sees exactly the pixels we stored, so point coordinates map straight back to the screen. The display under the cursor is marked and always becomes **display 1**. Files wait in `~/Library/Application Support/Cognify/screenshot-staging/` until the bridge moves them into the chat folder (the staging folder is emptied at launch).

**Who decides when to look**: Claude, through the `take_screenshot` tool; the app does no keyword matching. The tool emits `capture_screens_requested`; the app captures and answers with `screens_captured` (or an error message, e.g. no permission, which Claude then explains). The bridge waits up to 20 s.

**fn+S** (Right Option+S when that's the talk key; Curzor's is Control+Option+S): an active CGEvent tap swallows the S so the front app never sees it. The chord starts as a push-to-talk press (the talk key comes first), so that recording is dropped silently and the release doesn't send a voice turn. The tap runs on its own thread and only decides whether to swallow; everything else happens on the main thread afterwards, so no keystroke on the Mac waits for Cognify. Any other key, modifier or media key during the hold (fn+arrow is Page Up and friends, fn+Control+arrow tiles a window, fn+Shift+A shows Apps, fn+F11 is volume down with standard F-keys) means the chord was someone else's shortcut: the hold is dropped silently. Captures queue in the app (shown above the composer, clearable) and go with the next message, typed or spoken. The bridge numbers them and puts their images in the user message after the text.

**Numbering and files** (`screenshotStore.ts`): one screenshot = every display at one moment. Numbers are per chat, start at 1 and are never reused, so "go back to screenshot 3" always means the same image. `view_screenshot(number)` re-reads it from disk. Claude may also answer from the image still in its context, which is fine. Files are `003.jpg` (display 1) and `003 (display 2).jpg`; the index `.screenshot-index.json` holds descriptions and display geometry. Folder renames are handled by the chat store; a screenshot file renamed by hand is found again by its number prefix.

**Background naming** (`screenshotNamer.ts`, Settings toggle, on by default): after a screenshot is saved, a one-shot Haiku query (no tools, `persistSession: false`, same isolation as chats) returns 2–6 words. The files become `004 DaVinci Resolve color page.jpg`. It never delays a turn. File extensions seen on screen are stripped from the description (otherwise "beach-sunset.jpg" produced `….jpg.jpg`).

**When to point**: at every place the reply mentions on screen, unprompted, not just the thing asked about (the user, 2026-10-17: it pointed at the paragraph they asked about but not at "the definition just above that"). Harness check "points at each place it mentions, unprompted".

**Pointing** (`replyMarkers.ts`): Claude writes its normal reply and puts `[[point:SCREENSHOT,DISPLAY,X,Y|LABEL]]` right after each sentence that mentions a spot. The bridge strips markers from the stream (never shown, spoken or saved; `fullText` and messages.jsonl are marker-free) and emits `point_at` at the marker's place in the text. Why markers, not a tool: as a `point_at` tool, Claude often made several calls in parallel with no text between them; only the first could be used, and the sentences meant to go between them were lost (probe on the user's textbook page: 1–5 points per run, parts of the explanation missing; with markers: 6–7 points every run, none lost, all on target). Clicky uses one `[POINT:x,y:label]` tag at the end of a reply; markers are that idea after every sentence. A marker is dropped (logged as `[point] dropped …`) when its screenshot isn't from this turn, the display or coordinates are out of range, or it comes fewer than 4 words after the previous one. Claude gives pixel coordinates in that display's image. The bridge converts them to AppKit global coordinates using the display frame stored with the screenshot and emits `point_at`. The cursor overlay flies the companion from the cursor to the target on a gentle arc (or fades in on another display), lands with two spectrum ripple rings, and shows the label beside it (the flight: "Surfaces" under Look and feel). Later points in the same reply fly on from the previous target, not back from the cursor (`CompanionPointerTarget.previousGlobalPoint`; the user, 2026-10-17: a walkthrough should move spot to spot). It stays at least 8 s, plus as long as the voice is still speaking, plus 2 s; or until the next press.

**Pointing in step with the voice**: the sentence before a marker arrives seconds before the audio, so moving the pointer on arrival ran ahead of the voice and broke walkthroughs.
- In a spoken reply, the coordinator hands the point to `ElevenLabsStreamingSpeechPlayer.runWhenSpeechReachesCurrentText`. It flushes any unspoken text and ties the point to the start of the last sentence sent.
- Each ElevenLabs audio message carries `alignment.chars`, the exact text it speaks. Counting those characters (Unicode scalars, the same count used for the text sent) tells which buffer holds that sentence, and the point runs when that buffer starts playing.
- Typed replies, or anything when nothing is playing, point immediately. Cues never get lost: on stop they're dropped with the audio; if the audio is lost, or the reply ends first, they run.
- The persona: pointing supplements the reply and never changes it (the user, 2026-10-17: with pointing it "explained stuff just so it could point"). Write the reply you'd give without pointing; a marker after each sentence that mentions a spot; no setup-only lines ("Now the diagram."). Harness checks: walkthrough explains each thing before the next point; points unprompted at each place mentioned; no setup-only lines. `npm run harness -- probe` runs one question against any screenshot and prints the reply split at each point, with image coordinates.

**Speaking around tools**: the persona says a short, varied phrase ("One sec.", "Lemme see.") before `take_screenshot`. When a tool call starts after text, the bridge inserts a paragraph break into the stream. The speech player treats a line break as a sentence end, so that text is spoken immediately instead of waiting through the tool round trip.

Verified by the harness against fake displays with known layouts (`bridge/harness/fixtures`, made by `makeScreenshotFixtures.swift`):
- Claude looks only when the question needs it, and sees both displays.
- "Where's the export button?" by voice: it said "It's the blue button in the top right…" and then pointed inside the button.
- Two queued (fn+S) captures were described and then renamed descriptively.
- "Go back to screenshot 1" works after the chat folder is renamed.
- A failed capture is explained, with no stall.

### Look and feel: "ink and living light" (Cognify Phase 1)

Curzor's Pro Black, evolved (plan §7; the user: "make it like Wispr Flow… dark… but also use this Apple Intelligence type of glow", and "the UI right now is fine"). The island and the layouts stay; the palette, the accent and the glow change. Glow always means state.
- **Tokens**, in `DesignSystem.swift` (`CognifyDesign`): ink surfaces (window #0B0B0F, surface-1 #141419, cards #1B1B22, hairlines white 8%/14%); text #F5F5F7, then white at 64% and 48% (the spec's 40% failed WCAG AA at 3.8:1); Cognify's own spectrum (Indigo #6C7CFF, Violet #A56BFF, Rose #FF5C9A, Amber #FFB15C, Mint #3FE0B0), for glow only; Violet is the one accent (it replaced #0A84FF), with ink text on it (`textOnAccent`, because white on Violet is 3.4:1); it's also the app's AccentColor (`Cognify/Assets.xcassets`, `ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME` in project.yml), so AppKit's parts (alerts, open and save panels, focus rings, text selection) are Violet too, and every hosting root with controls sets `.tint(CognifyDesign.Palette.accent)` (system default buttons still draw white on it); meaning colours `correct`/`almost`/`wrong` (#FF6464)/`info`; type: `overlineStyle()`, `tutorProseStyle()` (New York 15 on an exact 22 pt line), `heroMetric`, code in SF Mono 12.5; motion and glow numbers in `Motion` and `Glow`. Old token names were kept, with new values, so existing views changed colour without edits.
- **Shared components** (pure views of plain values; animated ones take `fixedTime:` and `reduceMotion:`):
  - `DesignGlow.swift`: `GlowState` (idle, listening, thinking, speaking(level), screenCaptureFlash, drawingLive, plus highlight for the hero card), which says how each state looks; `.spectrumGlowBorder(shape, state:)`, three strokes of one turning angular gradient (`fadesOutTopEdge:` for the island's top edge); `ShimmerText`.
  - `DesignVoiceIndicators.swift`: `AudioLevelBars` (14 bars, rise 55%, fall 22% per frame), `ThinkingDots`, `VoiceActivityIndicator`.
  - `DesignCards.swift`: `CognifyCard`, `OverlineLabel`, `HeroMetric`, `SampleBadge` with `SampleDataFootnote` (sample data always carries both), `CognifyMeaning` with `MeaningLabel`.
  - `DesignCharts.swift`: `Sparkline` (Catmull-Rom) and `StreakHeatMap` (7×12, five Mint steps).
  - Each timeline is paused while its glow holds still. Under Reduce Motion nothing turns or sweeps; the glow pulses instead.
- **Screen-edge glow**: `EdgeGlowOverlayController` (`start()`, `show(_ state: GlowState)`, `hide()`, `flashScreenCapture()`, `stop()`; the API is in its header comment). `CompanionCoordinator` owns and drives it (`startScreenEdgeGlow`): listening; thinking (transcribing too); speaking, with the voice's level smoothed (quick to rise, slow to fall, in 0.02 steps; the raw ~23 Hz level flickered); a steady low glow while a canvas is open on the live screen (the voice wins while it talks); off when idle. A 300 ms Mint flash follows every screenshot that leaves the Mac: fn+S, Claude's `take_screenshot`, the live drawing sent with a message, and the capture sent to Haiku to find a guide step's target (not the on-device text search a step's hover runs, which would flicker). Settings → Companion → "Screen-edge glow" (`screenEdgeGlowEnabled`, UserDefaults `screenEdgeGlowEnabled`, on by default) turns all of it off.
  - One click-through, non-activating panel per display at `.floating − 2`, below every Cognify panel, on all Spaces.
  - Fades in over 0.35 s and out over 0.6 s, and is ordered out when nothing glows.
  - The pixels are one `[[stitchable]]` colorEffect shader, `EdgeGlow.metal`: alpha = I·exp(−d/σ), brought to 0 at 3σ, where it returns early.
  - Kept out of Claude's screenshots, because `ScreenCaptureService.captureAllDisplays` excludes Cognify's whole bundle (only the live canvas's panels are let back in).
- **Full window shell** (`FullAppView`; plan §7 "Main screens"):
  - The sidebar, top to bottom: Today, Learn, Map, Practice (`SidebarDestinationRow`); **Library**, the subjects with their chats folding under them, and New Subject…; **Chats**, the chats outside a subject; Settings at the bottom. Rows draw their own hover and Violet selection (`FullWindowSidebarRows.swift`), out to the search field's edges: the List puts its cells 16 pt in from the column's edges and the search field 10 pt in, so `sidebarRowChrome()` gives rows −6 pt horizontal insets (`FullWindowSidebarMetrics`, measured in a window laid out offscreen); Settings at the bottom is padded to match. Searching hides the four screens.
  - "Subjects" in all user-facing text, including the bridge's errors the app shows and notifications; code identifiers, storage and the protocol stay "project" (`ProjectSummary`, `projectId`, `~/Documents/Cognify/projects`, `list_projects`). The persona calls them subjects and tells Claude the tools' "project" means a subject; the tool descriptions and the prep prompts still say project. "No project <id>" stays as it is: `prepRunner` matches it.
  - The detail pane shows one `FullWindowDestination` (`FullWindowNavigation.swift`, owned by `FullAppWindowController`, remembered in UserDefaults as `fullWindowDestination`; a first launch opens Today). Screens cross-fade (0.18 s). Popping out of the island, opening a chat, a new chat, or Claude opening a board while the window is on screen shows the conversation; a notification or the island's prep chip shows the subject's page. A restored subject page whose subject is gone gives way to the conversation once the subjects have loaded (`ProjectsSession.hasLoadedProjects`), and a subject page loads its lessons and materials only once its subject is known (so one restored before the bridge is ready loads when it is).
  - Replies count as read in the window only while it shows the conversation (`AppWindowControllers`); Claude's boards go to the window whenever it's on screen. So the window switches the chat first and then shows the conversation (`openChatThenShowIt`, `createNewChatThenShowIt`; the subject page's chat rows too): the other order marked the chat being left as read. Deleting the active chat opens the next one as read only if a conversation view shows it.
  - **Today, Learn, Map, Practice are honest placeholders** built from the shared cards: every number is sample data with `SampleBadge` and a `SampleDataFootnote` naming the phase that brings the real data. Today: a disabled "Start today's session" hero with a still component glow (it can't be started before the placement test, so it doesn't beckon), due reviews, gaps fixed, exam, the streak heat map, and Progress (mastery by strand, weekly time, misconceptions). Learn: Phase 5's empty state with Start a Chat. Map: Phase 2's empty state and its legend (mastered glows Mint, ready-to-learn breathes Violet, gaps Amber with "from class 8"). Practice: Phase 3's empty state with a sample skill list and practice card. Each screen is a pure `…ScreenContent` view (what the snapshots draw) inside a thin scrolling `…View`.
  - **Typography**: the window's conversation sets `markdownProseStyle` to `.tutorProse`, so replies are New York 15 on an exact 22 pt line, with SF Pro headings, SF Mono 12.5 code blocks, SF Mono 13.5 inline code, monospaced list numbers and Violet links; the island keeps `.interface` (SF Pro 14). While a reply hasn't started, `ReplyThinkingIndicator` (thinking dots and a shimmering "Thinking…") stands in, in the island too.
  - The subject page, Prepare a Lesson and the plan editor use the tokens: surface-2 cards with overline titles (`ProjectPageCard`), surface-1 wells and footers, `CognifyProminentCapsuleButtonStyle` (Violet, ink text) and `CognifySecondaryCapsuleButtonStyle` (solid graphite: these sit on reading surfaces, where the spec keeps Liquid Glass out), Violet prep progress. Both styles live in `FullWindowScreenParts.swift`.
- **Surfaces** (pointer, canvas palette, guide, lesson controls, material viewer, Settings; not yet checked in the app):
  - **Pointer flight** (`CompanionPointerFlight` in `CursorCompanionView.swift`, pure functions of the time since it set off): 0.7 s ease-in-out (`UnitCurve.easeInOut`) along a quadratic Bézier whose control point sits 20% of the distance to the side (up the screen when it can), leaning up to 10° into a sideways flight. Landing: a spring pop anchored at the tip (+18%, settled in about 0.5 s) and two spectrum ripple rings over 0.5 s, the second 0.15 s later; the label slides in; then a faint spectrum halo breathes round the tip while it stays. No start on this display: it fades in at the target over 0.2 s. Reduce Motion: no travel, pop, rings or slide; a fade, and a halo whose opacity pulses (1.6 s). Where and when it points is unchanged (the coordinator's `pointerTarget`); the start point and time are fixed on the flight's first frame, so it never chases the live cursor.
  - **Pointer look** (`CompanionPointerStyle.swift`): Violet (default), Indigo, Rose, Mint, Black, each a three-stop body (lit tip, colour, a touch of the next spectrum colour); Curzor's saved names (purple, blue, red, green) load as the nearest. The pointing label and the activity pill are solid ink (surface-1), the label rimmed in the pointer's colour; the pill holds `VoiceActivityIndicator` (14 white bars, thinking dots for transcribing and thinking, Rose → Amber bars following the voice) with the state's `spectrumGlowBorder`, a Mint camera for screenshot and on-screen-search notices, and a 20% soft-red tint for problems. Notices wrap to two lines and live words keep their newest end (`WidthCappedLayout`).
  - **Canvas palette** (`CanvasToolPalette` in `CanvasPaneView.swift`; the live canvas's toolbar uses the same pieces): Liquid Glass in one `GlassEffectContainer(spacing: 12)`, the groups 12 pt apart: capsules for the tools, the pen colours and history (undo, redo, fit, more), and a `.glass` close button, each with a `glassEffectID`. The colours morph out of the tools, to their left, while pen, box, circle, arrow or text is picked (a colour only ever applied to what's drawn next) and back in for select and the eraser; their slot keeps its width, so no button moves (Excalidraw goes back to select after every shape on a board, and the tools used to slide about 148 pt each time). The selected tool is ink on a Violet capsule that slides between tools; buttons inside a capsule are plain (no glass on glass). In a pane too narrow for both, the canvas title gives way (`ViewThatFits`). The live toolbar's glass is tinted dark, because it floats over any app.
  - **Guide** (`QuickStepGuideView.swift`): `QuickStepGuideCard` is a thin wrapper that reads the coordinator into `QuickStepGuideCardState` and `QuickStepGuideCardActions` for the pure `QuickStepGuideCardContent` (what snapshots draw). Island cards are surface-1 with a hairline; the floating panel's card is solid surface-1 with a strong hairline (`floatingGuideCardSurface()`); Violet ticks, current step number and progress ring; the count as an overline; "All done" and a finished ring in Mint; a step Claude just changed washed in Indigo; answers on surface-2; Violet focus rings; the design's thinking dots and level bars instead of a spinner and the island's `VoiceBars`. Where steps wrap, the title may take two lines.
  - **Lesson controls** (`LessonControlsBar`): a surface-2 card in the window, surface-1 in the island, each with a hairline; play is solid Violet with an ink icon (glass on a card is what the spec rules out); Violet unit dots and ring, Mint once finished; "Your turn" in Indigo, a retry in Amber; "End lesson" on a soft-red tint. `GuideProgressRing` and `LessonProgressRing` are shared with the island and the subject page, which turned Violet with them.
  - **Material viewer**: a page shown as text is an overline ("SLIDE 12") over a solid surface-1 sheet (`MaterialPageTextContent`); a missing file's symbol in Amber; Violet tint.
  - **Settings**: still the system's grouped form, on the window's ink (`scrollContentBackground(.hidden)`) with a Violet tint, overline section titles (`SettingsSectionHeader`), `SettingsKeycap`, `SettingsPermissionRow` ("Granted" as a Mint `MeaningLabel`) and `SettingsNoticeBanner` (the fn notice in Amber). The Companion section's footer names each toggle (keep the companion next to your cursor; screen-edge glow).
  - Snapshots: `tools/ui-snapshots/Cases/SurfaceCases.swift` (`surface-…`): the flight as an onion skin and frame by frame, the landing close up, Reduce Motion, the colours on dark and white, the pill's states, the guide card floating and in the island, the lesson controls, the palette (glass drawn flat with `drawsGlassAsFlatStandIn`, since glass doesn't render offscreen), a material page, Settings' pieces (the Form itself is AppKit).
- **Seeing it without xcodebuild**: `MD=… tools/ui-snapshots/run.sh <dir> [name-prefix]` renders registered cases (those whose name starts with the prefix, e.g. `island-`) to PNGs offscreen. It uses ImageRenderer, with the real edge-glow shader compiled by `xcrun metal`. Cases go in `tools/ui-snapshots/Cases/` (foundation, island, window, surface). Liquid Glass, ScrollView and AppKit-backed controls don't render there (`tools/ui-snapshots/README.md`).

### Phase 2 UI: one chat service, several views

`CompanionCoordinator` stays the single source of truth for chats, the active chat, the streaming reply, voice state and the screenshot queue. The island, the full app window and the cursor overlay only observe it and call its methods. **There is one active chat across every view**: selecting a chat anywhere makes it active everywhere, so a reply streaming in the island is the same reply the full app shows.

**Island** (`CompanionIslandController`): one borderless non-activating `NSPanel` at `.statusBar` level, hanging from the top center (the notch) of the display the cursor is on. The cursor overlay moved up to `.popUpMenu` so the pointer stays above it.
- The panel is always the size of the largest presentation. The visible island (`IslandShape`: concave top flares, rounded bottom) is drawn inside it, and `ignoresMouseEvents` is updated as the mouse moves, so clicks pass through everywhere outside the outline.
- Mouse tracking is a 40 Hz poll of `NSEvent.mouseLocation`. Global monitors miss events over our own panel, local monitors miss them over other apps, and neither fires while the cursor is still.
- **Focus:** `becomesKeyOnlyIfNeeded`, so the panel only becomes key when its text field is clicked. Hovering, scrolling and clicking rows never take focus from the user's app. The hosting view accepts first mouse, so buttons work while the panel isn't key.
- **Look (Pro Black, then "ink and living light" in Cognify Phase 1):**
  - Solid ink, #000000, mini and open alike (`IslandSurface`), like Apple's Dynamic Island, so it reads as the hardware notch growing and stays legible over anything. (Curzor's open body was black Liquid Glass, the user's choice on 2026-10-16; the Phase 1 spec asks for a solid fill, not glass.)
  - Glow means state (`IslandStatus`, `IslandStatusGlow`: `SpectrumGlowBorder` along the outline, none along the top edge on a notch display): rest is dim, with no glow; listening, Indigo → Violet; thinking and transcribing, the full spectrum turning; speaking, Rose → Amber, brighter with the voice. A problem and "done" don't glow.
  - When open or voice-active, it gets a 1 pt rim light: none at the top, brightest down the sides, fading along the bottom. This is the HIG's Dynamic Island "key line", styled as the wallpaper's lit edges.
  - Inside: near-white text (#F5F5F7, then white at 64/48%; Phase 1 values), graphite hover capsules and Violet-tinted selection, each with a faint rim, no divider lines, and black rim-lit avatars.
  - The accent (Violet #A56BFF since Cognify Phase 1; Apple blue #0A84FF before) only for unread and send. Footer controls are Liquid Glass (`glassControl`, `GlassControlGroup`); the app targets macOS 27, so there's no fallback for older systems.
  - Inner corners are concentric (row 12 = island 24 − margin 12).
- **Presentations:**
  - **mini:** idle it is exactly the notch, invisible. While voice is active, wings grow on both sides: the chat (avatar and name) on the left, `IslandStatusGlyph` on the right: 14 white `AudioLevelBars` on the real microphone level (listening), `ThinkingDots` the bars collapse into (transcribing, thinking), Rose → Amber bars on the TTS output level plus a stop symbol (speaking; a click stops the reply). Only the speaking glyph acts as a button, for VoiceOver too: listening and thinking read as a status, and pressing them does nothing (it used to cancel the turn). For a moment after a voice turn (`CompanionCoordinator.islandStatusFlash`): a problem (`reportVoiceProblem(_:islandTitle:)`) tints the island 20% red, puts its few words on the left (150 pt wings; the whole sentence is the tooltip) and a red triangle on the right, shakes it 6 pt (not under Reduce Motion) and goes after 3 s; a spoken reply that played to its end shows a Mint check for 1.2 s, then the wings fold. A clean release of the talk key clears either, like the error line. Voice states always win over these.
  - **open (compact, expanded, reveal):** the same states beside the notch, in `IslandHeaderRow`: Cognify's mark with the glyph beside it ("Claude unavailable" there at rest), or, for a problem, its words in the mark's place and its red triangle just before the controls (words left, glyph right, as in mini), both shaking, over a 20% red band. The left side is capped at the room beside the camera (`IslandLayout.headerLeadingMaximumWidth`), so anything longer truncates instead of going under the notch.
  - **compact:** header beside the notch, the Quick Step Guide card (when the chat has one), chat list, Liquid Glass footer with New chat and expand.
  - **expanded:** header beside the notch (mark; settings, pop-out to the window, close), the chat list on a graphite card at the left (search, New chat), and the active chat on the right: avatar and name pill, `ConversationMessageList` (replies as plain silver text with time and copy-on-hover, user bubbles with a tail corner, screenshot thumbnails, a ghost bubble of the live transcript), and `ConversationComposer` (a wide hold-to-talk capsule and a small Type… field; once typing, the field takes the width and talk shrinks to a mic circle). Opened by a chat row or expand; pinned only if the island already was.
- **Motion:**
  - Open: spring response 0.38, damping 0.82 (slight overshoot; 0.8 before Cognify Phase 1).
  - Close: 0.32, damping 1.0.
  - Content sharpens from a 12 pt blur and scales up from 96% as the outline grows (`AnyTransition.islandContent`).
  - A light trackpad haptic (`.alignment`) as it opens.
- **Behavior** (from the user's 120 fps recording of HeyClicky): touching the notch opens compact after 50 ms; leaving closes it after 70 ms. While Curzor runs (`com.arunsanjay.curzor`; asked at most once a second, only while the mouse is at the notch, because NSWorkspace posts no launch notification for a menu bar app), touching the notch opens only Curzor's island, which hangs from the same place, and Cognify's bare notch lets clicks through to it. Cognify's island still opens by itself (a new guide, a canvas, the guide's Open) and from its wings. Clicking the mini island pins it until a click elsewhere or Esc. Clicking a chat flashes the row, then folds into the notch and springs out expanded. The expanded island stays open while its text field is focused or holds a draft (HeyClicky closes it on mouse-leave, which loses drafts).
- **Multi-display:** while mini, the island follows the cursor to whichever display it's on. Displays without a notch get no fake notch, since reviewers found that jarring. Idle draws nothing (hovering the top center still opens it); open or voice-active, it's a floating black pill 6 pt below the menu bar with rounded top corners.
- **Quick Step Guide:** see the Quick Step Guide section below.

**Chat rows** read `ChatSummary`, which Phase 2 extended in the bridge:
- `previewText` (the last message, one plain line), `lastMessageRole`, `lastMessageAt`, `lastReadAt`, and `latestScreenshotPath` (the newest screenshot's display-1 image, for the thumbnail).
- **Unread** = the last message is a reply newer than `lastReadAt`. A chat becomes read when it's opened or shown in a conversation view (`conversationViewDidAppear`), or when a reply finishes while it's on screen. Spoken (voice) replies count as read, since the user heard them.
- Chats from before Phase 2 were migrated as read.
- Bridge commands: `mark_read`, `rename_chat` (renames the folder; unsafe characters become spaces; a name clash gets " 2") and `delete_chat` (closes the session and moves the folder to `~/.Trash` as "<title> (Cognify chat)"; `COGNIFY_TRASH_DIRECTORY` overrides this for the harness), plus the event `chat_deleted`.
- Harness: `npm run harness -- chats`.

### Quick Step Guide (Phase 3)

A chat-first to-do list: when Claude gives steps to *perform*, they also go in the chat's guide, which lives in the island and can float over the app the user is working in. Explanations, facts and comparisons never become a guide.

- **Markers, not tools** (same reason as pointing): `[[guide:new|TITLE]]`, `[[step:add|TEXT|target=LABEL]]`, `[[step:add after s2|TEXT]]`, `[[step:edit s2|TEXT|target=LABEL]]` (`target=none` clears), `[[step:remove s3]]`. One marker per step, so steps appear as they're written. Stripped from the stream like point markers; the bridge also tidies the spaces and blank lines left where a marker was.
- **Step IDs** (`s1`, `s2`…) come from the bridge and are never reused in a guide, so the user's reordering never confuses Claude. They're for markers only: to the user a step is "step 2" by position.
- **Claude works from the user's version**: every user message carries the guide as it is now (ticks, edits, order) as a metadata note (`describeGuideForClaude`). A message sent from the guide about a step carries that step (`send_message.aboutStepId`).
- **One guide, the active chat's** (the user's choice, 2026-10-17): switching chats retires the old chat's guide (`retire_guide` reason `chat_switched`) and closes any floating guide. Retired and replaced guides are kept, never deleted.
- **Living list**: Claude edits in place; `guide:new` again only when the whole task changes. The old list moves to `replaced` (`restore_previous_guide` brings back the newest).
- **Voice** (the user, 2026-10-18): Claude says the steps out loud as well, three at most per reply. Three or fewer: all of them. More: the first three, then "tap your talk key once you've done those" (never naming the key, which Settings can make fn or Right Option). A *tap* of the talk key (fn; under 0.45 s, or a press with nothing said) while a spoken guide has steps left sends a voice message "Next steps: 4–6 of 8" (`CompanionCoordinator.speakNextGuideSteps`), and the persona reads exactly those by position. The count is kept in the app (`spokenGuideID`, `spokenGuideStepCount`), set when a voice turn makes a new guide. The guide itself always shows every step. Harness `guide` checks 8 and 9.
- **Where it shows** (`QuickStepGuideCard`, one component in three styles; the coordinator's `activeChatGuide` is the one source):
  - **mini**, idle with a step left to do: the wings grow to 150 pt each, the current step's text on the left, a progress ring and "2/5" on the right. Voice takes the wings while a turn is active. Hover opens compact as usual.
  - **compact**: the guide card on top of the chats (one line per step, five visible, scrolled to the current step); the chat list shows 3 rows under it instead of 6. The card's fixed height (`QuickStepGuideCard.compactHeight`) feeds the island's outline size.
  - **expanded**: a card under the chat list in the sidebar column, steps wrapping, at most 260 pt, then it scrolls.
  - **reveal** (`IslandPresentation.guideReveal`): a new guide from Claude (`guide_updated` from `claude` with a new guide id → `CompanionCoordinator.guideRevealRequests`) opens the closed island by itself, on the display the mouse is on: Cognify's mark (and the voice bars while it talks), just the steps (card style `.reveal`: compact rows, eight visible, no header buttons), then a countdown bar and Keep. The bar stays empty while Cognify is listening, thinking or speaking and while the mouse is on the island, then fills over 8 s; when full the island folds back up. No click-outside dismiss (the user is clicking in their app, following the steps). Keep floats the guide (saved position); dragging its header out floats it under the mouse. Not shown when the island is already open or the guide is floating.
  - **full window**: an inspector column (toolbar "checklist" button); it opens by itself when a new guide appears, whatever the window was showing at the time.
  - **floating** (`FloatingGuidePanelController`): a borderless non-activating panel at `.floating` level, on every Space and beside full-screen apps, a solid ink card (surface-1, a strong hairline; a reading surface, so not glass, since Cognify Phase 1). Opened by the card's pop-out button (`pip.exit`) or by dragging the card's header out of the island; the island closes under the drag, so the panel follows the mouse itself (120 Hz, until the button is up). Moved by dragging its header: the panel follows the mouse (same 120 Hz follow) until release, so the user's app stays frontmost. Not `performDrag` from a background NSView: the header's SwiftUI gesture takes the mouse-down first, so a native drag never starts. The card's top-left corner is saved in UserDefaults (`floatingGuideCardTopLeft`) and reused if it's still on a screen; the first time it goes to the top right. As tall as its steps, up to 420 pt of steps, growing downward from its top. `pip.enter` docks it back; × closes the guide. `CompanionCoordinator.isGuideFloating` drives it, and goes false whenever the guide does (chat switch, close), so the panel is pinned to its chat. The guide still shows in the island while it floats.
  - The current step (first not ticked) is lit, done steps are dimmed and struck through, a step's target shows as a small chip. The circle ticks a step (`set_guide_step_done`, shown at once, confirmed by `guide_updated`). The × closes the guide (`retire_guide` reason `closed`).
- **Asking from the guide** (app side): `CompanionCoordinator.guideQuestionStepID` is the step whose ask field is open; the next message, typed there or spoken, carries it as `aboutStepID`. `guideStepAnswers` (by step ID, not saved; the chat keeps every answer) follows the reply's `text_delta`s while `answeringGuideStepID` is set, and is cleared when the guide changes. `GuideStepAnswer.belongsInChat`: over `guideAnswerMaximumCharacters` (280) or holds a code block. Clicking ask makes the window key (`KeyWindowWhilePresent`) so typing goes to the field; when the field closes a panel resigns key, giving the keyboard back. The floating panel routes Cut/Copy/Paste/Select All/Undo itself, as the island does. A tap of the talk key while the field is open is a question, never "next steps".
- **Storage**: `guide.json` in the chat folder (`{ version, current, replaced }`). The bridge is the only writer; changes to one chat run one at a time; every change emits `guide_updated` (`changedBy`, `changedStepIds` for the highlight). Commands: `get_guide`, `set_guide_step_done`, `edit_guide_step`, `add_guide_step`, `remove_guide_step`, `reorder_guide_steps`, `retire_guide`, `restore_previous_guide`.

### Canvas (Phase 5)

Claude draws to explain, like a teacher at a whiteboard, and the user can draw too. One drawing layer (an Excalidraw scene), with different backgrounds behind it: a dark **board**, a **screenshot** (one of the chat's, as a locked image at the bottom of the scene), or the **live** screen (transparent, over the user's apps). Decisions and push-back: `docs/curzor-history/build-plan-phases-5-7-4.md`.

**Rendering: Excalidraw itself** (`canvas-web/`, React + `@excalidraw/excalidraw` 0.18.1, built with Vite to `canvas-web/dist`). `CanvasWebView.swift` loads it in a `WKWebView` through a custom `cognify-canvas://app/` scheme (module scripts and fonts load without file-URL restrictions; fonts ship in `dist/fonts`, nothing reaches a CDN). Excalidraw's own UI is hidden by CSS; Cognify draws its own tool palette in SwiftUI (Liquid Glass since Cognify Phase 1; "Surfaces" under Look and feel). Dark boards use Excalidraw's dark theme with the filter changed to `invert(96%)`, so the white canvas shows as Pro Black. The page's API (`window.cognifyCanvas`, `CanvasApp.tsx`): `load` (with the user's changes Claude's drawing doesn't include yet), `applyClaudeElements` (moved elements glide, new ones fade in, 420 ms; with those changes), `setUserChanges({canvasKey, userChanges, acknowledgedReportNumber})`, `mergeRemoteElements` (another view's change), `setTool`, `setStrokeColor`, `undo`/`redo`, `clear`, `exportPNG`, `fitContent`, `flushSceneReport(flushId)`. It reports back through the `cognifyCanvas` message handler (`hostBridge.ts`): `ready`, `sceneChanged` (debounced 450 ms and never mid-animation; only files added since the last report; a PNG when the user changed it; the user's change records and the page's report number), `sceneFlushed` (with the flush's number), `textEditingChanged`, `toolChanged`, `escapePressed`.

**Claude draws with markers, not a tool** (same reason as pointing and the guide; also, markers land on the spoken word, and a tool call would add seconds of silence while Claude wrote the whole diagram). Grammar in `canvasMarkers.ts`:
- `[[canvas:new board LAYOUT DIRECTION|TITLE]]` (flowchart right|down, tree, cycle, sequence, timeline, stack, compare), `[[canvas:new screenshot N (display D)|…]]`, `[[canvas:new live|…]]` (needs a screenshot from this turn), `[[canvas:open N]]`, `[[canvas:layout …]]`, `[[canvas:clear]]`, `[[canvas:close]]`.
- Building blocks by name: `[[draw:node name|Label|shape=…|color=…|under=parent]]`, `[[draw:arrow a>b|label]]` (`->`, `<>`, `<->`, `-`), `[[draw:note name|text]]`, `[[draw:highlight name]]`, `[[draw:group name|Title|a,b,c]]`, `[[draw:column]]`/`[[draw:item]]`, `[[draw:edit]]`, `[[draw:remove]]`. Arrows are named by their ends (`a>b`; `a>b~2` for a second message between the same two in a sequence) and can be edited or removed by that name. Names the bridge makes start with `_` (`_n1` notes, `_h1` highlights, `_i1` items, `_m1` marks, `_title`), which Claude's never do, so nothing collides.
- Over a screenshot or the screen, in that screenshot display's pixels: `[[draw:circle|box|line S,D,X1,Y1,X2,Y2|label]]`, `[[draw:arrow-to|label S,D,X,Y|text]]`.

**Repairs** (a live drawing in Curzor, 2026-11-12: all 15 marks came without `draw:`, so nothing was drawn and the coordinates were read aloud; replays also showed an extra `[` and an older screenshot's number). In `replyMarkers.ts`, a screenshot mark without `draw:` (`[[box 5,1,…]]`; circle, line, label, arrow-to) becomes `[[draw:…]]` when that parses; one with a mark's shape that doesn't parse is dropped and logged, never spoken; anything else (`[[line integrals]]`, wiki links) stays text. Named blocks without `draw:` (`[[node …]]`, `[[remove …]]`) are never repaired, because they read like wiki links. `[[[draw:…]]]` loses the extra `[` and its matching `]`. Over the live screen (`canvasStore.ts`, `findLiveMarkDisplay`), a mark on an older screenshot counts (logged) only when that display has the same frame and pixel size as the same-numbered display in one of this turn's screenshots; otherwise it's ignored as before. The real reply is the test fixture `bridge/test/fixtures/live-drawing-without-prefix.txt`.

**Layout** (`canvasLayout.ts`): Claude names things, the bridge places them, again after every marker on everything known so far. Layered flowchart (a node with no arrows yet follows the node added before it, barycenter ordering, a group's members kept side by side; an arrow that closes a loop is left out of the ranking and drawn as an arc around the boxes, a pair going both ways bows apart), tidy tree (with lines for `under=`), circle (curved arrows), lifelines and ordered messages, alternating timeline around an axis, stacked layers, aligned comparison rows; notes go to the first free spot beside their target, clear of boxes, arrows, lifelines, axes and frame edges; groups frame their members; the title goes above everything, frames included. Only the connected piece of the diagram that touches one of the user's shapes moves next to it; when that piece also holds Claude's drawing from an earlier message (each node and arrow records the message count it came after, `generation`), only the new part is laid out on its own and goes next to the user's shape, and the earlier drawing stays put. A loop back's arc tries both sides and growing bows until its curve clears every box in between, and otherwise goes around all of them along a lane outside the ranks it spans; a loop on one box goes out of the first side with room (away from the flow first). A part joined to a user's shape tries the spots around it (after it, then the cross axis, then before) before sliding along; an arrow newer than the node it reaches doesn't move that node's drawing, and a node the user dragged only pulls in what Claude adds after the drag (`pinnedGeneration`). The layout tags what hangs on a box (`customData.cognifyOwnerIds`: arrows, notes, highlights, items) and the ends of unbound lines (`cognifyEnds`: a note's pointer, a self-loop, a mark's arrow), so the page drops and moves them with their box. Where a group starts or ends in a rank (tree siblings, stack layers too) its neighbours keep extra room, and a group whose members sit apart (other boxes between them) gets a dashed outline per member (`<group>/outline-<member>`) instead of one frame; a stack keeps Claude's order (it is the content). Stacks, comparisons, timelines, sequences and cycles move as one piece; a dragged comparison column takes its items. Output is Excalidraw *skeletons* (IDs `cognify:<name>`); the page turns them into elements with Excalidraw's `convertToExcalidrawElements`, which measures text and binds arrows. Never overlaps (offline test over every layout); text width is estimated at 0.52 × font size, measured against Excalidraw's real widths in headless Chrome (`canvas-web/scripts/checkCanvasRendering.mjs`: real ÷ estimate = 0.98). Marks over a screenshot are scaled to the image (`markScale` = width / 1100). The user's shapes are obstacles (except annotations: a freehand stroke, a shape over one of Claude's boxes (holding its center or a real share of it, like a circle around it to ask about it), or text right beside one ("why?")): Claude's diagram slides clear of them, and a node connected to one of them (`[[draw:arrow u1>retry]]`) is placed next to it, so "add the retry path here" extends their drawing. A Claude node the user dragged stays where they put it (`pinnedCenter`, and `sizeOverride` if they resized it); a dragged note, item, mark, highlight or title too (`pinnedTopLefts`).

**In step with the voice**: every piece of the reply goes out through one ordered chain in the bridge (`outputChain`), so a canvas event sits at its exact place in the text. The app (`CompanionCoordinator.handleCanvasEvent`) runs it when the voice reaches that sentence (`runWhenSpeechReachesCurrentText`, like `point_at`), or for typed replies through `CanvasActionPacer` (at most one every 350 ms, so the build-up stays visible). Events from a superseded or cancelled turn are ignored by turn ID. **Claude's pen stays on its canvas**: a reply draws on the canvas open when it started, then wherever its own `[[canvas:new/open/close]]` markers say (`CanvasTurnContext.drawingCanvas`); the user opening, starting or closing a canvas mid-reply doesn't move it, and the app doesn't pull the user back to a canvas they closed or left since the last message (`canvasNumbersLeftByUserSinceLastMessage`). `[[canvas:open N]]` for the canvas already open updates it in place.

**Interrupt = pause**: push-to-talk stops speech and the reply as before; canvas changes the voice hadn't reached are dropped. **The app is the record of what was drawn**: `CanvasSession.skeletonsJSON` is the last Claude change it applied, and every message carries `send_message.canvasState` (the open canvas and the IDs of Claude's elements drawn on it). The bridge follows it: its open canvas becomes the app's (after a relaunch or a chat switch they could differ; a chat switch closes the canvas, like the guide), and what's missing from the list is marked `hidden` (keeps its place, isn't drawn; its parts too: label, lifeline, tick, a column's items). Only what could be drawn counts (an arrow to a box the user erased never will be). A canvas Claude opened in the last reply that the app never showed (`canvasState.shownCanvasNumbers`, kept per chat; the canvas open when a message goes out counts as shown) is held back: all of it if that reply made it, otherwise only what that reply drew on it (`generation`), and Claude is told what never appeared and how to bring it back. A held-back repeated message can be carried on by its name (`[[draw:arrow client>server~2|ACK]]`); in a sequence, writing a message the user erased brings it back in its place. (An earlier design read "drawn" from the saved scene file; the review found that file lags whenever no view is open, so drawings the user had seen were treated as interrupted.) The note tells Claude which names weren't drawn and what the user heard (`send_message.interruptedReplyHeardText`, from `ElevenLabsStreamingSpeechPlayer.heardTextOfCurrentReply`). Claude answers, offers to carry on (the persona's one allowed closing offer), and writing those markers again draws them in their places (a re-written arrow with the same label, item with the same text, note with the same text, or mark at about the same place is the same element, revealed, never a duplicate; in a sequence only an undrawn message is matched that way, so a SYN sent twice is two messages).

**Working together**: the palette has select, pen, box, circle, arrow, text, eraser, five colors (shown while a tool that draws is picked), undo/redo (the shortcut is sent to Excalidraw's container: with `handleKeyboardGlobally` off it doesn't listen on the document), fit, Send to Obsidian, clear, close (Esc, only when Excalidraw has nothing to finish). **What the user does to Claude's elements is measured by the page** against a baseline (Claude's elements as the page last set them) and sent with the save as ordered records (`save_canvas.userChanges`: moved/resized, erased, restored by undo, relabeled (the unwrapped `originalText`; an emptied label is a relabel to "", not an erase), restyled, cleared everything). The bridge keeps them: an erased building block is flagged `erasedByUser` (with what hangs on it; undo or Claude writing it again brings it back; Claude is told what the user erased), an erased decoration (a pointer, a lifeline, the title) goes in `erasedDecorationIds`, "Clear everything" erases the undrawn parts too. **Until Claude's drawing includes them, every view lays them over it**: the app numbers each report's records (`userChangeSequence`, milliseconds, so it keeps rising across relaunches), every canvas event says the newest number its skeletons include (`userChangesThrough`), and `CanvasSession` keeps the rest per canvas and hands them to each load and Claude change; the page adds its own records the app hasn't acknowledged yet (by report number). So a change Claude computed seconds earlier (waiting for the voice) can't bring back what the user erased or undo a drag, and a view loaded later shows the user's version. Saves go to the bridge one after another; Claude's own redraws are saved once (the first report after a Claude change, from any view, or the first ready view's), and only saved reports update the scene later loads start from. Between views only the user's elements merge by version; Claude's are rebuilt in each view from Claude's drawing through the user's changes (their versions differ per view). Only boxes keep a new size; a dragged line mark and a mark's color don't stick (rare: the toolbar has no restyle). A rebuild keeps each element's hand-drawn `seed` and the user's bindings to it, and draws the user's ink above Claude's filled boxes; the user's strokes are read fresh every animation frame, so drawing while Claude's change animates loses nothing; an animation always finishes (a hidden web view may never run animation frames), ends at once when the user grabs something, and an erase during it sticks; what Excalidraw itself does to the user's elements during a frame (it re-indexes them as Claude's come in) isn't counted as the user's change; the user's arrows and text on a Claude box that the layout moves follow it. Clear marks elements deleted (not dropped), so other views remove them too. `flushSceneReport` answers with `sceneFlushed` only after every report it waited for was posted; reports are posted in order; `load()` sends the previous canvas's last state under its own key first. Reports carry their canvas key (`<chat>#<number>`), so one arriving after a close or a switch is saved to its own canvas; other views of the canvas merge it with Excalidraw's `reconcileElements` instead of reloading. Each message carries the open canvas as a metadata note (`CanvasStore.describeForClaude`: Claude's elements by name, arrows by name (`client>server~2` for a repeated message), the user's shapes as u1, u2… with positions and bound text, what the user erased, what wasn't drawn with its text, and the chat's other canvases) and, when the user changed it, a PNG of it. For a live canvas the app instead attaches a fresh screenshot that includes the overlay (`ScreenCaptureService.captureAllDisplays(includingCognifyWindowNumbers:)`).

**Where it shows** (`CanvasSession.swift` is the one source; each view registers its web view as a surface and is loaded with the scene, Claude's elements and the background; the user's changes are saved and loaded into the other surfaces):
- **Full window**: beside the conversation in the right pane (`FullAppView.conversationDetail`), with a Canvas toolbar menu (New Board, the chat's canvases, Show/Hide, Close).
- **Expanded island**: a Chat | Canvas switch. When Claude opens a canvas and the full window isn't on screen, the island opens by itself on the canvas, pinned.
- **Live**: `LiveCanvasOverlayController`, one transparent panel per display at `.floating − 1` (above the user's windows, below the guide, island and pointer), click-through until a tool is picked in its small toolbar; Esc stops drawing, then closes. The web views never take focus on a click (`CanvasWKWebView.needsPanelToBecomeKey = false`); a panel becomes key only while text is typed on the canvas.
- **Chat history**: a reply records the canvases it drew on (`ChatMessageRecord.canvasNumbers`); its chips reopen them.

**Storage**: `canvases/001 DNS resolution.excalidraw` (plain Excalidraw JSON: opens in excalidraw.com and the Obsidian plugin), `001.png` (what Claude sees after the user changes it), `.canvas-index.json` (title, background, layout, Claude's building blocks, hidden flags, the user's shape names). **Send to Obsidian** writes `<vault>/<the plugin's folder setting>/<title> (<chat>).excalidraw.md` in the plugin's format (uncompressed `json` block, Text Elements, Embedded Files for the screenshot). The vault is chosen in Settings → Canvas (found automatically under ~/Documents/obsidian).

Checks: `npm test` (grammar, layout, interrupts, coordinates, user shapes, marker repairs, older screenshots on the live screen), `cd canvas-web && npm run check` (headless Chrome renders every layout, a screenshot and the live layer; saves pictures), `npm run harness -- canvas` (Claude draws DNS progressively and cleanly, no canvas for a one-liner, extends the user's box, circles Export on a screenshot, offers to carry on after an interrupt and then draws the rest, draws a ten-state tree over the live screen by voice with no `[[` left in the text).

### Projects, Prep and Lessons (Phase 6)

"A teacher that prepares". The build contract, with every protocol type and module API, is `docs/curzor-history/phase6-spec.md`. The decisions and push-back are in `docs/curzor-history/build-plan-phases-5-7-4.md` → Phase 6.

**Projects** (`projectStore.ts`) work like projects in the Claude app. Each one is a folder in `~/Documents/Cognify/projects/<name>/`. The folder name is the display name, renamable and never parsed; the identity is `.cognify-project.json`, found again by rescan, like a chat. A project holds:
- `instructions.md`: how to teach this subject, the user's level, the exam focus.
- `settings.json`: the default model.
- `links.json`: folders indexed in place, such as an Obsidian vault.
- `materials/`, `lessons/` and `learner-notes.json`.
- `chats/`: the project's chats, which follow the same rules as `~/Documents/Cognify/chats`.

The chat index and its rescan cover both roots. A chat's project is the project folder it sits in (`ChatSummary.projectId`). `move_chat` closes the chat's session and moves its folder.

A project chat gets:
- the project's section of the persona (`buildCompanionSystemPrompt(projectContext)`: name, instructions, materials, how to cite);
- the materials tools and `queue_prep`;
- the project's default model, unless the chat's session already has one.

When the instructions or materials change, the active project chat's session starts again about 4 s later, resuming the same transcript, so its next reply knows. Opening a project chat re-indexes the project's linked folders in the background.

**Materials** (`materials/`):
- **Extraction** (`extractText.ts`) gives each material pages, each with the label a citation uses:
  - PDF: `bin/cognify-pdf`, a PDFKit helper (`tools/cognify-pdf.swift`, built by `npm run build:tools`), with the PDF's own page labels ("p. xiv"). Without the helper it falls back to `pdftotext`.
  - `.pptx`: the slide XML plus speaker notes, via `unzip` ("slide 12").
  - docx, rtf, odt, html: `textutil`, in sections of about 500 words ("§ 3").
  - md and txt: split at headings ("§ Slow start").
  - `.excalidraw` and `.excalidraw.md`: every text element.
  - Images: a one-shot Haiku description that includes all visible text (`imageDescriber.ts`, isolated like screenshot naming).
  - `.key` and `.pages` fail with "Export it as a PDF".
- **Search** (`searchText.ts`): BM25 over stemmed words (k1 1.2, b 0.75) with a title boost, required "quoted phrases" and a small boost when words sit side by side. Why not embeddings: there's no API key for an embedding API, local models are heavy, and textbook questions are full of exact terms.
- **Index** (`materialIndex.ts`): IDs `m1`, `m2`… are never reused, so a citation keeps pointing at the same file. A linked folder's walk skips hidden folders, `node_modules` and any folder that is Cognify's or Curzor's own (it holds `.cognify-project.json`, `.cognify-chat.json`, `.curzor-project.json` or `.curzor-chat.json`), so a linked Curzor folder never indexes its chats' screenshots. A file is re-indexed when its size or modification time changes, and images are indexed last.
- **Tools** (`materialTools.ts`, shared by project chats and prep):
  - `search_materials`: the best pages, each with a snippet and its citation.
  - `read_material_pages`: up to 5 pages.
  - `view_material_page`: the page as an image, at most 2000 px and under 5 MB (`imageFiles.ts`), for figures and equations.
- **Citations** are markdown links right after the claim: `[Kurose & Ross, p. 245](cite:m3?page=260)`. The text is the printed label; the target is the page's number in the file. `MarkdownMessageView` shows them as chips that open `MaterialViewerWindow` at that page: PDFKit for PDFs, the image itself, or the indexed text for anything else. `SpokenReplyTextFilter` keeps the link text and drops the target. By voice, Claude names the source in words now and then.

**Prep** (`prep/`):
- Opus prepares a lesson in the background. One job runs at a time, because live chats share the subscription's rate limit.
- The queue (`prep-queue.json`) lists jobs; each job's state is in its lesson folder's `prep.json`.
- Stages: plan → `awaiting_approval` (when the user asked to check the plan first) → concept sheet → each unit → ready. Each stage is saved before the next starts, so a prep cut off by quitting resumes at the first unfinished stage.
- Each stage is one `query()` (`prepStageQuery.ts`): Opus with only this project's material tools and structured output (`outputFormat: json_schema`), isolated like chats (subscription only, no settings, nothing persisted).
- Answers are validated with zod (`lessonSchema.ts`). A failed validation gets one repair attempt that sends the errors back. A concept narration's canvas markers must parse and must open a board.
- The planning prompt includes the project's newest 30 learner notes (`prepPrompts.ts`). The narration rules restate the persona and the board markers, so change both together.
- The user starts a prep from the project page's "Prepare a Lesson…" (`PrepSheetView`: Explain, Work or Edit, the request, an optional focus, materials, "Check the plan first"). Claude can queue one from a project chat with `queue_prep`.
- An awaiting job opens `LessonPlanEditorView`: drag to reorder, delete, add, edit the focus, then Approve.
- The compact island's footer shows a running prep ("Preparing … 3/7"), and a macOS notification says when it's ready (`ProjectsSession`, `UNUserNotificationCenter`).

**Lessons**:
- Stored as `lessons/<NNN Title>/` with `plan.json`, `lesson.json` (pretty-printed, for hand editing) and `concept-sheet.md`. NNN is never reused.
- Units:
  - `concept`: a narration with `[[canvas:…]]` and `[[draw:…]]` markers.
  - `walkthrough`: an app name, guide steps with targets, and a narration.
  - `check`: questions with an ideal answer, a rubric, hints, common mistakes and `otherAngle`.
  - `video`: reserved for Phase 7.

**The live player is the bridge, not Claude** (`lessons/lessonPlayer.ts`):
- A unit is a *lesson turn*: `turn_started` with `source: "lesson"` and the bridge's own `turnId` (`lesson-<uuid>`). The prepared text goes verbatim through the same marker pipeline as a reply, so the canvas builds on the spoken word and walkthroughs fill the guide and drive the pointer.
- The app adopts the turn, speaks it as a voice reply and answers `lesson_turn_presented` when the audio ends (straight away without voice). It's saved as an assistant message with `lessonUnitId`.
- Progress is `lesson-progress.json` in the chat folder, so quitting resumes at the same unit.
- Push-to-talk pauses the lesson at what was heard (`heardCharacterCount`, translated between marker-free and raw text by `lessonNarration.ts`), so playing again continues from the next sentence.
- Every user message during a lesson carries `describeLessonForClaude`: the units, where the user is, what they heard, the start of the concept sheet, and the rules (answer from the materials with citations, offer to carry on).
- Claude's `[[lesson:passed|retry|struggle|concept|note|resume|skip]]` markers are applied once its reply ends:
  - passed: next question or unit;
  - retry: re-explain from `otherAngle`, then ask again;
  - struggle: goes to the project's `learner-notes.json`;
  - resume: the rest of the unit from where it was heard;
  - skip: the next unit.
- `LessonControlsView` sits above the full window's composer and under the expanded island's chat title: unit dots (tap to jump), previous, play/pause, next, stop.

**Where it shows**:
- The full window's sidebar groups chats by project, shown as **subjects in its Library** (Cognify Phase 1): a row per subject with its chats and a "New Chat in <subject>" row, and the other chats under "Chats". A chat's context menu has Move to Subject.
- A subject's row opens `ProjectPageView`: rename, instructions (saved on a pause), default model, materials (drop files to add, Link a Folder…, status, remove) and lessons (status, Start, Open plan, Cancel).
- `ProjectsSession.swift` is the app's one source for all of it, owned by the coordinator like `CanvasSession`.

Checks:
- `npm test`: projects, materials (fixtures in `bridge/test/fixtures/materials/`), project chats, prep with a fake Opus, and the lesson player.
- `npm run harness -- projects`: every material kind indexed, typed answers cite the right page, voice names the source without a link, `queue_prep`, moving a chat in and out.
- `npm run harness -- lessons`: a hand-written lesson played in a real chat: the board builds in step, a question mid-unit pauses and is answered from the materials, resume, a check (retry → struggle recorded, passed → next unit), progress after a bridge restart.
- `npm run harness -- prep`: a real Opus prep on a tiny project: the plan for approval, an edited plan approved, progress events, a valid `lesson.json` without the removed unit, the concept sheet (about 2.5 min; longer lessons take longer).

### Chat Storage

```
~/Documents/Cognify/chats/<folder>/          one folder per chat; defaults to the session ID; the user may rename it
  .cognify-chat.json                         identity file: sessionId, createdAt, generatedTitle
  messages.jsonl                            the app's message log (what the island and window show); an unreadable line is skipped
  transcript-backup.jsonl                   copy of Claude Code's transcript, refreshed after every turn
  guide.json                                the Quick Step Guide (current + replaced lists)
  canvases/                                 001 Title.excalidraw, 001.png, .canvas-index.json (Phase 5)
  screenshots/                              003.jpg, 003 (display 2).jpg, 004 DaVinci Resolve color page.jpg, …
    .screenshot-index.json                  number → files, description, display geometry
  lesson-progress.json                      the lesson this chat is playing and where it is (Phase 6)
~/Documents/Cognify/projects/<name>/         one folder per project (Phase 6); folder name = display name, never parsed
  .cognify-project.json                      identity: projectId, createdAt, nextLessonNumber
  instructions.md, settings.json            the project's instructions (plain markdown) and default model
  links.json                                folders indexed in place (Obsidian)
  materials/                                files the user added (copied in)
    .index/index.json, .index/m3.json       StoredMaterial list; each material's extracted pages
  chats/<folder>/                           the project's chats, same layout as above
  lessons/003 TCP congestion control/       plan.json, lesson.json, concept-sheet.md, prep.json
  learner-notes.json                        what the user struggled with in lessons (the next prep reads it)
~/Library/Application Support/Cognify/
  prep-queue.json                           prep jobs in order (each job's state is its lesson folder's prep.json)
  screenshot-staging/                       captures waiting for the bridge (emptied at launch)
  chat-index.json                           primary record: sessionId → folder path
  latency-log.jsonl                         per turn: model, voice/typed, first token, first sentence, total
  voice-latency-log.jsonl                   per voice turn: key release → transcript → first text → first audio
  cognify-debug.log                          voice pipeline diagnostics (mic chosen, buffers, Scribe, errors); rotated at 2 MB
  claude-workspace/                         fixed empty working directory for every Claude Code session
```

- Folder names are never parsed. If an index entry's folder is missing, the bridge rescans every folder's `.cognify-chat.json` and repairs the index.
- Claude Code deletes transcripts after `cleanupPeriodDays` (default 30; `0` is rejected). The bridge raises it via flag settings, but the guarantee is `transcript-backup.jsonl`: before resuming, a missing transcript is restored to `~/.claude/projects/<encoded realpath of claude-workspace>/<id>.jsonl`. A transcript with the same ID in any other project folder is used (for backup, resume, or the "already exists" check) only if its first `cwd` (read from the first 256 KB) is this bridge's `claude-workspace`: on 2026-11-12 a harness replay reusing a real chat's ID adopted the user's real transcript and appended to it, and Cognify and Curzor share `~/.claude`.
- `COGNIFY_CHATS_DIRECTORY`, `COGNIFY_APP_SUPPORT_DIRECTORY` and `COGNIFY_PROJECTS_DIRECTORY` override these locations (the harness and tests use throwaway directories).

### Voice Pipeline

**The talk key** (`PushToTalkShortcutMonitor.swift`): hold fn (🌐) to talk, tap it for a spoken guide's next steps or to stop a reply, fn+S for a screenshot. fn because Curzor keeps Control+Option and two apps can't share one shortcut; it's also Wispr Flow's key. fn's press and release are flagsChanged events for keyCode 63 (kVK_Function) with the secondary-fn flag; that flag is also on the arrow keys, F-keys, Home/End, Page Up/Down and Forward Delete of a laptop keyboard, so only fn's own events count. fn with another modifier already down isn't push-to-talk, and another key, modifier or media key during the hold drops it. Media and brightness keys arrive as NX_SYSDEFINED events (aux control buttons, not keyDown), which the tap also watches, only during a hold. Because fn is half of so many chords, a press does nothing at first. Held alone for 150 ms (`pushToTalkArmDelayNanoseconds`) it arms: the voice pauses (a reply that starts speaking meanwhile too), a voice turn still being transcribed gives way, and the mic, Scribe and the TTS socket start. Only a clean release is push-to-talk: then the reply stops, the pointer and the error line clear, and a problem found at arming (no microphone access, no ElevenLabs key, no microphone) is shown, for presses of 0.45 s or more. A chord before arming costs nothing; after it, the voice resumes and the recording is dropped, with the reply, pointer and error line untouched. The talk key never opens System Settings: the system's microphone prompt shows once (the first hold), after that the notice points to Settings → Permissions. fn+S is the screenshot chord because S isn't one of macOS's fn (🌐) shortcuts (A, Shift-A, C, D, E, F, H, N, Q, Delete, the arrows, the F-keys, Control for focus and window tiling). Settings → Shortcuts → Talk key: "Hold fn (🌐)" (default) or "Hold Right Option" (keyCode 61, for a keyboard whose fn the Mac never sees; the chord is then Right Option+S), saved as `pushToTalkKey` in UserDefaults and applied from the next press. macOS acts on fn too: System Settings → Keyboard → "Press 🌐 key to" (com.apple.HIToolbox `AppleFnUsageType`: 0 Do Nothing, 1 Change Input Source, 2 Show Emoji & Symbols, 3 Start Dictation; missing until first changed, meaning Show Emoji & Symbols, as on the user's Mac). Cognify only reads it (`GlobeKeySystemAction`, when Settings or the island opens, when Cognify becomes active, and every 1.5 s for 3 minutes after its button opened Keyboard settings) and, while it isn't Do Nothing and fn is the talk key, shows a notice in Settings, a line above the composer (expanded island, window) and a small "fn" warning in the compact island's header, each opening Keyboard settings. The persona never names the key: its guide line says "tap your talk key" and the screenshot note says "their screenshot shortcut", right for fn and Right Option alike.

```
key down  → nothing yet (fn+arrow, fn+Delete, the F-keys and fn+S usually meet their second key first)
held 150 ms alone → armed: playback pauses; resolve the microphone → input-only HAL unit bound to it starts recording (~50 ms)
            Scribe socket opens (audio buffered until session_started)
            TTS socket opens and generates a one-character warm-up
every buffer → SpeechInputConditioner: 150 Hz rumble filter + limiter (no 16-bit clipping) → meter + 16 kHz PCM16
key up    → Fast mode:     Scribe realtime commit → committed_transcript (~0.5 s; 3 s fallback to the latest partial)
            Accurate mode: whole utterance → batch Scribe (scribe_v1) in one request (~1.2–1.4 s)
          → strip "(background noise)"-style tags → send_message(voice)
streaming → text_delta → sentence splitter → {"text": sentence, "flush": true} on the reply's TTS context
audio     → base64 PCM16 24 kHz → Float32 buffers → AVAudioPlayerNode
hotkey    → playback stays paused while an armed hold lasts. Clean release: push-to-talk, playback stops,
            cancel_turn, late audio for the old context is dropped. S, another key or a media key during
            the hold resumes the reply and drops the recording.
tap       → < 0.45 s while Claude replies: stops the reply, nothing more. Otherwise < 0.3 s: never a voice turn
            (with a spoken guide's steps left: "next steps"; otherwise nothing, and no "microphone is silent"
            warning: a tap has no audio yet). The dead-mic warnings need ≥ 0.45 s.
```

#### Microphone capture (and why it doesn't use AVAudioEngine)

Two macOS behaviors broke recording, both confirmed in the system log:

1. **Bluetooth call profile.** With a Bluetooth headset (the user's Bose QC) as the default input, opening its mic forces the headset from its music profile (A2DP, 44.1 kHz) into the call profile (HFP, 16 kHz mono). The hardware reconfigures under whatever is recording, which then stops (`iounit configuration changed > stopping the engine`).
2. **AVAudioEngine's shared aggregate.** An `AVAudioEngine`'s input and output share **one** I/O unit. Accessing `inputNode` binds it to the process-wide `CADefaultDeviceAggregate` (default input + default output). Rebinding it to another mic afterwards stops and restarts the headset output and rebuilds the aggregate (`Built valid aggregate`, `setPlayState Stopped …:output`). That posts configuration-change notifications to *every* engine in the process, so the recording engine was stopped about 50 ms after each start: zero buffers, a flat waveform.

The design that results:
- `AudioInputDeviceCatalog` resolves the mic on every press. **Automatic** (default) uses the system default input, unless it's Bluetooth and a built-in mic exists, in which case the built-in mic; the headset stays in its music profile, so spoken replies keep full quality. A mic picked in Settings wins while it's connected (saved by CoreAudio UID).
- `PushToTalkAudioRecorder` captures with a **dedicated input-only HAL unit** (`kAudioUnitSubType_HALOutput`, Apple TN2091). It enables input on element 1, disables output on element 0, binds `kAudioOutputUnitProperty_CurrentDevice` to exactly that mic before initializing, and receives Float32 at the device's own rate (the HAL unit doesn't resample input). It never opens the output device or the default aggregate, so recording and playback can't disturb each other.
- The HAL's real-time input callback only renders and copies samples. Metering, conversion to 16 kHz mono PCM16 (`AdaptivePCM16MonoConverter`) and handing audio to Scribe run on a serial processing queue. `stopRecording()` drains that queue so every captured chunk reaches Scribe before the commit.
- A CoreAudio property listener on the mic (sample rate, stream layout) rebuilds capture if the format changes mid-recording, up to 3 times. This covers explicitly picking a Bluetooth mic, which switches profile when opened.
- The speech player (still `AVAudioEngine`, output only) restarts itself if the output device changes mid-reply. A playback-generation counter keeps completion callbacks from discarded buffers from being counted.
- On key release the recorder reports buffer count, peak level, restarts and failed renders. Zero buffers, or a peak below 0.002, is shown next to the cursor as "No audio came from …" or "… is silent", instead of waiting on Scribe.

Verified on this Mac: 3 s recorded from the MacBook mic gave 290 buffers and about 3.09 s of 16 kHz PCM16, with 0 restarts, 0 failed renders, and 0 configuration changes to a playback engine running in the same process. Start-up takes about 50 ms.

#### Transcription modes and language

- **Both modes are pinned to English** (`language_code=en`). The user reported transcripts drifting into other languages; with noisy audio, Scribe's automatic language detection was switching languages.
- **Fast** (default): realtime `scribe_v2_realtime` streams while the key is held, so the overlay shows live words; the transcript arrives about 0.5 s after release.
- **Accurate**: `ElevenLabsBatchTranscriber` sends the whole utterance after release (`POST /v1/speech-to-text`, `model_id=scribe_v1`, `tag_audio_events=false`, `file_format=pcm_s16le_16`, i.e. Cognify's raw 16 kHz PCM16). The transcript arrives about 1.2–1.4 s after release. This mirrors the user's **personal2** web voice mode (`personal2/web/src/lib/teron/voice.ts` → `teron-stt` proxy). The user found that mode's transcripts better; it also opens the mic with the browser's noise suppression, AGC and echo cancellation, which Cognify doesn't replicate.
- Measured on clean sentences mixed into the user's real room noise at 0 dB and −6 dB SNR, both pinned to English: realtime, batch v1 and batch v2 all scored **0% WER**. Realtime answered in about 0.5 s and batch v1 in about 1.1–1.3 s; batch `scribe_v2` spiked to 4–5.5 s, so v1 is used. Real voices (natural speech, accent, distance) are harder than these synthetic sentences, which is why both modes are offered (Settings → Fast / Accurate). Every transcript is in the debug log for comparison.
- Scribe marks non-speech audio in parentheses or brackets, e.g. "(background noise)". `ScribeTranscriptCleanup` strips these from both modes (personal2's `stripAudioEventTags`) so they're never sent to Claude.

#### Input conditioning (rumble, clipping, meter)

Measured on the user's MacBook, with air or vibration hitting the laptop (CPU idle, speakers ruled out by muting):
- The built-in mic delivered a 37–76 Hz rumble peaking at **±9.8 in float**, about 19 dB over full scale. The hardware wasn't clipping (no samples were pinned at 1.0), but converting it to 16-bit clipped 26–45% of samples. That chopped up the speech riding on top and caused the bad transcriptions (e.g. "**As a** quick brown fox…").
- `SpeechInputConditioner` runs on every buffer before metering and conversion:
  - a 4th-order Butterworth high-pass at **150 Hz**;
  - a peak limiter (ceiling 0.9; instant attack; about 0.5 s recovery, ramped so it doesn't click), so nothing clips at the 16-bit step.
- The cutoff was chosen by measuring word error rate on real captures with the speech as loud as the noise (0 dB SNR). 150 Hz/4th order had **4% WER**; 300 Hz (4th or 8th order) was worse, at 11–13%. Scribe's `filter_background_audio` didn't help, so it's off. It remains available as `ElevenLabsScribeTranscriber(filterBackgroundAudio:)`.
- **Meter**: the 1–4 kHz speech band on a fixed scale (−50 dBFS = empty, −20 dBFS = full, about 40 ms smoothing). Background-relative meters were tried and measured: with gusty noise as loud as speech, and a mic that ramps up over its first few hundred ms, they read higher in silence than in speech. A fixed scale is predictable. It is flat in a normal room, and honestly busy when the mic hears loud noise.
- The debug log records each recording's average level after filtering. A quiet room is about −55 dBFS; the user's room measured about −9 dBFS.
- If transcription in a noisy room still isn't good enough, the remaining levers are physical (stop the airflow or vibration), a closer mic (a headset mic picked in the panel), or Apple's voice processing / Voice Isolation, which is not implemented.

#### Verified against the live APIs
- Scribe realtime: `wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual`, `xi-api-key` header, ~100 ms PCM16 chunks, empty chunk with `commit: true` on key release.
- TTS: multi-context websocket `…/text-to-speech/{voice}/multi-stream-input?model_id=eleven_flash_v2_5&output_format=pcm_24000&inactivity_timeout=180`. `close_context` does **not** stop audio already in flight, so stopping is local. `isFinal` for a context arrives only after `close_context`. The first context on a fresh socket is ~0.2–0.4 s slower, hence the warm-up at key-down. One audio message can carry a whole flushed sentence's audio (base64 PCM16, ~64 KB per second of speech), so the socket's `maximumMessageSize` is raised from URLSession's 1 MiB default (~16 s of speech) to 16 MiB (`maximumTTSMessageBytes`). In Curzor (2026-11-12) a sentence of unparsed marker coordinates went past 1 MiB, the receive failed with "Message too long" (EMSGSIZE), the socket closed, and the last 9 of the reply's 20 sentences were never spoken. A socket lost mid-reply still ends the reply cleanly (queued audio plays out, no reconnect; the next reply opens a new socket) and now logs "⚠️ The reply lost its voice…" with how many characters were never spoken.
- Measured end to end (key release → first audio, warm session, no screenshot): Haiku ~1.9 s, Sonnet ~2.7 s, Opus ~2.5 s median; every turn under 3 s.

### Local Configuration

`cognify.local.json` at the repo root (gitignored; see `cognify.local.example.json`): `nodeExecutablePath`, `elevenLabsAPIKey`, `elevenLabsVoiceID`. The app finds the repo root (and so this file and `bridge/`) from `#filePath` at compile time, which works because it only ever runs from this checkout.

## Key Files

| File | Purpose |
|------|---------|
| `Cognify/CognifyApp.swift` | Entry point and app delegate: creates the coordinator, island, cursor overlay, the two windows and the menu bar icon; menu commands (Settings…, New Chat). |
| `Cognify/AppWindowControllers.swift` | The full Cognify window and the Settings window. `AppWindowPresence` switches the activation policy to `.regular` (Dock icon, menu bar) while either is open, back to `.accessory` after. Owns the window's `FullWindowNavigation` (popping out of the island shows the conversation). The window counts as on screen (for Claude's boards) while it's actually visible (occlusion), and as showing the conversation (for read state) only while it's visible and on the conversation. |
| `Cognify/FullAppView.swift` | The full window: `NavigationSplitView` with the system sidebar (search; Today, Learn, Map, Practice; the Library's subjects with their chats; Chats; Settings) and the detail pane for the selected destination: a screen, a subject's page, or the shared conversation on #0B0B0F in the tutor's prose; toolbar model menu and chat menu; rename (alert) and Move to Trash (confirmation) from the toolbar or a row's context menu. |
| `Cognify/FullWindowNavigation.swift` | `FullWindowDestination` (today, learn, map, practice, subject, conversation; titles, symbols, how it's stored) and `FullWindowNavigation`, the window's current destination, remembered between launches. |
| `Cognify/FullWindowSidebarRows.swift` | The sidebar's rows apart from chats: `SidebarDestinationRow`, `SidebarSectionHeader`, `ProjectSidebarRow` (a subject), `SidebarActionRow` ("New …"), `SidebarEmptySectionText`, `SidebarSettingsButton`. |
| `Cognify/FullWindowScreenParts.swift` | What the screens share: `FullWindowScreenScroll`, `FullWindowScreenHeader`, `FullWindowSectionTitle`, `CardTitleLine` (overline + Sample badge), `FullWindowCardRow` (cards side by side, equal heights, wrapping when narrow), and the two capsule button styles. |
| `Cognify/TodayView.swift`, `LearnView.swift`, `KnowledgeMapView.swift`, `PracticeView.swift` | The four screens as honest placeholders (sample data badged, the phase that brings the real data named); each a pure `…ScreenContent` view and a scrolling `…View`. |
| `Cognify/SettingsView.swift` | Grouped form: model, microphone, transcription, ElevenLabs voice ID and masked key (saved to `cognify.local.json`, applied after a restart), screenshot naming, the screen-edge glow, shortcuts (the talk key, fn or Right Option, and the "Press 🌐 key to" notice), permissions, Quit. |
| `Cognify/MarkdownMessageView.swift` | Replies rendered with swift-markdown (SwiftPM package, `project.yml`): paragraphs, headings, lists and task lists, code blocks with copy and Save…, quotes, tables, rules; inline markup to `AttributedString`. Each run of prose (paragraphs, headings, plain lists) is one `Text` (`MarkdownProse`), because SwiftUI selection can't cross separate `Text`s and the user needs to select a whole reply; paragraph gaps are a blank line in a small font (with its own exact line height in the tutor's style). `MarkdownProseStyle` in the environment: `.interface` (SF Pro 14, the island) or `.tutorProse` (New York 15/22, the full window). Code and tables only scroll sideways when they're wider than the reply. |
| `Cognify/CompanionCoordinator.swift` | Central state: bridge, chats, push-to-talk pipeline, microphone choice, speech, latency, model, permissions, screenshots (queue, Claude's capture requests), pointer target, cursor notices, the island's problem/done moments, and the screen-edge glow it drives. |
| `Cognify/ClaudeBridgeClient.swift` | Launches the bridge, speaks its protocol, restarts it on unexpected exit, strips API keys from its environment. Defines the chat/turn Codable types. |
| `Cognify/CognifyLocalConfiguration.swift` | Reads `cognify.local.json`; locates the repo root and bridge entry point; masks keys and writes the ElevenLabs settings back (keeping other entries). |
| `Cognify/PushToTalkShortcutMonitor.swift` | Active CGEvent tap: the talk key's press/release (fn from its own flagsChanged events, keyCode 63; or Right Option, 61), and fn+S (the S is swallowed); media keys (NX_SYSDEFINED) only end a hold. `PushToTalkKey` (the Settings choice) and `GlobeKeySystemAction` (reads macOS's "Press 🌐 key to", never writes it). Needs Accessibility. |
| `Cognify/ScreenCaptureService.swift` | ScreenCaptureKit capture of every display (≤ 2000 px JPEG, Cognify excluded, cursor display marked), Screen Recording permission, staging folder. |
| `Cognify/AudioInputDeviceCatalog.swift` | Lists CoreAudio input devices (name, UID, Bluetooth/built-in) and resolves which mic push-to-talk uses (Automatic avoids Bluetooth mics). |
| `Cognify/PushToTalkAudioRecorder.swift` | Input-only HAL unit capture bound to the chosen mic (no AVAudioEngine), real-time callback → processing queue, device-format-change restart, capture statistics → 16 kHz mono PCM16 + input level. Includes `AdaptivePCM16MonoConverter` and `PCM16MonoAudioConverter`. |
| `Cognify/ElevenLabsScribeTranscriber.swift` | Fast mode: Scribe realtime sessions pinned to English: buffered until connected, manual commit, fallback to partial, errors after release still yield what was heard. |
| `Cognify/ElevenLabsBatchTranscriber.swift` | Accurate mode: one batch Scribe request (`scribe_v1`, English, raw PCM16) for the whole utterance; `ScribeTranscriptCleanup` strips "(background noise)"-style tags. |
| `Cognify/ElevenLabsStreamingSpeechPlayer.swift` | Streaming TTS: warm multi-context socket, sentence splitting + markdown safety net, PCM playback, instant stop, output-device-change recovery. |
| `Cognify/SpeechInputConditioner.swift` | 150 Hz rumble high-pass + clipping limiter applied to every captured buffer; speech-band level for the meter; `SpeechMeterLevelTracker` (fixed-scale, smoothed). |
| `Cognify/CognifyDebugLog.swift` | Thread-safe diagnostics log (`cognify-debug.log` + console). Read it first when a voice turn misbehaves. |
| `Cognify/VoiceTurnLatencyRecorder.swift` | Times each voice turn by stage; writes `voice-latency-log.jsonl`. |
| `Cognify/StatusItemController.swift` | The menu bar icon and its menu: Open Cognify, Settings…, Quit. |
| `Cognify/CursorOverlayController.swift` | One click-through overlay panel per display, rebuilt on display changes, excluded from screen capture. |
| `Cognify/CompanionPointerStyle.swift` | The pointer's five colours from the spectrum (Violet by default, Indigo, Rose, Mint, Black; Settings › Companion; Curzor's saved names still load) and its premium look: body lit from above with a touch of the next spectrum colour, crisp light rim scaled to size, coloured glow plus a tight dark shadow; black is graphite with a silver rim. The Settings swatch picker. |
| `Cognify/CursorCompanionView.swift` | The cursor companion (shown during voice turns and pointing, or always with Settings › Companion, `companionAlwaysVisible`; idle it's just the pointer, no pill; it hides while the user types and returns when the mouse moves, like the system cursor, via key/mouse monitors in `CursorOverlayController`): pointer + solid ink activity pill with the state's glow (listening level/live words, transcribing, thinking, speaking, notices); flies to `point_at` targets (`CompanionPointerFlight`: arc, settle, ripple rings, halo; `CompanionPointerFlightView` draws one frame from plain values). |
| `Cognify/DesignSystem.swift` | Design tokens ("ink and living light", evolved from Pro Black): colors, spectrum, meaning colours, metrics, type styles, motion and glow numbers, with the research behind them; `IslandShape` (notch flares, or a floating pill); rim light; Liquid Glass controls; the island content transition. |
| `Cognify/DesignGlow.swift` | `GlowState` (what each state's glow looks like), `GlowTiming` (rotation, stop drift, Reduce Motion pulse as pure functions of time), `SpectrumGlowBorder` / `.spectrumGlowBorder`, `ShimmerText`. |
| `Cognify/DesignVoiceIndicators.swift` | `AudioLevelBars` (+ `AudioBarSmoothing`, `AudioLevelBarStrip`), `ThinkingDots`, `VoiceActivityIndicator`, built from plain levels; the island's status glyph, the pointer's pill, the guide and "Thinking…" use them. |
| `Cognify/DesignCards.swift` | `CognifyCard` / `cognifyCardSurface()`, `OverlineLabel`, `HeroMetric`, `SampleBadge`, `SampleDataFootnote`, `CognifyMeaning`, `MeaningLabel`. |
| `Cognify/DesignCharts.swift` | `Sparkline` (Catmull-Rom, fading area) and `StreakHeatMap` (+ legend). |
| `Cognify/EdgeGlow.metal` | The screen-edge glow's `[[stitchable]]` colorEffect shader (distance to the rounded screen edge, hue by angle + time, early return beyond 3σ). |
| `Cognify/EdgeGlowOverlayController.swift` | The screen-edge glow: one click-through panel per display, `show(_:)` / `hide()` / `flashScreenCapture()`, fades, ordered out when idle; `ScreenEdgeGlowSurface` (the shader as a pure view). |
| `tools/ui-snapshots/` | `run.sh <dir>`: offscreen PNGs of registered SwiftUI cases (ImageRenderer, real shader), no xcodebuild, no windows; README lists what can't be drawn. |
| `Cognify/ChatRowView.swift` | The one chat row (island and sidebar densities): placeholder avatar, title, timestamp, preview, unread dot, screenshot thumbnail; thumbnail cache; row timestamps. |
| `Cognify/CompanionIslandController.swift` | The Dynamic Island panel: notch geometry per display, presentation state (mini/compact/expanded), the island's `status`, sizes and outline (`IslandLayout`, shared with the snapshots), hover open/close, pinning, click-through outside the outline, focus rules. |
| `Cognify/CompanionIslandView.swift` | The island's SwiftUI: animated outline, solid ink body with the state glow and the problem tint and shake (`IslandStatus`, `IslandSurface`, `IslandStatusGlow`, `IslandStatusGlyph`, all plain values), mini wings (chat + voice state, a problem or the check, or the guide's current step + progress when idle), `IslandHeaderRow` for the open presentations, compact guide/list/footer, expanded sidebar (chats + guide) + conversation; `VoiceBars` for the composer and the guide's mic. |
| `Cognify/QuickStepGuideView.swift` | The Quick Step Guide card (compact, sidebar, inspector, floating and reveal styles): progress ring, numbered steps with tick circles, target chips, pop-out/dock, close, drag-out from the island. `QuickStepGuideCard` (reads the coordinator) wraps the pure `QuickStepGuideCardContent`. |
| `Cognify/GuideStepTargetFinder.swift` | Finds a guide step's target on screen for the pointer: Accessibility tree search of the user's app, then Vision text recognition on a capture; the coordinator falls back to Haiku (`locate_on_screen`). |
| `Cognify/FloatingGuidePanel.swift` | The floating guide: non-activating panel over the user's app, follows the mouse when dragged out of the island, remembers its position, sizes to its steps; its solid ink card (`floatingGuideCardSurface()`). |
| `Cognify/ConversationView.swift` | The active chat's conversation, shared by the expanded island and the full window: message list (`ConversationMessageRow`, a pure view), user bubble, `ReplyThinkingIndicator`, composer (talk or type, send/stop, screenshot queue chip), inline markdown. |
| `bridge/src/main.ts` | Bridge entry: command loop, chat activation, turn lifecycle, message log, transcript backup, latency log. |
| `bridge/src/protocol.ts` | Wire protocol types (source of truth). |
| `bridge/src/claudeChatSession.ts` | One warm Claude Code session: SDK options, streaming input, interrupt, model switch, timing, tool-call tracking. |
| `bridge/src/chatStore.ts` | Chat folders, identity files, index with rebuild-by-scan, message log, atomic writes. |
| `bridge/src/claudeTranscriptFiles.ts` | Finds, backs up and restores Claude Code transcripts. |
| `bridge/src/companionPersona.ts` | The companion system prompt (style, current abilities, voice vs typed) and the `[voice]`/`[typed]` marker. |
| `bridge/src/companionToolServer.ts` | The `cognify` MCP server, the only tools Claude can use: `take_screenshot`, `view_screenshot`. |
| `bridge/src/replyMarkers.ts` | Streams markers (`[[point:…]]`, `[[guide:…]]`, `[[step:…]]`, `[[canvas:…]]`, `[[draw:…]]`, `[[lesson:…]]`) out of the reply text, holding back only what could be a marker; repairs drawing marks written without `draw:` or with an extra `[`; parses point markers. The bridge validates each point and emits `point_at`. |
| `bridge/src/guideMarkers.ts` | The guide marker grammar. |
| `bridge/src/screenTargetLocator.ts` | Step pointing's last resort: one-shot Haiku (no tools, not persisted) finds a control on the app's staged captures and returns AppKit global coordinates. |
| `bridge/src/guideStore.ts` | Each chat's `guide.json`: Claude's markers and the user's commands applied one at a time; the guide as Claude sees it each turn. |
| `bridge/src/screenshotStore.ts` | Per-chat numbered screenshots: save staged captures, read images, rename with a description. |
| `bridge/src/screenshotNamer.ts` | Background naming: one-shot Haiku query → short file-name description. |
| `bridge/src/bridgePaths.ts` | All on-disk locations, with env overrides. |
| `bridge/src/canvasMarkers.ts` | The canvas and draw marker grammar (Phase 5). |
| `bridge/src/canvasLayout.ts` | Claude's building blocks → positioned Excalidraw skeletons: every layout, notes, groups, marks; never overlapping. |
| `bridge/src/canvasStore.ts` | Each chat's `canvases/`: Claude's markers, the app's saved scenes, hidden-after-interrupt, the user's shape names, the description Claude gets, Obsidian export. |
| `canvas-web/src/CanvasApp.tsx` | The canvas page: Excalidraw without its UI, the API the app calls, animated Claude changes, change reports. |
| `Cognify/CanvasWebView.swift` | The canvas page in a WKWebView (cognify-canvas:// scheme, weak message handler, never key on a click). |
| `Cognify/CanvasSession.swift` | The active chat's canvas for every surface (window pane, island, live displays); saving; `CanvasActionPacer`. |
| `Cognify/CanvasPaneView.swift` | The canvas with its Liquid Glass tool palette (`CanvasToolPalette`, also the pieces of the live canvas's toolbar), in the full window and the expanded island. |
| `Cognify/LiveCanvasOverlayController.swift` | Drawing over the live screen: one transparent click-through panel per display and a small toolbar. |
| `bridge/src/projectStore.ts` | Each project's folder: identity, rename, instructions, settings, linked folders, lesson folders, learner notes; the project a chat folder sits in (Phase 6). |
| `bridge/src/materials/extractText.ts` | A material's pages and citation labels, one extractor per kind (PDF helper, pptx XML, textutil, notes, Excalidraw, images). |
| `bridge/src/materials/materialIndex.ts` | Each project's materials: add, remove, link a folder, re-index changed files, search, read and render pages. |
| `bridge/src/materials/searchText.ts` | BM25 keyword search over pages (stemming, title boost, quoted phrases). |
| `bridge/src/materials/materialTools.ts` | `search_materials`, `read_material_pages`, `view_material_page`, shared by project chats and prep; how materials are listed in prompts. |
| `bridge/src/materials/imageDescriber.ts`, `imageFiles.ts` | One-shot Haiku description of an image material; page images sized for the API (≤ 2000 px, < 5 MB). |
| `bridge/src/prep/prepRunner.ts` | The prep queue: one job at a time, stages saved as they finish, resume after a restart, plan approval, cancel. |
| `bridge/src/prep/prepStageQuery.ts`, `prepPrompts.ts`, `lessonSchema.ts` | One prep stage as an isolated Opus query; the stage prompts; the lesson format as zod schemas with validation. |
| `bridge/src/lessons/lessonPlayer.ts`, `lessonNarration.ts` | The live lesson player (lesson turns, progress, controls, `[[lesson:…]]` markers, the note Claude gets); where a narration's sentences and markers are. |
| `tools/cognify-pdf.swift` | The PDFKit helper the bridge runs: per-page text with page labels, and a page rendered to PNG. Built by `npm run build:tools`. |
| `Cognify/ProjectsSession.swift` | The app's one source for projects, materials, lessons, prep jobs and the active chat's lesson progress; prep notifications. |
| `Cognify/ProjectPageView.swift` | A subject's (project's) page in the full window: name, instructions, model, lessons, materials, chats, on token cards (`ProjectPageCard`). |
| `Cognify/PrepSheetView.swift`, `LessonPlanEditorView.swift` | "Prepare a Lesson…", and the plan to check, edit and approve. |
| `Cognify/LessonControlsView.swift` | The playing lesson's controls (window and expanded island); `LessonControlsBar` draws them from plain values; `LessonProgressRing`. |
| `Cognify/MaterialViewerWindow.swift` | A cited material opened at the cited page. |
| `bridge/harness/bridgeHarness.ts` | End-to-end checks of the real bridge (including screenshots and pointing against fake displays), per-model latency, and persona samples. |
| `bridge/harness/makeScreenshotFixtures.swift` | Draws the fake screenshots in `bridge/harness/fixtures/` (element positions known exactly). |
| `project.yml` | XcodeGen spec; `Cognify.xcodeproj` is generated from it. |

## Build & Run

```bash
# 1. Build the bridge (once, and after any change in bridge/src); build:tools compiles the PDF helper (bin/cognify-pdf)
cd bridge && npm install && npm run build && npm run build:tools && cd ..

# 1b. Build the canvas page (once, and after any change in canvas-web/src)
cd canvas-web && npm install && npm run build && cd ..

# 2. Local config (gitignored)
cp cognify.local.example.json cognify.local.json   # then fill in the ElevenLabs key and voice ID

# 3. Claude Code must be logged in with the subscription (one-time): run `claude`, then /login

# 4. After adding/removing Swift files or editing project.yml, regenerate the Xcode project
#    (xcodegen is installed at ~/.local/bin/xcodegen). Package.resolved in Cognify.xcodeproj
#    pins swift-markdown; xcodegen leaves it alone.
xcodegen generate

# 5. Open in Xcode and run (Cmd+R)
open Cognify.xcodeproj
```

On first launch Cognify opens Settings, whose Permissions section asks for Microphone, Accessibility and Screen Recording (screenshots only; voice works without it, and macOS needs Cognify reopened after granting it). macOS grants these per app, so Cognify needs its own grants even where Curzor already has them. Signing uses the Apple Development certificate (team in `project.yml`) so permission grants survive rebuilds.

**Do NOT run `xcodebuild` from the terminal**: it can invalidate the app's macOS permission grants. To catch compile errors without Xcode, typecheck the sources with Xcode's compiler (builds no app, touches no permissions):

```bash
XC=/Applications/Xcode.app/Contents/Developer
$XC/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc -typecheck -parse-as-library \
  -sdk $XC/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk -target arm64-apple-macos27.0 \
  -swift-version 5 -default-isolation MainActor \
  -enable-upcoming-feature NonisolatedNonsendingByDefault -enable-upcoming-feature InferIsolatedConformances \
  -I $MD/debug -I $MD/checkouts/swift-cmark/src/include \
  -I $MD/checkouts/swift-cmark/extensions/include -I $MD/checkouts/swift-markdown/Sources/CAtomic/include \
  "$PWD"/Cognify/*.swift
```

`MD` is the `.build` folder of a throwaway SwiftPM package that depends on swift-markdown (same version as `project.yml`), built once with `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun swift build` (the Command Line Tools' `swift` is broken on this machine). `swift build` of that package is fine; only `xcodebuild` of Cognify is off limits.

### Bridge Harness

```bash
cd bridge
npm run harness             # all functional checks + per-model latency (uses the subscription, ~5 min)
npm run harness -- latency  # latency only
npm run harness -- persona  # sample conversation on each model, printed for reading (~10 min)
npm run harness -- guide    # Quick Step Guide checks (~5 min)
COGNIFY_PROBE_IMAGE=shot.png COGNIFY_PROBE_TEXT="…" npm run harness -- probe  # one question against your screenshot: reply split at each point, plus the guide it made
npm run harness -- screenshots  # screenshot and pointing checks only, against fake displays (~3 min)
npm run harness -- recovery # Claude Code killed mid-chat, two sends at once, app-named turns (~1 min)
npm run harness -- canvas   # Claude draws on a board, a screenshot and after an interrupt
npm run harness -- projects # materials of every kind indexed, cited answers (typed) and named sources (voice), queue_prep, moving chats (~1 min)
npm run harness -- lessons  # a lesson played in a chat: canvas in step, pause and resume, checks, restart (~1 min)
npm run harness -- prep     # a real Opus prep on a tiny project (~3 min; not part of the default run)
npm test                    # offline unit tests (marker parsing, guide store, …): no subscription, ~1 s
../tools/swift-checks/run.sh  # offline Swift checks (what of a voice reply is spoken), built with Xcode's swiftc, no xcodebuild: ~1 s
```

Runs the real bridge against throwaway directories and deletes the Claude Code transcripts it created. Run it after any bridge change. After a persona change, run `persona` and read the replies; its checks only catch over-long replies and claims of shell/file abilities. Keep the Mac awake while it runs (`caffeinate -i`): if the Mac sleeps, the reply streaming at that moment fails, and the next turn can fail while the network comes back.

### Debugging Voice

When a voice turn misbehaves, read `~/Library/Application Support/Cognify/cognify-debug.log` first. It records the mic chosen and its format, buffers, peak level, capture restarts, failed renders and the average room level at release, Scribe connect time, commit and final transcript, and every problem shown to the user. ("Unable to obtain a task name port right for pid …" in the Xcode console comes from WindowServer and is unrelated to audio.) For CoreAudio-level detail, use the system log; note that zsh shadows `log`, so call `/usr/bin/log`:

```bash
/usr/bin/log show --last 15m --style compact --predicate 'process == "Cognify"' | grep -i -E 'avae|AUHAL|aggregate|throwing'
```

## Code Style & Conventions

### Naming and clarity
- Names must be clear to someone with zero context. Prefer longer, specific names (`keyReleaseToFirstAudioMilliseconds`, not `latency`). No single-letter names.
- Keep argument names the same as the variables passed in.
- Clear beats clever. Comments explain *why*, especially around AppKit bridging, audio threads and API quirks.

### Swift
- SwiftUI for UI; AppKit only where SwiftUI can't (panels, event taps, status item).
- UI state lives on the main actor; off-main code is `nonisolated` with explicit, documented thread confinement.
- async/await for asynchronous work.
- Interactive controls show the pointing-hand cursor on hover (`pointingHandCursorOnHover()`).

### Bridge (TypeScript)
- Same naming rules. stdout is reserved for the JSON protocol; log with `console.error`.
- Protocol changes go in `protocol.ts` first, then `ClaudeBridgeClient.swift`.
- New Claude capabilities are tools on the `cognify` MCP server, never built-in Claude Code tools.
- Verify Agent SDK / Claude Code / ElevenLabs behavior against the installed types and current docs, and add a harness check for anything the app depends on.

### Do NOT
- Do not edit the Clicky reference clone (`../clickly/clicky`).
- Do not edit, build or run anything in Curzor (`../clickly/curzor`), or touch its data (see the fork note).
- Do not add an Anthropic API key anywhere, or enable built-in Claude Code tools in companion sessions.
- Do not run `xcodebuild` from the terminal.
- Do not add features beyond the current step of the roadmap.

## Keeping This File Current

When a change affects anything documented here (new or removed files, architecture, storage layout, build steps, conventions, roadmap status), update this file in the same change.
