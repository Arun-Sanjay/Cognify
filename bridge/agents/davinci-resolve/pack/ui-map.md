# UI map: DaVinci Resolve 21.1 (free), macOS

Sources: the DaVinci Resolve 21.1 Reference Manual shipped inside the app (`DaVinci Resolve.app/Contents/Resources/DaVinci Resolve.pdf`, Sept 2026) and the UI strings in the installed 21.1.1 app. Labels in quotes are on-screen text or tooltips. "(check)" marks a label or position I couldn't confirm. "(Studio)" marks a feature that the free edition doesn't have.

Finding controls: most panel buttons along the top have text labels. If the user has set "Show Icons Only" (right-click the toolbar), only tooltips remain. Viewer and timeline controls are mostly icons, so find them by their tooltip name.

## Whole window

- **Menu bar**: DaVinci Resolve, File, Edit, Trim, Timeline, Clip, Mark, View, Playback, Fusion, Color, Fairlight, Workspace, Help.
- **Interface toolbar**: the strip across the top of every page. Its buttons show and hide that page's panels. Right-click it for "Show Icons and Labels" or "Show Icons Only".
- **Page bar**: the strip across the bottom, with one button per page.
  - The app's page order is Media, Photo, Cut, Edit, Fusion, Color, Fairlight, Deliver. Photo is new in 21.
  - Right-click the bar for "Show Icons and Labels" or "Show Icons Only".
  - Hide single pages with Workspace > Show Page. Hide the whole bar with Workspace > Show Page Navigation.
  - When the bar is hidden, switch pages with Workspace > Switch to Page or the keyboard shortcuts.
- **Project Manager**: the house-shaped "Home" button at the bottom right of the page bar, or File > Project Manager (⇧1).
- **Project Settings**: the gear button at the bottom right, or File > Project Settings (⇧9).
- **Panel focus**: shortcuts go to the panel that has focus. To see which one does, turn on "Show focus indicators in the user interface" in Preferences > User > UI Settings. A colored line then appears at the top of the focused panel.
- **Layouts**:
  - Workspace > Layout Presets: "Save Layout as Preset", load or update a saved preset, "Import Layout as Preset".
  - Workspace > Reset UI Layout restores the defaults. Use it whenever a panel has gone missing.
  - Workspace > Dual Screen > On; Workspace > Dual Screen > Full Screen Timeline on the Edit page.
  - Workspace > Full Screen.

## Key menus

- **DaVinci Resolve menu**: "About DaVinci Resolve", "Preferences..." (⌘,), "Keyboard Customization" (⌥⌘K), "Extras Download Manager", "Check for Updates", "Quit DaVinci Resolve".
  - Extras Download Manager is listed as a Studio feature in the 21.1 feature chart, so the free edition may not let you download AI models from it (check).
- **File**:
  - New Project, New Bin (⇧⌘N), New Smart Bin, New Timeline (⌘N), New Photo Album.
  - Import > Media, Media from File, Timeline (⇧⌘I), Subtitles, Bins, Lightroom Catalog, and more.
  - Export > Current Frame as Still, Timeline, Subtitles, Bins, and more.
  - Export Project, Quick Export, Project Manager, Project Settings, Project Notes, Media Management.
  - Save Project (⌘S), Save Project As (⇧⌘S), Create Timeline Backup (⌥⌘S), Revert to Last Save Version.
  - "Setup AI Assistants": the built-in MCP server (Studio). This free install has no `ResolveMCP` binary.
- **Workspace**:
  - Switch to Page, Show Page, Show Page Navigation.
  - Show Panel in Workspace: toggle any panel of the current page. Active Panel Selection: give focus to a panel.
  - Dual Screen, Video Scopes (On/Off ⇧⌘W).
  - Viewer Mode: Cinema Viewer, Enhanced Viewer, Full Page Viewer, Single Viewer Mode.
  - Layout Presets, Reset UI Layout, Timecode Window.
  - Console, Scripts, Workflow Integrations (Studio).
