//
//  CursorCompanionView.swift
//  Cognify
//
//  The companion that rides next to the mouse cursor during a voice turn
//  (or all the time, with Settings › "Keep the companion next to your
//  cursor"): a small pointer in the user's colour (Violet by default) plus a
//  pill that shows what it's doing. The pill only appears when there's
//  something in it.
//
//    listening     14 white level bars + the words heard so far, Indigo → Violet glow
//    transcribing  thinking dots while Scribe finalizes, full-spectrum glow
//    thinking      thinking dots until the spoken reply starts, full-spectrum glow
//    speaking      Rose → Amber bars following the voice, a glow that follows it too
//    (notice)      a short message for a few seconds: a camera for a
//                  screenshot or a search on screen, a soft-red tint for a problem
//
//  The pill is solid ink, never glass, so it reads over anything ("ink and
//  living light", docs/cognify-plan.md §7); its edge carries the state's
//  glow (DesignGlow.swift).
//
//  When Claude points (a point_at event), the companion leaves the cursor and
//  flies to the target (on whichever display it is): 0.7 s ease-in-out along
//  a gentle arc, a spring settle at the tip, two spectrum ripple rings, then
//  the label beside it and a faint halo while it stays
//  (`CompanionPointerFlight` has the timings). The next point in the same
//  reply flies on from there, so a walkthrough moves from spot to spot.
//  Where and when it points is the coordinator's (pointerTarget); this file
//  only draws it.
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

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: !hasSomethingToShow)) { timelineContext in
            let mouseLocation = NSEvent.mouseLocation
            let animationTime = timelineContext.date.timeIntervalSinceReferenceDate
            if let pointerTarget = companionCoordinator.pointerTarget {
                if screenFrameInGlobalCoordinates.contains(pointerTarget.globalPoint) {
                    PointingCompanionView(
                        targetPointInView: viewPoint(fromGlobal: pointerTarget.globalPoint),
                        startPointInView: flightStartPointInView(for: pointerTarget, mouseLocation: mouseLocation),
                        label: pointerTarget.label,
                        pointerColor: companionCoordinator.companionPointerColor,
                        animationTime: animationTime,
                        activityIndicator: pointingLabelIndicator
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
                companionBody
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
    private var companionBody: some View {
        HStack(alignment: .center, spacing: 6) {
            CompanionPointerView(pointerColor: companionCoordinator.companionPointerColor, size: CGSize(width: 14, height: 16))

            // Idle with nothing to say: just the pointer, no empty pill.
            if let pillContent = activityPillContent {
                CompanionActivityPill(content: pillContent)
            }
        }
    }

    /// What the pill says now; nil when there's nothing to say.
    private var activityPillContent: CompanionActivityPill.Content? {
        switch companionCoordinator.activityState {
        case .listening:
            return .listening(
                level: Double(companionCoordinator.microphoneInputLevel),
                words: companionCoordinator.liveTranscriptText
            )
        case .transcribing:
            return .transcribing
        case .thinking:
            return .thinking
        case .speaking:
            return .speaking(level: Double(companionCoordinator.speechOutputLevel))
        case .idle:
            guard let overlayNoticeText = companionCoordinator.overlayNoticeText else { return nil }
            return .notice(text: overlayNoticeText, isProblem: companionCoordinator.overlayNoticeIsProblem)
        }
    }

    /// Beside the pointing label: the voice's state while a voice turn runs,
    /// a notice's icon, or nothing (pointing during a typed turn).
    @ViewBuilder
    private var pointingLabelIndicator: some View {
        switch companionCoordinator.activityState {
        case .listening:
            VoiceActivityIndicator(state: .listening, microphoneLevel: Double(companionCoordinator.microphoneInputLevel), maximumBarHeight: 12)
        case .transcribing, .thinking:
            VoiceActivityIndicator(state: .thinking, maximumBarHeight: 12)
        case .speaking:
            VoiceActivityIndicator(state: .speaking(level: Double(companionCoordinator.speechOutputLevel)), maximumBarHeight: 12)
        case .idle:
            if companionCoordinator.overlayNoticeText != nil {
                CompanionNoticeIcon(isProblem: companionCoordinator.overlayNoticeIsProblem)
            } else {
                EmptyView()
            }
        }
    }
}

// MARK: - Activity Pill

/// The pill beside the pointer: solid ink with the voice state's glow on its edge.
struct CompanionActivityPill: View {
    enum Content: Equatable {
        /// The microphone's level (0...1) and the words heard so far.
        case listening(level: Double, words: String)
        case transcribing
        case thinking
        /// The voice's level as it plays, 0...1.
        case speaking(level: Double)
        /// A short message: a problem ("No audio came from…"), or not
        /// ("Screenshot queued", "Looking for “Sync”…").
        case notice(text: String, isProblem: Bool)
    }

    let content: Content
    /// Draw this moment instead of running timelines (snapshots).
    var fixedTime: TimeInterval? = nil
    var reduceMotion: Bool? = nil

    var body: some View {
        let pillShape = Capsule()
        HStack(spacing: 7) {
            indicator
            if let text = displayedText {
                // At most this wide: a notice wraps to a second line; live
                // words keep their newest end and lose the oldest.
                WidthCappedLayout(maximumWidth: isNotice ? 240 : 220) {
                    Text(text)
                        .font(CognifyDesign.Typography.islandLabel)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(isNotice ? 2 : 1)
                        .truncationMode(isNotice ? .tail : .head)
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background {
            ZStack {
                pillShape.fill(CognifyDesign.Palette.surface1)
                if isProblem {
                    // The spec's error state: a 20% soft-red tint, never a flash.
                    pillShape.fill(CognifyMeaning.wrong.tint(opacity: 0.2))
                }
            }
        }
        .overlay(pillShape.strokeBorder(isProblem ? CognifyMeaning.wrong.rim : CognifyDesign.Palette.strongHairline, lineWidth: 1))
        .spectrumGlowBorder(pillShape, state: glowState, fixedTime: fixedTime, reduceMotion: reduceMotion)
        .shadow(color: .black.opacity(0.35), radius: 8, y: 3)
        .animation(CognifyDesign.Motion.islandContentCrossFade, value: glowState.kind)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var indicator: some View {
        switch content {
        case .listening(let level, _):
            VoiceActivityIndicator(state: .listening, microphoneLevel: level, maximumBarHeight: 14, fixedTime: fixedTime)
        case .transcribing, .thinking:
            VoiceActivityIndicator(state: .thinking, maximumBarHeight: 14, fixedTime: fixedTime)
        case .speaking(let level):
            VoiceActivityIndicator(state: .speaking(level: level), maximumBarHeight: 14, fixedTime: fixedTime)
        case .notice(_, let isProblem):
            CompanionNoticeIcon(isProblem: isProblem)
        }
    }

    private var displayedText: String? {
        switch content {
        case .listening(_, let words): words.isEmpty ? nil : Self.lastWords(of: words)
        case .transcribing, .thinking, .speaking: nil
        case .notice(let text, _): text
        }
    }

    private var isNotice: Bool {
        if case .notice = content { return true }
        return false
    }

    private var isProblem: Bool {
        if case .notice(_, true) = content { return true }
        return false
    }

    /// Glow means state: the voice's three states glow; notices don't.
    private var glowState: GlowState {
        switch content {
        case .listening: .listening
        case .transcribing, .thinking: .thinking
        case .speaking(let level): .speaking(level: level)
        case .notice: .idle
        }
    }

    /// The tail of a long transcript, so the pill stays short.
    static func lastWords(of transcriptText: String) -> String {
        let maximumCharacters = 38
        guard transcriptText.count > maximumCharacters else { return transcriptText }
        return "…" + transcriptText.suffix(maximumCharacters)
    }
}

/// Lays its one view out at most `maximumWidth` wide, and no wider than the
/// view needs. A `.frame(maxWidth:)` can't do both inside the companion,
/// which is sized to fit (`fixedSize`): it either fills the maximum or
/// leaves text on one truncated line instead of wrapping it.
struct WidthCappedLayout: Layout {
    let maximumWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let subview = subviews.first else { return .zero }
        let width = min(proposal.width ?? .infinity, maximumWidth)
        return subview.sizeThatFits(ProposedViewSize(width: width, height: proposal.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

/// A notice's icon: a camera for "Screenshot queued" or a search on screen
/// (Mint, the colour of Cognify looking at the screen), a soft-red mark for a problem.
struct CompanionNoticeIcon: View {
    let isProblem: Bool

    var body: some View {
        Image(systemName: isProblem ? "exclamationmark.circle.fill" : "camera.fill")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(isProblem ? CognifyMeaning.wrong.color : CognifyMeaning.correct.color)
            .accessibilityLabel(isProblem ? "Problem" : "Looking at the screen")
    }
}

// MARK: - Pointing

/// The companion parked on a point_at target, live: it fixes where its
/// flight set off and when (the cursor keeps moving under it), then draws
/// `CompanionPointerFlightView` for each frame of the overlay's timeline.
private struct PointingCompanionView<ActivityIndicator: View>: View {
    let targetPointInView: CGPoint
    /// Where the flight starts, read every frame; nil when neither the
    /// previous target nor the cursor is on this display.
    let startPointInView: CGPoint?
    let label: String
    let pointerColor: CompanionPointerColor
    /// The overlay's timeline clock (seconds).
    let animationTime: TimeInterval
    let activityIndicator: ActivityIndicator

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Set once, on the first frame: a flight never chases the live cursor.
    @State private var departure: PointerDeparture?

    private struct PointerDeparture {
        let startPoint: CGPoint?
        let time: TimeInterval
    }

    var body: some View {
        let flight = CompanionPointerFlight(
            startPoint: departure.map(\.startPoint) ?? startPointInView,
            targetPoint: targetPointInView,
            reduceMotion: reduceMotion
        )
        CompanionPointerFlightView(
            flight: flight,
            elapsed: departure.map { max(0, animationTime - $0.time) } ?? 0,
            time: animationTime,
            label: label,
            pointerColor: pointerColor,
            activityIndicator: activityIndicator
        )
        .onAppear {
            departure = PointerDeparture(startPoint: startPointInView, time: animationTime)
        }
    }
}

/// The pointer's flight to a target and its landing, as pure functions of the
/// time since it set off (`elapsed`, seconds), so the live overlay and the
/// offscreen snapshots draw the same picture for the same moment. The
/// numbers are `CognifyDesign.Motion`'s (spec "Motion", pointer flight):
///
///   0 … 0.7 s    flight along a quadratic Bézier, ease-in-out. The control
///                point sits 20% of the distance off to one side (above the
///                line when it can), so the pointer arcs, like a hand moving,
///                instead of sliding on a rail. It leans a little into the
///                motion and straightens as it lands.
///   0.7 s …      landing: a spring settle (a small pop, anchored at the tip,
///                so the tip never leaves the target) and two spectrum ripple
///                rings over 0.5 s, the second 0.15 s after the first. The
///                label slides in beside the pointer as it lands.
///   after that   a faint spectrum halo breathes round the tip while it stays.
///
/// With no start on this display (the cursor is on another one), or no
/// distance to cover, it fades in at the target over 0.2 s and lands there.
/// Under Reduce Motion it doesn't travel or pop: it fades in at the target,
/// and the rings are one still halo whose opacity pulses (1.6 s).
struct CompanionPointerFlight {
    /// Where the tip sets off; nil fades in at the target.
    let startPoint: CGPoint?
    let targetPoint: CGPoint
    var reduceMotion = false

    private typealias Motion = CognifyDesign.Motion

    /// Fading in at the target instead of flying.
    static let fadeInDuration: Double = 0.2
    /// The second ring starts this long after the first; both end by `pointerRippleDuration`.
    static let rippleRingStagger: Double = 0.15
    /// At most this much lean (degrees, about the tip) at full sideways speed.
    static let maximumLeanDegrees: Double = 10
    /// The settle's pop: how far past full size it springs, and the spring.
    static let settleAmplitude: Double = 0.18
    static let settleResponse: Double = 0.32
    static let settleDampingRatio: Double = 0.42
    /// The label slides this far into place as it fades in.
    static let labelSlideDistance: CGFloat = 6
    static let labelEntranceDuration: Double = 0.22
    /// The resting halo: its radius, its breath and its turn.
    static let haloRadius: CGFloat = 12
    static let haloBreathPeriod: Double = 2.4
    static let haloRotationPeriod: Double = CognifyDesign.Glow.restingRotationPeriod

    /// A flight shorter than this isn't one: the pointer is already there.
    private static let shortestFlightDistance: CGFloat = 2

    /// Whether the pointer travels (rather than fading in at the target).
    var flies: Bool {
        guard !reduceMotion, let startPoint else { return false }
        return hypot(targetPoint.x - startPoint.x, targetPoint.y - startPoint.y) >= Self.shortestFlightDistance
    }

    /// When the tip reaches the target: the landing starts here.
    var arrivalTime: Double {
        flies ? Motion.pointerFlightDuration : Self.fadeInDuration
    }

    /// The Bézier's control point: the flight's midpoint, pushed sideways by
    /// 20% of its length. Sideways means up the screen when the flight has
    /// any sideways part, so arcs rise like a thrown ball; a straight up or
    /// down flight bows to the right.
    var controlPoint: CGPoint {
        guard let startPoint else { return targetPoint }
        let deltaX = targetPoint.x - startPoint.x
        let deltaY = targetPoint.y - startPoint.y
        let distance = hypot(deltaX, deltaY)
        guard distance > 0 else { return targetPoint }
        // A unit vector at right angles to the flight.
        var sidewaysX = -deltaY / distance
        var sidewaysY = deltaX / distance
        // SwiftUI's y grows downward: "up" is negative.
        if sidewaysY > 0.001 || (abs(sidewaysY) <= 0.001 && sidewaysX < 0) {
            sidewaysX = -sidewaysX
            sidewaysY = -sidewaysY
        }
        let offset = distance * Motion.pointerFlightControlPointSidewaysFraction
        return CGPoint(
            x: (startPoint.x + targetPoint.x) / 2 + sidewaysX * offset,
            y: (startPoint.y + targetPoint.y) / 2 + sidewaysY * offset
        )
    }

    /// How far along the curve the tip is, 0...1 (eased).
    func flightProgress(at elapsed: Double) -> Double {
        guard flies else { return 1 }
        let linearProgress = min(max(elapsed / Motion.pointerFlightDuration, 0), 1)
        return UnitCurve.easeInOut.value(at: linearProgress)
    }

    /// Where the pointer's tip is.
    func tipPoint(at elapsed: Double) -> CGPoint {
        guard flies, let startPoint else { return targetPoint }
        return Self.quadraticBezierPoint(start: startPoint, control: controlPoint, end: targetPoint, progress: flightProgress(at: elapsed))
    }

    /// The pointer leans into a sideways flight: most at mid-flight, none at either end.
    func leanDegrees(at elapsed: Double) -> Double {
        guard flies, let startPoint else { return 0 }
        let distance = hypot(targetPoint.x - startPoint.x, targetPoint.y - startPoint.y)
        guard distance > 0 else { return 0 }
        let sidewaysShare = Double((targetPoint.x - startPoint.x) / distance)
        return Self.maximumLeanDegrees * sidewaysShare * sin(.pi * flightProgress(at: elapsed))
    }

    /// The pointer's size: grows in while fading in, then the landing's spring pop.
    func pointerScale(at elapsed: Double) -> Double {
        if reduceMotion { return 1 }
        if elapsed < arrivalTime {
            guard !flies else { return 1 }
            let fadeProgress = UnitCurve.easeOut.value(at: min(max(elapsed / Self.fadeInDuration, 0), 1))
            return 0.6 + 0.4 * fadeProgress
        }
        return 1 + Self.settleAmplitude * Self.dampedSpringOffset(timeSinceStart: elapsed - arrivalTime)
    }

    func pointerOpacity(at elapsed: Double) -> Double {
        guard !flies else { return 1 }
        return UnitCurve.easeOut.value(at: min(max(elapsed / Self.fadeInDuration, 0), 1))
    }

    /// The label's entrance, 0...1: it starts a hair before the tip lands, so
    /// it arrives with the pointer rather than after it.
    func labelProgress(at elapsed: Double) -> Double {
        let sinceLanding = elapsed - arrivalTime + 0.05
        return UnitCurve.easeOut.value(at: min(max(sinceLanding / Self.labelEntranceDuration, 0), 1))
    }

    /// How far the label still has to slide in (points); none under Reduce Motion, where it only fades.
    func labelSlideOffset(at elapsed: Double) -> CGFloat {
        reduceMotion ? 0 : Self.labelSlideDistance * CGFloat(1 - labelProgress(at: elapsed))
    }

    /// One ripple ring at a moment.
    struct RippleRing: Identifiable {
        let id: Int
        let radius: CGFloat
        let lineWidth: CGFloat
        let opacity: Double
        /// The spectrum gradient's turn, so the two rings aren't identical.
        let rotationDegrees: Double
    }

    /// The rings visible now (none before landing or once they've faded).
    func rippleRings(at elapsed: Double) -> [RippleRing] {
        guard !reduceMotion else { return [] }
        let sinceLanding = elapsed - arrivalTime
        let ringCount = Motion.pointerRippleRingCount
        let ringDuration = Motion.pointerRippleDuration - Self.rippleRingStagger * Double(ringCount - 1)
        return (0..<ringCount).compactMap { ringIndex in
            let ringProgress = (sinceLanding - Self.rippleRingStagger * Double(ringIndex)) / ringDuration
            guard ringProgress >= 0, ringProgress < 1 else { return nil }
            let spread = UnitCurve.easeOut.value(at: ringProgress)
            // The second ring travels further, so the two read as a wave, not a double line.
            let finalRadius: CGFloat = ringIndex == 0 ? 30 : 40
            return RippleRing(
                id: ringIndex,
                radius: 7 + (finalRadius - 7) * CGFloat(spread),
                lineWidth: 2.6 - 1.7 * CGFloat(spread),
                opacity: 0.95 * pow(1 - ringProgress, 1.4),
                rotationDegrees: Double(ringIndex) * 140 + 90 * ringProgress
            )
        }
    }

    /// The resting halo's opacity: it fades in as the rings go, then breathes.
    /// `time` is the clock (for the breath and, under Reduce Motion, the pulse).
    func haloOpacity(at elapsed: Double, time: TimeInterval) -> Double {
        let sinceLanding = elapsed - arrivalTime
        let fadeIn = UnitCurve.easeOut.value(at: min(max((sinceLanding - 0.3) / 0.3, 0), 1))
        if reduceMotion {
            return fadeIn * 0.6 * GlowTiming.reducedMotionPulse(time: time)
        }
        let breath = 0.5 + 0.5 * sin(2 * .pi * time / Self.haloBreathPeriod)
        return fadeIn * (0.3 + 0.22 * breath)
    }

    /// The halo's gradient turn (none under Reduce Motion).
    func haloRotationDegrees(time: TimeInterval) -> Double {
        reduceMotion ? 0 : GlowTiming.rotationDegrees(period: Self.haloRotationPeriod, time: time)
    }

    // MARK: Maths

    static func quadraticBezierPoint(start: CGPoint, control: CGPoint, end: CGPoint, progress: Double) -> CGPoint {
        let remaining = CGFloat(1 - progress)
        let travelled = CGFloat(progress)
        return CGPoint(
            x: remaining * remaining * start.x + 2 * remaining * travelled * control.x + travelled * travelled * end.x,
            y: remaining * remaining * start.y + 2 * remaining * travelled * control.y + travelled * travelled * end.y
        )
    }

    /// An underdamped spring let go from rest at its target with a kick:
    /// starts at 0, swings past (+1 at most), back a little, and settles at 0.
    static func dampedSpringOffset(timeSinceStart: Double) -> Double {
        guard timeSinceStart > 0 else { return 0 }
        let naturalFrequency = 2 * .pi / settleResponse
        let dampedFrequency = naturalFrequency * sqrt(1 - settleDampingRatio * settleDampingRatio)
        let decay = exp(-settleDampingRatio * naturalFrequency * timeSinceStart)
        return decay * sin(dampedFrequency * timeSinceStart)
    }
}

/// One frame of the pointing companion, from plain values: the pointer at its
/// place in the flight, the ripple rings and halo round the target, and the
/// label beside it. Fills the overlay (coordinates are the overlay's, top-left origin).
struct CompanionPointerFlightView<ActivityIndicator: View>: View {
    let flight: CompanionPointerFlight
    /// Seconds since the flight set off.
    let elapsed: TimeInterval
    /// The clock, for the halo's slow turn and breath.
    let time: TimeInterval
    let label: String
    let pointerColor: CompanionPointerColor
    let activityIndicator: ActivityIndicator

    static var pointerSize: CGSize { CGSize(width: 16, height: 18) }

    var body: some View {
        let tipPoint = flight.tipPoint(at: elapsed)
        let targetPoint = flight.targetPoint
        let labelProgress = flight.labelProgress(at: elapsed)

        ZStack(alignment: .topLeading) {
            haloRing
                .position(targetPoint)
            ForEach(flight.rippleRings(at: elapsed)) { rippleRing in
                Circle()
                    .stroke(Self.spectrumRingGradient(rotationDegrees: rippleRing.rotationDegrees), lineWidth: rippleRing.lineWidth)
                    .frame(width: rippleRing.radius * 2, height: rippleRing.radius * 2)
                    .opacity(rippleRing.opacity)
                    .position(targetPoint)
            }

            CompanionPointerView(pointerColor: pointerColor, size: Self.pointerSize)
                .scaleEffect(flight.pointerScale(at: elapsed), anchor: .topLeading)
                .rotationEffect(.degrees(flight.leanDegrees(at: elapsed)), anchor: .topLeading)
                .opacity(flight.pointerOpacity(at: elapsed))
                .offset(x: tipPoint.x, y: tipPoint.y)

            pointingLabel
                .fixedSize()
                .opacity(labelProgress)
                .offset(
                    x: targetPoint.x + Self.pointerSize.width + 6 - flight.labelSlideOffset(at: elapsed),
                    y: targetPoint.y + 12
                )
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .allowsHitTesting(false)
    }

    private var haloRing: some View {
        let diameter = CompanionPointerFlight.haloRadius * 2
        return Circle()
            .stroke(Self.spectrumRingGradient(rotationDegrees: flight.haloRotationDegrees(time: time)), lineWidth: 1.5)
            .frame(width: diameter, height: diameter)
            .opacity(flight.haloOpacity(at: elapsed, time: time))
    }

    /// The label: solid ink so it reads on anything, its rim in the pointer's colour.
    private var pointingLabel: some View {
        HStack(spacing: 6) {
            activityIndicator
            Text(label)
                .font(CognifyDesign.Typography.islandLabel.weight(.semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(CognifyDesign.Palette.surface1))
        .overlay(Capsule().strokeBorder(pointerColor.labelRimColor, lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 8, y: 3)
        .accessibilityElement(children: .combine)
    }

    /// Cognify's spectrum round a ring, closed back to Indigo so there's no seam.
    static func spectrumRingGradient(rotationDegrees: Double) -> AngularGradient {
        AngularGradient(
            colors: CognifyDesign.Palette.spectrum + [CognifyDesign.Palette.spectrumIndigo],
            center: .center,
            angle: .degrees(rotationDegrees)
        )
    }
}
