# Phases 5, 6, 7 and 4: decisions

Written 2026-11-07, when the user handed over the whole plan ("Curzor Build Plan: All Phases") and asked for it to be built without them. Each prompt asks Claude Code to plan first and push back; since the user wasn't available, the plan and the push-back are recorded here instead, and the build follows them. Build order is the plan's: fixes → 5 → 6 → 7 → 4.

## 0. Fixes first

A full review on 2026-11-07 found bugs in the turn lifecycle that every later phase would build on (lesson playback, drawing interrupts, Do-mode turns). They are fixed before Phase 5:
- A new chat couldn't restart its Claude Code process after it died (`sessionId` was reused instead of `resume`).
- Sending while a reply streamed applied the old reply's end to the new turn.
- A bridge crash mid-reply left the app stuck on "thinking".
- A quick Control+Option tap reported "microphone is silent".
- One failed guide command made every later send in that chat fail.
- Guide text fields didn't keep the island open; Esc closed the island instead of the field.
- Push-to-talk work ran inside the system-wide keyboard tap.
- Smaller ones: concurrent sends and opens in the bridge, unclosed markers, unreadable message lines, late points from a cancelled reply.

Offline unit tests (`npm test`, no subscription) now cover the deterministic parts: marker parsing, guide store, layout, schemas.

## Phase 5: canvas

**Rendering: Excalidraw itself, in a web view.** `canvas-web/` is a small React app around `@excalidraw/excalidraw`, built to static files and loaded into `WKWebView` through a custom `curzor-canvas://` scheme. Reasons: the hand-drawn look, arrow binding and text in shapes come for free; the scene is exactly Excalidraw's format, so it opens in Obsidian's plugin; a native re-implementation of rough.js would take far longer and look worse. Excalidraw's own UI is hidden; Curzor draws its own Pro Black toolbar.

