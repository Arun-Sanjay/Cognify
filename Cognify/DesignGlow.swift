//
//  DesignGlow.swift
//  Cognify
//
//  "Living light": glow that means state (docs/cognify-plan.md §7).
//
//  - `GlowState` is what Cognify is doing, as glow. One value drives the
//    island's edge, the pill, focused cards and the screen-edge glow
//    (EdgeGlowOverlayController), so they always agree.
//  - `SpectrumGlowBorder` / `.spectrumGlowBorder(_:state:)`: the component
//    glow on any shape (three strokes of one angular gradient that turns,
//    with stops that drift).
//  - `ShimmerText`: the Writing-Tools-style shimmer for streaming
//    placeholders and "thinking" text.
//
//  Every animated view here takes an optional `fixedTime` (seconds): with it,
//  the view draws that one moment and runs no timeline, so
//  tools/ui-snapshots can render it offscreen, frame by frame. Without it a
//  `TimelineView` drives it, paused whenever nothing moves (idle, or a
//  state that's steady), so a resting glow costs nothing.
//
//  Reduce Motion (the system setting, or `reduceMotion: true` to force it):
//  no rotation, no drift, no sweep; a static gradient whose opacity pulses
//  once every 1.6 s.
//

import SwiftUI

// MARK: - Glow State

/// What Cognify is doing, as glow.
///
/// | state              | component glow                         | screen-edge glow                     |
/// |--------------------|----------------------------------------|--------------------------------------|
/// | idle               | none                                   | off (its window is ordered out)      |
/// | listening          | narrow Indigo → Violet band, 6 s turn  | Indigo → Violet, σ 18 pt             |
/// | thinking           | full spectrum, a turn every 2.5 s      | full spectrum, σ 28 pt               |
/// | speaking(level)    | Rose → Amber, brighter with the voice  | Rose → Amber, low, follows the voice |
/// | screenCaptureFlash | mint, steady                           | a 300 ms mint flash (privacy cue)    |
/// | drawingLive        | full spectrum, low and steady          | full spectrum, low and steady        |
/// | highlight          | full spectrum, a slow 6 s turn         | (not meant for it) low, slow turn    |
enum GlowState: Equatable {
    /// Nothing happening: no glow.
    case idle
    /// The talk key is held.
    case listening
    /// Transcribing, or waiting for Claude's reply.
    case thinking
    /// A reply is being spoken; `level` is the voice's loudness as it plays, 0...1.
    case speaking(level: Double)
    /// A screenshot was just taken: Cognify is looking at the screen.
    case screenCaptureFlash
    /// Claude or the user is drawing on the live screen.
    case drawingLive
    /// Not an app state: a card or control inviting the next step (the
    /// "Start today's session" hero card), glowing at rest.
    case highlight

    /// The state without its level, for identity: glows crossfade when the
    /// kind changes, not on every level update while speaking.
    enum Kind: Hashable {
        case idle, listening, thinking, speaking, screenCaptureFlash, drawingLive, highlight
    }

    var kind: Kind {
        switch self {
        case .idle: .idle
        case .listening: .listening
        case .thinking: .thinking
        case .speaking: .speaking
        case .screenCaptureFlash: .screenCaptureFlash
        case .drawingLive: .drawingLive
        case .highlight: .highlight
        }
    }

    var isGlowing: Bool { self != .idle }

    /// The speaking level, clamped to 0...1 (0 for every other state).
    var speakingLevel: Double {
        if case .speaking(let level) = self { return min(max(level, 0), 1) }
        return 0
    }

    private typealias Palette = CognifyDesign.Palette

    /// The colours round the component glow's ring, closed (first == last)
    /// so the angular gradient has no seam.
    var ringColors: [Color] {
        switch self {
        case .idle: []
        case .listening: [Palette.spectrumIndigo, Palette.spectrumViolet, Palette.spectrumIndigo, Palette.spectrumViolet, Palette.spectrumIndigo]
        case .thinking, .drawingLive, .highlight: Palette.spectrum + [Palette.spectrumIndigo]
        case .speaking: [Palette.spectrumRose, Palette.spectrumAmber, Palette.spectrumRose, Palette.spectrumAmber, Palette.spectrumRose]
        case .screenCaptureFlash: [Palette.spectrumMint, Palette.spectrumMint]
        }
    }

