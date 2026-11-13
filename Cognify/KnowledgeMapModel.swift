//
//  KnowledgeMapModel.swift
//  Cognify
//
//  The Map's data, worked out from the graph (`LearningGraphView`) and the
//  student's place on it (`LearnerState`): what each skill shows as, which
//  skills a scope shows, the grade bands along the map's axis, the order of
//  strands, clusters and skills, what each skill builds on and unlocks, and
//  search. Plain values only, so the same graph and learner state always
//  give the same map (the layouts in KnowledgeMapLayout.swift build on it).
//
//  A "gap" is the learner model's `unknown` on a skill under the route's
//  goals: something later builds on it and placement showed it isn't in
//  place. The same status on a goal itself is "still to learn": new
//  material, not a gap. The learner model's `known` (placement says so,
//  practice hasn't shown it yet) is neither a gap nor mastered.
//

import Foundation

// MARK: - Scope and Statuses

/// Which skills the map shows.
enum KnowledgeMapScope: Hashable {
    /// The route's goals and everything they rest on (`LearnerSkillState.inScope`).
    case route
    /// Every skill in the graph.
    case everything
}

/// How a skill shows on the map. Colour is never the only signal: each
/// state has words (`title`) that VoiceOver and the detail panel use.
enum KnowledgeMapSkillState: Hashable, CaseIterable {
    case mastered
    /// Mastered, and its spaced review has come round.
    case dueForReview
    /// Placement says they know it; practice hasn't shown it yet.
    case known
    /// Under way in tutoring or practice.
    case learning
    /// Everything it builds on is in place (the outer fringe).
    case readyToLearn
    /// Not in place, and something later builds on it.
    case gap
    /// The learner model can't tell yet.
    case notSureYet
    /// Not known yet, and it's one of the route's goals: new material.
    case stillToLearn
    /// No placement test yet, so nothing is known about it.
    case notPlacedYet

    var title: String {
        switch self {
        case .mastered: "Mastered"
        case .dueForReview: "Due for review"
        case .known: "Known"
        case .learning: "Learning"
        case .readyToLearn: "Ready to learn"
        case .gap: "A gap"
        case .notSureYet: "Not sure yet"
        case .stillToLearn: "Still to learn"
        case .notPlacedYet: "Not placed yet"
        }
    }

    /// One plain sentence: what the state means for the student.
    var explanation: String {
        switch self {
        case .mastered: "You've shown it on your own, more than once."
        case .dueForReview: "Mastered, and it's time for a quick review so it stays."
        case .known: "Your placement test says you know it. Practise it to make it mastered."
        case .learning: "You're working on it."
        case .readyToLearn: "Everything it builds on is in place, so it's a good next step."
        case .gap: "Something later builds on it, and it isn't in place yet."
        case .notSureYet: "Cognify can't tell yet. A question or two will show."
        case .stillToLearn: "One of your route's goals. You'll get to it."
        case .notPlacedYet: "Your placement test fills this in."
        }
    }

    /// The order the summary lists states in: what's done, what's next, what's in the way, the rest.
    static let summaryOrder: [KnowledgeMapSkillState] = [
        .mastered, .dueForReview, .known, .learning, .readyToLearn, .gap, .notSureYet, .stillToLearn, .notPlacedYet,
    ]
}

/// A band of classes along the map's axis: one class each from Class 8 up
/// (so "from class 8" gaps line up in their own column), the classes before
/// it together.
struct KnowledgeMapGradeBand: Hashable, Identifiable {
    let index: Int
    let lowestGrade: Int
    let highestGrade: Int
    /// Short enough for a column: "Class 5–7", "Class 8", "BE sem 1".
    let title: String
    /// For a column too narrow for `title`, under a "Class" heading: "5–7", "8", "BE 1".
    let compactTitle: String
    /// In full, for VoiceOver: "Classes 5 to 7", "BE semester 1".
    let spokenTitle: String

    var id: Int { index }

    func contains(grade: Int) -> Bool { grade >= lowestGrade && grade <= highestGrade }

