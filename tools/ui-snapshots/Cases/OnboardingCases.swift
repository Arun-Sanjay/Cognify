//
//  OnboardingCases.swift
//  cognify-ui-snapshots
//
//  Phase 8's welcome tour (onboarding): every step of OnboardingScreenContent
//  at the window's size (760 × 700), in the states a student meets: the
//  welcome; permissions missing and all granted; the microphone test on the
//  talk key ready, held, heard, silent, a tap and without access, and on
//  the button (no Accessibility, or the button used); the talk key at the start
//  (with macOS's fn notice), while held, done, and blocked without
//  Accessibility; the sample lesson ready, running, finished and without
//  Screen Recording; the track step before and after a route, and track
//  setup over the window; the placement offer in each of its cases; and
//  the smallest window (680 × 560), where the step scrolls in the app.
//  The level meters and the glow are drawn at a fixed moment.
//

import SwiftUI

func onboardingSnapshotCases() -> [UISnapshotCase] {
    let window = OnboardingMetrics.windowSize
    typealias Samples = OnboardingSnapshotSamples
    return [
        UISnapshotCase("onboarding-welcome", size: window) {
            Samples.screen(Samples.state(at: .welcome))
        },
        UISnapshotCase("onboarding-permissions-missing", size: window) {
            Samples.screen(Samples.state(at: .permissions, granted: [.microphone]))
        },
        UISnapshotCase("onboarding-permissions-granted", size: window) {
            Samples.screen(Samples.state(at: .permissions, granted: Set(OnboardingPermission.allCases)))
        },
        UISnapshotCase("onboarding-microphone-ready", size: window) {
            Samples.screen(Samples.microphone(.ready))
        },
        UISnapshotCase("onboarding-microphone-recording", size: window) {
            Samples.screen(Samples.microphone(.recording, level: 0.75))
        },
        UISnapshotCase("onboarding-microphone-heard", size: window) {
            Samples.screen(Samples.microphone(.heard("The quick brown fox jumps over the lazy dog.")))
        },
        UISnapshotCase("onboarding-microphone-silent", size: window) {
            Samples.screen(Samples.microphone(.failed("MacBook Pro Microphone is silent. Check it isn't muted, or pick another microphone in Settings.")))
        },
        UISnapshotCase("onboarding-microphone-tap", size: window) {
            Samples.screen(Samples.microphone(.problem(.tooShort)))
        },
        UISnapshotCase("onboarding-microphone-no-access", size: window) {
            Samples.screen(Samples.microphone(.ready, hasPermission: false))
        },
        UISnapshotCase("onboarding-microphone-button-no-accessibility", size: window) {
            Samples.screen(Samples.microphone(.ready, hasAccessibilityPermission: false))
        },
        UISnapshotCase("onboarding-microphone-button-recording", size: window) {
            Samples.screen(Samples.microphone(.recording, level: 0.75, source: .button))
        },
        UISnapshotCase("onboarding-microphone-button-silent", size: window) {
            Samples.screen(Samples.microphone(.problem(.silent(microphoneName: "MacBook Pro Microphone")), source: .button))
        },
        UISnapshotCase("onboarding-talk-key-start", size: window) {
            Samples.screen(Samples.talkKey(activity: .idle, practice: OnboardingTalkKeyPractice(), showsGlobeKeyNotice: true))
        },
        UISnapshotCase("onboarding-talk-key-listening", size: window) {
            Samples.screen(Samples.talkKey(activity: .listening, practice: Samples.practice(goals: [.cancelWithEscape]), liveTranscript: "Hi Cognify, what can you"))
        },
        UISnapshotCase("onboarding-talk-key-answering", size: window) {
            Samples.screen(Samples.talkKey(activity: .speaking, practice: Samples.practice(goals: [.holdTalkRelease, .cognifyAnswers, .cancelWithEscape])))
        },
        UISnapshotCase("onboarding-talk-key-no-accessibility", size: window) {
            Samples.screen(Samples.talkKey(activity: .idle, practice: OnboardingTalkKeyPractice(), hasAccessibilityPermission: false))
        },
        UISnapshotCase("onboarding-sample-lesson-ready", size: window) {
            Samples.screen(Samples.sampleLesson(Samples.lessonProgress(.ready)))
        },
        UISnapshotCase("onboarding-sample-lesson-running", size: window) {
            Samples.screen(Samples.sampleLesson(Samples.lessonProgress(.replying), replyText: "The bottom numbers are the **denominators**: 3 and 4. They're different, so"))
        },
        UISnapshotCase("onboarding-sample-lesson-finished", size: window) {
            Samples.screen(Samples.sampleLesson(Samples.lessonProgress(.finished), replyText: Samples.finishedReply))
        },
        UISnapshotCase("onboarding-sample-lesson-no-screen", size: window) {
            Samples.screen(Samples.sampleLesson(Samples.lessonProgress(.ready), canSeeScreen: false))
        },
        UISnapshotCase("onboarding-sample-lesson-failed", size: window) {
            Samples.screen(Samples.sampleLesson(Samples.lessonProgress(.failed("Cognify is still starting Claude. Try again in a moment."))))
        },
        UISnapshotCase("onboarding-track-pick", size: window) {
            Samples.screen(Samples.state(at: .track))
        },
        UISnapshotCase("onboarding-track-map-not-ready", size: window) {
            var state = Samples.state(at: .track)
            state.track = OnboardingTrackStepState(isGraphReady: false, graphMessage: LearningSampleData.graphStatusBuilding.message)
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-track-setup-cover", size: window) {
            OnboardingTrackSetupCoverContent(state: Samples.trackSetup, scrolls: false)
        },
        UISnapshotCase("onboarding-track-saved", size: window) {
            var state = Samples.state(at: .track)
            state.track = OnboardingTrackStepState(routeName: "Diploma (C-20) to VTU, 3rd semester", track: .lateral)
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-placement-ready", size: window) {
            var state = Samples.state(at: .placement)
            state.placement = .readyToStart(routeName: "Diploma (C-20) to VTU, 3rd semester")
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-placement-in-progress", size: window) {
            var state = Samples.state(at: .placement)
            state.placement = .inProgress(routeName: "Diploma (C-20) to VTU, 3rd semester", answeredCount: 12)
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-placement-needs-track", size: window) {
            var state = Samples.state(at: .placement, skipping: [.microphone, .talkKey, .track])
            state.placement = .needsTrack
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-placement-map-not-ready", size: window) {
            var state = Samples.state(at: .placement)
            state.placement = .graphNotReady(message: LearningSampleData.graphStatusBuilding.message ?? "Cognify's maths map is still being written.")
            return Samples.screen(state)
        },
        UISnapshotCase("onboarding-smallest-window", size: OnboardingMetrics.minimumWindowSize) {
            Samples.screen(Samples.talkKey(activity: .idle, practice: Samples.practice(goals: [.holdTalkRelease]), showsGlobeKeyNotice: true))
        },
        UISnapshotCase("onboarding-placement-already-placed", size: window) {
            var state = Samples.state(at: .placement)
            state.placement = .alreadyPlaced(routeName: "Diploma (C-20) to VTU, 3rd semester")
            return Samples.screen(state)
        },
    ]
}

