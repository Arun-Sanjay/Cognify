# Blender 5.2 UI map

Checked against the installed Blender 5.2.3 (its bundled UI scripts and RNA) and the 5.2 manual. Labels in quotes are what's on screen in English. "C-drawn" panels weren't readable from the scripts; confirm them on a screenshot.

## Pointing in Blender: read first

- **Blender draws its whole interface itself on the GPU (Metal).** macOS Accessibility sees the window and little else: no buttons, menus, fields or tabs. This is a long-standing Blender limitation that hasn't been tested live in Cognify yet. Expect the Accessibility finder to miss and rely on screenshot text recognition, then the visual locator.
- **Blender's menus (File, Edit, Render, Window, Help) are drawn inside the Blender window**, in its Topbar. They're not in the macOS menu bar.
- **Text to aim at:** menu names, the mode dropdown ("Object Mode"), the transform orientation dropdown ("Global"), workspace tabs, panel headers, field labels, and the viewport's top-left text ("User Perspective", "(1) Collection | Cube").
- **Icon-only controls have no text**, so recognition finds nothing. These include the Properties tabs, the shading buttons, the overlay, gizmo and X-ray toggles, the snapping magnet, the toolbar tools and the navigation gizmo. Describe them by position and icon, and use the visual locator.
- **Tooltips** appear after a short hover and show the name plus a Python path if "Python Tooltips" is on. Use them to confirm an icon.
- **Small text:** if labels are hard to read, raise Edit > Preferences > Interface > Display > "Resolution Scale".
- **Menus stay open in 5.x** until you click elsewhere or press Esc. They no longer close when the pointer leaves ("Close Menu on Leave" is off by default).

## Default screen (Layout workspace, File > New > General)

From top to bottom:
1. **Topbar**: menus, workspace tabs, Scene and View Layer selectors.
2. **Main area**: the large **3D Viewport** on the left. On the right, the **Outliner** (top) and the **Properties** editor (below it, opens on the Object tab).
3. **Timeline** along the bottom.
4. **Status Bar** at the very bottom.

The default scene has "Cube" at the origin, "Light" (Point, 1000 W), "Camera" (50 mm) and one material, "Material". Units are Metric (meters), resolution is 1920×1080 at 24 fps, frames 1–250, and the render engine is "EEVEE".

Every editor's header starts with an **Editor Type** button: an icon with a dropdown arrow at the far left. Its menu, by group:
- **General:** "3D Viewport", "Image Editor", "UV Editor", "Compositor", "Texture Node Editor", "Geometry Node Editor", "Shader Editor", "Video Sequencer", "Movie Clip Editor"
- **Animation:** "Dope Sheet", "Timeline", "Graph Editor", "Drivers", "Nonlinear Animation"
- **Scripting:** "Text Editor", "Python Console", "Info"
- **Data:** "Outliner", "Properties", "File Browser", "Asset Browser", "Spreadsheet", "Preferences"


Areas resize by dragging their borders. Right-click a border or use View > Area for "Horizontal Split", "Vertical Split", "Maximize Area" (Ctrl+Space), "Focus Mode" (Ctrl+Alt+Space; called "Full Screen Area" before 5.0) and "Close Area".

## Topbar

Left to right:
- **Blender logo menu:** "Splash Screen", "About Blender", "System" (includes "Reload Scripts").
- **File:** "New" (General, 2D Animation, Sculpting, VFX, Video Editing, Storyboarding), "Open...", "Open Recent", "Revert", "Recover" ("Last Session", "Auto Save..."), "Save", "Save As...", "Save Copy...", "Save Incremental", "Link...", "Append...", "Import", "Export", "External Data" ("Pack Resources"…), "Clean Up" ("Purge Unused Data..."), "Defaults" ("Save Startup File", "Load Factory Settings").
  - **Import:** "Alembic (.abc)", "Universal Scene Description (.usd*)", "SVG as Grease Pencil", "Wavefront (.obj)", "Stanford PLY (.ply)", "STL (.stl)", "FBX (.fbx)" (the native importer), "FBX (.fbx) (Legacy)", "glTF 2.0 (.glb/.gltf)".
  - **Export:** "Alembic (.abc)", "Universal Scene Description (.usd*)", "Grease Pencil as SVG", "Grease Pencil as PDF", "Wavefront (.obj)", "Stanford PLY (.ply)", "STL (.stl)", "FBX (.fbx)", "glTF 2.0 (.glb/.gltf)". Collada (.dae) was removed in 5.0.