- **Playback**:
  - "Timeline Proxy Resolution" (Full/Half/Quarter).
  - "Proxy Handling": "Disable All Proxies", "Prefer Proxies", "Prefer Camera Originals".
  - "Use Optimized Media if Available".
  - "Render Cache": None, Smart, User. Also "Delete Render Cache" and "Manage Render Cache".
  - "Photo Album Preview Resolution", Loop/Unloop, Play Around/To, Go To.
- **Clip**: Clip Speed (Change Clip Speed, Freeze Frame, Retime Controls, Retime Curve), Change Clip Duration, AI Tools (mostly Studio), New Compound Clip, New Fusion Clip, Find Clip in Media Pool.
- **Timeline**: Add Transition (and video-only / audio-only versions), Razor, Split Clips, AI Tools, Record Voiceover, Match Frame, Linked Selection, Auto Select.
- **Trim** holds the edit modes and trim commands. **Mark** holds In/Out, markers, flags and keyframes.
- **Color**: Nodes (all add-node commands), Reset, Stills (Grab Still, Play Still), Apply Grade From One Clip Prior, Auto Color, Tracker, MultiMaster Trim Manager.

## Project Manager

- The projects in the current Project Library, with a library sidebar on the left. "New Project" and "Open" at the bottom.
- "Create New Project" dialog: name; "Media Location" with a "Change Location" button for generated media; "Create".
- Right-click a project: Open in Read Only Mode, Rename, Load Project Settings to Current Project, Export, Archive.
- Projects live in a project library (a database), not as loose files. Get a portable copy with File > Export Project (.drp) or by archiving (.dra).

## Project Settings (gear, ⇧9)

- The sidebar panels, in order:
  - Presets
  - Master Settings, with sections Timeline Format, Video Monitoring, Optimized Media and Render Cache, Working Folders, Frame Interpolation
  - Image Scaling
  - Color Management (includes Lookup Tables and Broadcast Safe)
  - General Options
  - Camera Raw
  - Capture and Playback
  - Subtitles and Transcription
  - Fairlight
- There's a search field at the top.
- "Save" applies and closes; ⌥-click "Save" applies and keeps the window open.
- Master Settings > Timeline Format:
  - "Timeline resolution" and "Use vertical resolution".
  - "Timeline frame rate". It can't be changed once media is in the Media Pool, so set it before importing.
  - "Playback frame rate".
- Master Settings > Optimized Media and Render Cache: proxy media resolution and format, optimized media format, render cache format, and the automatic caching options.
- Master Settings > Working Folders: the "Proxy generation location" and "Cache files location".
- Color Management: "Color science", "Timeline color space", "Output color space". Lookup Tables has "Open LUT Folder" and "Update Lists".

## Preferences (⌘,)

- Two tabs at the top, **System** and **User**, plus a search field.
- System panels:
  - Memory and GPU
  - Media Storage: scratch disks. The first one listed holds cache and Gallery stills.
  - Decode Options: "Decode H.264/HEVC using hardware acceleration"
  - Video and Audio I/O, Video Plugins, Audio Plugins, Control Panels
  - General: "External scripting using" (Studio only), "Use Mac Display Color Profile for viewers", "Automatically Tag Rec.709 Scene Clips as Rec.709-A", LUT locations
  - Background Tasks (background rendering is Studio), Internet Accounts, Advanced
- User panels:
  - UI Settings: language, "Show focus indicators in the user interface", "Use optimized UI layouts for vertical video"
  - Language and Spelling
  - Project Save and Load: "Live Save" (on by default), "Project Backups"
  - Editing: default durations, new timeline defaults, trim behavior
  - Color, Fairlight, Playback Settings, Control Panels, Metadata, Cache Management

## Media page

- **Layout**:
  - Top left: Media Storage, with the volume list and a browser of files.
  - Top center: Viewer.
  - Top right: Audio panel (meters/waveform).
  - Bottom: Media Pool, with the Bin list on the left and clips on the right.
  - Right side, when shown: Metadata and Inspector.
