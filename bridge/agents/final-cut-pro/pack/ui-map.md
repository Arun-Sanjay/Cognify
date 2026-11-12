# Final Cut Pro 12.3 UI map

Sources: the installed app bundle (menus from MainMenu.nib, tooltips and Accessibility labels from the app's nibs and strings, default command set) and Apple's Final Cut Pro User Guide (12.4 edition, Sept 2026). Labels in quotes are exactly what the screen or Accessibility shows. "check" means not confirmed on screen.

## Finding controls (Accessibility and visual)

- **Menu bar**: standard AppKit menus, the most reliable target for both pointing and acting. Some titles change at runtime:
  - Show/Hide pairs flip: "Show Video Animation" / "Hide Video Animation", "Show Audio Lanes" / "Hide Audio Lanes".
  - Some names follow the selection: "Delete Generated Library Files…" (or Event / Project / Clip), "Copy [item] to Library", "Close [project]".
  - A few items are renamed at launch, so trust the guide's names over the nib's: Clip > "Enable Beat Detection" (the nib says "Detect Beats"), Trim > "Trim to Playhead" (nib: "Trim to Selection"), Final Cut Pro > "Settings…" (nib: "Preferences…").
- **Timeline toolbar buttons** have AXIdentifiers, for example `editor/timelineContainer/toolbar/appendToTimelineButton`, `…/insertInTimelineButton`, `…/connectToTimelineButton`, `…/overwriteToTimelineButton`, `…/toggleTimelineIndexButton`, `…/clipApperanceButton` (Apple's typo), `…/effectsTransitionsGroup`, `…/projectNamePopUpButton`, `…/timelineNavigationBackButton`, `…/timelineNavigationForwardButton`.
- **Icon-only buttons**: match on the tooltip (AXHelp) or the AXDescription below. The below-viewer pop-ups both have AXDescription "Tool Palette", so tell them apart by AXHelp: "Retime" or "Color Controls".
- **Custom-drawn areas** need a screenshot to locate: timeline clips, edit points and fade handles, browser filmstrips, the viewer image and onscreen controls, Color Board pucks, color wheels and curves. Whether individual timeline clips are exposed as AX elements is unverified.
- The inspector's tab buttons have the tooltip "Show the [name] Inspector" (for example "Show the Video Inspector").

## Main window (Default workspace, Window > Workspaces > "Default", ⌘0)

- Top: toolbar.
- Top left: sidebar, then the browser.
- Top middle: viewer.
- Top right: inspector.
- Bottom: timeline, with its own toolbar strip above the clips.
- Other built-in workspaces: "Organize" (⌃⇧1), "Color & Effects" (⌃⇧2), "Dual Displays" (⌃⇧3). Custom layouts: Window > Workspaces > "Save Workspace as…" and "Update ‘[name]’ Workspace".

## Toolbar (top of the window)

Left side:
- **New (+) button**, added in 12.0. Tooltip "Create new project, event, or library". Its menu has "New Project…", "New Event…", "New Library…".
- **Import Media button** (AX "Import Media"). Tooltip "Import media from a device, camera, archive, or Image Playground". Its menu has "Media…" and "Image Playground…".
- **Keyword Editor button**: "Show or hide the Keyword Editor" (⌘K).
- **Background Tasks button**: "Show or hide the Background Tasks window" (⌘9). It shows a progress ring while tasks run.
- **Extensions button**: appears only when workflow extensions are installed.
- The guide places the "Libraries", "Photos, Videos, and Audio" and "Titles and Generators" buttons "in the top-left corner of the Final Cut Pro window". They switch the sidebar pane; clicking the lit one hides the sidebar.

Right side:
- **Secondary Display button and pop-up**: only with a second display connected. Tooltips "Show or hide second display view" and "Second display content"; choices Browser, Viewer, Timeline.
- **"Browser"**: "Show or hide the Browser" (⌃⌘1).
- **"Timeline"**: "Show or hide the Timeline" (⌃⌘2). The browser and the timeline can't both be hidden.
- **"Inspector"**: "Show or hide the Inspector" (⌘4).
- **Share button**: "Share the project, event clip, or Timeline range". Its menu lists the share destinations (see Share below).

## Sidebar (left of the browser)

Three panes, one at a time; Window > Go To > (pane); ⌘` shows or hides the sidebar.
- **Libraries** (⌘1): each open library contains events, folders, Keyword Collections (key icon) and Smart Collections (gear-folder icon). Selecting a library shows the "Library Properties" inspector. Selecting an event shows its clips and projects in the browser.
- **Photos, Videos, and Audio** (⇧⌘1): Photos library items, Sound Effects, Music. Sound effects are a separate download (check: Help > "Download Additional Content").
- **Titles and Generators** (⌥⌘1):
  - Titles categories: "360°", "3D", "3D Cinematic", "Build In/Out", "Bumper/Opener", "Credits", "Elements", "Lower Thirds", "Social", plus "Subtitles" (holds the "Subtitle" title used by Generate Captions).
  - Generators: "360°", "Backgrounds", "Elements", "Solids", "Textures".
  - Downloadable items show a Download button. New items have a purple dot and also appear in a "New" category.

## Browser

- Shows the selected event, collection or content category.
- **Filmstrip and list views**: buttons in the top-right corner, tooltips "Show clips in filmstrip view" and "Show clips in list view" (⌥⌘2 toggles).
- **Clip appearance** (filmstrip view): a button sets thumbnail size, clip height and "Waveforms".
- **Filter pop-up menu** (top of the browser): "All Clips" (⌃C), "Hide Rejected" (⌃H), "No Ratings or Keywords" (⌃X), "Favorites" (⌃F), "Rejected" (⌃Delete), "Unused" (⌃U). Orange used-range lines: View > Browser > "Used Media Ranges".
- **Search button** (top right): opens a search field. Its tooltip: "Use text to search the browser for notes, names, markers, visual analysis, and transcription".
  - The field's pop-up menu has "Transcript" (submenu "Includes" or "Is Related To") and visual search (12.0; Apple silicon).
  - The **Filter button** to the right of the field opens the Filter window: "Add Filter" pop-up, Any/All pop-up, Text > Transcript or Visual, Media Analysis, and more.
- Skimming a clip moves the red skimmer line. Orange lines on a clip mark ranges used in the open project. A green bar is Favorite, red is Rejected, blue is a keyword.
- Control-click a clip for New Project, Transcode Media, Reveal in Finder and similar.

## Viewer

- Top left: clip or project name. Top right:
  - **Zoom pop-up**: tooltip "Viewer Zoom", AX "Video Scale Menu", values like "Fit" and 100%.
  - **"View" pop-up**: AX "View Options Menu Button".
    - Quality: "Better Quality", "Better Performance".
    - Media Playback: "Optimized/Original", "Proxy Preferred", "Proxy Only".
    - Display: Channels (All, Alpha, Red, Green, Blue), "Show Both Fields", "Show Title/Action Safe Zones", "Show Custom Overlay", "Choose Custom Overlay", "Show 2-Up When Trimming" (⌥U), "Video Scopes" (⌘7) and similar.
- Below the image, left: a pop-up for onscreen tools: "Transform" (⇧T), "Crop" (⇧C), "Distort" (⌥D); when cropping, the buttons "Trim", "Crop" and "Ken Burns" appear at the bottom of the viewer.
- Below the image, middle: **Play** (tooltip "Play forward from the playhead position", AX "Play Pause Button"), and the timecode display. Double-click the timecode to type a duration; ⌃P types a playhead position.
- Below the image, right:
  - **Enhancements pop-up** (tooltip "Choose color correction and audio enhancement options"): "Balance Color", "Match Color", "Show Color Inspector", "Enhance Audio", "Match Audio", "Enable Beat Detection", "Generate Captions", "Add Auto Mask" and more (check the full list).
  - **Retime pop-up** (tooltip "Choose clip retiming options"): Slow / Fast / Normal (100%) / Hold / Blade Speed / Custom… / Reverse Clip / Reset Speed / Automatic Speed / Speed Ramp / Instant Replay / Rewind / Jump Cut at Markers / Video Quality / Preserve Pitch / Speed Transitions.
  - **Play full screen** ("Play full screen", ⇧⌘F).
- The audio meters button ("Show or hide the Audio meters", AX "Toggle Audio Meters") is beside the timecode area; check its exact position. Window > Show in Workspace > "Audio Meters" (⇧⌘8).
- **Event viewer**: Window > Show in Workspace > "Event Viewer" (⌃⌘3). A second viewer for browser clips.
- **Comparison viewer** (⌃⌘6): segments "Timeline" (previous or next clip frame) and "Saved"; buttons "Save Frame" and "Frame Browser".

## Inspector (right; ⌘4; ⌃⌘4 or double-click its top bar for full or half height)

The tab buttons at the top depend on the selection:
- **"Video"**: Effects (each with a checkbox, Show/Hide, and a Color Inspector button for color corrections), Compositing (Blend Mode, Opacity), Transform, Crop, Distort, Stabilization, Rolling Shutter, Spatial Conform, Color Conform; keyframe diamonds beside each parameter.
- **"Color"** (⌘6): see Color tools below.
- **"Audio"**:
  - Volume and Pan.
  - Audio Enhancements: Equalization, Audio Analysis with an "Enhance Audio" button, Voice Isolation, Loudness, Background Noise Removal, Hum Removal; plus a Beat Detection checkbox for music.
  - Effects.
  - Audio Configuration: channels and components.
- **"Info"**: metadata view pop-up; roles; "Available Media Representations" (Original / Optimized / Proxy); "Transcode Media" at the bottom; Reveal In Finder.
- **"Transition"**, **"Title"**, **"Text"**, **"Generator"**: shown for those clip types. Subtitle titles have Animation Style, Animate By and "Vertical Social Media Safe" in the Title tab.
- **"Share"**: share metadata for the selected item.
- **"Closed Caption" inspector**: for caption clips; it has caption text editing, placement arrows and a role pop-up.
- **"Project Properties"**: project selected, or Window > Project Properties (⌘J). The "Modify" button is top right.
- **"Library Properties"**: library selected, or File > Library Properties (⌃⌘J).
  - Storage Locations, with the "Modify Settings" button (Media, Motion Content, Cache, Backups).
  - Color Processing.
  - Motion Content, with "Consolidate".
  - "Storage Used for Media and Motion Content".
- Inspector Units (pixels or %) are set in Settings > General.

## Timeline

### Timeline toolbar (strip above the clips)

Left group:
- **"Index"**: "Show or Hide the Timeline Index" (⇧⌘2).
- **Edit buttons**, left to right (check the order):
  - Connect: "Connect the selected clip to the primary storyline" (Q).
  - Insert: "Insert the selected clip in the primary storyline or the selected storyline" (W).
  - Append: "Append the selected clip to the primary storyline or the selected storyline" (E).
  - Overwrite: "Overwrite the primary storyline or the selected storyline with the selected clip" (D).
- **Edit pop-up menu** (source media): "All", "Video Only", "Audio Only" (⇧1 / ⇧2 / ⇧3).
- **Tools pop-up menu** (AX "Tool Palette"): Select (A), Trim (T), Position (P), Range Selection (R), Blade (B), Zoom (Z), Hand (H). Holding a tool key switches to that tool temporarily.

Center:
- **Back and forward arrows**: "Go back in Timeline history" / "Go forward in Timeline history" (⌘[ / ⌘]).
- **Project name pop-up**: includes "Close [project]" and "Close Other Timelines".
- **Duration readout**: AX "ProjectInfo", for example "01:01:54 / 01:16:10" (selection / total).

Right group:
- **"Clip Appearance"**: "Change the appearance of the clips in the Timeline".
  - Six buttons, ⌃⌥1 to ⌃⌥6: waveforms only, through filmstrips only, then labels only.
  - The "Clip Height" slider.
  - Checkboxes "Clip Names", "Angles", "Clip Roles", "Lane Headers", "Duplicate Ranges".
- **Toggle group**, AX "Solo, Toggle Audio Waveforms, Toggle Snapping", with these tooltips:
  - Skimming: "Turn video and audio skimming on or off" (S).
  - Audio skimming: "Turn audio skimming on or off" (⇧S).
  - Solo: "Solo selected items" (⌥S).
  - Snapping: "Snapping" (N).
  - Beat Grid: "Beat Grid" (0).
- **"Continuous Scrolling"**: View > "Timeline Scrolling", ⌥⇧S; per the guide it's also in the top-right corner (check).
- **Effects / Transitions** (AX "Effects and Transitions Browser"): "Show or hide the Effects Browser" (⌘5) and "Show or hide the Transitions Browser" (⌃⌘5).

### Timeline content

- **Primary storyline**: the dark gray band. Clips butt together; removing one closes the gap (ripple). A gap clip holds space.
- **Connected clips**: above (video, titles) or below (audio) the storyline, attached by a connection line at their first frame.
  - Move the connection point with ⌥⌘-click.
  - Hold ` (grave accent) while moving, trimming or deleting a primary clip so its connected clips stay put ("Override Connections").
- **Connected storyline**: connected clips grouped with a gray border (Clip > "Create Storyline", ⌘G); they behave magnetically inside the border.
- **Compound clip**: File > New > "Compound Clip…" (⌥G). It nests clips and opens like a project (double-click, or Clip > "Open in Timeline"). Break it back apart with Clip > "Break Apart Clip Items" (⇧⌘G).
- **Audition**: a stack of alternative takes (Clip > Audition > Create, ⌘Y; Y opens the picker).
- **Multicam clip**: angles switched in the "Angles" viewer (⇧⌘7).
- **Render bar**: a dotted line under the ruler means unrendered.
- **Video Animation editor** (⌃V): keyframe lanes per effect. **Audio Animation editor**: ⌃A.
- **Precision Editor**: ⌃E, or double-click an edit point. It shows outgoing and incoming media above and below.
- **Audio lanes by role**: in the Index "Roles" pane, "Show Audio Lanes" (⌥⇧⌘S).
- **Beat grid**: green lines for song parts, bars and beats once Beat Detection is on.

### Timeline Index (left of the timeline)

- Segmented control (AX "Switch between clips, tags, and roles."): **"Clips"**, **"Tags"**, **"Roles"**, plus **"Captions"** (View > Timeline Index has Clips / Tags / Roles / Captions).
- Search field, AX "Filter timeline items". Its pop-up filters duplicate ranges, video effects, audio effects, missing media, missing effects, retiming, Beat Detection.
- The search accepts words like "missing", "multicam", "compound", "synchronized", "audition".
- Buttons at the bottom filter by type (all, video, audio, titles; or markers, keywords, to-dos, chapter markers).
- The Roles pane has role checkboxes (turn roles off), "Edit Roles…" and "Show Audio Lanes".

## Effects and Transitions browsers (top right of the timeline)

- **Effects** (⌘5):
  - Video categories: "360°", "Basics", "Blur", "Color", "Comic Looks", "Distortion", "Keying", "Light", "Looks", "Masks", "Nostalgia", "Stylize", "Text Effects", "Tiling", plus the color preset categories "Color Board Presets" and "Color Grading Presets".
  - Audio categories come from Logic effects (check the names on screen).
  - A search field at the bottom. Skim a thumbnail to preview it on the selected clip. Double-click or drag onto a clip to apply.
- **Transitions** (⌃⌘5): "360°", "Blurs", "Dissolves", "Lights", "Movements", "Objects", "Replicator/Clones", "Stylized", "Wipes". The default transition is "Cross Dissolve" (⌘T).
- Drag-to-viewer behavior for effects: Settings > General > "Drop Effect in Viewer" ("Add Magnetic Mask" or "Add Tracker").

## Color tools

- Open: Window > Go To > "Color Inspector" (⌘6), the Enhancements pop-up > "Show Color Inspector", or the Color button in a correction's row in the Video inspector.
- The pop-up at the top of the Color inspector lists the corrections on the clip and an "Add Correction" section:
  - "Color Board": panes "Color", "Saturation", "Exposure" (⌃⌘C / ⌃⌘S / ⌃⌘E); pucks for Global, Shadows, Midtones and Highlights.
  - "Color Wheels": wheels "Global", "Shadows", "Midtones", "Highlights". Each has a center color control, a Saturation slider on the left and a Brightness slider on the right. Below: Temperature, Tint, Hue, Mix. A View pop-up switches between "All Wheels" and "Single Wheels".
  - "Color Curves": Luma, Red, Green, Blue, each with an eyedropper. View: "All Curves" or "Single Curves".
  - "Hue/Saturation Curves": "Hue vs Hue", "Hue vs Sat", "Hue vs Luma", "Luma vs Sat", "Sat vs Sat", "Orange vs Sat".
  - "Color Adjustments" (⌥⌘O):
    - Light: Exposure, Contrast, Brightness, Highlights, Black Point, Shadows, Super Highlights.
    - Color: Saturation, then Warmth and Tint for Highlights, Midtones and Shadows.
    - Mix.
  - "Match Color" (rebuilt in 12.3): "Apply Match", "Choose Source", the same Light and Color sliders as Color Adjustments.
- Settings > General > "Color Correction" picks the default correction for ⌘6 and ⌥E.
- Masks inside a correction: the Color Mask eyedropper, "Add Shape Mask", and the "Magnetic Mask" and "Auto Mask" effects (Modify menu).
- Video scopes: ⌘7. Choose the scope type in the scopes' own menu (Waveform, Vectorscope, Histogram), plus the "Select a layout option" layout button.

## Audio and roles

- **Roles**: the six default roles are "Video", "Titles", "Adjustment Clips" (video) and "Dialogue", "Music", "Effects" (audio). Generate Captions assigns "Subtitles"; caption roles are per format. Custom roles belong to one library.
- Modify > "Assign Audio Roles", "Assign Video Roles", "Assign Caption Roles", "Edit Roles…".
  - The role editor has "Video Roles" and "Audio Roles" sections with Add Video Role and Add Audio Role buttons, and a "Captions" pane button at the top.
  - The Info inspector's Video Roles and Audio Roles pop-ups also lead there.
  - Shortcuts ⌃⌥D / ⌃⌥M / ⌃⌥E / ⌃⌥V / ⌃⌥T.
- **Volume**: drag the horizontal line on a clip's waveform, use the Audio inspector, or Modify > Adjust Volume > "Up (+1 dB)" (⌃=), "Down (-1 dB)" (⌃-), "Silence (-∞)", "Reset (0dB)", "Absolute…", "Relative…".
- **Fades**: fade handles at the top corners of a waveform. Control-click a handle for "Linear", "S-curve", "+3dB", "-3dB". Modify > Adjust Audio Fades > "Crossfade" (⌥T), "Apply Fades", "Remove Fades", "Fade In", "Fade Out".
- Clip > "Expand Audio" (⌃S), "Expand Audio Components" (⌃⌥S), "Detach Audio" (⌃⇧S).

## Share (export)

- File > Share > [destination], or the toolbar Share button. File > Share > "Export File" is ⌘E by default.
- Default destinations: "Export File", "Apple Devices 720p", "Apple Devices 1080p", "Apple Devices 4K", "Social Platforms" (formerly "YouTube & Facebook"), "HEVC - High Efficiency Video", "Apple Vision Pro (MV-HEVC)", plus "Send Frame to Pixelmator Pro" (12.3; check that it's in the default list).
- "Add Destination…" opens Settings > Destinations.
- The Share window has panes **"Info"** (title, description, tags), **"Settings"** (Format, Video Codec, Resolution, Color Space, Audio Format, "Allow export segmentation", "Include chapter markers", Action) and **"Roles"** (stems, captions). Then **"Next…"** and **Save**.
- File > Send to Compressor; File > Export XML…; File > Export Closed Captions…

## Settings (Final Cut Pro > Settings…, ⌘,)

Five panes:
- **"General"**:
  - Time Display.
  - Dialog warnings "Reset All".
  - Inspector Units.
  - Color Correction default.
  - HDR "Automatic Color Conform".
  - "Drop Effect in Viewer".
- **"Editing"**:
  - "Show detailed trimming feedback".
  - "Position playhead after edit operation".
  - "Show reference waveforms".
  - Durations: Audio Fade, Crossfade, Still Image, Transition.
- **"Playback"**:
  - "Background render" and "Start after x seconds". Off by default from 12.3 (release notes); an upgraded install may keep its old value.
  - Render/Share GPU.
  - "Create optimized media for multicam clips".
  - Dropped-frame warnings.
  - Pre-Roll and Post-Roll Duration.
  - Player Background.
  - A/V Output and "Show HDR as Tone Mapped".
- **"Import"**:
  - Files: "Copy to library storage location" / "Leave files in place".
  - Keywords: "From Finder tags", "From folders".
  - Analyze Video: "Balance color", "Find people", "Create Smart Collection", "Visual Search".
  - Transcode: "Create optimized media"; "Create proxy media" with Codec "ProRes Proxy" or "HEVC" and Frame Size.
  - Analyze Audio: "Fix audio problems", "Separate mono and group stereo audio", "Remove silent channels", "Transcribe in English".
  - Assign Audio Role, and "Assign iXML track names if available".
- **"Destinations"**: the share destination list on the left, settings on the right, "Add Destination".
- Reset all settings: hold ⌥⌘ while opening Final Cut Pro. The settings file is `~/Library/Containers/com.apple.FinalCutApp/Data/Library/Preferences/com.apple.FinalCutApp.plist`; the guide writes the container as "Final Cut Pro".

## Other windows and menus

- **Command Editor**: Final Cut Pro > Command Sets > "Customize…" (⌥⌘K). See shortcuts.md.
- **Background Tasks** (⌘9): Importing Media, Transcoding and Analysis, Rendering, Sharing, Media Management, Backup, Downloads; each with Pause, Resume and Cancel.
- **Record Voiceover**: Window > Record Voiceover (⇧V).
- **Final Cut Pro menu, at runtime**: About, Settings…, Command Sets, Download Content Library, Download Demo Project…, Learn About Apple Creator Studio…, Manage Subscriptions…, Privacy & Analytics…, Provide Final Cut Pro Feedback…
- **Menu bar top level**: Final Cut Pro, File, Edit, Trim, Mark, Clip, Modify, View, Window, Help.
  - Help has "Final Cut Pro Help", "What’s New in Final Cut Pro", "Magnetic Timeline Tutorial", "Keyboard Shortcuts", "Download Additional Content", "Logic Effects Reference", "Supported Cameras".
