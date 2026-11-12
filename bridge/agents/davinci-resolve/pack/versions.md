# What changed in Resolve 20 and 21 (so instructions aren't outdated)

Sources: Blackmagic's New Features Guides (20, 20.1, 20.2, 21), the 21.1 and 21.1.1 readmes, and the 21.1 manual. The user is on 21.1.1 free, which needs macOS 15+ and Apple silicon.

## 20.0

- **Keyframe and Curve Editor** replaced the old editor. On Cut and Edit it's a panel ("Keyframes" in the Edit page toolbar, or the timeline's "Keyframe Editor" button), with a Curve icon at its upper left. Guides that edit keyframes in a strip under each clip are from 19 or earlier.
- **DaVinci Resolve > Extras Download Manager** downloads AI models.
- **Voiceover recording** on Cut and Edit: the "Voiceover" button, or Timeline > Record Voiceover.
- **AI tools** live under Clip > AI Tools, Timeline > AI Tools and Media Pool right-click > AI Tools. Almost all are Studio.
- **Magic Mask v2** (Studio); the old one is under "Legacy Object Mask".
- **Smooth Cut uses Speed Warp** (Studio); untick it for the optical-flow version.
- **Generated-media folder**: set in the New Project dialog or Master Settings > Working Folders.

## 20.1 and 20.2

- ⇧Space opens Effects Search on every page. Old "⇧Space = play around" advice is outdated.
- C moves the playhead to the mouse pointer (Edit timeline). Hold C and move to skim the viewers (20.2).
- Ripple trims keep sync; source-track patching was redesigned (20.2).

## 21.0

- **Photo page**, between Media and Cut in the page order. File > New Photo Album.
- **Media Pool**: bin tabs (⌘T / ⌘W), star ratings, Export as PDF, "AI Clip Analysis" and IntelliSearch (Studio).
- **Keyframe editor**: Step In/Out, Loop and Ping Pong, Reverse Keyframes, multi-clip keyframes.
- **Edit**: Timeline > Select Transitions; Compare with Timeline Backup; Font Browser; spell check.
- **Color**: Color > MultiMaster Trim Manager; Layer List view in the node graph; up to 8 node stack layers.
- **Fairlight**: folder tracks.
- **Preferences and Project Settings** gained search fields.
- **New AI tools (all Studio)**: Speech Generator, Slate ID, Motion DeBlur, CineFocus, UltraSharpen.

## 21.1 (Sept 2026)

- **Multicam** became a Timeline Viewer mode button.
- **Inspector presets.**
- **Keyboard**: custom presets created in 21.1+ inherit new factory shortcuts.
- **Scripting**:
  - "We have moved the ability to script in Python to the Studio version" (free readme).
  - The bundled Python 3.14 and the MCP server ("File > Setup AI Assistants") are Studio. Python 2 was dropped.
  - API (CHANGELOG): overloaded signatures deprecated; `SetLUT` / `GetNumNodes` / `GetNodeLabel` moved from TimelineItem to Graph; new transition, fade, speed, normalize and multicam calls.

## 21.1.1

- The Trim editor acts on all selected edits.
- Multicam actions work in single viewer mode.
- Async scripting APIs (Studio).
- 21.1.x projects won't open in 20.3.2.

## Translating old instructions

- Page keys "⇧2–⇧8" predate the Photo page; confirm in Workspace > Switch to Page.
- "Run your Python script from Workspace > Scripts" doesn't work in 21.1 free.
- Bundled example 3's `timeline.ApplyGradeFromDRX(...)` is pre-21.1; use `item.GetNodeGraph().ApplyGradeFromDRX(path, mode)`.
