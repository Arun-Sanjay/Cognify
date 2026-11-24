//
//  OnboardingView.swift
//  Cognify
//
//  The welcome tour's window (plan §9 phase 8), in the app's look: the
//  window's ink, a step strip along the top, one step at a time in a
//  reading column, and a footer with Back (Esc), "Skip this step" and the
//  step's main button (Return). The glow is used only where it means
//  something: the welcome card, the voice's state while the talk key is
//  practised, and the microphone test while it records.
//
//  `OnboardingView` reads the tour, the coordinator and the learning
//  controller into plain values (`OnboardingScreenState`) for the pure
//  `OnboardingScreenContent`, which the snapshots draw; the steps
//  themselves are in OnboardingStepViews.swift. Track setup is the app's
//  own TrackSetupContent over the window (`OnboardingTrackSetupCover`).
//
//  Accessibility: every control has a VoiceOver label; the strip reads as
//  "Step 3 of 7, Microphone"; the window is keyboard-driven (Esc, Return,
//  Space to hold the microphone test); Reduce Motion turns the steps'
//  slide into a fade and the glow into its pulse.
//

import AppKit
import SwiftUI

// MARK: - The connected view

struct OnboardingView: View {
    let tour: OnboardingTour
    @ObservedObject var companionCoordinator: CompanionCoordinator

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(tour: OnboardingTour) {
        self.tour = tour
        self.companionCoordinator = tour.companionCoordinator
    }

