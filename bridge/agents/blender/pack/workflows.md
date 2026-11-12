# Workflows (Blender 5.2, macOS, trackpad)

Each step names the editor and mode. "Properties > Modifiers" means the Properties editor's Modifiers tab (blue wrench icon). Modifier panels are C-drawn, so confirm their labels on screen.

## 1. Navigate the viewport on a trackpad

1. Put the pointer over the 3D Viewport. Navigation only works there.
2. **Orbit:** two-finger drag. **Pan:** ⇧ + two-finger drag. **Zoom:** pinch, or ⌘ + two-finger drag.
3. **No gestures?** Use the navigation gizmo at top right: drag the axis ball to orbit, drag the hand to pan, drag the magnifier to zoom. Click a colored axis letter for a straight view.
4. **Straight views without a numpad:** press ` (backtick) for the View pie ("Left", "Right", "Top", "Bottom", "Front", "Back", "View Camera", "View Selected"), or use View > Viewpoint.
5. **Lost the object?** Select it in the Outliner, then View > "Frame Selected" (or the ` pie > "View Selected"). View > "Frame All" shows everything.
6. **Optional laptop settings** in Edit > Preferences > Input: "Emulate 3 Button Mouse" (⌥+drag orbits) and "Emulate Numpad". In Navigation, turn on "Orbit Around Selection". They save automatically if "Auto-Save Preferences" is on.

## 2. Add and transform objects

