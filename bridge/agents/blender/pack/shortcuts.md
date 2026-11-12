# Shortcuts on macOS (Blender 5.2, default "Blender" keymap, left-click select)

Generated from the installed 5.2.3 keymap data.

## Rules before any shortcut

- **Mouse-over rule:** keys go to the editor under the pointer. G over the Outliner does nothing useful; G over the viewport moves things.
- **Mode matters:** the same key does different things in Object Mode and Edit Mode, e.g. Ctrl+A is "Apply" in Object Mode and "Skin Resize" in Edit Mode.
- **⌥ Option = Alt.** Blender shows Mac symbols in menus.
- **⌘ works in place of Ctrl for almost everything.** Blender's macOS keymap copies every Ctrl shortcut to ⌘, except plain Ctrl+H, Ctrl+M, Ctrl+Space, Ctrl+W, Ctrl+`, Ctrl+. and Ctrl+Tab (and Ctrl+Alt+Q). macOS keeps those ⌘ keys (⌘H hides Blender, ⌘M minimizes, ⌘Space is Spotlight), so use the real Control key for them.
- **Snapping while dragging needs the real Ctrl.** Hold the left or right Control key; ⌘ doesn't snap.
- **Add-on shortcuts don't get ⌘ copies.** Node Wrangler's Ctrl+T needs the real Control key.
- **F-keys need fn** on a MacBook (fn+F3, fn+F12), unless macOS is set to "Use F1, F2, etc. keys as standard function keys" (System Settings > Keyboard > Keyboard Shortcuts > Function Keys).
- **The Mac delete key is Backspace.** It doesn't delete objects; use X (asks first) or fn+delete (forward Delete, no confirmation). Over a field, Backspace resets the value to its default.
- **Home = fn+←**, End = fn+→, Page Up/Down = fn+↑/↓.
- **Mission Control conflict:** Ctrl+←/→ and Ctrl+↑/↓ are Mission Control shortcuts in macOS. ⌘+←/→ also runs Blender's "Jump Time by Delta".

## Global

| Action | Keys | Menu |
|---|---|---|
| Menu Search (find any command) | fn+F3 | Edit > Menu Search... |
| Undo / Redo | ⌘Z / ⇧⌘Z | Edit |
| Adjust Last Operation | fn+F9 | Edit > Adjust Last Operation... |
| Repeat Last | ⇧R | Edit > Repeat Last |
| Save / Save As / Save Incremental | ⌘S / ⇧⌘S / ⌥⌘S | File |
| Open / Open Recent / New | ⌘O / ⇧⌘O / ⌘N | File |
| Preferences | ⌘, | Edit > Preferences... |
| Quit | ⌘Q | |
| Rename active item | fn+F2 | Edit > Rename Active Item... |
| Render image / animation | fn+F12 / ⌘fn+F12 | Render |
| Show/hide render window | fn+F11 | Render > View Render |
| Maximize area / Focus Mode | Ctrl+Space / Ctrl+⌥Space (real Control; Ctrl+Space can be taken by macOS input-source switching) | View > Area |
| Toolbar popup at pointer | ⇧Space | |
| Play / stop animation | Space / Esc | View > Play Animation |
| Quick Favorites | Q | |
| Context menu | right-click (two-finger click) | |

## Viewport navigation

