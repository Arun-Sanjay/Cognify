//
//  OnboardingTour.swift
//  Cognify
//
//  The welcome tour's live state (plan §9 phase 8), for OnboardingView and
//  OnboardingWindowController. Each step uses what the app already has:
//
//  - Permissions: CompanionCoordinator's request functions and its live
//    flags (it polls every 1.5 s until all three are on).
//  - Microphone: the real talk key, in the coordinator's voice rehearsal
//    (`beginVoiceRehearsal` while the step is on screen): a hold is heard
//    and transcribed as always, but the words come back to the tour, so
//    the test never becomes a message to Claude. The hold-to-test button
//    (OnboardingMicrophoneTester, a recorder of its own) is the fallback,
//    for a talk key that can't work yet (no Accessibility, no ElevenLabs
//    key) or an fn key that doesn't reach the Mac.
//  - Talk key: the real pipeline. The coordinator's activity
//    (listening → transcribing → thinking → speaking) and Esc presses made
//    while the talk key is down (the window's key monitor) tick the
//    practice's three moves. What's said goes to the tour's own chat.
//  - Sample lesson: the bundled PDF opens in Preview (Claude can't see
//    Cognify's own windows: screenshots leave them out), then a message in
//    the tour's chat, sent as if spoken (`sendMessage(_:inputMode: .voice)`)
//    so the reply is spoken and its pointing and drawing land with the
//    voice, asks Cognify to point at the worked example's denominators and
//    draw the fraction bars on a board. The pointer, the board and the
//    saved reply say how far it got.
//  - Track: TrackSetupContent over the tour's window (OnboardingTrackSetupCover).
//  - Placement: the test starts in the Cognify window, which the tour opens.
//
//  The tour's chat: the first time a step needs a chat, a new one is made,
//  unless the active chat is still empty; its ID is saved
//  (`OnboardingTourRecord.chatSessionID`), so a relaunch mid-tour and the
//  sample lesson use the same one.
//

import AppKit
import Combine
import Observation

/// Where finishing the tour takes the student.
enum OnboardingFinishDestination: Equatable {
    /// The Cognify window, on Today.
    case today
    /// The Cognify window with the placement test: a new one, or the one part-way carried on.
    case placementTest
    /// Nowhere: the tour just closes (Skip the tour, or the window closed).
    case nowhere
}

@MainActor
@Observable
final class OnboardingTour {
    let companionCoordinator: CompanionCoordinator
    var learning: LearningController { companionCoordinator.learning }

    private(set) var progress: OnboardingProgress
    let microphoneTester = OnboardingMicrophoneTester()
    /// The microphone test on the talk key (the coordinator's rehearsal, while on the microphone step).
    private(set) var talkKeyMicrophoneTest = OnboardingTalkKeyMicrophoneTest()
    /// Which test the microphone step shows: the one used last.
    private(set) var microphoneTestSource: OnboardingMicrophoneTestSource = .talkKey
    private(set) var talkKeyPractice = OnboardingTalkKeyPractice()
    private(set) var sampleLesson = OnboardingSampleLessonProgress()
    /// What Cognify wrote in the sample lesson, as it streams and once it's saved.
    private(set) var sampleLessonReplyText = ""
    /// Track setup covers the tour's window; its own "Not now" (Esc) closes it.
    var isTrackSetupShown = false

    /// Closes the window (set by OnboardingWindowController).
    @ObservationIgnored var onClose: () -> Void = {}
    /// Shows the Cognify window (the app delegate's).
    @ObservationIgnored var onShowFullWindow: () -> Void = {}
    /// Opens Settings (the app delegate's).
    @ObservationIgnored var onOpenSettings: () -> Void = {}

    private let record: OnboardingTourRecord
    @ObservationIgnored private var subscriptions: Set<AnyCancellable> = []
    @ObservationIgnored private var lastVoiceActivity: OnboardingVoiceActivity = .idle
    @ObservationIgnored private var sampleLessonTask: Task<Void, Never>?
    /// The sample lesson's message has been handed to the coordinator; its reply is the lesson's.
    @ObservationIgnored private var sampleLessonMessageIsSent = false
    @ObservationIgnored private var sampleLessonReplyHasStarted = false
    @ObservationIgnored private var hasShownTrackSetupThisTour = false
    /// The tour's chat is the active one (or there's no chat, and the
    /// first message will make it). Until then nothing is taken as the tour's chat.
    @ObservationIgnored private var isTourChatPrepared = false