    var body: some View {
        ZStack {
            OnboardingScreenContent(state: state, actions: actions)
                .disabled(tour.isTrackSetupShown)
                .accessibilityHidden(tour.isTrackSetupShown)
            if tour.isTrackSetupShown {
                OnboardingTrackSetupCover(tour: tour)
                    .transition(.opacity)
            }
        }
        .frame(minWidth: OnboardingMetrics.minimumWindowSize.width, minHeight: OnboardingMetrics.minimumWindowSize.height)
        .animation(.easeOut(duration: 0.18), value: tour.isTrackSetupShown)
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .snappy(duration: 0.3), value: tour.progress.currentStep)
        .environment(\.colorScheme, .dark)
        .tint(CognifyDesign.Palette.accent)
        // Back from System Settings: the permission rows and the fn notice update at once.
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            companionCoordinator.refreshPermissions()
            companionCoordinator.refreshGlobeKeySystemAction()
        }
    }

    private var state: OnboardingScreenState {
        let learning = tour.learning
        var permissions: Set<OnboardingPermission> = []
        if companionCoordinator.hasMicrophonePermission { permissions.insert(.microphone) }
        if companionCoordinator.hasAccessibilityPermission { permissions.insert(.accessibility) }
        if companionCoordinator.hasScreenRecordingPermission { permissions.insert(.screenRecording) }
        let voiceKeyIsSet = !(CognifyLocalConfiguration.shared.elevenLabsAPIKey ?? "").isEmpty
        let globeKeyNotice: OnboardingGlobeKeyNotice? = companionCoordinator.showsGlobeKeyNotice
            ? OnboardingGlobeKeyNotice(
                systemSettingsName: companionCoordinator.globeKeySystemAction.systemSettingsName,
                effectOfPressingFn: companionCoordinator.globeKeySystemAction.effectOfPressingFn
            )
            : nil
        let islandProblem: String? = {
            guard case .problem(let problem) = companionCoordinator.islandStatusFlash else { return nil }
            return problem.detail
        }()
        let latestPlacement = learning.learner?.latestPlacement
        let isBridgeReady = companionCoordinator.claudeBridgeStatus == .ready
        return OnboardingScreenState(
            progress: tour.progress,
            pushToTalkKey: companionCoordinator.pushToTalkKey,
            grantedPermissions: permissions,
            microphone: OnboardingMicrophoneStepState(
                hasPermission: companionCoordinator.hasMicrophonePermission,
                microphoneName: companionCoordinator.resolvedMicrophone?.displayName,
                phase: tour.microphoneTestPhase,
                source: tour.microphoneTestSource,
                talkKeyUnavailableReason: OnboardingMicrophoneStepState.talkKeyUnavailableReason(
                    hasAccessibilityPermission: companionCoordinator.hasAccessibilityPermission,
                    hasVoiceKey: voiceKeyIsSet
                ),
                levelSource: .microphoneTest(tour.microphoneTester),
                talkKeyLevelSource: .talkKeyMicrophone
            ),
            talkKey: OnboardingTalkKeyStepState(
                practice: tour.talkKeyPractice,
                activity: OnboardingTour.voiceActivity(companionCoordinator.activityState),
                liveTranscript: companionCoordinator.liveTranscriptText,
                microphoneLevelSource: .talkKeyMicrophone,
                speechLevelSource: .speechOutput,
                hasAccessibilityPermission: companionCoordinator.hasAccessibilityPermission,
                hasMicrophonePermission: companionCoordinator.hasMicrophonePermission,
                hasVoiceKey: voiceKeyIsSet,
                globeKeyNotice: globeKeyNotice,
                problemText: islandProblem
            ),
            sampleLesson: OnboardingSampleLessonStepState(
                progress: tour.sampleLesson,
                canSeeScreen: companionCoordinator.hasScreenRecordingPermission,
                replyText: tour.sampleLessonReplyText,
                isClaudeReady: isBridgeReady
            ),
            track: OnboardingTrackStepState(
                hasLoaded: learning.learner != nil || learning.graphStatus != nil,
                routeName: learning.student?.routeName,
                track: learning.student?.track,
                isGraphReady: learning.isGraphReady,
                graphMessage: learning.graphStatus?.message
            ),
            placement: OnboardingPlacementOffer.make(
                hasLoaded: learning.learner != nil || learning.graphStatus != nil,
                isGraphReady: learning.isGraphReady,
                graphMessage: learning.graphStatus?.message,
                routeName: learning.student.map { $0.routeName ?? "Your route" },
                placementInProgressAnsweredCount: latestPlacement?.status == .inProgress ? latestPlacement?.answeredCount : nil,
                // A test set aside (a route change) doesn't count: that student isn't placed.
                hasFinishedPlacement: latestPlacement?.status == .finished
            )
        )
    }

    private var actions: OnboardingScreenActions {
        OnboardingScreenActions(
            goForward: { tour.goForward() },
            skipStep: { tour.skipCurrentStep() },
            goBack: { tour.goBack() },
            skipTour: { tour.skipTour() },
            grantPermission: { permission in
                switch permission {
                case .microphone: companionCoordinator.requestMicrophonePermission()
                case .accessibility: companionCoordinator.requestAccessibilityPermission()
                case .screenRecording: companionCoordinator.requestScreenRecordingPermission()
                }
            },
            startMicrophoneTest: { tour.startMicrophoneTest() },
            stopMicrophoneTest: { tour.stopMicrophoneTest() },
            openSettings: { tour.onOpenSettings() },
            openKeyboardSettings: { companionCoordinator.openKeyboardSettingsForGlobeKey() },
            useTalkKey: { companionCoordinator.selectPushToTalkKey($0) },
            startSampleLesson: { tour.startSampleLesson() },
            showTrackSetup: { tour.showTrackSetup() },
            finish: { tour.finish(goingTo: $0) }
        )
    }
}

// MARK: - State and actions

/// macOS's "Press 🌐 key to" isn't Do Nothing while fn is the talk key.
struct OnboardingGlobeKeyNotice: Equatable {
    let systemSettingsName: String
    let effectOfPressingFn: String
}

/// Where a level meter's level comes from: fixed (snapshots), the
/// microphone test's recorder, or the coordinator's live meters.
enum OnboardingLevelSource {
    case fixed(Double)
    case microphoneTest(OnboardingMicrophoneTester)
    case talkKeyMicrophone
    case speechOutput
}

