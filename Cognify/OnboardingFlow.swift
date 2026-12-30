//
//  OnboardingFlow.swift
//  Cognify
//
//  The welcome tour's logic as plain values (plan §9 phase 8: "a new user
//  reaches their first lesson without help"), so tools/swift-checks can
//  check it without the app: Foundation only, nothing from the coordinator.
//
//  The steps, in order: welcome; permissions; a microphone test; talk-key
//  practice; a sample lesson (Cognify points at a PDF and draws); the
//  student's track; the placement test. The sample lesson comes before the
//  track on purpose: track setup's own "Start the placement test" starts
//  the test at once, so picking the track is the tour's last real step and
//  that button means what it says.
//
//  - `OnboardingProgress`: where the tour is, and which steps were skipped.
//  - `OnboardingTourRecord`: the UserDefaults flag (finished or skipped:
//    never shown at launch again), the step to resume at (Screen Recording
//    makes macOS reopen Cognify mid-tour), the tour's own chat; and what
//    launch does (`launchAction`): the tour on a first launch, else Settings
//    when a permission is missing, as before.
//  - `OnboardingPermission`: why each permission is needed and what doesn't
//    work without it.
//  - `OnboardingMicrophoneCheck`: what a test recording says about the mic.
//  - `OnboardingTalkKeyMicrophoneTest`: the microphone test on the real talk
//    key (the coordinator's voice rehearsal: the words come back to the
//    tour, never to Claude); the hold-to-test button is its fallback.
//  - `OnboardingTalkKeyPractice`: which of the talk key's moves the student
//    has done, from the voice's states (`OnboardingVoiceActivity`, the
//    coordinator's activity mapped in OnboardingTour.swift) and Esc presses.
//  - `OnboardingSampleLesson`: the sample lesson's message to Cognify and
//    how far the lesson got.
//  - `OnboardingPlacementOffer`: what the last step offers.
//

import Foundation

// MARK: - Steps

nonisolated enum OnboardingStep: String, CaseIterable, Identifiable {
    case welcome
    case permissions
    case microphone
    case talkKey
    case sampleLesson
    case track
    case placement

    var id: String { rawValue }

    /// The step's name in the step strip and for VoiceOver.
    var title: String {
        switch self {
        case .welcome: "Welcome"
        case .permissions: "Permissions"
        case .microphone: "Microphone"
        case .talkKey: "Talk key"
        case .sampleLesson: "Sample lesson"
        case .track: "Your track"
        case .placement: "Placement"
        }
    }

    /// The step as "You skipped …" names it on the last step.
    var skippedName: String {
        switch self {
        case .welcome: "the welcome"
        case .permissions: "the permissions"
        case .microphone: "the microphone test"
        case .talkKey: "the talk key practice"
        case .sampleLesson: "the sample lesson"
        case .track: "picking your track"
        case .placement: "the placement test"
        }
    }

    /// 1-based, as the strip counts.
    var number: Int { (Self.allCases.firstIndex(of: self) ?? 0) + 1 }

    var next: OnboardingStep? {
        let steps = Self.allCases
        guard let index = steps.firstIndex(of: self), index + 1 < steps.count else { return nil }
        return steps[index + 1]
    }

    var previous: OnboardingStep? {
        let steps = Self.allCases
        guard let index = steps.firstIndex(of: self), index > 0 else { return nil }
        return steps[index - 1]
    }
}