    /// Exactly five colours for the screen-edge shader (EdgeGlow.metal
    /// blends them round the screen, the fifth back into the first).
    var edgeColors: [Color] {
        switch self {
        case .idle, .thinking, .drawingLive, .highlight: Palette.spectrum
        case .listening: [Palette.spectrumIndigo, Palette.spectrumViolet, Palette.spectrumIndigo, Palette.spectrumViolet, Palette.spectrumIndigo]
        case .speaking: [Palette.spectrumRose, Palette.spectrumAmber, Palette.spectrumRose, Palette.spectrumAmber, Palette.spectrumRose]
        case .screenCaptureFlash: Array(repeating: Palette.spectrumMint, count: 5)
        }
    }

    /// Seconds per turn of the component glow; nil when it holds still
    /// (steady states cost nothing: their timeline is paused).
    var componentRotationPeriod: Double? {
        switch self {
        case .listening, .speaking, .highlight: CognifyDesign.Glow.restingRotationPeriod
        case .thinking: CognifyDesign.Glow.thinkingRotationPeriod
        case .idle, .screenCaptureFlash, .drawingLive: nil
        }
    }

    /// The component glow's overall opacity, 0...1.
    var componentIntensity: Double {
        switch self {
        case .idle: 0
        case .listening: 0.9
        case .thinking: 1
        case .speaking: 0.45 + 0.55 * speakingLevel
        case .screenCaptureFlash: 1
        case .drawingLive: 0.5
        case .highlight: 0.75
        }
    }

    /// Listening is a narrow band: the two soft strokes are drawn thinner and tighter.
    var componentBloomScale: CGFloat {
        self == .listening ? 0.6 : 1
    }

    /// σ of the screen-edge glow: alpha falls to 37% this far in from the edge.
    var edgeSigma: CGFloat {
        switch self {
        case .idle, .listening: CognifyDesign.Glow.edgeSigmaListening
        case .thinking: CognifyDesign.Glow.edgeSigmaThinking
        case .speaking: CognifyDesign.Glow.edgeSigmaSpeaking
        case .screenCaptureFlash: CognifyDesign.Glow.edgeSigmaScreenCaptureFlash
        case .drawingLive, .highlight: CognifyDesign.Glow.edgeSigmaDrawingLive
        }
    }

    /// The screen-edge glow's alpha right at the edge, 0...1.
    var edgeIntensity: Double {
        switch self {
        case .idle: 0
        case .listening: 0.55
        case .thinking: 0.7
        // "Low, follows the level": the voice should be heard, not watched.
        case .speaking: 0.18 + 0.32 * speakingLevel
        case .screenCaptureFlash: 0.85
        case .drawingLive: 0.28
        case .highlight: 0.25
        }
    }

    /// Seconds per turn of the edge's hue round the screen; nil holds it still.
    var edgeHueRotationPeriod: Double? {
        switch self {
        case .listening, .speaking, .highlight: CognifyDesign.Glow.edgeRestingHueRotationPeriod
        case .thinking: CognifyDesign.Glow.edgeThinkingHueRotationPeriod
        // Drawing can last minutes: a still glow says "live" without pulling
        // the eye from the drawing, and costs nothing.
        case .idle, .screenCaptureFlash, .drawingLive: nil
        }
    }
}

// MARK: - Glow Timing (pure maths, shared by every glow)

/// The moving parts of a glow at a moment, as pure functions of time, so a
/// snapshot at a fixed time draws exactly what the live view would.
enum GlowTiming {
    /// The ring's rotation at `time`, in degrees (0 when it doesn't turn).
    static func rotationDegrees(period: Double?, time: TimeInterval) -> Double {
        guard let period, period > 0 else { return 0 }
        return 360 * positiveFraction(time / period)
    }

    /// Reduce Motion's pulse: opacity from 0.55 up to 1 and back once a period.
    static func reducedMotionPulse(time: TimeInterval) -> Double {
        let phase = positiveFraction(time / CognifyDesign.Glow.reducedMotionPulsePeriod)
        let minimum = CognifyDesign.Glow.reducedMotionPulseMinimumOpacity
        return minimum + (1 - minimum) * (0.5 - 0.5 * cos(2 * .pi * phase))
    }

