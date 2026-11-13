# Scripting DaVinci Resolve (21.1.1 free, macOS)

Sources:
- `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting/README.md` (31 Aug 2026), `DaVinciResolveScript.pyi` (the full API) and `CHANGELOG.md` beside them.
- The 21.1 manual.
- The free 21.1 readme.
- Blackmagic's 21.1 feature chart.

## Bottom line for this machine

- **External scripting is Studio only.** This means connecting from Terminal or another app, Cognify included.
  - The manual: Preferences > System > General > "External scripting using: (Resolve Studio only) … When set to None, only scripting in the Console window is allowed."
  - The README: "In DaVinci Resolve Studio, Preferences > System > General, you can configure external scripting." Studio listens on port 1144.
  - In free, `scriptapp("Resolve")` from outside is expected to return `None`. Not tested here because Resolve wasn't running.
- **Python scripting moved to Studio in 21.1.** The free 21.1 readme: "We have moved the ability to script in Python to the Studio version. The Python API was being used to hack studio features into the free version." The feature chart lists "Scripting API" as Studio.
- **The MCP server for AI assistants ("File > Setup AI Assistants") is Studio.** The app looks for `Contents/Applications/ResolveMCP` and `DaVinciResolve.mcpb`; neither exists in this free install.
- **Workflow Integrations** (Electron plugins) are Studio.
- **Unverified: Lua inside Resolve.** Lua run from Workspace > Scripts or Workspace > Console may still work in free. A third-party report says free 21.1 still lists `.lua` scripts and stopped listing `.py`. Test with the probe below before relying on it.
- **For Cognify today**: on this free install, control Resolve through the UI (Accessibility and clicks) and teach. Use the API when the user has Studio, or after the Lua probe succeeds. The scripts below are written for Studio.

## Where scripts go (Workspace > Scripts)

Resolve scans these folders at startup, so restart Resolve after adding a script:
- This user: `/Users/arunsanjay/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/`
- All users: `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/`

Subfolders, which already exist (empty) on this Mac:
- `Utility/`: listed on every page.
- `Edit/`, `Color/`, `Deliver/`: listed on that page. Scripts in `Deliver/` also appear in the Deliver page's Render Settings > Advanced Settings as render start or end scripts.
- `Comp/`, `Tool/`: the Fusion page.
- `Views/` also exists.

Inside Resolve, `resolve`, `fusion` and `bmd` are predefined globals. Render-triggered scripts also get the job ID, status and errors (see `Examples/8_slack_notification_by_render_job.py`).

## Ways to run a script

- **Workspace > Console**: an interactive console for Lua and Python. Python there is Studio in 21.1. The console also shows script errors and `print` output.
- **Workspace > Scripts > <name>**: runs a file from the folders above.
- **Terminal (Studio)**: Resolve must be running and fully loaded, with "External scripting using" set to "Local".
  - Bundled Python 3.14, where `import DaVinciResolveScript` works with no setup: `/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Applications/ResolvePython script.py`. It has no pip, Tk or IDLE.
  - Bundled LuaJIT: `/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Libraries/Fusion/fuscript script.lua`
  - Your own Python 3.6+: set `RESOLVE_SCRIPT_API="/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting"`, `RESOLVE_SCRIPT_LIB="/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Libraries/Fusion/fusionscript.so"` and `PYTHONPATH="$PYTHONPATH:$RESOLVE_SCRIPT_API/Modules/"`.
  - `-nogui` launches Resolve headless while the APIs keep working.

## Object model

- `resolve`: `GetProjectManager()`, `GetMediaStorage()`, `Fusion()`, `OpenPage("media"|"photo"|"cut"|"edit"|"fusion"|"color"|"fairlight"|"deliver")`, `GetCurrentPage()`, `GetVersionString()`, `IsStudio()`, layout, keyboard, render and burn-in preset calls, `Quit()`.
  - New in 21.1: the direct shortcuts `GetCurrentProject()`, `GetCurrentTimeline()`, `GetMediaPool()`, `GetGallery()`.
