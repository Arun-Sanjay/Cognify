//
//  CognifyAppIntentsEntities.swift
//  Cognify
//
//  The things Shortcuts, Siri and Spotlight can name: a maths skill ("Quiz
//  me on Simplify surds") and a subject. Both come from the app's own state
//  through HabitsServices (the graph and the learner from
//  LearningController, the subjects from ProjectsSession); nothing here
//  talks to the bridge.
//
//  Queries run in the app. Asked right after a launch, before the bridge
//  has sent the graph, they wait a few seconds for it
//  (HabitsServices.skillRecords); if Cognify never started its habit
//  services, they answer with nothing rather than fail.
//

import AppIntents
import CoreSpotlight

// MARK: - Skills

struct SkillEntity: IndexedEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(
        name: "Maths Skill",
        numericFormat: "\(placeholder: .int) maths skills"
    )
    static let defaultQuery = SkillEntityQuery()

    let id: String
    let name: String
    /// "Algebra · Class 9 · Ready to learn".
    let summary: String

    init(record: SpotlightSkillRecord) {
        id = record.skillID
        name = record.name
        summary = record.summary
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(summary)", image: .init(systemName: "function"))
    }
}

struct SkillEntityQuery: EntityStringQuery {
    /// How many skills a search or the suggestions list offers.
    static let listLimit = 30

    func entities(for identifiers: [SkillEntity.ID]) async throws -> [SkillEntity] {
        let recordsByID = Dictionary(
            await HabitsServices.shared.skillRecords().map { ($0.skillID, $0) },
            uniquingKeysWith: { first, _ in first }
        )
        return identifiers.compactMap { recordsByID[$0].map(SkillEntity.init(record:)) }
    }

    func entities(matching string: String) async throws -> [SkillEntity] {
        let records = await HabitsServices.shared.skillRecords()
        return Self.records(records, matching: string).prefix(Self.listLimit).map(SkillEntity.init(record:))
    }

    /// The student's next skills, then what's due and ready (what they'd want to be quizzed on).
    func suggestedEntities() async throws -> [SkillEntity] {
        await HabitsServices.shared.suggestedSkillRecords(limit: Self.listLimit).map(SkillEntity.init(record:))
    }

    /// Name matches first (those starting with the words before the rest),
    /// then the strand, cluster or grade; case and accents ignored.
    nonisolated static func records(_ records: [SpotlightSkillRecord], matching searchText: String) -> [SpotlightSkillRecord] {
        let query = folded(searchText)
        guard !query.isEmpty else { return records }
        func rank(_ record: SpotlightSkillRecord) -> Int? {
            let name = folded(record.name)
            if name.hasPrefix(query) { return 0 }
            if name.contains(query) { return 1 }
            let otherWords = [record.strandName, record.clusterName ?? "", record.gradeLabel].map(folded)
            return otherWords.contains { $0.contains(query) } ? 2 : nil
        }
        return records
            .compactMap { record in rank(record).map { (record, $0) } }
            .sorted { $0.1 < $1.1 }
            .map(\.0)
    }

    nonisolated private static func folded(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - Subjects

struct SubjectEntity: IndexedEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(
        name: "Subject",
        numericFormat: "\(placeholder: .int) subjects"
    )
    static let defaultQuery = SubjectEntityQuery()

    let id: String
    let name: String
    /// "Subject · 4 chats · 2 materials".
    let summary: String

    init(record: SpotlightSubjectRecord) {
        id = record.projectID
        name = record.name
        summary = record.summary
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(summary)", image: .init(systemName: "books.vertical"))
    }
}

struct SubjectEntityQuery: EntityStringQuery {
    func entities(for identifiers: [SubjectEntity.ID]) async throws -> [SubjectEntity] {
        let records = await HabitsServices.shared.subjectRecords()
        return identifiers.compactMap { identifier in
            records.first { $0.projectID == identifier }.map(SubjectEntity.init(record:))
        }
    }

    func entities(matching string: String) async throws -> [SubjectEntity] {
        let query = string.trimmingCharacters(in: .whitespacesAndNewlines)
        return await HabitsServices.shared.subjectRecords()
            .filter { query.isEmpty || $0.name.localizedStandardContains(query) }
            .map(SubjectEntity.init(record:))
    }

    func suggestedEntities() async throws -> [SubjectEntity] {
        await HabitsServices.shared.subjectRecords().map(SubjectEntity.init(record:))
    }
}