/// Where the tour is. Continue and Skip both move on; Skip remembers the
/// step was skipped, so the last step can say what's left to try.
nonisolated struct OnboardingProgress: Equatable {
    private(set) var currentStep: OnboardingStep
    private(set) var skippedSteps: Set<OnboardingStep> = []

    init(startingAt step: OnboardingStep = .welcome) {
        currentStep = step
    }

    var isFirstStep: Bool { currentStep.previous == nil }
    var isLastStep: Bool { currentStep.next == nil }
    var stepCount: Int { OnboardingStep.allCases.count }

    /// Continue: the step counts as done. Returns false on the last step (finish instead).
    @discardableResult
    mutating func goForward() -> Bool {
        guard let next = currentStep.next else { return false }
        skippedSteps.remove(currentStep)
        currentStep = next
        return true
    }

    /// Skip this step. Returns false on the last step (finish instead).
    @discardableResult
    mutating func skipCurrentStep() -> Bool {
        guard let next = currentStep.next else { return false }
        skippedSteps.insert(currentStep)
        currentStep = next
        return true
    }

    /// Esc. Returns false on the first step (there's nowhere to go back to).
    @discardableResult
    mutating func goBack() -> Bool {
        guard let previous = currentStep.previous else { return false }
        currentStep = previous
        return true
    }

    /// Straight to a step (the last step's "Pick my track"); what was skipped stays skipped.
    mutating func jump(to step: OnboardingStep) {
        currentStep = step
    }

    /// Steps skipped that are worth coming back to, in tour order (the welcome isn't one).
    var stepsToComeBackTo: [OnboardingStep] {
        OnboardingStep.allCases.filter { skippedSteps.contains($0) && $0 != .welcome && $0 != currentStep }
    }

    /// Done, current or still to come, for the step strip.
    func position(of step: OnboardingStep) -> OnboardingStepPosition {
        if step == currentStep { return .current }
        if step.number < currentStep.number { return skippedSteps.contains(step) ? .skipped : .done }
        return .upcoming
    }
}

nonisolated enum OnboardingStepPosition: Equatable {
    case done
    case skipped
    case current
    case upcoming
}

// MARK: - Launch and the saved record

/// What launch does about the tour.
nonisolated enum OnboardingLaunchAction: Equatable {
    /// First launch (or the tour was left part-way, e.g. macOS reopened
    /// Cognify after Screen Recording was granted): the tour, at this step.
    case showTour(startingAt: OnboardingStep)
    /// The tour is done but a permission is missing (revoked, or never
    /// granted): Settings, whose Permissions section shows which.
    case openSettingsForPermissions
    case nothing
}

/// The tour's state in UserDefaults (the app's domain, com.arunsanjay.cognify).
nonisolated struct OnboardingTourRecord {
    /// Set when the tour is finished or skipped (Skip the tour, or the
    /// window closed): it never opens by itself again.
    static let finishedDefaultsKey = "onboardingTourFinished"
    /// The step on screen, so a relaunch mid-tour picks up there.
    static let currentStepDefaultsKey = "onboardingTourStep"
    /// The chat the tour's voice practice and sample lesson use.
    static let chatSessionIDDefaultsKey = "onboardingTourChatSessionID"

    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var hasFinished: Bool { defaults.bool(forKey: Self.finishedDefaultsKey) }

    var savedStep: OnboardingStep? {
        defaults.string(forKey: Self.currentStepDefaultsKey).flatMap(OnboardingStep.init(rawValue:))
    }

    var chatSessionID: String? {
        get { defaults.string(forKey: Self.chatSessionIDDefaultsKey) }
        nonmutating set { defaults.set(newValue, forKey: Self.chatSessionIDDefaultsKey) }
    }

    func saveCurrentStep(_ step: OnboardingStep) {
        defaults.set(step.rawValue, forKey: Self.currentStepDefaultsKey)
    }

    /// Finished or skipped: launch won't show it again, and nothing is left to resume.
    func markFinished() {
        defaults.set(true, forKey: Self.finishedDefaultsKey)
        defaults.removeObject(forKey: Self.currentStepDefaultsKey)
    }

    /// "Start over as a new student": as if the tour had never been shown.
    /// A relaunch part-way (Screen Recording) resumes it, and its practice
    /// gets a new chat.
    func reset() {
        defaults.removeObject(forKey: Self.finishedDefaultsKey)
        defaults.removeObject(forKey: Self.currentStepDefaultsKey)
        defaults.removeObject(forKey: Self.chatSessionIDDefaultsKey)
    }

    static func launchAction(hasFinishedTour: Bool, savedStep: OnboardingStep?, allPermissionsGranted: Bool) -> OnboardingLaunchAction {
        if !hasFinishedTour { return .showTour(startingAt: savedStep ?? .welcome) }
        return allPermissionsGranted ? .nothing : .openSettingsForPermissions
    }

    func launchAction(allPermissionsGranted: Bool) -> OnboardingLaunchAction {
        Self.launchAction(hasFinishedTour: hasFinished, savedStep: savedStep, allPermissionsGranted: allPermissionsGranted)
    }
}

