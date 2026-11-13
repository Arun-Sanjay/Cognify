//
//  KnowledgeMapParts.swift
//  Cognify
//
//  Small pieces the Map's views share: how each skill state looks (its
//  colour and its dot, the same in the overview's canvas and in SwiftUI),
//  the legend with counts, the search field, the two-way switches (my route
//  or everything, map or list), tags, and the notice cards for the states
//  before there's a map to draw.
//

import SwiftUI

// MARK: - How a State Looks

extension KnowledgeMapSkillState {
    var color: Color {
        switch self {
        case .mastered, .dueForReview: CognifyDesign.Palette.spectrumMint
        case .known: CognifyDesign.Palette.spectrumMint.opacity(0.55)
        case .learning: CognifyDesign.Palette.spectrumIndigo
        case .readyToLearn: CognifyDesign.Palette.spectrumViolet
        case .gap: CognifyDesign.Palette.spectrumAmber
        case .notSureYet: Color.white.opacity(0.36)
        case .stillToLearn: Color.white.opacity(0.2)
        case .notPlacedYet: Color.white.opacity(0.24)
        }
    }

    /// The colour for words about this state (dim states use the tertiary text colour, which passes AA).
    var textColor: Color {
        switch self {
        case .known: CognifyDesign.Palette.spectrumMint
        case .notSureYet, .stillToLearn, .notPlacedYet: CognifyDesign.Palette.secondaryText
        default: color
        }
    }

    /// Coloured states get a tint and a coloured rim; the dim ones stay graphite.
    var isLit: Bool {
        switch self {
        case .notSureYet, .stillToLearn, .notPlacedYet: false
        default: true
        }
    }

    /// Hollow dots: a review that's come round (Mint ring) and "not sure yet" (grey ring).
    var isHollow: Bool { self == .dueForReview || self == .notSureYet }

    /// Mastered skills glow; ready-to-learn ones pulse (drawn separately, so it can move).
    var glows: Bool { self == .mastered }
}

/// How a skill's dot is drawn, the same in the overview's canvas and in
/// SwiftUI glyphs: a filled dot, a hollow ring for a due review or "not
/// sure yet", and a diamond (with a fine white edge) for a goal of the
/// route. A diamond rather than a ring round the dot, so goals stand out
/// without needing more room than the dots' 13 pt pitch.
enum KnowledgeMapDotDrawing {
    /// A goal's diamond reaches this much further than a dot's radius, so it carries about the same weight.
    static let goalReachScale: CGFloat = 1.25

    static func path(center: CGPoint, radius: CGFloat, isGoal: Bool) -> Path {
        guard isGoal else {
            return Circle().path(in: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
        }
        let reach = radius * goalReachScale
        var path = Path()
        path.move(to: CGPoint(x: center.x, y: center.y - reach))
        path.addLine(to: CGPoint(x: center.x + reach, y: center.y))
        path.addLine(to: CGPoint(x: center.x, y: center.y + reach))
        path.addLine(to: CGPoint(x: center.x - reach, y: center.y))
        path.closeSubpath()
        return path
    }

    static func draw(state: KnowledgeMapSkillState, isGoal: Bool, at center: CGPoint, radius: CGFloat, in context: GraphicsContext) {
        if state.isHollow {
            let ringWidth = max(radius * 0.4, 1.5)
            context.stroke(path(center: center, radius: radius - ringWidth / 2, isGoal: isGoal), with: .color(state.color), lineWidth: ringWidth)
        } else {
            context.fill(path(center: center, radius: radius, isGoal: isGoal), with: .color(state.color))
        }
        if isGoal {
            context.stroke(path(center: center, radius: radius - 0.4, isGoal: true), with: .color(Color.white.opacity(0.55)), style: StrokeStyle(lineWidth: 0.8, lineJoin: .round))
        }
    }
}

/// A skill's dot as a SwiftUI view (legend, chips, rows, nodes), drawn as the overview draws it.
struct KnowledgeMapStateGlyph: View {
    let state: KnowledgeMapSkillState
    var isGoal = false
    var diameter: CGFloat = KnowledgeMapMetrics.dotDiameter