    /// Where a ring's `count` gradient stops sit at `time`. Evenly spaced,
    /// then each inner stop drifts: every 0.4 s it gets a new random place
    /// (within ±0.07 of its even one) and eases there over 0.7 s, so moves
    /// overlap the way SwiftUI blends retargeted animations. The two ends
    /// stay at 0 and 1 so the ring's seam never opens. `seed` gives each
    /// glow its own drift.
    static func driftedStopLocations(count: Int, time: TimeInterval, seed: UInt64 = 0) -> [Double] {
        guard count > 2 else { return evenStopLocations(count: count) }
        let evenSpacing = 1 / Double(count - 1)
        let interval = CognifyDesign.Glow.stopDriftInterval
        let easeDuration = CognifyDesign.Glow.stopDriftEaseDuration
        // How many earlier targets can still be easing in.
        let overlappingTargetCount = Int((easeDuration / interval).rounded(.up))
        let latestTargetIndex = Int(floor(time / interval))

        return (0..<count).map { stopIndex in
            let evenLocation = Double(stopIndex) * evenSpacing
            guard stopIndex > 0, stopIndex < count - 1 else { return evenLocation }
            let oldestEasingTargetIndex = latestTargetIndex - overlappingTargetCount + 1
            var offset = driftTarget(targetIndex: oldestEasingTargetIndex - 1, stopIndex: stopIndex, seed: seed)
            for targetIndex in oldestEasingTargetIndex...latestTargetIndex {
                let previousTarget = driftTarget(targetIndex: targetIndex - 1, stopIndex: stopIndex, seed: seed)
                let target = driftTarget(targetIndex: targetIndex, stopIndex: stopIndex, seed: seed)
                let progress = (time - Double(targetIndex) * interval) / easeDuration
                offset += (target - previousTarget) * easeInOut(min(max(progress, 0), 1))
            }
            return evenLocation + offset
        }
    }

    /// `count` stops spread evenly from 0 to 1 (a glow that holds still).
    static func evenStopLocations(count: Int) -> [Double] {
        guard count > 1 else { return count == 1 ? [0] : [] }
        return (0..<count).map { Double($0) / Double(count - 1) }
    }

    /// The random offset a stop drifts to at one target, in ±amplitude.
    private static func driftTarget(targetIndex: Int, stopIndex: Int, seed: UInt64) -> Double {
        let mixed = UInt64(bitPattern: Int64(targetIndex)) &* 0x9E37_79B9_7F4A_7C15
            ^ UInt64(stopIndex) &* 0xC2B2_AE3D_27D4_EB4F
            ^ seed &* 0x1656_67B1_9E37_79F9
        let unitValue = Double(splitMix64(mixed) >> 11) / Double(1 << 53)
        return CognifyDesign.Glow.stopDriftAmplitude * (2 * unitValue - 1)
    }

    /// SplitMix64's finaliser: a cheap, well-spread hash for deterministic noise.
    private static func splitMix64(_ value: UInt64) -> UInt64 {
        var mixed = value &+ 0x9E37_79B9_7F4A_7C15
        mixed = (mixed ^ (mixed >> 30)) &* 0xBF58_476D_1CE4_E5B9
        mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB
        return mixed ^ (mixed >> 31)
    }

    /// Smoothstep: close to SwiftUI's `.easeInOut` curve, cheap to evaluate.
    static func easeInOut(_ progress: Double) -> Double {
        progress * progress * (3 - 2 * progress)
    }

    /// The fractional part, always in 0..<1 (also for negative values).
    static func positiveFraction(_ value: Double) -> Double {
        value - floor(value)
    }
}

// MARK: - Spectrum Glow Border

