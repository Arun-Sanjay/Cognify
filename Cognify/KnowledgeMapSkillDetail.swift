//
//  KnowledgeMapSkillDetail.swift
//  Cognify
//
//  One skill, in full: its name and cluster, its class, whether it's a goal
//  or a gateway, its state in words (and where a gap comes from), how sure
//  Cognify is in words before the number, the knowledge tracing model's
//  second opinion (Preview), its description, the student's
//  practice record, what it builds on and what it unlocks (each a button to
//  that skill), and Learn this / Practise this.
//

import SwiftUI

/// What the panel's two buttons can do for this skill, and why not when they can't.
struct KnowledgeMapSkillActions {
    var canPractise = false
    var practiseUnavailableReason: String?
    var canLearn = false
    var learnUnavailableReason: String?
    var isStartingTutorSession = false
}

struct KnowledgeMapSkillDetailPanel: View {
    let map: KnowledgeMapContent
    let skillID: String
    let actions: KnowledgeMapSkillActions
    /// The knowledge tracing model's second opinion, when it has one.
    var forecast: SkillForecast?
    /// Side by side with the diagram: one column. Below it: the two lists side by side.
    var isNarrow = false
    let onPractise: () -> Void
    let onLearn: () -> Void
    let onOpenSkill: (String) -> Void
    let onClose: () -> Void

    /// Lists show this many before "and N more".
    private static let collapsedLinkCount = 6

