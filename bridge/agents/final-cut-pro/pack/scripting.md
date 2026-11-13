# Automating Final Cut Pro 12.3

What exists, checked in the installed bundle and Apple's docs, and which layer to use for what. Final Cut has no general scripting API. The realistic layers, most reliable first:
1. FCPXML generation and import.
2. Menu commands through Accessibility.
3. Keyboard shortcuts.
4. Accessibility on labeled buttons.
5. Visual clicks (computer use) for custom-drawn areas.

## AppleScript: read-only library inspection

The dictionary (`Contents/Resources/ProEditor.sdef`, `NSAppleScriptEnabled` true) includes Cocoa's Standard Suite plus two small suites. Nothing in it edits, plays, imports, exports or moves the playhead.

- `application` has elements `libraries` (read-only).
- **`library`**: `name`, `id`, `file` (its URL); elements `events`.
- **`event`**: `name`, `id`; elements `projects` and `sequences`.
- **`project`**: `name`, `id`, `sequence`.
- **`sequence`**: `name`, `id`, `start time`, `duration`, `frame duration` (the inverse of the frame rate), `timecode format` (`drop frame` / `non drop frame` / `unspecified`).
- Times are `media time` records `{value, timescale, epoch, flags}`; seconds = value / timescale.
- Every class has `essential properties` and `container`.
- The `get` command is declared with access group `com.apple.FinalCut.library.inspection` (relevant to sandboxed callers).

Example (untested here; property names from the sdef). The first run triggers the macOS Automation permission prompt for the calling app.

```applescript
tell application id "com.apple.FinalCutApp"
	set libraryNames to name of every library
	set projectNames to name of every project of every event of library 1
	set projectDuration to duration of sequence of project 1 of event 1 of library 1
end tell
```

Uses: check which libraries are open, list a project's events and projects, read a project's length and frame rate before generating matching FCPXML.

The bundle has strings for an "Open Scripts Folder" menu, but no Scripts menu is in the shipped menu bar. Treat it as unavailable (unverified).

## Shortcuts app and Services

None. The 12.3 bundle has no App Intents, intent definitions, `NSServices` or user-activity types. The Shortcuts app can only run AppleScript, or keystrokes through other tools.

## FCPXML: the main way to create edits programmatically

- Current version: **1.14** (Final Cut Pro 12.0–12.4). The DTDs ship in the app: `Contents/Frameworks/Interchange.framework/Versions/A/Resources/FCPXMLv1_14.dtd` (versions back to 1.0 are there too).
- Validate before importing: `xmllint --noout --dtdvalid FCPXMLv1_14.dtd file.fcpxml`. Copy the DTD to a path without spaces first; xmllint failed on the app path.
- **Import**:
  - File > Import > "XML…", or double-click the file, or `open -b com.apple.FinalCutApp file.fcpxml`, or drag it onto the app icon or into the browser.
  - Final Cut creates the clips, events, projects or library described.
  - Import options inside the file: `<import-options><option key="library location" value="file:///…/My.fcpbundle"/><option key="copy assets" value="1"/><option key="suppress warnings" value="1"/></import-options>`. Also `base url` resolves relative `src` URLs.
- **Export**:
  - File > "Export XML…" with the library, event, project or clip selected (click the timeline to export the open project).
  - Choose a Metadata View and the version: current or one of two previous.
  - 1.10+ exports a `.fcpxmld` bundle; the XML is `Info.fcpxml` inside it.
  - Use export to read the real timeline structure, and to learn exact effect `uid`s and parameter names before generating them.

### Structure in brief

- `fcpxml` > `resources` (`format`, `asset` with `media-rep`, `effect`, `media`) > `library` > `event` > `project` > `sequence` > `spine`.
- **Story elements** in a `spine`: `asset-clip`, `clip`, `ref-clip` (compound), `mc-clip` (multicam), `sync-clip`, `gap`, `title`, `audition`, `transition`.
- **Connected items** are children of a storyline clip with `lane` (positive is above, negative is below). Their `offset` is in the parent clip's local timeline: the parent's `start` plus the position within it.
- **A connected storyline** is a `spine` child with `lane` and `offset`.
- **Time values** are rational seconds: `1001/30000s`, `5s`. Keep every edit on frame boundaries (multiples of `frameDuration`).
- **`offset`** is the position in the parent timeline, **`start`** is the source in-point, and **`duration`** is the length.
- **J/L cuts**: `audioStart` and `audioDuration` on `asset-clip`.
- **Roles**: `audioRole`, `videoRole` (asset-clip) or `role` (title, audio, video, caption).
- **Markers**: `marker` (`start`, `duration`, `value`, `completed` makes a to-do), `chapter-marker`, `keyword`, `rating` (favorite / reject).
- **Effects**: `filter-video` and `filter-audio` reference `effect` resources by `uid`.
  - Built-in Motion titles use paths like `.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti` (matches the bundled template path).
  - FxPlug effects use IDs; copy them from an exported file rather than guessing.
- **`format`** has `frameDuration`, `width`, `height` and `colorSpace` (for example `1-1-1 (Rec. 709)`). The `name` is a preset such as `FFVideoFormat1080p2997` (copy it from an export when unsure).
- **`media-rep src`** is a `file://` URL, percent-encoded. The file must exist when you import.

