//
//  LearningController.swift
//  Cognify
//
//  The app's learning state, for every learning screen (Today, Learn, Map,
//  Practice, the full-window flows and the island's tutor card): the graph,
//  the student, their routes, Today's summary, the placement in progress, the
//  practice or review item on screen, and the tutor session of the active
//  chat. Everything comes from the bridge (docs/learning-protocol.md); the app
//  never opens learner.sqlite.
//
//  CompanionCoordinator owns it (`learning`), connects it to the bridge, and
//  refreshes it when the bridge becomes ready and on learner_updated and
//  graph_updated. Tutor turns go back through the coordinator
//  (`tutorTurnRunner`), because a tutor turn is a turn of the chat: it needs
//  the same voice, canvas and interruption handling as a typed message.
//
//  States a screen can rely on:
//  - nothing loaded yet: `graphStatus == nil` (the bridge isn't ready);
//  - no graph or a skeleton: `graphStatus?.status` is .missing / .building,
//    with `graphStatus?.message` to show;
//  - no student: `learner?.student == nil` (show track setup);
//  - a command the bridge hasn't built yet: its activity is in
//    `unbuiltActivities`, and the screen keeps its honest placeholder;
//  - `loading` holds what is in flight; `lastError` the last failure to show.
//
//  Stage-2 screens may add `extension LearningController` in their own files
//  for view helpers; new bridge commands go through the contract.
//

import Foundation
import Observation

/// The full-window flows LearningFlowHost presents over the window.
enum LearningFlow: Hashable {
    /// Pick a track and route (first run, or changing route).
    case trackSetup
    /// The placement test in progress.
    case placement
    /// "Where your foundations break" (the latest result when nil).
    case placementResult(placementID: String?)
    /// Due reviews, one after another.
    case reviewSession
}

/// What the controller is doing, for spinners and for which commands aren't built yet.
enum LearningActivity: Hashable {
    case graph
    case learner
    case routes
    case today
    case enrolment
    case placement
    case placementResult
    case practice
    case review
    case examDate
    case dataExport
    case dataErasure
    case tutor
}

struct LearningErrorNotice: Equatable, Identifiable {
    let id = UUID()
    let activity: LearningActivity
    let code: LearningErrorCode?
    /// Plain words from the bridge, fit to show.
    let message: String
}

/// A screen of the full window a learning action asks for (FullAppView shows it).
enum LearningWindowScreen: Equatable {
    case today
    case learn
    case map(skillID: String?)
    case practice(skillID: String?)
    case conversation
}

struct LearningWindowRequest: Equatable {
    let id = UUID()
    let screen: LearningWindowScreen
}

