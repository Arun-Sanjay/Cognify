# Scripting Blender 5.2 with bpy

For when Cognify acts inside Blender through its add-on. Every example below ran headless on the user's Blender 5.2.3 (`--factory-startup -b`). Anything marked "UI only" needs a real window and wasn't run.

## The three entry points

- **`bpy.data`**: every data-block in the file (`objects`, `meshes`, `materials`, `lights`, `cameras`, `collections`, `images`, `node_groups`, `actions`). Create with `.new()`, delete with `.remove()`. **Prefer this.** It works in any context and doesn't depend on selection or the pointer.
- **`bpy.context`**: the current state: `scene`, `view_layer`, `collection`, `active_object`, `selected_objects`, `mode` (e.g. `'OBJECT'`, `'EDIT_MESH'`), `window`, `area`. Mostly read-only; change selection through objects (below).
- **`bpy.ops`**: the UI's operators, the same commands as the menus. They only run in a suitable context: wrong mode, no active object or no 3D View gives `RuntimeError: Operator bpy.ops.X.poll() failed, context is incorrect`. Use them when there's no data-API equivalent (apply modifier, UV unwrap, export, Shade Auto Smooth).

## Context rules

- **Overrides:** `with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj], selected_editable_objects=[obj]): bpy.ops...`. The old dict argument (`bpy.ops.x({'object': o})`) was removed in 4.0 and now raises `ValueError`.
- **View-dependent operators** (`view3d.*`, `screen.*`, many `mesh.*` tools) need `window`, `area` and `region` (UI only):

```python
def view3d_override():
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == 'VIEW_3D':
                region = next(r for r in area.regions if r.type == 'WINDOW')
                return {"window": window, "area": area, "region": region}
    return None

with bpy.context.temp_override(**view3d_override()):
    bpy.ops.view3d.view_all()
```

- **Threads:** bpy is not thread-safe. Code arriving on the add-on's socket thread must run on the main thread: queue it and drain the queue from `bpy.app.timers.register(callback)`.
- **Undo:** direct data changes don't create undo steps. After a scripted change, call `bpy.ops.ed.undo_push(message="Cognify: bevel cube")` so ⌘Z undoes it as one step.
- **References go stale** after undo, redo, file load or deleting data. Keep names, and look them up again (`bpy.data.objects.get(name)`).
- **Names can change:** creating "Cube" when one exists gives "Cube.001". Always use the returned object, never assume the name.

## Selection, active object, modes

```python
for o in bpy.context.view_layer.objects:
    o.select_set(False)
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
```

- `bpy.ops.object.mode_set(mode='EDIT')` / `'OBJECT'` needs an active object (use an override if unsure).
- **Edit Mode data isn't in `obj.data` until synced.** In Edit Mode, use `bm = bmesh.from_edit_mesh(mesh)`, then `bmesh.update_edit_mesh(mesh)`. Before reading `mesh.vertices`, call `obj.update_from_editmode()` or leave Edit Mode. (Tested: a cube read 8 vertices after an inset until synced, then 12.)
- In Object Mode, use `bm = bmesh.new(); bm.from_mesh(mesh) … bm.to_mesh(mesh); bm.free()`.

## Modifiers

`obj.modifiers.new(name="Bevel", type='BEVEL')` returns the modifier. Common type strings and properties:

| UI name | type | key properties |
|---|---|---|
| Subdivision Surface | `'SUBSURF'` | `levels` (viewport), `render_levels`, `subdivision_type` (`'CATMULL_CLARK'`/`'SIMPLE'`) |
| Bevel | `'BEVEL'` | `width`, `segments`, `limit_method` (`'NONE'`,`'ANGLE'`,`'WEIGHT'`,`'VGROUP'`), `angle_limit` (radians), `affect` |
| Mirror | `'MIRROR'` | `use_axis` (3 bools), `use_bisect_axis`, `use_clip`, `use_mirror_merge`, `mirror_object` |
| Array (Legacy) | `'ARRAY'` | `count`, `fit_type`, `use_relative_offset`, `relative_offset_displace`, `use_constant_offset`, `constant_offset_displace`, `use_merge_vertices` |
| Solidify | `'SOLIDIFY'` | `thickness`, `offset` (−1 default), `use_even_offset`, `solidify_mode` (`'EXTRUDE'` = Simple) |
| Boolean | `'BOOLEAN'` | `object`, `operation` (`'DIFFERENCE'`,`'UNION'`,`'INTERSECT'`), `solver` (`'EXACT'` default, `'FLOAT'`, `'MANIFOLD'`), `operand_type` |
| Geometry Nodes | `'NODES'` | `node_group`; inputs via `mod.properties.inputs.<identifier>.value` (5.2) |

