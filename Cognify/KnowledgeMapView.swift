//
//  KnowledgeMapView.swift
//  Cognify
//
//  Map: the student's own knowledge graph, by strand and grade (plan §7;
//  the graph itself is Phase 2). Until then, an honest empty state and a
//  preview of how the map will read:
//  - mastered skills glow Mint;
//  - skills you're ready to learn pulse Violet;
//  - gaps show Amber, labelled with where they come from ("from class 8").
//
//  The preview's skills are examples, so that card carries the Sample badge.
//  The pulse is a 1.6 s opacity breath (the same curve as the glow's Reduce
//  Motion pulse), driven by a timeline only while the Map is on screen.
//

import SwiftUI

struct KnowledgeMapView: View {
    var body: some View {
        FullWindowScreenScroll {
            KnowledgeMapScreenContent()
        }
    }
}

/// The Map's page as a pure view. `fixedTime` draws one moment of the
/// "ready to learn" pulse instead of running a timeline (snapshots).
struct KnowledgeMapScreenContent: View {
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Knowledge map",
                title: "Map",
                subtitle: "Your own map of maths, by strand and class: what you've mastered, what you're ready to learn next, and the gaps underneath. Tap a skill to learn it or practise it."
            )
            CognifyCard {
                VStack(alignment: .leading, spacing: 10) {
                    CardTitleLine(title: "Coming in Phase 2", systemImageName: "hourglass")
                    Text("Your map arrives with the knowledge graph, and fills in from your placement test.")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("About 300 to 400 skills for the lateral-entry route, each linked to what it builds on, so a gap from an earlier class shows where it starts.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 560, alignment: .leading)
                }
            }
            CognifyCard {
                VStack(alignment: .leading, spacing: 16) {
                    CardTitleLine(title: "How to read it")
                    FullWindowCardRow(minimumCardWidth: 180, spacing: 18) {
                        legendEntry(.mastered, title: "Mastered", explanation: "Glows Mint: you've shown it, more than once.")
                        legendEntry(.readyToLearn, title: "Ready to learn", explanation: "Pulses Violet: everything it builds on is in place.")
                        legendEntry(.gap, title: "A gap", fromClassLabel: "from class 8", explanation: "Amber, with the class it comes from: an earlier skill that's in the way.")
                    }
                }
            }
            CognifyCard {
                VStack(alignment: .leading, spacing: 14) {
                    CardTitleLine(title: "A preview", isSample: true)
                    KnowledgeMapSamplePreview(fixedTime: fixedTime)
                        .frame(height: 236)
                    SampleDataFootnote("Example skills. Your own map arrives in Phase 2, built from your placement test.")
                }
            }
        }
    }

    /// A legend entry: the state's own chip (named for the state, not a made-up
    /// skill, so the legend isn't sample data) and what it means.
    private func legendEntry(_ state: KnowledgeMapSkillState, title: String, fromClassLabel: String? = nil, explanation: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            KnowledgeMapSkillChip(title: title, state: state, fromClassLabel: fromClassLabel, fixedTime: fixedTime)
            Text(explanation)
                .font(CognifyDesign.Typography.meta.weight(.regular))
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Skill States

/// How a skill shows on the map.
enum KnowledgeMapSkillState: Equatable {
    case mastered
    case readyToLearn
    case gap
    /// Not reachable yet: something it builds on isn't mastered.
    case notYet

    var color: Color {
        switch self {
        case .mastered: CognifyDesign.Palette.spectrumMint
        case .readyToLearn: CognifyDesign.Palette.spectrumViolet
        case .gap: CognifyDesign.Palette.spectrumAmber
        case .notYet: CognifyDesign.Palette.tertiaryText
        }
    }

    var accessibilityName: String {
        switch self {
        case .mastered: "mastered"
        case .readyToLearn: "ready to learn"
        case .gap: "a gap"
        case .notYet: "not yet"
        }
    }
}

/// One skill as a chip: a dot and the name on a tinted capsule. Mastered
/// glows Mint, ready-to-learn breathes Violet, a gap is Amber with where it
/// comes from under it.
struct KnowledgeMapSkillChip: View {
    let title: String
    let state: KnowledgeMapSkillState
    var fromClassLabel: String?
    var fixedTime: TimeInterval?

    var body: some View {
        VStack(spacing: 4) {
            if state == .readyToLearn {
                if let fixedTime {
                    chip(pulse: GlowTiming.reducedMotionPulse(time: fixedTime))
                } else {
                    // Only opacity changes, so 30 fps is smooth.
                    TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timelineContext in
                        chip(pulse: GlowTiming.reducedMotionPulse(time: timelineContext.date.timeIntervalSinceReferenceDate))
                    }
                }
            } else {
                chip(pulse: 1)
            }
            if let fromClassLabel {
                Text(fromClassLabel)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(state.color)
            }
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, state.accessibilityName, fromClassLabel].compactMap { $0 }.joined(separator: ", "))
    }

    private func chip(pulse: Double) -> some View {
        let chipShape = Capsule()
        let isLit = state != .notYet
        return HStack(spacing: 7) {
            Circle()
                .fill(state.color)
                .frame(width: 7, height: 7)
            Text(title)
                .font(CognifyDesign.Typography.body.weight(.medium))
                .foregroundStyle(isLit ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
        }
        .padding(.horizontal, 11)
        .frame(height: 28)
        .background {
            // Opaque under the tint, so the map's lines pass beneath the chip.
            ZStack {
                chipShape.fill(CognifyDesign.Palette.surface2)
                chipShape.fill(state.color.opacity(isLit ? 0.16 : 0))
            }
        }
        .overlay(chipShape.strokeBorder(isLit ? state.color.opacity(0.55) : CognifyDesign.Palette.strongHairline, lineWidth: 1))
        .shadow(color: state.color.opacity(glowOpacity * pulse), radius: state == .readyToLearn ? 10 : 7)
    }

    /// Mastered glows steadily, ready-to-learn breathes, the others don't glow.
    private var glowOpacity: Double {
        switch state {
        case .mastered: 0.45
        case .readyToLearn: 0.7
        case .gap, .notYet: 0
        }
    }
}