    /// Classes below this get one band together.
    static let firstSeparateGrade = 8
}

// MARK: - The Map's Content

/// Everything the map draws, for one graph, one learner state and one scope.
struct KnowledgeMapContent {
    let graph: LearningGraphView
    let scope: KnowledgeMapScope
    /// A student with a finished placement (or practice of their own), so statuses mean something.
    let hasLearnerData: Bool
    /// The route's goals (empty without a student).
    let goalSkillIDs: Set<String>
    /// The learner model's best next skills, best first.
    let nextSkillIDs: [String]

    /// Strands with something to show, foundations first.
    let strands: [LearningStrand]
    /// Each strand's clusters with something to show, lowest class first.
    let clusterIDsByStrandID: [String: [String]]
    /// Each cluster's skills that show, in the graph's order.
    let skillIDsByClusterID: [String: [String]]
    let visibleSkillIDs: Set<String>
    /// Prerequisite edges with both ends showing.
    let visibleEdges: [LearningEdge]
    let gradeBands: [KnowledgeMapGradeBand]
    /// How many showing skills are in each state.
    let stateCounts: [KnowledgeMapSkillState: Int]

    private let skillsByID: [String: LearningSkill]
    private let skillStatesByID: [String: LearnerSkillState]
    private let clustersByID: [String: LearningCluster]
    private let strandsByID: [String: LearningStrand]
    private let mapStatesByID: [String: KnowledgeMapSkillState]
    /// Every prerequisite and dependent, scope or not (the detail panel lists them all).
    private let prerequisiteIDsBySkillID: [String: [String]]
    private let dependentIDsBySkillID: [String: [String]]
    /// A skill's place in the graph's own order, for ties.
    private let graphOrderBySkillID: [String: Int]

    /// Whether the learner state can narrow the map to the route.
    let canShowRouteOnly: Bool

