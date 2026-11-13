//
//  KnowledgeMapClusterView.swift
//  Cognify
//
//  One cluster, zoomed in: what it builds on from elsewhere (a line of
//  chips, gaps first, each with the class it comes from), its own skills as
//  a small left-to-right diagram with their prerequisite lines, and what
//  builds on it next. Every skill is a button (keyboard and VoiceOver reach
//  each one, and its label says its state in words); clicking one shows it
//  in the detail panel, and one from another cluster opens that cluster.
//

import SwiftUI

struct KnowledgeMapClusterView: View {
    let map: KnowledgeMapContent
    let clusterID: String
    let selectedSkillID: String?
    var fixedTime: TimeInterval?
    var reduceMotion: Bool?
    /// A skill of this cluster: show it. One from elsewhere: open its cluster.
    let onOpenSkill: (String) -> Void
    let onBack: () -> Void

    /// "Leads to" shows this many before "and N more".
    private static let collapsedDependentCount = 10

    @State private var showsEveryDependent = false

    var body: some View {
        let cluster = map.cluster(withID: clusterID)
        let skillIDs = map.visibleSkillIDs(inCluster: clusterID)
        VStack(alignment: .leading, spacing: 18) {
            header(cluster: cluster, skillIDs: skillIDs)
            if !buildsOnIDs.isEmpty {
                chipSection(
                    title: "Builds on",
                    caption: "From other clusters, gaps first",
                    skillIDs: buildsOnIDs,
                    connectedToSelection: selectedSkillID.map { Set(map.prerequisiteIDs(of: $0)) }
                )
            }
            diagram
            if !leadsToIDs.isEmpty {
                let shownIDs = showsEveryDependent ? leadsToIDs : Array(leadsToIDs.prefix(Self.collapsedDependentCount))
                chipSection(
                    title: "Leads to",
                    caption: "What builds on this cluster next",
                    skillIDs: shownIDs,
                    connectedToSelection: selectedSkillID.map { Set(map.dependentIDs(of: $0)) },
                    hiddenCount: leadsToIDs.count - shownIDs.count
                )
            }
        }
    }

    // MARK: Header

    private func header(cluster: LearningCluster?, skillIDs: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Button(action: onBack) {
                    Label("All strands", systemImage: "chevron.left")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                .help("Back to the whole map")
                if let strandName = cluster.flatMap({ map.strand(withID: $0.strandId)?.name }) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .accessibilityHidden(true)
                    Text(strandName)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .lineLimit(1)
                }
            }
            Text(cluster?.name ?? clusterID)
                .font(CognifyDesign.Typography.title)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(summaryLine(skillIDs: skillIDs))
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func summaryLine(skillIDs: [String]) -> String {
        let grades = skillIDs.compactMap { map.skill(withID: $0) }
        let lowest = grades.min { $0.grade < $1.grade }
        let highest = grades.max { $0.grade < $1.grade }
        var parts: [String] = [KnowledgeMapLegend.skillCount(skillIDs.count)]
        if let lowest, let highest {
            parts.append(lowest.grade == highest.grade ? lowest.gradeLabel : "\(lowest.gradeLabel) to \(highest.gradeLabel)")
        }
        if map.hasLearnerData {
            let states = map.stateSummary(ofSkillIDs: skillIDs)
            if !states.isEmpty { parts.append(states) }
        }
        return parts.joined(separator: " · ")
    }

    // MARK: Builds On, Leads To

    /// Prerequisites from other clusters: gaps first (they're what's in the way), then by class.
    private var buildsOnIDs: [String] {
        let members = Set(map.visibleSkillIDs(inCluster: clusterID))
        let outside = Set(members.flatMap { map.prerequisiteIDs(of: $0) }).subtracting(members).filter { map.isVisible($0) }
        return outside.sorted { first, second in
            let firstIsGap = map.state(ofSkillID: first) == .gap
            let secondIsGap = map.state(ofSkillID: second) == .gap
            if firstIsGap != secondIsGap { return firstIsGap }
            return gradeThenGraphOrder(first, second)
        }
    }

    private var leadsToIDs: [String] {
        let members = Set(map.visibleSkillIDs(inCluster: clusterID))
        return Set(members.flatMap { map.dependentIDs(of: $0) }).subtracting(members).filter { map.isVisible($0) }.sorted(by: gradeThenGraphOrder)
    }

