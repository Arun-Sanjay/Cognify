//
//  CognifyAppIntentsServices.swift
//  Cognify
//
//  HabitsServices: Phase 6's habit features around the app (plan §8 item 7),
//  started by one call at launch:
//
//      HabitsServices.shared.start(companionCoordinator:showFullWindow:)
//
//  - the widget's snapshot, written whenever Today's summary changes
//    (WidgetSnapshotPublisher);
//  - the daily reminder, rescheduled with it (ReminderScheduler; its switch
//    and time are in Settings, `reminders`);
//  - Spotlight: the graph's skills and the subjects (SpotlightIndexer);
//  - Shortcuts and Siri (CognifyAppIntents.swift), whose actions come here;
//  - where a click from outside the window goes: the widget's cognify://
//    links, a reminder, a Spotlight result (`open`, `continueUserActivity`).
//
//  Everything here watches LearningController (and ProjectsSession for the
//  subjects); nothing talks to the bridge itself. Learning actions are
//  LearningController's own (startTutorSession, present(.reviewSession)…),
//  and screens are asked for through `requestWindowScreen`, the way the
//  window's own buttons do it.
//
//  Safe if `start` is never called: nothing is observed, scheduled,
//  indexed or written; Settings' reminder switch still saves the choice;
//  an intent opens Cognify (or says it can't) instead of failing.
//
//  (Named CognifyAppIntents…: the intents are its main callers.)
//

import AppIntents
import AppKit
import Combine
import CoreSpotlight
import Foundation
import Observation

@MainActor
final class HabitsServices: NSObject {
    static let shared = HabitsServices()

    /// The daily reminder (Settings' Reminders section reads and sets it).
    let reminders = ReminderScheduler()
    private let widgetPublisher = WidgetSnapshotPublisher()
    private let spotlightIndexer = SpotlightIndexer()

    private(set) var isStarted = false
    private weak var learning: LearningController?
    private weak var projectsSession: ProjectsSession?
    /// Brings up the full window (the app delegate owns it).
    private var showFullWindow: (() -> Void)?
    private var projectsCancellable: AnyCancellable?
    private var dayChangeObserver: NSObjectProtocol?
    private var appDidBecomeActiveObserver: NSObjectProtocol?
    /// Links that arrived before `start` (a click that launched Cognify).
    private var linksWaitingForStart: [HabitsLink] = []
    private var coalescedUpdateTask: Task<Void, Never>?
    /// The skills "Quiz me on <skill>" was last told about.
    private var skillIDsInShortcutPhrases: [String] = []

    private override init() {
        super.init()
    }

    // MARK: - Starting

