//
//  SurfaceCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for Cognify's surfaces outside the island and the window
//  shell: the cursor companion (the pointer's flight, its landing, its
//  colours, the activity pill), the Quick Step Guide card (floating and in
//  the island), the lesson controls, the canvas tool palette, a cited
//  material's page, and pieces of Settings. Each case is
//  `UISnapshotCase("surface-<what>", size: …) { view }`; see README.md.
//
//  What can't be drawn here, and how these cases get round it:
//  - Liquid Glass draws nothing offscreen (not even what's on it), so the
//    canvas palette is drawn with `drawsGlassAsFlatStandIn`: flat fills where
//    the glass would be, to check the layout, the selection and the colours.
//    The glass itself, its morphs and the live canvas's toolbar only show in the app.
//  - ScrollViews draw nothing, so the guide card is drawn with
//    `drawsWithoutScrollViews` and the material page without its scroll view.
//  - Settings' Form, toggles and pickers are AppKit-backed, so the Settings
//    case shows its pieces (section titles, keycaps, permission rows, the fn
//    notice, the pointer colour picker) on a stand-in grouped section.
//  - Hover, focus and live animation: only the moment given.
//

import SwiftUI

func surfaceSnapshotCases() -> [UISnapshotCase] {
    [
        UISnapshotCase("surface-pointer-flight-arc", size: CGSize(width: 1100, height: 560)) { PointerFlightArcSheet() },
        UISnapshotCase("surface-pointer-flight-frames", size: CGSize(width: 1240, height: 600)) { PointerFlightFramesSheet() },
        UISnapshotCase("surface-pointer-landing-closeup", size: CGSize(width: 1240, height: 330)) { PointerLandingCloseupSheet() },
        UISnapshotCase("surface-pointer-reduce-motion", size: CGSize(width: 1240, height: 300)) { PointerReduceMotionSheet() },
        UISnapshotCase("surface-pointer-colors", size: CGSize(width: 1100, height: 420)) { PointerColorsSheet() },
        UISnapshotCase("surface-pointer-pill-states", size: CGSize(width: 1100, height: 560)) { PointerPillStatesSheet() },
        UISnapshotCase("surface-guide-card-floating", size: CGSize(width: 900, height: 640)) { GuideFloatingSheet() },
        UISnapshotCase("surface-guide-card-island", size: CGSize(width: 1240, height: 520), background: .islandBlack) { GuideIslandSheet() },
        UISnapshotCase("surface-lesson-controls", size: CGSize(width: 1000, height: 640)) { LessonControlsSheet() },
        UISnapshotCase("surface-canvas-palette", size: CGSize(width: 1100, height: 380)) { CanvasPaletteSheet() },
        UISnapshotCase("surface-material-page", size: CGSize(width: 900, height: 600)) { MaterialPageSheet() },
        UISnapshotCase("surface-settings-sample", size: CGSize(width: 620, height: 820)) { SettingsSampleSheet() },
    ]
}

// MARK: - Backdrops

