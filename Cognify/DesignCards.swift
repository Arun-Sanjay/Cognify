//
//  DesignCards.swift
//  Cognify
//
//  Reading surfaces: the card, its overline title and hero number, the
//  "Sample" badge, and the meaning colours (right, almost, wrong, info).
//
//  Cards are solid ink, never Liquid Glass: glass is only for controls that
//  float over content (spec, "Liquid Glass"), and a reading card must be
//  legible over anything.
//
//  Honesty rule (spec, "Placeholders must be honest"): sample data in a
//  placeholder card always carries `SampleBadge` and a `SampleDataFootnote`
//  saying when real data arrives. Never show made-up numbers without both.
//

import SwiftUI

// MARK: - Card

/// The card: 16 pt continuous corners, surface-2, a 1 px hairline, 20 pt
/// padding, filling the width it's given. A card that should draw the eye
/// (the "Start today's session" hero) passes a glow state.
struct CognifyCard<Content: View>: View {
    var glowState: GlowState
    var fixedGlowTime: TimeInterval?
    let content: Content

    init(glowState: GlowState = .idle, fixedGlowTime: TimeInterval? = nil, @ViewBuilder content: () -> Content) {
        self.glowState = glowState
        self.fixedGlowTime = fixedGlowTime
        self.content = content()
    }

    var body: some View {
        content
            .padding(CognifyDesign.Metrics.cardPadding)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .cognifyCardSurface()
            .spectrumGlowBorder(Self.cardShape, state: glowState, fixedTime: fixedGlowTime)
    }

    static var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: CognifyDesign.Metrics.cardCornerRadius, style: .continuous)
    }
}

extension View {
    /// Just the card's surface (fill and hairline) behind this view, for
    /// layouts that size and pad themselves.
    func cognifyCardSurface() -> some View {
        modifier(CardSurfaceModifier())
    }
}

private struct CardSurfaceModifier: ViewModifier {
    /// "1 px", so 0.5 pt on a Retina display.
    @Environment(\.displayScale) private var displayScale

    func body(content: Content) -> some View {
        let cardShape = CognifyCard<EmptyView>.cardShape
        content
            // Lit from above, like everything on ink: a step lighter at the top,
            // a bright top edge, and a soft shadow that lifts it off the window.
            .background {
                cardShape
                    .fill(LinearGradient(colors: [CognifyDesign.Palette.surface2Lit, CognifyDesign.Palette.surface2], startPoint: .top, endPoint: .bottom))
                    .shadow(color: .black.opacity(0.28), radius: 14, y: 6)
            }
            .overlay {
                cardShape.strokeBorder(
                    LinearGradient(colors: [.white.opacity(0.17), CognifyDesign.Palette.hairline, .white.opacity(0.05)], startPoint: .top, endPoint: .bottom),
                    lineWidth: 1 / max(displayScale, 1)
                )
            }
    }
}

// MARK: - Overline, Hero Metric

/// A card's or section's title: uppercase 11 semibold, +0.06 em, tertiary.
struct OverlineLabel: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        Text(title)
            .overlineStyle()
            .accessibilityAddTraits(.isHeader)
    }
}

/// A card's one big number: 34 pt SF Pro Rounded semibold with monospaced
/// digits, an optional unit beside it and a caption under it. The number
/// counts to a new value instead of swapping (`.numericText`), when the
/// change happens inside an animation (`CognifyDesign.Motion.numberChange`).
struct HeroMetric: View {
    let value: String
    var unit: String?
    var caption: String?
    var valueColor: Color
    /// The number behind `value`, so the count rolls the right way.
    var numericValue: Double?

    init(_ value: String, unit: String? = nil, caption: String? = nil, valueColor: Color = CognifyDesign.Palette.primaryText, numericValue: Double? = nil) {
        self.value = value
        self.unit = unit
        self.caption = caption
        self.valueColor = valueColor
        self.numericValue = numericValue
    }