- **Edit:** "Undo", "Redo", "Undo History", "Adjust Last Operation...", "Repeat Last", "Repeat History...", "Menu Search...", "Operator Search...", "Rename Active Item...", "Batch Rename...", "Lock Object Modes", "Preferences...".
- **Render:** "Render Image", "Render Animation", "Render Audio...", "View Render", "View Animation", "Lock Interface".
- **Window:** "New Window", "Toggle Window Fullscreen", "Next Workspace", "Previous Workspace", "Show Status Bar", "Save Screenshot...".
- **Help:** "Manual", "Release Notes", "Python API Reference", "Report a Bug", "Save System Info...".
- **Workspace tabs** (pill-shaped since 5.0) and a **+** for adding one from a template. Right-click a tab for "Duplicate", "Delete", "Reorder to Front", "Reorder to Back", "Delete Other Workspaces". Double-click a tab to rename it.
- **Right end:** the Scene selector (shows "Scene") and the View Layer selector (shows "ViewLayer").

## Workspace tabs

Order: Layout, Modeling, Sculpting, UV Editing, Texture Paint, Shading, Animation, Rendering, Compositing, Geometry Nodes, Scripting.

**A tab can change the active object's mode.** This catches people out: Modeling puts it in Edit Mode, and Sculpting in Sculpt Mode. Editors are listed roughly by size.

| Tab | Editors | Mode / notes |
|---|---|---|
| Layout | 3D Viewport, Outliner, Properties (Object tab), Timeline | Object Mode. General scene work. |
| Modeling | 3D Viewport (toolbar on), Outliner, Properties (Modifiers tab) | **Edit Mode** |
| Sculpting | 3D Viewport, Outliner, Properties (Tool tab) | **Sculpt Mode** |
| UV Editing | UV Editor (left), 3D Viewport (right), Outliner, Properties (Data tab) | **Edit Mode** |
| Texture Paint | Image Editor (left), 3D Viewport, Outliner, Properties (Tool tab) | **Texture Paint** mode |
| Shading | File Browser (top left), Image Editor (bottom left), 3D Viewport in "Material Preview", Shader Editor (bottom), Outliner, Properties (World tab) | Object Mode. Materials. |
| Animation | Two 3D Viewports (a small one at left, usually in camera view; check), Dope Sheet (bottom), Outliner, Properties (Object tab) | Pose Mode if the object is an armature, otherwise Object Mode |
| Rendering | Image Editor (shows the "Render Result"), Timeline, Properties (Render tab) | Looking at renders |
| Compositing | Compositor node editor, Image Editor, Timeline, Properties (Output tab) | Click "New" in the Compositor header to create a compositing node group (5.0+). |
| Geometry Nodes | 3D Viewport, Spreadsheet, Geometry Node Editor, Outliner, Properties (Modifiers tab), Timeline | Object Mode |
| Scripting | 3D Viewport (small, top left), Python Console, Info, Text Editor, two Outliners, Properties (Render tab) | Object Mode. Python. |

## 3D Viewport

### Header, left to right

1. **Editor Type** button.
2. **Mode dropdown**: shows the current mode ("Object Mode", "Edit Mode", "Sculpt Mode", "Vertex Paint", "Weight Paint", "Texture Paint", and "Pose Mode" for armatures). Tab toggles Object/Edit; Ctrl+Tab opens the Mode pie.
3. **Edit Mode only:** three select-mode icons (Vertex, Edge, Face), the same as 1/2/3 on the number row.
4. **Menus, Object Mode:** "View", "Select", "Add", "Object". **Edit Mode (mesh):** "View", "Select", "Add", "Mesh", "Vertex", "Edge", "Face", "UV". Other modes show their own (Sculpt: "Sculpt", "Mask", "Face Sets").
5. **Center, transform settings:**
   - **Transform Orientation** dropdown, showing "Global". Options: "Global", "Local", "Normal", "Gimbal", "View", "Cursor", "Parent".
   - **Transform Pivot Point** (icon only): "Bounding Box Center", "3D Cursor", "Individual Origins", "Median Point" (default), "Active Element".
   - **Snap**: magnet toggle plus a popover showing the current element's icon (or "Mix"). Elements include "Increment" (default), "Grid", "Vertex", "Edge", "Face", "Edge Center", "Face Center", "Face Project". The popover also has "Snap Base", "Affect" and "Rotation Increment".
   - **Proportional Editing**: toggle plus a falloff popover ("Connected Only", "Projected from View", "Proportional Size").