/// A dark wallpaper, like the mock desktop's, to judge the pointer over.
private struct SurfaceDarkBackdrop: View {
    var body: some View {
        LinearGradient(
            colors: [Color(hex: 0x24304F), Color(hex: 0x3A2C52), Color(hex: 0x121624)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
}

/// A light document window: the hardest background for a pointer and a pill.
/// As big as it's given (the text is an overlay, clipped by the caller).
private struct SurfaceLightDocumentBackdrop: View {
    var body: some View {
        Color(hex: 0xF4F4F6)
            .overlay(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Chapter 4: Quadratic equations")
                        .font(.system(size: 17, weight: .semibold))
                    ForEach(0..<14, id: \.self) { _ in
                        Text("The roots of ax² + bx + c = 0 come from the discriminant, b² − 4ac.")
                            .font(.system(size: 13))
                            .fixedSize()
                    }
                }
                .foregroundStyle(Color.black.opacity(0.75))
                .padding(18)
            }
            .clipped()
    }
}

/// A frame with a caption, in a rounded panel.
private struct SurfacePanel<Content: View>: View {
    let caption: String
    let size: CGSize
    let content: Content

    init(_ caption: String, size: CGSize, @ViewBuilder content: () -> Content) {
        self.caption = caption
        self.size = size
        self.content = content()
    }

    var body: some View {
        SnapshotLabeled(caption) {
            content
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        }
    }
}

// MARK: - Pointer: the flight

/// One whole flight as an onion skin: the curve (dashed, drawn only here),
/// the pointer every 0.1 s of the flight, then landed with its label and halo.
private struct PointerFlightArcSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Pointer flight: 0.7 s ease-in-out on a quadratic Bézier, control point 20% sideways (dashed: the curve; ghosts every 0.1 s)")
            HStack(spacing: 20) {
                SurfacePanel("Cursor → target, left to right: the arc rises", size: CGSize(width: 520, height: 440)) {
                    onionSkin(from: CGPoint(x: 60, y: 380), to: CGPoint(x: 420, y: 150), label: "Export")
                }
                SurfacePanel("Walkthrough, right to left and down: still rises", size: CGSize(width: 520, height: 440)) {
                    onionSkin(from: CGPoint(x: 440, y: 90), to: CGPoint(x: 120, y: 330), label: "Sync")
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func onionSkin(from startPoint: CGPoint, to targetPoint: CGPoint, label: String) -> some View {
        let flight = CompanionPointerFlight(startPoint: startPoint, targetPoint: targetPoint)
        let ghostTimes: [Double] = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6]
        return ZStack(alignment: .topLeading) {
            SurfaceDarkBackdrop()
            Path { curvePath in
                curvePath.move(to: startPoint)
                curvePath.addQuadCurve(to: targetPoint, control: flight.controlPoint)
            }
            .stroke(Color.white.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
            Circle()
                .fill(Color.white.opacity(0.5))
                .frame(width: 5, height: 5)
                .position(flight.controlPoint)
            ForEach(ghostTimes, id: \.self) { ghostTime in
                CompanionPointerView(pointerColor: .violet)
                    .scaleEffect(flight.pointerScale(at: ghostTime), anchor: .topLeading)
                    .rotationEffect(.degrees(flight.leanDegrees(at: ghostTime)), anchor: .topLeading)
                    .offset(x: flight.tipPoint(at: ghostTime).x, y: flight.tipPoint(at: ghostTime).y)
                    .opacity(0.25 + 0.6 * ghostTime / 0.6)
            }
            CompanionPointerFlightView(flight: flight, elapsed: 2.0, time: 3.0, label: label, pointerColor: .violet, activityIndicator: EmptyView())
        }
    }
}

/// The same flight, frame by frame, through the landing.
private struct PointerFlightFramesSheet: View {
    private let frameTimes: [Double] = [0, 0.15, 0.3, 0.45, 0.6, 0.7, 0.8, 0.95, 1.2, 2.0]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Frame by frame (t = seconds since it set off; lands at 0.7 s, rings until 1.2 s, then the halo)")
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(220), spacing: 16), count: 5), spacing: 16) {
                ForEach(frameTimes, id: \.self) { frameTime in
                    SurfacePanel(String(format: "t = %.2f s", frameTime), size: CGSize(width: 220, height: 220)) {
                        ZStack(alignment: .topLeading) {
                            SurfaceDarkBackdrop()
                            CompanionPointerFlightView(
                                flight: CompanionPointerFlight(startPoint: CGPoint(x: 24, y: 196), targetPoint: CGPoint(x: 92, y: 92)),
                                elapsed: frameTime,
                                time: 3 + frameTime,
                                label: "Export",
                                pointerColor: .violet,
                                activityIndicator: EmptyView()
                            )
                        }
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The landing up close: the settle's pop at the tip and the two spectrum rings.
private struct PointerLandingCloseupSheet: View {
    private let timesSinceLanding: [Double] = [0, 0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 1.3]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Landing, 1.5× (time since the tip landed): spring settle + two spectrum ripple rings over 0.5 s, the second 0.15 s later")
            HStack(spacing: 12) {
                ForEach(timesSinceLanding, id: \.self) { sinceLanding in
                    SurfacePanel(String(format: "+%.2f s", sinceLanding), size: CGSize(width: 138, height: 230)) {
                        ZStack(alignment: .topLeading) {
                            SurfaceDarkBackdrop()
                            CompanionPointerFlightView(
                                flight: CompanionPointerFlight(startPoint: CGPoint(x: -300, y: 400), targetPoint: CGPoint(x: 46, y: 76)),
                                elapsed: CognifyDesign.Motion.pointerFlightDuration + sinceLanding,
                                time: 3 + sinceLanding,
                                label: "Export",
                                pointerColor: .violet,
                                activityIndicator: EmptyView()
                            )
                            .frame(width: 92, height: 153, alignment: .topLeading)
                            .scaleEffect(1.5, anchor: .topLeading)
                        }
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// Reduce Motion: no travel and no pop; it fades in at the target, and the
/// rings are one halo whose opacity pulses (1.6 s).
private struct PointerReduceMotionSheet: View {
    private let frameTimes: [Double] = [0, 0.1, 0.2, 0.7, 1.0, 1.8]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Reduce Motion: fades in where it points (the cursor was bottom left), no flight, no rings; the halo pulses")
            HStack(spacing: 16) {
                ForEach(frameTimes, id: \.self) { frameTime in
                    SurfacePanel(String(format: "t = %.2f s", frameTime), size: CGSize(width: 184, height: 200)) {
                        ZStack(alignment: .topLeading) {
                            SurfaceDarkBackdrop()
                            CompanionPointerFlightView(
                                flight: CompanionPointerFlight(startPoint: CGPoint(x: 20, y: 180), targetPoint: CGPoint(x: 60, y: 80), reduceMotion: true),
                                elapsed: frameTime,
                                time: frameTime,
                                label: "Export",
                                pointerColor: .violet,
                                activityIndicator: EmptyView()
                            )
                        }
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Pointer: colours and the pill

/// Each colour landed, with its label, over a dark wallpaper and a white
/// document (the label is solid ink, so it reads on both), and the Settings picker.
private struct PointerColorsSheet: View {
    @State private var pickerSelection = CompanionPointerColor.violet

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Pointer colours from the spectrum (Violet is the default), landed, on dark and on white")
            HStack(spacing: 14) {
                ForEach(CompanionPointerColor.allCases) { pointerColor in
                    VStack(spacing: 8) {
                        landedPointer(pointerColor, onLight: false)
                        landedPointer(pointerColor, onLight: true)
                        Text(pointerColor.displayName)
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    }
                }
            }
            HStack(spacing: 14) {
                Text("Settings › Companion › Pointer color")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                CompanionPointerColorPicker(selection: $pickerSelection)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func landedPointer(_ pointerColor: CompanionPointerColor, onLight: Bool) -> some View {
        ZStack(alignment: .topLeading) {
            if onLight { SurfaceLightDocumentBackdrop() } else { SurfaceDarkBackdrop() }
            CompanionPointerFlightView(
                flight: CompanionPointerFlight(startPoint: nil, targetPoint: CGPoint(x: 30, y: 40)),
                elapsed: 2.4,
                time: 2.4,
                label: "Software Update",
                pointerColor: pointerColor,
                activityIndicator: EmptyView()
            )
        }
        .frame(width: 196, height: 120)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

/// The pill beside the pointer in every state, with its glow, on dark and on white.
private struct PointerPillStatesSheet: View {
    private let pillContents: [(caption: String, content: CompanionActivityPill.Content)] = [
        ("listening (mic 0.65)", .listening(level: 0.65, words: "how do I turn on iCloud Drive sync on this Mac")),
        ("listening, before words", .listening(level: 0.3, words: "")),
        ("transcribing", .transcribing),
        ("thinking", .thinking),
        ("speaking (voice 0.7)", .speaking(level: 0.7)),
        ("notice", .notice(text: "Screenshot queued. It goes with your next message.", isProblem: false)),
        ("problem", .notice(text: "MacBook Pro Microphone is silent. Check it in Settings.", isProblem: true)),
    ]

    /// Every row is this tall in all three columns, so a caption lines up
    /// with its pills (the notices take two lines).
    private static let rowHeight: CGFloat = 60
    private static let columnVerticalPadding: CGFloat = 26

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("The pill beside the cursor: solid ink, the state's glow on its edge (t = 1.0 s)")
            HStack(alignment: .top, spacing: 20) {
                // The captions on the window's ink, off both backdrops (on the
                // light document they ran into its text).
                captionColumn
                pillColumn(onLight: false)
                pillColumn(onLight: true)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var captionColumn: some View {
        VStack(alignment: .trailing, spacing: 0) {
            ForEach(Array(pillContents.enumerated()), id: \.offset) { _, shownPill in
                Text(shownPill.caption)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .frame(height: Self.rowHeight)
            }
        }
        .padding(.vertical, Self.columnVerticalPadding)
        .frame(width: 150, alignment: .trailing)
    }

    private func pillColumn(onLight: Bool) -> some View {
        ZStack(alignment: .topLeading) {
            if onLight { SurfaceLightDocumentBackdrop() } else { SurfaceDarkBackdrop() }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(pillContents.enumerated()), id: \.offset) { _, shownPill in
                    HStack(alignment: .center, spacing: 6) {
                        CompanionPointerView(pointerColor: .violet, size: CGSize(width: 14, height: 16))
                        CompanionActivityPill(content: shownPill.content, fixedTime: 1.0)
                            .fixedSize()
                    }
                    .frame(height: Self.rowHeight)
                }
            }
            .padding(.horizontal, 30)
            .padding(.vertical, Self.columnVerticalPadding)
        }
        .frame(width: 431, height: 2 * Self.columnVerticalPadding + CGFloat(pillContents.count) * Self.rowHeight)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

// MARK: - Quick Step Guide

private enum SampleGuides {
    static func step(_ stepID: String, _ text: String, target: String? = nil, done: Bool = false) -> GuideStep {
        GuideStep(id: stepID, text: text, target: target, done: done, changedBy: "claude", changedAt: "2026-11-13T09:41:00Z")
    }

    static let iCloudSync = QuickStepGuide(
        id: "sample-guide",
        title: "Turn on iCloud Drive sync",
        createdAt: "2026-11-13T09:41:00Z",
        updatedAt: "2026-11-13T09:42:00Z",
        steps: [
            step("s1", "Open System Settings from the Apple menu", done: true),
            step("s2", "Click your name at the top of the sidebar", target: "Apple Account", done: true),
            step("s3", "Choose iCloud, then iCloud Drive", target: "iCloud"),
            step("s4", "Turn on Sync this Mac", target: "Sync this Mac"),
            step("s5", "Wait for the first sync to finish before closing the lid; it can take a while with a big Desktop folder"),
        ]
    )

    static let finished = QuickStepGuide(
        id: "sample-guide-finished",
        title: "Export the timeline as ProRes",
        createdAt: "2026-11-13T09:41:00Z",
        updatedAt: "2026-11-13T09:50:00Z",
        steps: [
            step("s1", "Open File › Share › Master File", done: true),
            step("s2", "Set Format to Video and Audio", done: true),
            step("s3", "Pick Apple ProRes 422 HQ", done: true),
        ]
    )

    /// s4 was just changed by Claude, s3's question was answered, s4's target is being looked for.
    static let liveState = QuickStepGuideCardState(
        recentlyChangedStepIDs: ["s4"],
        stepBeingLocatedID: "s4",
        answersByStepID: ["s3": GuideStepAnswer(text: "It's the second item under **Saved to iCloud**, just below Photos.", isFinished: true)]
    )
}

private func sampleGuideCard(_ guide: QuickStepGuide, style: QuickStepGuideCard.Style, state: QuickStepGuideCardState = QuickStepGuideCardState()) -> some View {
    QuickStepGuideCardContent(
        guide: guide,
        style: style,
        state: state,
        actions: .inert,
        onDetach: style == .floating ? nil : { _ in },
        drawsForSnapshot: true
    ) { _, _ in EmptyView() }
}

/// The floating guide over a light app window, as it floats over the user's app.
private struct GuideFloatingSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Floating guide: solid ink card over the user's app (current step lit, Claude's change in Indigo, an answer, a target being looked for)")
            HStack(alignment: .top, spacing: 24) {
                ZStack(alignment: .topTrailing) {
                    SurfaceLightDocumentBackdrop()
                    sampleGuideCard(SampleGuides.iCloudSync, style: .floating, state: SampleGuides.liveState)
                        .padding(.vertical, 4)
                        .frame(width: 320)
                        .floatingGuideCardSurface()
                        .padding(20)
                }
                .frame(width: 440, height: 560)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                ZStack(alignment: .topLeading) {
                    SurfaceDarkBackdrop()
                    sampleGuideCard(SampleGuides.finished, style: .floating)
                        .padding(.vertical, 4)
                        .frame(width: 320)
                        .floatingGuideCardSurface()
                        .padding(20)
                }
                .frame(width: 380, height: 260)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The guide in the island: compact (above the chats), reveal (a new guide), sidebar (expanded).
private struct GuideIslandSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("In the island: compact, reveal and the expanded sidebar (on the island's black)")
            HStack(alignment: .top, spacing: 24) {
                VStack(alignment: .leading, spacing: 18) {
                    SnapshotLabeled("compact, 416 pt (fixed height from compactHeight)") {
                        sampleGuideCard(SampleGuides.iCloudSync, style: .compact)
                            .frame(width: 416, height: QuickStepGuideCard.compactHeight(stepCount: SampleGuides.iCloudSync.steps.count))
                    }
                    SnapshotLabeled("compact, all done") {
                        sampleGuideCard(SampleGuides.finished, style: .compact)
                            .frame(width: 416, height: QuickStepGuideCard.compactHeight(stepCount: SampleGuides.finished.steps.count))
                    }
                }
                SnapshotLabeled("reveal (no header buttons)") {
                    sampleGuideCard(SampleGuides.iCloudSync, style: .reveal)
                        .frame(width: 416, height: QuickStepGuideCard.compactHeight(stepCount: SampleGuides.iCloudSync.steps.count, maximumVisibleSteps: QuickStepGuideCard.revealMaximumVisibleSteps))
                }
                SnapshotLabeled("sidebar, 256 pt") {
                    sampleGuideCard(SampleGuides.iCloudSync, style: .sidebar, state: SampleGuides.liveState)
                        .frame(width: 256)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Lesson Controls

private enum SampleLessons {
    static let lesson = Lesson(
        formatVersion: 1,
        lessonId: "sample-lesson",
        projectId: "sample-project",
        folderName: "003 TCP congestion control",
        title: "TCP congestion control",
        taskType: .explain,
        request: "Teach me congestion control",
        focus: nil,
        summary: "",
        createdAt: "2026-11-13T09:00:00Z",
        preparedAt: "2026-11-13T09:03:00Z",
        units: [
            .concept(ConceptUnit(unitId: "u1", title: "Why networks congest", sources: [], narration: "")),
            .concept(ConceptUnit(unitId: "u2", title: "The congestion window", sources: [], narration: "")),
            .concept(ConceptUnit(unitId: "u3", title: "Slow start", sources: [], narration: "")),
            .check(CheckUnit(unitId: "u4", title: "Check: slow start", sources: [], questions: [])),
            .concept(ConceptUnit(unitId: "u5", title: "Congestion avoidance", sources: [], narration: "")),
            .concept(ConceptUnit(unitId: "u6", title: "Fast retransmit", sources: [], narration: "")),
            .check(CheckUnit(unitId: "u7", title: "Check: the whole picture", sources: [], questions: [])),
        ]
    )

    static func progress(unitIndex: Int, state: LessonPlaybackState, attempts: Int = 0) -> LessonProgress {
        LessonProgress(
            formatVersion: 1,
            projectId: "sample-project",
            lessonId: "sample-lesson",
            lessonFolderName: "003 TCP congestion control",
            lessonTitle: "TCP congestion control",
            unitCount: 7,
            currentUnitIndex: unitIndex,
            currentQuestionIndex: 0,
            attemptsOnCurrentQuestion: attempts,
            state: state,
            heardCharacterCount: 0,
            completedUnitIds: Array(["u1", "u2", "u3", "u4", "u5", "u6", "u7"].prefix(unitIndex)),
            startedAt: "2026-11-13T09:10:00Z",
            updatedAt: "2026-11-13T09:20:00Z"
        )
    }
}

private struct LessonControlsSheet: View {
    private let windowStates: [(caption: String, progress: LessonProgress)] = [
        ("presenting", SampleLessons.progress(unitIndex: 2, state: .presenting)),
        ("paused", SampleLessons.progress(unitIndex: 2, state: .paused)),
        ("your turn (Indigo)", SampleLessons.progress(unitIndex: 3, state: .waitingForAnswer)),
        ("a retry (Amber)", SampleLessons.progress(unitIndex: 3, state: .waitingForAnswer, attempts: 1)),
        ("finished (Mint)", SampleLessons.progress(unitIndex: 6, state: .finished)),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Lesson controls: window (surface-2 card) and island (surface-1, on black)")
            HStack(alignment: .top, spacing: 24) {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(windowStates.enumerated()), id: \.offset) { _, shownState in
                        SnapshotLabeled(shownState.caption) {
                            LessonControlsBar(progress: shownState.progress, lesson: SampleLessons.lesson, style: .window, onAction: { _, _ in })
                                .frame(width: 520)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 12) {
                    SnapshotLabeled("island, presenting") {
                        LessonControlsBar(progress: SampleLessons.progress(unitIndex: 2, state: .presenting), lesson: SampleLessons.lesson, style: .island, onAction: { _, _ in })
                            .frame(width: 400)
                    }
                    SnapshotLabeled("island, your turn") {
                        LessonControlsBar(progress: SampleLessons.progress(unitIndex: 3, state: .waitingForAnswer), lesson: SampleLessons.lesson, style: .island, onAction: { _, _ in })
                            .frame(width: 400)
                    }
                }
                .padding(16)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(CognifyDesign.Palette.notchBlack))
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Canvas Palette

private struct CanvasPaletteSheet: View {
    private let inertActions = CanvasToolPaletteActions(
        selectTool: { _ in }, selectStrokeColor: { _ in }, undo: {}, redo: {}, fitDrawing: {},
        sendToObsidian: {}, clear: { _ in }, close: {}
    )

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Canvas tool palette. GLASS DRAWN FLAT: ImageRenderer can't draw Liquid Glass; in the app each capsule is glass in one GlassEffectContainer(spacing: 12)")
            row("select: no pen colours (they morph back into the tools; their slot keeps its width, so nothing moves)", toolName: "selection", colorHex: "#1e1e1e", isCompact: false)
            row("pen: the colours flow out to the left of the tools; red in use; tools, history and close stay put", toolName: "freedraw", colorHex: "#e03131", isCompact: false)
            row("island (compact): no colours, box selected", toolName: "rectangle", colorHex: "#1e1e1e", isCompact: true)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func row(_ caption: String, toolName: String, colorHex: String, isCompact: Bool) -> some View {
        SnapshotLabeled(caption) {
            HStack(spacing: 8) {
                CanvasTitleLabel(title: "DNS resolution", isScreenshot: false, maximumWidth: isCompact ? 120 : 220)
                Spacer(minLength: 4)
                CanvasToolPalette(
                    activeToolName: toolName,
                    selectedStrokeColorHex: colorHex,
                    isDarkBoard: true,
                    offersColors: !isCompact,
                    actions: inertActions,
                    drawsGlassAsFlatStandIn: true
                )
            }
            .frame(width: isCompact ? 560 : 900, height: CanvasToolPalette.height)
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(CognifyDesign.Palette.windowBackground))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        }
    }
}

// MARK: - Material Viewer

private struct MaterialPageSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("A cited slide shown as text (what Claude read), and a missing file")
            HStack(alignment: .top, spacing: 24) {
                MaterialPageTextContent(
                    page: MaterialPage(
                        number: 12,
                        label: "slide 12",
                        text: "Slow start\n\nThe sender begins with a congestion window of one segment and doubles it every round trip, until it reaches the slow-start threshold or a loss is detected.\n\nSpeaker notes: draw the window doubling as a staircase."
                    ),
                    materialKind: .slides,
                    pageCount: 40
                )
                .frame(width: 520)
                MaterialViewerMessage(
                    systemImageName: "questionmark.folder",
                    title: "The file isn't there any more",
                    detail: "It was at ~/Documents/Cognify/projects/Networks/materials/Lecture 7.pdf. Add it to the subject again to cite it."
                )
                .frame(width: 300)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Settings

/// Settings' pieces on a stand-in grouped section (the real Form is AppKit
/// and can't be drawn offscreen).
private struct SettingsSampleSheet: View {
    @State private var pointerColor = CompanionPointerColor.violet

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Settings, its pieces: the Form, toggles and pickers are AppKit and don't draw offscreen")
            standInSection("Companion") {
                standInRow("Pointer color") { CompanionPointerColorPicker(selection: $pointerColor) }
            }
            standInSection("Shortcuts") {
                SettingsNoticeBanner(
                    meaning: .almost,
                    title: "macOS also uses the fn key",
                    detail: "“Press 🌐 key to” is set to Show Emoji & Symbols in Keyboard settings, so pressing fn also opens Emoji & Symbols. Set it to Do Nothing so fn only talks to Cognify.",
                    buttonTitle: "Open Keyboard Settings…",
                    buttonAction: {}
                )
                standInRow("Talk") { SettingsKeycap("Hold fn") }
                standInRow("Hear a spoken guide's next steps") { SettingsKeycap("Tap fn") }
                standInRow("Attach a screenshot to your next message") { SettingsKeycap("fn S") }
                standInRow("Close the island") { SettingsKeycap("esc") }
            }
            standInSection("Permissions") {
                SettingsPermissionRow(title: "Microphone", detail: "To hear you while you hold fn", isGranted: true, grantAction: {})
                SettingsPermissionRow(title: "Accessibility", detail: "To notice fn from any app", isGranted: true, grantAction: {})
                SettingsPermissionRow(title: "Screen Recording", detail: "For screenshots (reopen Cognify after granting)", isGranted: false, grantAction: {})
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .tint(CognifyDesign.Palette.accent)
    }

    private func standInSection<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SettingsSectionHeader(title)
                .padding(.leading, 10)
            VStack(alignment: .leading, spacing: 12) {
                rows()
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            // About what the grouped form's section looks like on the window's ink.
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.white.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        }
    }

    private func standInRow<Trailing: View>(_ title: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack {
            Text(title)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            Spacer()
            trailing()
        }
    }
}