    init(companionCoordinator: CompanionCoordinator, startingAt step: OnboardingStep, record: OnboardingTourRecord) {
        self.companionCoordinator = companionCoordinator
        self.record = record
        progress = OnboardingProgress(startingAt: step)
    }

    // MARK: - Lifecycle

    func start() {
        record.saveCurrentStep(progress.currentStep)
        companionCoordinator.refreshPermissions()
        companionCoordinator.refreshMicrophones()
        companionCoordinator.refreshGlobeKeySystemAction()
        subscriptions = []
        companionCoordinator.$activityState
            .removeDuplicates()
            .sink { [weak self] activityState in self?.voiceActivityDidChange(to: activityState) }
            .store(in: &subscriptions)
        companionCoordinator.$claudeBridgeStatus
            .removeDuplicates()
            .sink { [weak self] bridgeStatus in
                // Claude became ready on the talk-key step (a relaunch mid-tour): the practice's chat now.
                guard let self, bridgeStatus == .ready, self.progress.currentStep == .talkKey, !self.isTourChatPrepared else { return }
                Task { await self.prepareTourChat() }
            }
            .store(in: &subscriptions)
        companionCoordinator.$isReplyInProgress
            .removeDuplicates()
            .sink { [weak self] isReplyInProgress in self?.replyInProgressDidChange(isReplyInProgress) }
            .store(in: &subscriptions)
        companionCoordinator.$streamingReplyText
            .sink { [weak self] streamingText in self?.streamingReplyDidChange(streamingText) }
            .store(in: &subscriptions)
        companionCoordinator.$pointerTarget
            .sink { [weak self] pointerTarget in
                guard let self, pointerTarget != nil, self.sampleLessonMessageIsSent else { return }
                self.sampleLesson.pointerMoved()
            }
            .store(in: &subscriptions)
        companionCoordinator.$lastErrorMessage
            .sink { [weak self] errorMessage in
                // A message that never got going ("Not sent: the chat changed…").
                guard let self, let errorMessage, self.sampleLessonMessageIsSent, !self.sampleLessonReplyHasStarted else { return }
                self.sampleLessonMessageIsSent = false
                self.sampleLesson.failed(errorMessage)
            }
            .store(in: &subscriptions)
        companionCoordinator.$islandStatusFlash
            .sink { [weak self] flash in
                // A talk-key hold on the microphone step that went wrong (silent, no audio, no key, Scribe failed).
                guard let self, self.progress.currentStep == .microphone, self.companionCoordinator.isVoiceRehearsalOn,
                      case .problem(let problem) = flash else { return }
                self.microphoneTestSource = .talkKey
                self.talkKeyMicrophoneTest.problemReported(problem.detail)
            }
            .store(in: &subscriptions)
        companionCoordinator.canvasSession.$activeCanvas
            .sink { [weak self] activeCanvas in
                guard let self, activeCanvas != nil, self.sampleLessonReplyHasStarted else { return }
                self.sampleLesson.boardOpened()
            }
            .store(in: &subscriptions)
        stepDidAppear(progress.currentStep)
    }

    /// The window closed: nothing keeps listening or recording, and the talk key talks to Claude again.
    func stop() {
        subscriptions = []
        endTalkKeyRehearsal()
        microphoneTester.cancel()
        sampleLessonTask?.cancel()
        sampleLessonTask = nil
    }

    // MARK: - Moving through the steps

    func goForward() {
        let leavingStep = progress.currentStep
        guard progress.goForward() else { return finish(goingTo: .today) }
        stepDidChange(from: leavingStep)
    }

    func skipCurrentStep() {
        let leavingStep = progress.currentStep
        guard progress.skipCurrentStep() else { return finish(goingTo: .today) }
        stepDidChange(from: leavingStep)
    }

    /// Esc. On the first step there's nowhere to go back to.
    func goBack() {
        let leavingStep = progress.currentStep
        guard progress.goBack() else { return }
        stepDidChange(from: leavingStep)
    }

    /// "Skip the tour": done for good (the menu bar icon can show it again).
    func skipTour() {
        finish(goingTo: .nowhere)
    }

    /// The tour is over: it won't open at launch again. The window closes,
    /// and the Cognify window shows Today or the placement test.
    func finish(goingTo destination: OnboardingFinishDestination) {
        record.markFinished()
        stop()
        guard destination != .nowhere else { return onClose() }
        // The Cognify window first, so Cognify never drops out of the Dock in between.
        let windowAlreadyExisted = NSApp.windows.contains { $0.frameAutosaveName == "CognifyMainWindow" }
        onShowFullWindow()
        onClose()
        let learning = learning
        Task {
            // A window made just now draws its view on the next pass, and
            // FullAppView only hears screen requests once it's there (as HabitsServices waits).
            if !windowAlreadyExisted {
                try? await Task.sleep(for: .milliseconds(450))
            }
            switch destination {
            case .today:
                learning.requestWindowScreen(.today)
            case .placementTest:
                await Self.startOrResumePlacement(learning)
            case .nowhere:
                break
            }
        }
    }