    init(graph: LearningGraphView, learner: LearnerState?, scope requestedScope: KnowledgeMapScope) {
        self.graph = graph
        let skillsByID = Dictionary(graph.skills.map { ($0.skillId, $0) }, uniquingKeysWith: { first, _ in first })
        let skillStatesByID = Dictionary((learner?.skills ?? []).map { ($0.skillId, $0) }, uniquingKeysWith: { first, _ in first })
        self.skillsByID = skillsByID
        self.skillStatesByID = skillStatesByID
        clustersByID = Dictionary(graph.clusters.map { ($0.clusterId, $0) }, uniquingKeysWith: { first, _ in first })
        strandsByID = Dictionary(graph.strands.map { ($0.strandId, $0) }, uniquingKeysWith: { first, _ in first })
        let graphOrderBySkillID = Dictionary(graph.skills.enumerated().map { ($0.element.skillId, $0.offset) }, uniquingKeysWith: { first, _ in first })
        self.graphOrderBySkillID = graphOrderBySkillID

        let student = learner?.student
        let hasLearnerData = student != nil
            && (learner?.latestPlacement?.status == .finished || (learner?.skills.contains { $0.directAttempts > 0 } ?? false))
        self.hasLearnerData = hasLearnerData
        let goalSkillIDs = student == nil ? [] : Set(learner?.goalSkillIds ?? [])
        self.goalSkillIDs = goalSkillIDs
        nextSkillIDs = student == nil ? [] : (learner?.nextSkillIds ?? [])

        // The route can narrow the map only when the learner state says what's in it.
        let canShowRouteOnly = student?.routeId != nil && skillStatesByID.values.contains { $0.inScope }
        self.canShowRouteOnly = canShowRouteOnly
        let scope: KnowledgeMapScope = canShowRouteOnly ? requestedScope : .everything
        self.scope = scope

        // Edges, both ways, in a fixed order (prerequisites by grade, then graph order).
        var prerequisiteIDsBySkillID: [String: [String]] = [:]
        var dependentIDsBySkillID: [String: [String]] = [:]
        for edge in graph.edges where skillsByID[edge.skillId] != nil && skillsByID[edge.prerequisiteSkillId] != nil {
            prerequisiteIDsBySkillID[edge.skillId, default: []].append(edge.prerequisiteSkillId)
            dependentIDsBySkillID[edge.prerequisiteSkillId, default: []].append(edge.skillId)
        }
        let gradeThenGraphOrder: (String, String) -> Bool = { first, second in
            let firstGrade = skillsByID[first]?.grade ?? 0
            let secondGrade = skillsByID[second]?.grade ?? 0
            if firstGrade != secondGrade { return firstGrade < secondGrade }
            return (graphOrderBySkillID[first] ?? 0) < (graphOrderBySkillID[second] ?? 0)
        }
        self.prerequisiteIDsBySkillID = prerequisiteIDsBySkillID.mapValues { Array(Set($0)).sorted(by: gradeThenGraphOrder) }
        self.dependentIDsBySkillID = dependentIDsBySkillID.mapValues { Array(Set($0)).sorted(by: gradeThenGraphOrder) }

        // What shows.
        let visibleSkills = graph.skills.filter { skill in
            scope == .everything || skillStatesByID[skill.skillId]?.inScope == true
        }
        let visibleSkillIDs = Set(visibleSkills.map(\.skillId))
        self.visibleSkillIDs = visibleSkillIDs
        visibleEdges = graph.edges.filter { visibleSkillIDs.contains($0.skillId) && visibleSkillIDs.contains($0.prerequisiteSkillId) }

        // Each skill's state.
        var mapStatesByID: [String: KnowledgeMapSkillState] = [:]
        for skill in graph.skills {
            mapStatesByID[skill.skillId] = Self.mapState(
                of: skill,
                skillState: skillStatesByID[skill.skillId],
                hasLearnerData: hasLearnerData,
                goalSkillIDs: goalSkillIDs
            )
        }
        self.mapStatesByID = mapStatesByID
        var stateCounts: [KnowledgeMapSkillState: Int] = [:]
        for skillID in visibleSkillIDs {
            stateCounts[mapStatesByID[skillID] ?? .notPlacedYet, default: 0] += 1
        }
        self.stateCounts = stateCounts

        // Clusters' skills in the graph's order (the cluster's own list first, then any it missed).
        var skillIDsByClusterID: [String: [String]] = [:]
        for cluster in graph.clusters {
            let listed = cluster.skillIds.filter { visibleSkillIDs.contains($0) && skillsByID[$0]?.clusterId == cluster.clusterId }
            let listedSet = Set(listed)
            let unlisted = visibleSkills.filter { $0.clusterId == cluster.clusterId && !listedSet.contains($0.skillId) }.map(\.skillId)
            let skillIDs = listed + unlisted
            if !skillIDs.isEmpty { skillIDsByClusterID[cluster.clusterId] = skillIDs }
        }
        self.skillIDsByClusterID = skillIDsByClusterID

        // Clusters by strand, lowest class first; strands foundations first.
        let lowestGrade: (String) -> Int = { clusterID in
            (skillIDsByClusterID[clusterID] ?? []).compactMap { skillsByID[$0]?.grade }.min() ?? Int.max
        }
        let clusterOrder = Dictionary(graph.clusters.enumerated().map { ($0.element.clusterId, $0.offset) }, uniquingKeysWith: { first, _ in first })
        var clusterIDsByStrandID: [String: [String]] = [:]
        for cluster in graph.clusters where skillIDsByClusterID[cluster.clusterId] != nil {
            clusterIDsByStrandID[cluster.strandId, default: []].append(cluster.clusterId)
        }
        clusterIDsByStrandID = clusterIDsByStrandID.mapValues { clusterIDs in
            clusterIDs.sorted { first, second in
                let firstGrade = lowestGrade(first)
                let secondGrade = lowestGrade(second)
                if firstGrade != secondGrade { return firstGrade < secondGrade }
                return (clusterOrder[first] ?? 0) < (clusterOrder[second] ?? 0)
            }
        }
        self.clusterIDsByStrandID = clusterIDsByStrandID

        let strandGrades: [String: [Int]] = Dictionary(grouping: visibleSkills, by: \.strandId).mapValues { $0.map(\.grade) }
        let strandOrder = Dictionary(graph.strands.enumerated().map { ($0.element.strandId, $0.offset) }, uniquingKeysWith: { first, _ in first })
        strands = graph.strands
            .filter { clusterIDsByStrandID[$0.strandId] != nil }
            .sorted { first, second in
                let firstGrades = strandGrades[first.strandId] ?? []
                let secondGrades = strandGrades[second.strandId] ?? []
                let firstLowest = Self.bandKey(firstGrades.min() ?? Int.max)
                let secondLowest = Self.bandKey(secondGrades.min() ?? Int.max)
                if firstLowest != secondLowest { return firstLowest < secondLowest }
                let firstMean = Double(firstGrades.reduce(0, +)) / Double(max(firstGrades.count, 1))
                let secondMean = Double(secondGrades.reduce(0, +)) / Double(max(secondGrades.count, 1))
                if abs(firstMean - secondMean) > 0.0001 { return firstMean < secondMean }
                return (strandOrder[first.strandId] ?? 0) < (strandOrder[second.strandId] ?? 0)
            }

        gradeBands = Self.gradeBands(for: visibleSkills)
    }

