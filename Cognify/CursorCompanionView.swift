//
//  CursorCompanionView.swift
//  Cognify
//
//  The companion that rides next to the mouse cursor during a voice turn
//  (or all the time, with Settings › "Keep the companion next to your
//  cursor"): a small blue pointer plus a pill that shows what it's doing.
//  The pill only appears when there's something in it.
//
//    listening     live mic level bars + the words heard so far
//    transcribing  "…" while Scribe finalizes
//    thinking      spinner until the spoken reply starts
//    speaking      animated sound bars
//    (notice)      a short message for a few seconds (problem, or "Screenshot queued")
//
//  When Claude points (a point_at event), the companion leaves the cursor and flies to
//  the target (on whichever display it is), shows the label there with a
//  pulsing ring, and stays a few seconds. The next point in the same reply
//  flies on from there, so a walkthrough moves from spot to spot.
//
//  Each display has its own overlay panel; the companion is drawn only on
//  the display the cursor (or the pointing target) is on. Position updates
//  run on a TimelineView that is paused whenever there is nothing to show.
//

import SwiftUI

struct CursorCompanionView: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    /// This overlay's display, in AppKit global coordinates (bottom-left origin).
    let screenFrameInGlobalCoordinates: CGRect

    /// Where the companion sits relative to the cursor tip, in points.
    private static let offsetFromCursor = CGSize(width: 18, height: 20)

    private var hasSomethingToShow: Bool {
        // Always-visible mode hides the idle pointer while the user types,
        // like macOS hides the mouse cursor, until the mouse moves.
        (companionCoordinator.companionAlwaysVisible && !companionCoordinator.isCompanionHiddenWhileTyping)
            || companionCoordinator.activityState != .idle
            || companionCoordinator.overlayNoticeText != nil
            || companionCoordinator.pointerTarget != nil
    }

    /// Idle with nothing to say: just the pointer, no empty pill.
    private var showsActivityPill: Bool {
        companionCoordinator.activityState != .idle || companionCoordinator.overlayNoticeText != nil
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: !hasSomethingToShow)) { timelineContext in
            let mouseLocation = NSEvent.mouseLocation
            if let pointerTarget = companionCoordinator.pointerTarget {
                if screenFrameInGlobalCoordinates.contains(pointerTarget.globalPoint) {
                    PointingCompanionView(
                        targetPointInView: viewPoint(fromGlobal: pointerTarget.globalPoint),
                        startPointInView: flightStartPointInView(for: pointerTarget, mouseLocation: mouseLocation),
                        label: pointerTarget.label,
                        pointerColor: companionCoordinator.companionPointerColor,
                        animationTime: timelineContext.date.timeIntervalSinceReferenceDate,
                        activityIndicator: activityIndicator(animationTime: timelineContext.date.timeIntervalSinceReferenceDate)
                    )
                    .id(pointerTarget.identifier)
                }
            } else if hasSomethingToShow && screenFrameInGlobalCoordinates.contains(mouseLocation) {
                // AppKit's origin is bottom-left; SwiftUI's is top-left.
                let cursorPointInView = CGPoint(
                    x: mouseLocation.x - screenFrameInGlobalCoordinates.minX,
                    y: screenFrameInGlobalCoordinates.maxY - mouseLocation.y
                )
                // Pin the companion's top-left corner just below-right of the cursor tip.
                companionBody(animationTime: timelineContext.date.timeIntervalSinceReferenceDate)
                    .fixedSize()
                    .offset(
                        x: cursorPointInView.x + Self.offsetFromCursor.width,
                        y: cursorPointInView.y + Self.offsetFromCursor.height
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .frame(width: screenFrameInGlobalCoordinates.width, height: screenFrameInGlobalCoordinates.height)
        .allowsHitTesting(false)
    }

    /// A walkthrough flies from point to point: from the previous target when
    /// it's on this display, else from the cursor; nil (fade in) when neither is here.
    private func flightStartPointInView(for pointerTarget: CompanionPointerTarget, mouseLocation: CGPoint) -> CGPoint? {
        if let previousGlobalPoint = pointerTarget.previousGlobalPoint,
           screenFrameInGlobalCoordinates.contains(previousGlobalPoint) {
            return viewPoint(fromGlobal: previousGlobalPoint)
        }
        return screenFrameInGlobalCoordinates.contains(mouseLocation) ? viewPoint(fromGlobal: mouseLocation) : nil
    }

    /// AppKit global (bottom-left origin) → this overlay's SwiftUI coordinates (top-left origin).
    private func viewPoint(fromGlobal globalPoint: CGPoint) -> CGPoint {
        CGPoint(
            x: globalPoint.x - screenFrameInGlobalCoordinates.minX,
            y: screenFrameInGlobalCoordinates.maxY - globalPoint.y
        )
    }

    @ViewBuilder
    private func companionBody(animationTime: TimeInterval) -> some View {
        HStack(alignment: .center, spacing: 6) {
            CompanionPointerView(pointerColor: companionCoordinator.companionPointerColor, size: CGSize(width: 14, height: 16))

            if showsActivityPill {
                activityPill(animationTime: animationTime)
            }
        }
    }

    private func activityPill(animationTime: TimeInterval) -> some View {
        HStack(spacing: 6) {
            activityIndicator(animationTime: animationTime)
            if let overlayNoticeText = companionCoordinator.overlayNoticeText,
               companionCoordinator.activityState == .idle {
                Text(overlayNoticeText)
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(2)
                    .frame(maxWidth: 240, alignment: .leading)
            } else if companionCoordinator.activityState == .listening,
                      !companionCoordinator.liveTranscriptText.isEmpty {
                Text(Self.lastWords(of: companionCoordinator.liveTranscriptText))
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(1)
                    .frame(maxWidth: 200, alignment: .leading)
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(Color.black.opacity(0.78), in: Capsule())
    }

    @ViewBuilder
    private func activityIndicator(animationTime: TimeInterval) -> some View {
        switch companionCoordinator.activityState {
        case .listening:
            SoundLevelBars(
                barHeights: Self.listeningBarHeights(
                    inputLevel: CGFloat(companionCoordinator.microphoneInputLevel),
                    animationTime: animationTime
                ),
                barColor: .red
            )
        case .transcribing:
            Text("…").font(.system(size: 13, weight: .bold))
        case .thinking:
            ProgressView()
                .controlSize(.small)
                .tint(.white)
        case .speaking:
            SoundLevelBars(
                barHeights: Self.speakingBarHeights(animationTime: animationTime),
                barColor: companionCoordinator.companionPointerColor.accentColor
            )
        case .idle:
            if companionCoordinator.overlayNoticeText != nil && !companionCoordinator.overlayNoticeIsProblem {
                Image(systemName: "camera.fill")
                    .foregroundStyle(.white)
            } else if companionCoordinator.overlayNoticeText != nil {
                Image(systemName: "exclamationmark.circle.fill")
                    .foregroundStyle(.orange)
            } else {
                // Pointing during a typed turn: nothing to indicate besides the label.
                EmptyView()
            }
        }
    }

    /// Bars follow the real microphone level, with a little per-bar wobble.
    private static func listeningBarHeights(inputLevel: CGFloat, animationTime: TimeInterval) -> [CGFloat] {
        (0..<5).map { barIndex in
            let wobble = (sin(animationTime * 9 + Double(barIndex) * 1.3) + 1) / 2
            return 3 + inputLevel * 11 * (0.55 + 0.45 * CGFloat(wobble))
        }
    }

    /// Speech output has no level meter wired up; a gentle animation signals "talking".
    private static func speakingBarHeights(animationTime: TimeInterval) -> [CGFloat] {
        (0..<5).map { barIndex in
            let phase = (sin(animationTime * 7 + Double(barIndex) * 0.9) + 1) / 2
            return 4 + 10 * CGFloat(phase)
        }
    }

    /// The tail of a long transcript, so the pill stays short.
    private static func lastWords(of transcriptText: String) -> String {
        let maximumCharacters = 38
        guard transcriptText.count > maximumCharacters else { return transcriptText }
        return "…" + transcriptText.suffix(maximumCharacters)
    }
}

/// The companion parked on a point_at target: it springs there from the
/// previous target or the cursor (or fades in, when neither is on this display), its tip on
/// the target, with a pulsing ring and the label beside it.
private struct PointingCompanionView<ActivityIndicator: View>: View {
    let targetPointInView: CGPoint
    /// Where the flight starts; nil when the cursor is on another display.
    let startPointInView: CGPoint?
    let label: String
    let pointerColor: CompanionPointerColor
    let animationTime: TimeInterval
    let activityIndicator: ActivityIndicator

    @State private var hasArrived = false

    var body: some View {
        let currentPoint = hasArrived ? targetPointInView : (startPointInView ?? targetPointInView)
        let pulsePhase = CGFloat((sin(animationTime * 4) + 1) / 2)

        ZStack(alignment: .topLeading) {
            Circle()
                .stroke(pointerColor.accentColor.opacity(0.55 - 0.35 * pulsePhase), lineWidth: 2)
                .frame(width: 26 + 14 * pulsePhase, height: 26 + 14 * pulsePhase)
                .offset(x: -(13 + 7 * pulsePhase), y: -(13 + 7 * pulsePhase))
                .opacity(hasArrived ? 1 : 0)

            HStack(alignment: .top, spacing: 6) {
                CompanionPointerView(pointerColor: pointerColor)
                HStack(spacing: 6) {
                    activityIndicator
                    Text(label)
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(pointerColor.labelFill, in: Capsule())
                .overlay(Capsule().strokeBorder(pointerColor.rimColor.opacity(0.35), lineWidth: 1))
                .offset(y: 12)
            }
        }
        .fixedSize()
        .offset(x: currentPoint.x, y: currentPoint.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .opacity(startPointInView == nil && !hasArrived ? 0 : 1)
        .onAppear {
            withAnimation(.spring(response: 0.55, dampingFraction: 0.78)) {
                hasArrived = true
            }
        }
    }
}

/// Five vertical bars of the given heights.
private struct SoundLevelBars: View {
    let barHeights: [CGFloat]
    let barColor: Color

    var body: some View {
        HStack(alignment: .center, spacing: 2) {
            ForEach(Array(barHeights.enumerated()), id: \.offset) { _, barHeight in
                Capsule()
                    .fill(barColor)
                    .frame(width: 3, height: barHeight)
            }
        }
        .frame(height: 16)
    }
}