// MARK: - Permissions

/// The three permissions the tour asks for, each with why it's needed and
/// what doesn't work without it (the tour can go on with any missing).
nonisolated enum OnboardingPermission: CaseIterable, Identifiable {
    case microphone
    case accessibility
    case screenRecording

    var id: Self { self }

    var title: String {
        switch self {
        case .microphone: "Microphone"
        case .accessibility: "Accessibility"
        case .screenRecording: "Screen Recording"
        }
    }

    var systemImageName: String {
        switch self {
        case .microphone: "mic"
        case .accessibility: "keyboard"
        case .screenRecording: "rectangle.dashed.badge.record"
        }
    }

    func whyItsNeeded(talkKeyName: String) -> String {
        switch self {
        case .microphone: "So Cognify can hear you while you hold \(talkKeyName)."
        case .accessibility: "So Cognify notices \(talkKeyName) in any app, not only its own windows."
        case .screenRecording: "So Cognify can look at your PDF or screen when you ask, and point at the exact step. macOS asks you to reopen Cognify after you allow it; the tour picks up where you left off."
        }
    }

    /// Said under the list when this one is still off.
    func whatWontWork(talkKeyName: String) -> String {
        switch self {
        case .microphone: "you can't talk to Cognify, only type"
        case .accessibility: "holding \(talkKeyName) does nothing outside Cognify's windows"
        case .screenRecording: "Cognify can't see your screen or point at things on it"
        }
    }

    /// One sentence on everything missing, or nil when nothing is:
    /// "…Until you allow them, a (Microphone); b (Accessibility); and c (Screen Recording)."
    static func missingSummary(_ missingPermissions: [OnboardingPermission], talkKeyName: String) -> String? {
        let ordered = allCases.filter(missingPermissions.contains)
        guard !ordered.isEmpty else { return nil }
        let consequences = ordered.map { "\($0.whatWontWork(talkKeyName: talkKeyName)) (\($0.title))" }
        let joined = consequences.count == 1
            ? consequences[0]
            : consequences.dropLast().joined(separator: "; ") + "; and " + consequences[consequences.count - 1]
        return "You can carry on without them. Until you allow them, " + joined + "."
    }
}

// MARK: - Microphone test

/// How a message should feel: fine, worth a look, or a problem.
nonisolated enum OnboardingTone: Equatable {
    case good
    case warning
    case problem
    case neutral
}

/// What a test recording says about the microphone, before any words.
nonisolated enum OnboardingMicrophoneCheck: Equatable {
    /// Under a third of a second: a tap, not a sentence.
    case tooShort
    /// Not one buffer arrived: the microphone isn't delivering anything.
    case noAudio(microphoneName: String)
    /// Audio arrived, but no louder than a muted microphone.
    case silent(microphoneName: String)
    /// Sound came through: worth sending to be transcribed.
    case soundCameThrough

    /// The same thresholds as push-to-talk (CompanionCoordinator): 0.3 s, no buffers, a peak under 0.002.
    static func check(durationSeconds: Double, receivedBufferCount: Int, peakLevel: Float, microphoneName: String) -> OnboardingMicrophoneCheck {
        if durationSeconds < 0.3 { return .tooShort }
        if receivedBufferCount == 0 { return .noAudio(microphoneName: microphoneName) }
        if peakLevel < 0.002 { return .silent(microphoneName: microphoneName) }
        return .soundCameThrough
    }
}

