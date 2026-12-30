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
//  - nothing loaded yet: `graphStatus == nil` (the bridge isn't ready, or
//    hasn't answered yet);
//  - the learning data won't open (learner.sqlite): `learningDataProblem`,
//    the bridge's words, while every learning command fails; the controller
//    tries again every minute (the bridge's own retry interval), and
//    `retryAfterLearningDataProblem()` tries at once;
//  - no graph or a skeleton: `graphStatus?.status` is .missing / .building,
//    with `graphStatus?.message` to show;
//  - no student: `learner?.student == nil` (show track setup);
//  - a command the bridge hasn't built yet: its activity is in
//    `unbuiltActivities`, and the screen keeps its honest placeholder;
//  - `loading` holds what is in flight; `lastError` the last failure to show.
//
//  The explanation language (`languageProfile`, `speechChoice`) comes with
//  learner_get and changes with `setExplanationLanguage` (and the "Move
//  toward English" switch with `setMoveTowardEnglish`). An English stage a
//  finished tutor session suggests waits in `pendingEnglishStageSuggestion`
//  until the student accepts or dismisses it: it is never applied silently,
//  and a dismissal is saved by the bridge so the next session doesn't offer
//  it straight away.
//
//  The tutor session shown is always the active chat's: a reply, a state or
//  a card for another chat never replaces it (the student may have switched
//  while it was on its way), and erasing the student or enrolling a new one
//  forgets it.
//  `preferredSessionMinutes` (Learn's length chips) is saved here, so Today
//  plans the session at the length Learn starts.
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
    /// skill_forecast_get.
    case skillForecast
    case enrolment
    case placement
    case placementResult
    case practice
    case review
    case examDate
    case dataExport
    case dataErasure
    case tutor
    /// learner_set_language.
    case language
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
    func enrolLearner(track: LearningTrack, routeID: String, answers: [String: String]) async throws -> LearnerEnrolReply
    func changeLearnerRoute(track: LearningTrack, routeID: String, answers: [String: String]) async throws -> LearnerEnrolReply
    func setLearnerLanguage(_ explanationLanguage: ExplanationLanguage, englishStage: Int?) async throws -> LearnerSetLanguageReply
    func updateLearnerLanguagePreferences(moveTowardEnglish: Bool?, declinesStageSuggestion: Bool) async throws -> LearnerSetLanguageReply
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
    func getToday(sessionMinutes: Int?) async throws -> TodaySummary
    func getSkillForecast(skillID: String) async throws -> SkillForecast?
    func setExamDate(_ date: String?, label: String?) async throws -> ExamCountdown?
    func exportLearnerData(folderPath: String) async throws -> LearnerExportReply
    func eraseLearnerData() async throws -> LearnerEraseReply
    func startTutorSession(projectID: String?, sessionMinutes: Int?, language: ExplanationLanguage?, focusSkillID: String?) async throws -> StartTutorSessionReply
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
    /// The knowledge tracing model's view of the skill the Map has open; nil when it has none.
    private(set) var skillForecast: SkillForecast?
    /// The skill the forecast is for, so a new answer refreshes it.
    @ObservationIgnored private var forecastSkillID: String?

    /// The language explanations are in (English at the track's default until the student chooses); nil until learner_get answers.
    private(set) var languageProfile: LearnerLanguageProfile?
    /// That language's speech-to-text and text-to-speech settings.
    private(set) var speechChoice: LearnerSpeechChoice?
    /// The English stage (0–3) the last tutor session suggests moving to: offer it, never apply it silently.
    private(set) var pendingEnglishStageSuggestion: Int?

    /// How long the student's sessions are (Learn's length chips): Today plans its session at this
    /// length, and a session started without a length uses it. Saved in UserDefaults; 5 to 120.
    var preferredSessionMinutes: Int {
        get { storedPreferredSessionMinutes }
        set {
            let minutes = Self.clampedSessionMinutes(newValue)
            guard minutes != storedPreferredSessionMinutes else { return }
            storedPreferredSessionMinutes = minutes
            preferences?.set(minutes, forKey: Self.preferredSessionMinutesKey)
            // Today's plan preview was planned at the old length.
            if isBridgeReady { Task { await refreshToday() } }
        }
    }
    private var storedPreferredSessionMinutes: Int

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
    /// A tutor turn the coordinator is sending for the active chat (its reply hasn't come back).
    /// Another chat's turn on its way doesn't count: switching chats never leaves this chat's card waiting.
    var isTutorTurnInFlight: Bool {
        guard let tutorTurnInFlightChatSessionID else { return false }
        return tutorTurnInFlightChatSessionID == activeChatSessionID
    }
    /// The chat whose tutor turn is on its way.
    private(set) var tutorTurnInFlightChatSessionID: String?

    /// The full-window flow on screen (LearningFlowHost), or nil.
    var presentedFlow: LearningFlow?
    /// The latest screen a learning action asked the window to show.
    private(set) var windowRequest: LearningWindowRequest?

    private(set) var loading: Set<LearningActivity> = []
    private(set) var lastError: LearningErrorNotice?
    /// The bridge couldn't open the learning data (learner.sqlite: errorCode learner-data-unavailable), in its
    /// words. Set by any command that fails that way, background refreshes too (they show no `lastError`),
    /// and cleared when a command gets through. Screens show it instead of "loading" with Try Again
    /// (`retryAfterLearningDataProblem()`); the controller also tries again every minute meanwhile.
    private(set) var learningDataProblem: LearningErrorNotice?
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
    /// Where `preferredSessionMinutes` is kept; nil for sample controllers, which save nothing.
    @ObservationIgnored private let preferences: UserDefaults?
    /// The next try at the learning data while it won't open, or the graph hasn't answered (`scheduleLearningDataRetry`).
    @ObservationIgnored private var learningDataRetryTask: Task<Void, Never>?

    /// How long to wait before trying the learning data again: the bridge opens learner.sqlite again at most
    /// once a minute (main.ts learningRuntime()), so sooner would only get the same failure.
    static let learningDataRetrySeconds: Double = 61

    /// The bridge's default session length (tutorSessions.ts defaultTutorSessionMinutes).
    static let defaultSessionMinutes = 30
    static let sessionMinutesRange = 5...120
    /// The key Learn's length chips used before the controller kept the length, so a chosen length carries over.
    static let preferredSessionMinutesKey = "learnSessionMinutes"

    init(preferences: UserDefaults? = .standard) {
        self.preferences = preferences
        let savedMinutes = preferences?.object(forKey: Self.preferredSessionMinutesKey) as? Int
        storedPreferredSessionMinutes = Self.clampedSessionMinutes(savedMinutes ?? Self.defaultSessionMinutes)
    }

    static func clampedSessionMinutes(_ minutes: Int) -> Int {
        min(sessionMinutesRange.upperBound, max(sessionMinutesRange.lowerBound, minutes))
    }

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
        tutorTurnInFlightChatSessionID = nil
        learningDataRetryTask?.cancel()
        learningDataRetryTask = nil
    }

    func refreshAll() async {
        await refreshGraph()
        await refreshLearner()
        await refreshRoutes()
        await refreshToday()
        // Nothing answered (learner.sqlite won't open, say): no screen asks again by itself, so the controller does.
        if isBridgeReady, graphStatus == nil { scheduleLearningDataRetry() }
    }

    /// Try Again on a screen showing `learningDataProblem`: everything at once (the bridge may still say no
    /// within its minute).
    func retryAfterLearningDataProblem() async {
        learningDataRetryTask?.cancel()
        learningDataRetryTask = nil
        await refreshAll()
    }

    /// One retry of everything after `learningDataRetrySeconds`, while the data won't open or the graph is unknown.
    private func scheduleLearningDataRetry() {
        guard learningDataRetryTask == nil, bridge != nil, !isShowingSampleData else { return }
        learningDataRetryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.learningDataRetrySeconds))
            guard let self, !Task.isCancelled else { return }
            self.learningDataRetryTask = nil
            guard self.isBridgeReady, self.learningDataProblem != nil || self.graphStatus == nil else { return }
            await self.refreshAll()
        }
    }

    func refreshGraph() async {
        let knownContentHash = graph?.contentHash
        guard let reply = await perform(.graph, reportsErrors: false, { try await $0.getLearningGraph(knownContentHash: knownContentHash) }) else { return }
        graphStatus = reply.graph
        if !reply.unchanged { graph = reply.view }
    }

    func refreshLearner() async {
        guard let state = await perform(.learner, reportsErrors: false, { try await $0.getLearnerState() }) else { return }
        applyLearnerState(state)
        graphStatus = state.graph
    }

    /// The learner state and the language it carries.
    private func applyLearnerState(_ state: LearnerState) {
        learner = state
        if let profile = state.languageProfile { languageProfile = profile }
        if let speech = state.speech { speechChoice = speech }
        dropEnglishStageSuggestionIfSettled()
    }

    func refreshRoutes() async {
        guard let reply = await perform(.routes, reportsErrors: false, { try await $0.listLearningRoutes() }) else { return }
        routes = reply
    }

    func refreshToday() async {
        let sessionMinutes = preferredSessionMinutes
        guard let summary = await perform(.today, reportsErrors: false, { try await $0.getToday(sessionMinutes: sessionMinutes) }) else { return }
        today = summary
    }

    /// Asks for the forecast of a skill now on screen. No forecast is normal (too few answers, a skill off every route).
    func loadSkillForecast(skillID: String) async {
        if forecastSkillID != skillID { skillForecast = nil }
        forecastSkillID = skillID
        let forecast = await perform(.skillForecast, reportsErrors: false, { try await $0.getSkillForecast(skillID: skillID) })
        // Another skill may have opened while this one was being asked about.
        guard forecastSkillID == skillID else { return }
        skillForecast = forecast ?? nil
    }

    /// learner_updated and graph_updated refresh what they change; the tutor's events update the session.
    func handle(_ event: LearningBridgeEvent) {
        switch event {
        case .learnerUpdated:
            Task {
                await refreshLearner()
                await refreshToday()
                if let forecastSkillID { await loadSkillForecast(skillID: forecastSkillID) }
            }
        case .graphUpdated(let status):
            graphStatus = status
            // The bridge sends learner_updated with it only when someone is enrolled; Today and the
            // learner state follow the graph either way ("map being built" → pick your route).
            Task {
                await refreshGraph()
                await refreshLearner()
                await refreshRoutes()
                await refreshToday()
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
        case .tutorSessionFinished(let sessionID, let summary, let englishStageSuggestion):
            // The suggestion is about the student, whichever chat is on screen.
            if let englishStageSuggestion { offerEnglishStage(englishStageSuggestion) }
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
        // A session from before this student existed belongs to an erased one: the chat stays, the session doesn't.
        let session = reply.flatMap { isFromBeforeTheStudent($0) ? nil : $0 }
        tutor = session
        tutorCard = session?.card
    }

    /// Whether a tutor session started before the current student enrolled (so it was an erased student's:
    /// tutor_get answers a chat's session whoever it belonged to).
    private func isFromBeforeTheStudent(_ session: TutorStateView) -> Bool {
        guard let createdAt = student?.createdAt,
              let studentCreated = ChatTimestampFormatter.date(fromISO8601: createdAt),
              let sessionStarted = ChatTimestampFormatter.date(fromISO8601: session.startedAt) else { return false }
        return sessionStarted < studentCreated
    }

    /// Forgets the tutor session on screen and the one remembered for "Carry on" (after erasure, or when a new
    /// student enrols: either way it was someone else's).
    private func forgetTutorSession() {
        tutor = nil
        tutorCard = nil
        tutorFeedback = nil
        tutorSummary = nil
        tutorTurnInFlightChatSessionID = nil
        preferences?.removeObject(forKey: LearnUnfinishedSession.defaultsKey)
    }

    // MARK: - Enrolment

    /// Enrols the local student (or changes their route). Returns whether it worked.
    /// `answers`: set-up questions that pick no route (medium of instruction, academic year,
    /// catch-up goals), questionId → answer; merged into the student's, read back as `student.profileAnswers`.
    @discardableResult
    func enrol(track: LearningTrack, routeID: String, answers: [String: String] = [:]) async -> Bool {
        let changingRoute = hasStudent
        let reply = await perform(.enrolment) { bridge in
            changingRoute
                ? try await bridge.changeLearnerRoute(track: track, routeID: routeID, answers: answers)
                : try await bridge.enrolLearner(track: track, routeID: routeID, answers: answers)
        }
        guard let reply else { return false }
        // A new student has no tutor session yet: one still on screen was an erased student's.
        if reply.created { forgetTutorSession() }
        applyLearnerState(reply.learner)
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
        // The worked solution ends the attempt (no try is left to copy it into): the last try's
        // "Not quite. Have another look." no longer applies, and the hint itself shows how it goes.
        if reply.attempt.finished, reply.hint.isFullSolution { practiceFeedback = nil }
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
        // (A review never gets the worked solution before its one try: plan §5 rule 7.)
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
        await eraseDataReply()?.erased ?? false
    }

    /// "Start over as a new student": the same erasure, where having nobody
    /// enrolled is fine too (a language chosen for whoever enrols next still
    /// goes). Returns false only when the bridge couldn't do it.
    func eraseDataToStartOver() async -> Bool {
        await eraseDataReply() != nil
    }

    private func eraseDataReply() async -> LearnerEraseReply? {
        guard let reply = await perform(.dataErasure, { try await $0.eraseLearnerData() }) else { return nil }
        pendingEnglishStageSuggestion = nil
        placement = nil
        placementAcknowledgement = nil
        placementResult = nil
        endPractice()
        reviewAttempt = nil
        reviewFeedback = nil
        reviewRating = nil
        // The tutor session was the erased student's: its chat stays, the session goes (and "Carry on" with it).
        forgetTutorSession()
        presentedFlow = nil
        await refreshAll()
        return reply
    }

    // MARK: - The explanation language

    /// Saves the language explanations are in. `englishStage` nil: a new language starts at the
    /// track's starting stage and the same language keeps its stage. Works before enrolment too
    /// (the bridge keeps it for the student who enrols next).
    func setExplanationLanguage(_ language: ExplanationLanguage, englishStage: Int? = nil) async {
        guard let reply = await perform(.language, { try await $0.setLearnerLanguage(language, englishStage: englishStage) }) else { return }
        applyLanguageReply(reply)
    }

    /// "Move toward English" (Settings): on, the tutor may suggest the next English stage after sessions; off, it
    /// doesn't (and an offer on screen goes). The language and stage stay as they are.
    func setMoveTowardEnglish(_ on: Bool) async {
        guard let reply = await perform(.language, { try await $0.updateLearnerLanguagePreferences(moveTowardEnglish: on, declinesStageSuggestion: false) }) else { return }
        if !on { pendingEnglishStageSuggestion = nil }
        applyLanguageReply(reply)
    }

    /// Moves to the English stage the last session suggested.
    func acceptEnglishStageSuggestion() async {
        guard let suggestion = pendingEnglishStageSuggestion, let language = languageProfile?.explanationLanguage else { return }
        await setExplanationLanguage(language, englishStage: suggestion)
    }

    /// Not now: the stage stays as it is. The offer goes at once, and the bridge remembers the answer
    /// (learner_set_language `declineStageSuggestion`), so the tutor counts its sessions from now before
    /// offering again instead of offering it after the very next one.
    func dismissEnglishStageSuggestion() async {
        guard pendingEnglishStageSuggestion != nil else { return }
        pendingEnglishStageSuggestion = nil
        // Only a student's sessions make offers; with nobody enrolled there's nothing to remember.
        guard hasStudent else { return }
        guard let reply = await perform(.language, { try await $0.updateLearnerLanguagePreferences(moveTowardEnglish: nil, declinesStageSuggestion: true) }) else { return }
        applyLanguageReply(reply)
    }

    /// learner_set_language's reply: the profile and its speech settings, on their own and in the learner state.
    private func applyLanguageReply(_ reply: LearnerSetLanguageReply) {
        languageProfile = reply.languageProfile
        speechChoice = reply.speech
        if var state = learner {
            state.languageProfile = reply.languageProfile
            state.speech = reply.speech
            learner = state
        }
        dropEnglishStageSuggestionIfSettled()
    }

    private func offerEnglishStage(_ stage: Int) {
        guard LearnerLanguageProfile.englishStages.contains(stage) else { return }
        pendingEnglishStageSuggestion = stage
        dropEnglishStageSuggestionIfSettled()
    }

    /// A suggestion the profile has already reached (or English, which has no stages) is no longer an offer.
    private func dropEnglishStageSuggestionIfSettled() {
        guard let suggestion = pendingEnglishStageSuggestion, let profile = languageProfile else { return }
        if profile.explanationLanguage == .english || profile.englishStage >= suggestion { pendingEnglishStageSuggestion = nil }
    }

    // MARK: - Tutor sessions

    /// Plans today's session in a new chat, opens it and starts the first turn (the coordinator does those two).
    /// `sessionMinutes` nil: `preferredSessionMinutes`, the length Today planned. `language` nil: the student's
    /// saved language. `focusSkillID`: start on that skill (Learn this on the Map).
    func startTutorSession(projectID: String? = nil, sessionMinutes: Int? = nil, language: ExplanationLanguage? = nil, focusSkillID: String? = nil) async {
        isStartingTutorSession = true
        defer { isStartingTutorSession = false }
        let minutes = sessionMinutes ?? preferredSessionMinutes
        let reply = await perform(.tutor) { bridge in
            try await bridge.startTutorSession(projectID: projectID, sessionMinutes: minutes, language: language, focusSkillID: focusSkillID)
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
        // The student may have switched chats meanwhile: the summary is that chat's, shown when they go back.
        if sessionID == activeChatSessionID {
            tutor = reply.tutor
            tutorSummary = reply.summary
            tutorCard = nil
        }
        await refreshToday()
    }

    private func runTutorTurn(_ action: TutorTurnAction) {
        guard let tutor, let tutorTurnRunner else { return }
        tutorTurnInFlightChatSessionID = tutor.chatSessionId
        tutorTurnRunner(action)
    }

    /// The coordinator's tutor turn came back. A reply for a chat that isn't the active one any more (the
    /// student switched while it was on its way) only ends that turn: its session comes back with tutor_get
    /// when they return, and it never lands over the chat on screen.
    func handleTutorActionReply(_ reply: TutorActionReply) {
        if tutorTurnInFlightChatSessionID == reply.tutor.chatSessionId { tutorTurnInFlightChatSessionID = nil }
        guard reply.tutor.chatSessionId == activeChatSessionID else { return }
        tutor = reply.tutor
        if let feedback = reply.feedback { tutorFeedback = feedback }
        if reply.tutor.card == nil { tutorCard = nil }
    }

    /// The coordinator's tutor turn failed, or never went (it must call this on every way out, so the card
    /// doesn't wait for a reply that isn't coming).
    func handleTutorActionFailure(_ error: Error) {
        tutorTurnInFlightChatSessionID = nil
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
            // A command got through, so the learning data opened.
            if learningDataProblem != nil { learningDataProblem = nil }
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
        case .learnerDataUnavailable:
            // Every learning command fails until learner.sqlite opens: say so on the screens, and try again.
            learningDataProblem = LearningErrorNotice(activity: activity, code: code, message: error.localizedDescription)
            scheduleLearningDataRetry()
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
    /// `languageProfile`: a chosen language (English when nil); `englishStageSuggestion`: a stage
    /// the last session suggests, as `pendingEnglishStageSuggestion`.
    static func sample(
        _ scenario: SampleScenario = .placed,
        languageProfile: LearnerLanguageProfile? = nil,
        englishStageSuggestion: Int? = nil
    ) -> LearningController {
        let controller = LearningController(preferences: nil)
        controller.isShowingSampleData = true
        controller.isBridgeReady = true
        controller.graphStatus = LearningSampleData.graphStatus
        controller.graph = LearningSampleData.graph
        controller.routes = LearningSampleData.routes
        controller.languageProfile = LearningSampleData.languageProfileEnglish
        controller.speechChoice = LearningSampleData.speechChoiceEnglish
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
        if let languageProfile {
            let speechChoice = LearningSampleData.speechChoice(for: languageProfile.explanationLanguage)
            controller.languageProfile = languageProfile
            controller.speechChoice = speechChoice
            if var state = controller.learner {
                state.languageProfile = languageProfile
                state.speech = speechChoice
                controller.learner = state
            }
        }
        controller.pendingEnglishStageSuggestion = englishStageSuggestion
        return controller
    }
}