    private func gradeThenGraphOrder(_ first: String, _ second: String) -> Bool {
        let firstGrade = map.skill(withID: first)?.grade ?? 0
        let secondGrade = map.skill(withID: second)?.grade ?? 0
        if firstGrade != secondGrade { return firstGrade < secondGrade }
        return map.graphOrder(ofSkillID: first) < map.graphOrder(ofSkillID: second)
    }

    private func chipSection(title: String, caption: String, skillIDs: [String], connectedToSelection: Set<String>?, hiddenCount: Int = 0) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                OverlineLabel(title)
                Text(caption)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            KnowledgeMapFlowLayout(horizontalSpacing: 6, verticalSpacing: 6) {
                ForEach(skillIDs, id: \.self) { skillID in
                    KnowledgeMapSkillChipButton(
                        map: map,
                        skillID: skillID,
                        isDimmed: connectedToSelection.map { !$0.contains(skillID) } ?? false,
                        action: { onOpenSkill(skillID) }
                    )
                }
                if hiddenCount > 0 {
                    Button("and \(hiddenCount) more") { showsEveryDependent = true }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                        .accessibilityLabel("Show \(hiddenCount) more")
                }
            }
        }
    }

    // MARK: Diagram

    private var diagram: some View {
        KnowledgeMapHeightForWidthLayout(heightForWidth: { width in
            KnowledgeMapClusterLayout(map: map, clusterID: clusterID, width: width).size.height
        }) {
            GeometryReader { proxy in
                let layout = KnowledgeMapClusterLayout(map: map, clusterID: clusterID, width: proxy.size.width)
                ZStack(alignment: .topLeading) {
                    Canvas { context, _ in
                        for edge in layout.edges {
                            guard let prerequisite = layout.node(forSkillID: edge.prerequisiteSkillID),
                                  let skill = layout.node(forSkillID: edge.skillID) else { continue }
                            let start = CGPoint(x: prerequisite.frame.maxX, y: prerequisite.frame.midY)
                            let end = CGPoint(x: skill.frame.minX, y: skill.frame.midY)
                            let touchesSelection = selectedSkillID == edge.skillID || selectedSkillID == edge.prerequisiteSkillID
                            let fromGap = map.state(ofSkillID: edge.prerequisiteSkillID) == .gap
                            let color: Color = fromGap
                                ? CognifyDesign.Palette.spectrumAmber.opacity(touchesSelection ? 0.9 : 0.5)
                                : Color.white.opacity(touchesSelection ? 0.6 : 0.2)
                            context.stroke(
                                KnowledgeMapEdgePath.curve(from: start, to: end),
                                with: .color(color),
                                style: StrokeStyle(lineWidth: touchesSelection ? 1.6 : 1.1, lineCap: .round, dash: fromGap ? [4, 3] : [])
                            )
                        }
                    }
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                    ForEach(layout.nodes, id: \.skillID) { node in
                        KnowledgeMapSkillNodeButton(
                            map: map,
                            skillID: node.skillID,
                            isSelected: node.skillID == selectedSkillID,
                            fixedTime: fixedTime,
                            reduceMotion: reduceMotion,
                            action: { onOpenSkill(node.skillID) }
                        )
                        .frame(width: node.frame.width, height: node.frame.height)
                        .offset(x: node.frame.minX, y: node.frame.minY)
                    }
                }
                .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Skills in this cluster")
    }
}

// MARK: - A Skill in the Diagram

/// One of the cluster's skills: its state in words and colour, its name,
/// its class, and a flag for a goal. Mastered glows Mint; ready to learn
/// breathes Violet (still under Reduce Motion); selected has a Violet rim.
struct KnowledgeMapSkillNodeButton: View {
    let map: KnowledgeMapContent
    let skillID: String
    let isSelected: Bool
    var fixedTime: TimeInterval?
    var reduceMotion: Bool?
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.appearsActive) private var appearsActive
    @State private var isHovered = false

    var body: some View {
        let state = map.state(ofSkillID: skillID)
        Button(action: action) {
            if state == .readyToLearn, fixedTime == nil, !(reduceMotion ?? systemReduceMotion) {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !appearsActive)) { timelineContext in
                    node(state: state, pulse: GlowTiming.reducedMotionPulse(time: timelineContext.date.timeIntervalSinceReferenceDate))
                }
            } else {
                node(state: state, pulse: fixedTime.map { GlowTiming.reducedMotionPulse(time: $0) } ?? 0.85)
            }
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .help(map.skill(withID: skillID)?.name ?? skillID)
        .accessibilityLabel(map.accessibilityDescription(ofSkillID: skillID))
        .accessibilityHint("Shows what it builds on and what it unlocks")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func node(state: KnowledgeMapSkillState, pulse: Double) -> some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        let skill = map.skill(withID: skillID)
        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                KnowledgeMapStateGlyph(state: state, diameter: 8)
                Text(state == .gap ? (map.fromGradePhrase(ofSkillID: skillID).map { "A gap, \($0)" } ?? state.title) : state.title)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(state.textColor)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                Spacer(minLength: 2)
                if map.isGoal(skillID) {
                    Image(systemName: "flag.fill")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .help("A goal of your route")
                        .accessibilityHidden(true)
                }
            }
            Text(skill?.name ?? skillID)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(state.isLit || state == .notSureYet ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 0)
            Text(skill?.gradeLabel ?? "")
            .font(.system(size: 10.5, weight: .medium))
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .lineLimit(1)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background {
            // Opaque under the tint, so the diagram's lines pass beneath.
            ZStack {
                shape.fill(CognifyDesign.Palette.surface1)
                shape.fill(isSelected ? CognifyDesign.Palette.selectedFill : state.color.opacity(state.isLit ? 0.1 : 0))
                if isHovered && !isSelected { shape.fill(CognifyDesign.Palette.hoverFill) }
            }
        }
        .overlay(
            shape.strokeBorder(
                isSelected ? CognifyDesign.Palette.accent : (state.isLit ? state.color.opacity(0.5) : CognifyDesign.Palette.strongHairline),
                style: StrokeStyle(lineWidth: isSelected ? 2 : 1, dash: state == .notSureYet && !isSelected ? [3, 2] : [])
            )
        )
        .shadow(color: glowColor(state: state).opacity(glowOpacity(state: state) * pulse), radius: state == .readyToLearn ? 10 : 7)
        .contentShape(shape)
    }

    private func glowColor(state: KnowledgeMapSkillState) -> Color {
        state == .readyToLearn ? CognifyDesign.Palette.spectrumViolet : CognifyDesign.Palette.spectrumMint
    }

    /// Mastered glows steadily, ready to learn breathes, the others don't glow.
    private func glowOpacity(state: KnowledgeMapSkillState) -> Double {
        switch state {
        case .mastered: 0.4
        case .readyToLearn: 0.65
        default: 0
        }
    }
}