    // MARK: Looking Things Up

    func skill(withID skillID: String) -> LearningSkill? { skillsByID[skillID] }
    func cluster(withID clusterID: String) -> LearningCluster? { clustersByID[clusterID] }
    func strand(withID strandID: String) -> LearningStrand? { strandsByID[strandID] }
    func learnerState(ofSkillID skillID: String) -> LearnerSkillState? { skillStatesByID[skillID] }
    func state(ofSkillID skillID: String) -> KnowledgeMapSkillState { mapStatesByID[skillID] ?? .notPlacedYet }
    func isGoal(_ skillID: String) -> Bool { goalSkillIDs.contains(skillID) }
    func isVisible(_ skillID: String) -> Bool { visibleSkillIDs.contains(skillID) }
    func graphOrder(ofSkillID skillID: String) -> Int { graphOrderBySkillID[skillID] ?? Int.max }

    /// What the skill builds on (every one, scope or not), lowest class first.
    func prerequisiteIDs(of skillID: String) -> [String] { prerequisiteIDsBySkillID[skillID] ?? [] }
    /// What builds on the skill (every one, scope or not), lowest class first.
    func dependentIDs(of skillID: String) -> [String] { dependentIDsBySkillID[skillID] ?? [] }

    func gradeBand(forGrade grade: Int) -> KnowledgeMapGradeBand? { gradeBands.first { $0.contains(grade: grade) } }

    /// "from class 8": where a gap comes from.
    func fromGradePhrase(ofSkillID skillID: String) -> String? {
        guard let skill = skillsByID[skillID] else { return nil }
        return Self.fromGradePhrase(gradeLabel: skill.gradeLabel)
    }

    /// The skill's state in words, with where a gap comes from: "A gap, from class 8".
    func stateDescription(ofSkillID skillID: String) -> String {
        let state = state(ofSkillID: skillID)
        if state == .gap, let fromGrade = fromGradePhrase(ofSkillID: skillID) {
            return "\(state.title), \(fromGrade)"
        }
        return state.title
    }

    /// What VoiceOver says for a skill: name, state, class, and whether it's a goal.
    func accessibilityDescription(ofSkillID skillID: String) -> String {
        guard let skill = skillsByID[skillID] else { return skillID }
        var parts = [skill.name, stateDescription(ofSkillID: skillID)]
        if state(ofSkillID: skillID) != .gap { parts.append(skill.gradeLabel) }
        if isGoal(skillID) { parts.append("a goal of your route") }
        return parts.joined(separator: ", ")
    }

    /// The cluster a skill opens in, and the clusters' skills that show.
    func visibleSkillIDs(inCluster clusterID: String) -> [String] { skillIDsByClusterID[clusterID] ?? [] }

