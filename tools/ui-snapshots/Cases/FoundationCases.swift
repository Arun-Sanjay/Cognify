//
//  FoundationCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for the design foundation: tokens (DesignSystem.swift),
//  the shared components (Design*.swift) and the screen-edge glow
//  (EdgeGlow.metal). Animated components are drawn at fixed moments, so
//  each picture is a frame you can compare against the spec's timings.
//

import SwiftUI

func foundationSnapshotCases() -> [UISnapshotCase] {
    [
        UISnapshotCase("foundation-palette", size: CGSize(width: 900, height: 560)) { FoundationPaletteSheet() },
        UISnapshotCase("foundation-typography", size: CGSize(width: 900, height: 600)) { FoundationTypographySheet() },
        UISnapshotCase("foundation-glow-states", size: CGSize(width: 1000, height: 380), background: .islandBlack) { FoundationGlowStatesSheet() },
        UISnapshotCase("foundation-glow-turning", size: CGSize(width: 1000, height: 400), background: .islandBlack) { FoundationGlowTurningSheet() },
        UISnapshotCase("foundation-glow-reduce-motion", size: CGSize(width: 1000, height: 220), background: .islandBlack) { FoundationGlowReduceMotionSheet() },
        UISnapshotCase("foundation-glow-shapes", size: CGSize(width: 1400, height: 420), background: .islandBlack) { FoundationGlowShapesSheet() },
        UISnapshotCase("foundation-voice-indicators", size: CGSize(width: 1000, height: 620), background: .islandBlack) { FoundationVoiceIndicatorsSheet() },
        UISnapshotCase("foundation-audio-bars-rise-and-fall", size: CGSize(width: 1200, height: 240), background: .islandBlack) { FoundationAudioBarSmoothingSheet() },
        UISnapshotCase("foundation-shimmer", size: CGSize(width: 900, height: 330)) { FoundationShimmerSheet() },
        UISnapshotCase("foundation-cards", size: CGSize(width: 980, height: 700)) { FoundationCardsSheet() },
        UISnapshotCase("foundation-snapshot-limits", size: CGSize(width: 900, height: 360)) { FoundationSnapshotLimitsSheet() },
    ] + edgeGlowCases()
}

// MARK: - Screen-Edge Glow

private func edgeGlowCases() -> [UISnapshotCase] {
    let screenSize = SnapshotMockDesktop.screenSize
    let cornerRadius = CognifyDesign.Glow.builtInDisplayCornerRadius
    let statesToShow: [(name: String, state: GlowState, time: TimeInterval, intensityScale: Double)] = [
        ("listening", .listening, 1, 1),
        ("thinking", .thinking, 1, 1),
        ("speaking", .speaking(level: 0.7), 1, 1),
        // 0.1 s into the 300 ms flash: its peak.
        ("screen-capture-flash", .screenCaptureFlash, 0, ScreenEdgeGlowSurface.screenCaptureFlashEnvelope(elapsed: 0.1)),
        ("drawing-live", .drawingLive, 0, 1),
    ]
    var cases = statesToShow.map { shownState in
        UISnapshotCase("foundation-edge-glow-\(shownState.name)", size: screenSize) {
            MockScreenWithEdgeGlow(state: shownState.state, time: shownState.time, intensityScale: shownState.intensityScale, cornerRadius: cornerRadius)
        }
    }
    // The rounded top-left corner up close, while thinking (σ 28 pt).
    cases.append(UISnapshotCase("foundation-edge-glow-corner-closeup", size: CGSize(width: 480, height: 300)) {
        MockScreenWithEdgeGlow(state: .thinking, time: 1, intensityScale: 1, cornerRadius: cornerRadius)
            .frame(width: 480, height: 300, alignment: .topLeading)
            .clipped()
    })
    return cases
}

