//
//  KnowledgeMapList.swift
//  Cognify
//
//  The map as a list: every strand, each opening to its clusters and their
//  skills, every skill a button whose label says its state in words. It's
//  the way through the map for VoiceOver and the keyboard (the overview is
//  a drawing), and a plain one for anyone who prefers reading to looking.
//  Search results use the same rows.
//

import SwiftUI

struct KnowledgeMapSkillList: View {
    let map: KnowledgeMapContent
    @Binding var expandedStrandIDs: Set<String>
    let onOpenSkill: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(map.strands) { strand in
                strandSection(strand)
            }
        }
    }

    private func strandSection(_ strand: LearningStrand) -> some View {
        let clusterIDs = map.clusterIDsByStrandID[strand.strandId] ?? []
        let skillIDs = clusterIDs.flatMap { map.visibleSkillIDs(inCluster: $0) }
        let isExpanded = expandedStrandIDs.contains(strand.strandId)
        let summary = map.hasLearnerData ? map.stateSummary(ofSkillIDs: skillIDs) : "Not placed yet"
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                if isExpanded {
                    expandedStrandIDs.remove(strand.strandId)
                } else {
                    expandedStrandIDs.insert(strand.strandId)
                }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .rotationEffect(.degrees(isExpanded ? 90 : 0))
                        .frame(width: 12)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(strand.name)
                            .font(CognifyDesign.Typography.rowTitle)
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                        Text("\(KnowledgeMapLegend.skillCount(skillIDs.count)) · \(summary)")
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    if let gapSummary = map.hasLearnerData ? map.gapSummary(forStrand: strand.strandId) : nil {
                        Text(gapSummary)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(CognifyDesign.Palette.spectrumAmber)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointingHandCursorOnHover()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(strand.name)
            .accessibilityValue("\(KnowledgeMapLegend.skillCount(skillIDs.count)), \(summary)")
            .accessibilityHint(isExpanded ? "Hides its skills" : "Shows its skills")
            .accessibilityAddTraits(.isButton)

            if isExpanded {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(clusterIDs, id: \.self) { clusterID in
                        clusterGroup(clusterID)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 12)
                .padding(.leading, 22)
            }
        }
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(CognifyDesign.Palette.surface2))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
    }

    private func clusterGroup(_ clusterID: String) -> some View {
        let skillIDs = map.visibleSkillIDs(inCluster: clusterID)
        return VStack(alignment: .leading, spacing: 2) {
            Text(map.cluster(withID: clusterID)?.name ?? clusterID)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            ForEach(skillIDs, id: \.self) { skillID in
                KnowledgeMapSkillListRow(map: map, skillID: skillID, action: { onOpenSkill(skillID) })
            }
        }
    }
}

/// One skill as a list row: its dot, its name, and its state and class in words.
struct KnowledgeMapSkillListRow: View {
    let map: KnowledgeMapContent
    let skillID: String
    /// Search results also name the cluster, since they come from all over the map.
    var showsCluster = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        let state = map.state(ofSkillID: skillID)
        let skill = map.skill(withID: skillID)
        Button(action: action) {
            HStack(spacing: 9) {
                KnowledgeMapStateGlyph(state: state, isGoal: map.isGoal(skillID), diameter: 8)
                VStack(alignment: .leading, spacing: 1) {
                    Text(skill?.name ?? skillID)
                        .font(CognifyDesign.Typography.body.weight(.medium))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    if showsCluster, let skill {
                        Text([map.cluster(withID: skill.clusterId)?.name, map.strand(withID: skill.strandId)?.name].compactMap { $0 }.joined(separator: " · "))
                            .font(.system(size: 11))
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                if map.canShowRouteOnly, !map.isVisible(skillID) {
                    KnowledgeMapTag(title: "Outside your route")
                }
                Text(map.stateDescription(ofSkillID: skillID))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(state.textColor)
                if state != .gap, let gradeLabel = skill?.gradeLabel {
                    Text(gradeLabel)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .frame(minWidth: 70, alignment: .trailing)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .accessibilityLabel(map.accessibilityDescription(ofSkillID: skillID))
        .accessibilityHint("Opens its cluster and shows the skill")
    }
}

/// What a search found: the best matches as rows (the map dims the rest).
struct KnowledgeMapSearchResults: View {
    let map: KnowledgeMapContent
    let query: String
    let resultIDs: [String]
    let onOpenSkill: (String) -> Void

    /// More than this, and the student is asked to keep typing.
    private static let shownCount = 8

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 8) {
                Text(heading)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .accessibilityAddTraits(.isHeader)
                if resultIDs.isEmpty {
                    Text("Try part of a word, like \u{201C}fraction\u{201D} or \u{201C}matrix\u{201D}.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(resultIDs.prefix(Self.shownCount), id: \.self) { skillID in
                            KnowledgeMapSkillListRow(map: map, skillID: skillID, showsCluster: true, action: { onOpenSkill(skillID) })
                        }
                    }
                    if resultIDs.count > Self.shownCount {
                        Text("And \(resultIDs.count - Self.shownCount) more. Keep typing to narrow it down.")
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    }
                }
            }
        }
    }

    private var heading: String {
        let quotedQuery = "\u{201C}\(query.trimmingCharacters(in: .whitespacesAndNewlines))\u{201D}"
        switch resultIDs.count {
        case 0: return "No skill matches \(quotedQuery)"
        case 1: return "1 skill matches \(quotedQuery)"
        default: return "\(resultIDs.count >= 40 ? "40 or more" : resultIDs.count.formatted()) skills match \(quotedQuery)"
        }
    }
}
