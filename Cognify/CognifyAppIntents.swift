//
//  CognifyAppIntents.swift
//  Cognify
//
//  Shortcuts, Siri and Spotlight actions (plan §8 item 7, "Spotlight /
//  Shortcuts actions"): Start today's session, Review due cards, Quiz me on
//  <skill>, Open my map, plus the two open intents Spotlight runs for a
//  skill or a subject it found. Each opens Cognify's window and does what
//  the window's own button would, through HabitsServices (which calls
//  LearningController and the window's navigation); none of them talks to
//  the bridge or changes anything the student didn't ask for.
//
//  The phrases (CognifyAppShortcuts) name the app, as Siri requires; "Quiz
//  me on <skill>" takes its skill names from SkillEntityQuery's suggestions,
//  refreshed when the student's next skills change
//  (HabitsServices calls `updateAppShortcutParameters`).
//

import AppIntents

struct StartTodaysSessionIntent: AppIntent {
    static let title: LocalizedStringResource = "Start Today's Session"
    static let description = IntentDescription(
        "Opens Cognify and starts today's maths session, or whatever comes first: picking your route, or the placement test."
    )
    static let supportedModes: IntentModes = .foreground

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let reply = await HabitsServices.shared.startTodaysSession()
        return .result(dialog: "\(reply)")
    }
}

struct ReviewDueCardsIntent: AppIntent {
    static let title: LocalizedStringResource = "Review Due Cards"
    static let description = IntentDescription("Opens your due reviews in Cognify, one after another.")
    static let supportedModes: IntentModes = .foreground

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let reply = await HabitsServices.shared.openReviews()
        return .result(dialog: "\(reply)")
    }
}

struct QuizMeOnSkillIntent: AppIntent {
    static let title: LocalizedStringResource = "Quiz Me on a Skill"
    static let description = IntentDescription("Opens Practice in Cognify on one maths skill.")
    static let supportedModes: IntentModes = .foreground

    @Parameter(title: "Skill", requestValueDialog: "Which skill?")
    var skill: SkillEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Quiz me on \(\.$skill)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let reply = await HabitsServices.shared.openPractice(skillID: skill.id, skillName: skill.name)
        return .result(dialog: "\(reply)")
    }
}

struct OpenMyMapIntent: AppIntent {
    static let title: LocalizedStringResource = "Open My Map"
    static let description = IntentDescription("Opens your knowledge map in Cognify: what you know, what's ready to learn, and your gaps.")
    static let supportedModes: IntentModes = .foreground

    @MainActor
    func perform() async throws -> some IntentResult {
        await HabitsServices.shared.openMap(skillID: nil)
        return .result()
    }
}

/// What Spotlight runs when the student picks a skill it found: the skill on the Map.
struct OpenSkillOnMapIntent: OpenIntent {
    static let title: LocalizedStringResource = "Show Skill on My Map"
    static let description = IntentDescription("Opens your knowledge map in Cognify at one skill.")

    @Parameter(title: "Skill")
    var target: SkillEntity

    @MainActor
    func perform() async throws -> some IntentResult {
        await HabitsServices.shared.openMap(skillID: target.id)
        return .result()
    }
}

/// What Spotlight runs when the student picks a subject it found: the subject's page.
struct OpenSubjectIntent: OpenIntent {
    static let title: LocalizedStringResource = "Open Subject"
    static let description = IntentDescription("Opens a subject's page in Cognify.")

    @Parameter(title: "Subject")
    var target: SubjectEntity

    @MainActor
    func perform() async throws -> some IntentResult {
        await HabitsServices.shared.show(.subject(projectID: target.id))
        return .result()
    }
}

struct CognifyAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartTodaysSessionIntent(),
            phrases: [
                "Start today's session in \(.applicationName)",
                "Start my \(.applicationName) session",
                "Study maths with \(.applicationName)",
            ],
            shortTitle: "Start Today's Session",
            systemImageName: "sun.max"
        )
        AppShortcut(
            intent: ReviewDueCardsIntent(),
            phrases: [
                "Review due cards in \(.applicationName)",
                "Start my \(.applicationName) reviews",
                "Do my reviews in \(.applicationName)",
            ],
            shortTitle: "Review Due Cards",
            systemImageName: "arrow.counterclockwise"
        )
        AppShortcut(
            intent: QuizMeOnSkillIntent(),
            phrases: [
                "Quiz me on \(\.$skill) in \(.applicationName)",
                "Practise \(\.$skill) in \(.applicationName)",
                "Quiz me in \(.applicationName)",
            ],
            shortTitle: "Quiz Me",
            systemImageName: "pencil.and.list.clipboard"
        )
        AppShortcut(
            intent: OpenMyMapIntent(),
            phrases: [
                "Open my map in \(.applicationName)",
                "Show my \(.applicationName) map",
            ],
            shortTitle: "Open My Map",
            systemImageName: "point.3.connected.trianglepath.dotted"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .purple
}
