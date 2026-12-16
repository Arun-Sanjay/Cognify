//
//  DesignSystem.swift
//  Cognify
//
//  "Ink and living light" (Cognify Phase 1, 2026-11-13; docs/cognify-plan.md
//  §7): Curzor's "Pro Black" evolved, not replaced. The user asked for Wispr
//  Flow's dark theme plus an Apple-Intelligence-style colourful glow, "a
//  really advanced AI that's more friendly and not just black", and said the
//  current UI is fine. So the shapes, layout and black island stay; what
//  changes is the ink palette (a hint of blue in the blacks, cards a step
//  lighter), one Violet accent instead of Apple blue, Cognify's own five-
//  colour spectrum for glow, and glow that means state (listening, thinking,
//  speaking, looking at the screen, drawing on it).
//
//  Where things are:
//  - Tokens (colours, type, metrics, motion, glow recipe numbers): this file.
//  - Shared views built from them: DesignGlow.swift (GlowState, the spectrum
//    glow border, shimmer text), DesignVoiceIndicators.swift (audio bars,
//    thinking dots), DesignCards.swift (cards, overlines, hero metrics, the
//    Sample badge, meaning colours), DesignCharts.swift (sparkline, streak
//    heat map).
//  - The screen-edge glow: EdgeGlow.metal + EdgeGlowOverlayController.swift.
//  - Offscreen pictures of all of it: tools/ui-snapshots/run.sh.
//
//  Kept from Pro Black (approved by the user on 2026-10-16), built to look
//  like Apple made it for the MacBook Pro, matching the "Pro Black"
//  wallpaper (black capsules with silver rim light). The layout and behavior
//  came from the HeyClicky references; the look doesn't.
//
//  The rules, each from research:
//  - Black surfaces, not glass. Apple's Dynamic Island is opaque black so it
//    reads as part of the hardware. On a dark background it gets a thin "key
//    line" (HIG, Live Activities); here that line is styled as the
//    wallpaper's rim light: brighter on the sides, fading along the bottom.
//  - Liquid Glass only on controls that float over content (footer buttons,
//    the message box), never on content, and never glass on glass (WWDC25
//    "Meet Liquid Glass"). The app targets macOS 27, so there's no fallback.
//  - Concentric corners: an inner radius is the outer radius minus the
//    padding between them (WWDC25 "Get to know the new design system").
//  - Near-white text on ink at three levels; one accent, Violet (it replaced
//    Apple's dark-mode blue in Phase 1), for buttons, focus, links,
//    selection, the unread dot and send.
//  - SF Pro at macOS sizes, nothing lighter than Regular (HIG, Typography).
//    New York (the system serif) only for the tutor's prose in the full
//    window, SF Pro Rounded for numbers, SF Mono for code.
//  - Springs for all motion: a little overshoot opening, none closing,
//    interruptible (WWDC23 "Animate with springs"; boring.notch's values).
//  - Text contrast meets WCAG AA (4.5:1) on every surface: the spec's 40%
//    tertiary text measured 3.8:1, so it is 48% (4.9:1 on cards).
//

import AppKit
import SwiftUI

enum CognifyDesign {
    enum Palette {
        /// The island, mini and open alike, matching the hardware notch
        /// exactly: solid, not glass (Curzor's open island was black Liquid
        /// Glass, the user's choice on 2026-10-16; the Phase 1 spec asks for
        /// a solid fill, so it reads as the notch growing, over anything).
        static let notchBlack = Color(hex: 0x000000)
        // Ink: the window and the two surfaces on it, each a step lighter.
        // A touch of blue keeps them from reading as flat gray-black.
        /// The full window's background.
        static let windowBackground = Color(hex: 0x0B0B0F)
        /// The full app's content pane (an older name, used by many views):
        /// the window colour, a hair above black so floating glass reads.
        static let contentBlack = windowBackground
        /// Panels and wells on the window: the composer, the inspector.
        static let surface1 = Color(hex: 0x141419)
        /// Cards (`CognifyCard`).
        static let surface2 = Color(hex: 0x1B1B22)
        /// The top of a card, where the light falls.
        static let surface2Lit = Color(hex: 0x22222B)
        /// The top of a page, fading to the window colour: ink with some depth, not a flat sheet.
        static let windowBackgroundLit = Color(hex: 0x14141C)
        /// A 1 px edge between ink surfaces; the strong one for hover and focus.
        static let hairline = Color.white.opacity(0.08)
        static let strongHairline = Color.white.opacity(0.14)