    /// The window closed by its close button: the same as skipping the tour.
    func windowWasClosed() {
        record.markFinished()
        stop()
    }

    private func stepDidChange(from leavingStep: OnboardingStep) {
        if leavingStep == .microphone {
            microphoneTester.cancel()
            endTalkKeyRehearsal()
        }
        if leavingStep == .track { isTrackSetupShown = false }
        record.saveCurrentStep(progress.currentStep)
        stepDidAppear(progress.currentStep)
    }

    private func stepDidAppear(_ step: OnboardingStep) {
        switch step {
        case .permissions:
            companionCoordinator.refreshPermissions()
            companionCoordinator.refreshMicrophones()
        case .microphone:
            companionCoordinator.refreshPermissions()
            companionCoordinator.refreshMicrophones()
            // Until the step is left, what the talk key hears is the test's, not a message.
            companionCoordinator.beginVoiceRehearsal { [weak self] words in self?.talkKeyDidHear(words) }
        case .talkKey:
            companionCoordinator.refreshPermissions()
            companionCoordinator.refreshGlobeKeySystemAction()
            lastVoiceActivity = Self.voiceActivity(companionCoordinator.activityState)
            // Before Claude is ready there's no chat to switch to; the first message makes one.
            if companionCoordinator.claudeBridgeStatus == .ready {
                Task { await prepareTourChat() }
            }
        case .track:
            // The first visit with no route yet goes straight to picking one; "Not now" shows the step.
            if !learning.hasStudent, !hasShownTrackSetupThisTour {
                hasShownTrackSetupThisTour = true
                isTrackSetupShown = true
            }
            Task { await learning.refreshRoutes() }
        case .placement:
            Task { await learning.refreshLearner() }
        case .welcome, .sampleLesson:
            break
        }
    }

    // MARK: - Microphone

    /// The hold-to-test button (the fallback for a talk key that can't be used).
    func startMicrophoneTest() {
        microphoneTestSource = .button
        companionCoordinator.refreshMicrophones()
        microphoneTester.startRecording(
            from: companionCoordinator.resolvedMicrophone,
            transcriptionLanguageCode: companionCoordinator.voiceLanguageChoice.transcriptionLanguageCode
        )
    }

    func stopMicrophoneTest() {
        microphoneTester.stopRecording()
    }

    /// The microphone step's result: the test used last.
    var microphoneTestPhase: OnboardingMicrophoneTestPhase {
        microphoneTestSource == .button ? microphoneTester.phase : talkKeyMicrophoneTest.phase
    }

    private func talkKeyDidHear(_ words: String) {
        guard progress.currentStep == .microphone else { return }
        microphoneTestSource = .talkKey
        talkKeyMicrophoneTest.heard(words)
    }

    /// The talk key talks to Claude again; a test hold under way is dropped.
    private func endTalkKeyRehearsal() {
        companionCoordinator.endVoiceRehearsal()
        talkKeyMicrophoneTest.cancel()
    }

    // MARK: - Talk key

    /// Esc in the tour's window. While the talk key is down on the talk-key
    /// step it's the practice's cancel (the coordinator drops the hold
    /// itself: another key during a hold means "not push-to-talk"), and it
    /// mustn't also go back a step. Returns true when it was that.
    func handleEscapeKey(modifierFlagsRawValue: UInt) -> Bool {
        guard progress.currentStep == .talkKey else { return false }
        let modifierFlags = CGEventFlags(rawValue: UInt64(modifierFlagsRawValue))
        let isTalkKeyDown = companionCoordinator.pushToTalkKey.isDown(afterItsOwnFlagsChangedEvent: modifierFlags)
        guard isTalkKeyDown || companionCoordinator.activityState == .listening else { return false }
        talkKeyPractice.escapePressedWhileTalkKeyHeld(at: Date())
        return true
    }

