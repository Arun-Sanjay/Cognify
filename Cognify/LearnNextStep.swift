//
//  LearnNextStep.swift
//  Cognify
//
//  What the student should do next, shared by Today's hero card and Learn's
//  start page, so the two always agree: pick a route, take (or finish) the
//  placement test, start today's session, or nothing because the maths map
//  is still being built. Today's summary says it (`TodayHero.state`); until
//  the bridge sends one, it's worked out from the graph and the student.
//
//  Also here: whether a screen has any learning data to show yet, and the
//  last unfinished tutor session (remembered on this Mac, so Learn and Today
//  can offer to pick it up; the bridge resumes it when a session starts).
//

import SwiftUI

/// Whether a learning screen has the bridge's data yet.
enum LearningDataAvailability: Equatable {
    /// The bridge hasn't answered yet (it's starting).
    case waitingForBridge
    /// The bridge answered that this part isn't built yet: keep an honest empty state.
    case notBuiltYet
    case available
}

extension LearningController {
    /// What comes next for the student, or nil while nothing is known yet.
    var nextStep: TodayHeroState? {
        if let heroState = today?.hero.state, heroState != .unrecognized { return heroState }
        guard let graphStatus else { return nil }
        guard graphStatus.isReady else { return .graphNotReady }
        guard let learner else { return nil }
        guard learner.student != nil else { return .needsRoute }
        if let placement, placement.status == .inProgress || placement.status == .paused { return .placementInProgress }
        switch learner.latestPlacement?.status {
        case .inProgress: return .placementInProgress
        case .finished: return .ready
        case .abandoned, .unrecognized, nil: return .needsPlacement
        }
    }

    /// Whether `activity`'s data can be shown: the bridge has to be up, and the command built.
    func availability(of activity: LearningActivity) -> LearningDataAvailability {
        if !isBuilt(activity) { return .notBuiltYet }
        if !isBridgeReady && graphStatus == nil { return .waitingForBridge }
        return .available
    }

    /// The placement's progress for "6 of about 30 answered": the one on screen, else Today's.
    var placementProgress: (answered: Int, aboutTotal: Int)? {
        if let placement, placement.aboutTotal > 0 { return (placement.answeredCount, placement.aboutTotal) }
        if let answered = today?.hero.placementAnsweredCount, let aboutTotal = today?.hero.placementAboutTotal, aboutTotal > 0 {
            return (answered, aboutTotal)
        }
        if let latest = learner?.latestPlacement, latest.status == .inProgress, latest.aboutTotal > 0 {
            return (latest.answeredCount, latest.aboutTotal)
        }
        return nil
    }

    /// Does the next step. Starting a session asks the window for Learn (the
    /// controller does that); it runs at the length the student uses on Learn
    /// (`preferredSessionMinutes`, which Today's plan is planned at too), in
    /// `language` or, without one, the language saved for the student.
    func takeNextStep(_ step: TodayHeroState, projectID: String? = nil, language: ExplanationLanguage? = nil) {
        switch step {
        case .needsRoute:
            present(.trackSetup)
        case .needsPlacement:
            Task {
                await startPlacement()
                // A test started since Today was fetched (from the Map, a Shortcut) carries on instead.
                if presentedFlow != .placement, lastError?.code == .placementInProgress {
                    dismissError()
                    await resumePlacement()
                }
            }
        case .placementInProgress:
            Task { await resumePlacement() }
        case .ready, .allCaughtUp:
            startLearnSession(projectID: projectID, language: language)
        case .graphNotReady, .unrecognized:
            break
        }
    }

    /// The last failure of one of these activities, in the bridge's plain words.
    func errorMessage(for activities: Set<LearningActivity>) -> String? {
        guard let lastError, activities.contains(lastError.activity) else { return nil }
        return lastError.message
    }
}

// MARK: - Words

/// How each next step reads, on Today's hero card and on Learn.
enum LearningNextStepWords {
    static func title(_ step: TodayHeroState, resumesSession: Bool = false) -> String {
        switch step {
        case .graphNotReady: "Your maths map is being built"
        case .needsRoute: "Pick your route"
        case .needsPlacement: "Take the placement test"
        case .placementInProgress: "Finish your placement test"
        case .ready: resumesSession ? "Carry on with today's session" : "Start today's session"
        case .allCaughtUp: "All caught up"
        case .unrecognized: "Today"
        }
    }

    static func detail(_ step: TodayHeroState, graphMessage: String? = nil, placementProgress: (answered: Int, aboutTotal: Int)? = nil) -> String? {
        switch step {
        case .graphNotReady:
            return graphMessage ?? "Cognify's map of the maths is still being written. Sessions start once it's ready."
        case .needsRoute:
            return "Tell Cognify where you're coming from and where you're heading, so it knows which maths you need."
        case .needsPlacement:
            return "No marks, and no right or wrong while you take it. It finds where your foundations break, so your sessions start in the right place. Pause any time."
        case .placementInProgress:
            if let placementProgress {
                return "\(placementProgress.answered) of about \(placementProgress.aboutTotal) answered. It carries on where you left off."
            }
            return "It carries on where you left off."
        case .ready, .allCaughtUp, .unrecognized:
            return nil
        }
    }

    /// The button that takes the step (nil: nothing to press).
    static func actionTitle(_ step: TodayHeroState, resumesSession: Bool = false) -> String? {
        switch step {
        case .needsRoute: "Pick Your Route"
        case .needsPlacement: "Start the Test"
        case .placementInProgress: "Carry On"
        case .ready: resumesSession ? "Carry On" : "Start"
        case .allCaughtUp: "Another Session"
        case .graphNotReady, .unrecognized: nil
        }
    }