    /// Starts every habit service. Call once at launch, after the coordinator has started
    /// (CognifyAppDelegate.applicationDidFinishLaunching).
    /// - Parameter showFullWindow: shows the full Cognify window (the app delegate's `showFullApp()`).
    func start(companionCoordinator: CompanionCoordinator, showFullWindow: @escaping () -> Void) {
        guard !isStarted else { return }
        isStarted = true
        learning = companionCoordinator.learning
        projectsSession = companionCoordinator.projectsSession
        self.showFullWindow = showFullWindow

        // Before a click on a reminder can arrive (it may be what launched Cognify).
        reminders.installNotificationDelegate { [weak self] link in self?.open(link) }
        installURLEventHandler()
        // The week of reminders an earlier launch set is still right until Today says otherwise.
        if let storedSnapshot = widgetPublisher.storedSnapshot() { reminders.update(snapshot: storedSnapshot) }

        observeLearning()
        projectsCancellable = companionCoordinator.projectsSession.$projects
            .sink { [weak self] _ in self?.scheduleUpdate() }
        // A new day: Today's streak and due reviews move on, so Today is asked again.
        dayChangeObserver = NotificationCenter.default.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                await self?.learning?.refreshToday()
                self?.reminders.refreshNextReminder()
            }
        }
        // Back from System Settings: notifications may have been allowed
        // there, and a reminder turned on while they were off sets its week
        // now (ReminderScheduler.refreshAuthorization), Settings open or not.
        appDidBecomeActiveObserver = NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let reminders = self?.reminders, reminders.isEnabled else { return }
                await reminders.refreshAuthorization()
            }
        }
        scheduleUpdate()

        let waitingLinks = linksWaitingForStart
        linksWaitingForStart = []
        for link in waitingLinks { open(link) }
    }

    /// Re-reads what the widget, the reminder and Spotlight show each time the
    /// learning state they use changes (withObservationTracking fires once per change).
    private func observeLearning() {
        guard let learning else { return }
        withObservationTracking {
            _ = learning.today
            _ = learning.learner
            _ = learning.graph
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.scheduleUpdate()
                self?.observeLearning()
            }
        }
    }

    /// A learner_updated refreshes the learner and Today one after the other:
    /// one update after both, not one each.
    private func scheduleUpdate() {
        coalescedUpdateTask?.cancel()
        coalescedUpdateTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            self?.updateWidgetRemindersAndSpotlight()
        }
    }

    private func updateWidgetRemindersAndSpotlight() {
        guard let learning, !learning.isShowingSampleData else { return }
        if let today = learning.today {
            // Made as of Today's own time, so reviews that come due after it are counted, however late this runs.
            let snapshot = WidgetSnapshot.asOfToday(today, learner: learning.learner)
            widgetPublisher.publish(snapshot)
            reminders.update(snapshot: snapshot)
        }
        let skillRecords = learning.graph.map { SpotlightSkillRecord.records(graph: $0, learner: learning.learner) }
        let subjectRecords = projectsSession.flatMap { session in
            session.hasLoadedProjects ? session.projects.map(SpotlightSubjectRecord.init(project:)) : nil
        }
        spotlightIndexer.update(skills: skillRecords, subjects: subjectRecords)
        updateShortcutPhrasesIfTheSkillsChanged()
    }

    /// "Quiz me on <skill>" phrases are made from the suggested skills; Siri
    /// learns new ones only when told.
    private func updateShortcutPhrasesIfTheSkillsChanged() {
        let suggestedSkillIDs = suggestedSkillRecordsNow(limit: SkillEntityQuery.listLimit).map(\.skillID)
        guard suggestedSkillIDs != skillIDsInShortcutPhrases else { return }
        skillIDsInShortcutPhrases = suggestedSkillIDs
        CognifyAppShortcuts.updateAppShortcutParameters()
    }

    // MARK: - Clicks from outside the window

    /// cognify:// links (the widget). Links that come before `start` wait for it.
    func open(_ urls: [URL]) {
        for url in urls {
            guard let link = HabitsLink(url: url) else {
                CognifyDebugLog.write("🧩 Not a Cognify link: \(url.absoluteString)")
                continue
            }
            open(link)
        }
    }

    /// A Spotlight result the student chose (its NSUserActivity). Returns whether it was one of Cognify's.
    @discardableResult
    func continueUserActivity(_ userActivity: NSUserActivity) -> Bool {
        guard userActivity.activityType == CSSearchableItemActionType,
              let identifierText = userActivity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
              let itemIdentifier = SpotlightItemIdentifier(text: identifierText) else { return false }
        open(itemIdentifier.link)
        return true
    }

    func open(_ link: HabitsLink) {
        guard isStarted else {
            linksWaitingForStart.append(link)
            return
        }
        Task { await show(link) }
    }

    /// Opens the window where the link points.
    func show(_ link: HabitsLink) async {
        switch link {
        case .today:
            await showScreen(.today)
        case .reviews:
            _ = await openReviews()
        case .map(let skillID):
            await openMap(skillID: skillID)
        case .practice(let skillID):
            if let skillID {
                _ = await openPractice(skillID: skillID, skillName: nil)
            } else {
                await showScreen(.practice(skillID: nil))
            }
        case .subject(let projectID):
            // Asked first: a window made just now shows the page as it appears, one already open when this changes.
            projectsSession?.requestProjectPage(projectID)
            await bringUpWindow()
        }
    }

    /// The widget links to cognify:// URLs; macOS sends them as GetURL Apple
    /// Events. Handled here so they work without anything in the app
    /// delegate; a link that launched Cognify arrives before `start`, through
    /// the delegate's `application(_:open:)` (see `open(_ urls:)`).
    private func installURLEventHandler() {
        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(handleGetURLEvent(_:withReplyEvent:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    @objc private func handleGetURLEvent(_ event: NSAppleEventDescriptor, withReplyEvent replyEvent: NSAppleEventDescriptor) {
        guard let urlText = event.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue,
              let url = URL(string: urlText) else { return }
        open([url])
    }

    // MARK: - Shortcuts' actions

    /// "Start today's session": today's session when it's planned, otherwise
    /// the step that comes first. Returns what Siri or Shortcuts says.
    func startTodaysSession() async -> String {
        guard let learning = await learningOnceTodayHasArrived() else {
            await bringUpWindow()
            return "Cognify is open."
        }
        await bringUpWindow()
        // Today may be hours old (Cognify runs all day): what comes first now.
        await refreshTodayIfItCanBe(learning)
        guard let today = learning.today else {
            learning.requestWindowScreen(.today)
            return "Cognify is still starting. Today is open."
        }
        switch today.hero.state {
        case .needsRoute:
            learning.requestWindowScreen(.today)
            learning.present(.trackSetup)
            return "First, pick your route. Then a placement test finds where to start."
        case .needsPlacement:
            learning.requestWindowScreen(.today)
            await learning.startPlacement()
            return learning.presentedFlow == .placement ? "Starting your placement test." : "Today is open. Your placement test starts from there."
        case .placementInProgress:
            learning.requestWindowScreen(.today)
            await learning.resumePlacement()
            return learning.presentedFlow == .placement ? "Carrying on with your placement test." : "Today is open. Your placement test carries on from there."
        case .ready, .allCaughtUp:
            // As Today's card does: all caught up, it offers another session.
            let errorBefore = learning.lastError?.id
            await learning.startTutorSession()
            if !learning.isBuilt(.tutor) {
                learning.requestWindowScreen(.today)
                return "Tutor sessions aren't built yet, so Today is open."
            }
            if let error = learning.lastError, error.id != errorBefore, error.activity == .tutor {
                learning.requestWindowScreen(.today)
                return error.message
            }
            if today.hero.state == .allCaughtUp {
                return "You're all caught up, so this is an extra session."
            }
            if let minutes = today.hero.estimatedMinutes {
                return "Starting today's session. It takes about \(max(1, Int(minutes.rounded()))) minutes."
            }
            return "Starting today's session."
        case .graphNotReady:
            learning.requestWindowScreen(.today)
            return "Your maths map is still being built. Sessions start once it's ready."
        case .unrecognized:
            learning.requestWindowScreen(.today)
            return "Today is open."
        }
    }

    /// "Review due cards": the review session when something's due, otherwise Today and when the next one is.
    func openReviews() async -> String {
        guard let learning = await learningOnceTodayHasArrived() else {
            await bringUpWindow()
            return "Cognify is open."
        }
        await bringUpWindow()
        // Today may be hours old: asked again first, and carried forward to
        // now all the same (as the widget and the reminder count), so a
        // review that came due since is due here too.
        await refreshTodayIfItCanBe(learning)
        learning.requestWindowScreen(.today)
        guard let today = learning.today else { return "Cognify is still starting. Today is open." }
        switch today.hero.state {
        case .needsRoute, .needsPlacement, .placementInProgress, .graphNotReady:
            return "Reviews start once you've learned a few skills. Today shows what comes first."
        case .ready, .allCaughtUp, .unrecognized:
            break
        }
        let now = Date()
        let answer = ReviewsShortcutAnswer(snapshot: WidgetSnapshot.asOfToday(today, learner: learning.learner), at: now)
        if case .showReviews = answer { learning.present(.reviewSession) }
        return answer.words(at: now)
    }

    /// Asks the bridge for Today again when it can answer (a bridge still
    /// starting keeps the Today there is, which the answers carry forward).
    private func refreshTodayIfItCanBe(_ learning: LearningController) async {
        guard learning.isBridgeReady, learning.isBuilt(.today) else { return }
        await learning.refreshToday()
    }

    /// "Quiz me on <skill>": Practice on that skill.
    func openPractice(skillID: String, skillName: String?) async -> String {
        await showScreen(.practice(skillID: skillID))
        return skillName.map { "Opening practice on \($0)." } ?? "Opening practice."
    }

    /// "Open my map", or a skill on it (a Spotlight result).
    func openMap(skillID: String?) async {
        await showScreen(.map(skillID: skillID))
    }

    // MARK: - What Shortcuts and Spotlight can name

    /// Every skill, with the student's status. Waits a few seconds for the
    /// graph right after a launch (the bridge sends it once it's ready).
    func skillRecords() async -> [SpotlightSkillRecord] {
        guard let learning = await learningOnce({ $0.graph != nil }), let graph = learning.graph else { return [] }
        return SpotlightSkillRecord.records(graph: graph, learner: learning.learner)
    }

    func suggestedSkillRecords(limit: Int) async -> [SpotlightSkillRecord] {
        _ = await learningOnce({ $0.graph != nil })
        return suggestedSkillRecordsNow(limit: limit)
    }

    /// The student's next skills, then what's due, ready or being learned;
    /// before they have a route, the graph's first skills.
    private func suggestedSkillRecordsNow(limit: Int) -> [SpotlightSkillRecord] {
        guard let learning, let graph = learning.graph else { return [] }
        let records = SpotlightSkillRecord.records(graph: graph, learner: learning.learner)
        guard let learner = learning.learner, learner.student != nil else { return Array(records.prefix(limit)) }
        let recordsByID = Dictionary(records.map { ($0.skillID, $0) }, uniquingKeysWith: { first, _ in first })
        let skillIDsByStatus = { (status: LearnerSkillStatus) in learner.skills.filter { $0.status == status }.map(\.skillId) }
        let orderedSkillIDs = learner.nextSkillIds + skillIDsByStatus(.due) + learner.readySkillIds + skillIDsByStatus(.learning)
        var seenSkillIDs = Set<String>()
        return orderedSkillIDs
            .filter { seenSkillIDs.insert($0).inserted }
            .compactMap { recordsByID[$0] }
            .prefix(limit)
            .map { $0 }
    }

    func subjectRecords() async -> [SpotlightSubjectRecord] {
        guard await learningOnce({ _ in self.projectsSession?.hasLoadedProjects ?? false }) != nil,
              let projectsSession else { return [] }
        return projectsSession.projects.map(SpotlightSubjectRecord.init(project:))
    }

    // MARK: - Waiting and the window

    private func learningOnceTodayHasArrived() async -> LearningController? {
        // Today not built yet (not-built-yet) won't arrive: no point waiting.
        await learningOnce { $0.today != nil || !$0.isBuilt(.today) }
    }

    /// The learning state once `isReady` holds, waiting while Cognify starts
    /// (the bridge needs a few seconds). Nil when the habit services never
    /// started; the state as it is when the wait runs out.
    private func learningOnce(
        _ isReady: (LearningController) -> Bool,
        timeout: Duration = .seconds(8)
    ) async -> LearningController? {
        let clock = ContinuousClock()
        let waitStarted = clock.now
        while true {
            if let learning, isReady(learning) { return learning }
            let waited = clock.now - waitStarted
            // `start` runs at launch, before any intent: not started by now, it never will be.
            if !isStarted, waited > .seconds(2) { return nil }
            if waited > timeout { return learning }
            try? await Task.sleep(for: .milliseconds(200))
        }
    }

    private func showScreen(_ screen: LearningWindowScreen) async {
        await bringUpWindow()
        learning?.requestWindowScreen(screen)
    }

    /// Shows the full window. One made just now draws its view on the next
    /// pass, so this waits a moment: a screen asked for before the view
    /// listens (`learning.windowRequest`) would be missed.
    private func bringUpWindow() async {
        let windowAlreadyExisted = Self.fullWindowExists
        if let showFullWindow {
            showFullWindow()
        } else {
            // Without the app delegate's closure: opening Cognify's own bundle
            // sends it a "reopen", which shows the window when none is visible.
            NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration()) { _, error in
                if let error { CognifyDebugLog.write("🧩 Couldn't bring the Cognify window up: \(error.localizedDescription)") }
            }
        }
        if !windowAlreadyExisted {
            try? await Task.sleep(for: .milliseconds(450))
        }
    }

    /// FullAppWindowController makes the window on its first show and names its frame "CognifyMainWindow".
    private static var fullWindowExists: Bool {
        NSApp.windows.contains { $0.frameAutosaveName == "CognifyMainWindow" }
    }
}