/// The learning commands, as the controller uses them. ClaudeBridgeClient conforms; tests and previews need none.
protocol LearningBridgeCommanding: AnyObject {
    func getLearningGraph(knownContentHash: String?) async throws -> GraphGetReply
    func getLearnerState() async throws -> LearnerState
    func listLearningRoutes() async throws -> LearningRoutes
    func enrolLearner(track: LearningTrack, routeID: String) async throws -> LearnerEnrolReply
    func changeLearnerRoute(track: LearningTrack, routeID: String) async throws -> LearnerEnrolReply
    func startPlacement(abandoningCurrent: Bool) async throws -> PlacementState
    func resumePlacement() async throws -> PlacementState
    func answerPlacement(placementID: String, itemID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> PlacementAnswerReply
    func pausePlacement(placementID: String) async throws -> PlacementState
    func abandonPlacement(placementID: String) async throws -> PlacementState
    func getPlacementResult(placementID: String?) async throws -> PlacementResultView
    func nextPractice(skillID: String?) async throws -> PracticeNextReply
    func submitPractice(attemptID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> AttemptSubmitReply
    func practiceHint(attemptID: String) async throws -> AttemptHintReply
    func nextReview() async throws -> ReviewNextReply
    func submitReview(attemptID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> ReviewSubmitReply
    func reviewHint(attemptID: String) async throws -> AttemptHintReply
    func getToday() async throws -> TodaySummary
    func setExamDate(_ date: String?, label: String?) async throws -> ExamCountdown?
    func exportLearnerData(folderPath: String) async throws -> LearnerExportReply
    func eraseLearnerData() async throws -> LearnerEraseReply
    func startTutorSession(projectID: String?, sessionMinutes: Int?, language: ExplanationLanguage?) async throws -> StartTutorSessionReply
    func endTutorSession(sessionID: String) async throws -> EndTutorSessionReply
    func getTutorState(sessionID: String) async throws -> TutorStateView?
}

@MainActor
@Observable
final class LearningController {
    // MARK: - State

    private(set) var isBridgeReady = false
    /// nil until the bridge has answered once.
    private(set) var graphStatus: LearningGraphStatus?
    private(set) var graph: LearningGraphView?
    private(set) var learner: LearnerState?
    private(set) var routes: LearningRoutes?
    private(set) var today: TodaySummary?

    /// The placement in progress (or just finished, until the result shows).
    private(set) var placement: PlacementState?
    /// "Got it." after the last placement answer (never right or wrong).
    private(set) var placementAcknowledgement: String?
    private(set) var placementResult: PlacementResultView?

    /// The practice item on screen, its last feedback and how the skill moved.
    private(set) var practiceAttempt: LearningAttempt?
    private(set) var practiceFeedback: AnswerFeedback?
    private(set) var practiceSkillChange: SkillStateChange?
    /// Why practice_next had nothing (no items yet, nothing ready…).
    private(set) var practiceEmpty: PracticeNextReply?

    private(set) var reviewAttempt: LearningAttempt?
    private(set) var reviewFeedback: AnswerFeedback?
    private(set) var reviewRating: ReviewRating?
    private(set) var reviewDueCount = 0
    private(set) var reviewNextDueAt: String?

    /// The active chat's tutor session (nil when the chat has none).
    private(set) var tutor: TutorStateView?
    /// The card on screen in the tutor session (practice_item), and its last grade.
    private(set) var tutorCard: TutorPracticeCard?
    private(set) var tutorFeedback: AnswerFeedback?
    private(set) var tutorSummary: TutorSessionSummaryView?
    private(set) var isStartingTutorSession = false
    /// A tutor turn the coordinator is sending (its reply hasn't come back).
    private(set) var isTutorTurnInFlight = false

    /// The full-window flow on screen (LearningFlowHost), or nil.
    var presentedFlow: LearningFlow?
    /// The latest screen a learning action asked the window to show.
    private(set) var windowRequest: LearningWindowRequest?

    private(set) var loading: Set<LearningActivity> = []
    private(set) var lastError: LearningErrorNotice?
    /// Commands the bridge says aren't built yet: their screens keep the honest placeholder.
    private(set) var unbuiltActivities: Set<LearningActivity> = []
    /// Set only by `LearningController.sample(…)`: every screen shows its Sample badge.
    private(set) var isShowingSampleData = false

    // MARK: - Wiring

    @ObservationIgnored private weak var bridge: LearningBridgeCommanding?
    /// Sends a tutor turn through the coordinator (set by CompanionCoordinator).
    @ObservationIgnored var tutorTurnRunner: ((TutorTurnAction) -> Void)?
    /// Opens a tutor session's chat (set by CompanionCoordinator; it then sends the first turn).
    @ObservationIgnored var openTutorChat: ((CompanionChatSummary) async -> Void)?
    @ObservationIgnored private var activeChatSessionID: String?

    init() {}

    func connect(bridge: LearningBridgeCommanding) {
        self.bridge = bridge
    }

    // MARK: - Derived

    var student: LearningStudent? { learner?.student }
    var hasStudent: Bool { learner?.student != nil }
    var isGraphReady: Bool { graphStatus?.isReady == true }
    func isLoading(_ activity: LearningActivity) -> Bool { loading.contains(activity) }
    func isBuilt(_ activity: LearningActivity) -> Bool { !unbuiltActivities.contains(activity) }
    func skill(withID skillID: String) -> LearningSkill? { graph?.skill(withID: skillID) }
    func skillState(withID skillID: String) -> LearnerSkillState? { learner?.skill(withID: skillID) }

    // MARK: - Lifecycle

    func bridgeDidBecomeReady() async {
        isBridgeReady = true
        await refreshAll()
        if let activeChatSessionID { await refreshTutorState(forChat: activeChatSessionID) }
    }

    /// The bridge stopped (it restarts itself): attempts and the placement sitting are gone with it.
    func bridgeDidStop() {
        isBridgeReady = false
        isTutorTurnInFlight = false
    }

    func refreshAll() async {
        await refreshGraph()
        await refreshLearner()
        await refreshRoutes()
        await refreshToday()
    }

    func refreshGraph() async {
        let knownContentHash = graph?.contentHash
        guard let reply = await perform(.graph, reportsErrors: false, { try await $0.getLearningGraph(knownContentHash: knownContentHash) }) else { return }
        graphStatus = reply.graph
        if !reply.unchanged { graph = reply.view }
    }

    func refreshLearner() async {
        guard let state = await perform(.learner, reportsErrors: false, { try await $0.getLearnerState() }) else { return }
        learner = state
        graphStatus = state.graph
    }

    func refreshRoutes() async {
        guard let reply = await perform(.routes, reportsErrors: false, { try await $0.listLearningRoutes() }) else { return }
        routes = reply
    }

    func refreshToday() async {
        guard let summary = await perform(.today, reportsErrors: false, { try await $0.getToday() }) else { return }
        today = summary
    }

    /// learner_updated and graph_updated refresh what they change; the tutor's events update the session.
    func handle(_ event: LearningBridgeEvent) {
        switch event {
        case .learnerUpdated:
            Task {
                await refreshLearner()
                await refreshToday()
            }
        case .graphUpdated(let status):
            graphStatus = status
            Task {
                await refreshGraph()
                await refreshRoutes()
            }
        case .practiceItem(let sessionID, _, let card):
            guard sessionID == activeChatSessionID else { return }
            tutorCard = card
            tutorFeedback = nil
        case .answerGraded(let sessionID, _, let feedback):
            guard sessionID == activeChatSessionID else { return }
            tutorFeedback = feedback
        case .tutorState(let sessionID, let state):
            guard sessionID == activeChatSessionID else { return }
            tutor = state
            if state.card == nil { tutorCard = nil }
        case .tutorSessionFinished(let sessionID, let summary):
            guard sessionID == activeChatSessionID else { return }
            tutorSummary = summary
            Task { await refreshToday() }
        }
    }

    /// The coordinator's active chat changed: its tutor session (if any) is the one shown.
    func activeChatDidChange(to sessionID: String?) {
        guard sessionID != activeChatSessionID else { return }
        activeChatSessionID = sessionID
        if tutor?.chatSessionId != sessionID {
            tutor = nil
            tutorCard = nil
            tutorFeedback = nil
            tutorSummary = nil
        }
        guard let sessionID, isBridgeReady else { return }
        Task { await refreshTutorState(forChat: sessionID) }
    }

    private func refreshTutorState(forChat sessionID: String) async {
        guard let reply = await perform(.tutor, reportsErrors: false, { try await $0.getTutorState(sessionID: sessionID) }) else { return }
        guard sessionID == activeChatSessionID else { return }
        tutor = reply
        tutorCard = reply?.card
    }

    // MARK: - Enrolment

    /// Enrols the local student (or changes their route). Returns whether it worked.
    @discardableResult
    func enrol(track: LearningTrack, routeID: String) async -> Bool {
        let changingRoute = hasStudent
        let reply = await perform(.enrolment) { bridge in
            changingRoute
                ? try await bridge.changeLearnerRoute(track: track, routeID: routeID)
                : try await bridge.enrolLearner(track: track, routeID: routeID)
        }
        guard let reply else { return false }
        learner = reply.learner
        if reply.abandonedPlacementId != nil { placement = nil }
        await refreshRoutes()
        await refreshToday()
        return true
    }

    // MARK: - Placement

    func startPlacement(abandoningCurrent: Bool = false) async {
        guard let state = await perform(.placement, { try await $0.startPlacement(abandoningCurrent: abandoningCurrent) }) else { return }
        placement = state
        placementAcknowledgement = nil
        presentedFlow = .placement
    }

    func resumePlacement() async {
        guard let state = await perform(.placement, { try await $0.resumePlacement() }) else { return }
        placement = state
        placementAcknowledgement = nil
        presentedFlow = .placement
    }

    /// Answers the question on screen. When it was the last, the result shows.
    func answerPlacement(_ answer: LearnerAnswer, timeTakenMilliseconds: Int?) async {
        guard let placement, let itemID = placement.question?.item.itemId else { return }
        let placementID = placement.placementId
        let reply = await perform(.placement) { bridge in
            try await bridge.answerPlacement(placementID: placementID, itemID: itemID, answer: answer, timeTakenMilliseconds: timeTakenMilliseconds)
        }
        guard let reply else { return }
        self.placement = reply.placement
        placementAcknowledgement = reply.acknowledgement
        if let result = reply.result {
            placementResult = result
            presentedFlow = .placementResult(placementID: result.placementId)
            await refreshLearner()
            await refreshToday()
        }
    }

    /// Pause: the next sitting carries on from the same question.
    func pausePlacement() async {
        guard let placementID = placement?.placementId else { return }
        guard let state = await perform(.placement, { try await $0.pausePlacement(placementID: placementID) }) else { return }
        placement = state
        presentedFlow = nil
        await refreshToday()
    }

    func abandonPlacement() async {
        guard let placementID = placement?.placementId else { return }
        guard let state = await perform(.placement, { try await $0.abandonPlacement(placementID: placementID) }) else { return }
        placement = state
        presentedFlow = nil
        await refreshToday()
    }

    func loadPlacementResult(placementID: String? = nil) async {
        guard let result = await perform(.placementResult, { try await $0.getPlacementResult(placementID: placementID) }) else { return }
        placementResult = result
    }

    // MARK: - Practice

    /// The next practice item (for this skill, or the bridge's pick).
    func nextPractice(skillID: String? = nil) async {
        guard let reply = await perform(.practice, { try await $0.nextPractice(skillID: skillID) }) else { return }
        practiceAttempt = reply.attempt
        practiceFeedback = nil
        practiceSkillChange = nil
        practiceEmpty = reply.attempt == nil ? reply : nil
    }

    func submitPractice(_ answer: LearnerAnswer, timeTakenMilliseconds: Int?) async {
        guard let attemptID = practiceAttempt?.attemptId else { return }
        let reply = await perform(.practice) { bridge in
            try await bridge.submitPractice(attemptID: attemptID, answer: answer, timeTakenMilliseconds: timeTakenMilliseconds)
        }
        guard let reply else { return }
        practiceAttempt = reply.attempt
        practiceFeedback = reply.feedback
        practiceSkillChange = reply.skillChange
    }

    func askForPracticeHint() async {
        guard let attemptID = practiceAttempt?.attemptId else { return }
        guard let reply = await perform(.practice, { try await $0.practiceHint(attemptID: attemptID) }) else { return }
        practiceAttempt = reply.attempt
    }

    func endPractice() {
        practiceAttempt = nil
        practiceFeedback = nil
        practiceSkillChange = nil
        practiceEmpty = nil
    }

    // MARK: - Reviews

    func nextReview() async {
        guard let reply = await perform(.review, { try await $0.nextReview() }) else { return }
        reviewAttempt = reply.attempt
        reviewFeedback = nil
        reviewRating = nil
        reviewDueCount = reply.dueCount
        reviewNextDueAt = reply.nextDueAt
    }

    func submitReview(_ answer: LearnerAnswer, timeTakenMilliseconds: Int?) async {
        guard let attemptID = reviewAttempt?.attemptId else { return }
        let reply = await perform(.review) { bridge in
            try await bridge.submitReview(attemptID: attemptID, answer: answer, timeTakenMilliseconds: timeTakenMilliseconds)
        }
        guard let reply else { return }
        reviewAttempt = reply.attempt
        reviewFeedback = reply.feedback
        reviewRating = reply.rating
        reviewDueCount = reply.dueCount
        reviewNextDueAt = reply.nextDueAt
    }

    func askForReviewHint() async {
        guard let attemptID = reviewAttempt?.attemptId else { return }
        guard let reply = await perform(.review, { try await $0.reviewHint(attemptID: attemptID) }) else { return }
        reviewAttempt = reply.attempt
    }

    func endReviews() {
        reviewAttempt = nil
        reviewFeedback = nil
        reviewRating = nil
        if presentedFlow == .reviewSession { presentedFlow = nil }
        Task { await refreshToday() }
    }

    // MARK: - Today and the student's data

    /// nil clears it. The day is the student's own calendar day.
    func setExamDate(_ date: Date?, label: String?) async {
        let dayString = date.map { Self.calendarDayString(for: $0) }
        guard let exam = await perform(.examDate, { try await $0.setExamDate(dayString, label: label) }) else { return }
        if var summary = today {
            summary.exam = exam
            today = summary
        }
        await refreshToday()
    }

    /// "Download my data": JSON and CSV into the folder. Returns what was written.
    func exportData(toFolder folderURL: URL) async -> LearnerExportReply? {
        await perform(.dataExport) { try await $0.exportLearnerData(folderPath: folderURL.path) }
    }

    /// Deletes the local student's learning data. Ask the student first.
    @discardableResult
    func eraseData() async -> Bool {
        guard let reply = await perform(.dataErasure, { try await $0.eraseLearnerData() }) else { return false }
        placement = nil
        placementResult = nil
        endPractice()
        reviewAttempt = nil
        presentedFlow = nil
        await refreshAll()
        return reply.erased
    }

    // MARK: - Tutor sessions

    /// Plans today's session in a new chat, opens it and starts the first turn (the coordinator does those two).
    func startTutorSession(projectID: String? = nil, sessionMinutes: Int? = nil, language: ExplanationLanguage? = nil) async {
        isStartingTutorSession = true
        defer { isStartingTutorSession = false }
        let reply = await perform(.tutor) { bridge in
            try await bridge.startTutorSession(projectID: projectID, sessionMinutes: sessionMinutes, language: language)
        }
        guard let reply else { return }
        tutor = reply.tutor
        tutorCard = reply.tutor.card
        tutorFeedback = nil
        tutorSummary = nil
        // Set first, so the coordinator's chat switch below reads as the tutor's (FullAppView shows Learn).
        activeChatSessionID = reply.chat.sessionId
        requestWindowScreen(.learn)
        await openTutorChat?(reply.chat)
    }

    func submitTutorAnswer(_ answer: LearnerAnswer, timeTakenMilliseconds: Int?) {
        guard let itemID = tutorCard?.itemId else { return }
        runTutorTurn(.submitAnswer(itemID: itemID, answer: answer, timeTakenMilliseconds: timeTakenMilliseconds))
    }

    func tutorDontKnow() {
        guard let itemID = tutorCard?.itemId else { return }
        runTutorTurn(.dontKnow(itemID: itemID))
    }

    func askTutorForHelp(_ kind: TutorHelpKind) {
        runTutorTurn(.help(kind))
    }

    func continueTutorSession() {
        runTutorTurn(.continueSession)
    }

    func endTutorSession() async {
        guard let sessionID = tutor?.chatSessionId else { return }
        guard let reply = await perform(.tutor, { try await $0.endTutorSession(sessionID: sessionID) }) else { return }
        tutor = reply.tutor
        tutorSummary = reply.summary
        tutorCard = nil
        await refreshToday()
    }

    private func runTutorTurn(_ action: TutorTurnAction) {
        guard tutor != nil, let tutorTurnRunner else { return }
        isTutorTurnInFlight = true
        tutorTurnRunner(action)
    }

    /// The coordinator's tutor turn came back.
    func handleTutorActionReply(_ reply: TutorActionReply) {
        isTutorTurnInFlight = false
        tutor = reply.tutor
        if let feedback = reply.feedback { tutorFeedback = feedback }
        if reply.tutor.card == nil { tutorCard = nil }
    }

    func handleTutorActionFailure(_ error: Error) {
        isTutorTurnInFlight = false
        record(error, during: .tutor, reportsErrors: true)
    }

    // MARK: - Flows and the window

    func present(_ flow: LearningFlow) {
        presentedFlow = flow
    }

    func dismissFlow() {
        presentedFlow = nil
    }

    func requestWindowScreen(_ screen: LearningWindowScreen) {
        windowRequest = LearningWindowRequest(screen: screen)
    }

    func dismissError() {
        lastError = nil
    }

    // MARK: - Running commands

    /// Runs one command: `loading` while it runs; on failure, `lastError` (unless `reportsErrors` is off,
    /// for background refreshes) or `unbuiltActivities` for a command that isn't built yet.
    private func perform<Value>(
        _ activity: LearningActivity,
        reportsErrors: Bool = true,
        _ work: (LearningBridgeCommanding) async throws -> Value
    ) async -> Value? {
        guard let bridge else { return nil }
        loading.insert(activity)
        defer { loading.remove(activity) }
        do {
            let value = try await work(bridge)
            unbuiltActivities.remove(activity)
            return value
        } catch {
            record(error, during: activity, reportsErrors: reportsErrors)
            return nil
        }
    }

    private func record(_ error: Error, during activity: LearningActivity, reportsErrors: Bool) {
        let code = (error as? ClaudeBridgeError)?.code
        switch code {
        case .notBuiltYet:
            unbuiltActivities.insert(activity)
            return
        case .noStudent:
            // Not a failure: nobody has enrolled yet, so the screens show track setup.
            if activity == .learner, var state = learner {
                state.student = nil
                learner = state
            }
            if !reportsErrors { return }
        default:
            break
        }
        CognifyDebugLog.write("🎓 Learning \(activity) failed: \(error.localizedDescription)")
        guard reportsErrors else { return }
        lastError = LearningErrorNotice(activity: activity, code: code, message: error.localizedDescription)
    }

    /// YYYY-MM-DD in the student's own calendar.
    static func calendarDayString(for date: Date, calendar: Calendar = .current) -> String {
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", components.year ?? 0, components.month ?? 0, components.day ?? 0)
    }
}

// MARK: - Sample data (previews and snapshots only)

extension LearningController {
    /// What a sample controller shows.
    enum SampleScenario {
        /// Before enrolment: track setup.
        case newStudent
        /// Enrolled, placement half done.
        case placementInProgress
        /// Placed; Today has a plan, reviews are due, a practice item is on screen.
        case placed
        /// In a tutor session.
        case tutoring
        /// The graph is still a skeleton.
        case graphBuilding
    }

    /// A controller filled with LearningSampleData and no bridge. Screens show their Sample badge.
    static func sample(_ scenario: SampleScenario = .placed) -> LearningController {
        let controller = LearningController()
        controller.isShowingSampleData = true
        controller.isBridgeReady = true
        controller.graphStatus = LearningSampleData.graphStatus
        controller.graph = LearningSampleData.graph
        controller.routes = LearningSampleData.routes
        switch scenario {
        case .newStudent:
            controller.learner = LearningSampleData.learnerBeforeEnrolment
            controller.today = LearningSampleData.today(hero: LearningSampleData.heroNeedsRoute)
        case .placementInProgress:
            controller.learner = LearningSampleData.learner
            controller.placement = LearningSampleData.placementInProgress
            controller.today = LearningSampleData.today(hero: LearningSampleData.heroPlacementInProgress)
        case .placed:
            controller.learner = LearningSampleData.learner
            controller.today = LearningSampleData.today()
            controller.placementResult = LearningSampleData.placementResult
            controller.practiceAttempt = LearningSampleData.practiceAttemptMultipleChoice
            controller.reviewAttempt = LearningSampleData.reviewAttempt
            controller.reviewDueCount = LearningSampleData.today().dueReviews.count
        case .tutoring:
            controller.learner = LearningSampleData.learner
            controller.today = LearningSampleData.today()
            controller.tutor = LearningSampleData.tutorState
            controller.tutorCard = LearningSampleData.tutorCard
            controller.activeChatSessionID = LearningSampleData.tutorState.chatSessionId
        case .graphBuilding:
            controller.graphStatus = LearningSampleData.graphStatusBuilding
            controller.graph = nil
            controller.learner = nil
            controller.today = LearningSampleData.today(hero: LearningSampleData.heroGraphNotReady, graph: LearningSampleData.graphStatusBuilding)
        }
        return controller
    }
}