6. **Right side:**
   - "Selectability & Visibility" popover: per-object-type eye and arrow toggles.
   - **Gizmos**: toggle plus popover ("Viewport Gizmos": "Navigate", "Active Tools"…; "Object Gizmos": "Move", "Rotate", "Scale").
   - **Overlays**: toggle (two overlapping circles) plus popover. Sections:
     - "Guides": "Grid", "Floor", Axes "X" "Y" "Z", "3D Cursor", "Annotations", "Camera Guides", "Reference Spheres" (called "HDRI Preview" before 5.0).
     - "Text": "General Info", "Statistics", "Performance". Moved into its own subpanel in 5.1.
     - "Objects": "Extras", "Relationship Lines", "Outline Selected", "Bones", "Origins", "Origins (All)".
     - "Geometry": "Wireframe", "Fade Inactive Geometry", "Face Orientation".
   - **Edit Mode only:** a second overlays popover, "Mesh Edit Mode": "Faces", "Seam", "Sharp", "Crease", "Bevel", plus "Normals" (vertex, split and face normal display) and "Measurement" ("Edge Length", "Face Area"…).
   - **Toggle X-Ray** (Alt+Z).
   - **Four shading buttons:** "Wireframe", "Solid" (default), "Material Preview", "Rendered" (Z opens the pie). Then the **Shading** popover: "Lighting" ("Studio", "MatCap", "Flat"), "Color" ("Material", "Object", "Random", "Texture"…), "Background", and "Options" ("Backface Culling", "X-Ray", "Shadow", "Cavity", "Outline").

### Tool Settings bar

The row under the header, on by default; toggle it with View > "Tool Settings".
- **Left:** the active tool's options, e.g. Select Box's new/extend/subtract/invert/intersect icons, or a transform tool's "Orientation" and "Drag".
- **Right, Edit Mode:** the mirror icon with "X", "Y", "Z" toggles, the Auto Merge Vertices toggle, and an "Options" popover. **Object Mode:** an "Options" popover ("Transform: Affect Only" "Origins", "Locations", "Parents").

### Inside the viewport

- **Top-left text:** the view name ("User Perspective", "Front Orthographic", "Camera Perspective"), then "(frame) Collection | Active Object". It's quick proof of which view the user is in.
- **Navigation gizmo (top right):**
  - The colored axis ball: drag it to orbit, click X/Y/Z to look along that axis, click again for the opposite side.
  - Four buttons below it: magnifier (drag to zoom), hand (drag to pan), camera (toggle camera view) and grid (toggle perspective/orthographic). In camera view the last one becomes "Lock Camera to View".
  - On a trackpad this is the most reliable way to navigate.
- **Toolbar (T), left edge, icon column:**
  - **Object Mode:** "Tweak" (with "Select Box", "Select Circle", "Select Lasso" in the same slot), "Cursor", "Move", "Rotate", "Scale" (and "Scale Cage"), "Transform", "Annotate" (Line, Polygon, Eraser variants), "Measure", "Add Cube" (Cone, Cylinder, UV Sphere, Ico Sphere variants).
  - **Edit Mode adds:** "Extrude Region" (Extrude Manifold, Extrude Along Normals, Extrude Individual, Extrude to Cursor), "Inset Faces", "Bevel", "Loop Cut" (Offset Edge Loop Cut), "Knife" (Bisect), "Poly Build", "Spin", "Smooth" (Randomize), "Edge Slide" (Vertex Slide), "Shrink/Fatten" (Push/Pull), "Shear" (To Sphere), "Rip Region" (Rip Edge).
  - A small triangle on a tool button means it has variants: press and hold, or click-drag, to choose one.
  - Hover shows the tool name. Shift+Space opens the tool popup at the pointer.
