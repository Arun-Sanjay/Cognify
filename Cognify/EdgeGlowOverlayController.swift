//
//  EdgeGlowOverlayController.swift
//  Cognify
//
//  The screen-edge glow: light round the edges of every display that says
//  what Cognify is doing (docs/cognify-plan.md §7, "Glow means state").
//
//  API (main actor; not wired to app state yet):
//
//      let edgeGlow = EdgeGlowOverlayController()
//      edgeGlow.start()                      // once at launch: a panel per display, all ordered out
//      edgeGlow.show(.listening)             // fades in over 0.35 s (ease-out)
//      edgeGlow.show(.thinking)              // a new look crossfades from the old one
//      edgeGlow.show(.speaking(level: 0.6))  // call again as the level moves: it just follows
//      edgeGlow.flashScreenCapture()         // a 300 ms Mint flash, over whatever is showing
//      edgeGlow.hide()                       // fades out over 0.6 s (ease-in), then orders the panels out
//      edgeGlow.stop()                       // at quit
//
//  `show(.idle)` is `hide()`, and `show(.screenCaptureFlash)` is
//  `flashScreenCapture()`: the flash is a moment, not a state, so after it
//  the glow is whatever was showing before (often thinking, since Claude
//  takes screenshots mid-turn), or nothing.
//
//  What each state looks like is in `GlowState` (DesignGlow.swift); the
//  numbers are `CognifyDesign.Glow`; the pixels are EdgeGlow.metal.
//
//  The panels (one per display, rebuilt when displays change):
//  - borderless, non-activating, never key or main, ignore the mouse:
//    clicks go straight through to the user's apps;
//  - on every Space and beside full-screen apps;
//  - at `.floating − 2`: above normal windows, below Cognify's own live
//    canvas (.floating − 1), floating guide (.floating), island
//    (.statusBar) and pointer (.popUpMenu), so the glow never washes over
//    Cognify's controls. The menu bar sits above it (it shows through
//    macOS 26's clear menu bar);
//  - ordered out whenever nothing glows, so idle costs nothing.
//
//  Kept out of the screenshots Claude sees: ScreenCaptureService's
//  `captureAllDisplays` filters out every window of Cognify's own bundle
//  (`SCContentFilter(display:excludingApplications:exceptingWindows:)`), and
//  only the live canvas's panels are ever let back in. These panels belong
//  to Cognify, so they're excluded like the island and the pointer.
//  `sharingType = .none` also keeps them out of other apps' captures that
//  still honour it.
//

import AppKit
import SwiftUI

// MARK: - Controller