// MARK: - Sample Preview

/// A small made-up corner of a map: three classes left to right, skills
/// joined to what they build on.
private struct KnowledgeMapSamplePreview: View {
    var fixedTime: TimeInterval?

    private struct SampleSkill {
        let title: String
        let state: KnowledgeMapSkillState
        var fromClassLabel: String?
        /// Where its centre sits, as a share of the preview's width and height.
        let place: UnitPoint
    }

    /// Index pairs: (what it builds on, the skill).
    private static let prerequisiteLinks: [(Int, Int)] = [(0, 1), (1, 2), (3, 4), (1, 4), (4, 5), (2, 5)]
    private static let skills: [SampleSkill] = [
        SampleSkill(title: "Whole numbers", state: .mastered, place: UnitPoint(x: 0.14, y: 0.3)),
        SampleSkill(title: "Fractions", state: .mastered, place: UnitPoint(x: 0.47, y: 0.3)),
        SampleSkill(title: "Ratios", state: .readyToLearn, place: UnitPoint(x: 0.82, y: 0.3)),
        SampleSkill(title: "Negative numbers", state: .gap, fromClassLabel: "from class 7", place: UnitPoint(x: 0.14, y: 0.74)),
        SampleSkill(title: "Linear equations", state: .gap, fromClassLabel: "from class 8", place: UnitPoint(x: 0.47, y: 0.74)),
        SampleSkill(title: "Simultaneous equations", state: .notYet, place: UnitPoint(x: 0.82, y: 0.74)),
    ]
    private static let classColumns: [(title: String, x: CGFloat)] = [("Class 6–7", 0.14), ("Class 8", 0.47), ("Class 9–10", 0.82)]

    var body: some View {
        GeometryReader { geometry in
            let size = geometry.size
            ZStack(alignment: .topLeading) {
                ForEach(Self.classColumns, id: \.title) { classColumn in
                    Text(classColumn.title)
                        .overlineStyle()
                        .position(x: classColumn.x * size.width, y: 8)
                }
                ForEach(Array(Self.prerequisiteLinks.enumerated()), id: \.offset) { _, link in
                    linkLine(from: Self.skills[link.0], to: Self.skills[link.1], in: size)
                }
                ForEach(Array(Self.skills.enumerated()), id: \.offset) { _, skill in
                    KnowledgeMapSkillChip(title: skill.title, state: skill.state, fromClassLabel: skill.fromClassLabel, fixedTime: fixedTime)
                        // The chip's centre on its place (the class label hangs under it).
                        .offset(y: skill.fromClassLabel == nil ? 0 : 8)
                        .position(x: skill.place.x * size.width, y: skill.place.y * size.height)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Example map")
    }

    /// A line from a prerequisite to the skill built on it, coloured by what
    /// it leads from: Amber out of a gap, faint otherwise.
    private func linkLine(from prerequisite: SampleSkill, to skill: SampleSkill, in size: CGSize) -> some View {
        let start = CGPoint(x: prerequisite.place.x * size.width, y: prerequisite.place.y * size.height)
        let end = CGPoint(x: skill.place.x * size.width, y: skill.place.y * size.height)
        let lineColor: Color = prerequisite.state == .gap
            ? CognifyDesign.Palette.spectrumAmber.opacity(0.45)
            : (skill.state == .readyToLearn ? CognifyDesign.Palette.spectrumViolet.opacity(0.5) : Color.white.opacity(0.18))
        return Path { path in
            path.move(to: start)
            path.addLine(to: end)
        }
        .stroke(lineColor, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: prerequisite.state == .gap ? [4, 4] : []))
    }
}