/// Where the microphone test is.
nonisolated enum OnboardingMicrophoneTestPhase: Equatable {
    case ready
    case recording
    case transcribing
    /// The words heard. Empty: sound, but no words Cognify could make out.
    case heard(String)
    /// Sound came through, but there's no ElevenLabs key to turn it into words.
    case soundWithoutWords
    case problem(OnboardingMicrophoneCheck)
    case failed(String)

    /// - Parameter holding: what the student holds to test: the talk key's
    ///   name ("fn", "Right Option") or "the button" (the fallback).
    func title(holding: String) -> String {
        switch self {
        case .ready: "Hold \(holding) and say a sentence"
        case .recording: "Listening…"
        case .transcribing: "Working out what you said…"
        case .heard(let words): words.isEmpty ? "Didn't catch any words" : "Your microphone works"
        case .soundWithoutWords: "Your microphone works"
        case .problem(let check):
            switch check {
            case .tooShort: "That was a tap"
            case .noAudio: "No sound came through"
            case .silent: "Your microphone is silent"
            case .soundCameThrough: "Your microphone works"
            }
        case .failed: "The test didn't work"
        }
    }

    func detail(holding: String) -> String? {
        switch self {
        case .ready, .recording, .transcribing: nil
        case .heard(let words):
            words.isEmpty
                ? "Sound came through, but no words. Try again a little closer to the microphone."
                : "Cognify heard: “\(words)”"
        case .soundWithoutWords: "Sound came through. Cognify turns speech into words with ElevenLabs, so add your ElevenLabs key in Settings to hear what it heard."
        case .problem(let check):
            switch check {
            case .tooShort: "Hold \(holding) the whole time you speak, then let go."
            case .noAudio(let microphoneName): "Nothing came from \(microphoneName). Pick another microphone in Settings → Microphone."
            case .silent(let microphoneName): "\(microphoneName) sent only silence. Check it isn't muted, or pick another in Settings → Microphone."
            case .soundCameThrough: nil
            }
        case .failed(let reason): reason
        }
    }

    var tone: OnboardingTone {
        switch self {
        case .ready, .recording, .transcribing: .neutral
        case .heard(let words): words.isEmpty ? .warning : .good
        case .soundWithoutWords: .good
        case .problem(let check): check == .tooShort ? .warning : .problem
        case .failed: .problem
        }
    }

    /// The microphone was shown to work: the step is done.
    var showsMicrophoneWorks: Bool {
        switch self {
        case .heard(let words): !words.isEmpty
        case .soundWithoutWords: true
        default: false
        }
    }
}

/// Which of the two microphone tests the step shows: the talk key (the
/// coordinator's rehearsal) or the hold-to-test button (its own recorder).
nonisolated enum OnboardingMicrophoneTestSource: Equatable {
    case talkKey
    case button
}