- **Sidebar (N), right edge:** vertical tabs (pill-shaped; always shown in 5.2):
  - "Item": the "Transform" panel (C-drawn) with "Location", "Rotation", "Mode", "Scale", "Dimensions". In Edit Mode it shows the "Median" or "Vertex" position.
  - "Tool": active tool settings, and "Options" ("Transform: Affect Only" in Object Mode, auto merge in Edit Mode).
  - "View": "View" panel ("Focal Length", "Clip Start"/"End", "Local Camera", "Render Region"), "View Lock" ("Lock to Object", "Lock" "To 3D Cursor", "Camera to View"), "3D Cursor" ("Location", "Rotation"), "Collections".
  - "Animation": panels "Global Transform", "Fix to Camera", "Mirror", "Relative" (mostly for animators).
  - Add-ons add their own tabs here.
- **Adjust Last Operation panel:** a collapsible box at the bottom left after most operations (e.g. "Add Cube", "Bevel"). Change values there right away. Edit > "Adjust Last Operation..." or F9 does the same. It disappears after the next action.
- **Asset Shelf:** a strip along the bottom in sculpt and paint modes (brushes), toggled with View > "Asset Shelf".

### Viewport menus (Object Mode)

- **View:** "Toolbar", "Sidebar", "Tool Settings", "Adjust Last Operation", "Frame Selected", "Frame All", "Perspective/Orthographic", "Local View", "Cameras" ("Set Active Object as Camera", "Active Camera"), "Viewpoint" ("Camera", "Top", "Bottom", "Front", "Back", "Right", "Left"), "Navigation", "Align View" ("Align Active Camera to View"), "Play Animation", "Render Viewport Preview", "Area".
- **Select:** "All", "None", "Invert", "Box Select", "Circle Select", "Lasso Select", "Select All by Type", "Select Grouped", "Select Linked", "Select Pattern...".
- **Add** (Shift+A): "Mesh" ("Plane", "Cube", "Circle", "UV Sphere", "Ico Sphere", "Cylinder", "Cone", "Torus", "Grid", "Monkey"), "Curve", "Surface", "Metaball", "Text", "Point Cloud", "Volume", "Grease Pencil", "Armature", "Lattice", "Empty", "Image", "Light" ("Point", "Sun", "Spot", "Area"), "Light Probe", "Camera", "Speaker", "Force Field", "Collection Instance". New objects appear at the **3D Cursor**.
- **Object:**
  - "Transform", "Set Origin" ("Geometry to Origin", "Origin to Geometry", "Origin to 3D Cursor", "Origin to Center of Mass (Surface)", "Origin to Center of Mass (Volume)"), "Mirror", "Clear".
  - "Apply" (Ctrl+A): "Location", "Rotation", "Scale", "All Transforms", "Rotation & Scale", "Visual Transform", "Visual Geometry to Mesh", "Make Instances Real", "Parent Inverse".
  - "Snap" ("Selection to Cursor", "Cursor to Selected", "Cursor to World Origin", …), "Duplicate Objects", "Duplicate Linked", "Join", "Collection", "Parent".
  - "Modifiers" ("Add Modifier", …), "Constraints", "Link/Transfer Data", "Shade Smooth", "Shade Auto Smooth", "Shade Flat", "Animation", "Convert", "Show/Hide", "Clean Up", "Delete".
- **Right-click in the viewport** opens a context menu ("Object" in Object Mode; in Edit Mode, a Vertex, Edge or Face menu depending on select mode).

### Viewport menus (Edit Mode, mesh)

- **Mesh:**
  - "Transform" (in 5.2 it also has "To Circle", "Flatten" and "Space Edge Loops Evenly", the former LoopTools add-on), "Mirror", "Snap", "Duplicate".
  - "Extrude", "Merge" ("At Center", "At Cursor", "Collapse", "At First", "At Last", "By Distance"), "Split", "Separate", "Bisect", "Knife Project", "Symmetrize".
  - "Normals" ("Flip", "Recalculate Outside", "Recalculate Inside", …), "Shading", "Show/Hide".
  - "Clean Up" ("Delete Loose", "Decimate Geometry", "Degenerate Dissolve", "Limited Dissolve", "Merge by Distance", "Fill Holes"), "Delete".