struct OnboardingMicrophoneStepState {
    var hasPermission = true
    var microphoneName: String?
    /// The result of the test used last (`source`).
    var phase: OnboardingMicrophoneTestPhase = .ready
    var source: OnboardingMicrophoneTestSource = .talkKey
    /// Why the talk key can't test the microphone yet (then the button is
    /// the test); nil when it can.
    var talkKeyUnavailableReason: String?
    /// The hold-to-test button's meter.
    var levelSource: OnboardingLevelSource = .fixed(0)
    /// The talk key's meter (the coordinator's microphone level).
    var talkKeyLevelSource: OnboardingLevelSource = .fixed(0)

    var usesTalkKey: Bool { talkKeyUnavailableReason == nil }

    /// What the words tell the student to hold: the talk key, or the button
    /// when that's the test (the talk key can't be used, or the button was used last).
    func holdingName(talkKeyName: String) -> String {
        usesTalkKey && source == .talkKey ? talkKeyName : "the button"
    }

    /// The talk key needs Accessibility to be noticed, and an ElevenLabs key to record at all.
    static func talkKeyUnavailableReason(hasAccessibilityPermission: Bool, hasVoiceKey: Bool) -> String? {
        if !hasAccessibilityPermission {
            return "The talk key needs Accessibility, so test with the button for now."
        }
        if !hasVoiceKey {
            return "The talk key needs an ElevenLabs key (Settings → Voice), so test with the button for now."
        }
        return nil
    }
}

struct OnboardingTalkKeyStepState {
    var practice = OnboardingTalkKeyPractice()
    var activity: OnboardingVoiceActivity = .idle
    /// The words so far while the key is held (Fast transcription).
    var liveTranscript = ""
    var microphoneLevelSource: OnboardingLevelSource = .fixed(0)
    var speechLevelSource: OnboardingLevelSource = .fixed(0)
    var hasAccessibilityPermission = true
    var hasMicrophonePermission = true
    /// An ElevenLabs key in cognify.local.json: without one, voice can't work at all.
    var hasVoiceKey = true
    var globeKeyNotice: OnboardingGlobeKeyNotice?
    /// The island's problem after the last hold ("Didn't catch that…").
    var problemText: String?
}

struct OnboardingSampleLessonStepState {
    var progress = OnboardingSampleLessonProgress()
    var canSeeScreen = true
    var replyText = ""
    var isClaudeReady = true
}

struct OnboardingTrackStepState {
    var hasLoaded = true
    var routeName: String?
    var track: LearningTrack?
    var isGraphReady = true
    var graphMessage: String?
}

/// The whole window as plain values.
struct OnboardingScreenState {
    var progress: OnboardingProgress
    var pushToTalkKey: PushToTalkKey = .function
    var grantedPermissions: Set<OnboardingPermission> = []
    var microphone = OnboardingMicrophoneStepState()
    var talkKey = OnboardingTalkKeyStepState()
    var sampleLesson = OnboardingSampleLessonStepState()
    var track = OnboardingTrackStepState()
    var placement: OnboardingPlacementOffer = .loading

    var talkKeyName: String { pushToTalkKey.nameInText }
    var missingPermissions: [OnboardingPermission] { OnboardingPermission.allCases.filter { !grantedPermissions.contains($0) } }

    /// The footer for the step on screen.
    var footer: OnboardingFooterConfiguration {
        switch progress.currentStep {
        case .welcome:
            return OnboardingFooterConfiguration(showsBack: false, showsSkip: false, primaryTitle: "Let's go", primaryIsProminent: true)
        case .permissions:
            // "Continue without them" is the skip here.
            return OnboardingFooterConfiguration(showsSkip: false, primaryTitle: missingPermissions.isEmpty ? "Continue" : "Continue without them")
        case .microphone:
            return OnboardingFooterConfiguration(primaryTitle: "Continue", primaryIsProminent: microphone.phase.showsMicrophoneWorks)
        case .talkKey:
            return OnboardingFooterConfiguration(primaryTitle: "Continue", primaryIsProminent: talkKey.practice.isComplete)
        case .sampleLesson:
            return OnboardingFooterConfiguration(primaryTitle: "Continue", primaryIsProminent: sampleLesson.progress.phase == .finished)
        case .track:
            return OnboardingFooterConfiguration(primaryTitle: track.routeName == nil ? nil : "Continue")
        case .placement:
            return OnboardingFooterConfiguration(showsSkip: false, primaryTitle: nil)
        }
    }
}

