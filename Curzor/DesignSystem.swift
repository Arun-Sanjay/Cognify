//
//  DesignSystem.swift
//  Curzor
//
//  "Pro Black": Curzor's design language, approved by the user on 2026-10-16.
//  It is built to look like Apple made it for the MacBook Pro, matching the
//  "Pro Black" wallpaper (black capsules with silver rim light). The layout
//  and behavior came from the HeyClicky references; the look doesn't.
//
//  The rules, each from research:
//  - Black surfaces, not glass. Apple's Dynamic Island is opaque black so it
//    reads as part of the hardware. On a dark background it gets a thin "key
//    line" (HIG, Live Activities); here that line is styled as the
//    wallpaper's rim light: brighter on the sides, fading along the bottom.
//  - Liquid Glass only on controls that float over content (footer buttons,
//    the message box), never on content, and never glass on glass (WWDC25
//    "Meet Liquid Glass"). Needs macOS 26; older systems get a material.
//  - Concentric corners: an inner radius is the outer radius minus the
//    padding between them (WWDC25 "Get to know the new design system").
//  - Monochrome silver text on black; Apple's dark-mode blue only for the
//    unread dot and the send button.
//  - SF Pro at macOS sizes, nothing lighter than Regular (HIG, Typography).
//  - Springs for all motion: a little overshoot opening, none closing,
//    interruptible (WWDC23 "Animate with springs"; boring.notch's values).
//

import AppKit
import SwiftUI

enum CurzorDesign {
    enum Palette {
        /// The island, matching the hardware notch exactly.
        static let notchBlack = Color(hex: 0x000000)
        /// The open island's body is black Liquid Glass (user's choice, 2026-10-16):
        /// a translucent black base, then glass tinted black on top.
        static let islandBodyOpacity: Double = 0.7
        static let islandGlassTintOpacity: Double = 0.9
        /// The full app's content pane: a hair above black, so floating glass reads.
        static let contentBlack = Color(hex: 0x0A0A0B)

        // Silver text on black (white at fixed opacities, like label colors).
        static let primaryText = Color.white.opacity(0.92)
        static let secondaryText = Color.white.opacity(0.55)
        static let tertiaryText = Color.white.opacity(0.35)
        /// The wallpaper's rim highlight: cool silver (#5D5D67 at full glow, brightened).
        static let silver = Color(hex: 0xD9DCE3)

        /// Graphite capsules for hover and selection, each with its own faint rim.
        static let hoverFill = Color.white.opacity(0.06)
        static let hoverRim = Color.white.opacity(0.08)
        static let selectedFill = Color.white.opacity(0.11)
        static let selectedRim = Color.white.opacity(0.18)

        /// Apple's dark-mode system blue. Only for unread and send.
        static let accent = Color(hex: 0x0A84FF)

        static let userBubble = Color.white.opacity(0.10)
        static let codeBlockBackground = Color.white.opacity(0.05)
        static let problem = Color(hex: 0xFF6961)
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
    }

    /// SF Pro at macOS text sizes (default text is 13 pt).
    enum Typography {
        static let title = Font.system(size: 17, weight: .semibold)
        static let rowTitle = Font.system(size: 14, weight: .semibold)
        static let rowPreview = Font.system(size: 13)
        static let body = Font.system(size: 13)
        /// Message text in conversations, a step up from body for reading.
        static let messageBody = Font.system(size: 14)
        static let meta = Font.system(size: 11, weight: .medium)
        static let islandLabel = Font.system(size: 12, weight: .semibold)
        static let code = Font.system(size: 12, design: .monospaced)
    }

    enum Motion {
        /// Opening: a little overshoot, so it feels alive (bounce well under 0.3).
        static let islandOpen = Animation.spring(response: 0.38, dampingFraction: 0.8)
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
        overlay(shape.strokeBorder(RimLightGradient.diagonal(intensity: intensity), lineWidth: CurzorDesign.Metrics.rimLineWidth))
    }

    /// Content entering as the island grows: sharpens from a blur and scales up slightly.
    func islandContentEntrance(isPresented: Bool) -> some View {
        self
            .blur(radius: isPresented ? 0 : CurzorDesign.Motion.contentEntranceBlurRadius)
            .scaleEffect(isPresented ? 1 : CurzorDesign.Motion.contentEntranceScale, anchor: .top)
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

/// A capsule or circle control on Liquid Glass (macOS 26), or a graphite
/// fill with a rim on older systems. For controls only, never content.
struct GlassControlBackground<S: Shape & InsettableShape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        if #available(macOS 26.0, *) {
            content.glassEffect(.regular.interactive(), in: shape)
        } else {
            content
                .background(shape.fill(Color.white.opacity(0.08)))
                .rimLit(shape, intensity: 0.7)
        }
    }
}

extension View {
    func glassControl<S: Shape & InsettableShape>(in shape: S) -> some View {
        modifier(GlassControlBackground(shape: shape))
    }
}

/// Groups glass controls so they sample and morph together (macOS 26).
struct GlassControlGroup<Content: View>: View {
    var spacing: CGFloat = 8
    @ViewBuilder let content: () -> Content

    var body: some View {
        if #available(macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content() }
        } else {
            content()
        }
    }
}

// MARK: - Blur (older systems' fallback, and the full app)

/// A behind-window blur.
struct BehindWindowBlur: NSViewRepresentable {
    var material: NSVisualEffectView.Material = .hudWindow

    func makeNSView(context: Context) -> NSVisualEffectView {
        let visualEffectView = NSVisualEffectView()
        visualEffectView.material = material
        visualEffectView.blendingMode = .behindWindow
        visualEffectView.state = .active
        visualEffectView.appearance = NSAppearance(named: .darkAqua)
        return visualEffectView
    }

    func updateNSView(_ visualEffectView: NSVisualEffectView, context: Context) {
        visualEffectView.material = material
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