    @State private var showsEveryPrerequisite = false
    @State private var showsEveryDependent = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let skill = map.skill(withID: skillID)
        let state = map.state(ofSkillID: skillID)
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 8) {
                    OverlineLabel(skill.flatMap { map.cluster(withID: $0.clusterId)?.name } ?? "Skill")
                    Spacer(minLength: 8)
                    Button(action: onClose) {
                        Image(systemName: "xmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Palette.secondaryText)
                            .frame(width: 22, height: 22)
                            .background(Circle().fill(Color.white.opacity(0.06)))
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .help("Close")
                    .accessibilityLabel("Close the skill")
                    .pointingHandCursorOnHover()
                }
                Text(skill?.name ?? skillID)
                    .font(CognifyDesign.Typography.title)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                tags(skill: skill)
                stateBlock(state: state)
                forecastBlock
                if let description = skill?.description, !description.isEmpty {
                    Text(description)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                practiceRecord
                links
                buttons(state: state)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(skill?.name ?? skillID)
    }

    // MARK: Tags

    private func tags(skill: LearningSkill?) -> some View {
        KnowledgeMapFlowLayout(horizontalSpacing: 6, verticalSpacing: 6) {
            if let skill {
                KnowledgeMapTag(title: skill.gradeLabel, systemImageName: "graduationcap")
            }
            if map.isGoal(skillID) {
                KnowledgeMapTag(title: "Goal of your route", systemImageName: "flag.fill", color: Palette.primaryText)
            }
            if skill?.gateway == true {
                KnowledgeMapTag(title: "Gateway skill", systemImageName: "arrow.triangle.branch", color: Palette.spectrumIndigo)
                    .help("A lot of later maths builds on this one.")
            }
            if map.canShowRouteOnly, map.learnerState(ofSkillID: skillID)?.inScope == false {
                KnowledgeMapTag(title: "Outside your route", systemImageName: "arrow.uturn.right")
            }
        }
    }

    // MARK: State

    private func stateBlock(state: KnowledgeMapSkillState) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                KnowledgeMapStateGlyph(state: state, isGoal: false, diameter: 10)
                Text(map.stateDescription(ofSkillID: skillID))
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(state.textColor)
            }
            Text(state.explanation)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            if let probabilityDescription = map.probabilityDescription(ofSkillID: skillID),
               let probability = map.learnerState(ofSkillID: skillID)?.probability {
                VStack(alignment: .leading, spacing: 5) {
                    Text(probabilityDescription)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    probabilityBar(probability, color: state.isLit ? state.color : Palette.secondaryText)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(probabilityDescription)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(state.isLit ? state.color.opacity(0.08) : Color.white.opacity(0.03)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(state.isLit ? state.color.opacity(0.3) : Palette.hairline, lineWidth: 1))
    }

    private func probabilityBar(_ probability: Double, color: Color) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.08))
                Capsule().fill(color).frame(width: max(proxy.size.width * min(max(probability, 0), 1), 4))
            }
        }
        .frame(height: 4)
        .frame(maxWidth: 220)
        .accessibilityHidden(true)
    }

    // MARK: Second Opinion

    /// Only once the panel shows the learner model's own number: never during a placement test, where it would give answers away.
    @ViewBuilder
    private var forecastBlock: some View {
        if let forecast, map.probabilityDescription(ofSkillID: skillID) != nil {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    OverlineLabel("Second opinion")
                    KnowledgeMapTag(title: "Preview", systemImageName: "flask")
                }
                Text(Self.forecastText(forecast))
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text("From a model trained on \(forecast.trainedOn). It doesn't change your map or your plan.")
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        }
    }

    /// Nearest 5%: the model isn't more exact than that.
    static func forecastText(_ forecast: SkillForecast) -> String {
        guard forecast.isConfident else { return "Too close to call: it could go either way on a question here." }
        let percent = min(95, max(5, Int((forecast.probability * 20).rounded()) * 5))
        return "About a \(percent)% chance you'd get a question here right."
    }

    // MARK: Practice Record

    @ViewBuilder
    private var practiceRecord: some View {
        let lines = practiceRecordLines
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(lines, id: \.text) { line in
                    Label {
                        Text(line.text)
                    } icon: {
                        Image(systemName: line.systemImageName)
                            .foregroundStyle(Palette.tertiaryText)
                    }
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.secondaryText)
                }
            }
        }
    }

    private struct RecordLine {
        let text: String
        let systemImageName: String
    }

    private var practiceRecordLines: [RecordLine] {
        guard map.hasLearnerData, let skillState = map.learnerState(ofSkillID: skillID) else { return [] }
        var lines: [RecordLine] = []
        if skillState.directAttempts > 0 {
            let unaided = skillState.unaidedAttempts
            let attempts = skillState.directAttempts == 1 ? "1 question answered" : "\(skillState.directAttempts) questions answered"
            lines.append(RecordLine(text: unaided == skillState.directAttempts ? "\(attempts), all on your own" : "\(attempts), \(unaided) on your own", systemImageName: "pencil.line"))
        }
        if let lastPractised = Self.dayString(skillState.lastPractisedAt) {
            lines.append(RecordLine(text: "Last practised \(lastPractised)", systemImageName: "clock"))
        }
        if skillState.isDue || map.state(ofSkillID: skillID) == .dueForReview {
            lines.append(RecordLine(text: "Review due now", systemImageName: "arrow.clockwise"))
        } else if let nextReview = Self.dayString(skillState.dueAt) {
            lines.append(RecordLine(text: "Next review \(nextReview)", systemImageName: "arrow.clockwise"))
        }
        let misconceptionCount = skillState.activeMisconceptionIds.count
        if misconceptionCount > 0 {
            lines.append(RecordLine(
                text: misconceptionCount == 1 ? "1 mistake pattern to sort out" : "\(misconceptionCount) mistake patterns to sort out",
                systemImageName: "exclamationmark.bubble"
            ))
        }
        return lines
    }

    // MARK: Builds On, Unlocks

    @ViewBuilder
    private var links: some View {
        let prerequisiteIDs = map.prerequisiteIDs(of: skillID)
        let dependentIDs = map.dependentIDs(of: skillID)
        if !prerequisiteIDs.isEmpty || !dependentIDs.isEmpty {
            let prerequisites = linkList(
                title: "Builds on",
                emptyText: "Nothing: a starting point.",
                skillIDs: prerequisiteIDs,
                showsEvery: $showsEveryPrerequisite,
                startHereSkillID: startHereSkillID(prerequisiteIDs: prerequisiteIDs)
            )
            let dependents = linkList(
                title: "Unlocks",
                emptyText: "Nothing yet: it's where this line ends.",
                skillIDs: dependentIDs,
                showsEvery: $showsEveryDependent,
                startHereSkillID: nil
            )
            if isNarrow {
                VStack(alignment: .leading, spacing: 14) {
                    prerequisites
                    dependents
                }
            } else {
                FullWindowCardRow(minimumCardWidth: 220, spacing: 18) {
                    prerequisites
                    dependents
                }
            }
        }
    }

    /// When this skill isn't in place, the lowest-class gap it builds on: where to start.
    private func startHereSkillID(prerequisiteIDs: [String]) -> String? {
        let state = map.state(ofSkillID: skillID)
        guard state == .gap || state == .stillToLearn || state == .notSureYet else { return nil }
        return prerequisiteIDs
            .filter { map.state(ofSkillID: $0) == .gap }
            .min { (map.skill(withID: $0)?.grade ?? 0) < (map.skill(withID: $1)?.grade ?? 0) }
    }

    private func linkList(title: String, emptyText: String, skillIDs: [String], showsEvery: Binding<Bool>, startHereSkillID: String?) -> some View {
        let shownIDs = showsEvery.wrappedValue ? skillIDs : Array(skillIDs.prefix(Self.collapsedLinkCount))
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                OverlineLabel(title)
                if !skillIDs.isEmpty {
                    Text(skillIDs.count.formatted())
                        .font(CognifyDesign.Typography.metric(size: 11))
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
            if skillIDs.isEmpty {
                Text(emptyText)
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(Palette.tertiaryText)
            }
            ForEach(shownIDs, id: \.self) { linkedSkillID in
                KnowledgeMapLinkedSkillRow(
                    map: map,
                    skillID: linkedSkillID,
                    isStartHere: linkedSkillID == startHereSkillID,
                    action: { onOpenSkill(linkedSkillID) }
                )
            }
            if skillIDs.count > shownIDs.count {
                Button("and \(skillIDs.count - shownIDs.count) more") { showsEvery.wrappedValue = true }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .accessibilityLabel("Show \(skillIDs.count - shownIDs.count) more")
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    // MARK: Buttons

    private func buttons(state: KnowledgeMapSkillState) -> some View {
        // Something already in place is for practice; anything else is for learning first.
        let practiseLeads = state == .mastered || state == .dueForReview || state == .known
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                if practiseLeads {
                    practiseButton.buttonStyle(CognifyProminentCapsuleButtonStyle())
                    learnButton.buttonStyle(CognifySecondaryCapsuleButtonStyle())
                } else {
                    learnButton.buttonStyle(CognifyProminentCapsuleButtonStyle())
                    practiseButton.buttonStyle(CognifySecondaryCapsuleButtonStyle())
                }
                if actions.isStartingTutorSession {
                    ThinkingDots()
                        .accessibilityLabel("Starting a session")
                }
            }
            ForEach(captions, id: \.self) { caption in
                Text(caption)
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 2)
    }

    private var learnButton: some View {
        Button(action: onLearn) {
            Label("Learn this", systemImage: "sparkles")
        }
        .disabled(!actions.canLearn || actions.isStartingTutorSession)
        .help(actions.learnUnavailableReason ?? "Start a tutor session on this skill")
        .accessibilityHint(actions.learnUnavailableReason ?? "Starts a tutor session on this skill, on the Learn screen")
    }

    private var practiseButton: some View {
        Button(action: onPractise) {
            Label("Practise this", systemImage: "pencil.and.list.clipboard")
        }
        .disabled(!actions.canPractise)
        .help(actions.practiseUnavailableReason ?? "Practise questions on this skill")
        .accessibilityHint(actions.practiseUnavailableReason ?? "Opens Practice with questions on this skill")
    }

    /// Why a button can't be used (once each).
    private var captions: [String] {
        var captions: [String] = []
        for reason in [actions.learnUnavailableReason, actions.practiseUnavailableReason].compactMap({ $0 }) where !captions.contains(reason) {
            captions.append(reason)
        }
        return captions
    }

    // MARK: Dates

    private static let isoFormatterWithFractions: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let isoFormatter = ISO8601DateFormatter()

    /// "12 Nov" from the bridge's ISO 8601 time.
    static func dayString(_ isoTime: String?) -> String? {
        guard let isoTime, let date = isoFormatterWithFractions.date(from: isoTime) ?? isoFormatter.date(from: isoTime) else { return nil }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}

/// A prerequisite or a skill it unlocks, as a row: dot, name, state in words.
struct KnowledgeMapLinkedSkillRow: View {
    let map: KnowledgeMapContent
    let skillID: String
    var isStartHere = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        let state = map.state(ofSkillID: skillID)
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: 7) {
                KnowledgeMapStateGlyph(state: state, isGoal: map.isGoal(skillID), diameter: 8)
                    .alignmentGuide(.firstTextBaseline) { dimensions in dimensions[VerticalAlignment.center] + 4 }
                VStack(alignment: .leading, spacing: 1) {
                    Text(map.skill(withID: skillID)?.name ?? skillID)
                        .font(CognifyDesign.Typography.body.weight(.medium))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 6) {
                        Text(map.stateDescription(ofSkillID: skillID))
                            .foregroundStyle(state.textColor)
                        if state != .gap, let gradeLabel = map.skill(withID: skillID)?.gradeLabel {
                            Text(gradeLabel)
                                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        }
                        if isStartHere {
                            Text("Start here")
                                .foregroundStyle(CognifyDesign.Palette.textOnAccent)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(Capsule().fill(CognifyDesign.Palette.spectrumAmber))
                        }
                    }
                    .font(.system(size: 11, weight: .medium))
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, -8)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .accessibilityLabel(map.accessibilityDescription(ofSkillID: skillID) + (isStartHere ? ", start here" : ""))
        .accessibilityHint("Opens this skill")
    }
}
