//
//  SpotlightIndexer.swift
//  Cognify
//
//  Puts the student's maths skills and their subjects in Spotlight (plan §8
//  item 7), so typing "surds" in Spotlight finds "Simplify surds · Algebra ·
//  Class 9 · Ready to learn", and choosing it shows that skill on the Map;
//  a subject opens its page. HabitsServices calls `update` when the graph,
//  the learner state or the subjects change.
//
//  Items are CoreSpotlight's own (a named index, "Cognify"), each tied to
//  its App Intents entity (SkillEntity, SubjectEntity in
//  CognifyAppIntentsEntities.swift), so choosing one either runs that
//  entity's open intent or continues an NSUserActivity whose identifier is
//  "skill:<id>" or "subject:<id>" (HabitsServices.continueUserActivity).
//
//  Only what changed is re-indexed (a graph has hundreds of skills, and the
//  learner state changes after every answer). The first update after launch
//  clears what earlier launches indexed, so a skill the graph has since
//  dropped doesn't linger.
//

import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

/// A skill as Spotlight and Shortcuts show it: plain values from the graph and the learner state.
nonisolated struct SpotlightSkillRecord: Hashable, Sendable {
    let skillID: String
    let name: String
    let strandName: String
    let clusterName: String?
    let gradeLabel: String
    /// "Ready to learn", "Mastered"…; nil before the student has a route.
    let statusText: String?

    /// "Algebra · Class 9 · Ready to learn".
    var summary: String {
        [strandName, gradeLabel, statusText].compactMap { $0 }.joined(separator: " · ")
    }

    var keywords: [String] {
        [strandName, clusterName, gradeLabel, "maths", "Cognify"].compactMap { $0 }
    }
}

/// A subject (a project, in code) as Spotlight and Shortcuts show it.
nonisolated struct SpotlightSubjectRecord: Hashable, Sendable {
    let projectID: String
    let name: String
    let chatCount: Int
    let materialCount: Int

    /// "Subject · 4 chats · 2 materials".
    var summary: String {
        var parts = ["Subject"]
        if chatCount > 0 { parts.append(chatCount == 1 ? "1 chat" : "\(chatCount) chats") }
        if materialCount > 0 { parts.append(materialCount == 1 ? "1 material" : "\(materialCount) materials") }
        return parts.joined(separator: " · ")
    }
}

extension SpotlightSkillRecord {
    /// Every real skill in the graph (not the stubs that only hold a place),
    /// with the student's status for each when they have a route.
    static func records(graph: LearningGraphView, learner: LearnerState?) -> [SpotlightSkillRecord] {
        let strandNames = Dictionary(graph.strands.map { ($0.strandId, $0.name) }, uniquingKeysWith: { first, _ in first })
        let clusterNames = Dictionary(graph.clusters.map { ($0.clusterId, $0.name) }, uniquingKeysWith: { first, _ in first })
        let statuses = learner?.student == nil
            ? [:]
            : Dictionary((learner?.skills ?? []).map { ($0.skillId, $0.status) }, uniquingKeysWith: { first, _ in first })
        return graph.skills.filter { !$0.isStub }.map { skill in
            SpotlightSkillRecord(
                skillID: skill.skillId,
                name: skill.name,
                strandName: strandNames[skill.strandId] ?? skill.strandId,
                clusterName: clusterNames[skill.clusterId],
                gradeLabel: skill.gradeLabel,
                statusText: statuses[skill.skillId].flatMap(statusText(for:))
            )
        }
    }

    /// The Map's words for each status.
    static func statusText(for status: LearnerSkillStatus) -> String? {
        switch status {
        case .mastered: "Mastered"
        case .due: "Due for review"
        case .known: "You know this"
        case .learning: "Learning"
        case .ready: "Ready to learn"
        case .uncertain: "Not checked yet"
        case .unknown: "To learn"
        case .unrecognized: nil
        }
    }
}

extension SpotlightSubjectRecord {
    init(project: ProjectSummary) {
        self.init(projectID: project.projectId, name: project.name, chatCount: project.chatCount, materialCount: project.materialCount)
    }
}

/// What a Spotlight item's identifier names (also an NSUserActivity's, when one is chosen).
nonisolated enum SpotlightItemIdentifier: Equatable, Sendable {
    case skill(skillID: String)
    case subject(projectID: String)

    private static let skillPrefix = "skill:"
    private static let subjectPrefix = "subject:"

    var text: String {
        switch self {
        case .skill(let skillID): Self.skillPrefix + skillID
        case .subject(let projectID): Self.subjectPrefix + projectID
        }
    }

    init?(text: String) {
        if text.hasPrefix(Self.skillPrefix), text.count > Self.skillPrefix.count {
            self = .skill(skillID: String(text.dropFirst(Self.skillPrefix.count)))
        } else if text.hasPrefix(Self.subjectPrefix), text.count > Self.subjectPrefix.count {
            self = .subject(projectID: String(text.dropFirst(Self.subjectPrefix.count)))
        } else {
            return nil
        }
    }

    /// Where choosing the item takes the student.
    var link: HabitsLink {
        switch self {
        case .skill(let skillID): .map(skillID: skillID)
        case .subject(let projectID): .subject(projectID: projectID)
        }
    }
}

