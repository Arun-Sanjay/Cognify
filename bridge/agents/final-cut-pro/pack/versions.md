# Final Cut Pro versions: what changed (11.x to 12.x)

Sources: Apple's Final Cut Pro release notes (support.apple.com/102825, read 2026-11-07), the User Guide (12.4 edition), and the installed 12.3 bundle. "Unverified" marks anything not confirmed in those.

## Naming and packaging

- **"Final Cut Pro Creator Studio"** is the Mac App Store subscription build of Final Cut Pro (bundle ID `com.apple.FinalCutApp`, 12.3 build 450152 on this Mac). It's part of **Apple Creator Studio** (launched January 2026 with 12.0).
  - The subscription includes Final Cut Pro, Logic Pro, Pixelmator Pro, Motion, Compressor and MainStage, plus premium content for Keynote, Pages, Numbers and Freeform.
  - In-app it's still called "Final Cut Pro"; the About panel says "Now part of Apple Creator Studio".
- The **one-time-purchase "Final Cut Pro"** (`com.apple.FinalCut`) still exists. Both can be installed and edit the same libraries.
- Subscription-only extras: downloadable premium titles, transitions and generators; Final Cut Pro > "Download Content Library"; Final Cut Pro > "Manage Subscriptions…".
- **Minimum macOS**: the 12.4 guide says macOS 26.6. The 12.3 bundle says 15.6. This Mac runs macOS 27.

## 12.4 (September 29, 2026), not installed here (the user has 12.3)

- Cinematic mode adjustments (focus points, depth of field) for video recorded with iPhone 18 Pro or iPhone Duo, even when not shot in Cinematic mode. Requires macOS 27. Plus bug fixes.

## 12.3 (June 30, 2026), the installed version

- **Generate Captions**: Edit > Generate Captions > "Subtitles" (⇧⌘S) or "Closed Captions" (⇧⌘C). Apple silicon, U.S. English only. This replaces 11.x's "Transcribe to Captions".
- **Auto Mask**: Modify > "Add Auto Mask" (⌃⌘K); isolates people, faces, hair, skin, clothing, sky, foliage and animals.
- **Match Color, rebuilt**: an effect with "Apply Match" and "Choose Source" plus Light and Color sliders. Modify > "Match Color…" (⌥⌘M), and also in the Color inspector's Add Correction list.
- **Edit Detection**: Trim > "Detect Edits" (⇧E) splits a rendered video at its cuts.
- **Persistent two-up display** while trimming with the keyboard or the Precision Editor: View pop-up > "Show 2-Up When Trimming" (⌥U).
- **Send Frame to Pixelmator Pro**: a share destination.
- **A new shortcut to swap clip positions** in the primary storyline. Likely Edit > Move > "Move Left" / "Move Right" (⌥← / ⌥→); unverified which command is new.
- **Copy and paste across timelines** with an option to select a storyline clip with its connected media. Likely "Select Connected Clips" (⌃⌘A); unverified.
- **Proxies are generated as HEVC instead of H.264.** The codec choice is now "ProRes Proxy" or "HEVC".
- **"Background render" is off by default.**
- Captions to subtitles: Edit > Closed Captions > "Duplicate Captions to Subtitles". ⌘A on a subtitle selects all subtitles, and the inspector edits several at once.
- "Creator Themes" titles were reported by press, not in Apple's notes. Unverified.
- FCPXML stays at 1.14.

## 12.2 (April 9, 2026)

- Help > "Magnetic Timeline Tutorial" (video). Faster startup with many Audio Units. A Beat Detection zoom crash fixed.

## 12.0 (January 28, 2026)

- **Transcript Search** and **Visual Search** in the browser search field (Apple silicon). Import settings "Transcribe in English" and "Visual Search" feed them.
- **Beat Detection**: Clip > "Enable Beat Detection" (⌥B), the beat grid (View > "Beat Detection Grid", 0), and the "Beat Grid" button in the timeline.
- **The New (+) toolbar menu** for projects, events and libraries.
- In-app guides for first library, import and first timeline. Final Cut Pro > "Download Demo Project…" (Allie Sherlock).
- **FCPXML 1.14.**

## 11.x highlights (still relevant)

- **11.0 (Nov 2024)**:
  - Magnetic Mask (⌃⌘M), Transcribe to Captions, spatial video, 90/100/120 fps timelines.
  - "Vertical Zoom to Fit" (⌥⇧Z), "Rename Clip" (⌃⌘R), "Show/Hide Audio Lanes" (⌥⇧⌘S).
  - Media Extensions; FCPXML 1.13.
- **11.1 (Mar 2025)**:
  - Adjustment clips: Edit > "Add Adjustment Clip" (⌥A).
  - File > Import > "Image Playground…" (Apple Intelligence, macOS 15.2+, M1+).
  - The Magnetic Mask Editor shortcut (⌃⌥⌘M).
- **11.2 (Sep 2025)**: ProRes RAW controls for iPhone, the Apple Log 2 LUT. No FireWire on macOS Tahoe.

## Renamed or moved UI that breaks old tutorials

- "Preferences" is now **Final Cut Pro > "Settings…"** (⌘,).
- "Commands > Customize" is now **Final Cut Pro > "Command Sets" > "Customize…"** (⌥⌘K). When this changed is unverified.
- The "YouTube & Facebook" destination is now **"Social Platforms"**. When this changed is unverified.
- Older guides' "Transcribe to Captions" is now **Edit > Generate Captions**.
- "Delete Render Files" is now **File > "Delete Generated [Library/Event/Project/Clip] Files…"**.
- Old Match Color (pick a frame, done) is now an editable **Match Color effect**.
- Old tutorials show H.264 proxies; 12.3 offers HEVC.
- New since many tutorials: the toolbar New (+) button, and the Import button as a menu ("Media…", "Image Playground…").
