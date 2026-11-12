# Workflows: DaVinci Resolve 21.1 (free) on an Apple-silicon MacBook Pro

Short action steps with the on-screen names. Studio-only steps are flagged with a free alternative. Labels come from the 21.1 manual; see ui-map for where each control sits.

## 0. Start a project right

1. In the Project Manager, click "New Project", name it, and click "Create".
2. Before importing anything, open the gear button (Project Settings) > "Master Settings".
3. Set "Timeline resolution" (for example 1920 x 1080 or 3840 x 2160; the free edition tops out at UHD) and "Timeline frame rate". The frame rate can't be changed once media is in the Media Pool.
4. Click "Save".
5. Once: Preferences > User > "Project Save and Load". Leave "Live Save" on and turn on "Project Backups".

## 1. Import and organize media

1. Media page. In "Media Storage", browse to the folder, select clips, and drag them into the Media Pool. Or use File > Import > Media, or drag straight from Finder.
2. If asked to change the project frame rate to match the clips, answer with step 0 in mind. Changing it is right only if the project has no timelines yet and the clips are the intended rate.
3. Make bins: right-click the Bin list > "New Bin" (⇧⌘N). Name them, for example A-Roll, B-Roll, Music, GFX.
4. Drag clips into bins. Mark good takes with flags or clip colors (right-click > Clip Color) or keywords.
5. Media is linked, not copied. Moving or renaming files makes clips "Media Offline"; right-click > "Relink Selected Clips".

## 2. A basic edit on the Edit page

1. File > New Timeline (⌘N), name it, and click "Create".
2. Double-click a Media Pool clip to open it in the Source Viewer. Press I and O to mark the part you want.
3. Put the Timeline playhead where the clip should go. Check the destination controls in the track headers (V1/A1 highlighted).
4. Make the edit:
   - "Insert Clip" (F9) pushes everything after the playhead later.
   - "Overwrite Clip" (F10) replaces what's there.
   - Or drag the clip onto the Timeline Viewer and drop it on an overlay: "Insert", "Overwrite", "Place On Top", "Append at End", and so on.
5. Trim:
   - "Selection Mode" (A): drag a clip's edge to resize, or drag an edit point to roll it.
   - "Trim Edit Mode" (T): drag an edge to ripple. The program length changes and nothing is left behind as a gap.
   - Keyboard trims: ⇧[ / ⇧] trim the start or end to the playhead; ⇧⌘[ / ⇧⌘] ripple the start or end to the playhead.
6. Cut:
   - "Blade Edit Mode" (B), then click the clips.
   - Or park the playhead and press ⌘\ (Split Clips).
   - Press A afterwards to get back to selection.
7. Delete: select a clip, then press Delete to lift it (leaves a gap) or Forward Delete (fn-Delete) to ripple delete. To close a gap, select it and press Delete.
8. Keep "Snapping" (N) on. Turn "Linked Selection" (⇧⌘L) off only to move picture and sound separately.

Faster: on the Cut page, select clips and click "Append" or "Smart Insert" under the Media Pool.

## 3. J-cuts and L-cuts (split edits)

On the Edit page:
1. Zoom in on the edit point (⌘+). Make the audio tracks taller via "Timeline View Options" if needed.
2. ⌥-click the audio part of the edit point. Holding ⌥ suspends linked selection, so only the audio side is selected.
3. Drag the audio edit:
   - Left, so the next shot's sound starts under the outgoing picture: a J-cut.
   - Right, so the outgoing sound carries over the next shot: an L-cut.
4. Selection Mode rolls the edit, so the program length doesn't change. Watch the two-up display in the viewer.
5. Or nudge the selected audio edit with , and . (one frame) or ⇧, and ⇧. (five frames).

On the Cut page: click the "Enlarge Track" icon in the track header, hover the audio half of the edit until the trim cursor shows a music note, and drag.

## 4. Transitions