    var body: some View {
        let side = diameter + 6
        ZStack {
            if state.glows {
                Circle()
                    .fill(state.color.opacity(0.5))
                    .frame(width: diameter + 4, height: diameter + 4)
                    .blur(radius: 2.5)
            }
            Canvas { context, size in
                KnowledgeMapDotDrawing.draw(state: state, isGoal: isGoal, at: CGPoint(x: size.width / 2, y: size.height / 2), radius: diameter / 2, in: context)
            }
            .frame(width: side, height: side)
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }
}

// MARK: - Legend

/// What the colours mean, with how many skills are in each: one wrapping
/// line of entries. Each entry is one VoiceOver element ("Mastered, 34
/// skills: you've shown it on your own, more than once."), so the legend
/// reads once (Phase 1 read each entry twice: the chip, then its text).
struct KnowledgeMapLegend: View {
    let map: KnowledgeMapContent

    var body: some View {
        KnowledgeMapFlowLayout(horizontalSpacing: 8, verticalSpacing: 8) {
            ForEach(entries, id: \.self) { state in
                entry(state)
            }
            if !map.goalSkillIDs.isEmpty {
                goalEntry
            }
        }
    }

    /// With learner data, the states that have skills; without, how the map will read once placed.
    private var entries: [KnowledgeMapSkillState] {
        if map.hasLearnerData {
            return KnowledgeMapSkillState.summaryOrder.filter { (map.stateCounts[$0] ?? 0) > 0 }
        }
        return [.notPlacedYet, .mastered, .readyToLearn, .gap, .dueForReview]
    }

    private func entry(_ state: KnowledgeMapSkillState) -> some View {
        let count = map.stateCounts[state] ?? 0
        let showsCount = map.hasLearnerData || state == .notPlacedYet
        return HStack(spacing: 6) {
            KnowledgeMapStateGlyph(state: state)
            Text(state.title)
                .font(CognifyDesign.Typography.body.weight(.medium))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            if showsCount {
                Text(count.formatted())
                    .font(CognifyDesign.Typography.metric(size: 12.5))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
        }
        .padding(.leading, 6)
        .padding(.trailing, 10)
        .frame(height: 26)
        .background(Capsule().fill(Color.white.opacity(0.04)))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .help(state.explanation)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(showsCount ? "\(state.title), \(Self.skillCount(count))" : state.title)
        .accessibilityValue(state.explanation)
    }

    private var goalEntry: some View {
        HStack(spacing: 6) {
            KnowledgeMapStateGlyph(state: .stillToLearn, isGoal: true)
            Text("Goal of your route")
                .font(CognifyDesign.Typography.body.weight(.medium))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            Text(map.goalSkillIDs.intersection(map.visibleSkillIDs).count.formatted())
                .font(CognifyDesign.Typography.metric(size: 12.5))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        }
        .padding(.leading, 6)
        .padding(.trailing, 10)
        .frame(height: 26)
        .background(Capsule().fill(Color.white.opacity(0.04)))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .help("What your route works towards, drawn as diamonds.")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Goals of your route, \(Self.skillCount(map.goalSkillIDs.intersection(map.visibleSkillIDs).count))")
        .accessibilityValue("Drawn as diamonds.")
    }

    static func skillCount(_ count: Int) -> String {
        count == 1 ? "1 skill" : "\(count.formatted()) skills"
    }
}

// MARK: - Controls

/// A row of two or three choices, one picked: the picked one on a Violet
/// capsule with ink text. Plain buttons, so it draws the same offscreen.
struct KnowledgeMapChoiceSwitch<Value: Hashable>: View {
    struct Choice {
        let value: Value
        let title: String
        let systemImageName: String
        var isEnabled = true
        /// Why it can't be picked (its tooltip), when it can't.
        var unavailableReason: String?
    }

    let accessibilityTitle: String
    let choices: [Choice]
    @Binding var selection: Value