    private func voiceActivityDidChange(to activityState: CompanionActivityState) {
        let currentActivity = Self.voiceActivity(activityState)
        let previousActivity = lastVoiceActivity
        lastVoiceActivity = currentActivity
        if progress.currentStep == .microphone, companionCoordinator.isVoiceRehearsalOn {
            if currentActivity == .listening {
                // The talk key is the test now: a button test running alongside stops.
                microphoneTestSource = .talkKey
                microphoneTester.cancel()
            }
            if talkKeyMicrophoneTest.voiceActivityChanged(to: currentActivity) {
                // The words or the problem come just after the activity goes idle: wait for them, else it was a tap.
                Task { [weak self] in self?.talkKeyMicrophoneTest.holdEndedWithoutWords() }
            }
            return
        }
        guard progress.currentStep == .talkKey else { return }
        talkKeyPractice.voiceActivityChanged(from: previousActivity, to: currentActivity, at: Date())
        // The first message in a chat made by sending it: that chat is the tour's.
        if currentActivity == .thinking, isTourChatPrepared, record.chatSessionID == nil {
            record.chatSessionID = companionCoordinator.activeChatSessionID
        }
    }

    static func voiceActivity(_ activityState: CompanionActivityState) -> OnboardingVoiceActivity {
        switch activityState {
        case .idle: .idle
        case .listening: .listening
        case .transcribing: .transcribing
        case .thinking: .thinking
        case .speaking: .speaking
        }
    }

    // MARK: - Sample lesson

    func startSampleLesson() {
        guard !sampleLesson.isRunning else { return }
        if case .failed(let reason) = companionCoordinator.claudeBridgeStatus {
            sampleLesson.failed("Claude isn't available: \(reason)")
            return
        }
        guard companionCoordinator.claudeBridgeStatus == .ready else {
            sampleLesson.failed("Cognify is still starting Claude. Try again in a moment.")
            return
        }
        guard let pdfURL = OnboardingSampleLessonFile.url() else {
            sampleLesson.failed("The sample lesson's PDF isn't in this build of Cognify.")
            return
        }
        sampleLesson.start()
        sampleLessonReplyText = ""
        sampleLessonMessageIsSent = false
        sampleLessonReplyHasStarted = false
        let canSeeScreen = companionCoordinator.hasScreenRecordingPermission
        sampleLessonTask?.cancel()
        sampleLessonTask = Task { [weak self] in
            guard await OnboardingSampleLessonFile.openInPreview(pdfURL) else {
                self?.sampleLesson.failed("Preview couldn't open the sample lesson.")
                return
            }
            // Preview's window is on screen before Cognify takes its look.
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, let self else { return }
            await self.prepareTourChat()
            guard !Task.isCancelled else { return }
            self.sampleLessonMessageIsSent = true
            // As if spoken: the reply is spoken, and its pointing and drawing land with the voice.
            self.companionCoordinator.sendMessage(OnboardingSampleLesson.message(canSeeScreen: canSeeScreen), inputMode: .voice)
            self.sampleLesson.messageSent()
        }
    }

    private func streamingReplyDidChange(_ streamingText: String) {
        guard sampleLessonMessageIsSent, sampleLessonReplyHasStarted, !streamingText.isEmpty else { return }
        sampleLesson.replyStarted()
        sampleLessonReplyText = streamingText
    }

    private func replyInProgressDidChange(_ isReplyInProgress: Bool) {
        if isReplyInProgress {
            if sampleLessonMessageIsSent { sampleLessonReplyHasStarted = true }
            return
        }
        // After the coordinator has finished this change (the reply is in
        // the chat and any error is set: both land after this flag flips).
        Task { [weak self] in self?.replyDidFinish() }
    }

    private func replyDidFinish() {
        // A new message has already started its reply (it superseded the one that ended).
        guard !companionCoordinator.isReplyInProgress else { return }
        let lastMessage = companionCoordinator.activeChatMessages.last
        let finishedReply = lastMessage?.isFromUser == false ? lastMessage : nil
        if progress.currentStep == .talkKey {
            if talkKeyPractice.isWaitingForAnswer {
                talkKeyPractice.replyFinished(hadText: !(finishedReply?.text.isEmpty ?? true))
            }
            // The practice's first message made a chat (there was none): that one is the tour's.
            if isTourChatPrepared, record.chatSessionID == nil {
                record.chatSessionID = companionCoordinator.activeChatSessionID
            }
        }
        guard sampleLessonMessageIsSent, sampleLessonReplyHasStarted else {
            // The message never got as far as a reply (it couldn't be sent).
            if sampleLessonMessageIsSent, let errorMessage = companionCoordinator.lastErrorMessage {
                sampleLessonMessageIsSent = false
                sampleLesson.failed(errorMessage)
            }
            return
        }
        sampleLessonMessageIsSent = false
        sampleLessonReplyHasStarted = false
        if let finishedReply {
            sampleLessonReplyText = finishedReply.text
            sampleLesson.replyFinished(
                screenshotCount: finishedReply.screenshotNumbers?.count ?? 0,
                canvasCount: finishedReply.canvasNumbers?.count ?? 0
            )
        } else {
            sampleLesson.failed(companionCoordinator.lastErrorMessage ?? "Cognify didn't answer. Try again.")
        }
    }

