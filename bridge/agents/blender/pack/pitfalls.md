# Beginner traps (and the fix)

When "it doesn't work", check in this order: **pointer over the right editor → right mode → right things selected → nothing toggled by accident.** Then ⌘Z, or Edit > "Undo History".

## Wrong editor under the pointer

- Keys go to the editor under the pointer. Pressing G with the pointer over the Properties editor, or S over the Outliner, does nothing or something else.
- **Fix:** move the pointer over the 3D Viewport before the shortcut, or use the viewport's own menus.
- A field being typed into takes every key until Return or Esc. A "dead" viewport often means a field is still in edit.

## Wrong mode

- Object Mode moves whole objects; Edit Mode changes their mesh. "Add Modifier", materials and Apply work at object level; Extrude, Bevel (⌘B) and Loop Cut only exist in Edit Mode.
- **Workspace tabs switch mode:** Modeling and UV Editing go to Edit Mode, Sculpting to Sculpt Mode, Texture Paint to Texture Paint. Read the mode dropdown at the header's left.
- Edit Mode shows only the edited object's mesh editable. Others are gray-ish. To edit another object, Tab out, select it, Tab in.
- **Selected vs active:** the active object is light orange, other selected ones darker orange. Join, Parent and "Copy Modifiers to Selected" use the active one as the target.

## Unapplied scale

- Scaling in Object Mode only changes the object's Scale. The mesh keeps its real size.
- Bevels (tool and modifier) come out uneven, Solidify thickness stretches, UVs and textures distort, physics and exports behave oddly.
- **Fix:** Object > Apply > "Scale" (⌘A). Item > Transform > "Scale" should read 1.000.
- Negative scale (from mirroring with S X −1) turns the mesh inside out. Applying it flips normals back, because "Corrective Flip Normals" has been on by default since 5.1.

## Flipped or bad normals

- Symptoms: dark or black faces, faces that vanish with "Backface Culling", wrong Boolean results, holes in game engines.
- **Check:** Overlays > "Face Orientation". Blue faces point out, red point in.
- **Fix:** Edit Mode, A, Mesh > Normals > "Recalculate Outside" (⇧N); "Flip" for single faces.

## Origin in the wrong place

- The orange dot is the origin. Objects rotate and scale around it (with Pivot "Median Point" in Object Mode), Mirror mirrors across it, and exporters use it.
- **Fix:** Object > Set Origin > "Origin to Geometry" (center it) or "Origin to 3D Cursor". To put the origin on a vertex: Edit Mode, select the vertex, Object > Snap > "Cursor to Selected" (⇧S), Tab out, "Origin to 3D Cursor".
- New objects appear at the 3D Cursor. If they land somewhere odd, reset it with Object > Snap > "Cursor to World Origin" (⇧C also frames all).

## Doubled vertices and hidden geometry

- Extrude (E) or Duplicate (⇧D) then right-click or Esc **cancels the move but keeps the new geometry**, stacked exactly on the old. Bevels then fail, shading gets black seams and Booleans break.
- **Fix:** Edit Mode, A, then M > "By Distance" (Mesh > Clean Up > "Merge by Distance"). The report says how many vertices were removed.
- Overlays > "Statistics" shows vertex and face counts, which makes duplicates obvious.
- Hidden parts: H hides in Edit and Object Mode; ⌥H reveals.

## Accidental presses that look like bugs

- **Everything else vanished:** Local View. A trackpad two-finger double-tap (smart zoom) or / toggles it. Exit with / or View > "Local View" > "Toggle Local View".
- **One editor fills the window:** Ctrl+Space (Maximize Area) or Ctrl+⌥Space (Focus Mode). Press it again, or use the "Back to Previous" button at the top.
- **Toolbar or sidebar gone:** T or N over the viewport, or View > "Toolbar" / "Sidebar".
- **Neighbors move with the selection:** Proportional Editing is on (O; a circle shows during transforms). Turn it off in the header.
- **Things jump in steps:** snapping is on (⇧Tab, magnet icon in the header).
- **See-through objects:** X-Ray (⌥Z). **Everything is wireframe:** ⇧Z or the shading buttons.
- **Values keep changing when scrubbing:** Auto Keying (red record button in the Timeline) is on.
- **A field went back to its default:** the Mac delete key (Backspace) over a field resets it.
- **A Subdivision Surface modifier appeared:** ⌘1–⌘5 in Object Mode.
- **Delete does nothing:** the Mac delete key is Backspace. Use X, or fn+delete.
- **1/2/3 change the view in Edit Mode:** "Emulate Numpad" is on. Use the header's select-mode icons.
- **Shift+Tab opened Steam:** the Steam overlay's default hotkey is ⇧Tab. Disable the overlay for Blender in Steam if this happens (check whether it does on macOS).

## Shading: Auto Smooth changed

- Old tutorials say Object Data > Normals > "Auto Smooth". That checkbox was removed in 4.1.
- **Now:** Object > "Shade Auto Smooth". It adds a "Smooth by Angle" modifier, pinned last ("Angle" 30° by default). "Shade Smooth" and "Shade Flat" remove it again.
- Black streaks after Shade Smooth usually mean doubled vertices, flipped normals or n-gons. On low-poly objects plain Shade Smooth looks bulgy; use Shade Auto Smooth or add bevels.
- Exporters see modifier results only if they apply modifiers (FBX does by default; glTF's "Apply Modifiers" is off).

## Cycles on a laptop

- **"Device" defaults to "CPU"** even though Preferences picks Metal. Set Properties > Render > "Device" > "GPU Compute".
- **The first GPU render compiles Metal kernels** and can sit for a minute or more (about 110 s on this Mac, then under 1 s). It isn't frozen.
- **"Max Samples" defaults to 4096.** With "Denoise" on, 128–512 is usually enough; also set a "Time Limit".
- Viewport "Rendered" shading in Cycles keeps the GPU busy: hot and draining on battery. Preview in EEVEE or "Material Preview", and use View > View Regions > "Render Region..." (⌘B) to render a small area.
- Lower Output > "Format" > "%" (e.g. 50%) for test renders.
- Simplify (Render tab) caps subdivision and textures for quick checks.

## Renders and files

- **Rendered images aren't saved automatically.** In the render window: Image > "Save As...".
- Animation goes to "/tmp/" unless Output > "Output" is changed.
- **Pink/magenta surfaces** mean a missing image file. Use File > External Data > "Find Missing Files...", or "Pack Resources" before moving the .blend.
- **H only hides in the viewport.** The object still renders. Turn off its camera icon in the Outliner ("Disable in Renders").
- ⌥D (Duplicate Linked) shares the mesh, so editing one edits both. Object > Relations > "Make Single User" > "Object & Data" separates them.