    var body: some View {
        HStack(spacing: 2) {
            ForEach(choices, id: \.value) { choice in
                let isSelected = choice.value == selection
                Button {
                    selection = choice.value
                } label: {
                    Label(choice.title, systemImage: choice.systemImageName)
                        .font(.system(size: 12, weight: .semibold))
                        .labelStyle(.titleAndIcon)
                        .foregroundStyle(isSelected ? CognifyDesign.Palette.textOnAccent : (choice.isEnabled ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText))
                        .padding(.horizontal, 10)
                        .frame(height: 24)
                        .background(Capsule().fill(isSelected ? CognifyDesign.Palette.accent : Color.clear))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!choice.isEnabled)
                .help(choice.unavailableReason ?? choice.title)
                .pointingHandCursorOnHover()
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityHint(choice.unavailableReason ?? "")
            }
        }
        .padding(2)
        .background(Capsule().fill(Color.white.opacity(0.06)))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(accessibilityTitle)
    }
}

/// The search field: a magnifying glass, the text, and a clear button.
/// Return opens the best match; Escape clears. Offscreen pictures draw a
/// stand-in (`drawsAsStandIn`), because ImageRenderer can't draw a TextField.
struct KnowledgeMapSearchField: View {
    @Binding var text: String
    var drawsAsStandIn = false
    let onSubmit: () -> Void

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .accessibilityHidden(true)
            if drawsAsStandIn {
                Text(text.isEmpty ? "Find a skill" : text)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(text.isEmpty ? CognifyDesign.Palette.tertiaryText : CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                TextField("Find a skill", text: $text)
                    .textFieldStyle(.plain)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .onSubmit(onSubmit)
                    .onExitCommand { text = "" }
                    .accessibilityLabel("Find a skill")
                    .accessibilityHint("Type part of a skill's name. Return opens the best match.")
            }
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
                .buttonStyle(.plain)
                .help("Clear the search")
                .accessibilityLabel("Clear the search")
                .pointingHandCursorOnHover()
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 28)
        .background(Capsule().fill(Color.white.opacity(0.06)))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
    }
}

// MARK: - Tags

/// A small capsule of information in a detail panel ("Class 8", "Goal of your route").
struct KnowledgeMapTag: View {
    let title: String
    var systemImageName: String?
    var color: Color = CognifyDesign.Palette.secondaryText

    var body: some View {
        HStack(spacing: 4) {
            if let systemImageName {
                Image(systemName: systemImageName)
                    .font(.system(size: 9.5, weight: .semibold))
                    .accessibilityHidden(true)
            }
            Text(title)
                .font(.system(size: 11, weight: .semibold))
        }
        .foregroundStyle(color)
        .padding(.horizontal, 8)
        .frame(height: 20)
        .background(Capsule().fill(Color.white.opacity(0.06)))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .fixedSize()
    }
}

// MARK: - Notices

/// A card for a state with no map, or a map that isn't the student's yet:
/// an icon, a title, plain words and, when there is one, the way forward.
struct KnowledgeMapNoticeCard: View {
    let systemImageName: String
    var tint: Color = CognifyDesign.Palette.info
    let title: String
    let message: String
    var detail: String?
    var showsActivity = false
    var actionTitle: String?
    var actionSystemImageName: String?
    var isActionEnabled = true
    var actionUnavailableReason: String?
    var isSample = false
    /// Draws one moment of the activity dots (snapshots).
    var fixedTime: TimeInterval?
    var action: () -> Void = {}

    var body: some View {
        CognifyCard {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: systemImageName)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(tint.opacity(0.14)))
                    .overlay(Circle().strokeBorder(tint.opacity(0.32), lineWidth: 1))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Text(title)
                            .font(CognifyDesign.Typography.title)
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        if showsActivity {
                            ThinkingDots(fixedTime: fixedTime)
                                .accessibilityHidden(true)
                        }
                        Spacer(minLength: 8)
                        if isSample { SampleBadge() }
                    }
                    Text(message)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 560, alignment: .leading)
                    if let detail {
                        Text(detail)
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let actionTitle {
                        HStack(spacing: 10) {
                            Button(action: action) {
                                if let actionSystemImageName {
                                    Label(actionTitle, systemImage: actionSystemImageName)
                                } else {
                                    Text(actionTitle)
                                }
                            }
                            .buttonStyle(CognifyProminentCapsuleButtonStyle())
                            .disabled(!isActionEnabled)
                            .accessibilityHint(actionUnavailableReason ?? "")
                            if !isActionEnabled, let actionUnavailableReason {
                                Text(actionUnavailableReason)
                                    .font(CognifyDesign.Typography.meta)
                                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.top, 6)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }
}