- Others: `'WELD'`, `'TRIANGULATE'`, `'DECIMATE'`, `'REMESH'`, `'SHRINKWRAP'`, `'DISPLACE'`, `'SMOOTH'`, `'WEIGHTED_NORMAL'`, `'WIREFRAME'`, `'SKIN'`, `'SCREW'`.
- `'ARRAY'` is the **legacy** Array. The UI's new "Array" is a Geometry Nodes asset.
- Remove: `obj.modifiers.remove(mod)`.
- Apply: `with bpy.context.temp_override(object=obj, active_object=obj): bpy.ops.object.modifier_apply(modifier=mod.name)`.
- Reorder: `bpy.ops.object.modifier_move_to_index(modifier=name, index=i)` (same override).
- Evaluated result without applying: `obj.evaluated_get(bpy.context.evaluated_depsgraph_get())`, then `bpy.data.meshes.new_from_object(eval_obj)`.

## Example 1: cube, bevel, subdivision, smooth

```python
import bpy, bmesh, math

mesh = bpy.data.meshes.new("Block")
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=2.0)
bm.to_mesh(mesh)
bm.free()
obj = bpy.data.objects.new("Block", mesh)
bpy.context.collection.objects.link(obj)
obj.location = (3, 0, 1)

bevel = obj.modifiers.new(name="Bevel", type='BEVEL')
bevel.width = 0.1
bevel.segments = 3
bevel.limit_method = 'ANGLE'
subsurf = obj.modifiers.new(name="Subdivision", type='SUBSURF')
subsurf.levels = 2
subsurf.render_levels = 2
mesh.shade_smooth()            # Mesh.shade_smooth() / shade_flat() exist since 4.1

# Shade Auto Smooth = operator (adds the "Smooth by Angle" Geometry Nodes modifier)
with bpy.context.temp_override(object=obj, active_object=obj,
                               selected_objects=[obj], selected_editable_objects=[obj]):
    bpy.ops.object.shade_auto_smooth(angle=math.radians(30))
smooth = obj.modifiers["Smooth by Angle"]
smooth.properties.inputs.Input_1.value = math.radians(40)   # "Angle" input (5.2 API)
```

The operator version also works: `bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 3, 1))`, then `obj = bpy.context.active_object`.

## Example 2: material with Principled BSDF and a texture

```python
mat = bpy.data.materials.new("Orange Plastic")      # node tree is created automatically in 5.x
nodes, links = mat.node_tree.nodes, mat.node_tree.links
bsdf = nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.9, 0.35, 0.05, 1.0)
bsdf.inputs["Roughness"].default_value = 0.35
bsdf.inputs["Coat Weight"].default_value = 0.2
tex = nodes.new("ShaderNodeTexImage")
tex.location = (-400, 300)
# tex.image = bpy.data.images.load("/path/to/albedo.png")
links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
obj.data.materials.append(mat)
```

- Socket names are the 4.0+ ones: "Base Color", "Metallic", "Roughness", "IOR", "Alpha", "Normal", "Subsurface Weight", "Specular IOR Level", "Transmission Weight", "Coat Weight", "Sheen Weight", "Emission Color", "Emission Strength". `inputs["Specular"]` raises `KeyError`.
- Don't set `mat.use_nodes`: it's deprecated in 5.0 and always True.

## Example 3: apply scale

```python
obj.scale = (2, 1, 0.5)
with bpy.context.temp_override(active_object=obj, object=obj,
                               selected_objects=[obj], selected_editable_objects=[obj]):
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

# Data-API alternative (no context needed):
from mathutils import Matrix
obj.data.transform(Matrix.Diagonal(obj.scale).to_4x4())
obj.scale = (1, 1, 1)
```

## Example 4: three-point lights and a camera aimed at a target

```python
scene = bpy.context.scene
target = bpy.data.objects.new("Light Target", None)
scene.collection.objects.link(target)
target.location = (0, 0, 1)

def add_area_light(name, power, location, size):
    data = bpy.data.lights.new(name, type='AREA')   # 'POINT', 'SUN', 'SPOT', 'AREA'
    data.energy = power                              # watts ("Power")
    data.size = size
    light = bpy.data.objects.new(name, data)
    scene.collection.objects.link(light)
    light.location = location
    aim = light.constraints.new(type='TRACK_TO')
    aim.target = target                              # defaults: -Z track, Y up
    return light

add_area_light("Key", 1000, (4, -4, 5), 2)
add_area_light("Fill", 300, (-5, -3, 3), 4)
add_area_light("Rim", 600, (0, 5, 5), 1)

cam = bpy.data.objects.new("Shot Camera", bpy.data.cameras.new("Shot Camera"))
cam.data.lens = 50
scene.collection.objects.link(cam)
cam.location = (7, -7, 4)
cam.constraints.new(type='TRACK_TO').target = target
scene.camera = cam
```