- `projectManager`: `GetCurrentProject()`, `CreateProject(name)`, `LoadProject(name)`, `SaveProject()`, `ExportProject(name, path)`, `ArchiveProject(...)`, folder navigation.
- `project`:
  - `GetMediaPool()`, `GetCurrentTimeline()`, `SetCurrentTimeline(tl)`, `GetTimelineCount()`, `GetTimelineByIndex(i)` (1-based).
  - `GetSettings()` / `SetSettings({...})`, `GetGallery()`, `RefreshLUTList()`.
  - Render: `GetRenderPresetList()`, `LoadRenderPreset(name)`, `GetRenderFormats()`, `GetRenderCodecs(ext)`, `SetCurrentRenderFormatAndCodec(ext, codec)`, `SetRenderSettings({...})`, `AddRenderJob()` returns a job ID, `StartRendering([jobIds])`, `IsRenderingInProgress()`, `GetRenderJobStatus(id)`, `DeleteAllRenderJobs()`.
- `mediaPool`: `GetRootFolder()`, `AddSubFolder(parent, name)`, `SetCurrentFolder(f)`, `ImportMedia([{"FilePath": p}])`, `CreateEmptyTimeline(name)`, `CreateTimelineFromClips(name, [{"mediaPoolItem": c}])`, `AppendToTimeline([{"mediaPoolItem": c, "startFrame": s, "endFrame": e, "trackIndex": n}])`, `GetSelectedClips()`, `MoveClips`, `RelinkClips`.
- `mediaPoolItem` (clip): `GetName()`, `GetClipProperty()` (dict), `SetClipProperty(k, v)`, `GetMetadata()` / `SetMetadata({...})`, `AddMarker(...)`, `SetClipColor(c)`, `AddFlag(c)`, `LinkProxyMedia(path)`, `ReplaceClip(path)`, `GetMarkInOut()` / `SetMarkInOut(in, out)`.
- `timeline`:
  - `GetName()`, `GetTrackCount("video"|"audio"|"subtitle")`, `GetItemListInTrack(type, index)` (1-based), `GetCurrentVideoItem()`, `GetSelectedClips()`, `GetCurrentTimecode()` / `SetCurrentTimecode(tc)`.
  - `AddMarker(frameId, color, name, note, duration, customData=None)`, `GetMarkers()`, `AddTrack(type)`, `SetTrackLock`, `DeleteClips(items, rippleDelete)`.
  - `InsertTitleIntoTimeline(name)`, `InsertFusionTitleIntoTimeline(name)`, `CreateCompoundClip`, `CreateFusionClip`.
  - `GrabStill()`, `Export(path, resolve.EXPORT_FCPXML_1_10, resolve.EXPORT_NONE)`, `GetNodeGraph()` (timeline-level grade), `NormalizeAudioLevel(items, {...})`.
- `timelineItem`:
  - `GetName()`, `GetStart()`, `GetEnd()`, `GetDuration()`, `GetProperties()` / `SetProperties({"ZoomX": 1.1, "Opacity": 80.0, ...})` (all-or-nothing).
  - New in 21.1: `SetSpeed({"Percentage": 50.0})`, `SetFades({"FadeIn": 12})`, `AddTransition({"type": "Cross Dissolve", "category": "simple", "position": "end"})`.
  - `AddMarker`, `SetClipColor`, `SetClipEnabled`.
  - Grading: `GetNodeGraph(layer)`, `SetCDL({...})`, `CopyGrades([targets])`, `AddVersion(name, 0)`, `ExportLUT(resolve.EXPORT_LUT_33PTCUBE, path)`, `AssignToColorGroup(g)`.
  - Fusion: `AddFusionComp()`, `GetFusionCompByIndex(1)`.
  - Studio AI calls return False in free: `CreateMagicMask`, `SmartReframe`, `Stabilize`, `SetVoiceIsolationState`.