    init(_ number: Int, unit: String? = nil, caption: String? = nil, valueColor: Color = CognifyDesign.Palette.primaryText) {
        self.init(number.formatted(), unit: unit, caption: caption, valueColor: valueColor, numericValue: Double(number))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(value)
                    .font(CognifyDesign.Typography.heroMetric)
                    .foregroundStyle(valueColor)
                    .contentTransition(numericValue.map { ContentTransition.numericText(value: $0) } ?? .numericText())
                if let unit {
                    Text(unit)
                        .font(CognifyDesign.Typography.metric(size: 15))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
            }
            if let caption {
                Text(caption)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Sample Data

/// Marks example data in a placeholder: a small dashed capsule saying
/// "Sample". Put it beside the card's overline, and a SampleDataFootnote
/// at the bottom of the card.
struct SampleBadge: View {
    var body: some View {
        Text("Sample")
            .font(.system(size: 10, weight: .semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Capsule().fill(Color.white.opacity(0.06)))
            // Dashed, like a placeholder outline: this isn't real yet.
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.strongHairline, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
            .fixedSize()
            .accessibilityLabel("Sample data")
            .help("Example data. Your own appears here once you have some.")
    }
}

/// The line under sample data saying when the real data arrives, such as
/// "Your progress appears here after your first placement test."
struct SampleDataFootnote: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: "clock")
        }
        .font(CognifyDesign.Typography.meta)
        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
    }
}

// MARK: - Meaning Colours

/// What a result means, as colour, symbol and words. The colour is never
/// the only signal (each has its symbol and an accessibility name), and
/// "wrong" is a soft red on a tint, never a full-screen flash.
enum CognifyMeaning: CaseIterable {
    /// Right: Mint.
    case correct
    /// A hint, or nearly right: Amber.
    case almost
    /// Wrong: soft red (#FF6464).
    case wrong
    /// Neutral information: Indigo.
    case info

    var color: Color {
        switch self {
        case .correct: CognifyDesign.Palette.correct
        case .almost: CognifyDesign.Palette.almost
        case .wrong: CognifyDesign.Palette.wrong
        case .info: CognifyDesign.Palette.info
        }
    }

    /// A background wash in this meaning's colour (the island's error state uses 0.2).
    func tint(opacity: Double = 0.14) -> Color {
        color.opacity(opacity)
    }

    /// The edge drawn round a tinted area.
    var rim: Color { color.opacity(0.32) }

    var symbolName: String {
        switch self {
        case .correct: "checkmark.circle.fill"
        case .almost: "lightbulb.fill"
        case .wrong: "xmark.circle.fill"
        case .info: "info.circle.fill"
        }
    }

    var accessibilityName: String {
        switch self {
        case .correct: "Correct"
        case .almost: "Almost"
        case .wrong: "Not quite"
        case .info: "Info"
        }
    }
}

/// A short result in its meaning's colour: symbol and text on a tinted capsule.
struct MeaningLabel: View {
    let meaning: CognifyMeaning
    let text: String

    init(_ meaning: CognifyMeaning, _ text: String) {
        self.meaning = meaning
        self.text = text
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: meaning.symbolName)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(meaning.color)
            Text(text)
                .font(CognifyDesign.Typography.body.weight(.medium))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Capsule().fill(meaning.tint()))
        .overlay(Capsule().strokeBorder(meaning.rim, lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(meaning.accessibilityName): \(text)")
    }
}

extension View {
    /// A tinted, rimmed background in a meaning's colour (a feedback panel, an error banner).
    func meaningBackground<S: InsettableShape>(_ meaning: CognifyMeaning, in shape: S, opacity: Double = 0.14) -> some View {
        background(shape.fill(meaning.tint(opacity: opacity)))
            .overlay(shape.strokeBorder(meaning.rim, lineWidth: 1))
    }
}