// MARK: - Sample states

private enum OnboardingSnapshotSamples {
    /// A moment where the glow and the bars are mid-motion.
    static let moment: TimeInterval = 1.35
    static let referenceTime = Date(timeIntervalSince1970: 1_794_000_000)

    static func screen(_ state: OnboardingScreenState) -> some View {
        OnboardingScreenContent(state: state, scrolls: false, fixedTime: moment)
    }

    /// The tour at `step`, every earlier step done except those in `skipping`.
    static func state(at step: OnboardingStep, granted: Set<OnboardingPermission> = Set(OnboardingPermission.allCases), skipping: Set<OnboardingStep> = []) -> OnboardingScreenState {
        var progress = OnboardingProgress()
        while progress.currentStep != step {
            if skipping.contains(progress.currentStep) {
                progress.skipCurrentStep()
            } else {
                progress.goForward()
            }
        }
        return OnboardingScreenState(
            progress: progress,
            grantedPermissions: granted,
            microphone: OnboardingMicrophoneStepState(microphoneName: "MacBook Pro Microphone"),
            placement: .readyToStart(routeName: "Diploma (C-20) to VTU, 3rd semester")
        )
    }

    static func microphone(
        _ phase: OnboardingMicrophoneTestPhase,
        level: Double = 0,
        hasPermission: Bool = true,
        hasAccessibilityPermission: Bool = true,
        source: OnboardingMicrophoneTestSource = .talkKey
    ) -> OnboardingScreenState {
        var granted = Set(OnboardingPermission.allCases)
        if !hasPermission { granted.remove(.microphone) }
        if !hasAccessibilityPermission { granted.remove(.accessibility) }
        var state = state(at: .microphone, granted: granted)
        state.microphone = OnboardingMicrophoneStepState(
            hasPermission: hasPermission,
            microphoneName: "MacBook Pro Microphone",
            phase: phase,
            source: source,
            talkKeyUnavailableReason: OnboardingMicrophoneStepState.talkKeyUnavailableReason(hasAccessibilityPermission: hasAccessibilityPermission, hasVoiceKey: true),
            levelSource: .fixed(level),
            talkKeyLevelSource: .fixed(level)
        )
        return state
    }