        // Text on ink. Primary is Apple's off-white; the other two are white at
        // fixed opacities, like label colors, so they work on any surface.
        static let primaryText = Color(hex: 0xF5F5F7)
        static let secondaryText = Color.white.opacity(0.64)
        /// 48%, not the spec's 40%: 40% measured 3.8:1 on cards, under WCAG
        /// AA's 4.5:1 for small text; 48% is 4.9:1 on cards, 5.0:1 on the window.
        static let tertiaryText = Color.white.opacity(0.48)
        /// The wallpaper's rim highlight: cool silver (#5D5D67 at full glow, brightened).
        static let silver = Color(hex: 0xD9DCE3)

        // Cognify's own spectrum, for glow and gradients only (never text
        // backgrounds). Deliberately not Apple's Siri colours
        // (#BC82F3 #F5B9EA #8D9FFF #AA6EEE #FF6778 #FFBA71 #C686FF), so the
        // glow reads as Cognify, not as Siri.
        static let spectrumIndigo = Color(hex: 0x6C7CFF)
        static let spectrumViolet = Color(hex: 0xA56BFF)
        static let spectrumRose = Color(hex: 0xFF5C9A)
        static let spectrumAmber = Color(hex: 0xFFB15C)
        static let spectrumMint = Color(hex: 0x3FE0B0)
        /// The five in order around the ring (the glow closes it back to Indigo).
        static let spectrum: [Color] = [spectrumIndigo, spectrumViolet, spectrumRose, spectrumAmber, spectrumMint]

        /// The one UI accent: buttons, focus ring, links, selection, the
        /// unread dot and send. Violet replaced Apple's #0A84FF in Phase 1.
        static let accent = spectrumViolet
        /// Text on an accent fill. White on Violet is 3.4:1 (fine for an icon,
        /// under AA for words); ink on Violet is 5.8:1.
        static let textOnAccent = Color(hex: 0x0B0B0F)

        /// Graphite capsules for hover, each with its own faint rim; selection
        /// is a Violet tint (the accent marks what's selected).
        static let hoverFill = Color.white.opacity(0.06)
        static let hoverRim = hairline
        static let selectedFill = spectrumViolet.opacity(0.18)
        static let selectedRim = spectrumViolet.opacity(0.36)

        static let userBubble = Color.white.opacity(0.10)
        static let codeBlockBackground = Color.white.opacity(0.05)

        // Meaning colours (see `CognifyMeaning` in DesignCards.swift).
        /// Right.
        static let correct = spectrumMint
        /// A hint, or "almost".
        static let almost = spectrumAmber
        /// Wrong: a soft red, never a full-screen flash.
        static let wrong = Color(hex: 0xFF6464)
        /// Neutral information.
        static let info = spectrumIndigo
        /// Errors and warnings in the UI (an older name): the soft red.
        static let problem = wrong
    }

    enum Metrics {
        // Island: notch-sized and invisible when idle; grows out of the notch.
        static let compactIslandWidth: CGFloat = 440
        static let compactIslandMaximumVisibleRows = 6
        static let compactFooterHeight: CGFloat = 54
        static let expandedIslandSize = CGSize(width: 875, height: 562)
        /// Concave curves where the island's top edge meets the menu bar.
        static let islandTopFlareRadius: CGFloat = 8
        static let miniIslandBottomCornerRadius: CGFloat = 14
        static let compactIslandBottomCornerRadius: CGFloat = 24
        static let expandedIslandBottomCornerRadius: CGFloat = 28
        /// Even inner margin; inner corners are concentric with the outer ones.
        static let islandContentMargin: CGFloat = 12
        /// Each side of the mini island while voice is active (idle: none, just the notch).
        static let miniIslandActiveWingWidth: CGFloat = 104
        /// Idle with a Quick Step Guide: the current step (left) needs room to read.
        static let miniIslandGuideWingWidth: CGFloat = 150
        /// Chats shown under the guide card in compact (the rest scroll).
        static let compactIslandVisibleRowsWithGuide = 3
        /// Displays without a notch: a floating pill this far below the menu bar.
        static let floatingPillTopGap: CGFloat = 6
        static let floatingPillHeaderHeight: CGFloat = 38
        static let fallbackNotchWidth: CGFloat = 187
        static let fallbackMenuBarHeight: CGFloat = 32