    // MARK: Summaries

    /// A strand's gaps, for its row label: "2 gaps, from class 8" (the lowest class they come from).
    func gapSummary(forStrand strandID: String) -> String? {
        let gapSkills = (clusterIDsByStrandID[strandID] ?? [])
            .flatMap { skillIDsByClusterID[$0] ?? [] }
            .filter { mapStatesByID[$0] == .gap }
            .compactMap { skillsByID[$0] }
        guard let lowest = gapSkills.min(by: { $0.grade < $1.grade }) else { return nil }
        let count = gapSkills.count == 1 ? "1 gap" : "\(gapSkills.count) gaps"
        return "\(count), \(Self.fromGradePhrase(gradeLabel: lowest.gradeLabel))"
    }

    /// Counts of the showing skills in a set of skills, as words: "4 mastered, 2 ready to learn, 3 gaps".
    func stateSummary(ofSkillIDs skillIDs: [String]) -> String {
        var counts: [KnowledgeMapSkillState: Int] = [:]
        for skillID in skillIDs { counts[state(ofSkillID: skillID), default: 0] += 1 }
        let parts = KnowledgeMapSkillState.summaryOrder.compactMap { state -> String? in
            guard let count = counts[state], count > 0 else { return nil }
            switch state {
            case .gap: return count == 1 ? "1 gap" : "\(count) gaps"
            default: return "\(count) \(state.title.lowercased())"
            }
        }
        return parts.joined(separator: ", ")
    }

    /// How sure the learner model is, in words first and the number after:
    /// "Cognify is fairly sure you know this (about 86%)". Nil without learner data.
    func probabilityDescription(ofSkillID skillID: String) -> String? {
        guard hasLearnerData, let probability = skillStatesByID[skillID]?.probability else { return nil }
        let percentage = Int((min(max(probability, 0), 1) * 100).rounded())
        return "\(Self.probabilityWords(probability)) (about \(percentage)%)"
    }

    static func probabilityWords(_ probability: Double) -> String {
        switch probability {
        case 0.95...: "Cognify is very sure you know this"
        case 0.8..<0.95: "Cognify is fairly sure you know this"
        case 0.6..<0.8: "Cognify thinks you probably know this"
        case 0.4..<0.6: "Cognify isn't sure either way yet"
        case 0.2..<0.4: "Cognify thinks this probably isn't in place yet"
        default: "Cognify is fairly sure this isn't in place yet"
        }
    }

    // MARK: Search

    /// Skills whose name (best), cluster, strand or description holds the
    /// query, best first. Searches every skill, so a result can be outside the route.
    func skillIDs(matching query: String, limit: Int = 40) -> [String] {
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedQuery.isEmpty else { return [] }
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        var scored: [(skillID: String, score: Int)] = []
        for skill in graph.skills {
            let score: Int?
            if skill.name.range(of: trimmedQuery, options: options.union(.anchored)) != nil {
                score = 0
            } else if skill.name.split(separator: " ").contains(where: { $0.range(of: trimmedQuery, options: options.union(.anchored)) != nil }) {
                score = 1
            } else if skill.name.range(of: trimmedQuery, options: options) != nil {
                score = 2
            } else if (clustersByID[skill.clusterId]?.name.range(of: trimmedQuery, options: options) != nil)
                        || (strandsByID[skill.strandId]?.name.range(of: trimmedQuery, options: options) != nil) {
                score = 3
            } else if skill.description?.range(of: trimmedQuery, options: options) != nil {
                score = 4
            } else {
                score = nil
            }
            if let score { scored.append((skill.skillId, score)) }
        }
        return scored
            .sorted { first, second in
                if first.score != second.score { return first.score < second.score }
                let firstVisible = visibleSkillIDs.contains(first.skillID)
                let secondVisible = visibleSkillIDs.contains(second.skillID)
                if firstVisible != secondVisible { return firstVisible }
                let firstGrade = skillsByID[first.skillID]?.grade ?? 0
                let secondGrade = skillsByID[second.skillID]?.grade ?? 0
                if firstGrade != secondGrade { return firstGrade < secondGrade }
                return graphOrder(ofSkillID: first.skillID) < graphOrder(ofSkillID: second.skillID)
            }
            .prefix(limit)
            .map(\.skillID)
    }