- `graph` (from `item.GetNodeGraph()`): `GetNumNodes()`, `SetLUT(node, lutPath)`, `GetLUT(node)`, `GetNodeLabel(node)`, `SetNodeEnabled(node, bool)`, `GetToolsInNode(node)`, `ApplyGradeFromDRX(path, gradeMode, applyToAllLayers=False)` (gradeMode 0 = no keyframes, 1 = source timecode aligned, 2 = start frames aligned), `ResetAllGrades()`.
- `gallery`: `GetCurrentStillAlbum()`, `GetGalleryStillAlbums()`, `CreateGalleryStillAlbum()`. `album.ExportStills([stills], folder, prefix, "drx")`, `album.ImportStills([paths])`.

## Rules and gotchas

- Indices are 1-based: timelines, tracks, nodes, takes, Fusion comps.
- Use the canonical 21.1 signatures, which take lists of dicts. These forms are deprecated:
  - `AppendToTimeline(clip1, clip2)`
  - `ImportMedia([paths])`
  - `GetSetting` / `SetSetting` (use `GetSettings` / `SetSettings`), and `GetProperty` / `SetProperty`
  - `TimelineItem.SetLUT` / `GetNumNodes` (use `item.GetNodeGraph()`)
- Check every return value. Failure is `False` or `None`. That includes Studio functions in free, missing Extras downloads, and an app that's still loading.
- No API adds or rewires nodes. To build a node tree, save it as a still or `.drx`, then `ApplyGradeFromDRX` or `CopyGrades`. `SetLUT(n, ...)` and `SetCDL` need node `n` to exist already.
- `SetLUT` paths are absolute, or relative to the LUT folder, and Resolve must already know the LUT. Call `project.RefreshLUTList()` after copying a LUT in. Example: `"Sony/SLog3SGamut3.CineToLC-709.cube"`.
- Timeline settings can only change when `"useCustomSettings"` is `"1"`. `timelineFrameRate` is set as a string, for example `"29.97 DF"`.
- No API keyframes Inspector parameters: `SetProperties` sets static values. The Primaries wheels aren't exposed; use CDL, LUTs or a DRX.
- The bundled `Examples/3_grade_and_render_all_timelines.py` calls `timeline.ApplyGradeFromDRX(path, mode, clips)`. That isn't in the 21.1 `.pyi`; use `item.GetNodeGraph().ApplyGradeFromDRX(path, mode)` per clip.
- `StartRendering` takes job IDs. Index-based calls are unsupported.
- Fusion node scripting (`comp.AddTool("TextPlus")`, etc.) is the separate Fusion scripting API. The `.pyi` only stubs `Fusion` and `FusionComp`.

## Probe: does Lua work in this free install?

Save as `~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/Utility/Cognify Probe.lua`, restart Resolve, run Workspace > Scripts > Cognify Probe, and read Workspace > Console:

```lua
local resolveApp = resolve or bmd.scriptapp("Resolve")
local project = resolveApp:GetProjectManager():GetCurrentProject()
print(resolveApp:GetProductName() .. " " .. resolveApp:GetVersionString())
print("Studio: " .. tostring(resolveApp:IsStudio()) .. "  Project: " .. project:GetName())
```

## Python examples (Studio)

### 1. Connect and list what's open

```python
#!/usr/bin/env python3
# Inside Resolve `resolve` already exists. From Terminal (Studio, External scripting = Local):
#   ".../DaVinci Resolve.app/Contents/Applications/ResolvePython" this_script.py
if "resolve" not in globals() or not hasattr(resolve, "GetVersion"):
    import DaVinciResolveScript as dvr_script
    resolve = dvr_script.scriptapp("Resolve")
if resolve is None:
    raise SystemExit("Not connected: Resolve isn't running, or external scripting is off/unavailable (Studio only).")

project_manager = resolve.GetProjectManager()
project = project_manager.GetCurrentProject()
print(resolve.GetProductName(), resolve.GetVersionString(), "Studio" if resolve.IsStudio() else "free")
print("Project:", project.GetName(), "| page:", resolve.GetCurrentPage())
for timeline_index in range(1, project.GetTimelineCount() + 1):
    timeline = project.GetTimelineByIndex(timeline_index)
    print(f"{timeline_index}. {timeline.GetName()}: {len(timeline.GetItemListInTrack('video', 1))} clips on V1")
```