    static func practice(goals: Set<OnboardingTalkKeyGoal>) -> OnboardingTalkKeyPractice {
        var practice = OnboardingTalkKeyPractice()
        if goals.contains(.cancelWithEscape) {
            practice.voiceActivityChanged(from: .idle, to: .listening, at: referenceTime)
            practice.escapePressedWhileTalkKeyHeld(at: referenceTime)
            practice.voiceActivityChanged(from: .listening, to: .idle, at: referenceTime)
        }
        if goals.contains(.holdTalkRelease) {
            practice.voiceActivityChanged(from: .idle, to: .listening, at: referenceTime)
            practice.voiceActivityChanged(from: .listening, to: .transcribing, at: referenceTime)
            practice.voiceActivityChanged(from: .transcribing, to: .thinking, at: referenceTime)
        }
        if goals.contains(.cognifyAnswers) {
            practice.voiceActivityChanged(from: .thinking, to: .speaking, at: referenceTime)
        }
        return practice
    }

    static func talkKey(
        activity: OnboardingVoiceActivity,
        practice: OnboardingTalkKeyPractice,
        liveTranscript: String = "",
        hasAccessibilityPermission: Bool = true,
        showsGlobeKeyNotice: Bool = false
    ) -> OnboardingScreenState {
        var state = state(at: .talkKey, granted: hasAccessibilityPermission ? Set(OnboardingPermission.allCases) : [.microphone])
        state.talkKey = OnboardingTalkKeyStepState(
            practice: practice,
            activity: activity,
            liveTranscript: liveTranscript,
            microphoneLevelSource: .fixed(0.7),
            speechLevelSource: .fixed(0.6),
            hasAccessibilityPermission: hasAccessibilityPermission,
            globeKeyNotice: showsGlobeKeyNotice
                ? OnboardingGlobeKeyNotice(systemSettingsName: "Show Emoji & Symbols", effectOfPressingFn: "opens Emoji & Symbols")
                : nil
        )
        return state
    }

    static func lessonProgress(_ phase: OnboardingSampleLessonProgress.Phase) -> OnboardingSampleLessonProgress {
        var progress = OnboardingSampleLessonProgress()
        switch phase {
        case .ready:
            break
        case .openingLesson:
            progress.start()
        case .waitingForCognify:
            progress.start()
            progress.messageSent()
        case .replying:
            progress.start()
            progress.messageSent()
            progress.replyStarted()
            progress.pointerMoved()
        case .finished:
            progress.start()
            progress.messageSent()
            progress.replyStarted()
            progress.pointerMoved()
            progress.boardOpened()
            progress.replyFinished(screenshotCount: 1, canvasCount: 1)
        case .failed(let reason):
            progress.failed(reason)
        }
        return progress
    }

    static let finishedReply = "The bottom numbers, **3** and **4**, are the denominators: they say what size the pieces are. Thirds and quarters don't match, so cut both into twelfths. Then it's 4 twelfths plus 3 twelfths: **7/12**."

    static func sampleLesson(_ progress: OnboardingSampleLessonProgress, replyText: String = "", canSeeScreen: Bool = true) -> OnboardingScreenState {
        var state = state(at: .sampleLesson, granted: canSeeScreen ? Set(OnboardingPermission.allCases) : [.microphone, .accessibility])
        state.sampleLesson = OnboardingSampleLessonStepState(progress: progress, canSeeScreen: canSeeScreen, replyText: replyText)
        return state
    }

    /// Track setup part-way: the lateral track picked and its first question answered.
    static var trackSetup: TrackSetupState {
        TrackSetupState(
            routes: LearningSampleData.routes,
            graphStatus: LearningSampleData.graphStatus,
            student: nil,
            selectedTrack: .lateral,
            answers: [:],
            isSampleData: true
        )
    }
}
