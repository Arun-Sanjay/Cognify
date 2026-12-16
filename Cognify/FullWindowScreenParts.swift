//
//  FullWindowScreenParts.swift
//  Cognify
//
//  Pieces every full-window screen shares (Today, Learn, Map, Practice, a
//  subject's page, the prep sheets): the scrolling page, its header, a row
//  of cards that wraps when the window is narrow, a card's title line with
//  its Sample badge, and the two capsule button styles.
//
//  Each screen is split in two: a pure `…ScreenContent` view built from
//  plain values (what tools/ui-snapshots draws: ImageRenderer can't draw a
//  ScrollView's content), and a thin `…View` that scrolls it on the window.
//

import SwiftUI

// MARK: - Page

/// A screen's scrolling page on the window's ink: content in a readable
/// column, centred, with the window's margins.
struct FullWindowScreenScroll<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView(.vertical) {
            content()
                .frame(maxWidth: FullWindowScreenMetrics.maximumContentWidth, alignment: .leading)
                .padding(.horizontal, FullWindowScreenMetrics.horizontalMargin)
                .padding(.top, 20)
                .padding(.bottom, 36)
                .frame(maxWidth: .infinity)
        }
        .background(FullWindowPageBackground())
        .environment(\.colorScheme, .dark)
    }
}

/// A page's ink: a little light at the top, gone a few hundred points down.
struct FullWindowPageBackground: View {
    var body: some View {
        CognifyDesign.Palette.windowBackground
            .overlay(alignment: .top) {
                LinearGradient(colors: [CognifyDesign.Palette.windowBackgroundLit, CognifyDesign.Palette.windowBackground], startPoint: .top, endPoint: .bottom)
                    .frame(height: 420)
            }
            .ignoresSafeArea()
    }
}

enum FullWindowScreenMetrics {
    /// Cards stop growing past this, so a wide window doesn't stretch them into strips.
    static let maximumContentWidth: CGFloat = 880
    static let horizontalMargin: CGFloat = 32
    /// Between a screen's sections (header, hero, rows of cards).
    static let sectionSpacing: CGFloat = 24
    /// A card narrower than this reads cramped, so the row wraps instead.
    static let minimumCardWidth: CGFloat = 230
    static let screenTitleFont = Font.system(size: 26, weight: .bold)
}