- **Interface toolbar**, left to right:
  - Media Storage full/half height button
  - "Media Storage"
  - "Clone Tool" (copies camera cards)
  - Audio panel (label may read "Audio" or "Meters"; check)
  - "Metadata"
  - "Inspector"
  - "Capture" (tape decks)
  - Audio/Metadata full/half height button
- **Importing**: drag files from Media Storage or Finder into the Media Pool. Or right-click in the Media Pool > Import Media, or File > Import > Media.
  - On the first import, a "Change project frame rate?" style dialog appears when the clip's rate differs from the project's. Choose deliberately.
- **Media Pool**:
  - View buttons at its top right: Metadata, Thumbnail, Filmstrip and List view.
  - A sort menu and a search field.
  - Bin list: Master is the root; also Power Bins and Smart Bins.
  - In 21: bin tabs (⌘T new tab, ⌘W close tab, with the Media Pool focused), star ratings, and an "AI Clip Analysis" icon plus a magnifier for IntelliSearch (Studio).
- **Clip Attributes** (right-click a clip): sets the frame rate, audio channel mapping and so on for that clip.

## Photo page (new in 21)

- **Interface toolbar**: "Media Pool", "Effects", "Photo Album", "Quick Export", "Metadata", "Capture" (tethering; Studio per the feature chart), "Inspector".
- The Viewer's top toolbar has Source / Photo Album, Zoom %, Album List, Single View, "Lightbox", Viewer Guides, Photo Preview Resolution, Bypass Color and Fusion, and Capture Live View.
- The bottom toolbar has Tools (Transform, Crop, Looks, Effects Overlay), EXIF Data, Favorite / Untag / Reject, Version Selector, Star Rating, Color, Flag.
- Photo Albums (File > New Photo Album) pass stills to the Cut, Edit, Fusion and Color pages.

## Cut page

- **Layout**: Media Pool on the left, one Viewer on the right, and the timeline across the bottom.
- The timeline has two parts: the Upper Timeline shows the whole program; the Lower Timeline is zoomed in around the playhead.
- **Left tabs** above the Media Pool: Media Pool, Sync Bin, Keyframes, Transitions, Titles, Effects.
- **Right side of the toolbar**: Quick Export, Full Screen (viewer), Inspector.
- **Viewer**:
  - Mode buttons at the top left: Source Clip, Source Tape, Timeline, Multi Source.
  - "Timeline Resolution" quick menu at the top right.
  - Bypass Color Grades and Fusion button (⇧D).
- **Under the Viewer**, left to right: "Tools" (transform, crop, audio, speed, stabilization, lens correction, dynamic zoom, composite), "Voiceover", Fast Review, jog control, transport (Previous Edit ↑, Stop/Play Space, Next Edit ↓, Loop ⌘/), Mark In/Out, timecode.
- **Edit buttons** under the Media Pool: "Smart Insert", "Append", "Ripple Overwrite", "Close Up", "Place On Top", "Source Overwrite".
- **Timeline controls** at the top left of the timeline: ripple on/off for Track 1, Dynamic Trim, Split clip at playhead, Markers, Keyframe Editor.

## Edit page

- **Layout**:
  - Top left: Media Pool, Effects, Index or Sound Library (two can stack at full height).
  - Top center: Source Viewer. Top right: Timeline Viewer.
  - Far right: Inspector, Mixer or Metadata.
  - Bottom: Timeline, with the timeline toolbar above it.
- **Interface toolbar**, left to right:
  - Height button
  - "Media Pool"
  - "Effects" (the manual calls it the Effects Library)
  - "Index" (tabs: Edit Index, Tracks, Markers)
  - "Sound Library"
  - "Keyframes" (the Keyframe and Curve Editor)
  - "Quick Export"
  - "Mixer"
  - "Metadata"
  - "Inspector"
