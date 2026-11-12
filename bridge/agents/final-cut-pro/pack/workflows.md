# Final Cut Pro 12.3 workflows

Short, checked step lists. The menu path comes first and the default key second. "Timeline" means the open project. Verified against the Final Cut Pro User Guide (12.4 edition) and the 12.3 app's menus.

## Library, event, project

1. New library: File > New > "Library…" (⌃N), or the toolbar New (+) button > "New Library…". Name it and choose where it's saved. Put it on a fast external SSD formatted APFS if the internal disk is small.
2. New event: select the library, then File > New > "Event…" (⌥N) or + > "New Event…". Events are like folders; one per shoot or client is typical.
3. New project: select the event, then File > New > "Project…" (⌘N) or + > "New Project…".
   - Name it and check "In Event".
   - Leave the automatic settings: the first clip you add sets the format.
   - "Use Custom Settings" sets the Video Format (including Vertical or Square), Resolution, Rate, Rendering codec, Color Space and Audio.
4. Open a project: double-click it in the browser (it's at the top of the event).
5. Change project settings later: select the project, Window > "Project Properties" (⌘J), then "Modify".
6. A vertical version for social media: Edit > "Duplicate Project As…", choose Video Format "Vertical", and turn on "Smart Conform" to auto-reframe.
7. A backup point: Edit > "Snapshot Project" (⇧⌘D) makes an independent copy. Final Cut saves automatically; there's no Save command.

## Import

1. File > Import > "Media…" (⌘I), or the toolbar Import Media button > "Media…".
2. In the "Media Import" window:
   - Pick the device or folder on the left.
   - Skim the clips. Select some and click "Import Selected", or click "Import All".
3. Options on the right:
   - "Add to existing event" or "Create new event in".
   - Files: "Copy to library storage location" (safe) or "Leave files in place" (saves disk space; the media must stay where it is).
   - Keywords, Analyze Video, Transcode ("Create optimized media", "Create proxy media"), Analyze Audio, "Assign Audio Role".
4. Dragging from the Finder uses the Settings > Import options.
5. Memory cards: import from the card, or make a camera archive first ("Create Archive" in the Media Import window) so the card can be reused.

## Organize, skim, select ranges

- Skim with the pointer (S toggles skimming). Play with Space, or J/K/L.
- Rate: F favorite, Delete reject, U unrate. Filter with the browser's Filter pop-up ("Favorites", "Hide Rejected").
- Keywords: ⌘K opens the Keyword Editor. ⌃1–⌃9 apply keyword shortcuts. Keyword Collections appear under the event.
- Search: the browser Search button, then the field pop-up > "Transcript" ("Includes" or "Is Related To"), or a visual description. This needs Apple silicon and the "Transcribe in English" and "Visual Search" import analysis.
- Ranges: in a browser clip, I then O. Drag to select a range, or X for the whole clip. Several ranges in one clip: ⇧⌘I / ⇧⌘O.

## Rough cut (assembly)

1. Open the project in the timeline.
2. In the browser, mark a range (I/O), then:
   - E (Append): adds to the end of the primary storyline.
   - W (Insert): at the playhead or skimmer; pushes later clips right.
   - Q (Connect): above the storyline at the playhead (B-roll, titles, music).
   - D (Overwrite): replaces whatever is under the playhead for the range's duration.
   - Or drag clips onto the timeline. Drop into the storyline to insert, or above or below it to connect.
3. Only video or only audio: Edit > Source Media > "Video Only" (⇧2) or "Audio Only" (⇧3) before the edit, or use the Edit pop-up at the top left of the timeline.
4. Reorder: drag clips in the storyline; the others make room (magnetic). Or select a clip and use Edit > Move > "Move Left" / "Move Right" (⌥← / ⌥→).
5. Remove: select, then Delete (ripple closes the gap). ⇧Delete leaves a gap clip instead.
6. Cut a clip in two: put the playhead on the frame and choose Trim > "Blade" (⌘B), or use the Blade tool (B) and click.
7. Find a timeline clip's source: File > "Reveal Source in Browser" (⇧F).

## Trimming

- **Ripple** (the default with the Select tool): drag a clip's start or end edge. Later clips move to stay attached.
- **Roll** (moves an edit point, keeping the total length): Trim tool (T), then click the center of the edit so both sides highlight and drag. Or select both edges with \ and nudge with , or .
- **Slip** (changes which part of a clip is used, without moving it): Trim tool, then drag the middle of the clip left or right. Needs extra media on both sides ("handles").
- **Slide** (moves a clip, and its neighbors absorb the change): Trim tool, then ⌥-drag the clip.
- **Precise trims**:
  - Select an edge ([ or ]), then type + or - with a number of frames and press Return.
  - Or nudge: , . (1 frame), ⇧, ⇧. (10 frames).
  - Trim > "Trim Start" ⌥[, "Trim End" ⌥], "Trim to Playhead" ⌥\, "Extend Edit" ⇧X.
- **Feedback**:
  - The two-up display in the viewer shows the outgoing and incoming frames. From 12.3 it stays on during keyboard trims and in the Precision Editor: View pop-up > "Show 2-Up When Trimming" (⌥U), and Settings > Editing > "Show detailed trimming feedback".
  - Precision Editor: ⌃E or double-click an edit point.

## Connected clips and B-roll

1. Mark the B-roll range in the browser. Put the playhead where it should start, then press Q.
2. Connected clips move with the storyline clip under their connection point.
   - Move the connection point: ⌥⌘-click the connected clip where you want it.
   - Move or trim a storyline clip without its connected clips: hold ` (grave accent).
3. Several B-roll clips in a row: select them, then Clip > "Create Storyline" (⌘G) to make a connected storyline (magnetic inside).
4. Promote and demote: Edit > "Overwrite to Primary Storyline" (⌥⌘↓) or "Lift from Storyline" (⌥⌘↑).
5. Cutaway-only shots use the video only (⇧2) so their audio doesn't fight the interview.

## J-cuts and L-cuts (split edits)

1. Select the clips, then Clip > "Expand Audio" (⌃S), or double-click a clip's waveform. Video and audio show separate edges.
2. **J-cut** (audio leads): drag the incoming clip's audio start edge left, under the previous clip.
3. **L-cut** (audio trails): drag the outgoing clip's audio end edge right.
4. Or roll just the audio edit: select both audio edges with ⇧\, then press , or .
5. Tidy up: Clip > "Collapse Audio" (⌃S again). Clips need media handles for this.

## Titles and generators

1. Put the playhead where the title should start.
2. Edit > Connect Title > "Basic Title" (⌃T) or "Basic Lower Third" (⌃⇧T). Or open the Titles and Generators sidebar (⌥⌘1), pick a category and drag a title above the clip.
3. Edit the text: double-click the title in the viewer, or use the inspector's "Text" tab (font, size, Face, Outline, Glow, Drop Shadow) and the "Title" tab (the template's own controls).
4. Change the length: drag its edges, or ⌃D and type a duration.
5. Generators (backgrounds, solids, textures): drag from Titles and Generators > Generators into the storyline or above it. Edit > Insert Generator > "Placeholder" (⌥⌘W).
6. Text across many titles: Edit > "Find and Replace Title Text…".

## Transitions

1. Select an edit point (or a clip, to get transitions on both ends). Edit > "Add Default Transition" (⌘T) adds "Cross Dissolve".
2. Other transitions: the Transitions button in the top right of the timeline (⌃⌘5); drag one onto an edit.
3. Duration: drag the transition's edges, or Control-click > "Change Duration". The default is in Settings > Editing > Transition.
4. If there's not enough media, Final Cut asks to overlap by shortening clips. Accept, or trim the clips first.
5. Fade from or to black: put a "Cross Dissolve" at the first or last edit; it fades against black.

## Speed (retiming)

1. Select a clip, then Modify > Retime, or the Retime pop-up below the viewer (or ⌘R for the retime bar).
2. Presets: "Slow" (50 / 25 / 10%), "Fast" (2x / 4x / 8x / 20x), "Normal (100%)", "Hold" (⇧H), "Reverse Clip", "Instant Replay", "Rewind", "Speed Ramp" (to 0% / from 0%), "Jump Cut at Markers".
3. Exact speed: "Custom Speed…" (⌃⌥R), set as a percentage or a duration; "Ripple" keeps neighbors attached.
4. Speed ramp by hand: put the playhead on the frame, choose "Blade Speed" (⇧B), then drag the speed bar's handles for each segment.
5. Smooth slow motion: Retime > Video Quality > "Better (Optical Flow)" or "Best (Machine Learning)". Footage shot at a high frame rate: Retime > "Automatic Speed".
6. Undo it: Retime > "Reset Speed" (⌥⌘R). "Preserve Pitch" stays on by default (check).

## Basic color correction

1. Fix the obvious: Modify > "Balance Color" (⌥⌘B), or the Enhancements pop-up > "Balance Color".
2. Manual: select the clip, open the Color inspector with ⌘6. From the pop-up at the top choose Add Correction > "Color Wheels" (or "Color Board", "Color Curves", "Hue/Saturation Curves", "Color Adjustments").
3. Order of work: exposure and contrast first (Color Adjustments: Exposure, Contrast, Black Point, Highlights), then white balance (Temperature and Tint, or the Midtones wheel), then saturation, then a look.
4. Watch the scopes (⌘7): Waveform for levels, Vectorscope for skin tones and color casts.
5. Match shots: put the playhead on the clip to fix, choose Modify > "Match Color…" (⌥⌘M), click a frame with the look you want, then "Apply Match".
6. Grade one part of the frame:
   - In the correction, add a color mask (eyedropper) or "Add Shape Mask".
   - Or Modify > "Add Auto Mask" (⌃⌘K) for people, faces, skin, sky, foliage or animals.
   - Or "Add Magnetic Mask" (⌃⌘M).
7. Copy a grade: select the graded clip, Edit > Copy (⌘C). Select the targets, then Edit > "Paste Effects" (⌥⌘V) or "Paste Attributes…" (⇧⌘V) to choose which ones.
8. Grade many clips at once: Edit > "Add Adjustment Clip" (⌥A) above them, then grade the adjustment clip.
9. Log footage looks flat until a LUT is applied. Final Cut applies one automatically from the camera metadata. To change it: Info inspector > Metadata View pop-up (bottom left) > "General", "Extended" or "Settings" > "Camera LUT" pop-up.

## Audio levels, fades, roles

1. Levels: drag the volume line on the waveform, or the Audio inspector's Volume slider, or ⌃= / ⌃- for 1 dB steps.
   - Dialogue usually peaks around -6 to -12 dBFS; check the audio meters (⇧⌘8).
   - A whole selection to one level: Modify > Adjust Volume > "Absolute…" (⌃⌥L).
2. Fades: drag the fade handles at the top corners of the waveform. Or Modify > Adjust Audio Fades > "Apply Fades" (uses Settings > Editing > Audio Fade). "Crossfade" (⌥T) between adjacent audio.
3. Keyframed ducking: ⌥-click the volume line to add keyframes, then drag segments down under dialogue. Or ⌥K at the playhead in the inspector.
4. Clean dialogue: Audio inspector > Audio Enhancements > "Voice Isolation" (Amount), "Background Noise Removal", "Hum Removal". Or Modify > "Enhance Audio" (⌥⌘A).
5. Roles:
   - Check and assign them in the Info inspector or Modify > "Assign Audio Roles" (Dialogue / Music / Effects).
   - Group by role: Timeline Index > "Roles" > "Show Audio Lanes". Solo or mute roles there too.
   - Roles drive stem exports.
6. Music to the beat: select the music, Clip > "Enable Beat Detection" (⌥B), turn snapping on (N), then cut on the green grid lines (0 toggles the grid).

## Keyframes (video)

1. Select the clip and put the playhead at the start of the move.
2. Video inspector: set the parameter (for example Transform > Position or Scale), then click the Keyframe button (the diamond) next to it, or ⌥K.
3. Move the playhead and change the value; a new keyframe is added automatically.
4. See and drag keyframes: Clip > "Show Video Animation" (⌃V). ⌥; / ⌥' jump between keyframes.
5. Smooth the motion: Control-click a keyframe in the viewer's motion path or the animation editor and choose "Smooth" or "Ease In/Out" (check the labels).
6. Ken Burns on stills: the pop-up at the bottom left of the viewer > "Crop", then "Ken Burns", set Start and End, then "Done".

## Captions and subtitles

- Automatic (Apple silicon, U.S. English; the first run downloads a language model):
  - Select clips with speech, then Edit > Generate Captions > "Subtitles" (⇧⌘S): styled title clips with the "Subtitles" role.
  - Or Edit > Generate Captions > "Closed Captions" (⇧⌘C): CEA-608, iTT or SRT caption roles.
- Subtitle look: select the subtitles (⌘A selects all of them; ⌘A again selects everything), then Inspector > "Title" > Animation Style, Animate By, "Vertical Social Media Safe". In 12.3 the inspector edits several subtitles at once.
- Manual caption: Edit > Closed Captions > "Add Caption" (⌥C).
- Convert closed captions to subtitles: Edit > Closed Captions > "Duplicate Captions to Subtitles".
- Export: closed captions via File > "Export Closed Captions…", or Share > Roles (embed or sidecar). Subtitles are part of the picture (they're titles).

## Export (Share)

1. Select the project in the browser, or click in the timeline. For part of it, mark a range.
2. If you've been editing on proxies, set the viewer's View pop-up > "Optimized/Original" first.
3. File > Share, or the toolbar Share button:
   - **YouTube or Vimeo**: "Social Platforms". Resolution matches the project; Compression "Multi-pass (Better)". Add captions in its settings.
   - **iPhone, iPad or Apple TV**: "Apple Devices 1080p" or "Apple Devices 4K".
   - **Master file**: "Export File" (⌘E). Settings > Format "Video and Audio", Video Codec "Apple ProRes 422" ("Apple ProRes 422 HQ" for a higher-quality master, "Apple ProRes 4444" for alpha; the list depends on the project). HEVC or H.264 for a small file.
4. Info pane: title and description. Settings pane: format, resolution, "Include chapter markers", Action ("Save only", "Open with QuickTime Player", "Add to Photos"). Roles pane: stems or captions.
5. Click "Next…", choose where to save, click Save. Progress shows in Background Tasks (⌘9).
6. Many projects at once: select them in the browser, then File > Share (batch). A custom combination: Settings > Destinations > Add Destination > Bundle.

## Proxy media on a laptop

1. Make the proxies: select clips or an event, then File > "Transcode Media…" (or Control-click > Transcode Media). Select "Create proxy media", Codec "HEVC" (smallest; the 12.3 default) or "ProRes Proxy" (fastest to edit), and a Frame Size (50% or 960 x 540).
2. Or at import: the Media Import window > Transcode > "Create proxy media".
3. Edit on proxies: the viewer's View pop-up > Media Playback > "Proxy Preferred" (falls back to the originals) or "Proxy Only".
4. Check status: Info inspector > "Available Media Representations". Background Tasks shows transcoding progress.
5. Edit away from the drive: File > "Copy [item] to Library" > "New Library…" with only "Proxy media" selected. This makes a proxy-only library.
6. Before export, switch back to "Optimized/Original". Delete proxies afterwards: File > "Delete Generated [Library/Event/Project] Files…" > "Delete Proxy Media".