- **Vertex:** "New Edge/Face from Vertices", "Connect Vertex Path", "Rip Vertices", "Slide Vertices", "Smooth Vertices", "Vertex Groups".
- **Edge:** "Bevel Edges", "Bridge Edge Loops", "Subdivide", "Loop Cut and Slide", "Edge Crease", "Mark Seam", "Clear Seam", "Mark Sharp", "Clear Sharp", "Set Sharpness by Angle".
- **Face:** "Extrude Faces", "Extrude Individual Faces", "Inset Faces", "Poke Faces", "Triangulate Faces", "Triangles to Quads", "Fill", "Grid Fill", "Intersect (Boolean)", "Shade Smooth", "Shade Flat".
- **UV** (U): "Unwrap Angle Based", "Unwrap Conformal", "Unwrap Minimum Stretch", "Smart UV Project...", "Lightmap Pack...", "Follow Active Quads...", "Cube Projection", "Cylinder Projection", "Sphere Projection", "Project from View", "Mark Seam", "Clear Seam", "Reset".

## Outliner (top right)

- A tree of the scene in "View Layer" display mode: "Scene Collection", then "Collection" containing "Cube", "Light" and "Camera". Click a row to select the object; double-click a name (or F2) to rename it.
- Header: a display mode dropdown ("Scenes", "View Layer", "Video Sequencer", "Blender File", "Data API", "Library Overrides", "Unused Data"), a search field, the Filter popover, and the new-collection button.
- Columns on the right, shown by default:
  - checkbox: "Exclude from View Layer" (collections only)
  - eye: "Hide in Viewport", a temporary hide that H and Alt+H also use
  - camera: "Disable in Renders"
  - "Selectable" (arrow) and "Disable in Viewports" (monitor) are hidden by default; turn them on in Filter > "Restriction Toggles".
- The number keys for collection visibility moved from the 3D Viewport to the Outliner in 5.0.

## Properties editor (bottom right)

A vertical column of **icon-only tabs** on its left edge. Hover a tab for its tooltip name. Which tabs appear depends on the active object. Top to bottom:

| Tab (tooltip) | Icon | What's there |
|---|---|---|
| Tool ("Active Tool and Workspace settings") | screwdriver and wrench | tool options, workspace "Mode" |
| Render ("Render Properties") | back of a camera | "Render Engine" ("EEVEE", "Workbench", "Cycles"), sampling, "Color Management" (incl. "Working Space", 5.0+) |
| Output ("Output Properties") | printer | "Format" ("Resolution X"/"Y", "%", "Frame Rate"), "Frame Range" ("Frame Start", "End", "Step"), "Output" (path, "File Format") |
| View Layer ("View Layer Properties") | stacked images | passes |
| Scene ("Scene Properties") | cone and sphere | "Camera", "Units", gravity |
| World ("World Properties") | globe | "Surface" (background color or HDRI) |
| Collection ("Collection Properties") | white box | collection exporters, visibility |
| Object ("Object Properties") | orange square | "Transform", "Relations", "Visibility", "Viewport Display" |
| Modifiers ("Modifier Properties") | blue wrench | "Add Modifier" dropdown and the modifier stack |
| Particles ("Particle Properties") | particle dots | particle systems |
| Physics ("Physics Properties") | orbiting circle | cloth, rigid body, fluid |
| Object Constraints ("Object Constraint Properties") | constraint icon | "Add Object Constraint" |
| Object Data (icon depends on type: green triangle for mesh, light bulb, camera…) | varies | mesh: "Vertex Groups", "Shape Keys", "UV Maps", "Attributes", "Normals"; light: type, "Power"; camera: "Lens" |
| Material ("Material Properties") | checkered sphere | material slots list, "New", "Surface", "Settings" |
| Texture ("Texture Properties") | checkerboard | legacy textures for brushes and modifiers |

- Armatures add "Bone" and "Bone Constraints"; Grease Pencil adds "Effects".
- Header: "Display Filter" search field (Ctrl+F) and "Toggle Pin ID".
- Right-click the tab column to flip or hide it.
- Panels collapse by clicking their header. Ctrl-click a header to collapse every other panel.

## Timeline (bottom, Layout workspace)

