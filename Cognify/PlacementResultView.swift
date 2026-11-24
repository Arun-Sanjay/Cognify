//
//  PlacementResultView.swift
//  Cognify
//
//  "Where your foundations break" (plan §8 v1 feature 2, Phase 4): the
//  placement test's result as the student reads it.
//  - The earliest classes where gaps start ("Gaps start at Class 9"), and
//    each foundation break: a skill they're missing whose own foundations
//    they have, marked "never taught on your old syllabus" when their route
//    never covered it, and how many of their goals it unlocks.
//  - Gaps by class, as one segmented bar per class (known Mint, gap Amber,
//    not placed yet grey).
//  - The topics (clusters) with a verdict each.
//  - Skills the test couldn't place, as "not placed yet": Cognify places
//    them as the student learns.
//  - The first skills to learn, and "Start your first session", which opens
//    Learn.
//  - A foundation break opens the Map on its skill, where the student sees
//    what it builds on and what it unlocks.
//
//  The screen is PlacementResultScreen, because PlacementResultView is the
//  protocol's name for the result itself (LearningProtocol.swift).
//

import SwiftUI

// MARK: - The View

struct PlacementResultScreen: View {
    let learning: LearningController
    /// The result to show; nil for the latest.
    let placementID: String?

    var body: some View {
        PlacementResultContent(state: state, actions: actions)
            .task {
                if shownResult == nil { await learning.loadPlacementResult(placementID: placementID) }
            }
    }

    /// The controller's result, if it's the one asked for.
    private var shownResult: PlacementResultView? {
        guard let result = learning.placementResult else { return nil }
        guard let placementID else { return result }
        return result.placementId == placementID ? result : nil
    }

    private var state: PlacementResultState {
        PlacementResultState(
            result: shownResult,
            graph: learning.graph,
            learner: learning.learner,
            isLoading: learning.isLoading(.placementResult),
            isNotBuilt: !learning.isBuilt(.placementResult),
            errorMessage: learning.errorNotice(during: [.placementResult])?.message,
            isSampleData: learning.isShowingSampleData
        )
    }

    private var actions: PlacementResultActions {
        PlacementResultActions(
            startFirstSession: {
                learning.dismissFlow()
                learning.requestWindowScreen(.learn)
            },
            showMap: {
                learning.dismissFlow()
                learning.requestWindowScreen(.map(skillID: nil))
            },
            showSkillOnMap: { skillID in
                learning.dismissFlow()
                learning.requestWindowScreen(.map(skillID: skillID))
            },
            close: { learning.dismissFlow() },
            retry: { Task { await learning.loadPlacementResult(placementID: placementID) } },
            dismissError: { learning.dismissError() }
        )
    }
}

// MARK: - State

struct PlacementResultState {
    var result: PlacementResultView?
    /// For cluster and strand names.
    var graph: LearningGraphView?
    /// For the names of the skills not placed yet.
    var learner: LearnerState?
    var isLoading = false
    var isNotBuilt = false
    var errorMessage: String?
    var isSampleData = false

    /// The foundation breaks grouped by class, lowest first.
    var breaksByGrade: [(grade: Int, gradeLabel: String, breaks: [FoundationBreakView])] {
        guard let result else { return [] }
        let grouped = Dictionary(grouping: result.foundationBreaks, by: \.grade)
        return grouped.keys.sorted().map { grade in
            let breaks = grouped[grade] ?? []
            return (grade, breaks.first?.gradeLabel ?? "Class \(grade)", breaks.sorted { $0.unlockedGoalSkillCount > $1.unlockedGoalSkillCount })
        }
    }

    /// In-scope skills still not placed now (the result has only their count), by name, lowest class first.
    var notPlacedSkillNames: [String] {
        guard let learner, let graph else { return [] }
        return learner.skills
            .filter { $0.inScope && $0.status == .uncertain }
            .compactMap { graph.skill(withID: $0.skillId) }
            .sorted { ($0.grade, $0.name) < ($1.grade, $1.name) }
            .map(\.name)
    }

    func clusterName(_ clusterID: String) -> String? { graph?.cluster(withID: clusterID)?.name }
    func strandName(_ strandID: String) -> String? { graph?.strand(withID: strandID)?.name }
}

struct PlacementResultActions {
    var startFirstSession: () -> Void = {}
    var showMap: () -> Void = {}
    /// A foundation break's skill, on the Map.
    var showSkillOnMap: (String) -> Void = { _ in }
    var close: () -> Void = {}
    var retry: () -> Void = {}
    var dismissError: () -> Void = {}
}