1. Select an edit point and press ⌘T. This adds the standard transition, a Cross Dissolve. ⌥T adds video only, ⇧T audio only.
2. Or open "Effects" > "Toolbox" > "Video Transitions" and drag one onto the edit. Drop it so it ends on, centers on, or starts on the cut.
3. The clips need spare frames (handles) beyond the cut. Without them the transition is shorter than asked.
4. Adjust: drag the transition's edges in the timeline, or select it and use the Inspector's "Transition" tab.
5. Change the default: right-click any transition in Effects > "Set as Standard Transition".
6. "Smooth Cut" uses Speed Warp in 20+ (Studio). In free, uncheck its Speed Warp box in the Inspector to use optical flow. Expect weaker results.

## 5. Titles

1. Edit page: Effects > Toolbox > "Titles". Three kinds:
   - "Text" (simple, rich text)
   - "Text+" (Fusion-based; more styling and animation; one style for all its text)
   - "Fusion Titles" (animated templates)
2. Drag the title to V2 above the picture, or to an empty spot. Its default length is set in Preferences > User > Editing.
3. Select it. In the Inspector's "Video" > "Title" tab, type the text and set font, size and color.
4. To fade it, drag the fade handles at the clip's top corners in the timeline. Or keyframe "Opacity" in Inspector > Video > Composite.
5. Fusion Titles: edit the exposed parameters in the Inspector. To go deeper, open the clip on the Fusion page.
6. A few Fusion titles are limited in free, for example "Digital Glitch" and "Superhero Movie" (feature chart).

## 6. Speed changes

1. Constant speed: right-click the clip > "Change Clip Speed" (or Clip > Clip Speed > Change Clip Speed). Enter a % or fps. "Ripple Sequence" pushes the following clips. "Reverse Speed" and "Freeze Frame" are checkboxes there.
2. Freeze the whole clip on the current frame: Clip > Freeze Frame (⇧R).
3. Speed ramp:
   - Select the clip and press ⌘R (Retime Controls).
   - Move the playhead and choose "Add Speed Point" from the speed pop-up at the clip's bottom center.
   - Drag the top of the segments to set each speed.
   - Clip > Retime Curve shows the curve so you can ease between speeds.
4. Interpolation for slow motion: Inspector > Video > "Retime and Scaling" > "Retime Process": "Nearest", "Frame Blend" or "Optical Flow".
   - Motion Estimation "Speed Warp" (including the Metal version) is Studio. Free gets the Standard and Enhanced options.
5. Reset: speed pop-up > "Reset to 100%".

## 7. Basic color correction: white balance and exposure

1. Color page. Select the clip in "Clips" (the thumbnail timeline). Node 01 is your first Corrector.
2. Show scopes: the "Scopes" button at the bottom right. Pick "Parade" for balance and "Waveform" for exposure. ⇧⌘W opens a floating window with up to 4 Up.
3. Open the Primaries palette and confirm the title reads "Primaries - Color Wheels".
4. Exposure and contrast:
   - Drag the master wheel under "Lift" until the darkest shadows sit just above 0 on the Waveform. They shouldn't pile up flat on the line.
   - Drag the master under "Gain" until the brightest real highlights sit near, not past, the top.
   - Set mid brightness with the "Gamma" master.
   - "Contrast" and "Pivot" in the top strip are the other way to do this.
5. White balance:
   - Click the white balance picker in the palette, then click something in the Viewer that should be neutral (white or gray). Check that the Parade's R, G and B line up in that area.
   - Or adjust "Temp" and "Tint". "Auto Balance" is a quick start, not a finish.
   - For a remaining overall cast, nudge the "Offset" wheel opposite the cast. Watch the Vectorscope trace move toward the center.
6. Saturation: the "Saturation" field in the bottom strip (50 is neutral).
7. Compare: ⌥⌘G grabs a still, ⌘W toggles the wipe against it. ⇧D bypasses the grade to see before and after.
8. Match the next shot:
   - Copy this grade with = (from one clip prior). Or click the target clip, then middle-click the thumbnail or still to copy from.
   - Or select the clips, right-click the reference clip > "Shot Match to This Clip". Free per the feature chart.
9. Trust the scopes over the MacBook screen. Viewer colors depend on "Use Mac Display Color Profile for viewers" in Preferences > System > General.