struct OnboardingFooterConfiguration {
    var showsBack = true
    var showsSkip = true
    /// nil: the step's main button is in the step itself.
    var primaryTitle: String?
    /// Violet with Return; otherwise a quiet button, and the step's own main button takes Return.
    var primaryIsProminent = true
}

struct OnboardingScreenActions {
    var goForward: () -> Void = {}
    var skipStep: () -> Void = {}
    var goBack: () -> Void = {}
    var skipTour: () -> Void = {}
    var grantPermission: (OnboardingPermission) -> Void = { _ in }
    var startMicrophoneTest: () -> Void = {}
    var stopMicrophoneTest: () -> Void = {}
    var openSettings: () -> Void = {}
    var openKeyboardSettings: () -> Void = {}
    var useTalkKey: (PushToTalkKey) -> Void = { _ in }
    var startSampleLesson: () -> Void = {}
    var showTrackSetup: () -> Void = {}
    var finish: (OnboardingFinishDestination) -> Void = { _ in }
}

enum OnboardingMetrics {
    static let windowSize = CGSize(width: 760, height: 700)
    static let minimumWindowSize = CGSize(width: 680, height: 560)
    static let columnWidth: CGFloat = 580
    /// Room for the window's traffic lights over the full-size content.
    static let titleBarHeight: CGFloat = 30
}

// MARK: - The window's content