- **Focus shortcuts**: ⌘1 Media Folders, ⌘2 Media Clips, ⌘3 Source Viewer, ⌘4 Timeline, ⌘5 Timeline Viewer, ⌘6 Effects, ⌘7 Edit Index, ⌘9 Inspector. Q toggles between the Source and Timeline Viewers.
- **Viewers**: transport controls under each, with a jog bar and Mark In/Out.
  - Each has a timecode field at the top right and an option menu (three dots).
  - Single viewer mode: Workspace > Single Viewer Mode.
  - 21.1: multicam mode is a button on the Timeline Viewer.
- **Edit overlay**: drag a clip from the Media Pool or Source Viewer onto the Timeline Viewer. The overlay offers "Insert", "Overwrite" (the default zone), "Replace", "Fit to Fill", "Place On Top", "Ripple Overwrite", "Append at End".
- **Timeline toolbar** (above the timeline, center), left to right:
  - "Timeline View Options", "Keyframe Editor", "Voiceover"
  - "Selection Mode" (A), "Trim Edit Mode" (T), "Dynamic Trim Mode" (W), "Blade Edit Mode" (B)
  - "Insert Clip" (F9), "Overwrite Clip" (F10), "Replace Clip" (F11)
  - "Snapping" (N), "Linked Selection" (⇧⌘L), "Position Lock"
  - Flag with its color menu, Add Marker with its color menu
  - "Full Extent Zoom", "Detail Zoom", "Custom Zoom", zoom slider
  - Far right: audio on/off, volume, "DIM"
- **Track headers**, at the left of each track:
  - Track name.
  - Destination (patch) controls, and the Auto Select control.
  - Lock.
  - Video tracks: enable/disable. Audio tracks: "M" (mute) and "S" (solo).
  - Right-click a header for Add Track, Delete Track, Change Track Type, and so on.
- **Inspector** tabs:
  - "Video": Transform (Zoom, Position, Rotation Angle, Anchor Point, Pitch, Yaw, Flip), Smart Reframe (Studio), Cropping, Dynamic Zoom, Composite (Composite Mode, Opacity), Speed Change, Stabilization, Lens Correction, Retime and Scaling, Image Scaling.
  - "Audio": Volume, Pan, Pitch, Equalizer, Voice Isolation (Studio), Dialogue Leveler, Music Remixer (Studio).
  - "Effects", "Transition", "Image" (raw settings), "File".
  - Tabs that don't apply are grayed out.
  - Each parameter has a toggle, a reset button, and a keyframe diamond with arrows for previous and next keyframe.
  - 21.1 added Inspector presets.
- **Effects** panel:
  - "Toolbox": Video Transitions, Audio Transitions, Titles, Generators, Effects (Adjustment Clip, Fusion Composition).
  - "Open FX": Resolve FX filters, transitions and generators.
  - "Audio FX": Fairlight FX, AU.
  - Favorites, and a search field.
- **Keyframes**: the "Keyframes" panel (Keyframe and Curve Editor) or the timeline's "Keyframe Editor" button. A keyframed clip shows a keyframe icon on its name bar.

## Fusion page

- **Layout**:
  - Top: Viewer 1 (left) and Viewer 2 (right). The output usually appears in Viewer 2.
  - Under the viewers: the time ruler, transport, and the node toolbar.
  - Bottom: the work area, with Nodes and optionally Spline and Keyframes.
  - Right: Inspector. Left: Media Pool or Effects.
- **Interface toolbar**, left to right: Media Pool/Effects height button, "Media Pool", "Effects", "Clips" (thumbnail timeline and versions), "Nodes", "Spline", "Keyframes", "Metadata", "Inspector", Inspector height button.
- **Node toolbar**, by tooltip: Background, FastNoise, Text, Paint; ColorCorrector, ColorCurves, HueCurves, BrightnessContrast, Blur; Merge, ChannelBooleans, MatteControl, Resize, Transform; Rectangle, Ellipse, Polygon, BSpline; pEmitter, pMerge, pRender; ImagePlane3D, Shape3D, Text3D, Merge3D, Camera3D, SpotLight, Renderer3D.
- **Node basics**:
  - A clip arrives as "MediaIn1", and the result must reach "MediaOut1".
  - ⇧Space opens "Select Tool": type a node name, then Return.
  - Select a node and press 1 or 2 to show it in viewer 1 or 2.
  - Merge's background input comes first: drop a connection on a node and it attaches the background.