    // MARK: - The tour's chat

    /// Makes the tour's chat the active one: the saved one if it still
    /// exists; else the active chat if it's still empty; else a new chat.
    private func prepareTourChat() async {
        let coordinator = companionCoordinator
        defer { isTourChatPrepared = true }
        if let tourChatSessionID = record.chatSessionID, coordinator.chatSummaries.contains(where: { $0.sessionId == tourChatSessionID }) {
            if coordinator.activeChatSessionID != tourChatSessionID {
                await coordinator.openChat(sessionID: tourChatSessionID)
            }
            return
        }
        // No chat at all: the first message makes one (recorded when it's sent).
        guard let activeChatSessionID = coordinator.activeChatSessionID else {
            record.chatSessionID = nil
            return
        }
        if coordinator.activeChatMessages.isEmpty {
            record.chatSessionID = activeChatSessionID
            return
        }
        await coordinator.createNewChat()
        record.chatSessionID = coordinator.activeChatSessionID
    }

    // MARK: - Track

    /// Track setup over the window; from the placement step, back on the track step under it.
    func showTrackSetup() {
        if progress.currentStep != .track {
            let leavingStep = progress.currentStep
            progress.jump(to: .track)
            stepDidChange(from: leavingStep)
        }
        isTrackSetupShown = true
    }

    /// Track setup's Start or "Save my route, test later", from the tour.
    /// Start enrols and ends the tour in the placement test (track setup's
    /// own meaning); saving moves on to the last step.
    func saveRoute(track: LearningTrack, routeID: String, answers: [String: String], thenStartsPlacement: Bool) async {
        learning.dismissError()
        guard await learning.enrol(track: track, routeID: routeID, answers: answers) else { return }
        isTrackSetupShown = false
        if thenStartsPlacement {
            finish(goingTo: .placementTest)
        } else if progress.currentStep == .track {
            goForward()
        }
    }

    // MARK: - The placement test

    /// A test part-way carries on; otherwise a new one starts. If it can't
    /// start (not built, the map not ready), the test's own screen says why.
    private static func startOrResumePlacement(_ learning: LearningController) async {
        if learning.learner?.latestPlacement?.status == .inProgress {
            await learning.resumePlacement()
        } else {
            await learning.startPlacement(abandoningCurrent: false)
            if learning.lastError?.code == .placementInProgress {
                learning.dismissError()
                await learning.resumePlacement()
            }
        }
        if learning.presentedFlow != .placement {
            learning.present(.placement)
        }
    }
}

// MARK: - The sample lesson's PDF

enum OnboardingSampleLessonFile {
    /// The bundled PDF (Cognify/SampleLesson, a resource once `xcodegen generate` has run),
    /// or, in a build made before that, the copy in this checkout.
    static func url(bundle: Bundle = .main) -> URL? {
        let name = OnboardingSampleLesson.pdfFileName
        let fileExtension = OnboardingSampleLesson.pdfFileExtension
        if let bundledURL = bundle.url(forResource: name, withExtension: fileExtension)
            ?? bundle.url(forResource: name, withExtension: fileExtension, subdirectory: "SampleLesson") {
            return bundledURL
        }
        let checkoutURL = CognifyLocalConfiguration.repositoryRootDirectoryURL
            .appendingPathComponent("Cognify", isDirectory: true)
            .appendingPathComponent("SampleLesson", isDirectory: true)
            .appendingPathComponent("\(name).\(fileExtension)")
        return FileManager.default.fileExists(atPath: checkoutURL.path) ? checkoutURL : nil
    }

    /// Opens the PDF in Preview, in front: Claude's screenshots leave out
    /// Cognify's own windows, so a PDF shown in one couldn't be pointed at.
    /// Falls back to the Mac's default app for PDFs.
    static func openInPreview(_ pdfURL: URL) async -> Bool {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        guard let previewURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Preview") else {
            return NSWorkspace.shared.open(pdfURL)
        }
        do {
            _ = try await NSWorkspace.shared.open([pdfURL], withApplicationAt: previewURL, configuration: configuration)
            return true
        } catch {
            CognifyDebugLog.write("📄 Preview didn't open the sample lesson: \(error.localizedDescription)")
            return NSWorkspace.shared.open(pdfURL)
        }
    }
}