### 2. Import a folder, build a timeline, mark and retime

```python
import os

source_folder = os.path.expanduser("~/Movies/Interview")
file_paths = sorted(os.path.join(source_folder, name) for name in os.listdir(source_folder)
                    if name.lower().endswith((".mov", ".mp4")))

media_pool = project.GetMediaPool()
interview_bin = media_pool.AddSubFolder(media_pool.GetRootFolder(), "Interview")
media_pool.SetCurrentFolder(interview_bin)
clips = media_pool.ImportMedia([{"FilePath": path} for path in file_paths])

rough_cut = media_pool.CreateTimelineFromClips("Rough Cut", [{"mediaPoolItem": clip} for clip in clips])
project.SetCurrentTimeline(rough_cut)

frames_per_second = float(project.GetSettings()["timelineFrameRate"])
# frameId = frames from the timeline start (confirm with rough_cut.GetMarkers())
rough_cut.AddMarker(int(10 * frames_per_second), "Blue", "Pick take", "Compare with take 2", 1)

first_item = rough_cut.GetItemListInTrack("video", 1)[0]
first_item.SetClipColor("Orange")
first_item.SetSpeed({"Percentage": 50.0, "RippleTimeline": True})
```

### 3. Grade: CDL, LUT, export, copy to other clips

```python
import os

resolve.OpenPage("color")
timeline = project.GetCurrentTimeline()
hero_item = timeline.GetCurrentVideoItem()          # clip under the playhead

hero_item.SetCDL({"NodeIndex": 1, "Slope": "1.05 1.0 0.95", "Offset": "0.0 0.0 0.0",
                  "Power": "1.0 1.0 1.0", "Saturation": 1.1})
graph = hero_item.GetNodeGraph()                     # layer 1
project.RefreshLUTList()
if graph.GetNumNodes() >= 2:                         # scripts can't add nodes
    graph.SetLUT(2, "Sony/SLog3SGamut3.CineToLC-709.cube")

hero_item.ExportLUT(resolve.EXPORT_LUT_33PTCUBE, os.path.expanduser("~/Desktop/hero_look.cube"))
album = project.GetGallery().GetCurrentStillAlbum()
album.ExportStills([timeline.GrabStill()], os.path.expanduser("~/Desktop"), "hero_look", "drx")

other_items = [item for item in timeline.GetItemListInTrack("video", 1) if item.GetUniqueId() != hero_item.GetUniqueId()]
hero_item.CopyGrades(other_items)                    # or item.GetNodeGraph().ApplyGradeFromDRX(drx_path, 0)
```

### 4. Queue and render an H.265 export

```python
import os, time

resolve.OpenPage("deliver")
codecs = project.GetRenderCodecs("mp4")              # {description: codec name}; print it to see the names
project.SetCurrentRenderFormatAndCodec("mp4", codecs.get("H.265") or codecs.get("H.264"))
project.SetRenderSettings({
    "SelectAllFrames": True,
    "TargetDir": os.path.expanduser("~/Movies/Exports"),
    "CustomName": "MyVideo_YouTube",
    "FormatWidth": 3840, "FormatHeight": 2160,       # free caps output at UHD
    "EncodingProfile": "Main10",                     # H.265 only; check it's offered
    "AudioCodec": "aac", "AudioSampleRate": 48000,
})
job_id = project.AddRenderJob()
project.StartRendering([job_id])
while project.IsRenderingInProgress():
    time.sleep(2)
print(project.GetRenderJobStatus(job_id))            # {'JobStatus': 'Complete', 'CompletionPercentage': 100, ...}
```

## What scripting can't do (even in Studio)

- Click UI controls, move palette wheels, or drive most panels. Use CDL, LUT or DRX for grades, and the Accessibility UI for everything else.
- Add, delete or rewire color nodes, or keyframe Inspector parameters.
- Work while Resolve is starting or quitting, or without a project open.