        // Chat row (one component, two densities)
        static let islandRowHeight: CGFloat = 58
        static let sidebarRowHeight: CGFloat = 52
        static let islandAvatarDiameter: CGFloat = 36
        static let sidebarAvatarDiameter: CGFloat = 32
        /// Compact island bottom radius (24) minus the content margin (12).
        static let rowCornerRadius: CGFloat = 12
        static let unreadDotDiameter: CGFloat = 7
        static let screenshotThumbnailSize = CGSize(width: 30, height: 36)
        /// Row radius (12) minus the thumbnail's inset (6).
        static let screenshotThumbnailCornerRadius: CGFloat = 6

        // Window and controls
        static let sidebarWidth: CGFloat = 256
        /// Expanded island: the sidebar card's radius, concentric with the
        /// island's bottom corners (28) minus the content margin (12).
        static let expandedSidebarCornerRadius: CGFloat = 16
        static let controlHeight: CGFloat = 30
        static let circleButtonDiameter: CGFloat = 30
        static let messageBubbleCornerRadius: CGFloat = 18
        static let rimLineWidth: CGFloat = 1

        // Cards (`CognifyCard`): continuous corners, a 1 px hairline.
        static let cardCornerRadius: CGFloat = 16
        static let cardPadding: CGFloat = 20
        /// Space between cards in a grid or stack.
        static let cardSpacing: CGFloat = 16
    }

    /// SF Pro at macOS text sizes (default text is 13 pt); New York for the
    /// tutor's prose, SF Pro Rounded for numbers, SF Mono for code.
    enum Typography {
        static let title = Font.system(size: 17, weight: .semibold)
        static let rowTitle = Font.system(size: 14, weight: .semibold)
        static let rowPreview = Font.system(size: 13)
        static let body = Font.system(size: 13)
        /// Message text in conversations, a step up from body for reading.
        static let messageBody = Font.system(size: 14)
        static let meta = Font.system(size: 11, weight: .medium)
        /// Pill and island text: glanceable, so medium rather than semibold.
        static let islandLabel = Font.system(size: 12, weight: .medium)
        /// SF Mono 12.5.
        static let code = Font.system(size: 12.5, design: .monospaced)

        /// Card and section titles: 11 semibold, uppercase, +0.06 em
        /// (`overlineStyle()` applies all three).
        static let overline = Font.system(size: 11, weight: .semibold)
        /// 0.06 em at 11 pt.
        static let overlineTracking: CGFloat = 11 * 0.06

        /// The tutor's explanations in the full window: New York 15 on a 22 pt
        /// line (`tutorProseStyle()`), the sans-plus-serif warmth Wispr Flow
        /// has, in a native font. The island keeps SF Pro: it's small and glanceable.
        static let tutorProse = Font.system(size: 15, design: .serif)
        static let tutorProseLineHeight: CGFloat = 22

        /// Stats: SF Pro Rounded semibold with monospaced digits, so a number
        /// changing in place (`.contentTransition(.numericText())`) doesn't jiggle.
        static func metric(size: CGFloat) -> Font {
            Font.system(size: size, weight: .semibold, design: .rounded).monospacedDigit()
        }
        /// A card's one big number.
        static let heroMetric = metric(size: 34)
        /// A smaller stat beside other text.
        static let inlineMetric = metric(size: 17)
    }

    enum Motion {
        /// The island morph (spec: response 0.38, damping 0.82): a little
        /// overshoot opening, so it feels alive (bounce well under 0.3).
        static let islandOpen = Animation.spring(response: 0.38, dampingFraction: 0.82)
        /// The island's content cross-fading while its outline morphs.
        static let islandContentCrossFade = Animation.easeInOut(duration: 0.15)
        /// Closing: no overshoot.
        static let islandClose = Animation.spring(response: 0.32, dampingFraction: 1.0)
        /// Mini wings widening for voice.
        static let wingResize = Animation.spring(response: 0.34, dampingFraction: 0.82)
        /// Content sharpens from a blur and scales up from 96% as the shape grows.
        static let contentEntranceBlurRadius: CGFloat = 12
        static let contentEntranceScale: CGFloat = 0.96
        static let rowSelectionFlash: Double = 0.07
        /// Hover delays the user approved (from HeyClicky's timing).
        static let hoverOpenDelay: Double = 0.05
        static let compactHoverCloseDelay: Double = 0.07
        static let expandedHoverCloseDelay: Double = 0.15
        /// The expanded island growing into the full window (an AppKit frame animation).
        static let fullAppMorphDuration: Double = 0.45