/// The component glow on any shape (the island's edge, the pill, a focused
/// card, the "Start session" hero card). Three strokes of one angular
/// gradient: 1.5 pt sharp, 4 pt blurred 4, 10 pt blurred 14. It turns once
/// every 6 s at rest (2.5 s while thinking) and its stops drift.
///
/// The glow spreads about 47 pt past the shape (`CognifyDesign.Glow.bloomReach`),
/// outside the view's frame, so leave room around it (a panel or snapshot
/// sized to the shape alone clips the bloom). It never takes clicks and is
/// hidden from VoiceOver; say the state in words where it matters.
struct SpectrumGlowBorder<GlowShape: Shape>: View {
    let shape: GlowShape
    let state: GlowState
    /// At idle, a faint static hairline instead of nothing.
    var showsHairlineWhenIdle = false
    /// No glow along the top, fading in over 18 pt down the sides: for the
    /// island, whose top edge is the screen's own top edge, where it merges
    /// into the menu bar (a coloured line there would break the notch look,
    /// as the rim light has none at the top either).
    var fadesOutTopEdge = false
    /// Draw this moment instead of running a timeline (snapshots).
    var fixedTime: TimeInterval? = nil
    /// Nil follows the system's Reduce Motion setting.
    var reduceMotion: Bool? = nil
    /// Each glow drifts differently, so two on screen don't move in lockstep.
    var driftSeed: UInt64 = 0

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    var body: some View {
        ZStack {
            if state.isGlowing {
                glowLayer
                    .id(state.kind)
                    .transition(.opacity)
            } else if showsHairlineWhenIdle {
                shape.stroke(CognifyDesign.Palette.hairline, lineWidth: 1)
            }
        }
        .animation(.easeInOut(duration: CognifyDesign.Glow.stateCrossFadeDuration), value: state.kind)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var isReducedMotion: Bool { reduceMotion ?? systemReduceMotion }

    @ViewBuilder
    private var glowLayer: some View {
        if let fixedTime {
            strokes(at: fixedTime)
        } else {
            let moves = state.componentRotationPeriod != nil
            // Reduce Motion only pulses, so 30 fps is plenty.
            let frameInterval = isReducedMotion ? 1.0 / 30.0 : 1.0 / 60.0
            TimelineView(.animation(minimumInterval: frameInterval, paused: !moves)) { timelineContext in
                strokes(at: timelineContext.date.timeIntervalSinceReferenceDate)
            }
        }
    }

    private func strokes(at time: TimeInterval) -> some View {
        let glow = CognifyDesign.Glow.self
        let moves = state.componentRotationPeriod != nil
        let ringColors = state.ringColors
        let locations = (moves && !isReducedMotion)
            ? GlowTiming.driftedStopLocations(count: ringColors.count, time: time, seed: driftSeed)
            : GlowTiming.evenStopLocations(count: ringColors.count)
        let gradient = AngularGradient(
            stops: zip(ringColors, locations).map { Gradient.Stop(color: $0, location: $1) },
            center: .center,
            angle: .degrees(isReducedMotion ? 0 : GlowTiming.rotationDegrees(period: state.componentRotationPeriod, time: time))
        )
        let pulse = (isReducedMotion && moves) ? GlowTiming.reducedMotionPulse(time: time) : 1
        let bloomScale = state.componentBloomScale

        return ZStack {
            shape
                .stroke(gradient, lineWidth: glow.bloomStrokeWidth * bloomScale)
                .blur(radius: glow.bloomStrokeBlurRadius * bloomScale)
                .opacity(glow.bloomStrokeOpacity)
            shape
                .stroke(gradient, lineWidth: glow.softStrokeWidth * bloomScale)
                .blur(radius: glow.softStrokeBlurRadius * bloomScale)
                .opacity(glow.softStrokeOpacity)
            shape
                .stroke(gradient, lineWidth: glow.sharpStrokeWidth)
        }
        // Grow the layer by the bloom's reach before flattening it, so
        // `drawingGroup()` (one offscreen pass for all three strokes) doesn't
        // clip the blur at the shape's frame; then shrink it back.
        .padding(glow.bloomReach)
        .drawingGroup()
        .mask { topEdgeMask }
        .padding(-glow.bloomReach)
        .opacity(state.componentIntensity * pulse)
    }

    /// In the grown layer, the shape's top edge is `bloomReach` down.
    @ViewBuilder
    private var topEdgeMask: some View {
        if fadesOutTopEdge {
            VStack(spacing: 0) {
                Color.clear.frame(height: CognifyDesign.Glow.bloomReach)
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                    .frame(height: CognifyDesign.Glow.topEdgeFadeHeight)
                Color.black
            }
        } else {
            Color.black
        }
    }
}

extension View {
    /// The component glow around this view, along `shape` (usually the shape
    /// the view is clipped or filled with). Draws outside the frame; never takes clicks.
    func spectrumGlowBorder<GlowShape: Shape>(
        _ shape: GlowShape,
        state: GlowState,
        showsHairlineWhenIdle: Bool = false,
        fadesOutTopEdge: Bool = false,
        fixedTime: TimeInterval? = nil,
        reduceMotion: Bool? = nil,
        driftSeed: UInt64 = 0
    ) -> some View {
        overlay {
            SpectrumGlowBorder(
                shape: shape,
                state: state,
                showsHairlineWhenIdle: showsHairlineWhenIdle,
                fadesOutTopEdge: fadesOutTopEdge,
                fixedTime: fixedTime,
                reduceMotion: reduceMotion,
                driftSeed: driftSeed
            )
        }
    }
}

// MARK: - Shimmer Text

/// Writing-Tools-style shimmer for streaming placeholders and "thinking"
/// text: a spectrum band about 30% of the text's width, masked to the
/// glyphs, sweeps left to right in 1.4 s, then rests 0.3 s. The words stay
/// readable in `baseColor` underneath. Reduce Motion: no sweep; the words
/// take a static spectrum gradient that pulses.
struct ShimmerText: View {
    let text: String
    var font: Font = CognifyDesign.Typography.body
    var baseColor: Color = CognifyDesign.Palette.secondaryText
    /// False shows plain text (a placeholder that stopped waiting).
    var isShimmering = true
    var fixedTime: TimeInterval? = nil
    var reduceMotion: Bool? = nil

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    init(_ text: String, font: Font = CognifyDesign.Typography.body, baseColor: Color = CognifyDesign.Palette.secondaryText, isShimmering: Bool = true, fixedTime: TimeInterval? = nil, reduceMotion: Bool? = nil) {
        self.text = text
        self.font = font
        self.baseColor = baseColor
        self.isShimmering = isShimmering
        self.fixedTime = fixedTime
        self.reduceMotion = reduceMotion
    }

