//
//  DesignVoiceIndicators.swift
//  Cognify
//
//  The voice's shared indicators, built from plain values so they draw the
//  same in the island, the pill, the window and offscreen snapshots:
//  - `AudioLevelBars`: 14 bars, 2 pt wide with 2 pt gaps, at least 3 pt
//    tall. Each frame a bar moves 55% of the way to its target going up and
//    22% going down: quick to rise, slow to fall. Listening: the microphone
//    level, in white. Speaking: the voice's output level, Rose → Amber.
//  - `ThinkingDots`: five 3 pt dots, each fading 0.3 ↔ 1 over 1.2 s, 0.12 s after the one before.
//  - `VoiceActivityIndicator`: picks between them for a `GlowState`; the
//    bars collapse into the dots when listening turns into thinking.
//
//  Used by the island's status glyph (`IslandStatusGlyph`), the pointer's
//  activity pill, the guide and the reply's "Thinking…". The older five
//  silver `VoiceBars` (CompanionIslandView.swift) are left only in the
//  composer's talk button.
//
//  Levels are passed in (0...1), not read from VoiceLevelMeter, so a view
//  that uses these decides where the level comes from; `fixedTime` draws
//  one moment for snapshots.
//

import SwiftUI

// MARK: - Audio Level Bars

enum AudioLevelBarsStyle: Equatable {
    /// The microphone, in white.
    case listening
    /// The voice as it plays, Rose → Amber across the bars.
    case speaking
}

/// The bars' smoothing, frame-rate independent: "55% of the way per 60 Hz
/// frame" becomes 1 − 0.45^(elapsed × 60) of the way for any elapsed time.
enum AudioBarSmoothing {
    static func step(heights: [CGFloat], toward targets: [CGFloat], elapsedSeconds: Double) -> [CGFloat] {
        let elapsedFrames = min(max(elapsedSeconds, 0), 0.25) * 60
        let motion = CognifyDesign.Motion.self
        let riseShare = 1 - pow(1 - motion.audioBarRiseFractionPerFrame, elapsedFrames)
        let fallShare = 1 - pow(1 - motion.audioBarFallFractionPerFrame, elapsedFrames)
        return zip(heights, targets).map { height, target in
            let share = target > height ? riseShare : fallShare
            return height + (target - height) * CGFloat(share)
        }
    }

    /// Where each bar is heading at `time` for a voice at `level` (0...1):
    /// taller in the middle, each bar wobbling at its own pace so speech
    /// never looks like one block moving up and down.
    static func targetHeights(level: Double, time: TimeInterval, maximumHeight: CGFloat) -> [CGFloat] {
        let motion = CognifyDesign.Motion.self
        let barCount = motion.audioBarCount
        let minimumHeight = motion.audioBarMinimumHeight
        let clampedLevel = min(max(level, 0), 1)
        return (0..<barCount).map { barIndex in
            let positionAcross = (Double(barIndex) + 0.5) / Double(barCount)
            let envelope = 0.35 + 0.65 * sin(.pi * positionAcross)
            let wobbleSpeed = 7 + 6 * GlowTiming.positiveFraction(Double(barIndex) * 0.618)
            let wobble = 0.6 + 0.4 * (0.5 + 0.5 * sin(time * wobbleSpeed + Double(barIndex) * 1.7))
            let share = min(1, clampedLevel * envelope * wobble * 1.25)
            return minimumHeight + (maximumHeight - minimumHeight) * CGFloat(share)
        }
    }
}

/// The bars, live: smoothed toward their targets every frame.
struct AudioLevelBars: View {
    /// The voice's loudness, 0...1.
    let level: Double
    var style: AudioLevelBarsStyle = .listening
    var maximumHeight: CGFloat = 16
    /// Draw this moment, at the targets (no smoothing history), for snapshots.
    var fixedTime: TimeInterval? = nil

    /// Holds the bars' heights between frames. A plain object (not
    /// observed), so moving the bars never invalidates the view by itself;
    /// the timeline redraws it.
    @State private var barHeightFollower = AudioBarHeightFollower()

    var body: some View {
        if let fixedTime {
            AudioLevelBarStrip(
                heights: AudioBarSmoothing.targetHeights(level: level, time: fixedTime, maximumHeight: maximumHeight),
                style: style,
                maximumHeight: maximumHeight
            )
        } else {
            TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { timelineContext in
                let targets = AudioBarSmoothing.targetHeights(
                    level: level,
                    time: timelineContext.date.timeIntervalSinceReferenceDate,
                    maximumHeight: maximumHeight
                )
                AudioLevelBarStrip(
                    heights: barHeightFollower.advance(to: timelineContext.date, toward: targets),
                    style: style,
                    maximumHeight: maximumHeight
                )
            }
        }
    }
}

/// The bars' heights between frames (see AudioLevelBars).
final class AudioBarHeightFollower {
    private var heights: [CGFloat] = []
    private var lastAdvanceDate: Date?

    func advance(to date: Date, toward targets: [CGFloat]) -> [CGFloat] {
        if heights.count != targets.count {
            heights = Array(repeating: CognifyDesign.Motion.audioBarMinimumHeight, count: targets.count)
        }
        let elapsedSeconds = lastAdvanceDate.map { date.timeIntervalSince($0) } ?? 1.0 / 60.0
        lastAdvanceDate = date
        heights = AudioBarSmoothing.step(heights: heights, toward: targets, elapsedSeconds: elapsedSeconds)
        return heights
    }
}