@MainActor
final class SpotlightIndexer {
    static let indexName = "Cognify"
    static let skillDomainIdentifier = "com.arunsanjay.cognify.skills"
    static let subjectDomainIdentifier = "com.arunsanjay.cognify.subjects"

    private enum IndexedRecord: Hashable {
        case skill(SpotlightSkillRecord)
        case subject(SpotlightSubjectRecord)
    }

    /// Created on first use: nothing touches Spotlight until the app indexes.
    private lazy var searchableIndex = CSSearchableIndex(name: Self.indexName)
    /// What should be in the index, by item identifier.
    private var wantedRecordsByIdentifier: [String: IndexedRecord] = [:]
    /// What's in the index now (as far as this launch has put there).
    private var indexedRecordsByIdentifier: [String: IndexedRecord] = [:]

    private enum EarlierLaunchesItems {
        case notCleared
        case clearing
        case cleared
    }
    private var earlierLaunchesItems = EarlierLaunchesItems.notCleared

    /// Indexes what changed. Nil leaves that kind as it is (the graph or the
    /// subjects haven't loaded yet: an empty list would wrongly clear them).
    func update(skills: [SpotlightSkillRecord]?, subjects: [SpotlightSubjectRecord]?) {
        guard CSSearchableIndex.isIndexingAvailable() else { return }
        if let skills {
            wantedRecordsByIdentifier = wantedRecordsByIdentifier.filter { if case .skill = $0.value { false } else { true } }
            for skill in skills { wantedRecordsByIdentifier[SpotlightItemIdentifier.skill(skillID: skill.skillID).text] = .skill(skill) }
        }
        if let subjects {
            wantedRecordsByIdentifier = wantedRecordsByIdentifier.filter { if case .subject = $0.value { false } else { true } }
            for subject in subjects { wantedRecordsByIdentifier[SpotlightItemIdentifier.subject(projectID: subject.projectID).text] = .subject(subject) }
        }

        switch earlierLaunchesItems {
        case .cleared:
            applyChanges()
        case .clearing:
            // applyChanges runs once the clearing is done, with whatever is wanted by then.
            break
        case .notCleared:
            // Cleared first, and only then indexed: a clear that landed after
            // the indexing would take this launch's items with it.
            earlierLaunchesItems = .clearing
            searchableIndex.deleteSearchableItems(withDomainIdentifiers: [Self.skillDomainIdentifier, Self.subjectDomainIdentifier]) { [weak self] error in
                if let error { CognifyDebugLog.write("🔎 Couldn't clear Spotlight's earlier items: \(error.localizedDescription)") }
                Task { @MainActor in
                    self?.earlierLaunchesItems = .cleared
                    self?.applyChanges()
                }
            }
        }
    }

    /// Removes what's no longer wanted and indexes what's new or changed.
    private func applyChanges() {
        let goneIdentifiers = indexedRecordsByIdentifier.keys.filter { wantedRecordsByIdentifier[$0] == nil }
        let changedItems = wantedRecordsByIdentifier
            .filter { indexedRecordsByIdentifier[$0.key] != $0.value }
            .map { Self.searchableItem(identifier: $0.key, record: $0.value) }
        indexedRecordsByIdentifier = wantedRecordsByIdentifier

        if !goneIdentifiers.isEmpty {
            searchableIndex.deleteSearchableItems(withIdentifiers: Array(goneIdentifiers)) { error in
                if let error { CognifyDebugLog.write("🔎 Couldn't remove Spotlight items: \(error.localizedDescription)") }
            }
        }
        if !changedItems.isEmpty {
            searchableIndex.indexSearchableItems(changedItems) { error in
                if let error { CognifyDebugLog.write("🔎 Couldn't index for Spotlight: \(error.localizedDescription)") }
            }
        }
    }

    private static func searchableItem(identifier: String, record: IndexedRecord) -> CSSearchableItem {
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        let item: CSSearchableItem
        switch record {
        case .skill(let skill):
            attributes.title = skill.name
            attributes.displayName = skill.name
            attributes.contentDescription = skill.summary
            attributes.keywords = skill.keywords
            item = CSSearchableItem(uniqueIdentifier: identifier, domainIdentifier: skillDomainIdentifier, attributeSet: attributes)
            item.associateAppEntity(SkillEntity(record: skill))
        case .subject(let subject):
            attributes.title = subject.name
            attributes.displayName = subject.name
            attributes.contentDescription = subject.summary
            attributes.keywords = ["subject", "Cognify"]
            item = CSSearchableItem(uniqueIdentifier: identifier, domainIdentifier: subjectDomainIdentifier, attributeSet: attributes)
            item.associateAppEntity(SubjectEntity(record: subject))
        }
        // Kept until the graph or the subjects change; the first update after a launch clears them anyway.
        item.expirationDate = .distantFuture
        return item
    }
}