/// The mock desktop, the glow over it, the menu bar and notch over that (as
/// on screen: the glow's panels sit under the menu bar).
private struct MockScreenWithEdgeGlow: View {
    let state: GlowState
    let time: TimeInterval
    let intensityScale: Double
    let cornerRadius: CGFloat

    var body: some View {
        ZStack(alignment: .topLeading) {
            SnapshotMockDesktop()
            if let edgeGlowLibrary = UISnapshotShaderLibraries.edgeGlow {
                ScreenEdgeGlowSurface(
                    state: state,
                    cornerRadius: cornerRadius,
                    intensityScale: intensityScale,
                    fixedTime: time,
                    shaderLibrary: edgeGlowLibrary
                )
                .frame(width: SnapshotMockDesktop.screenSize.width, height: SnapshotMockDesktop.screenSize.height)
            } else {
                SnapshotUnavailableNote(reason: "EdgeGlow.metal wasn't compiled (no Metal toolchain?), so the edge glow can't be drawn.")
                    .frame(width: 600, height: 120)
                    .offset(x: 456, y: 430)
            }
            SnapshotMockMenuBar()
        }
        .frame(width: SnapshotMockDesktop.screenSize.width, height: SnapshotMockDesktop.screenSize.height, alignment: .topLeading)
    }
}

// MARK: - Palette

private struct FoundationPaletteSheet: View {
    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            SnapshotSectionTitle("Ink")
            HStack(spacing: 14) {
                swatch(Palette.notchBlack, "Island", "#000000")
                swatch(Palette.windowBackground, "Window", "#0B0B0F")
                swatch(Palette.surface1, "Surface-1", "#141419")
                swatch(Palette.surface2, "Surface-2 (cards)", "#1B1B22")
                hairlineSwatch(Palette.hairline, "Hairline", "white 8%")
                hairlineSwatch(Palette.strongHairline, "Strong hairline", "white 14%")
            }
            SnapshotSectionTitle("Spectrum (glow only) and the one accent")
            HStack(spacing: 14) {
                swatch(Palette.spectrumIndigo, "Indigo", "#6C7CFF")
                swatch(Palette.spectrumViolet, "Violet = accent", "#A56BFF")
                swatch(Palette.spectrumRose, "Rose", "#FF5C9A")
                swatch(Palette.spectrumAmber, "Amber", "#FFB15C")
                swatch(Palette.spectrumMint, "Mint", "#3FE0B0")
                VStack(alignment: .leading, spacing: 6) {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(LinearGradient(colors: Palette.spectrum, startPoint: .leading, endPoint: .trailing))
                        .frame(width: 120, height: 56)
                    Text("Spectrum").font(CognifyDesign.Typography.meta).foregroundStyle(Palette.secondaryText)
                    Text("in order").font(CognifyDesign.Typography.meta).foregroundStyle(Palette.tertiaryText)
                }
            }
            SnapshotSectionTitle("Text on a card, and meaning")
            HStack(alignment: .top, spacing: 24) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Primary #F5F5F7, the answer").foregroundStyle(Palette.primaryText)
                    Text("Secondary, white 64% (7.6:1)").foregroundStyle(Palette.secondaryText)
                    Text("Tertiary, white 48% (4.9:1, AA)").foregroundStyle(Palette.tertiaryText)
                    HStack(spacing: 8) {
                        Text("Start session")
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(Palette.textOnAccent)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(Capsule().fill(Palette.accent))
                        Text("selected row")
                            .foregroundStyle(Palette.primaryText)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Palette.selectedFill))
                            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Palette.selectedRim, lineWidth: 1))
                    }
                    .padding(.top, 6)
                }
                .font(CognifyDesign.Typography.body)
                .padding(16)
                .cognifyCardSurface()
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(CognifyMeaning.allCases, id: \.self) { meaning in
                        MeaningLabel(meaning, meaningExample(meaning))
                    }
                }
            }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func meaningExample(_ meaning: CognifyMeaning) -> String {
        switch meaning {
        case .correct: "Right: x = 3"
        case .almost: "Almost: check the sign"
        case .wrong: "Not quite: that's the area"
        case .info: "From class 8: fractions"
        }
    }

    private func swatch(_ color: Color, _ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(color)
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.strongHairline, lineWidth: 0.5))
                .frame(width: 120, height: 56)
            Text(name).font(CognifyDesign.Typography.meta).foregroundStyle(Palette.secondaryText)
            Text(value).font(CognifyDesign.Typography.meta).foregroundStyle(Palette.tertiaryText)
        }
    }

    private func hairlineSwatch(_ color: Color, _ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(Palette.surface2)
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(color, lineWidth: 1))
                .frame(width: 120, height: 56)
            Text(name).font(CognifyDesign.Typography.meta).foregroundStyle(Palette.secondaryText)
            Text(value).font(CognifyDesign.Typography.meta).foregroundStyle(Palette.tertiaryText)
        }
    }
}