| Action | Mouse | Trackpad (Multi-touch Gestures on) | No numpad / no MMB |
|---|---|---|---|
| Orbit | MMB drag | two-finger drag | drag the gizmo's axis ball; ⌥+drag with Emulate 3 Button Mouse |
| Pan | ⇧+MMB | ⇧ + two-finger drag | drag the gizmo's hand icon; ⇧⌥+drag (emulated) |
| Zoom | wheel, Ctrl+MMB | pinch, or ⌘/Ctrl + two-finger drag | drag the magnifier; ⌘= / ⌘−; Ctrl⌥+drag (emulated) |
| Frame selected | Numpad . | | View > Frame Selected, or the ` pie > "View Selected" |
| Frame all | Home (fn+←) | | View > Frame All |
| Front / Right / Top | Numpad 1 / 3 / 7 | | ` (backtick) pie, gizmo axis click, View > Viewpoint |
| Back / Left / Bottom | Ctrl+Numpad 1 / 3 / 7 | | same |
| Camera view | Numpad 0 | | gizmo camera icon, View > Cameras > Active Camera |
| Perspective/Orthographic | Numpad 5 | | gizmo grid icon |
| Local View (isolate) | Numpad / or / | **two-finger double tap (smart zoom) also toggles it** | View > Local View |
| Snap view to nearest axis | ⌥+MMB drag | | |
| Walk/Fly | ⇧` | | View > Navigation |

- **Emulate Numpad** (Edit > Preferences > Input > Keyboard) makes 0–9 on the number row act as numpad keys. In Edit Mode, 1/2/3 then change the view instead of the select mode; use the header icons for select mode.
- **Emulate 3 Button Mouse** (Input > Mouse; modifier "Alt" or "OS-Key"): ⌥+drag orbits, ⇧⌥+drag pans, Ctrl⌥+drag zooms. In Edit Mode, loop select moves to double-click (⇧+double-click extends, Ctrl+double-click selects a ring). Choose "OS-Key" to keep ⌥-click for loop select.
- **Orbit Around Selection** (Preferences > Navigation > "Orbit & Pan") makes orbiting less disorienting.

## Object Mode

| Action | Keys |
|---|---|
| Move / Rotate / Scale | G / R / S, then X, Y or Z to lock an axis (press twice for local), ⇧+axis to exclude that axis, type a number, then Return or click to confirm; Esc or right-click cancels |
| Precision / snap while dragging | hold ⇧ / hold Ctrl (real Control) |
| Clear location / rotation / scale | ⌥G / ⌥R / ⌥S |
| Add menu | ⇧A |
| Duplicate / linked duplicate | ⇧D / ⌥D |
| Delete | X (menu) or fn+delete |
| Join | ⌘J |
| Apply menu | ⌘A |
| Parent / clear parent | ⌘P / ⌥P |
| Hide / hide others / show all | H / ⇧H / ⌥H |
| Move to collection | M |
| Select all / none / invert | A / ⌥A (or double-tap A) / ⌘I |
| Box / circle select | B / C (or the toolbar tools) |
| Snap pie (cursor, selection) | ⇧S |
| 3D Cursor | ⇧ + right-click |
| Edit Mode toggle / Mode pie | Tab / Ctrl+Tab (real Control) |
| Shading pie / toggle X-Ray / toggle overlays | Z / ⌥Z / ⇧⌥Z |
| Pivot pie / Orientation pie | . / , |
| Snapping on/off | ⇧Tab |
| Proportional editing | O |
| Subdivision level 0–5 (adds Subdivision Surface) | ⌘0 – ⌘5 |
| Insert keyframe / keyframe menu / delete keyframe | I / K / ⌥I |

## Edit Mode (mesh)

| Action | Keys |
|---|---|
| Vertex / Edge / Face select | 1 / 2 / 3 (number row; ⇧ adds a mode) |
| Loop select / ring select | ⌥-click / Ctrl⌥-click (⌘⌥-click) |
| Shortest path | ⌘-click |
| Select linked (under pointer / all) | L / ⌘L |
| Select similar | ⇧G |
| Extrude / extrude menu | E / ⌥E |
| Inset faces | I |
| Loop cut and slide | ⌘R (or Ctrl+R) |
| Bevel edges / vertices | ⌘B / ⇧⌘B |
| Knife | K |
| Make edge/face | F |
| Merge menu / split menu | M / ⌥M |
| Separate / rip | P / V |
| Edge slide / vertex slide | G G / ⇧V |
| Shrink/Fatten / To Sphere | ⌥S / ⇧⌥S |
| Delete menu / dissolve | X / ⌘X |
| Recalculate normals outside / inside | ⇧N / ⇧⌘N |
| Normals menu | ⌥N |
| Vertex / Edge / Face menus | ⌘V / ⌘E / ⌘F |
| UV menu | U |
| Mesh symmetry while editing | Tool Settings bar (right): X / Y / Z toggles next to the mirror icon |

## Animation

| Action | Keys |
|---|---|
| Insert keyframe (Location, Rotation, Scale, Custom Properties by default) | I over the viewport; I over a field keys just that field |
| Keying set menu | K |
| Previous / next frame | ← / → |
| Previous / next keyframe | ↑ / ↓ (5.0+) |
| Start / end of range | ⇧← / ⇧→ |
| Jump by time delta | ⌘← / ⌘→ |
| Play / reverse | Space / ⇧⌘Space |

## Over any field

- Ctrl/⌘+C and ⌘+V copy and paste a value.
- Drag down across several fields to edit them together.
- Double-click a field to type; you can type expressions like `2*3` or `90`.
- Backspace resets to default.
- Hover and press I to keyframe, ⌥I to remove the key.
- ⌘C over a button copies its Python command.