// MARK: - Content

/// The result as a pure view (the snapshots draw it with `scrolls: false`).
struct PlacementResultContent: View {
    let state: PlacementResultState
    var actions = PlacementResultActions()
    var scrolls = true
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        LearningFlowScaffold(
            overline: overline,
            title: "Where your foundations break",
            showsSampleBadge: state.isSampleData,
            scrolls: scrolls
        ) {
            LearningFlowExitButton(title: "Close", hint: "Closes the result. It stays on Today and the Map", action: actions.close)
        } content: {
            VStack(alignment: .leading, spacing: LearningFlowMetrics.sectionSpacing) {
                if let errorMessage = state.errorMessage {
                    LearningErrorBanner(message: errorMessage, actionTitle: "Try again", action: actions.retry, onDismiss: actions.dismissError)
                }
                if let result = state.result {
                    resultContent(result)
                } else if state.isNotBuilt {
                    LearningStatusCard(
                        systemImageName: "hammer",
                        title: "The result screen's data isn't built yet",
                        message: "This part of Cognify is still being written. Your answers are kept, and the result shows here once it's ready."
                    )
                } else if state.isLoading {
                    LearningStatusCard(systemImageName: "flag.checkered", title: "Working out where your foundations break", showsProgress: true, fixedTime: fixedTime)
                } else {
                    LearningStatusCard(
                        systemImageName: "flag",
                        title: "No result to show",
                        message: "Your result shows here after you finish a placement test."
                    ) {
                        Button("Try again", action: actions.retry)
                            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    }
                }
            }
        }
    }

    private var overline: String {
        guard let finishedAt = state.result?.finishedAt, let date = ChatTimestampFormatter.date(fromISO8601: finishedAt) else {
            return "Placement result"
        }
        return "Placement result · \(date.formatted(.dateTime.day().month(.wide)))"
    }

    @ViewBuilder
    private func resultContent(_ result: PlacementResultView) -> some View {
        Text(Self.openingSentence(result))
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(Palette.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
        FullWindowCardRow(minimumCardWidth: 180, spacing: 12) {
            countCard(title: "You have", count: result.knownCount, unit: "skills", caption: "Known already", meaning: .correct)
            countCard(title: "To learn", count: result.unknownCount, unit: "gaps", caption: "Cognify teaches these", meaning: .almost)
            countCard(title: "Not placed", count: result.uncertainCount, unit: "skills", caption: "Placed as you learn", meaning: nil)
        }
        breaksCard(result)
        FullWindowCardRow(minimumCardWidth: 300, spacing: 12) {
            nextSkillsCard(result)
            gradesCard(result)
        }
        clustersCard(result)
        if result.uncertainCount > 0 {
            notPlacedCard(result)
        }
        HStack(spacing: 10) {
            Button(action: actions.startFirstSession) {
                Label("Start your first session", systemImage: "arrow.right")
            }
            .buttonStyle(CognifyProminentCapsuleButtonStyle())
            .keyboardShortcut(.defaultAction)
            .help("Opens Learn, where your first session starts")
            Button("See your map", action: actions.showMap)
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
        }
        if state.isSampleData {
            SampleDataFootnote("An example result. Yours appears here when you finish your placement test.")
        }
    }

    // MARK: Counts

    private func countCard(title: String, count: Int, unit: String, caption: String, meaning: CognifyMeaning?) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 7) {
                    Circle()
                        .fill(meaning?.color ?? PlacementResultColors.notPlaced)
                        .frame(width: 7, height: 7)
                        .accessibilityHidden(true)
                    OverlineLabel(title)
                    Spacer(minLength: 0)
                    if state.isSampleData { SampleBadge() }
                }
                HeroMetric(count, unit: unit, caption: caption)
            }
            .fillsCardHeight()
        }
    }

    // MARK: Foundation breaks

    private func breaksCard(_ result: PlacementResultView) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 16) {
                CardTitleLine(title: "Where it breaks", isSample: state.isSampleData)
                if let firstGroup = state.breaksByGrade.first {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your gaps start at \(firstGroup.gradeLabel)")
                            .font(.system(size: 22, weight: .semibold, design: .rounded))
                            .foregroundStyle(Palette.primaryText)
                        Text(firstGroup.breaks.map(\.name).joined(separator: ", "))
                            .font(.system(size: 15, design: .serif))
                            .foregroundStyle(Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    Text("These are the earliest skills you're missing whose own foundations you already have. Fix these and what's built on them gets easier.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.tertiaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(state.breaksByGrade, id: \.grade) { group in
                            HStack(alignment: .firstTextBaseline, spacing: 14) {
                                HStack(spacing: 6) {
                                    Circle().fill(Palette.almost).frame(width: 7, height: 7)
                                        .accessibilityHidden(true)
                                    Text(group.gradeLabel)
                                        .font(CognifyDesign.Typography.metric(size: 13))
                                        .foregroundStyle(Palette.primaryText)
                                }
                                .frame(width: 112, alignment: .leading)
                                VStack(alignment: .leading, spacing: 10) {
                                    ForEach(group.breaks) { foundationBreak in
                                        breakRow(foundationBreak)
                                    }
                                }
                            }
                        }
                    }
                } else {
                    let words = Self.noBreaksWords(result)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(words.title)
                            .font(.system(size: 15, design: .serif))
                            .foregroundStyle(Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let detail = words.detail {
                            Text(detail)
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    /// The result's first line. It names no route: a result belongs to the
    /// test that made it, and after a route change (the student and their
    /// placements stay) the route they're on now isn't the one it covered.
    static func openingSentence(_ result: PlacementResultView) -> String {
        "From \(result.questionsAsked) questions, Cognify placed \(PracticeCardText.percent(result.classifiedShare)) of the \(result.scopeSize) skills this test covered."
    }

    /// "Where it breaks" when the result names no foundation break. A break
    /// is a missing skill whose own essential foundations are known, so "no
    /// breaks" means one of two opposite things: nothing is missing, or the
    /// gaps go further back than the test could pin down (the skills under
    /// them weren't placed, so no missing skill has known foundations yet).
    static func noBreaksWords(_ result: PlacementResultView) -> (title: String, detail: String?) {
        if result.unknownCount == 0 {
            return result.uncertainCount == 0
                ? ("No breaks found: everything this test covered rests on foundations you already have.", nil)
                : ("No breaks found: you have every skill the test could place.", "Cognify places the others as you learn.")
        }
        let lowestGradeWithGaps = result.gapsByGrade.filter { $0.unknown > 0 }.min { $0.grade < $1.grade }
        let gapsStart = lowestGradeWithGaps.map { "Gaps show from \($0.gradeLabel), but the test" } ?? "The test"
        let firstStep = result.nextSkills.first.map { "Start with \($0.name), and Cognify finds the rest as you learn." }
            ?? "Cognify finds where they start as you learn."
        return (
            "Your gaps go back further than the test could pin down.",
            "\(gapsStart) couldn't place the skills they rest on, so it can't say yet where they break. \(firstStep)"
        )
    }

    /// A break opens its skill on the Map (closing the result): the whole row is the button.
    private func breakRow(_ foundationBreak: FoundationBreakView) -> some View {
        Button(action: { actions.showSkillOnMap(foundationBreak.skillId) }) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(foundationBreak.name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Palette.tertiaryText)
                        .accessibilityHidden(true)
                }
                TrackSetupWrappingLayout(spacing: 6) {
                    if let clusterName = state.clusterName(foundationBreak.clusterId) {
                        Text(clusterName)
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(Palette.tertiaryText)
                            .padding(.vertical, 2)
                    }
                    if foundationBreak.neverTaughtBefore {
                        PlacementResultTag(text: "Never taught on your old syllabus", meaning: .info)
                    }
                    if foundationBreak.unlockedGoalSkillCount > 0 {
                        PlacementResultTag(text: foundationBreak.unlockedGoalSkillCount == 1 ? "Unlocks 1 of your goals" : "Unlocks \(foundationBreak.unlockedGoalSkillCount) of your goals", meaning: nil)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(CognifyRowLinkButtonStyle())
        .help("See it on your map: what it builds on and what it unlocks")
        .accessibilityHint("Shows it on your map")
    }

    // MARK: Next skills

    private func nextSkillsCard(_ result: PlacementResultView) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Learn these first", isSample: state.isSampleData)
                if result.nextSkills.isEmpty {
                    Text("Nothing to learn first: you're ready for your route's own skills.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(Array(result.nextSkills.prefix(5).enumerated()), id: \.element.skillId) { index, skill in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(index + 1)")
                            .font(CognifyDesign.Typography.metric(size: 13))
                            .foregroundStyle(Palette.accent)
                            .frame(width: 16, alignment: .trailing)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(skill.name)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Palette.primaryText)
                                .fixedSize(horizontal: false, vertical: true)
                            Text([skill.gradeLabel, state.clusterName(skill.clusterId)].compactMap { $0 }.joined(separator: " · "))
                                .font(CognifyDesign.Typography.meta.weight(.regular))
                                .foregroundStyle(Palette.tertiaryText)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                Spacer(minLength: 0)
            }
            .fillsCardHeight()
        }
    }

    // MARK: Gaps by class

    private func gradesCard(_ result: PlacementResultView) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Gaps by class", isSample: state.isSampleData)
                PlacementGradeChart(grades: result.gapsByGrade)
                Spacer(minLength: 0)
            }
            .fillsCardHeight()
        }
    }

    // MARK: Topics

    private func clustersCard(_ result: PlacementResultView) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Topics", isSample: state.isSampleData)
                ForEach(PlacementResultContent.clustersInReadingOrder(result.clusters)) { cluster in
                    clusterRow(cluster)
                    if cluster.id != PlacementResultContent.clustersInReadingOrder(result.clusters).last?.id {
                        Rectangle().fill(Palette.hairline).frame(height: 1)
                    }
                }
            }
        }
    }

    /// Gaps first (that's what to read), then mixed, not placed, solid.
    static func clustersInReadingOrder(_ clusters: [PlacementClusterView]) -> [PlacementClusterView] {
        func rank(_ verdict: PlacementClusterVerdict) -> Int {
            switch verdict {
            case .gap: 0
            case .mixed: 1
            case .uncertain, .unrecognized: 2
            case .solid: 3
            }
        }
        return clusters.sorted { (rank($0.verdict), $0.name) < (rank($1.verdict), $1.name) }
    }

    private func clusterRow(_ cluster: PlacementClusterView) -> some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(cluster.name)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    if let strandName = state.strandName(cluster.strandId) {
                        Text(strandName)
                    }
                    if cluster.routeGapCount > 0 {
                        Text("·")
                        Text(cluster.routeGapCount == 1 ? "1 never taught on your old syllabus" : "\(cluster.routeGapCount) never taught on your old syllabus")
                    }
                }
                .font(CognifyDesign.Typography.meta.weight(.regular))
                .foregroundStyle(Palette.tertiaryText)
            }
            Spacer(minLength: 8)
            PlacementSegmentedBar(known: cluster.knownCount, gaps: cluster.unknownCount, notPlaced: cluster.uncertainCount, scale: cluster.skillCount)
                .frame(width: 90, height: 8)
            PlacementResultTag(text: PlacementResultContent.verdictWords(cluster), meaning: PlacementResultContent.verdictMeaning(cluster.verdict))
                .frame(minWidth: 120, alignment: .trailing)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(cluster.name)
        .accessibilityValue("\(PlacementResultContent.verdictWords(cluster)). \(cluster.knownCount) known, \(cluster.unknownCount) gaps, \(cluster.uncertainCount) not placed yet\(cluster.routeGapCount > 0 ? ", \(cluster.routeGapCount) never taught on your old syllabus" : "")")
    }

    static func verdictWords(_ cluster: PlacementClusterView) -> String {
        switch cluster.verdict {
        case .solid: return "Solid"
        case .gap: return cluster.gapsFromGradeLabel.map { "Gaps from \($0)" } ?? "Gaps"
        case .mixed: return cluster.gapsFromGradeLabel.map { "Some gaps, from \($0)" } ?? "Some gaps"
        case .uncertain, .unrecognized: return "Not placed yet"
        }
    }

    static func verdictMeaning(_ verdict: PlacementClusterVerdict) -> CognifyMeaning? {
        switch verdict {
        case .solid: .correct
        case .gap, .mixed: .almost
        case .uncertain, .unrecognized: nil
        }
    }

    // MARK: Not placed yet

    private func notPlacedCard(_ result: PlacementResultView) -> some View {
        let names = state.notPlacedSkillNames
        return CognifyCard {
            VStack(alignment: .leading, spacing: 10) {
                CardTitleLine(title: "Not placed yet", isSample: state.isSampleData)
                Text("The test stopped before it could tell for \(result.uncertainCount == 1 ? "1 skill" : "\(result.uncertainCount) skills"). There's no extra test: Cognify places them as you learn.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if !names.isEmpty {
                    Text("Still to place")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                    TrackSetupWrappingLayout(spacing: 6) {
                        ForEach(names.prefix(8), id: \.self) { name in
                            PlacementResultTag(text: name, meaning: nil)
                        }
                        if names.count > 8 {
                            Text("and \(names.count - 8) more")
                                .font(CognifyDesign.Typography.meta.weight(.regular))
                                .foregroundStyle(Palette.tertiaryText)
                                .padding(.vertical, 3)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Parts

enum PlacementResultColors {
    /// Not placed yet: a quiet grey, never a meaning colour.
    static let notPlaced = Color.white.opacity(0.28)
}

/// A small tag: a meaning's dot and words on a faint wash (text stays in text colours).
struct PlacementResultTag: View {
    let text: String
    let meaning: CognifyMeaning?

    var body: some View {
        HStack(spacing: 5) {
            Circle()
                .fill(meaning?.color ?? PlacementResultColors.notPlaced)
                .frame(width: 6, height: 6)
                .accessibilityHidden(true)
            Text(text)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Capsule().fill(meaning?.tint(opacity: 0.1) ?? Color.white.opacity(0.05)))
        .overlay(Capsule().strokeBorder(meaning?.rim.opacity(0.6) ?? CognifyDesign.Palette.hairline, lineWidth: 1))
        .fixedSize()
    }
}

/// One whole split into known (Mint), gaps (Amber) and not placed (grey),
/// with a 2 pt gap between the parts and rounded ends. `scale` is the count
/// the full width stands for, so bars on different rows compare.
struct PlacementSegmentedBar: View {
    let known: Int
    let gaps: Int
    let notPlaced: Int
    let scale: Int

    private static let segmentGap: CGFloat = 2

    var body: some View {
        GeometryReader { geometry in
            let parts = [(known, CognifyDesign.Palette.correct), (gaps, CognifyDesign.Palette.almost), (notPlaced, PlacementResultColors.notPlaced)].filter { $0.0 > 0 }
            let total = max(scale, known + gaps + notPlaced, 1)
            let gapWidth = Self.segmentGap * CGFloat(max(parts.count - 1, 0))
            let unitWidth = max(geometry.size.width - gapWidth, 0) / CGFloat(total)
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.04))
                HStack(spacing: Self.segmentGap) {
                    ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                        RoundedRectangle(cornerRadius: min(geometry.size.height / 2, 4), style: .continuous)
                            .fill(part.1)
                            .frame(width: max(unitWidth * CGFloat(part.0), 2))
                    }
                }
            }
        }
        .accessibilityHidden(true)
    }
}

/// Gaps by class: a row per class (lowest first) with its segmented bar,
/// scaled to the class with the most skills, and the gap count at the end.
/// The legend says what the colours are; VoiceOver reads each row.
struct PlacementGradeChart: View {
    let grades: [PlacementGradeView]

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let sortedGrades = grades.sorted { $0.grade < $1.grade }
        let largestTotal = sortedGrades.map { $0.known + $0.unknown + $0.uncertain }.max() ?? 1
        VStack(alignment: .leading, spacing: 12) {
            legend
            VStack(alignment: .leading, spacing: 9) {
                ForEach(sortedGrades) { grade in
                    HStack(spacing: 10) {
                        Text(grade.gradeLabel)
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(Palette.secondaryText)
                            .lineLimit(1)
                            .frame(width: 92, alignment: .leading)
                        PlacementSegmentedBar(known: grade.known, gaps: grade.unknown, notPlaced: grade.uncertain, scale: largestTotal)
                            .frame(height: 10)
                        Text(grade.unknown == 0 ? "no gaps" : (grade.unknown == 1 ? "1 gap" : "\(grade.unknown) gaps"))
                            .font(CognifyDesign.Typography.metric(size: 11.5))
                            .foregroundStyle(grade.unknown == 0 ? Palette.tertiaryText : Palette.primaryText)
                            .frame(width: 50, alignment: .trailing)
                    }
                    .help("\(grade.gradeLabel): \(grade.known) known, \(grade.unknown) gaps, \(grade.uncertain) not placed yet")
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(grade.gradeLabel)
                    .accessibilityValue("\(grade.known) known, \(grade.unknown) gaps, \(grade.uncertain) not placed yet")
                }
            }
        }
    }

    private var legend: some View {
        HStack(spacing: 12) {
            legendItem("Known", color: Palette.correct)
            legendItem("Gap", color: Palette.almost)
            legendItem("Not placed yet", color: PlacementResultColors.notPlaced)
        }
        .accessibilityHidden(true)
    }

    private func legendItem(_ title: String, color: Color) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(color)
                .frame(width: 10, height: 6)
            Text(title)
                .font(CognifyDesign.Typography.meta.weight(.regular))
                .foregroundStyle(Palette.tertiaryText)
        }
    }
}