    // MARK: Building Blocks

    private static func mapState(
        of skill: LearningSkill,
        skillState: LearnerSkillState?,
        hasLearnerData: Bool,
        goalSkillIDs: Set<String>
    ) -> KnowledgeMapSkillState {
        guard hasLearnerData, let skillState else { return .notPlacedYet }
        switch skillState.status {
        case .mastered: return skillState.isDue ? .dueForReview : .mastered
        case .due: return .dueForReview
        case .known: return .known
        case .learning: return .learning
        case .ready: return .readyToLearn
        case .unknown:
            // Without goals, school maths is what later work rests on.
            let isFoundation = goalSkillIDs.isEmpty ? skill.grade <= 12 : !goalSkillIDs.contains(skill.skillId)
            return isFoundation ? .gap : .stillToLearn
        case .uncertain, .unrecognized: return .notSureYet
        }
    }

    /// The band a grade sorts into (the classes before 8 share one).
    private static func bandKey(_ grade: Int) -> Int {
        grade < KnowledgeMapGradeBand.firstSeparateGrade ? KnowledgeMapGradeBand.firstSeparateGrade - 1 : grade
    }

    private static func gradeBands(for skills: [LearningSkill]) -> [KnowledgeMapGradeBand] {
        let labelsByGrade = Dictionary(skills.map { ($0.grade, $0.gradeLabel) }, uniquingKeysWith: { first, _ in first })
        let grades = labelsByGrade.keys.sorted()
        var bands: [KnowledgeMapGradeBand] = []
        let earlyGrades = grades.filter { $0 < KnowledgeMapGradeBand.firstSeparateGrade }
        if let lowest = earlyGrades.first, let highest = earlyGrades.last {
            let title = lowest == highest ? shortGradeLabel(labelsByGrade[lowest] ?? "Class \(lowest)") : "Class \(lowest)–\(highest)"
            let spokenTitle = lowest == highest ? (labelsByGrade[lowest] ?? "Class \(lowest)") : "Classes \(lowest) to \(highest)"
            bands.append(KnowledgeMapGradeBand(
                index: 0,
                lowestGrade: lowest,
                highestGrade: highest,
                title: title,
                compactTitle: compactGradeLabel(title),
                spokenTitle: spokenTitle
            ))
        }
        for grade in grades where grade >= KnowledgeMapGradeBand.firstSeparateGrade {
            let label = labelsByGrade[grade] ?? "Class \(grade)"
            bands.append(KnowledgeMapGradeBand(
                index: bands.count,
                lowestGrade: grade,
                highestGrade: grade,
                title: shortGradeLabel(label),
                compactTitle: compactGradeLabel(shortGradeLabel(label)),
                spokenTitle: label
            ))
        }
        return bands
    }

    /// "BE semester 1" → "BE sem 1", so the column stays narrow; "Class 8" stays.
    static func shortGradeLabel(_ gradeLabel: String) -> String {
        gradeLabel.replacingOccurrences(of: "semester", with: "sem")
    }

    /// "Class 8" → "8", "Class 5–7" → "5–7", "BE sem 1" → "BE 1": a narrow column's title.
    static func compactGradeLabel(_ shortLabel: String) -> String {
        shortLabel
            .replacingOccurrences(of: "Class ", with: "")
            .replacingOccurrences(of: "sem ", with: "")
    }

    /// "Class 8" → "from class 8"; "BE semester 1" → "from BE semester 1".
    static func fromGradePhrase(gradeLabel: String) -> String {
        if gradeLabel.hasPrefix("Class ") {
            return "from class " + gradeLabel.dropFirst("Class ".count)
        }
        return "from \(gradeLabel)"
    }
}