### Minimal valid example

Validated with xmllint against the shipped 1.14 DTD. It has two interview pieces with a gap, a B-roll clip and a lower-third title connected to the first piece, and a marker. Not yet imported into Final Cut on this Mac.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.14">
  <resources>
    <format id="r1" name="FFVideoFormat1080p2997" frameDuration="1001/30000s" width="1920" height="1080" colorSpace="1-1-1 (Rec. 709)"/>
    <asset id="r2" name="Interview" start="0s" duration="600600/30000s" hasVideo="1" hasAudio="1" format="r1" audioSources="1" audioChannels="2" audioRate="48000">
      <media-rep kind="original-media" src="file:///Users/me/Movies/Interview.mov"/>
    </asset>
    <asset id="r3" name="Broll" start="0s" duration="300300/30000s" hasVideo="1" format="r1">
      <media-rep kind="original-media" src="file:///Users/me/Movies/Broll.mov"/>
    </asset>
    <effect id="r4" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>
  </resources>
  <library>
    <event name="Cognify Import">
      <project name="Rough Cut">
        <sequence format="r1" duration="450450/30000s" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
            <asset-clip ref="r2" name="Interview" offset="0s" start="30030/30000s" duration="300300/30000s" audioRole="dialogue">
              <asset-clip ref="r3" name="Broll" lane="1" offset="90090/30000s" start="0s" duration="90090/30000s"/>
              <title ref="r4" name="Lower Third" lane="2" offset="30030/30000s" duration="120120/30000s">
                <text><text-style ref="ts1">Alex Doe</text-style></text>
                <text-style-def id="ts1"><text-style font="Helvetica" fontSize="63" fontColor="1 1 1 1"/></text-style-def>
              </title>
              <marker start="60060/30000s" duration="1001/30000s" value="Check audio"/>
            </asset-clip>
            <gap name="Gap" offset="300300/30000s" start="0s" duration="30030/30000s"/>
            <asset-clip ref="r2" name="Interview" offset="330330/30000s" start="360360/30000s" duration="120120/30000s" audioRole="dialogue"/>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
```

How the timing works:
- The first clip uses source 1.001–11.011 s.
- The B-roll's `offset` 3.003 s is in that clip's source time, so it lands 2.002 s into the timeline.
- The sequence `duration` is the sum of the spine items.

## Workflow Extensions (Apple's SDK, for a future Cognify helper)

- A macOS **container app** carries an extension built from Xcode's Final Cut Pro Workflow Extension template, using the `ProExtensionHost` framework.
- It opens in a floating window from the toolbar's **Extensions** button, which appears only when extensions are installed.
- **API**:
  - `ProExtensionHostSingleton()` returns the host; check that it conforms to `FCPXHost`; then use `host.timeline`, an `FCPXTimeline`.
  - `FCPXTimeline` has `activeSequence`, `playheadTime()`, `movePlayhead(to:)` (a CMTime) and `add(_:)` to register an `FCPXTimelineObserver`.
  - The observer's callbacks include `activeSequenceChanged()` and `playheadTimeChanged()`, plus a selected-time-range change.
  - Proxy objects: `FCPXLibrary`, `FCPXEvent`, `FCPXProject`, `FCPXSequence`.
  - Don't move the playhead from inside the playhead-changed callback.
- Data goes in and out by **dragging FCPXML**; there is no direct timeline editing. Later this could let Cognify read the exact playhead without screenshots.

## Command Editor and keyboard

- The defaults (385 bound commands) are in the app's `en.lproj/Default.commandset` (a plist). Custom sets are `.commandset` files.
- Keys work only with Final Cut frontmost and the right area focused: ⌘1 libraries, ⌘2 timeline, ⌘3 viewer, ⌥⌘4 inspector.
- Keep the pointer out of the timeline (or skimming off) before W, Q, D or ⌘B, or the edit lands at the skimmer.
- Menu items (Accessibility `AXPress` on the menu bar) are safer than keys, because they're unaffected by custom key remaps. A dimmed (disabled) item tells you the selection or focus is wrong for that command, so check that it's enabled first.

## Which layer for which task

- **Generate FCPXML for**:
  - Rough cuts from a list of selects (for example transcript ranges).
  - Bulk markers, keywords, ratings, notes or roles.
  - Titles from text; sync and multicam definitions.
  - Round trips to other apps.
  - Reading the timeline exactly (export, then parse).
- **Use menus and keys for**:
  - Blade and trims.
  - The default transition or title; retime presets.
  - Balance or Match Color, Enhance Audio, Generate Captions, Detect Edits, Beat Detection, Auto Mask.
  - Transcode, proxy switching, Share, Settings, render cleanup.
- **Use visual or computer use only for**:
  - Dragging clips, edit points or keyframes.
  - Color wheels, curves and pucks; viewer onscreen controls and masks.
- **Export has no scripting path.** Use File > Share > [destination], then "Next…" and Save (⌘E is the default destination). Compressor, which has a command-line interface, isn't installed.
- **FCPXML import always adds new items.** It never edits an open project in place. To change a project, import a new version or edit it in the UI.
