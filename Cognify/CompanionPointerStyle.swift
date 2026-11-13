//
//  CompanionPointerStyle.swift
//  Cognify
//
//  The companion pointer's look: five colors (Settings › Companion) and the
//  pointer itself, drawn like a premium cursor:
//
//    • a body lit from above (a lighter tint at the tip, the full color below)
//    • a crisp light rim, like the white outline of the system cursor
//    • a soft glow in its own color, plus a tight dark shadow so it holds
//      up on light backgrounds
//
//  Black follows Pro Black: a graphite-to-black body with a silver rim
//  instead of a white one, and a faint silver glow.
//

import SwiftUI

enum CompanionPointerColor: String, CaseIterable, Identifiable {
    case blue
    case red
    case green
    case purple
    case black

    static let defaultColor: CompanionPointerColor = .blue

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .blue: "Blue"
        case .red: "Red"
        case .green: "Green"
        case .purple: "Purple"
        case .black: "Black"
        }
    }

    /// The main color (Apple's dark-mode system colors; black is near-black).
    var baseColor: Color {
        switch self {
        case .blue: Color(hex: 0x0A84FF)
        case .red: Color(hex: 0xFF453A)
        case .green: Color(hex: 0x30D158)
        case .purple: Color(hex: 0xBF5AF2)
        case .black: Color(hex: 0x0B0B0D)
        }
    }

    /// The lit top of the body.
    var highlightColor: Color {
        switch self {
        case .blue: Color(hex: 0x6CB8FF)
        case .red: Color(hex: 0xFF8A80)
        case .green: Color(hex: 0x7FE89A)
        case .purple: Color(hex: 0xDDA2F8)
        case .black: Color(hex: 0x4A4B52)
        }
    }

    /// The outline: white for colors, the wallpaper's silver for black.
    var rimColor: Color {
        self == .black ? CognifyDesign.Palette.silver.opacity(0.9) : .white.opacity(0.95)
    }

    var glowColor: Color {
        self == .black ? CognifyDesign.Palette.silver.opacity(0.35) : baseColor.opacity(0.6)
    }

    /// Accents next to the pointer (pointing ring, speaking bars): black uses silver.
    var accentColor: Color {
        self == .black ? CognifyDesign.Palette.silver : baseColor
    }

    /// The label capsule while pointing.
    var labelFill: Color {
        self == .black ? Color(hex: 0x0B0B0D).opacity(0.94) : baseColor.opacity(0.94)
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
                colors: [pointerColor.highlightColor, pointerColor.baseColor],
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

/// The color picker row in Settings: five swatches, like the accent color
/// choice in System Settings, with a ring around the selected one.
struct CompanionPointerColorPicker: View {
    @Binding var selection: CompanionPointerColor

    var body: some View {
        HStack(spacing: 12) {
            ForEach(CompanionPointerColor.allCases) { pointerColor in
                Button { selection = pointerColor } label: {
                    ZStack {
                        Circle()
                            .fill(LinearGradient(
                                colors: [pointerColor.highlightColor, pointerColor.baseColor],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ))
                            .overlay(Circle().strokeBorder(pointerColor.rimColor.opacity(0.5), lineWidth: 1))
                            .frame(width: 22, height: 22)
                        Circle()
                            .strokeBorder(Color.white.opacity(selection == pointerColor ? 0.9 : 0), lineWidth: 2)
                            .frame(width: 30, height: 30)
                    }
                    .frame(width: 30, height: 30)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help(pointerColor.displayName)
                .accessibilityLabel(pointerColor.displayName)
            }
        }
        .animation(.easeOut(duration: 0.15), value: selection)
    }
}