// MARK: - Typography

private struct FoundationTypographySheet: View {
    private typealias Typography = CognifyDesign.Typography
    private typealias Palette = CognifyDesign.Palette

    private let tutorProse = "The discriminant tells you how many roots there are before you solve anything. If b² − 4ac is positive, the parabola crosses the x-axis twice; if it is zero, it just touches it once."

    var body: some View {
        HStack(alignment: .top, spacing: 36) {
            VStack(alignment: .leading, spacing: 14) {
                sample("title 17 semibold") { Text("Quadratic equations").font(Typography.title) }
                sample("rowTitle 14 semibold") { Text("Chapter 4 practice").font(Typography.rowTitle) }
                sample("body 13") { Text("Your next review is due tomorrow.").font(Typography.body) }
                sample("messageBody 14") { Text("Want to try one more like that?").font(Typography.messageBody) }
                sample("islandLabel 12 medium") { Text("Listening…").font(Typography.islandLabel) }
                sample("meta 11 medium") { Text("2 min ago").font(Typography.meta).foregroundStyle(Palette.secondaryText) }
                sample("overline 11 semibold, uppercase, +0.06 em") { OverlineLabel("Gaps fixed this week") }
                sample("code SF Mono 12.5") { Text("let roots = solve(a: 1, b: -5, c: 6)").font(Typography.code) }
            }
            .frame(width: 360, alignment: .leading)
            VStack(alignment: .leading, spacing: 22) {
                sample("tutorProse New York 15 / 22 pt line (grid lines every 22 pt)") {
                    Text(tutorProse)
                        .tutorProseStyle()
                        .foregroundStyle(Palette.primaryText)
                        .frame(width: 400, alignment: .leading)
                        .background(alignment: .top) { lineGrid(lineCount: 6) }
                }
                sample("heroMetric 34 rounded semibold, monospaced digits") {
                    HStack(alignment: .firstTextBaseline, spacing: 18) {
                        Text("1,284").font(Typography.heroMetric)
                        Text("1,111").font(Typography.heroMetric)
                    }
                }
                sample("inlineMetric 17") { Text("87%").font(Typography.inlineMetric) }
            }
        }
        .foregroundStyle(Palette.primaryText)
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func sample<Content: View>(_ name: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            content()
            Text(name).font(Typography.meta).foregroundStyle(Palette.tertiaryText)
        }
    }

    /// Hairlines 22 pt apart: each prose line should sit in one band.
    private func lineGrid(lineCount: Int) -> some View {
        VStack(spacing: 0) {
            ForEach(0..<lineCount, id: \.self) { _ in
                Rectangle().fill(Palette.spectrumViolet.opacity(0.35)).frame(height: 0.5)
                Spacer().frame(height: CognifyDesign.Typography.tutorProseLineHeight - 0.5)
            }
        }
    }
}

// MARK: - Glow