/// The bars at given heights: what AudioLevelBars draws each frame.
struct AudioLevelBarStrip: View {
    let heights: [CGFloat]
    var style: AudioLevelBarsStyle = .listening
    var maximumHeight: CGFloat = 16

    var body: some View {
        let motion = CognifyDesign.Motion.self
        HStack(alignment: .center, spacing: motion.audioBarGap) {
            ForEach(Array(heights.enumerated()), id: \.offset) { barIndex, height in
                Capsule()
                    .fill(barColor(barIndex: barIndex))
                    .frame(width: motion.audioBarWidth, height: max(motion.audioBarMinimumHeight, min(height, maximumHeight)))
            }
        }
        .frame(height: maximumHeight)
        .accessibilityHidden(true)
    }

    private func barColor(barIndex: Int) -> Color {
        switch style {
        case .listening:
            return CognifyDesign.Palette.primaryText
        case .speaking:
            let across = heights.count > 1 ? Double(barIndex) / Double(heights.count - 1) : 0
            return CognifyDesign.Palette.spectrumRose.mix(with: CognifyDesign.Palette.spectrumAmber, by: across)
        }
    }
}

// MARK: - Thinking Dots

/// Five small dots breathing in turn, left to right: transcribing or thinking.
struct ThinkingDots: View {
    var color: Color = CognifyDesign.Palette.primaryText
    var fixedTime: TimeInterval? = nil

    var body: some View {
        if let fixedTime {
            dots(at: fixedTime)
        } else {
            // Only opacity changes, so 30 fps is smooth.
            TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timelineContext in
                dots(at: timelineContext.date.timeIntervalSinceReferenceDate)
            }
        }
    }

    /// One dot's opacity at `time`: 0.3 → 1 → 0.3 once a period, each dot later than the last.
    static func dotOpacity(dotIndex: Int, time: TimeInterval) -> Double {
        let motion = CognifyDesign.Motion.self
        let phase = GlowTiming.positiveFraction((time - Double(dotIndex) * motion.thinkingDotStagger) / motion.thinkingDotPeriod)
        let minimum = motion.thinkingDotMinimumOpacity
        return minimum + (1 - minimum) * (0.5 - 0.5 * cos(2 * .pi * phase))
    }

    private func dots(at time: TimeInterval) -> some View {
        let motion = CognifyDesign.Motion.self
        return HStack(spacing: motion.thinkingDotDiameter) {
            ForEach(0..<motion.thinkingDotCount, id: \.self) { dotIndex in
                Circle()
                    .fill(color)
                    .frame(width: motion.thinkingDotDiameter, height: motion.thinkingDotDiameter)
                    .opacity(Self.dotOpacity(dotIndex: dotIndex, time: time))
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Thinking")
    }
}

// MARK: - Voice Activity Indicator

/// The voice's state as one small indicator: bars while listening (the
/// microphone) or speaking (the voice), dots while thinking, nothing
/// otherwise. Switching from bars to dots collapses the bars into the dots.
struct VoiceActivityIndicator: View {
    let state: GlowState
    /// The microphone's level while listening, 0...1 (speaking's level comes with the state).
    var microphoneLevel: Double = 0
    var maximumBarHeight: CGFloat = 16
    var fixedTime: TimeInterval? = nil

    var body: some View {
        ZStack {
            switch state {
            case .listening:
                AudioLevelBars(level: microphoneLevel, style: .listening, maximumHeight: maximumBarHeight, fixedTime: fixedTime)
                    .transition(.collapsingIntoDots)
            case .speaking(let level):
                AudioLevelBars(level: level, style: .speaking, maximumHeight: maximumBarHeight, fixedTime: fixedTime)
                    .transition(.collapsingIntoDots)
            case .thinking:
                ThinkingDots(fixedTime: fixedTime)
                    .transition(.opacity.combined(with: .scale(scale: 1.6)))
            case .idle, .screenCaptureFlash, .drawingLive, .highlight:
                EmptyView()
            }
        }
        .frame(height: maximumBarHeight)
        .animation(CognifyDesign.Motion.islandContentCrossFade, value: state.kind)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityDescription)
    }

    private var accessibilityDescription: String {
        switch state {
        case .listening: "Listening"
        case .thinking: "Thinking"
        case .speaking: "Speaking"
        case .idle, .screenCaptureFlash, .drawingLive, .highlight: ""
        }
    }
}

private extension AnyTransition {
    /// Bars squeezing flat and narrow toward the middle as they fade.
    static var collapsingIntoDots: AnyTransition {
        AnyTransition.opacity.combined(with: .modifier(
            active: NonUniformScaleModifier(horizontalScale: 0.4, verticalScale: 0.2, anchor: .center),
            identity: NonUniformScaleModifier(horizontalScale: 1, verticalScale: 1, anchor: .center)
        ))
    }
}

private struct NonUniformScaleModifier: ViewModifier {
    let horizontalScale: CGFloat
    let verticalScale: CGFloat
    let anchor: UnitPoint

    func body(content: Content) -> some View {
        content.scaleEffect(x: horizontalScale, y: verticalScale, anchor: anchor)
    }
}
