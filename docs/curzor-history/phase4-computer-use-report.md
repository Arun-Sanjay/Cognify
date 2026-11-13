# Computer use compatibility report (Phase 3 step 7, input for Phase 4)

Tested 2026-10-20 against Claude Code 2.1.302 and the Agent SDK 0.3.299 that the bridge bundles.
Sources: the official docs (code.claude.com/docs/en/computer-use), the bundled `claude` binary, an SDK probe session, and the `computer-use` MCP server started on its own.
Nothing was integrated into the app. No test moved the mouse.

## Answers

### Does it run through the Agent SDK on the subscription?

**No.**

- The docs say: "It requires an interactive session, so it is not available in non-interactive mode with the `-p` flag."
- The binary confirms it. The server is only added when the session is interactive: `if(!ve()&&…&&ESn())`, where `ve()` is `!launchOptions.isInteractive()`. Agent SDK sessions are non-interactive.
- An SDK probe with all setting sources (`user`, `project`, `local`) listed 21 MCP servers. None was `computer-use` (not even as disabled), and there were no `mcp__computer-use__*` tools.

Other requirements, from the docs:
- macOS only.
- Pro or Max plan, signed in through claude.ai.
- Enabled per project in `/mcp`. It's stored as `enabledMcpServers` in `~/.claude.json`.
- Two macOS permissions: Accessibility and Screen Recording.

Unsupported way around it (rejected): the server is the `claude` binary run as `claude --computer-use-mcp`.
- It starts on its own and lists 24 tools: `request_access`, `screenshot`, `left_click`, `type`, `key`, `scroll`, `computer_batch`, and others.
- It could be added to the SDK as an ordinary stdio MCP server.
- The flag is undocumented.
- The Esc stop hotkey, the one-session lock, the "Claude is using your computer" notices, the auto-unhide at the end of a turn, and the per-app approval prompt all live in the interactive CLI host, not in the server. Run this way, those safety parts are missing or half-working.

### Do our windows stay visible?

**Expected: no.**

- Docs: "When Claude starts controlling your screen, other visible apps are hidden so Claude interacts with only the approved apps."
- Only the host terminal is exempt. It is detected from `__CFBundleIdentifier` or `TERM_PROGRAM`, and the binary logs it as the "surrogate host (hide-exempt, activate-skip, screenshot-excluded)".
- Curzor is a separate app, so the island, the floating guide and the pointer overlay are hidden with it while computer use works, then restored when the turn ends.
- None of our panels set `NSWindow.canHide = false`, so hiding the app takes all of them.
- *Live check below.*

### Can the overlay still draw and animate?

- If Curzor is hidden, no.
- If it isn't hidden (for example, if Curzor itself is approved), our global mouse monitors do see computer use's synthetic events, so the companion pointer would follow its cursor.
- Typing through `type` or `key` fires our "hide while typing" monitor, so the pointer hides while it types.
- *Live check below.*

### Do its screenshots see our windows?

- They only leave out the host terminal ("Terminal excluded from screenshots").
- The overlay sets `sharingType = .none`. Whether that still hides it from ScreenCaptureKit on macOS 26 is part of the live check.
- The island and the floating guide don't set it. If they're visible, they appear in its screenshots and can cover controls it wants to click.

### Conflicts with focus, hotkeys and our event tap

- **Push-to-talk tap:** ours is `.cgSessionEventTap` at the head, as a `.defaultTap`. Computer use posts synthetic `CGEvent`s (`libcomputer_use_input.dylib`), which pass through session taps. So if it presses a shortcut containing Control+Option, Curzor starts listening. It would also swallow Control+Option+S.
  - **Fix for Phase 4:** ignore events whose `eventSourceStateID` isn't the HID system state. Synthetic events usually carry a private source.