## 8. Serial, parallel and layer nodes

- **Serial (⌥S)**: each node works on the previous node's result. Use for the order of operations: balance, then contrast, then secondaries, then look.
  - A qualifier in a later node keys the already-balanced image, which keys better.
- **Parallel (⌥P)**: the new node gets the same input as the current one, and a Parallel Mixer blends them. Use for several independent secondaries (skin, sky, a product) that shouldn't feed into each other's keys.
  - Tip: add a serial node first, then parallels from it.
- **Layer (⌥L)**: like parallel, but a Layer Mixer gives priority to the lowest input where they overlap, and offers composite modes (right-click the mixer). Use for stacking looks or blending a texture.
  - Convert: right-click a Parallel Mixer > "Morph Into Layer Mixer Node".
- **Outside (⌥O)**: grades everything the current node's window or key excludes, such as the background around a face.
- Habits:
  - One idea per node. Label nodes: right-click > "Change Label".
  - ⌘D toggles one node to test it.
  - Never draw a window or pull a qualifier on your balance node; add a node first.

## 9. Power Window and tracking

1. Color page, with the balance done. Add a node with a window: ⌥C (circle), ⌥Q (linear), ⌥G (polygon) or ⌥B (curve). The Window palette opens.
2. Shape it in the Viewer (the onscreen controls must be on Window).
   - Drag the outer ring to set softness, or use the "Softness" controls.
   - Click "Invert" on the window to grade the outside instead, for a vignette.
3. Grade inside the window, for example lift a face slightly with Gamma or Offset.
4. Track: open the "Tracker" palette, which must be in Window mode.
   - Leave "Pan", "Tilt", "Zoom" and "Rotate" checked, and "Perspective 3D" off unless needed.
   - Park the playhead at the first frame of the shot and click Track Forward (⌘T).
   - If you start mid-shot, also Track Reverse (⌥T).
5. If it drifts, reposition the window on the bad frame and track again from there, or switch to "Point Tracker".
6. IntelliTrack AI and Magic Mask are Studio. Free alternatives: Cloud Tracker with windows, or an HSL qualifier.

## 10. Apply a LUT

1. Color page. Add a node for the LUT (⌥S), usually after the balance node. A LUT applies last within its node.
2. Click "LUTs" in the toolbar, browse to a category (e.g. "Sony", "Blackmagic Design", "Film Looks"), and drag the LUT onto the node. Or right-click the node > "LUT" > "3D LUT" > the file.
   - Hold ⌥ while scrolling that menu to preview each LUT live.
3. Too strong? Lower "Key Output" "Gain" in the "Key" palette (1.0 is full strength), or trim the image going in with that node's own controls. LUTs clip; watch the Waveform.
4. Install your own: Project Settings > Color Management > Lookup Tables > "Open LUT Folder". Copy the .cube file in, then click "Update Lists". The shared folder is `/Library/Application Support/Blackmagic Design/DaVinci Resolve/LUT/`.
5. For converting log footage, a "Color Space Transform" Resolve FX on a node (Effects, Color category) is often cleaner than a camera LUT.

## 11. A simple Fusion title

1. Edit page: Effects > Toolbox > Effects > drag "Fusion Composition" onto V2 above the shot. Or select an existing clip.
2. Park the playhead on it and go to the Fusion page. The Nodes panel shows "MediaOut1" (and "MediaIn1" if you used a clip).
3. Press ⇧Space, type "Text+", and press Return. Or click the Text button in the toolbar.
4. Wire it:
   - Fusion Composition: connect Text1's output to MediaOut1.
   - Over a clip: Text1 goes into a "Merge" (foreground). MediaIn1 goes into the Merge's background, which is the first input. Merge goes to MediaOut1. Add the Merge with ⇧Space > "Merge" if Fusion didn't create it.
5. Select Text1. In the Inspector's Text tab, type the text and set font and size. Look at it in viewer 2 (select the node, press 2).
6. Animate: on frame one click the keyframe diamond next to a parameter (e.g. "Size"), move later, and change the value. Or use the "Write On" range.
7. Return to the Edit page. The clip plays with the title, and the composition is saved with that clip.

