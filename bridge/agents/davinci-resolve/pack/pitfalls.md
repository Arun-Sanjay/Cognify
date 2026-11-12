# Pitfalls and free-vs-Studio limits (Resolve 21.1.1 free, Apple silicon)

## What beginners get wrong

- **Wrong frame rate.** "Timeline frame rate" (Project Settings > Master Settings) can't be changed once media is in the Media Pool. Set it first, and answer the import prompt deliberately. Fixing it later means a new project, or per-timeline settings.
- **Thinking media is copied.** Resolve links to files. Moving or renaming them in Finder gives "Media Offline"; relink with right-click > "Relink Selected Clips". Archive with File > Media Management, or Project Manager > Archive.
- **Thinking projects are files.** Projects live in a project library (database). Back up with File > Export Project (.drp) and turn on "Project Backups" (Preferences > User > Project Save and Load). Live Save saves as you go; it isn't a backup.
- **Projects can't go backwards.** A project opened in 21.1.x can't be opened in 20.3.2.
- **Panel focus.** The same key does different things in different panels (the Media Pool vs. the timeline). If a shortcut "does nothing", click the panel first. Preferences > User > UI Settings > "Show focus indicators in the user interface" shows which panel has focus.
- **Laptop keys.** F9–F12 need fn unless macOS uses them as standard function keys. Ripple delete is Forward Delete (fn-Delete); plain Delete lifts and leaves a gap.
- **Stuck in a mode.**
  - Blade (B) or Trim (T) left on makes every click cut or ripple; press A to return.
  - Dynamic Trim (W) left on makes J/K/L trim instead of play; press W to turn it off.
  - With Linked Selection off, audio drifts out of sync. A red out-of-sync timecode offset appears at the left of the clip's name bar.
- **Rippling the wrong tracks.** Ripple and insert edits move every unlocked track. Lock music or B-roll tracks (lock icon) when needed, and check the destination and Auto Select controls.
- **Grading on the wrong node.** A window or qualifier drawn on the balance node turns the whole correction into a secondary. Add a node first (⌥S, or ⌥C for a circle window).
- **Grading what you see, not what you measure.** The MacBook display is wide-gamut and bright. Read the scopes (⇧⌘W). "Use Mac Display Color Profile for viewers" changes how the viewer looks.
- **Gamma shift on export.** QuickTime Player and browsers can show Rec.709 exports lighter than the Resolve viewer. For web delivery, turn on Preferences > System > General > "Automatically Tag Rec.709 Scene Clips as Rec.709-A", or set the output tags in Project Settings > Color Management.
- **Fusion order.** Fusion comes before the Color page in processing. Fusion viewers don't show the grade, and a grade applies on top of the Fusion result.
- **Rendering.** "Add to Render Queue" only queues the job; "Render All" starts it. Check the "Render" range (Entire Timeline vs In/Out) and the Location before rendering.
- **Proxy surprises.** "Prefer Proxies" affects playback only. Final renders use the originals unless "Use proxy media" is checked in Advanced Settings. Proxies and optimized media are separate files; Timeline Proxy Resolution makes no files.
- **Disk filling up.** Cache, optimized media and proxies go to the first scratch disk or the Working Folders paths. Use Playback > "Delete Render Cache".
- **Missing panel.** Workspace > Reset UI Layout.

## Free vs Studio (verified for 21.1)

Sources:
- [M] the 21.1 Reference Manual's "(Studio Version Only)" labels.
- [C] Blackmagic's "DaVinci Resolve 21.1 Studio and iPad Features" chart, Sept 2026.
- [R] the free 21.1 readme.
- [L] checked on this Mac's install.

Studio only:
- AI masking and tracking: Magic Mask (v2; legacy v1 too [C]), IntelliTrack AI Point Tracker, Object Removal, Depth Map, Relight, Face Refinement, Beauty, Face Reshaper, Face Age Transformer, Blemish Removal, CineFocus, UltraSharpen [M][C].
- Noise and motion:
  - The Motion Effects palette: temporal and spatial noise reduction, UltraNR, motion blur.
  - Lens Blur, Motion DeBlur [M][C].
- Retime and framing: Speed Warp (Smooth Cut falls back to optical flow if you uncheck Speed Warp), Super Scale, Smart Reframe, Scene Cut Detection [M][C].
- Text and transcription: transcription, text-based editing, Create Subtitles from Audio, AI Animated Subtitles, IntelliScript, IntelliSearch, Slate ID [M][C].
- Audio AI: Voice Isolation, Dialogue Separator, Music Remixer, Music Editor, Voice Convert, Dialogue Matcher, Audio Assistant, Beat Detector, Remove Silence (IntelliCut), Speech Generator [M][C].
- Look and finishing: Film Look Creator, Halation, Film Grain, Dehaze, Deflicker, Lens Flare and many more Resolve FX (look for "(Studio Version Only)") [M]. Free may show some of them with a watermark rather than hiding them. That's commonly reported but not in the manual; check per effect.
- HDR and output: the HDR (ST.2084/HLG) scope scale, Dolby Vision and HDR10+ analysis and MultiMaster trims, DCP/IMF native encoding, Video Clean Feed, Remote Rendering [M][C].
- Formats: timelines and renders above UHD (3840x2160) or above 60 fps; 96 kHz+ sample rates; stereoscopic 3D; immersive/VR workflows [C].
- Processing: background rendering and analysis; multiple GPUs (irrelevant on a MacBook) [C][R].
- Downloads and capture: Extras Download Manager (AI models) [C]; Photo page camera tethering/capture (check) [C].
- Scripting and integrations:
  - The scripting API; external scripting ("External scripting using" is labeled "(Resolve Studio only)"); Python scripting at all ("We have moved the ability to script in Python to the Studio version") [M][C][R].
  - The AI Assistants MCP server; this install has no `ResolveMCP` binary [C][L].
  - Workflow Integrations, encode plugins [C][M].

Free (works here):
- Editing on Cut and Edit, Fusion compositing (most nodes), Fairlight mixing and most Fairlight FX: Dialogue Leveler, Noise Reduction, De-Esser, De-Hummer, Dialogue Processor, EQ, dynamics [C][M].
- Color: all primary and secondary tools except those listed above (qualifiers, Power Windows with the Cloud and Point trackers, curves, Color Warper, HDR palette), LUTs, Color Space Transform, Auto Color and Shot Matching, Gyroscopic Stabilization [C].
- Blackmagic Cloud collaboration [C].
- Proxies and optimized media; Blackmagic Proxy Generator Lite ships in the app bundle [L].
- H.264/H.265 decode and encode on macOS, listed as "GPU accelerated" in the 21.1 codec list.

Unverified or conflicting:
- **10-bit H.264/H.265 (Main10) encode and decode in free on Mac.** The codec list has no Studio note for macOS, but Studio marketing pages list 10-bit encoding as Studio. Have the user check the "Encoding Profile" menu for "Main10".
- **The codec list's ">= 4K encoding is Studio" footnote** probably means DCI 4K, since free allows UHD 3840x2160. Unverified for UHD H.265 here.
- **Optical Flow retiming** is believed free; only Speed Warp is confirmed Studio (check).
- **Lua scripts in free 21.1**: see scripting.
- **Chroma Warp**: free or Studio is unverified.