    private var isReducedMotion: Bool { reduceMotion ?? systemReduceMotion }

    var body: some View {
        Text(text)
            .font(font)
            .foregroundStyle(baseColor)
            .overlay {
                if isShimmering {
                    if let fixedTime {
                        shimmer(at: fixedTime)
                    } else {
                        TimelineView(.animation(minimumInterval: isReducedMotion ? 1.0 / 30.0 : 1.0 / 60.0)) { timelineContext in
                            shimmer(at: timelineContext.date.timeIntervalSinceReferenceDate)
                        }
                    }
                }
            }
    }

    /// The band's position in a cycle: 0 = just off the left edge, 1 = just
    /// off the right; it holds at 1 during the pause.
    static func sweepProgress(time: TimeInterval) -> Double {
        let sweep = CognifyDesign.Glow.shimmerSweepDuration
        let cycle = sweep + CognifyDesign.Glow.shimmerPauseDuration
        let timeInCycle = GlowTiming.positiveFraction(time / cycle) * cycle
        return min(timeInCycle / sweep, 1)
    }

    private func shimmer(at time: TimeInterval) -> some View {
        let palette = CognifyDesign.Palette.self
        return GeometryReader { geometry in
            if isReducedMotion {
                LinearGradient(colors: [palette.spectrumIndigo, palette.spectrumViolet, palette.spectrumRose], startPoint: .leading, endPoint: .trailing)
                    .opacity(GlowTiming.reducedMotionPulse(time: time))
            } else {
                let bandWidth = max(geometry.size.width * CognifyDesign.Glow.shimmerBandWidthFraction, 12)
                let travel = geometry.size.width + bandWidth
                LinearGradient(
                    stops: [
                        .init(color: palette.spectrumIndigo.opacity(0), location: 0),
                        .init(color: palette.spectrumIndigo, location: 0.25),
                        .init(color: palette.spectrumViolet, location: 0.5),
                        .init(color: palette.spectrumRose, location: 0.75),
                        .init(color: palette.spectrumRose.opacity(0), location: 1),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: bandWidth, height: geometry.size.height)
                .offset(x: -bandWidth + travel * Self.sweepProgress(time: time))
            }
        }
        .mask(Text(text).font(font))
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