- Header: "View" and "Marker" menus, a "Playback" popover ("Sync", "Play Audio", "Loop"…), the **Auto Keying** record button (circle), the jump and play buttons (icons only), the current frame field, the preview range toggle, then "Start" and "End".
- The old "Keying" popover isn't in the Timeline in 5.x. Keyframe type and keying set live in the Dope Sheet's playback controls.
- Drag in the top scrub strip to scrub. Keyframes show as diamonds for selected objects.

## Status Bar (bottom edge)

- **Left:** mouse and key hints for what's possible right now. During modal tools it shows that tool's keys, such as X/Y/Z constraints during Move. Read it to know what Blender expects.
- **Middle:** reports and progress bars (renders, bakes).
- **Right:** the Blender version by default. Right-click the bar to show "Scene Statistics", "Scene Duration", "System Memory", "Video Memory" and "Extensions Updates". Statistics can also go in the viewport via Overlays > "Statistics".

## Shader Editor

- Find it in the Shading workspace (bottom), or set any area's Editor Type to "Shader Editor".
- Header: a dropdown for "Object" or "World" (edit object materials or the world), menus "View", "Select", "Add", "Node", then the "Slot" dropdown and the material selector with a "New" button. There's no "Use Nodes" checkbox in 5.x; materials always use nodes.
- A new material contains "Principled BSDF" → "Material Output" ("Surface" socket).
- **Add menu** (Shift+A): "Input" (with "Constant"), "Output", "Shader", "Displacement", "Color", "Texture", "Utilities" (with "Math", "Vector"), "Group", "Layout". The 4.x "Converter" and "Vector" top-level categories are gone; search is quickest.
- Node Wrangler ships with Blender but is off by default (Edit > Preferences > Add-ons). It adds Ctrl+T "Add Texture Setup" and Ctrl+Shift+T "Add Principled Texture Setup".

## UV Editor

- In the UV Editing workspace (left). The header has select-mode icons, a "UV Sync Selection" toggle, menus "View", "Select", "Image", "UV", and the image selector ("New", "Open").
- It shows UVs only for faces selected in the 3D Viewport's Edit Mode, unless sync selection is on.

## Preferences

- Open with Edit > "Preferences..." (⌘, on macOS). It opens in its own window.
- Sections (left column): "Interface", "Viewport", "Lights", "Editing", "Animation", "Get Extensions", "Add-ons", "Themes", "Asset Libraries", "Input", "Navigation", "Keymap", "System", "Save & Load", "File Paths", "Developer Tools", "Experimental". There's a search field since 5.1.
- **Input:**
  - "Keyboard": "Emulate Numpad"
  - "Mouse": "Emulate 3 Button Mouse" with modifier "Alt" or "OS-Key", "Continuous Grab"
  - "Touchpad" (collapsed by default): "Multi-touch Gestures"
- **Navigation:** "Orbit & Pan" ("Turntable"/"Trackball", "Orbit Around Selection", Auto "Perspective" and "Depth"), "Zoom" ("Zoom to Mouse Position").
- **Keymap:** preset "Blender"; "Select with Mouse Button" Left/Right; "Spacebar Action" ("Play", "Tools", "Search"); "Pie Menu on Drag".
- **System:** "Cycles Render Devices" ("None" or "Metal"; tick the GPU, e.g. "Apple M5 Pro (GPU - 16 cores)"; "Kernel Optimization", "MetalRT"), "Display Graphics" ("Backend"), "Memory & Limits" ("Undo Steps").
- **Save & Load:** "Blend Files": "Save Versions", "Auto-Save" with "Timer (Minutes)" (on, 2 min). Preferences save themselves when "Auto-Save Preferences" (in the bottom-left menu) is on.
- Steam builds keep preferences in the usual place, `~/Library/Application Support/Blender/5.2/`.

## Python Console, Text Editor, Info

- **Scripting workspace:** Python Console at bottom left, Text Editor center, Info above the console.
- **Python Console:** type Python. `bpy` is already imported, with `C` = `bpy.context` and `D` = `bpy.data`. Tab autocompletes.
- **Text Editor:** "New" / "Open..." in the header; the play-icon button is "Run Script" (Alt+P).
- **Info:** logs every operator as a Python line (e.g. `bpy.ops.transform.translate(...)`). Select lines and Ctrl+C to copy them.
- **Python Tooltips:** turn on Edit > Preferences > Interface > Display > "Python Tooltips" to see each control's Python path on hover.
