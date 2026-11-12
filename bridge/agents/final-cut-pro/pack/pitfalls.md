# Final Cut Pro pitfalls (beginner traps and fixes)

## Storage and libraries

- **The library fills the internal disk.**
  - By default, import copies media into the library ("Copy to library storage location"). Render, analysis, optimized and proxy files also live inside it.
  - Fixes:
    - Keep libraries on an APFS external SSD, or point Library Properties > "Modify Settings" > Media to an external folder, or import with "Leave files in place".
    - Free space with File > "Delete Generated Library Files…": "Delete Render Files" (unused or all), plus "Delete Optimized Media" or "Delete Proxy Media" if wanted.
    - Originals are never touched, and Final Cut can rebuild everything it deletes.
- **"Leave files in place" means the media isn't in the library.** Moving or renaming the originals gives "Missing" clips.
  - Relink: File > Relink Files > "Original Media…".
  - Before moving the library to another Mac: File > "Consolidate Library Files…" (the name follows the selection).
- **Automatic backups** (`~/Movies/Final Cut Backups`) hold the database only, never media. Restore with File > Open Library > "From Backup".
- **Motion templates and third-party plug-ins aren't in the library.** Before moving: Library Properties > Motion Content > "In Library", then "Consolidate". Install the same plug-ins on the other Mac.
- **Deleting clips, projects or events** (File > "Move to Trash", ⌘Delete) moves their managed source media to the macOS Trash, unless another project uses it. Emptying the Trash makes it permanent. A library must keep one event.
- **No Save and no history after quitting.** Final Cut saves continuously, and undo ends when you quit. Use Edit > "Snapshot Project" (⇧⌘D) before big changes.
- **Two apps**: the one-time-purchase "Final Cut Pro" (`com.apple.FinalCut`) and "Final Cut Pro Creator Studio" (`com.apple.FinalCutApp`) open the same libraries, but only one can run at a time.

## Rendering and performance

- **Render files pile up** on long projects.
  - "Background render" (Settings > Playback) is off by default from 12.3, but an upgraded install may still have it on.
  - Render on demand: Modify > "Render Selection" (⌃R) / "Render All" (⌃⇧R).
  - Timeline edits, app, macOS or plug-in updates, and moving between Macs leave stale render files.
- **Choppy playback on a laptop.**
  - Viewer View pop-up > "Better Performance".
  - Then proxies ("Create proxy media", then "Proxy Preferred").
  - Phone H.264/HEVC footage plays worse than ProRes.
- **Exporting on proxies lowers quality.** Set View > "Optimized/Original" before Share.
- **Background Tasks** (⌘9): import, transcoding and analysis (including Transcript and Visual Search), rendering, sharing, backups.
  - Missing search results or thumbnails usually mean analysis isn't finished.
  - Quitting or closing the library cancels tasks (Final Cut asks first).

## Magnetic timeline surprises

- **Deleting a storyline clip deletes its connected clips** (B-roll, titles, music).
  - Hold ` (grave accent) while pressing Delete to keep them; they shift to the nearest storyline clip.
  - Or use "Replace with Gap" (⇧Delete).
- **Connected clips follow the clip under their connection point.**
  - Re-anchor with ⌥⌘-click.
  - Hold ` to move or trim a storyline clip alone.
- **Music connected to the opening clip moves when the opening is reordered.** Connect it to a stable clip, or move it into the primary storyline (⌥⌘↓).
- **The Position tool (P) overwrites and leaves gaps**; the Select tool (A) ripples. "My clip got chopped" is often P left on.
- **Edits happen at the skimmer**, not the playhead, when the pointer is over the timeline (W, Q, D, ⌘B). Turn skimming off (S) while learning.
- **A leftover range** (I/O) makes the next edit or export use only that range. Clear it with ⌥X.
- **Append (E) goes to the end** of the storyline, not to the playhead. Insert is W.
- **Trims stop at the end of the source media.** Slip, roll and transitions need extra media ("handles"). Without them, transitions offer to overlap and shorten the project.
- **Source Media mode sticks.** After ⇧2 or ⇧3, edits stay video-only or audio-only until ⇧1.
- **Toggles that stick**: V disables a clip (dimmed; it doesn't play or export). ⌥S Solo grays out everything else.

## Project versus event settings

- **The first clip sets the project format** when automatic settings are on: a vertical phone clip first makes a vertical project. Fix it in Project Properties (⌘J) > "Modify".
- **The frame rate is locked** once the timeline has anything in it. Make a new project and paste the clips in. 90/100/120 fps need Format > "Custom".
- **Clips with a different frame size** follow the Video inspector's Spatial Conform ("Fit", "Fill", "None"). Black bars mean "Fit".
- **Library color processing** ("Standard" or "Wide Gamut HDR", in Library Properties) limits the project color spaces.
- **Clips "gone" from the browser**: the Filter is set to "Hide Rejected" or "Favorites"; switch it to "All Clips". A project you can't find: File > "Reveal Project in Browser" (⌥⇧F).

## Clip appearance confusion

- No waveforms or filmstrips: that's Clip Appearance (⌃⌥1–6) or the Clip Height slider, not missing media.
- Squeezed timeline: Zoom to Fit (⇧Z) and Vertical Zoom to Fit (⌥⇧Z).
- Expanded audio stays expanded: Clip > "Collapse Audio" (⌃S). Audio lanes regroup clips by role: Timeline Index > Roles > "Hide Audio Lanes".

## Features with conditions

- **Apple silicon only**: Generate Captions (U.S. English; downloads a language model once), Transcript Search, Visual Search. Magnetic Mask is recommended on Apple silicon.
- **Apple Creator Studio subscription**: premium downloadable titles, transitions and generators (they show a Download button).
- **Edit Detection** splits only at hard cuts (it may miss fades), and not on titles, generators, audio, stills or gaps. Remove its dotted through-edits with Trim > "Join Clips".
- **12.4 only (not installed here; needs macOS 27)**: Cinematic adjustments for iPhone 18 Pro and iPhone Duo video.