1. **Object Mode** (check the mode dropdown at the header's left).
2. Place the 3D Cursor where the object should appear: ⇧ + right-click, or Object > Snap > "Cursor to World Origin".
3. Add > Mesh > "Cube" (or ⇧A over the viewport).
4. Immediately open the **"Add Cube" panel** at the bottom left to set "Size", "Location" and "Rotation" exactly. It disappears after the next action.
5. Move/rotate/scale: press G, R or S with the pointer over the viewport, then X/Y/Z to lock an axis, type a value (e.g. `S` `Z` `2` Return), and click or press Return to confirm. Esc cancels.
6. Or use toolbar tools ("Move", "Rotate", "Scale") and drag the gizmo handles.
7. Exact numbers: Sidebar (N) > "Item" > "Transform" ("Location", "Rotation", "Scale", "Dimensions"), or Properties > Object > "Transform".
8. Duplicate with ⇧D (then move); Duplicate Linked (⌥D) shares the mesh.
9. **Before modifiers, UVs or export: apply scale.** Object > Apply > "Scale" (or "All Transforms"). Scale in Item > Transform should then read 1.

## 3. Edit Mode basics

1. Select the object in Object Mode, then press Tab (or mode dropdown > "Edit Mode"). The header gains Vertex/Edge/Face icons and the menus "Mesh", "Vertex", "Edge", "Face", "UV".
2. Choose an element type: 1/2/3 on the number row, or the header icons.
3. Select: click, ⇧-click to add, A for all, ⌥A for none, ⌥-click for an edge loop. ⌘-click picks the shortest path.
4. Core tools (pointer over the viewport):
   - **Extrude:** E, then move; or the "Extrude Region" tool's yellow + handle.
   - **Inset:** I, move the pointer, click.
   - **Loop Cut:** ⌘R, hover an edge, scroll or type a number for the cut count, click, then slide and click (right-click keeps it centered).
   - **Bevel:** ⌘B, move, scroll for segments, click.
   - **Knife:** K, click points, Return.
   - **Merge:** M > "At Center" / "By Distance".
5. Check normals: Overlays > "Face Orientation" (blue is outside, red is inside). Fix with Mesh > Normals > "Recalculate Outside" (⇧N).
6. Tab back to Object Mode before adding modifiers or materials. Many settings show results only there.

## 4. Modifiers

General steps:
1. Object Mode, object selected.
2. Properties > Modifiers > "Add Modifier" > a category ("Edit", "Generate", "Deform", "Normals", "Physics") > the modifier. Or Object > Modifiers > "Add Modifier".
3. The stack runs top to bottom. Drag a panel's handle (::::) to reorder.
4. The modifier header has toggles for edit-mode display, viewport (monitor) and render (camera), a dropdown (v) with "Apply", "Duplicate", "Copy to Selected", "Move to First"/"Move to Last" (check exact items), and × to delete.
5. Apply only when needed: hover the panel and press ⌘A, or dropdown > "Apply".

Per modifier:
- **Subdivision Surface** (Generate): "Catmull-Clark" or "Simple"; "Levels Viewport" (1) and "Render" (2). Quick way: ⌘1–⌘3 in Object Mode. Add support loops (⌘R) or a Bevel above it to keep edges crisp.
- **Bevel** (Generate): "Amount" (width), "Segments", "Limit Method" ("Angle" by default, 30°). Put it above Subdivision. **Apply scale first**, otherwise bevels come out uneven.
- **Mirror** (Generate): "Axis" X/Y/Z, "Bisect", "Flip", "Mirror Object"; turn on "Clipping" so center vertices can't cross. Model one half with its center at the object's origin. The origin is the mirror plane.
- **Array** (Generate): in 5.x the menu has "Array" (a new Geometry Nodes asset; it adds a Geometry Nodes modifier) and "Array (Legacy)" (the classic modifier: "Fit Type", "Count", "Relative Offset" with "Factor" X/Y/Z, "Constant Offset", "Merge"). Tutorials made before 5.0 mean "Array (Legacy)".
- **Solidify** (Generate): "Thickness", "Offset" (−1 by default, so it grows inward), "Even Thickness". For planes and thin shells.
- **Boolean** (Generate):
  1. Add the cutter object.
  2. On the main object, add Boolean, choose "Difference" / "Union" / "Intersect", "Operand Type" "Object", and pick the cutter in "Object". Use "Solver" "Exact" (the default) for accuracy, "Manifold" (4.5+) for speed on clean closed meshes, or "Float" (renamed from "Fast" in 5.0) for speed.
  3. Hide the cutter: Properties > Object > "Viewport Display" > "Display As" "Wire", and turn off its render camera icon in the Outliner.
  4. Booleans need closed meshes with correct normals.

## 5. Smooth shading (current Blender)

1. Object Mode, select the object.
2. **Object > "Shade Auto Smooth"**: smooth faces, sharp edges kept above an angle. It adds a **"Smooth by Angle"** modifier, pinned last in the stack. Set "Angle" in the operator panel at the bottom left, or later on the modifier.
3. **Object > "Shade Smooth"** smooths everything ("Keep Sharp Edges" keeps edges marked sharp). **Object > "Shade Flat"** goes back to faceted. Both remove Smooth by Angle modifiers.
4. Per edge: Edit Mode > Edge > "Mark Sharp" / "Clear Sharp", or "Set Sharpness by Angle".
5. The old mesh "Auto Smooth" checkbox in Object Data > Normals is gone since 4.1.

## 6. Basic material (Principled BSDF)

1. Object Mode, select the object.
2. Properties > Material > click **"New"**. You get "Material" (or "Material.001") with "Surface": "Principled BSDF". Rename it by double-clicking its name.
3. Edit "Base Color", "Metallic", "Roughness"; subpanels hold "Subsurface", "Specular", "Transmission", "Coat", "Sheen", "Emission".
4. See it with the "Material Preview" or "Rendered" shading button (top right of the viewport, or Z).
5. Node view: Shading workspace. The Shader Editor at the bottom shows "Principled BSDF" → "Material Output".
6. **Image texture:**
   1. In the Shader Editor, Add > Texture > "Image Texture", then "Open" the file.
   2. Connect its "Color" to "Base Color".
   3. Set roughness and normal maps to "Non-Color" in the node's color space field.
7. **Several materials on one object:** add slots with + next to the slot list. In Edit Mode, select faces, pick a slot and click "Assign".

## 7. UV unwrap basics

1. Apply scale (Object > Apply > "Scale").
2. Switch to the **UV Editing** tab. The object goes into Edit Mode, with the UV Editor on the left.
3. Edge select (2). Select edges where cuts should go (⌥-click loops), then Edge > "Mark Seam" (they turn red).
4. A to select all, then UV > "Unwrap Conformal" (or "Unwrap Angle Based" or "Unwrap Minimum Stretch"). "Unwrap" now has three method entries. If the status bar says "Unwrap failed to solve… edge seams may need to be added", the mesh needs more seams.
5. Quick alternative for hard-surface objects: UV > "Smart UV Project...".
6. Check for stretching:
   1. In the UV Editor, Image > "New...", "Generated Type" "UV Grid".
   2. Plug it into the material's "Base Color" with an Image Texture node.
   3. View in "Material Preview". Squares should look square.
7. The UV Editor only shows the faces selected in the 3D Viewport, unless "UV Sync Selection" (header) is on.

## 8. Three-point lighting

1. Make the World dim so the lights do the work: Properties > World > "Surface" > "Color" darker.
2. Add > Light > "Area" three times. Set "Power" and "Size" in Properties > Object Data (light):
   - **Key:** ~45° to the side and above the subject; "Power" ~500–1000 W (scale to scene size), "Size" 1–2 m.
   - **Fill:** the opposite side, lower; about a third of the key's power, larger "Size" for soft light.
   - **Rim/Back:** behind the subject, aimed at its edges; similar to or brighter than the key.
3. Aim the lights:
   1. Add > "Empty" > "Plain Axes" at the subject.
   2. Select a light, then Properties > Object Constraints > "Add Object Constraint" > "Track To" > "Target": the empty.
   3. Lights shine down their local −Z, which is Track To's default ("Track Axis" "-Z", "Up" "Y"), so the light points at the empty straight away. The same works for the camera.
4. Judge in "Rendered" shading. EEVEE and Cycles respond differently; adjust "Power" per engine.

## 9. Camera setup

1. Navigate the viewport to the shot you want.
2. View > Align View > **"Align Active Camera to View"** (Ctrl⌥ Numpad 0) snaps the active camera there.
3. Fine-tune: View > Cameras > "Active Camera" (Numpad 0, or the gizmo camera icon). Then Sidebar > "View" > "View Lock" > **"Camera to View"** (or the gizmo's last button in camera view) and navigate normally. Turn it off when done.
4. Lens: select the camera, then Properties > Object Data (camera) > "Lens" > "Focal Length" (50 mm default; 85+ for portraits, 24–35 for wide). Depth of field: "Depth of Field" panel > "Focus on Object", "F-Stop".
5. Frame size: Properties > Output > "Format" > "Resolution X"/"Y", "%". A different camera: select it, then View > Cameras > "Set Active Object as Camera".

## 10. Render: EEVEE vs Cycles on Apple silicon

1. Properties > Render > "Render Engine":
   - **EEVEE** (default): real-time and fast. Turn on "Raytracing" for better reflections and GI; "Sampling" > "Render" samples (64).
   - **Cycles:** path tracing, more realistic, slower.
   - **Workbench:** viewport-style look.
2. **Cycles on the GPU (Metal)**, set once:
   1. Edit > Preferences > System > "Cycles Render Devices" > "Metal", and tick the GPU ("Apple M5 Pro (GPU - 16 cores)"). Apple silicon defaults to Metal here.
   2. Then, per file: Properties > Render > "Device" > **"GPU Compute"**. The default is "CPU", so most people forget this step.
3. Cycles render settings:
   - "Sampling" > "Render": "Noise Threshold" (0.01), "Max Samples" (4096 by default; 128–512 is plenty with denoising), "Time Limit".
   - "Denoise" on, "Denoiser" OpenImageDenoise, "Use GPU" (GPU-accelerated on Apple silicon since 4.1).
   - Keep the viewport "Max Samples" low (e.g. 64–128) on battery.
4. **The first Cycles GPU render after installing or updating compiles Metal kernels and can take a minute or more.** On this Mac a tiny test took about 110 s the first time and 0.8 s afterwards. Warn the user up front.
5. Render: Render > "Render Image" (fn+F12). A render window opens; in it, Image > "Save As..." to keep the picture. It isn't saved automatically.
6. Animation:
   1. Properties > Output > "Output": set a folder (the default "/tmp/" is easy to lose). Choose "Media Type" "Image" ("File Format" "PNG", one file per frame, safest) or "Video" ("Container" "MPEG-4", "Video Codec" "H.264").
   2. Render > "Render Animation".

## 11. Keyframe animation basics

1. Layout or Animation workspace, Object Mode, object selected.
2. Set the frame: the Timeline's current-frame field, or ←/→.
3. Pose the object, then press **I** over the viewport to key Location, Rotation, Scale and custom properties. Or hover a single field (e.g. "Location X") and press I. Keyed fields turn yellow; changed but unkeyed ones turn orange.
4. Go to a later frame, change the pose, press I again. Space plays and Esc stops.
5. Easing: the default interpolation is Bézier (ease in/out). To change it, in the Dope Sheet select keys > Key > "Interpolation Mode" (T over the Dope Sheet), e.g. "Linear" or "Constant".
6. Auto Keying: the record button in the Timeline header. Turn it off when done; it's a common accidental-change trap.
7. Range: the Timeline's "Start" and "End" (defaults 1–250).

## 12. Save and export (FBX / GLB)

1. Save the .blend: File > "Save" (⌘S). File > "Save Incremental" (⌥⌘S) saves a numbered copy (`scene.blend` → `scene1.blend`) and keeps working in it. Auto Save runs every 2 minutes (File > Recover > "Auto Save...").
2. Before exporting: apply scale and rotation (Object > Apply > "All Transforms"), check normals, decide whether to apply modifiers.
3. **glTF/GLB** (web, game engines): File > Export > "glTF 2.0 (.glb/.gltf)".
   - "Format": "glTF Binary (.glb)".
   - "Include" > "Limit to" > "Selected Objects" to export just the selection.
   - Mesh > "Apply Modifiers" (off by default).
   - Materials must be Principled BSDF-based to come through.
4. **FBX** (Unity, Unreal, other DCCs): File > Export > "FBX (.fbx)".
   - "Selected Objects"; "Object Types".
   - "Apply Scalings": "FBX All" for Unity.
   - "Forward" "-Z", "Up" "Y" (defaults).
   - "Apply Modifiers" (on).
   - To embed textures: "Path Mode" "Copy" plus the embed toggle.
5. Import back to check: File > Import > "glTF 2.0" or "FBX (.fbx)". The plain "FBX (.fbx)" entry is the native importer, the default since 5.0; "FBX (.fbx) (Legacy)" is the old one.