## Example 5: keyframes (5.x action API)

```python
from bpy_extras import anim_utils
scene.frame_start, scene.frame_end = 1, 48
obj.location = (3, 0, 1); obj.keyframe_insert(data_path="location", frame=1)
obj.location = (3, 0, 4); obj.keyframe_insert(data_path="location", frame=24)
obj.rotation_euler[2] = math.radians(90)
obj.keyframe_insert(data_path="rotation_euler", index=2, frame=48)

anim = obj.animation_data
channelbag = anim_utils.action_get_channelbag_for_slot(anim.action, anim.action_slot)
for fcurve in channelbag.fcurves:            # action.fcurves was removed in 5.0
    for key in fcurve.keyframe_points:
        key.interpolation = 'LINEAR'
```

## Example 6: render with Cycles on Metal, save, export

```python
import os
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for device in prefs.devices:
    device.use = (device.type == 'METAL')    # "Apple M5 Pro (GPU - 16 cores)"
scene.render.engine = 'CYCLES'               # or 'BLENDER_EEVEE', 'BLENDER_WORKBENCH'
scene.cycles.device = 'GPU'                  # default is 'CPU'
scene.cycles.samples = 256                   # default 4096
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 50
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = os.path.expanduser("~/Desktop/render.png")
bpy.ops.render.render(write_still=True)      # blocks; first Metal render compiles kernels (~2 min)

bpy.ops.wm.save_as_mainfile(filepath=os.path.expanduser("~/Desktop/scene.blend"))
obj.select_set(True); bpy.context.view_layer.objects.active = obj
bpy.ops.export_scene.gltf(filepath=os.path.expanduser("~/Desktop/block.glb"),
                          export_format='GLB', use_selection=True, export_apply=True)
bpy.ops.export_scene.fbx(filepath=os.path.expanduser("~/Desktop/block.fbx"),
                         use_selection=True, apply_scale_options='FBX_SCALE_ALL')
```

- In the UI, `bpy.ops.render.render('INVOKE_DEFAULT')` renders in the render window without freezing the interface (UI only).
- `bpy.data.filepath` is `""` for an unsaved file. `bpy.data.is_dirty` tells you about unsaved changes. Use `bpy.path.abspath("//tex.png")` for paths relative to the file.
- Other operators: `uv.smart_project(angle_limit=math.radians(66), island_margin=0.02)` and `uv.unwrap(method='CONFORMAL')` (5.2 default; also `'ANGLE_BASED'`, `'MINIMUM_STRETCH'`), both in Edit Mode with faces selected. `uv.unwrap` on a closed mesh without seams fails ("Unwrap failed to solve… edge seams may need to be added"); mark seams first (`mesh.mark_seam()` on selected edges) or use `smart_project`. Also: `object.origin_set(type='ORIGIN_GEOMETRY')`; `mesh.remove_doubles(threshold=0.0001)`; `mesh.normals_make_consistent(inside=False)`.

## Old snippets that break in 5.x (all confirmed on 5.2.3)

- `render.engine = 'BLENDER_EEVEE_NEXT'` → `TypeError`. Use `'BLENDER_EEVEE'`.
- `mesh.use_auto_smooth`, `auto_smooth_angle`, `calc_normals_split()` → removed in 4.1. Use Shade Auto Smooth, `mesh.set_sharp_from_angle(angle=…)` or `mesh.corner_normals`.
- Boolean `solver = 'FAST'` → `TypeError`. Use `'FLOAT'`.
- `action.fcurves`, `action.groups` → removed. Use channelbags (Example 5).
- `scene.node_tree` (compositor) → removed. Use `scene.compositing_node_group`.
- `mod["Socket_2"] = …` on a Geometry Nodes modifier → `TypeError` in 5.2. Use `mod.properties.inputs.Socket_2.value`.
- Principled `inputs["Specular"]`, `"Subsurface"`, `"Transmission"`, `"Emission"`, `"Clearcoat"` → `KeyError`. Use the 4.0 names.
- `bgl` → removed in 5.0. Use the `gpu` module.
- `bpy.ops.foo({'object': o})` → `ValueError`. Use `temp_override`.