- Fusion runs before the Color page in the processing pipeline, so the Fusion viewers don't show the grade.
- Console: Workspace > Console.

## Color page

- **Layout**:
  - Top row: Gallery, LUTs or Media Pool (left); Viewer (center); Node Editor (right).
  - Middle: the Thumbnail timeline ("Clips") and the Mini-Timeline ("Timeline").
  - Bottom: left palettes, center palettes, and at the right a switchable area for Keyframes, Scopes or Information.
- **Interface toolbar**: "Gallery", "LUTs", "Media Pool", "Clips" (with a timeline filter menu), "Quick Export", "Timeline", "Nodes", "Effects" (manual: "Open FX"; check the label), "Lightbox".
- **Viewer**:
  - Header: project and timeline names (the timeline name is a menu) and timecode.
  - Top toolbar: Image Wipe, Split Screen, Highlight.
  - Below the image: scrubber and transport, loop, unmix, audio, and the onscreen-controls menu.
  - Viewer modes: Workspace > Viewer Mode. Enhanced Viewer ⌥F; Full Page Viewer ⇧F; Cinema Viewer (P per the Color chapter, ⌘F per older chapters; check).
- **Left palette buttons**: "Camera Raw", "Color Match", Primaries, "HDR" (HDR palette), "RGB Mixer", "Motion Effects" (Studio: noise reduction and motion blur).
- **Center palette buttons**: "Curves", "ColorSlice", "Color Warper", "Qualifier", "Window", "Tracker", "Magic Mask" (Studio), "Blur", "Key", "Sizing", "Stereo 3D".
  - Below about 1920 pixels wide, the left and center groups merge into one row.
  - An orange dot on a palette button means the selected node has changes there.
- **Right palette buttons**: "Keyframes", "Scopes", "Information".
- **Primaries palette**:
  - The title shows the mode: "Primaries - Color Wheels", "Primaries - Color Bars", "Primaries - Log Wheels". Icons at the top right switch modes.
  - Wheels: "Lift", "Gamma", "Gain", "Offset". Each has a color balance wheel, a master wheel (the horizontal dial under it) and YRGB number fields.
  - Log mode: "Shadow", "Midtone", "Highlight", "Offset".
  - Top strip: "Temp", "Tint", "Contrast", "Pivot", "Mid/Detail". Bottom strip: "Color Boost", "Shadows", "Highlights", "Saturation", "Hue", "Lum Mix".
  - Buttons: "Auto Balance" and pickers for white balance, black point and white point.
  - Using the wheels: drag inside a wheel to shift color; double-click to reset its color; ⌘-drag to adjust its master; the reset icon at the wheel's top right resets both.
- **Node Editor**:
  - Node 01 is a Corrector. Nodes have an RGB input and output (green) and a key input and output (blue).
  - Right-click the background > "Add Node" > "Corrector".
  - Right-click a node > "LUT" for 1D Input LUT, 1D Output LUT, 3D LUT, DCTL or CLF.
  - Option menu at the top right: thumbnails, Layer List view (new in 21).
  - Up to 8 node stack layers in 21.
  - The Color > Nodes menu has every add command.
- **Gallery**: stills and PowerGrade albums. Grab a still with ⌥⌘G or by right-clicking the Viewer > "Grab Still".
- **LUTs panel**: a browser of every installed LUT. Drag one onto a node.
- **Lightbox**: the "Lightbox" button shows every clip in a grid for review and selection.
- **Tracker palette**: Window, Stabilizer or FX mode from its option menu.
  - Buttons: track reverse/forward and frame by frame; "Pan", "Tilt", "Zoom", "Rotate", "Perspective 3D" checkboxes; a "Cloud Tracker" / "Point Tracker" menu under the graph.
  - IntelliTrack AI Point Tracker is Studio.