        // Audio bars (`AudioLevelBars`): quick to rise, slow to fall, so speech
        // reads as lively but the bars don't flicker between syllables.
        static let audioBarCount = 14
        static let audioBarWidth: CGFloat = 2
        static let audioBarGap: CGFloat = 2
        static let audioBarMinimumHeight: CGFloat = 3
        /// Each 60 Hz frame a bar moves this share of the way to its target
        /// going up, and the second share going down.
        static let audioBarRiseFractionPerFrame: Double = 0.55
        static let audioBarFallFractionPerFrame: Double = 0.22

        // Thinking dots (`ThinkingDots`).
        static let thinkingDotCount = 5
        static let thinkingDotDiameter: CGFloat = 3
        /// Each dot's opacity goes 0.3 → 1 → 0.3 once a period, the next dot 0.12 s later.
        static let thinkingDotPeriod: Double = 1.2
        static let thinkingDotStagger: Double = 0.12
        static let thinkingDotMinimumOpacity: Double = 0.3

        // Pointer flight (the companion flying to a point).
        static let pointerFlightDuration: Double = 0.7
        /// The quadratic Bézier's control point, offset sideways by this share of the flight.
        static let pointerFlightControlPointSidewaysFraction: CGFloat = 0.2
        /// Two spectrum ripple rings over this long once it lands.
        static let pointerRippleDuration: Double = 0.5
        static let pointerRippleRingCount = 2

        /// Numbers count rather than swap when they change.
        static let numberChange = Animation.snappy(duration: 0.35)
    }

    /// The glow recipes (spec "Glow recipes"). `GlowState` in DesignGlow.swift
    /// says which colours and pace each app state uses; these are the numbers.
    enum Glow {
        // The component glow: three strokes of one angular gradient.
        static let sharpStrokeWidth: CGFloat = 1.5
        static let softStrokeWidth: CGFloat = 4
        static let softStrokeBlurRadius: CGFloat = 4
        static let softStrokeOpacity: Double = 0.7
        static let bloomStrokeWidth: CGFloat = 10
        static let bloomStrokeBlurRadius: CGFloat = 14
        static let bloomStrokeOpacity: Double = 0.45
        /// How far the bloom reaches past the shape's edge: half the bloom
        /// stroke plus its blur, about three blur radii. The glow's layer is
        /// grown by this much so `drawingGroup()` doesn't clip it.
        static let bloomReach: CGFloat = bloomStrokeWidth / 2 + bloomStrokeBlurRadius * 3

        /// One full turn of the gradient at rest, and while thinking.
        static let restingRotationPeriod: Double = 6
        static let thinkingRotationPeriod: Double = 2.5
        /// The gradient's stops get new random places this often, each move
        /// easing in and out over `stopDriftEaseDuration`, so they overlap.
        static let stopDriftInterval: Double = 0.4
        static let stopDriftEaseDuration: Double = 0.7
        /// How far a stop may drift from its even place (a share of the ring).
        static let stopDriftAmplitude: Double = 0.07

        /// Glow states crossfade into each other over this long.
        static let stateCrossFadeDuration: Double = 0.3
        /// `fadesOutTopEdge` (the island): the glow fades in over this far down from the top edge.
        static let topEdgeFadeHeight: CGFloat = 18

        /// Reduce Motion: no rotation, no sweep, a static gradient whose
        /// opacity pulses once in this long.
        static let reducedMotionPulsePeriod: Double = 1.6
        static let reducedMotionPulseMinimumOpacity: Double = 0.55

        // Writing-Tools-style shimmer (`ShimmerText`).
        static let shimmerBandWidthFraction: CGFloat = 0.3
        /// One linear sweep left to right, then a pause before the next.
        static let shimmerSweepDuration: Double = 1.4
        static let shimmerPauseDuration: Double = 0.3