- **Esc:** computer use registers a global Esc hotkey and *consumes* the key press. During its turn, Esc in our ask and edit fields does nothing in Curzor and aborts computer use instead. When no computer-use call is running, the log line is "user escape with no CU call in flight; consumed only".
- **Focus:** before each action it activates the target app ("prepareForAction: activated …"). Our panels are non-activating, so we never fight for key status. But a guide field being edited loses keyboard focus to the target app.

### Lock and "press Esc to stop"

- One session at a time. A session takes `~/.claude/computer-use.lock` at its first action and releases it only when the session *exits*.
- A second session's computer use fails with "Computer use is in use by another Claude session".
- If Curzor's own bridge ever runs it, a terminal session doing computer use blocks Curzor until that session exits, and the other way round.
- Esc anywhere, or Ctrl+C in the terminal, stops it, unhides apps, and keeps the lock.
- When the Esc hotkey can't be registered, the notice falls back to "press Ctrl+C to stop".

## Live check (needs a person; it moves the real mouse)

1. In Terminal, run `mkdir -p ~/cu-test && cd ~/cu-test && claude`.
2. Run `/mcp`, choose `computer-use`, then Enable.
3. In Curzor: pin a floating guide, and leave the companion pointer visible.
4. Ask: "Open TextEdit, make a new document, type hello from computer use, then select all." Approve TextEdit.
5. Watch and note:
   - (a) Do the floating guide, the island and the pointer disappear?
   - (b) Do they come back after the turn?
6. Ask: "In your last screenshot, did you see a floating checklist panel, a pill at the top of the screen, or a blue cursor next to the mouse?"
7. Run it again. Mid-run, tap Control+Option. Does Curzor start listening, and does computer use notice?
8. Run it again and press Esc mid-run. Does it stop cleanly, and is Curzor fine afterwards?

## Phase 4 architecture options

**A. Claude Code's built-in computer use through the SDK: not possible.**
- It isn't offered in non-interactive sessions.
- The `--computer-use-mcp` workaround is undocumented and drops the safety parts that live in the CLI host.

**B. Drive an interactive `claude` in a hidden terminal (PTY) from Curzor.**
- What works: real computer use on the subscription.
- Launched with `__CFBundleIdentifier=com.arunsanjay.curzor`, Curzor could even become the host that isn't hidden and is left out of screenshots.
- Problems:
  - We'd be scraping a terminal UI, and its approval prompts appear in that terminal.
  - Any CLI update can break it.
  - It still hides all the user's other apps while it works.
- Not recommended.

**C. Our own control tools (recommended).**
- The bridge exposes Curzor-defined tools through the SDK's in-process MCP server (`createSdkMcpServer`), such as `press_control`, `set_value`, `choose_menu_item`, `open_app`, `run_shortcut`.
- The Swift app performs them, in this order:
  1. **Accessibility actions** (`AXPress`, setting `AXValue`, menu items) on the element step 6 already finds. These press buttons *without moving the real mouse*, which fits the rule that we never move the user's mouse.
  2. **AppleScript / Shortcuts** for apps that can be scripted (Finder, Mail, Music, System Events, Obsidian through its URL scheme).
  3. **Synthetic `CGEvent` clicks and typing**, only as a last resort, with the user's OK.
- We keep everything visible: the island shows "Doing step 2…", the pointer shows where it acts, the guide ticks itself.
- We own the safety parts:
  - per-app approval (remembered in Settings);
  - a stop key (Control+Option tap or Esc while acting);
  - no hiding of the user's windows.
- It runs on the subscription, since it's ordinary SDK tools.
- Cost: we build approval, stop and the action executor ourselves. Accessibility coverage varies by app (Electron and canvas apps are weak), and fallback 3 covers those.

**D. The Claude Desktop app's computer use.** It's the same engine as the CLI. It can't be embedded, so it's not an option for Curzor.

**Recommendation:** C, built as "pointing becomes pressing". Start with Accessibility actions on targets the step-6 finder already finds, add scripting next, and use synthetic input last.
- Phase 4 should also make the push-to-talk tap ignore synthetic events. That's needed under any option once Curzor runs next to computer use in a terminal.