    static func actionSymbol(_ step: TodayHeroState) -> String {
        switch step {
        case .needsRoute: "signpost.right"
        case .needsPlacement, .placementInProgress, .ready, .allCaughtUp: "play.fill"
        case .graphNotReady, .unrecognized: "hourglass"
        }
    }

    /// The step's activity, for its spinner and its error.
    static func activity(_ step: TodayHeroState) -> LearningActivity? {
        switch step {
        case .needsRoute: .enrolment
        case .needsPlacement, .placementInProgress: .placement
        case .ready, .allCaughtUp: .tutor
        case .graphNotReady, .unrecognized: nil
        }
    }
}

// MARK: - The unfinished session

/// The last tutor session that hadn't finished, remembered on this Mac
/// (UserDefaults `learnUnfinishedTutorSession`), so Today and Learn can say
/// "carry on" instead of "start". Starting a session resumes it: the bridge
/// picks up an unfinished session that started the same day (`resumed`;
/// tutorSessions.ts findResumableSession reads the session's start, not its
/// last change, so a session begun before midnight is not carried on after).
struct LearnUnfinishedSession: Codable, Equatable {
    static let defaultsKey = "learnUnfinishedTutorSession"

    var chatSessionID: String
    var tutorSessionID: String
    var skillName: String?
    var segmentNumber: Int
    var segmentCount: Int
    /// ISO 8601, the session's last change.
    var updatedAt: String
    /// ISO 8601, when the session started: what the bridge's same-day rule
    /// reads. nil in what an older build remembered: then it isn't offered
    /// as "carry on" (whether the bridge would resume it can't be told).
    var startedAt: String?

    init(chatSessionID: String, tutorSessionID: String, skillName: String?, segmentNumber: Int, segmentCount: Int, updatedAt: String, startedAt: String?) {
        self.chatSessionID = chatSessionID
        self.tutorSessionID = tutorSessionID
        self.skillName = skillName
        self.segmentNumber = segmentNumber
        self.segmentCount = segmentCount
        self.updatedAt = updatedAt
        self.startedAt = startedAt
    }

    init(_ tutor: TutorStateView) {
        self.init(
            chatSessionID: tutor.chatSessionId,
            tutorSessionID: tutor.tutorSessionId,
            skillName: tutor.skillName,
            segmentNumber: tutor.segmentNumber,
            segmentCount: tutor.segmentCount,
            updatedAt: tutor.updatedAt,
            startedAt: tutor.startedAt
        )
    }

    /// The bridge only resumes a session that started on the same day
    /// (its start, whenever it last changed), so the app promises "it picks
    /// up from there" by the same rule.
    func isFrom(sameDayAs now: Date, calendar: Calendar = .current) -> Bool {
        guard let startedAt, let startedDate = ChatTimestampFormatter.date(fromISO8601: startedAt) else { return false }
        return calendar.isDate(startedDate, inSameDayAs: now)
    }

    /// "Simplify surds, part 3 of 5".
    var progressLine: String {
        let partText = segmentCount > 0 ? "part \(min(max(segmentNumber, 1), segmentCount)) of \(segmentCount)" : nil
        return [skillName, partText].compactMap { $0 }.joined(separator: ", ")
    }

    static func decoded(from storage: String) -> LearnUnfinishedSession? {
        guard !storage.isEmpty, let data = storage.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(LearnUnfinishedSession.self, from: data)
    }

    var encoded: String {
        guard let data = try? JSONEncoder().encode(self) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }

    /// The remembered session, if it can still be resumed today.
    static func resumable(from storage: String, now: Date) -> LearnUnfinishedSession? {
        guard let session = decoded(from: storage), session.isFrom(sameDayAs: now) else { return nil }
        return session
    }
}

extension View {
    /// Keeps `LearnUnfinishedSession` up to date while this view is on screen:
    /// a running session is remembered, a finished one forgotten.
    func remembersUnfinishedTutorSession(_ learning: LearningController) -> some View {
        modifier(UnfinishedTutorSessionMemory(learning: learning))
    }
}

private struct UnfinishedTutorSessionMemory: ViewModifier {
    let learning: LearningController
    @AppStorage(LearnUnfinishedSession.defaultsKey) private var storage = ""

    func body(content: Content) -> some View {
        content
            .onChange(of: learning.tutor, initial: true) { _, tutor in remember(tutor) }
            .onChange(of: learning.tutorSummary?.tutorSessionId, initial: true) { _, finishedSessionID in
                forget(tutorSessionID: finishedSessionID)
            }
            // Erased (or never enrolled): there's no session to carry on.
            .onChange(of: learning.isKnownToHaveNoStudent, initial: true) { _, hasNoStudent in
                if hasNoStudent, !learning.isShowingSampleData, !storage.isEmpty { storage = "" }
            }
    }

    private func remember(_ tutor: TutorStateView?) {
        // Sample data is never remembered: it would turn a real Start into "Carry on".
        guard let tutor, !learning.isShowingSampleData, !learning.isKnownToHaveNoStudent else { return }
        switch tutor.status {
        case .running, .notStarted:
            let encoded = LearnUnfinishedSession(tutor).encoded
            if encoded != storage { storage = encoded }
        case .finished:
            forget(tutorSessionID: tutor.tutorSessionId)
        case .unrecognized:
            break
        }
    }

    private func forget(tutorSessionID: String?) {
        guard let tutorSessionID, let remembered = LearnUnfinishedSession.decoded(from: storage),
              remembered.tutorSessionID == tutorSessionID else { return }
        storage = ""
    }
}