        // The screen-edge glow (EdgeGlow.metal): alpha = intensity · exp(−d/σ).
        static let edgeSigmaListening: CGFloat = 18
        static let edgeSigmaThinking: CGFloat = 28
        static let edgeSigmaSpeaking: CGFloat = 16
        static let edgeSigmaDrawingLive: CGFloat = 14
        static let edgeSigmaScreenCaptureFlash: CGFloat = 22
        /// One turn of the edge's hue round the screen. Slower than the
        /// component glow's: a screen's edge is about twenty times an island's,
        /// so the same turn rate would race past the eye.
        static let edgeRestingHueRotationPeriod: Double = 9
        static let edgeThinkingHueRotationPeriod: Double = 4.5
        static let edgeFadeInDuration: Double = 0.35
        static let edgeFadeOutDuration: Double = 0.6
        /// Looking at the screen: a mint flash round the edges (also a privacy cue).
        static let screenCaptureFlashDuration: Double = 0.3
        /// The rounded corners of a MacBook's built-in display, in points
        /// (macOS doesn't publish it; this matches the menu bar's corners).
        /// External displays are square.
        static let builtInDisplayCornerRadius: CGFloat = 10
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}

// MARK: - Type Styles

extension View {
    /// An overline (a card's or section's title): 11 semibold, uppercase,
    /// +0.06 em, tertiary. Uppercased by the text case, not by changing the
    /// string, so VoiceOver reads the words rather than spelling capitals.
    func overlineStyle() -> some View {
        font(CognifyDesign.Typography.overline)
            .textCase(.uppercase)
            .tracking(CognifyDesign.Typography.overlineTracking)
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
    }

    /// The tutor's prose in the full window: New York 15 on an exact 22 pt
    /// line (macOS 26's `lineHeight`, so it holds whatever the font's own leading).
    func tutorProseStyle() -> some View {
        font(CognifyDesign.Typography.tutorProse)
            .lineHeight(.exact(points: CognifyDesign.Typography.tutorProseLineHeight))
    }
}

// MARK: - Island Shape

/// The island outline. On a notch display the top edge is flush with the top
/// of the screen and curves outward into it (the notch growing out of the
/// menu bar); on other displays the top corners are rounded like the bottom
/// ones (a floating pill). All radii animate, so the shape can morph.
struct IslandShape: Shape {
    var topFlareRadius: CGFloat
    var topCornerRadius: CGFloat = 0
    var bottomCornerRadius: CGFloat

    var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, CGFloat> {
        get { AnimatablePair(AnimatablePair(topFlareRadius, topCornerRadius), bottomCornerRadius) }
        set {
            topFlareRadius = newValue.first.first
            topCornerRadius = newValue.first.second
            bottomCornerRadius = newValue.second
        }
    }