// MARK: - A Skill as a Chip

/// A skill from another cluster (or a search result): its dot, its name on
/// one line, and where a gap comes from.
struct KnowledgeMapSkillChipButton: View {
    let map: KnowledgeMapContent
    let skillID: String
    var isDimmed = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        let state = map.state(ofSkillID: skillID)
        let shape = Capsule()
        Button(action: action) {
            HStack(spacing: 6) {
                KnowledgeMapStateGlyph(state: state, isGoal: map.isGoal(skillID), diameter: 8)
                Text(map.skill(withID: skillID)?.name ?? skillID)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if state == .gap, let fromGrade = map.fromGradePhrase(ofSkillID: skillID) {
                    Text(fromGrade)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.spectrumAmber)
                        .fixedSize()
                }
            }
            .padding(.leading, 5)
            .padding(.trailing, 11)
            .frame(height: 26)
            .frame(maxWidth: 300, alignment: .leading)
            .background {
                ZStack {
                    shape.fill(CognifyDesign.Palette.surface1)
                    shape.fill(state.color.opacity(state.isLit ? 0.1 : 0))
                    if isHovered { shape.fill(CognifyDesign.Palette.hoverFill) }
                }
            }
            .overlay(shape.strokeBorder(state.isLit ? state.color.opacity(0.42) : CognifyDesign.Palette.strongHairline, lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .opacity(isDimmed ? 0.6 : 1)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .help(helpText)
        .accessibilityLabel(map.accessibilityDescription(ofSkillID: skillID))
        .accessibilityValue(clusterName ?? "")
        .accessibilityHint("Opens its cluster")
    }

    private var clusterName: String? {
        map.skill(withID: skillID).flatMap { map.cluster(withID: $0.clusterId)?.name }
    }

    private var helpText: String {
        let name = map.skill(withID: skillID)?.name ?? skillID
        return [name, clusterName].compactMap { $0 }.joined(separator: " · ")
    }
}