/// A screen's header: an overline (the date, or what the screen is), the
/// title, and a line under it.
struct FullWindowScreenHeader: View {
    let overline: String
    let title: String
    var subtitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            OverlineLabel(overline)
            Text(title)
                .font(FullWindowScreenMetrics.screenTitleFont)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 560, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A section title inside a screen ("Progress"): an overline with room above it.
struct FullWindowSectionTitle: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        OverlineLabel(title)
            .padding(.top, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A card's top line: its overline title, and the Sample badge on the right
/// when the card shows example data (the honesty rule: sample data always
/// carries the badge and a footnote saying when the real data arrives).
struct CardTitleLine: View {
    let title: String
    var isSample = false
    var systemImageName: String?

    var body: some View {
        HStack(spacing: 8) {
            if let systemImageName {
                Image(systemName: systemImageName)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .accessibilityHidden(true)
            }
            OverlineLabel(title)
            Spacer(minLength: 8)
            if isSample { SampleBadge() }
        }
    }
}

// MARK: - Card Row

/// Cards side by side, equally wide and equally tall, wrapping onto more rows
/// when the window is too narrow for each to keep `minimumCardWidth`.
/// (A Grid can't wrap, and a lazy grid needs a scroll view to draw.)
struct FullWindowCardRow: Layout {
    var minimumCardWidth: CGFloat = FullWindowScreenMetrics.minimumCardWidth
    var spacing: CGFloat = CognifyDesign.Metrics.cardSpacing

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? (minimumCardWidth * CGFloat(subviews.count) + spacing * CGFloat(max(subviews.count - 1, 0)))
        let rows = rowLayout(width: width, subviews: subviews)
        let totalHeight = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: totalHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let rows = rowLayout(width: bounds.width, subviews: subviews)
        var rowTop = bounds.minY
        for row in rows {
            for (positionInRow, subviewIndex) in row.subviewIndices.enumerated() {
                let cardOrigin = CGPoint(x: bounds.minX + CGFloat(positionInRow) * (row.cardWidth + spacing), y: rowTop)
                // Proposing the row's height lets a card that fills its height
                // (`.frame(maxHeight: .infinity)`) match its neighbours.
                subviews[subviewIndex].place(at: cardOrigin, proposal: ProposedViewSize(width: row.cardWidth, height: row.height))
            }
            rowTop += row.height + spacing
        }
    }

    private struct Row {
        let subviewIndices: [Int]
        let cardWidth: CGFloat
        let height: CGFloat
    }

    /// As many cards per row as fit at `minimumCardWidth`, sharing the width evenly.
    private func rowLayout(width: CGFloat, subviews: Subviews) -> [Row] {
        guard !subviews.isEmpty else { return [] }
        let fittingCount = Int((width + spacing) / (minimumCardWidth + spacing))
        let cardsPerRow = max(1, min(subviews.count, fittingCount))
        let cardWidth = (width - spacing * CGFloat(cardsPerRow - 1)) / CGFloat(cardsPerRow)
        return stride(from: 0, to: subviews.count, by: cardsPerRow).map { firstIndex in
            let subviewIndices = Array(firstIndex..<min(firstIndex + cardsPerRow, subviews.count))
            let rowHeight = subviewIndices
                .map { subviews[$0].sizeThatFits(ProposedViewSize(width: cardWidth, height: nil)).height }
                .max() ?? 0
            return Row(subviewIndices: subviewIndices, cardWidth: cardWidth, height: rowHeight)
        }
    }
}

extension View {
    /// Card content that fills the card's height, so cards in a row line up.
    func fillsCardHeight() -> some View {
        frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Button Styles

/// The main action: a Violet capsule with ink text (white on Violet is
/// under WCAG AA for words, ink on Violet is 5.8:1), brighter on hover.
/// Disabled, it drops the Violet and reads as not available yet.
struct CognifyProminentCapsuleButtonStyle: ButtonStyle {
    var isSmall = false
    /// A screen's one big action (Start today's session).
    var isLarge = false

    func makeBody(configuration: Configuration) -> some View {
        CognifyProminentCapsule(configuration: configuration, isSmall: isSmall, isLarge: isLarge)
    }

    private struct CognifyProminentCapsule: View {
        let configuration: ButtonStyleConfiguration
        let isSmall: Bool
        let isLarge: Bool

        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovered = false

        var body: some View {
            configuration.label
                .font(.system(size: isSmall ? 11.5 : isLarge ? 14 : 12.5, weight: .semibold))
                .labelStyle(.titleAndIcon)
                .foregroundStyle(isEnabled ? CognifyDesign.Palette.textOnAccent : CognifyDesign.Palette.tertiaryText)
                .padding(.horizontal, isSmall ? 11 : isLarge ? 24 : 15)
                .frame(height: isSmall ? 26 : isLarge ? 40 : CognifyDesign.Metrics.controlHeight)
                .background {
                    Capsule()
                        .fill(fillColor)
                        .overlay {
                            // Rounded, not flat: light on its upper half.
                            Capsule().fill(LinearGradient(colors: [.white.opacity(isEnabled ? 0.22 : 0), .white.opacity(0)], startPoint: .top, endPoint: .center))
                        }
                        .shadow(color: isEnabled ? .black.opacity(0.35) : .clear, radius: isLarge ? 8 : 3, y: isLarge ? 3 : 1)
                }
                .overlay(Capsule().strokeBorder(rimColor, lineWidth: 1))
                .scaleEffect(configuration.isPressed ? 0.97 : 1)
                .contentShape(Capsule())
                .onHover { isHovered = $0 }
                .animation(.easeOut(duration: 0.12), value: isHovered)
                .animation(.easeOut(duration: 0.08), value: configuration.isPressed)
                .pointingHandCursorOnHover()
        }

        private var fillColor: Color {
            guard isEnabled else { return Color.white.opacity(0.06) }
            return CognifyDesign.Palette.accent.opacity(isHovered ? 1 : 0.9)
        }

        private var rimColor: Color {
            guard isEnabled else { return CognifyDesign.Palette.strongHairline }
            return Color.white.opacity(isHovered ? 0.4 : 0.2)
        }
    }
}

/// A secondary action: a solid graphite capsule with a hairline. Solid, not
/// Liquid Glass: these sit on reading surfaces (cards, sheets), and glass is
/// only for controls floating over content (spec, "Liquid Glass").
struct CognifySecondaryCapsuleButtonStyle: ButtonStyle {
    var isSmall = false

    func makeBody(configuration: Configuration) -> some View {
        CognifySecondaryCapsule(configuration: configuration, isSmall: isSmall)
    }

    private struct CognifySecondaryCapsule: View {
        let configuration: ButtonStyleConfiguration
        let isSmall: Bool

        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovered = false

        var body: some View {
            configuration.label
                .font(.system(size: isSmall ? 11.5 : 12.5, weight: .semibold))
                .labelStyle(.titleAndIcon)
                .foregroundStyle(isEnabled ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
                .padding(.horizontal, isSmall ? 10 : 13)
                .frame(height: isSmall ? 26 : CognifyDesign.Metrics.controlHeight)
                .background(Capsule().fill(Color.white.opacity(isEnabled && isHovered ? 0.11 : 0.06)))
                .overlay(Capsule().strokeBorder(isEnabled && isHovered ? CognifyDesign.Palette.strongHairline : CognifyDesign.Palette.hairline, lineWidth: 1))
                .opacity(configuration.isPressed ? 0.75 : 1)
                .contentShape(Capsule())
                .onHover { isHovered = $0 }
                .animation(.easeOut(duration: 0.12), value: isHovered)
                .pointingHandCursorOnHover()
        }
    }
}

/// A row that opens something (a skill on the Map): a faint wash on hover
/// and the pointing hand, so it reads as a link without looking like a
/// button sitting on a card. The wash reaches 6 pt past the row's sides.
struct CognifyRowLinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        CognifyRowLink(configuration: configuration)
    }

    private struct CognifyRowLink: View {
        let configuration: ButtonStyleConfiguration
        @State private var isHovered = false

        var body: some View {
            configuration.label
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Color.white.opacity(isHovered ? 0.06 : 0)))
                .padding(.horizontal, -6)
                .padding(.vertical, -3)
                .contentShape(Rectangle())
                .opacity(configuration.isPressed ? 0.75 : 1)
                .onHover { isHovered = $0 }
                .animation(.easeOut(duration: 0.12), value: isHovered)
                .pointingHandCursorOnHover()
        }
    }
}