@MainActor
final class EdgeGlowOverlayController {
    /// Above normal windows, under every Cognify panel (see the header).
    static let glowPanelLevel = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue - 2)

    private let overlayModel = EdgeGlowOverlayModel()
    private var glowPanels: [NSPanel] = []
    private var screenParametersObserver: NSObjectProtocol?
    /// What `show(_:)` last asked for (idle after `hide()`).
    private(set) var requestedState: GlowState = .idle
    private var screenCaptureFlashEndTask: Task<Void, Never>?
    private var orderOutTask: Task<Void, Never>?
    /// When the last hide's fade finishes, so a flash ending mid-fade waits for it.
    private var fadeOutEndsAt: Date?

    func start() {
        rebuildGlowPanelsForCurrentScreens()
        screenParametersObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in self?.rebuildGlowPanelsForCurrentScreens() }
        }
    }

    func stop() {
        if let screenParametersObserver {
            NotificationCenter.default.removeObserver(screenParametersObserver)
        }
        screenParametersObserver = nil
        screenCaptureFlashEndTask?.cancel()
        orderOutTask?.cancel()
        glowPanels.forEach { $0.orderOut(nil) }
        glowPanels.removeAll()
        requestedState = .idle
        overlayModel.reset()
    }

    /// Shows `state` round every display's edges, fading in or crossfading
    /// from the current look.
    func show(_ state: GlowState) {
        switch state {
        case .idle:
            hide()
        case .screenCaptureFlash:
            flashScreenCapture()
        case .listening, .thinking, .speaking, .drawingLive, .highlight:
            guard state != requestedState else { return }
            requestedState = state
            fadeOutEndsAt = nil
            orderGlowPanelsIn()
            overlayModel.persistentState = state
            if overlayModel.persistentOpacity < 1 {
                withAnimation(.easeOut(duration: CognifyDesign.Glow.edgeFadeInDuration)) {
                    overlayModel.persistentOpacity = 1
                }
            }
        }
    }

    /// Fades the glow out over 0.6 s, then orders the panels out (unless
    /// something shows again first). A flash in progress finishes.
    func hide() {
        guard requestedState != .idle else { return }
        requestedState = .idle
        withAnimation(.easeIn(duration: CognifyDesign.Glow.edgeFadeOutDuration)) {
            overlayModel.persistentOpacity = 0
        }
        fadeOutEndsAt = Date().addingTimeInterval(CognifyDesign.Glow.edgeFadeOutDuration)
        orderGlowPanelsOutWhenNothingShows(after: CognifyDesign.Glow.edgeFadeOutDuration)
    }

    /// Cognify just looked at the screen: a 300 ms Mint flash round the edges
    /// (a privacy cue as much as feedback). Call it when the capture happens.
    func flashScreenCapture() {
        orderGlowPanelsIn()
        overlayModel.screenCaptureFlashStartedAt = Date()
        screenCaptureFlashEndTask?.cancel()
        screenCaptureFlashEndTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(CognifyDesign.Glow.screenCaptureFlashDuration))
            guard !Task.isCancelled, let self else { return }
            overlayModel.screenCaptureFlashStartedAt = nil
            let remainingFadeOut = fadeOutEndsAt.map { max(0, $0.timeIntervalSinceNow) } ?? 0
            orderGlowPanelsOutWhenNothingShows(after: remainingFadeOut)
        }
    }

    // MARK: Panels

    private var somethingShows: Bool {
        requestedState.isGlowing || overlayModel.screenCaptureFlashStartedAt != nil
    }

    private func orderGlowPanelsIn() {
        orderOutTask?.cancel()
        orderOutTask = nil
        for glowPanel in glowPanels where !glowPanel.isVisible {
            glowPanel.orderFrontRegardless()
        }
    }

    /// After `delay` (a fade finishing), orders the panels out and drops the
    /// look, so the surface's timeline stops, if nothing has shown since.
    private func orderGlowPanelsOutWhenNothingShows(after delay: TimeInterval) {
        orderOutTask?.cancel()
        orderOutTask = Task { [weak self] in
            if delay > 0 {
                try? await Task.sleep(for: .seconds(delay + 0.05))
            }
            guard !Task.isCancelled, let self, !somethingShows else { return }
            glowPanels.forEach { $0.orderOut(nil) }
            overlayModel.reset()
        }
    }

    private func rebuildGlowPanelsForCurrentScreens() {
        glowPanels.forEach { $0.orderOut(nil) }
        glowPanels = NSScreen.screens.map(makeGlowPanel(coveringScreen:))
        if somethingShows {
            glowPanels.forEach { $0.orderFrontRegardless() }
        }
    }

    private func makeGlowPanel(coveringScreen screen: NSScreen) -> NSPanel {
        let glowPanel = EdgeGlowPanel(
            contentRect: screen.frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        glowPanel.isOpaque = false
        glowPanel.backgroundColor = .clear
        glowPanel.hasShadow = false
        glowPanel.ignoresMouseEvents = true
        glowPanel.level = Self.glowPanelLevel
        glowPanel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        glowPanel.sharingType = .none

        let hostingView = NSHostingView(rootView: EdgeGlowOverlayView(
            overlayModel: overlayModel,
            displayCornerRadius: Self.displayCornerRadius(of: screen)
        ))
        // The glow hugs the physical edge, notch and menu bar included.
        hostingView.safeAreaRegions = []
        // The panel's size comes from the screen, never from the SwiftUI
        // content. With the default sizing options an idle glow (an empty
        // view) shrinks the window to 0×0, and nothing ever grows it back,
        // so no glow or screenshot flash would ever show.
        hostingView.sizingOptions = []
        hostingView.frame = NSRect(origin: .zero, size: screen.frame.size)
        glowPanel.contentView = hostingView
        glowPanel.setFrame(screen.frame, display: false)
        return glowPanel
    }

    /// A MacBook's built-in display (it has the notch) has rounded corners;
    /// external displays are square.
    private static func displayCornerRadius(of screen: NSScreen) -> CGFloat {
        screen.safeAreaInsets.top > 0 ? CognifyDesign.Glow.builtInDisplayCornerRadius : 0
    }
}

/// A borderless panel that never becomes key or main, so it can't take focus.
private final class EdgeGlowPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

// MARK: - Model

/// What every display's glow panel draws; one model shared by all of them.
final class EdgeGlowOverlayModel: ObservableObject {
    /// The look. It stays the last one shown while it fades out, so it fades as it was.
    @Published var persistentState: GlowState = .idle
    /// The look's fade: animated to 1 on show, to 0 on hide.
    @Published var persistentOpacity: Double = 0
    /// When the current screen-capture flash began, while one is showing.
    @Published var screenCaptureFlashStartedAt: Date?

    func reset() {
        persistentState = .idle
        persistentOpacity = 0
        screenCaptureFlashStartedAt = nil
    }
}

