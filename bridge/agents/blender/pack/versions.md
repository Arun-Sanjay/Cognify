# Version changes that affect instructions (4.0 → 5.2)

The user has **5.2.3 LTS** (released July 14, 2026; supported until July 2028). Sources: developer.blender.org release notes, plus the 5.2.3 build itself. "(check)" means not confirmed against a primary source.

## 4.0 (Nov 2023)

- Principled BSDF rebuilt. Sockets renamed: "Subsurface Weight", "Specular IOR Level", "Transmission Weight", "Coat Weight", "Sheen Weight", "Emission Color"; inputs grouped in subpanels.
- "AgX" replaced "Filmic" as the default "View Transform" in new files.
- Python: operators no longer take a context dict. Use `context.temp_override()`.

## 4.1 (Mar 2024)

- **The mesh "Auto Smooth" checkbox is gone.** Smoothing by angle is now a "Smooth by Angle" modifier/node group, plus Edit Mode > Edge > "Set Sharpness by Angle".
- **I no longer shows a keying-set menu.** It keys the channels set in Preferences > Animation > "Default Key Channels". K opens the keying menu.
- Cycles' OpenImageDenoise runs on the GPU on Apple silicon.

## 4.2 LTS (Jul 2024)

- **EEVEE rewritten ("EEVEE Next").**
  - Bloom was removed; use the Compositor's "Glare" node set to "Bloom".
  - Material "Blend Mode" became "Render Method" ("Dithered" / "Blended").
  - Material "Shadow Mode" moved to Object > Visibility > Ray Visibility > "Shadow".
  - "Screen-Space Refraction" became "Raytraced Transmission".
  - Light probes are "Volume", "Sphere", "Plane" (renamed from Grid, Cubemap, Planar in 4.1).
- Object > **"Shade Auto Smooth"** added; its modifier is pinned to the bottom of the stack.
- **Extensions platform.** Most formerly bundled add-ons (e.g. LoopTools) moved online: Edit > Preferences > "Get Extensions". Node Wrangler is still bundled.

## 4.3–4.5

- 4.3: UV "Minimum Stretch" (SLIM) unwrap method.
- 4.4: Slotted Actions (one Action can hold animation for several data-blocks). The Python Action API changed.
- 4.5 LTS: "Manifold" Boolean solver; experimental native FBX importer; last release with Intel Mac builds and Collada.

## 5.0 (Nov 2025)

- **Platform:** Intel Macs dropped. Collada (.dae) import/export removed.
- **UI:**
  - Workspace tabs are pills.
  - Menus stay open until you click ("Close Menu on Leave" restores the old behavior).
  - "Full Screen Area" became "Focus Mode".
  - The overlay "HDRI Preview" became "Reference Spheres".
- **Keys:**
  - Number keys for collection visibility moved from the 3D Viewport to the Outliner.
  - ↑/↓ jump to the previous/next keyframe.
  - Ctrl+←/→ is "Jump Time by Delta".
- **Animation editors** got a playback footer. In 5.2 the Timeline header has no "Keying" popover (4.x had one).
- **Modifiers:**
  - Add Modifier > Generate > "Array" is now a Geometry Nodes asset; the classic one is "Array (Legacy)".
  - Other new asset modifiers include "Scatter on Surface" and "Curve to Tube".
  - The Boolean "Fast" solver was renamed "Float".
  - Adaptive subdivision is no longer experimental.
- **Nodes:**
  - Materials and worlds always use nodes; there's no "Use Nodes" toggle.
  - The Compositor needs "New" to create a node group (the "Use Nodes" checkbox is gone).
  - Node editor Add menus were reordered; 5.2 shows "Input", "Output", "Shader", "Displacement", "Color", "Texture", "Utilities"…
- **Rendering:**
  - Render > Color Management > "Working Space" added.
  - Cycles volumes use null scattering by default (the old method is under "Biased").
  - EEVEE's engine id went back to `BLENDER_EEVEE`.
- **Import:** the native FBX importer is the default "FBX (.fbx)"; the Python one is "FBX (.fbx) (Legacy)".
- **Files:** .blend compression is on by default.
- **Python:**
  - `bgl` removed.
  - `scene.node_tree` removed (use `scene.compositing_node_group`).
  - `action.fcurves` removed (use channelbags).
  - `BLENDER_EEVEE_NEXT` became `BLENDER_EEVEE`.
  - `Material.use_nodes` and `World.use_nodes` deprecated (always True).
  - Boolean solver `'FAST'` became `'FLOAT'`.

## 5.1 (Mar 2026)

- Python 3.13.
- Preferences has a search field.
- Overlays got a "Text" subpanel ("General Info", "Statistics").
- Object > Apply transforms has "Corrective Flip Normals", on by default.
- Lights have no "Use Nodes" toggle; they always use nodes.

## 5.2 LTS (Jul 2026)

- **LoopTools built in:** Edit Mode > Mesh > Transform > "To Circle", "Flatten", "Space Edge Loops Evenly".
- **UI:**
  - Sidebar tabs always show, even with one tab.
  - Camera ortho-scale gizmo.
  - Mouse Button 4 frames the selection.
  - Outliner "Scroll to Active" on by default.
  - Resizing an area no longer drags aligned edges along (hold ⇧ to keep the old behavior).
- **EEVEE:** screen-space ray tracing overhaul. Older scenes may look a bit darker; there's a new "Backface" option under Raytracing > "Screen Tracing"; Fast GI "Far Thickness" removed.
- **Cycles:** "Texture Cache" (Render > Performance) for scenes with many textures.
- **UV:** Unwrap gained "Original Bounds".
- **Python:**
  - Geometry Nodes modifier inputs moved from `mod["Socket_2"]` to `mod.properties.inputs.Socket_2.value`. The old form raises `TypeError` (confirmed in 5.2.3).

## Reading old tutorials

- **2.7x** (pre-2019): a different UI. Ignore it.
- **2.8–3.x:** the layout matches. Translate: "Auto Smooth" → Shade Auto Smooth; legacy EEVEE settings (Bloom, Soft Shadows, Screen Space Reflections checkbox) → the 4.2+ equivalents.
- **Steam:** Blender updates itself. Older LTS branches are under Steam > Library > right-click Blender > Properties > Betas.