## 12. Fairlight basics

1. Level-match clips:
   - Select them on the Edit or Fairlight timeline, then right-click > "Normalize Audio Levels".
   - Choose "Normalization Mode" (Sample Peak, True Peak, or a loudness standard), a "Target", and "Set Level": "Relative" for related clips, "Independent" for mixed sources.
2. Dialogue cleanup that works in free:
   - "Dialogue Leveler": Inspector > Audio, or the Track FX section of the Fairlight Mixer.
   - Fairlight FX "Noise Reduction": Effects > Audio FX. Presets "De-Hiss", "De-Rumble", "De-Rumble and Hiss"; check "Listen to Noise Only" while setting it.
   - "De-Hummer" for mains hum. "De-Esser" for sibilance.
3. "Voice Isolation" is Studio. Use the tools above instead.
4. EQ:
   - Edit page: Inspector > Audio > "Equalizer".
   - Fairlight: the channel strip's EQ section, a 6-band EQ. Roll off rumble below about 80 Hz for voice.
5. Mix with the Mixer faders and the "M"/"S" track buttons. Watch loudness in "Meters"; its reference, "Target Loudness level" (default −23 LUFS), is in Project Settings > Fairlight. YouTube normalizes playback to about −14 LUFS (common practice, not a Resolve setting).

## 13. Proxies and optimized media on the laptop

Use this when H.264/H.265, 4K or raw footage stutters.
1. Project Settings > Master Settings > "Optimized Media and Render Cache": set "Proxy media resolution" (e.g. "Choose Automatically" or Half) and "Proxy media format" (ProRes Proxy or ProRes 422 LT suit Apple silicon).
2. Check the location: "Working Folders" > "Proxy generation location", on an SSD with space.
3. Media Pool: select the clips, right-click > "Generate Proxy Media". A progress bar shows the time left.
4. Playback > "Proxy Handling" > "Prefer Proxies". Renders still use the originals unless "Use proxy media" is checked in the Deliver page's Advanced Settings.
5. Alternatives:
   - Optimized media: right-click > "Generate Optimized Media", then Playback > "Use Optimized Media if Available".
   - Playback > "Timeline Proxy Resolution" > Half or Quarter. No files are made.
   - Playback > Render Cache > "Smart" caches heavy effects automatically.
6. Leave "Decode H.264/HEVC using hardware acceleration" on (Preferences > System > Decode Options).

## 14. Deliver a YouTube video (H.264 or H.265)

1. Deliver page. In the timeline toolbar, set the "Render" menu to "Entire Timeline" (or set In/Out for a part).
2. Pick a preset in Render Settings:
   - "YouTube", then choose 1080p or 2160p from its menu. That gives MP4, H.264, Encoding Profile High, AAC. Optionally check "Normalize Audio" or "Upload directly to YouTube" (needs Preferences > System > Internet Accounts).
   - For H.265: choose "H.265 Master", or "Custom" with Format "MP4" or "QuickTime" and Codec "H.265".
3. Video tab:
   - Resolution should match the timeline.
   - Quality "Automatic", or "Restrict to" a bitrate. Common practice: about 16–24 Mb/s for 1080p and 45–68 Mb/s for 4K SDR uploads.
   - "Encoding Profile": High for H.264, Main or Main10 for H.265. Main10 is 10-bit; whether free offers it on this Mac is unverified, so check the menu.
   - Keep "Use hardware acceleration if available" checked.
4. Audio tab: AAC; 320 kb/s is a safe bitrate.
5. File tab and the top: "Filename", and "Location" via "Browse".
6. Click "Add to Render Queue", then "Render All" in the Render Queue. Adding to the queue doesn't start the render.
7. When it finishes, right-click the job > "Reveal in Finder".
8. Free output is capped at 3840 x 2160 and 60 fps. If QuickTime shows it lighter than Resolve did, see pitfalls (gamma shift).

One click: File > Quick Export, choose H.264, H.265 or YouTube, then "Export".