    func path(in rect: CGRect) -> Path {
        let flare = min(topFlareRadius, rect.width / 4, rect.height / 2)
        let bodyMinX = rect.minX + flare
        let bodyMaxX = rect.maxX - flare
        let bodyWidth = bodyMaxX - bodyMinX
        let bottomRadius = min(bottomCornerRadius, bodyWidth / 2, rect.height / 2)
        let topRadius = min(topCornerRadius, bodyWidth / 2, rect.height / 2)

        var path = Path()
        if flare > 0 {
            path.move(to: CGPoint(x: rect.minX, y: rect.minY))
            path.addQuadCurve(to: CGPoint(x: bodyMinX, y: rect.minY + flare), control: CGPoint(x: bodyMinX, y: rect.minY))
        } else {
            path.move(to: CGPoint(x: bodyMinX, y: rect.minY + topRadius))
        }
        path.addLine(to: CGPoint(x: bodyMinX, y: rect.maxY - bottomRadius))
        path.addQuadCurve(to: CGPoint(x: bodyMinX + bottomRadius, y: rect.maxY), control: CGPoint(x: bodyMinX, y: rect.maxY))
        path.addLine(to: CGPoint(x: bodyMaxX - bottomRadius, y: rect.maxY))
        path.addQuadCurve(to: CGPoint(x: bodyMaxX, y: rect.maxY - bottomRadius), control: CGPoint(x: bodyMaxX, y: rect.maxY))
        if flare > 0 {
            path.addLine(to: CGPoint(x: bodyMaxX, y: rect.minY + flare))
            path.addQuadCurve(to: CGPoint(x: rect.maxX, y: rect.minY), control: CGPoint(x: bodyMaxX, y: rect.minY))
        } else {
            path.addLine(to: CGPoint(x: bodyMaxX, y: rect.minY + topRadius))
            path.addQuadCurve(to: CGPoint(x: bodyMaxX - topRadius, y: rect.minY), control: CGPoint(x: bodyMaxX, y: rect.minY))
            path.addLine(to: CGPoint(x: bodyMinX + topRadius, y: rect.minY))
            path.addQuadCurve(to: CGPoint(x: bodyMinX, y: rect.minY + topRadius), control: CGPoint(x: bodyMinX, y: rect.minY))
        }
        path.closeSubpath()
        return path
    }
}

// MARK: - Rim Light

/// The wallpaper's rim light as a stroke: none at the very top (where the
/// island merges into the menu bar), brightest down the sides, fading along
/// the bottom, like light falling on a black capsule from above.
struct RimLightGradient {
    static func vertical(intensity: Double = 1) -> LinearGradient {
        LinearGradient(
            stops: [
                .init(color: .white.opacity(0), location: 0),
                .init(color: .white.opacity(0.30 * intensity), location: 0.12),
                .init(color: .white.opacity(0.16 * intensity), location: 0.6),
                .init(color: .white.opacity(0.06 * intensity), location: 1),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
    }

    /// For small round things (avatars, buttons): lit from the top left.
    static func diagonal(intensity: Double = 1) -> LinearGradient {
        LinearGradient(
            colors: [.white.opacity(0.42 * intensity), .white.opacity(0.06 * intensity)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
}

extension View {
    /// A rim-lit edge on any shape: a 1 pt stroke lit from the top left.
    func rimLit<S: InsettableShape>(_ shape: S, intensity: Double = 1) -> some View {
        overlay(shape.strokeBorder(RimLightGradient.diagonal(intensity: intensity), lineWidth: CognifyDesign.Metrics.rimLineWidth))
    }

    /// Content entering as the island grows: sharpens from a blur and scales up slightly.
    func islandContentEntrance(isPresented: Bool) -> some View {
        self
            .blur(radius: isPresented ? 0 : CognifyDesign.Motion.contentEntranceBlurRadius)
            .scaleEffect(isPresented ? 1 : CognifyDesign.Motion.contentEntranceScale, anchor: .top)
            .opacity(isPresented ? 1 : 0)
    }
}

/// Blur + scale + fade, as a transition between island presentations.
struct IslandContentTransitionModifier: ViewModifier {
    let isActive: Bool

    func body(content: Content) -> some View {
        content.islandContentEntrance(isPresented: !isActive)
    }
}

extension AnyTransition {
    static var islandContent: AnyTransition {
        .modifier(
            active: IslandContentTransitionModifier(isActive: true),
            identity: IslandContentTransitionModifier(isActive: false)
        )
    }
}

// MARK: - Glass Controls

/// A capsule or circle control on Liquid Glass. For controls only, never content.
struct GlassControlBackground<S: Shape & InsettableShape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        content.glassEffect(.regular.interactive(), in: shape)
    }
}

extension View {
    func glassControl<S: Shape & InsettableShape>(in shape: S) -> some View {
        modifier(GlassControlBackground(shape: shape))
    }
}

/// Groups glass controls so they sample and morph together.
struct GlassControlGroup<Content: View>: View {
    var spacing: CGFloat = 8
    @ViewBuilder let content: () -> Content

    var body: some View {
        GlassEffectContainer(spacing: spacing) { content() }
    }
}

// MARK: - Cursor

extension View {
    /// Shows the pointing-hand cursor while hovering an interactive control.
    func pointingHandCursorOnHover() -> some View {
        modifier(PointingHandCursorOnHover())
    }
}

/// Push on hover, pop on leave, and also pop if the control disappears while
/// hovered (a row that opens its chat, Close, Keep): its hover never ends
/// then, and the hand would otherwise stay until something else popped it.
private struct PointingHandCursorOnHover: ViewModifier {
    @State private var hasPushedCursor = false

    func body(content: Content) -> some View {
        content
            .onHover { isHovering in
                if isHovering, !hasPushedCursor {
                    NSCursor.pointingHand.push()
                    hasPushedCursor = true
                } else if !isHovering, hasPushedCursor {
                    NSCursor.pop()
                    hasPushedCursor = false
                }
            }
            .onDisappear {
                if hasPushedCursor {
                    NSCursor.pop()
                    hasPushedCursor = false
                }
            }
    }
}