/// The microphone test on the real talk key. While the tour is on the
/// microphone step, the coordinator rehearses (`beginVoiceRehearsal`): a
/// hold is recorded and transcribed as always, with the island's listening
/// and transcribing, but the words come back here, empty when nothing was
/// heard, and nothing goes to Claude. A hold can also end without words: a
/// press too short to hold a word ends quietly, and a silent or missing
/// microphone, a missing key or a failed transcription is the coordinator's
/// usual problem (its island flash).
nonisolated struct OnboardingTalkKeyMicrophoneTest: Equatable {
    private(set) var phase: OnboardingMicrophoneTestPhase = .ready

    /// A hold is being recorded, or its words worked out.
    var isUnderway: Bool { phase == .recording || phase == .transcribing }

    /// The voice's activity changed. Returns true when a hold just ended
    /// with no words yet: the caller asks `holdEndedWithoutWords` a moment
    /// later, once the coordinator has handed over the words or said what
    /// went wrong (both land just after the activity goes back to idle).
    mutating func voiceActivityChanged(to activity: OnboardingVoiceActivity) -> Bool {
        switch activity {
        case .listening:
            phase = .recording
            return false
        case .transcribing:
            phase = .transcribing
            return false
        case .idle, .thinking, .speaking:
            return isUnderway
        }
    }

    /// The words the talk key heard (empty: sound, but nothing understood).
    mutating func heard(_ words: String) {
        phase = .heard(words.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The coordinator's problem with a hold (its island flash's sentence).
    mutating func problemReported(_ detail: String) {
        phase = .failed(detail)
    }

    /// The hold ended with neither words nor a problem: let go too soon to hold a word.
    mutating func holdEndedWithoutWords() {
        guard isUnderway else { return }
        phase = .problem(.tooShort)
    }

    /// Left the step: a hold under way is dropped (its words won't come).
    mutating func cancel() {
        if isUnderway { phase = .ready }
    }
}

// MARK: - Talk key practice

/// The voice's state, as the tour reads it (CompanionActivityState, mapped
/// in OnboardingTour.swift so this file needs nothing from the app).
nonisolated enum OnboardingVoiceActivity: Equatable {
    case idle
    case listening
    case transcribing
    case thinking
    case speaking
}

/// The three moves the practice asks for, ticked as they're seen.
nonisolated enum OnboardingTalkKeyGoal: CaseIterable, Identifiable {
    /// Hold the talk key, say something, let go: it's sent.
    case holdTalkRelease
    /// Cognify answers (the island speaks, or the reply arrives without a voice).
    case cognifyAnswers
    /// Hold the talk key and tap Esc: nothing is sent.
    case cancelWithEscape

    var id: Self { self }

    func instruction(talkKeyName: String) -> String {
        switch self {
        case .holdTalkRelease: "Hold \(talkKeyName), say “Hi Cognify, what can you do?”, then let go."
        case .cognifyAnswers: "Watch the island at the top of your screen answer."
        case .cancelWithEscape: "Hold \(talkKeyName), then tap Esc before you let go: nothing is sent."
        }
    }
}

/// Which of the talk key's moves the student has made. Fed the voice's
/// states as they change, Esc presses made while the talk key is down, and
/// the end of a reply.
nonisolated struct OnboardingTalkKeyPractice: Equatable {
    private(set) var completedGoals: Set<OnboardingTalkKeyGoal> = []
    /// The talk key is held and the microphone is listening.
    private(set) var isHolding = false
    /// A hold was let go and sent; its answer hasn't come yet.
    private(set) var isWaitingForAnswer = false
    private var escapePressedDuringHold = false
    /// When a hold last ended without being sent (Esc, a tap, or another
    /// key): an Esc that arrives just after counts, because the coordinator
    /// can drop the hold a moment before the key event reaches the window.
    private var lastHoldDroppedAt: Date?

    /// An Esc this long after a dropped hold still counts as the cancel.
    static let escapeAfterDropAllowance: TimeInterval = 1

    var isComplete: Bool { completedGoals.count == OnboardingTalkKeyGoal.allCases.count }

    mutating func voiceActivityChanged(from previous: OnboardingVoiceActivity, to current: OnboardingVoiceActivity, at time: Date) {
        switch (previous, current) {
        case (_, .listening):
            isHolding = true
            escapePressedDuringHold = false
        case (.listening, .transcribing), (.listening, .thinking):
            // Let go and sent.
            isHolding = false
            completedGoals.insert(.holdTalkRelease)
            isWaitingForAnswer = true
        case (.listening, .idle), (.listening, .speaking):
            // Dropped: Esc, another key, a tap, or a problem at the microphone.
            isHolding = false
            if escapePressedDuringHold {
                completedGoals.insert(.cancelWithEscape)
                lastHoldDroppedAt = nil
            } else {
                lastHoldDroppedAt = time
            }
            escapePressedDuringHold = false
        case (_, .speaking):
            if isWaitingForAnswer {
                completedGoals.insert(.cognifyAnswers)
                isWaitingForAnswer = false
            }
        case (.transcribing, .idle):
            // Nothing understood ("Didn't catch that") or the transcription failed.
            isWaitingForAnswer = false
        default:
            break
        }
    }

    /// Esc pressed while the talk key was down.
    mutating func escapePressedWhileTalkKeyHeld(at time: Date) {
        if isHolding {
            escapePressedDuringHold = true
        } else if let lastHoldDroppedAt, time.timeIntervalSince(lastHoldDroppedAt) <= Self.escapeAfterDropAllowance {
            completedGoals.insert(.cancelWithEscape)
            self.lastHoldDroppedAt = nil
        }
    }

    /// A reply came back. Without a voice (no ElevenLabs voice set up) it
    /// never speaks, so its arrival is the answer. `hadText`: it said something.
    mutating func replyFinished(hadText: Bool) {
        guard isWaitingForAnswer else { return }
        isWaitingForAnswer = false
        if hadText { completedGoals.insert(.cognifyAnswers) }
    }
}

// MARK: - Sample lesson

nonisolated enum OnboardingSampleLesson {
    /// The PDF in Cognify/SampleLesson (made by tools/sample-lesson/make-sample-lesson.sh).
    static let pdfFileName = "Adding fractions with unlike denominators"
    static let pdfFileExtension = "pdf"
    static let title = "Adding fractions with unlike denominators"

    /// The message the student sends. With Screen Recording, Cognify looks
    /// at the PDF on screen, points at the worked example's denominators and
    /// draws the fraction bars on a board. Without it, it can't see the
    /// page, so the message gives the example and asks only for the drawing.
    static func message(canSeeScreen: Bool) -> String {
        if canSeeScreen {
            return "I've opened Cognify's sample lesson, “\(title)”, on my screen. Point at the two denominators in the worked example, then draw the fraction bars for 1/3, 1/4 and 7/12 on a board. Keep it short: it's my first time trying Cognify."
        }
        return "I've opened Cognify's sample lesson, “\(title)”, but you can't see my screen yet. Its worked example is 1/3 + 1/4 = 4/12 + 3/12 = 7/12. Draw the fraction bars for it on a board and tell me in a sentence or two why the denominators have to match first. Keep it short: it's my first time trying Cognify."
    }
}

/// How far the sample lesson got.
nonisolated struct OnboardingSampleLessonProgress: Equatable {
    enum Phase: Equatable {
        case ready
        /// The PDF is opening in Preview.
        case openingLesson
        /// The message is on its way; Cognify hasn't started replying.
        case waitingForCognify
        case replying
        case finished
        case failed(String)
    }

    private(set) var phase: Phase = .ready
    /// The pointer went to a spot during the reply.
    private(set) var pointed = false
    /// The reply drew on a board.
    private(set) var drew = false
    /// The reply looked at the screen (took a screenshot).
    private(set) var lookedAtScreen = false

    var isRunning: Bool {
        switch phase {
        case .openingLesson, .waitingForCognify, .replying: true
        default: false
        }
    }

    mutating func start() {
        self = OnboardingSampleLessonProgress()
        phase = .openingLesson
    }

    mutating func messageSent() {
        guard phase == .openingLesson else { return }
        phase = .waitingForCognify
    }

    mutating func replyStarted() {
        guard phase == .waitingForCognify else { return }
        phase = .replying
    }

    mutating func pointerMoved() {
        guard isRunning else { return }
        pointed = true
    }

    mutating func boardOpened() {
        guard isRunning else { return }
        drew = true
    }

    /// The reply ended. `screenshotCount` and `canvasCount` come from the saved reply.
    mutating func replyFinished(screenshotCount: Int, canvasCount: Int) {
        guard phase == .waitingForCognify || phase == .replying else { return }
        if screenshotCount > 0 { lookedAtScreen = true }
        if canvasCount > 0 { drew = true }
        phase = .finished
    }

    mutating func failed(_ message: String) {
        phase = .failed(message)
    }
}

// MARK: - Placement offer

/// What the last step offers, from the student's state.
nonisolated enum OnboardingPlacementOffer: Equatable {
    /// The bridge hasn't answered yet.
    case loading
    /// Nobody has enrolled: the track comes first.
    case needsTrack
    /// The maths map is still being written: nobody can enrol or take the test yet.
    case graphNotReady(message: String)
    /// Enrolled, never placed: start the test now or later.
    case readyToStart(routeName: String)
    /// A test is part-way: carry on now or later.
    case inProgress(routeName: String, answeredCount: Int)
    /// Placed already.
    case alreadyPlaced(routeName: String)

    static func make(
        hasLoaded: Bool,
        isGraphReady: Bool,
        graphMessage: String?,
        routeName: String?,
        placementInProgressAnsweredCount: Int?,
        hasFinishedPlacement: Bool
    ) -> OnboardingPlacementOffer {
        guard hasLoaded else { return .loading }
        guard let routeName else {
            if !isGraphReady {
                return .graphNotReady(message: graphMessage ?? "Cognify's maths map is still being written. Placement opens once it's ready.")
            }
            return .needsTrack
        }
        if let answeredCount = placementInProgressAnsweredCount { return .inProgress(routeName: routeName, answeredCount: answeredCount) }
        if hasFinishedPlacement { return .alreadyPlaced(routeName: routeName) }
        return .readyToStart(routeName: routeName)
    }
}
