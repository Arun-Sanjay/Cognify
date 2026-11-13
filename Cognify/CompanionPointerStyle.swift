//
//  CompanionPointerStyle.swift
//  Cognify
//
//  The companion pointer's look: five colours (Settings › Companion) and the
//  pointer itself, drawn like a premium cursor:
//
//    • a body lit from above: a lighter tint at the tip, the full colour,
//      then a touch of the next spectrum colour at the tail
//    • a crisp light rim, like the white outline of the system cursor
//    • a soft glow in its own colour, plus a tight dark shadow so it holds
//      up on light backgrounds
//
//  The colours are Cognify's own spectrum (Phase 1, "ink and living light";
//  DesignSystem.swift): Violet, the one accent, is the default, then Indigo,
//  Rose and Mint. Amber is left out on purpose: it means "almost" or a hint
//  elsewhere, and a pointer shouldn't look like a warning. Black is graphite
//  with a silver rim (Pro Black).
//
//  Curzor's choices (blue, purple, red, green) still load, as the spectrum
//  colour nearest each, so a saved choice never falls back to the default.
//

import SwiftUI

enum CompanionPointerColor: CaseIterable, Identifiable, Hashable, RawRepresentable {
    case violet
    case indigo
    case rose
    case mint
    case black

    static let defaultColor: CompanionPointerColor = .violet

    /// Saved in UserDefaults under this name. The old names map onto the
    /// spectrum: purple → Violet, blue → Indigo, red → Rose, green → Mint.
    init?(rawValue: String) {
        switch rawValue {
        case "violet", "purple": self = .violet
        case "indigo", "blue": self = .indigo
        case "rose", "red": self = .rose
        case "mint", "green": self = .mint
        case "black": self = .black
        default: return nil
        }
    }

    var rawValue: String {
        switch self {
        case .violet: "violet"
        case .indigo: "indigo"
        case .rose: "rose"
        case .mint: "mint"
        case .black: "black"
        }
    }

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .violet: "Violet"
        case .indigo: "Indigo"
        case .rose: "Rose"
        case .mint: "Mint"
        case .black: "Black"
        }
    }

    /// The main colour: the spectrum's own (black is graphite).
    var baseColor: Color {
        switch self {
        case .violet: CognifyDesign.Palette.spectrumViolet
        case .indigo: CognifyDesign.Palette.spectrumIndigo
        case .rose: CognifyDesign.Palette.spectrumRose
        case .mint: CognifyDesign.Palette.spectrumMint
        case .black: Color(hex: 0x1B1B22)
        }
    }

    /// The lit tip of the body.
    var highlightColor: Color {
        switch self {
        case .violet: Color(hex: 0xD6BEFF)
        case .indigo: Color(hex: 0xB6BEFF)
        case .rose: Color(hex: 0xFFAFCD)
        case .mint: Color(hex: 0xA9F4DE)
        case .black: Color(hex: 0x4A4B55)
        }
    }

    /// The tail of the body: leaning toward the next colour round the
    /// spectrum (Violet toward Indigo, Rose toward Amber), so even one
    /// colour carries a little of the living-light gradient.
    var shadeColor: Color {
        switch self {
        case .violet: Color(hex: 0x8470FA)
        case .indigo: Color(hex: 0x5C62EC)
        case .rose: Color(hex: 0xFF6F7E)
        case .mint: Color(hex: 0x33C6C2)
        case .black: Color(hex: 0x0B0B0F)
        }
    }

    /// The body's gradient, tip to tail.
    var bodyGradientColors: [Color] {
        [highlightColor, baseColor, shadeColor]
    }

    /// The outline: white for colours, the wallpaper's silver for black.
    var rimColor: Color {
        self == .black ? CognifyDesign.Palette.silver.opacity(0.9) : .white.opacity(0.95)
    }

    var glowColor: Color {
        self == .black ? CognifyDesign.Palette.silver.opacity(0.32) : baseColor.opacity(0.6)
    }

    /// Accents next to the pointer: black uses silver.
    var accentColor: Color {
        self == .black ? CognifyDesign.Palette.silver : baseColor
    }

    /// The edge of the label capsule while pointing. The capsule itself is
    /// solid ink, so the label is legible on anything (white text on Violet
    /// would be 3.4:1, under WCAG AA); the rim ties it to the pointer.
    var labelRimColor: Color {
        self == .black ? CognifyDesign.Palette.strongHairline : baseColor.opacity(0.55)
    }
}

/// The pointer, `size` wide and tall-ish, its tip at the top-left corner.
struct CompanionPointerView: View {
    let pointerColor: CompanionPointerColor
    var size: CGSize = CGSize(width: 16, height: 18)

    var body: some View {
        let shape = CompanionPointerShape()
        shape
            .fill(LinearGradient(
                colors: pointerColor.bodyGradientColors,
                startPoint: .topLeading,
                endPoint: .bottom
            ))
            .overlay(
                // Thin enough at cursor size that the body reads solid, not hollow.
                shape.stroke(pointerColor.rimColor, style: StrokeStyle(lineWidth: max(0.8, size.width * 0.055), lineJoin: .round))
            )
            .frame(width: size.width, height: size.height)
            .shadow(color: .black.opacity(0.35), radius: 1.2, y: 0.8)
            .shadow(color: pointerColor.glowColor, radius: 6)
            .accessibilityHidden(true)
    }
}

/// Cognify's pointer: an arrowhead tilted like a mouse cursor.
struct CompanionPointerShape: Shape {
    func path(in rect: CGRect) -> Path {
        var pointerPath = Path()
        pointerPath.move(to: CGPoint(x: rect.minX, y: rect.minY))
        pointerPath.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY * 0.62))
        pointerPath.addLine(to: CGPoint(x: rect.width * 0.45, y: rect.height * 0.66))
        pointerPath.addLine(to: CGPoint(x: rect.width * 0.22, y: rect.maxY))
        pointerPath.closeSubpath()
        return pointerPath
    }
}

/// The colour picker row in Settings: five swatches, like the accent colour
/// choice in System Settings, with a ring around the selected one.
struct CompanionPointerColorPicker: View {
    @Binding var selection: CompanionPointerColor

    var body: some View {
        HStack(spacing: 12) {
            ForEach(CompanionPointerColor.allCases) { pointerColor in
                let isSelected = selection == pointerColor
                Button { selection = pointerColor } label: {
                    ZStack {
                        Circle()
                            .fill(LinearGradient(
                                colors: pointerColor.bodyGradientColors,
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ))
                            .overlay(Circle().strokeBorder(pointerColor.rimColor.opacity(0.5), lineWidth: 1))
                            .frame(width: 22, height: 22)
                        // A neutral ring: the swatches are the colours, so the
                        // selection mark mustn't be one of them.
                        Circle()
                            .strokeBorder(CognifyDesign.Palette.primaryText.opacity(isSelected ? 0.9 : 0), lineWidth: 2)
                            .frame(width: 30, height: 30)
                    }
                    .frame(width: 30, height: 30)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help(pointerColor.displayName)
                .accessibilityLabel(pointerColor.displayName)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .pointingHandCursorOnHover()
            }
        }
        .animation(.easeOut(duration: 0.15), value: selection)
    }
}