**One drawing layer, several backgrounds.** A canvas is an Excalidraw scene plus a `background`: `board` (dark board), `screenshot` (one of the chat's screenshots, as a locked image at the bottom of the scene, in image pixel coordinates), `live` (transparent, over the real screen, display points). Phase 7 adds `lectureFrame`. A new background is a new case in one enum on each side.

**Claude draws with markers, not a tool.** Pointing and the guide both moved to markers because tool calls got batched and lost text. Drawing has the same need, plus one more: elements must land when the voice reaches them, which markers already do (the point-sync machinery). A tool call would also add seconds of silence before the explanation while Claude writes the whole diagram. So:
- `[[canvas:new board flowchart right|DNS resolution]]` opens a canvas with a layout.
- `[[draw:node resolver|Recursive resolver]]`, `[[draw:arrow browser>resolver|asks]]`, `[[draw:note resolver|caches answers]]`, `[[draw:highlight resolver]]`, `[[draw:group dns|DNS servers|root,tld,auth]]`, `[[draw:edit resolver|…]]`, `[[draw:remove x]]`.
- Over a screenshot or the live screen, coordinates like point markers: `[[draw:circle S,D,X1,Y1,X2,Y2|Color wheels]]`, `[[draw:arrow-to S,D,X,Y|Lift]]`, `[[draw:label S,D,X,Y|text]]`, `[[draw:box …]]`. Live drawing requires a screenshot from this turn (the fresh-screenshot rule).

**Building blocks + automatic layout, in the bridge.** Claude names things; the bridge places them. Layouts: flowchart (right/down, layered), sequence, timeline, stack, comparison, cycle, tree, and free (annotations only). Layout is deterministic, never overlaps (unit-tested), and avoids the user's own drawings. When a new node changes the layout, existing elements glide to their new places instead of jumping.

**Sync with the voice.** Each marker becomes a `canvas_ops` event at its place in the text; in a spoken reply the app runs it when the speech reaches that sentence (same as `point_at`). Typed replies apply ops as the text arrives, at most one every 350 ms so the build-up stays visible.

**Interrupt = pause.** Push-to-talk stops speech and the reply as today. Ops the voice hadn't reached aren't drawn. The next message tells Claude what the user heard and which elements weren't drawn yet, so it answers and offers to carry on; continuing re-uses the same element names.

**Working together.** Manual tools: select, pen, rectangle, ellipse, arrow, text, eraser, plus undo, clear, close. The app sends the scene to the bridge after every change. Each message carries a text description of the canvas (Claude's elements by name, the user's as `u1`, `u2`…, with positions and arrows) and, when it changed, a PNG of it. "Add the retry path here" edits the existing diagram.

**Storage.** `canvases/001 DNS resolution.excalidraw` (plain Excalidraw JSON) plus `canvases/.canvas-index.json` (number, title, background, layout, Claude's element names). "Send to Obsidian" writes `Excalidraw/<title>.excalidraw.md` into the vault (the plugin's own folder setting), with the screenshot as an embedded file.

**Where it shows.** Board and screenshot canvases: the full window's right pane (beside the chat) and the expanded island (Chat / Canvas switch). Live drawing: one transparent panel per display, click-through unless a drawing tool is picked, never key unless typing text. Esc or × closes; Clear is one click.

## Phase 6: projects and prep

**Projects are folders** in `~/Documents/Curzor/projects/<name>/`: `.curzor-project.json` (identity), `instructions.md`, `settings.json` (model, voice), `materials/`, `lessons/`, `learner-notes.json`, and `chats/` (project chats keep the Phase 1 rules; the chat index scans both roots; moving a chat moves its folder).

**Materials indexing: page-level search, not embeddings.** No API key means no embedding API, and local embedding models are heavy. Textbook questions are full of exact terms ("slow start", "ssthresh"), which keyword search handles well, and Claude rewrites queries itself. Each material is split into pages (PDF page, slide, note section), the text is extracted once (`tools/curzor-pdf`, a PDFKit command-line helper built with `swiftc`; `textutil` for docx; slide XML for pptx), and a BM25 index is saved beside it. Tools: `search_materials`, `read_material_pages`, `view_material_page` (the page as an image, for figures and equations). Obsidian folders can be linked in place and re-indexed when they change.

**Citations** are markdown links `[Kurose & Ross, p. 245](cite:m3?page=245)`; the app shows them as chips that open the page. Voice says the source in words and never reads the link.

**Prep runs in the bridge, in the background, with Opus.** One job at a time (the subscription's rate limit is shared with live chats), queued in a file so it survives restarts. Stages, each saved before the next starts, so an interrupted prep resumes: plan → (optional approval: remove, reorder, add, change focus) → concept sheet → each unit → done (a macOS notification). Structured output (`outputFormat: json_schema`) plus zod validation, with one repair attempt.

**Lesson format.** `lessons/<n> <title>/lesson.json`, pretty-printed for hand editing. Units: `concept` (narration script with `[[draw:…]]` markers + canvas layout), `walkthrough` (guide steps with targets + narration), `check` (questions, rubric, hints, other angles), and `video` (Phase 7). Plus `concept-sheet.md` (key ideas, likely confusions, examples, other angles).

**The live player is the bridge, not Claude.** Prepared narration is played verbatim as a "lesson turn": it streams through the same text, voice and canvas pipeline, so drawing lands on the spoken word, and it's saved to the chat. Claude is told what was presented, so questions are answered from it (Sonnet, fast). Check units are Claude turns with the rubric: `[[lesson:passed]]` moves on, `[[lesson:retry|…]]` re-explains from another angle, `[[lesson:struggle|…]]` records what went wrong in the project. Progress (`lesson-progress.json` in the chat folder) survives quitting.

## Phase 7: lectures and agents

**Remotion templates, filled in by prep.** `lecture-web/` holds eight templates (title, diagram build-up, process steps, code walkthrough, comparison, timeline, formula derivation, recap), each a React component with a zod schema. Prep fills the data; it never writes animation code. Style: Pro Black (black, silver type, rim light, one blue accent, Apple-style springs), so lectures look like the rest of Curzor. The prompt asks to see one or two first; instead, preview frames of every template are rendered to `docs/lecture-previews/` for the user to judge, and the style lives in one theme file.

**Narration** is generated during prep with ElevenLabs' TTS-with-timestamps endpoint in the user's voice. Character timings become word timings, and every animation cue is written against a word, resolved to a frame.

**Playback is live** (`@remotion/player` in a web view), so pausing is exact. MP4 export is optional, via Remotion's renderer with the installed Chrome and ffmpeg. Push-to-talk pauses the player; the paused frame (a web-view snapshot) becomes a `lectureFrame` canvas, and the scene's metadata (what's on screen, where) goes to Claude, so it can draw on the frame by element name.

**Agents** live in `~/Documents/Curzor/agents/<name>/`: `agent.json` (name, avatar, app bundle IDs), `persona.md`, and a skill pack (`ui-map.md`, `shortcuts.md`, `workflows.md`, `pitfalls.md`, `versions.md`, `scripting.md`, `learned.md`). Seed packs for DaVinci Resolve, Final Cut Pro, Blender and Exploratory are in the repo. An agent chat gets its persona and pack in the system prompt (big sections through a `read_skill_pack` tool). The frontmost app suggests an agent. Claude proposes pack additions with `[[pack:propose|section|text]]`; the user approves them in a review list. The Exploratory agent's proposals build a starter pack for the app it's in.

**ElevenLabs conversational agent experiment:** the constraint (the Claude session stays the brain) means the ElevenLabs agent could only relay audio, which is what the current pipeline already does with less latency. Evaluated in `docs/phase7-voice-agent-evaluation.md`; not built.

## Phase 4: computer use (last)

Unknowns test first (the server started as Curzor, TextEdit access, one screenshot, no clicks), then:
- **Safety core.** The event tap moves to its own thread, so Esc and a Control+Option tap stop actions even when the main thread is busy; the tap writes the stop to the bridge itself. Curzor owns approvals: per app, per shell command or file edit, and always individually for destructive or sensitive actions. Hidden apps are written to disk before anything is hidden and restored after the turn, after an interruption, and at the next launch. Synthetic keys are ignored by our shortcuts. Every action goes to the chat's `actions.jsonl`, with before/after screenshots for clicks. Only one chat acts at a time. Blocklist: Curzor, Keychain Access, password managers, banking.
- **Layers, most reliable first.** Scripting (AppleScript/JXA, Blender's Python through a Curzor add-on, Resolve's scripting API if the free version allows it), then Accessibility actions on the element the step-6 finder already finds (no mouse), then built-in computer use (`claude --computer-use-mcp` started by the bridge as a stdio MCP server with Curzor as the host, using the bridge's pinned `claude`), then the shell and file tools, each call approved.
- **Modes.** Teach (today), Do, Do & explain, chosen from the request; the guide ticks steps Claude performs, and "do step 3 for me" works.