/// The tour as a pure view: the strip, the step, the footer.
/// `scrolls: false` lays the step out unscrolled, for snapshots
/// (ImageRenderer draws nothing inside a ScrollView).
struct OnboardingScreenContent: View {
    let state: OnboardingScreenState
    var actions = OnboardingScreenActions()
    var scrolls = true
    /// Draws one moment of the glow and the meters, for snapshots.
    var fixedTime: TimeInterval?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Palette.hairline).frame(height: 1)
            stepArea
            Rectangle().fill(Palette.hairline).frame(height: 1)
            footer
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.windowBackground)
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .top, spacing: 16) {
            OnboardingStepStrip(progress: state.progress)
            Spacer(minLength: 8)
            Button("Skip the tour", action: actions.skipTour)
                .buttonStyle(.plain)
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize()
                .pointingHandCursorOnHover()
                .help("Closes the tour. Show it again from Cognify's menu bar icon.")
                .accessibilityHint("Closes the tour. You can show it again from Cognify's menu bar icon.")
        }
        .padding(.top, OnboardingMetrics.titleBarHeight + 6)
        .padding(.horizontal, 28)
        .padding(.bottom, 14)
        .background(Palette.surface1)
    }

    // MARK: Step

    @ViewBuilder
    private var stepArea: some View {
        if scrolls {
            ScrollView(.vertical) { stepColumn }
                .scrollContentBackground(.hidden)
                .frame(maxHeight: .infinity)
        } else {
            stepColumn
                .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
                .clipped()
        }
    }

    private var stepColumn: some View {
        OnboardingStepBody(state: state, actions: actions, fixedTime: fixedTime)
            .id(state.progress.currentStep)
            // A short slide in from the right; under Reduce Motion, only a fade.
            .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(x: 18)))
            .frame(maxWidth: OnboardingMetrics.columnWidth, alignment: .leading)
            .padding(.horizontal, 32)
            .padding(.top, 26)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity)
    }

    // MARK: Footer

    private var footer: some View {
        let configuration = state.footer
        return HStack(spacing: 12) {
            if configuration.showsBack, !state.progress.isFirstStep {
                Button(action: actions.goBack) {
                    Label("Back", systemImage: "chevron.left")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .keyboardShortcut(.cancelAction)
                .help("Back to \(state.progress.currentStep.previous?.title ?? "the last step") (Esc)")
                .accessibilityHint("Goes back to the step before")
            }
            Spacer(minLength: 8)
            if configuration.showsSkip {
                Button("Skip this step", action: actions.skipStep)
                    .buttonStyle(.plain)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .pointingHandCursorOnHover()
                    .accessibilityHint("Moves on without doing this step")
            }
            if let primaryTitle = configuration.primaryTitle {
                if configuration.primaryIsProminent {
                    Button(action: actions.goForward) {
                        OnboardingForwardLabel(title: primaryTitle)
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                } else {
                    Button(action: actions.goForward) {
                        OnboardingForwardLabel(title: primaryTitle)
                    }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                }
            }
        }
        .padding(.horizontal, 28)
        .frame(height: 64)
        .background(Palette.surface1)
    }
}

// MARK: - Step strip

/// The tour's steps across the top: a short bar and a name for each.
/// Done in Violet, skipped quieter, the current one bright, the rest dim.
struct OnboardingStepStrip: View {
    let progress: OnboardingProgress

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            ForEach(OnboardingStep.allCases) { step in
                let position = progress.position(of: step)
                VStack(alignment: .leading, spacing: 6) {
                    Capsule()
                        .fill(barColor(position))
                        .frame(height: 3)
                    Text(step.title)
                        .font(.system(size: 10.5, weight: position == .current ? .semibold : .medium))
                        .foregroundStyle(textColor(position))
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
                // Narrower in a narrow window; the names shrink a little rather than clip.
                .frame(minWidth: 60, maxWidth: 80, alignment: .leading)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(progress.currentStep.number) of \(progress.stepCount), \(progress.currentStep.title)")
    }

    private func barColor(_ position: OnboardingStepPosition) -> Color {
        switch position {
        case .done: Palette.accent.opacity(0.7)
        case .skipped: Color.white.opacity(0.22)
        case .current: Palette.accent
        case .upcoming: Color.white.opacity(0.1)
        }
    }

    private func textColor(_ position: OnboardingStepPosition) -> Color {
        switch position {
        case .done: Palette.secondaryText
        case .skipped, .upcoming: Palette.tertiaryText
        case .current: Palette.primaryText
        }
    }
}

// MARK: - Track setup over the window

/// The app's track setup (TrackSetupContent) over the tour's window. It
/// works like TrackSetupView, except where it leads: "Start the placement
/// test" enrols and ends the tour in the test (in the Cognify window),
/// "Save my route, test later" enrols and moves on to the tour's last
/// step, and "Not now" (Esc) shows the tour's track step again.
struct OnboardingTrackSetupCover: View {
    let tour: OnboardingTour

    @State private var selectedTrack: LearningTrack?
    @State private var answers: [String: String] = [:]
    @State private var pickedRouteID: String?
    @State private var isSaving = false
    @State private var didPrefill = false

    private var learning: LearningController { tour.learning }

    var body: some View {
        OnboardingTrackSetupCoverContent(state: state, actions: actions)
            .task {
                if learning.routes == nil { await learning.refreshRoutes() }
                prefillFromCurrentRoute()
            }
            .onChange(of: learning.routes) { _, _ in prefillFromCurrentRoute() }
    }

    private var state: TrackSetupState {
        TrackSetupState(
            routes: learning.routes,
            graphStatus: learning.routes?.graph ?? learning.graphStatus,
            student: learning.student,
            hasPlacementInProgress: learning.learner?.latestPlacement?.status == .inProgress,
            selectedTrack: selectedTrack,
            answers: answers,
            pickedRouteID: pickedRouteID,
            isSaving: isSaving,
            isLoadingRoutes: learning.isLoading(.routes),
            routesNotBuilt: !learning.isBuilt(.routes),
            enrolmentNotBuilt: !learning.isBuilt(.enrolment),
            placementNotBuilt: !learning.isBuilt(.placement),
            errorMessage: learning.errorNotice(during: [.routes, .enrolment, .placement])?.message,
            isSampleData: learning.isShowingSampleData
        )
    }

    private var actions: TrackSetupActions {
        TrackSetupActions(
            selectTrack: { track in
                guard track != selectedTrack else { return }
                selectedTrack = track
                answers = [:]
                pickedRouteID = nil
            },
            answer: { questionID, choiceID in
                guard let option = state.selectedOption else { return }
                answers = TrackSetupRouteMatching.answers(answers, settingQuestion: questionID, to: choiceID, in: option)
                pickedRouteID = nil
            },
            pickRoute: { pickedRouteID = $0 },
            start: { track, routeID in save(track: track, routeID: routeID, thenStartsPlacement: true) },
            saveForLater: { track, routeID in save(track: track, routeID: routeID, thenStartsPlacement: false) },
            close: { tour.isTrackSetupShown = false },
            dismissError: { learning.dismissError() },
            retryRoutes: { Task { await learning.refreshRoutes() } }
        )
    }

    /// Changing route: start from the current route's track and answers (as TrackSetupView does).
    private func prefillFromCurrentRoute() {
        guard !didPrefill, let routes = learning.routes else { return }
        didPrefill = true
        guard let currentRouteID = routes.currentRouteId ?? learning.student?.routeId,
              let option = routes.tracks.first(where: { $0.routes.contains { $0.routeId == currentRouteID } }),
              let route = option.routes.first(where: { $0.routeId == currentRouteID }) else { return }
        selectedTrack = option.track
        answers = route.answers.merging(learning.student?.profileAnswers ?? [:]) { routeAnswer, _ in routeAnswer }
        pickedRouteID = route.routeId
    }

    /// The answers no route is picked by (medium, academic year, goals): the bridge keeps them with the student.
    private func profileAnswers(forTrack track: LearningTrack) -> [String: String] {
        guard let option = learning.routes?.tracks.first(where: { $0.track == track }) else { return [:] }
        let routeQuestionIDs = TrackSetupRouteMatching.routeQuestionIDs(in: option)
        let askedQuestionIDs = Set(option.questions.map(\.questionId))
        return answers.filter { askedQuestionIDs.contains($0.key) && !routeQuestionIDs.contains($0.key) }
    }

    private func save(track: LearningTrack, routeID: String, thenStartsPlacement: Bool) {
        guard !isSaving else { return }
        isSaving = true
        Task {
            defer { isSaving = false }
            await tour.saveRoute(track: track, routeID: routeID, answers: profileAnswers(forTrack: track), thenStartsPlacement: thenStartsPlacement)
        }
    }
}

/// Track setup as the tour shows it: under the window's transparent title
/// bar, on the top bar's colour. A pure view (the snapshots draw it).
struct OnboardingTrackSetupCoverContent: View {
    let state: TrackSetupState
    var actions = TrackSetupActions()
    var scrolls = true

    var body: some View {
        TrackSetupContent(state: state, actions: actions, scrolls: scrolls)
            .background(CognifyDesign.Palette.windowBackground)
            .padding(.top, OnboardingMetrics.titleBarHeight)
            .background(CognifyDesign.Palette.surface1)
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isModal)
    }
}

// MARK: - Level meter

/// The 14 level bars, fed from wherever the step's level comes from. Only
/// this small view reads the live level, so it alone redraws with it.
struct OnboardingLevelBars: View {
    let source: OnboardingLevelSource
    var style: AudioLevelBarsStyle = .listening
    var maximumHeight: CGFloat = 18
    var fixedTime: TimeInterval?

    @ObservedObject private var voiceLevelMeter = VoiceLevelMeter.shared

    var body: some View {
        AudioLevelBars(level: level, style: style, maximumHeight: maximumHeight, fixedTime: fixedTime)
    }

    private var level: Double {
        switch source {
        case .fixed(let level): level
        case .microphoneTest(let tester): tester.level
        case .talkKeyMicrophone: Double(voiceLevelMeter.microphoneInputLevel)
        case .speechOutput: Double(voiceLevelMeter.speechOutputLevel)
        }
    }
}