- **Window palette**: "Linear", "Circular", "Polygon", "Curve", "Gradient" buttons. Each window has an On/Off, Invert and Mask control, plus Transform and Softness controls.
- **Keyframes**: the Keyframe Editor (bottom right) has one track per node, plus Corrector, Sizing and so on. ⌘[ adds a dynamic keyframe, ⌘] a static one.

## Fairlight page

- **Layout**:
  - Top: the Monitoring panel (meters and a small viewer).
  - Center: the audio timeline.
  - Right: Mixer. Left: browsers.
- **Interface toolbar**: "Media Pool", "Effects" (Audio FX), "Index" (Edit Index, Tracks, Markers), "Groups", "Sound Library", "ADR", "Mixer", "Meters", "Metadata", "Inspector".
- **Mixer channel strip**, top to bottom: Input, Track FX (Voice Isolation is Studio; Dialogue Leveler is free), Effects inserts, Dynamics, EQ (6-band), panning, bus sends, fader, Mute/Solo.
- **Fairlight FX**, under Effects > Audio FX: "Noise Reduction", "De-Esser", "De-Hummer", "Dialogue Processor", "Dialogue Leveler", "Limiter", "Multiband Compressor", "Reverb", and more.
  - Studio-only: "Voice Isolation", "Dialogue Separator", "Music Remixer".
- **Loudness**: the Meters panel shows loudness. "Target Loudness level" (default −23 LUFS) is set in Project Settings > Fairlight.

## Deliver page

- **Layout**: Render Settings (left), Viewer (center), Render Queue (right), and the timeline with a thumbnail strip (bottom).
- **Interface toolbar**: height button, "Render Settings", "Tape", "Clips" (with a filter), "Render Queue", Render Queue height button.
- **Render Settings**, top to bottom:
  - Preset tiles: "Custom", "YouTube" (720p/1080p/1440p/2160p menu), "Vimeo", other social presets, "H.264 Master", "H.265 Master", ProRes and others. The exact tile set and order: check.
  - "Filename" and "Location" with "Browse".
  - "Render": "Single clip" or "Individual clips".
  - "Video", "Audio" and "File" tabs. Video holds Format, Codec, Encoder, Quality, "Encoding Profile", resolution and frame rate. Open "Advanced Settings" for more.
  - "Add to Render Queue" at the bottom.
- **Render Queue**: the button reads "Render All", or "Render N" when jobs are selected. Rendered jobs stay in the list. Right-click a job for "Reveal in Finder".
- **Timeline toolbar**: the "Render" range menu offers "Entire Timeline" or "In/Out Range". Set In/Out with I and O on the timeline.

## Scopes

- To open them as a floating window anywhere (Media, Cut, Edit, Color, Deliver): Workspace > Video Scopes > On (⇧⌘W). Use the window's menu for 1 Up, 2 Up or 4 Up.
- To dock one on the Color page: click "Scopes" at the bottom right; the expand button floats it.
- Scope types: Waveform, Parade (RGB/YRGB/Y'CbCr), Vectorscope, Histogram, CIE Chromaticity. The scope's option menu (three dots) sets the scale style: 10-bit, 12-bit, %, mV. HDR scales are Studio.

## Where is X? (quick index)

- Change speed: right-click the clip > Change Clip Speed, or Clip > Retime Controls (⌘R).
- Add a title: Effects > Toolbox > Titles ("Text", "Text+", "Fusion Titles").
- Add a LUT: Color page > LUTs panel (drag it), or right-click the node > LUT.
- Scripts: Workspace > Scripts and Workspace > Console. Python scripting is Studio in 21.1; see scripting.
