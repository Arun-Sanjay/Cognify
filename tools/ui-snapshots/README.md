# UI snapshots

Offscreen pictures of Cognify's SwiftUI views, to see a change without
`xcodebuild` (off limits: it can invalidate the app's permission grants) and
without opening anything on the screen.

```bash
MD=<swift-markdown .build folder> tools/ui-snapshots/run.sh <output-dir> [name-filter]
```

- Renders every registered case to `<output-dir>/<case>.png` at 2x and
  prints each path. A name filter renders only the cases whose name starts
  with it: `island-` for one area, `surface-guide` for a family of cases.
- Takes about 20 s, mostly compiling.
- Exits 1 if a case fails to render or two cases share a name.

## How it works

1. `xcrun metal` compiles `Cognify/EdgeGlow.metal` into a metallib in a
   throwaway build folder. The program finds it through
   `COGNIFY_SNAPSHOT_SHADER_LIBRARY`.
2. Xcode's `swiftc` builds one command-line program. It uses the app's
   language settings (Swift 5 mode, main-actor default isolation, the same
   upcoming features) and these sources:
   - every `Cognify/*.swift` except `CognifyApp.swift`, which holds the
     app's `@main`;
   - this folder's `*.swift` (the runner and shared helpers);
   - `Cases/*.swift`.
3. The program (`UISnapshotRunner.swift`) draws each case with SwiftUI's
   `ImageRenderer`: dark appearance, on its background, at the case's size.
   Nothing launches and no window opens.

The whole app links into the program as it is: no stubs and no file left out.
The app's singletons are created lazily, so nothing starts the bridge,
the microphone or an event tap unless a case calls it. Don't make a case
that does.

**swift-markdown.** `MarkdownMessageView` imports Markdown, so the program
links swift-markdown's object files.
- Set `MD` to the `.build` folder of a SwiftPM package that depends on
  swift-markdown: the same one the typecheck in AGENTS.md uses.
- Without `MD`, run.sh builds a throwaway package once, in
  `$TMPDIR/cognify-ui-snapshots-markdown`. That needs the network the
  first time (checked on 2026-11-13: it fetched, built and rendered).
- Both build layouts work: Swift Build's merged `Markdown.o` and the older
  per-target `Markdown.build/*.o`.

## Adding cases

There is one file per area, so several people can add cases at once
without touching each other's files.

| File | Area | Name prefix |
|---|---|---|
| `Cases/FoundationCases.swift` | tokens, shared components, the screen-edge glow | `foundation-` |
| `Cases/IslandCases.swift` | the notch island | `island-` |
| `Cases/WindowCases.swift` | the full window's screens with sample data: its shell and sidebar, Today, Learn, Map, Practice (the whole page, 1180 pt tall), a subject's page, the conversation | `window-` |
| `Cases/SurfaceCases.swift` | the pointer (flight, landing, colours, activity pill), the Quick Step Guide card, the lesson controls, the canvas palette, a material page, Settings' pieces | `surface-` |
| `Cases/PracticeCases.swift` | the practice card in every mode (practice, placement, review; typed maths and choices; hints, the worked solution, the mastery change) at the island's width and the window's; its variants (`practice-card-variants`: a worked example, a quick check, a one-try review, maths in choices); the same card with its maths drawn as real maths (`practice-card-real-maths`, only with `COGNIFY_SNAPSHOT_RENDERS_MATH=1`, which needs canvas-web/dist); the feedback panel, the Practice screen in each state (`practice-screen-*`) and review sessions (`practice-review-*`, including `practice-review-could-not-load`, a first fetch that failed) | `practice-` |
| `Cases/PlacementCases.swift` | track setup, the placement test (with a display formula, `placement-test-display-maths`, and maths in its choices, `placement-test-maths-choices`) and its result (with gaps but no break, `placement-result-gaps-without-breaks-tall`, and nothing missing, `placement-result-no-gaps-tall`), drawn over the window at 1040 × 700 and the smallest 760 × 520 (`-tall` cases show the whole column) | `placement-` |
| `Cases/LearnCases.swift` | Learn's start page (ready, Kannada with the Preview chips and the offer of more English, narrow, carry on, before placement, waiting), the offer of more English at each stage, the tutor session and its headers in every state, the summary (with and without the offer), the tutor's card in the window and the island, Today (new student, every hero state with the way back to the placement result, ready, caught up, busy, waiting, sample) and Progress | `learn-` |
| `Cases/MapCases.swift` | the knowledge map: overview, pointing, Reduce Motion, a cluster, a selected skill (narrow and wide), search, list, the honest states, and the real `graph/build/graph.json` (read-only, through a small converter) at default, narrow and wide widths | `map-` |
| `Cases/HabitsCases.swift` | the Today widget (small and medium, every state), the daily reminder's words, Settings' Reminders / Exam / Your data pieces, and Settings → Language in its states (`habits-settings-language`, `-states`, `-problems`) | `habits-` |
| `Cases/OnboardingCases.swift` | the welcome tour (Phase 8), every step and state: welcome; permissions missing or granted; the microphone test on the talk key (ready, held, heard, silent, a tap, without microphone access) and on the button (without Accessibility, recording, silent); the talk key at the start, held, answered or blocked; the sample lesson ready, running, finished, failed or without Screen Recording; the track step, track setup over the window; the placement offer in each case; the smallest window | `onboarding-` |

Each file has one function returning `[UISnapshotCase]`, and
`UISnapshotRegistry.allCases()` in `UISnapshotRunner.swift` calls each
file's function. A new file needs its function added there.

Screens and flows are drawn through their pure `…Content` views from
`LearningSampleData`, with their Sample badge. Learning flows are drawn with
`scrolls: false` (the column clipped as the scroll view shows it), and a
typed answer's maths field (a WKWebView) with `drawsAnswerFieldAsStandIn`, a
flat copy of the page's look; the field itself is checked in headless Chrome
by `cd canvas-web && npm run check:mathfield`.
A case is a name, a size in points and a view:

```swift
UISnapshotCase("island-mini-listening", size: CGSize(width: 420, height: 120), background: .islandBlack) {
    SomeView(state: .listening, fixedTime: 0.4)
}
```

- **Backgrounds:** `.window` (#0B0B0F, the default), `.islandBlack` or
  `.transparent`.
- **Room for glow:** the glow spreads about 47 pt past its shape
  (`CognifyDesign.Glow.bloomReach`), so leave room around it or it is clipped.
- **Plain values in, no coordinator:** build views from plain values.
  `CompanionCoordinator` starts the bridge and audio, so a view that needs
  it should be split into a pure view that takes values (snapshot that)
  and a thin wrapper that observes the coordinator.
- **Fixed moments:** animated components take `fixedTime:` (seconds), which
  draws that moment instead of running a `TimelineView`, so a case can show
  frames side by side. `reduceMotion: true` forces the Reduce Motion look.
- **The edge glow:** draw `ScreenEdgeGlowSurface(…, shaderLibrary:
  UISnapshotShaderLibraries.edgeGlow!)`. In the app the shader comes from
  the bundle's `default.metallib`; here there is no bundle.
- **Helpers in `UISnapshotSupport.swift`:**
  - `SnapshotLabeled` puts a caption under a frame;
  - `SnapshotSectionTitle` titles a row;
  - `SnapshotMockDesktop` and `SnapshotMockMenuBar` draw a 1512 × 982 pt
    MacBook screen with windows, the menu bar and the notch.

## What can't be snapshotted

`ImageRenderer` draws SwiftUI's own rendering. Some effects aren't drawn,
or aren't drawn as they look in the app. The `foundation-snapshot-limits`
case shows each one.

| Effect | What the PNG shows |
|---|---|
| Liquid Glass (`.glassEffect`, `GlassEffectContainer`, `glassControl`) | **nothing**: the view inside the glass disappears too, text included |
| Materials (`.ultraThinMaterial` and the others) | a flat grey fill, no blur |
| AppKit-backed controls (`TextField`, `Toggle`, `List`), and probably `NSViewRepresentable` views too (the canvas's `WKWebView`, `PDFView`, `NSVisualEffectView`) | a yellow box with a "prohibited" sign |
| `ScrollView` | **nothing**: its content disappears; snapshot what's inside it, without the scroll view |
| `Picker` (menu style), `Button` styles, `Text`, shapes, gradients, blur, `drawingGroup()` | drawn normally |
| Windows and panels: levels, click-through, Spaces, the island's hover and the glow's fades | not views, so not here at all; only the app shows them |
| Hover, focus and live animation | only the moment given by `fixedTime` |

The edge-glow **shader does render**. `ImageRenderer` runs SwiftUI
`colorEffect` shaders when the library is loaded from a file. So the
`foundation-edge-glow-*` cases show the real `EdgeGlow.metal` pixels, not a
CPU copy of its maths. Without the Metal toolchain, those cases show a note
instead.

**`.borderedProminent` and system accents.** Buttons drawn this way take
the accent from `.tint`. The app's AccentColor asset (Violet, #A56BFF)
isn't in this program, which has no asset catalog, so a case without
`.tint(CognifyDesign.Palette.accent)` draws them in system blue, although
the app draws them Violet. In the app, every hosting root with controls
(the window, Settings, the island, the floating guide, the live canvas's
toolbar, the material viewer) sets that tint too.