/// A black pill like the island's, with the glow and what's inside it.
private struct GlowingPill: View {
    let state: GlowState
    var time: TimeInterval = 0
    var reduceMotion = false
    var width: CGFloat = 170
    var height: CGFloat = 38

    var body: some View {
        Capsule()
            .fill(CognifyDesign.Palette.notchBlack)
            .overlay {
                HStack(spacing: 8) {
                    Text(label)
                        .font(CognifyDesign.Typography.islandLabel)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                    Spacer(minLength: 0)
                    VoiceActivityIndicator(state: state, microphoneLevel: 0.6, maximumBarHeight: 14, fixedTime: time + 0.4)
                }
                .padding(.horizontal, 16)
            }
            .frame(width: width, height: height)
            .spectrumGlowBorder(Capsule(), state: state, fixedTime: time, reduceMotion: reduceMotion)
    }

    private var label: String {
        switch state {
        case .idle: "Idle"
        case .listening: "Listening"
        case .thinking: "Thinking"
        case .speaking: "Speaking"
        case .screenCaptureFlash: "Looking"
        case .drawingLive: "Drawing"
        case .highlight: "Start"
        }
    }
}

private struct FoundationGlowStatesSheet: View {
    var body: some View {
        VStack(spacing: 48) {
            HStack(spacing: 64) {
                SnapshotLabeled("idle (nothing)") { GlowingPill(state: .idle) }
                SnapshotLabeled("listening (narrow band)") { GlowingPill(state: .listening) }
                SnapshotLabeled("thinking") { GlowingPill(state: .thinking) }
                SnapshotLabeled("speaking, level 0.2") { GlowingPill(state: .speaking(level: 0.2)) }
            }
            HStack(spacing: 64) {
                SnapshotLabeled("speaking, level 0.9") { GlowingPill(state: .speaking(level: 0.9)) }
                SnapshotLabeled("screenCaptureFlash") { GlowingPill(state: .screenCaptureFlash) }
                SnapshotLabeled("drawingLive (low, still)") { GlowingPill(state: .drawingLive) }
                SnapshotLabeled("highlight (hero card)") { GlowingPill(state: .highlight) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct FoundationGlowTurningSheet: View {
    var body: some View {
        VStack(spacing: 44) {
            SnapshotSectionTitle("Thinking: one turn every 2.5 s, stops drifting (quarter turns)")
            HStack(spacing: 64) {
                ForEach([0.0, 0.625, 1.25, 1.875], id: \.self) { time in
                    SnapshotLabeled("t = \(time.formatted()) s") { GlowingPill(state: .thinking, time: time) }
                }
            }
            SnapshotSectionTitle("Listening: one turn every 6 s")
            HStack(spacing: 64) {
                ForEach([0.0, 1.5, 3.0, 4.5], id: \.self) { time in
                    SnapshotLabeled("t = \(time.formatted()) s") { GlowingPill(state: .listening, time: time) }
                }
            }
        }
        .padding(.horizontal, 40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct FoundationGlowReduceMotionSheet: View {
    var body: some View {
        VStack(spacing: 36) {
            SnapshotSectionTitle("Reduce Motion, thinking: no turn, no drift; opacity pulses every 1.6 s")
            HStack(spacing: 64) {
                ForEach([0.0, 0.4, 0.8, 1.2], id: \.self) { time in
                    SnapshotLabeled("t = \(time.formatted()) s") { GlowingPill(state: .thinking, time: time, reduceMotion: true) }
                }
            }
        }
        .padding(.horizontal, 40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct FoundationGlowShapesSheet: View {
    var body: some View {
        HStack(alignment: .center, spacing: 70) {
            ForEach([false, true], id: \.self) { fadesOutTopEdge in
                SnapshotLabeled(fadesOutTopEdge ? "IslandShape, thinking, fadesOutTopEdge (the island)" : "IslandShape (notch flares), thinking") {
                    IslandShape(topFlareRadius: CognifyDesign.Metrics.islandTopFlareRadius, bottomCornerRadius: CognifyDesign.Metrics.compactIslandBottomCornerRadius)
                        .fill(CognifyDesign.Palette.notchBlack)
                        .frame(width: 340, height: 150)
                        .spectrumGlowBorder(
                            IslandShape(topFlareRadius: CognifyDesign.Metrics.islandTopFlareRadius, bottomCornerRadius: CognifyDesign.Metrics.compactIslandBottomCornerRadius),
                            state: .thinking,
                            fadesOutTopEdge: fadesOutTopEdge,
                            fixedTime: 0.3
                        )
                }
            }
            SnapshotLabeled("CognifyCard, highlight") {
                CognifyCard(glowState: .highlight, fixedGlowTime: 2) {
                    VStack(alignment: .leading, spacing: 8) {
                        OverlineLabel("Today")
                        Text("Start today's session")
                            .font(CognifyDesign.Typography.title)
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                        Text("About 20 minutes")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    }
                }
                .frame(width: 300)
            }
            SnapshotLabeled("Circle, listening") {
                Circle()
                    .fill(CognifyDesign.Palette.notchBlack)
                    .overlay(Image(systemName: "mic.fill").foregroundStyle(CognifyDesign.Palette.primaryText))
                    .frame(width: 44, height: 44)
                    .spectrumGlowBorder(Circle(), state: .listening, fixedTime: 0.8)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Voice Indicators

/// An indicator at its real size in a small pill, and three times as big
/// beside it (or under it, for narrow cells).
private struct ActualSizeAndZoomed<Content: View>: View {
    var stacksVertically = false
    let content: Content

    init(stacksVertically: Bool = false, @ViewBuilder content: () -> Content) {
        self.stacksVertically = stacksVertically
        self.content = content()
    }

    var body: some View {
        let layout = stacksVertically ? AnyLayout(VStackLayout(spacing: 16)) : AnyLayout(HStackLayout(spacing: 22))
        layout {
            content
                .padding(.horizontal, 12)
                .frame(height: 30)
                .background(Capsule().fill(Color.white.opacity(0.06)))
            content
                .scaleEffect(3)
                .frame(width: 210, height: 60)
        }
    }
}

private struct FoundationVoiceIndicatorsSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            SnapshotSectionTitle("AudioLevelBars, listening (white), at their targets")
            HStack(spacing: 18) {
                ForEach([0.0, 0.35, 0.7, 1.0], id: \.self) { level in
                    SnapshotLabeled("level \(level.formatted())") {
                        AudioLevelBars(level: level, style: .listening, maximumHeight: 14, fixedTime: 0.4)
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                            .background(Capsule().fill(Color.white.opacity(0.06)))
                    }
                }
            }
            SnapshotSectionTitle("AudioLevelBars, speaking (Rose → Amber), and three times as big")
            HStack(spacing: 30) {
                SnapshotLabeled("level 0.4") {
                    ActualSizeAndZoomed { AudioLevelBars(level: 0.4, style: .speaking, maximumHeight: 14, fixedTime: 1.1) }
                }
                SnapshotLabeled("level 0.9") {
                    ActualSizeAndZoomed { AudioLevelBars(level: 0.9, style: .speaking, maximumHeight: 14, fixedTime: 1.1) }
                }
            }
            SnapshotSectionTitle("ThinkingDots: 0.3 ↔ 1 over 1.2 s, each dot 0.12 s after the last")
            HStack(spacing: 30) {
                ForEach([0.0, 0.3, 0.6, 0.9], id: \.self) { time in
                    SnapshotLabeled("t = \(time.formatted()) s") {
                        ActualSizeAndZoomed(stacksVertically: true) { ThinkingDots(fixedTime: time) }
                    }
                }
            }
            SnapshotSectionTitle("ShimmerText for a thinking line")
            ShimmerText("Thinking about the discriminant…", font: CognifyDesign.Typography.islandLabel, fixedTime: 0.6)
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The rise and fall timing: level 0.9 for 12 frames, then silence. Rising
/// covers 55% of the gap per frame, falling 22%, so the bars snap up and settle down.
private struct FoundationAudioBarSmoothingSheet: View {
    private static let maximumHeight: CGFloat = 14
    private static let shownFrames = [1, 2, 4, 12, 13, 15, 20, 32]

    private static func simulatedHeights() -> [Int: [CGFloat]] {
        var heights = Array(repeating: CognifyDesign.Motion.audioBarMinimumHeight, count: CognifyDesign.Motion.audioBarCount)
        var heightsByFrame: [Int: [CGFloat]] = [:]
        for frameNumber in 1...(shownFrames.max() ?? 1) {
            let level = frameNumber <= 12 ? 0.9 : 0
            // Targets held still (time 0) so the picture shows only the smoothing.
            let targets = AudioBarSmoothing.targetHeights(level: level, time: 0, maximumHeight: maximumHeight)
            heights = AudioBarSmoothing.step(heights: heights, toward: targets, elapsedSeconds: 1.0 / 60.0)
            heightsByFrame[frameNumber] = heights
        }
        return heightsByFrame
    }

    var body: some View {
        let heightsByFrame = Self.simulatedHeights()
        VStack(spacing: 26) {
            SnapshotSectionTitle("Level 0.9 for frames 1–12, then 0 (60 Hz frames; drawn at twice the size)")
            HStack(spacing: 14) {
                ForEach(Self.shownFrames, id: \.self) { frameNumber in
                    SnapshotLabeled("frame \(frameNumber)\(frameNumber <= 12 ? "" : " (falling)")") {
                        AudioLevelBarStrip(heights: heightsByFrame[frameNumber] ?? [], style: .listening, maximumHeight: Self.maximumHeight)
                            .scaleEffect(2)
                            .frame(width: 112, height: 40)
                    }
                }
            }
        }
        .padding(.horizontal, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Shimmer

private struct FoundationShimmerSheet: View {
    private let placeholder = "Working out where you went wrong…"

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SnapshotSectionTitle("Sweep: 1.4 s left to right, then a 0.3 s rest")
            HStack(spacing: 30) {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach([0.15, 0.5, 0.85, 1.2, 1.55], id: \.self) { time in
                        HStack(spacing: 16) {
                            Text("t = \(time.formatted()) s\(time > 1.4 ? " (rest)" : "")")
                                .font(CognifyDesign.Typography.meta)
                                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                                .frame(width: 90, alignment: .leading)
                            ShimmerText(placeholder, font: .system(size: 15, weight: .medium), fixedTime: time)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 16) {
                    Text("Reduce Motion: static gradient, pulsing")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    ShimmerText(placeholder, font: .system(size: 15, weight: .medium), fixedTime: 0, reduceMotion: true)
                    ShimmerText(placeholder, font: .system(size: 15, weight: .medium), fixedTime: 0.8, reduceMotion: true)
                }
            }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Cards

private struct FoundationCardsSheet: View {
    /// Made-up numbers, so every card showing them carries a Sample badge and footnote.
    private let sampleMinutesPerDay: [Double] = [12, 18, 9, 22, 25, 14, 30, 28, 19, 33, 26, 35, 31, 38]
    private var sampleStreakLevels: [Int] {
        (0..<84).map { dayNumber in
            let pseudoRandom = (dayNumber * 37 + 11) % 10
            if dayNumber < 20 { return pseudoRandom < 4 ? 0 : pseudoRandom % 3 }
            return pseudoRandom < 2 ? 0 : 1 + pseudoRandom % 4
        }
    }

    var body: some View {
        Grid(alignment: .topLeading, horizontalSpacing: CognifyDesign.Metrics.cardSpacing + 8, verticalSpacing: CognifyDesign.Metrics.cardSpacing + 8) {
            GridRow {
                CognifyCard(glowState: .highlight, fixedGlowTime: 2) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            OverlineLabel("Today")
                            Spacer()
                            SampleBadge()
                        }
                        Text("Start today's session")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                        Text("Fractions → ratios, about 20 minutes")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        Text("Start")
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.textOnAccent)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(Capsule().fill(CognifyDesign.Palette.accent))
                            .padding(.top, 4)
                        SampleDataFootnote("Your first session comes after the placement test")
                    }
                }
                CognifyCard {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            OverlineLabel("Minutes this week")
                            Spacer()
                            SampleBadge()
                        }
                        HStack(alignment: .bottom, spacing: 16) {
                            HeroMetric(128, unit: "min", caption: "+18% on last week")
                            Sparkline(values: sampleMinutesPerDay, accessibilityTitle: "Minutes practised, last 14 days")
                                .frame(height: 54)
                        }
                        SampleDataFootnote("Your progress appears here after your first placement test")
                    }
                }
            }
            GridRow {
                CognifyCard {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            OverlineLabel("Streak")
                            Spacer()
                            SampleBadge()
                        }
                        HStack(alignment: .top, spacing: 20) {
                            HeroMetric(12, unit: "days")
                            VStack(alignment: .trailing, spacing: 6) {
                                StreakHeatMap(dailyLevels: sampleStreakLevels)
                                StreakHeatMapLegend()
                            }
                        }
                        SampleDataFootnote("Your streak starts with your first session")
                    }
                }
                CognifyCard {
                    VStack(alignment: .leading, spacing: 12) {
                        OverlineLabel("Meaning colours")
                        MeaningLabel(.correct, "Right")
                        MeaningLabel(.almost, "Almost: check the sign")
                        MeaningLabel(.wrong, "Not quite")
                        MeaningLabel(.info, "From class 8")
                    }
                }
            }
        }
        .padding(36)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - What Can't Be Snapshotted

/// Shows what ImageRenderer draws for effects it can't render, so other
/// cases know what a blank or flat area means (see README.md).
private struct FoundationSnapshotLimitsSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SnapshotSectionTitle("ImageRenderer limits (each should show a capsule with its label)")
            HStack(spacing: 22) {
                SnapshotLabeled("Liquid Glass (.glassEffect)") {
                    Text("Glass").padding(.horizontal, 18).padding(.vertical, 9)
                        .glassEffect(.regular, in: Capsule())
                }
                SnapshotLabeled("Material (.ultraThinMaterial)") {
                    Text("Material").padding(.horizontal, 18).padding(.vertical, 9)
                        .background(.ultraThinMaterial, in: Capsule())
                }
                SnapshotLabeled("TextField (AppKit-backed)") {
                    TextField("Type…", text: .constant("Typed text"))
                        .textFieldStyle(.roundedBorder)
                        .frame(width: 140)
                }
                SnapshotLabeled("Toggle (AppKit-backed)") {
                    Toggle("On", isOn: .constant(true)).toggleStyle(.switch)
                }
                SnapshotLabeled("Button (.borderedProminent)") {
                    Button("Send") {}.buttonStyle(.borderedProminent)
                }
            }
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            HStack(spacing: 22) {
                SnapshotLabeled("Picker (menu)") {
                    Picker("Model", selection: .constant("Sonnet")) {
                        Text("Sonnet").tag("Sonnet")
                        Text("Opus").tag("Opus")
                    }
                    .frame(width: 160)
                }
                SnapshotLabeled("ScrollView") {
                    ScrollView {
                        Text("Scrolled text").padding(8)
                    }
                    .frame(width: 140, height: 40)
                }
                SnapshotLabeled("List") {
                    List(["Row one", "Row two"], id: \.self) { rowTitle in Text(rowTitle) }
                        .frame(width: 140, height: 60)
                }
            }
            .foregroundStyle(CognifyDesign.Palette.primaryText)
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