// MARK: - Views

/// One display's glow: the look (crossfading when it changes) with the
/// capture flash over it.
struct EdgeGlowOverlayView: View {
    @ObservedObject var overlayModel: EdgeGlowOverlayModel
    let displayCornerRadius: CGFloat

    var body: some View {
        ZStack {
            ScreenEdgeGlowSurface(state: overlayModel.persistentState, cornerRadius: displayCornerRadius)
                .id(overlayModel.persistentState.kind)
                .transition(.opacity)
                .opacity(overlayModel.persistentOpacity)
            if let flashStartedAt = overlayModel.screenCaptureFlashStartedAt {
                TimelineView(.animation) { timelineContext in
                    ScreenEdgeGlowSurface(
                        state: .screenCaptureFlash,
                        cornerRadius: displayCornerRadius,
                        intensityScale: ScreenEdgeGlowSurface.screenCaptureFlashEnvelope(
                            elapsed: timelineContext.date.timeIntervalSince(flashStartedAt)
                        )
                    )
                }
            }
        }
        .animation(.easeInOut(duration: CognifyDesign.Glow.stateCrossFadeDuration), value: overlayModel.persistentState.kind)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The edge glow for one state, drawn by EdgeGlow.metal over the whole view
/// (a screen). A pure view of plain values, so it renders offscreen too:
/// tools/ui-snapshots passes its own compiled shader library and a fixed time.
struct ScreenEdgeGlowSurface: View {
    static let shaderFunctionName = "cognifyScreenEdgeGlow"

    let state: GlowState
    var cornerRadius: CGFloat = 0
    /// Scales the state's intensity (the capture flash's envelope).
    var intensityScale: Double = 1
    /// Draw this moment instead of running a timeline (snapshots).
    var fixedTime: TimeInterval? = nil
    /// Nil follows the system's Reduce Motion setting.
    var reduceMotion: Bool? = nil
    /// The app's default.metallib (Xcode compiles EdgeGlow.metal into it).
    var shaderLibrary: ShaderLibrary = .default

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    private var isReducedMotion: Bool { reduceMotion ?? systemReduceMotion }
    /// It moves when its hue turns (or, under Reduce Motion, pulses instead).
    private var moves: Bool { state.edgeHueRotationPeriod != nil }

    var body: some View {
        if state.isGlowing, intensityScale > 0 {
            if let fixedTime {
                glow(at: fixedTime)
            } else {
                TimelineView(.animation(minimumInterval: isReducedMotion ? 1.0 / 30.0 : 1.0 / 60.0, paused: !moves)) { timelineContext in
                    glow(at: timelineContext.date.timeIntervalSinceReferenceDate)
                }
            }
        }
    }

    /// The capture flash over its 300 ms: up in 60 ms, held, down by the end.
    static func screenCaptureFlashEnvelope(elapsed: TimeInterval) -> Double {
        let duration = CognifyDesign.Glow.screenCaptureFlashDuration
        let riseDuration = 0.06
        let fallStart = 0.14
        guard elapsed > 0, elapsed < duration else { return 0 }
        if elapsed < riseDuration {
            let rise = elapsed / riseDuration
            return 1 - (1 - rise) * (1 - rise)
        }
        if elapsed < fallStart { return 1 }
        let fall = (elapsed - fallStart) / (duration - fallStart)
        return 1 - fall * fall
    }

    private func glow(at time: TimeInterval) -> some View {
        let huePhase = isReducedMotion ? 0 : GlowTiming.rotationDegrees(period: state.edgeHueRotationPeriod, time: time) / 360
        let pulse = (isReducedMotion && moves) ? GlowTiming.reducedMotionPulse(time: time) : 1
        let intensity = state.edgeIntensity * intensityScale * pulse
        let edgeColors = state.edgeColors
        let shaderFunction = ShaderFunction(library: shaderLibrary, name: Self.shaderFunctionName)
        let sigma = state.edgeSigma
        let cornerRadius = cornerRadius

        return GeometryReader { geometry in
            // A near-transparent canvas for the shader to replace. colorEffect
            // skips fully clear pixels, so it can't be Color.clear; and if the
            // shader library were ever missing, SwiftUI draws the input as is:
            // this is invisible, where an opaque fill would cover the screen.
            Rectangle()
                .fill(Color.black.opacity(0.001))
                .colorEffect(Shader(function: shaderFunction, arguments: [
                    .float2(geometry.size),
                    .float(cornerRadius),
                    .float(sigma),
                    .float(intensity),
                    .float(huePhase),
                    .color(edgeColors[0]),
                    .color(edgeColors[1]),
                    .color(edgeColors[2]),
                    .color(edgeColors[3]),
                    .color(edgeColors[4]),
                ]))
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
