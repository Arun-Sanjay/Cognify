//
//  OnboardingChecks.swift
//  Cognify swift-checks
//
//  Offline checks for the welcome tour's logic (Cognify/OnboardingFlow.swift),
//  on plain values only (no window, no coordinator, no microphone):
//  - the steps' order, Continue, Skip and Back, and what's left to come back to;
//  - what launch does (the tour, Settings, nothing) and the saved record,
//    in a throwaway UserDefaults suite;
//  - the permissions' words when some are missing;
//  - what a microphone test recording says, and how each result reads;
//  - the microphone test on the talk key (the coordinator's rehearsal):
//    held, transcribed, heard, a tap, the coordinator's problem;
//  - the talk-key practice's three moves from the voice's states and Esc;
//  - the sample lesson's message and progress;
//  - the placement offer.
//  Compiled together with the file it checks:
//
//      compile_and_run OnboardingChecks \
//        tools/swift-checks/OnboardingChecks.swift Cognify/OnboardingFlow.swift
//
//  Exit status 0 means every check passed.
//

import Foundation

struct OnboardingCheckRecorder {
    var passedCount = 0
    var failedCount = 0

    mutating func check(_ condition: Bool, _ description: String) {
        if condition {
            passedCount += 1
            print("PASS  \(description)")
        } else {
            failedCount += 1
            print("FAIL  \(description)")
        }
    }
}

@main
struct OnboardingChecks {
    static func main() {
        var recorder = OnboardingCheckRecorder()
        checkSteps(&recorder)
        checkLaunchAndRecord(&recorder)
        checkPermissions(&recorder)
        checkMicrophone(&recorder)
        checkTalkKeyMicrophoneTest(&recorder)
        checkTalkKeyPractice(&recorder)
        checkSampleLesson(&recorder)
        checkPlacementOffer(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Steps

    static func checkSteps(_ recorder: inout OnboardingCheckRecorder) {
        recorder.check(
            OnboardingStep.allCases == [.welcome, .permissions, .microphone, .talkKey, .sampleLesson, .track, .placement],
            "the steps run welcome, permissions, microphone, talk key, sample lesson, track, placement"
        )
        recorder.check(OnboardingStep.welcome.number == 1 && OnboardingStep.placement.number == 7, "steps are numbered 1 to 7")
        recorder.check(OnboardingStep.welcome.previous == nil && OnboardingStep.placement.next == nil, "the first has no step before it, the last none after")

        var progress = OnboardingProgress()
        recorder.check(progress.isFirstStep && !progress.isLastStep, "a new tour starts on its first step")
        recorder.check(!progress.goBack() && progress.currentStep == .welcome, "Back on the first step stays there")
        progress.goForward()
        progress.skipCurrentStep()
        recorder.check(progress.currentStep == .microphone, "Continue then Skip land on the microphone test")
        recorder.check(progress.position(of: .welcome) == .done && progress.position(of: .permissions) == .skipped, "the strip shows done and skipped steps apart")
        recorder.check(progress.position(of: .microphone) == .current && progress.position(of: .talkKey) == .upcoming, "the strip shows the current and upcoming steps")
        progress.goBack()
        recorder.check(progress.currentStep == .permissions, "Back returns to the step before")
        progress.goForward()
        recorder.check(!progress.skippedSteps.contains(.permissions), "doing a skipped step after all un-skips it")
        progress.skipCurrentStep()
        progress.skipCurrentStep()
        progress.goForward()
        progress.goForward()
        recorder.check(progress.isLastStep && progress.currentStep == .placement, "the tour reaches the placement step")
        recorder.check(progress.stepsToComeBackTo == [.microphone, .talkKey], "the last step lists the skipped steps, in order")
        recorder.check(!progress.goForward() && !progress.skipCurrentStep(), "nothing comes after the last step (it finishes instead)")
        recorder.check(OnboardingProgress(startingAt: .sampleLesson).currentStep == .sampleLesson, "a tour can resume at a saved step")
        progress.jump(to: .track)
        recorder.check(progress.currentStep == .track && progress.stepsToComeBackTo == [.microphone, .talkKey], "\"Pick my track\" from the last step goes to the track step and keeps what was skipped")
        recorder.check(OnboardingStep.talkKey.skippedName == "the talk key practice", "skipped steps are named in words")
    }

    // MARK: Launch and the record

    static func checkLaunchAndRecord(_ recorder: inout OnboardingCheckRecorder) {
        recorder.check(
            OnboardingTourRecord.launchAction(hasFinishedTour: false, savedStep: nil, allPermissionsGranted: false) == .showTour(startingAt: .welcome),
            "first launch opens the tour, not Settings"
        )
        recorder.check(
            OnboardingTourRecord.launchAction(hasFinishedTour: false, savedStep: .microphone, allPermissionsGranted: true) == .showTour(startingAt: .microphone),
            "a tour left part-way resumes at its step, even with every permission on"
        )
        recorder.check(
            OnboardingTourRecord.launchAction(hasFinishedTour: true, savedStep: nil, allPermissionsGranted: false) == .openSettingsForPermissions,
            "after the tour, a missing permission opens Settings as before"
        )
        recorder.check(
            OnboardingTourRecord.launchAction(hasFinishedTour: true, savedStep: nil, allPermissionsGranted: true) == .nothing,
            "after the tour, with every permission on, launch opens nothing"
        )

        let suiteName = "cognify-onboarding-checks-\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suiteName) else {
            recorder.check(false, "a throwaway UserDefaults suite can be made")
            return
        }
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let record = OnboardingTourRecord(defaults: defaults)
        recorder.check(!record.hasFinished && record.savedStep == nil && record.chatSessionID == nil, "a new record has nothing saved")
        record.saveCurrentStep(.talkKey)
        record.chatSessionID = "chat-1"
        recorder.check(record.savedStep == .talkKey && record.chatSessionID == "chat-1", "the step and the tour's chat are saved")
        recorder.check(record.launchAction(allPermissionsGranted: false) == .showTour(startingAt: .talkKey), "the saved step is where launch resumes")
        record.markFinished()
        recorder.check(record.hasFinished && record.savedStep == nil, "finishing sets the flag and forgets the step")
        recorder.check(record.launchAction(allPermissionsGranted: true) == .nothing, "a finished tour doesn't open at launch")
        record.chatSessionID = "chat-1"
        record.reset()
        recorder.check(!record.hasFinished && record.savedStep == nil && record.chatSessionID == nil, "starting over forgets the finished flag, the step and the tour's chat")
        recorder.check(record.launchAction(allPermissionsGranted: true) == .showTour(startingAt: .welcome), "after starting over, launch shows the tour from the welcome")
        record.markFinished()
        defaults.set("not-a-step", forKey: OnboardingTourRecord.currentStepDefaultsKey)
        recorder.check(record.savedStep == nil, "an unknown saved step reads as none")
        recorder.check(OnboardingTourRecord.finishedDefaultsKey == "onboardingTourFinished", "the flag's key is the one the user's reset command deletes")
    }

    // MARK: Permissions

    static func checkPermissions(_ recorder: inout OnboardingCheckRecorder) {
        recorder.check(OnboardingPermission.missingSummary([], talkKeyName: "fn") == nil, "nothing missing: no warning")
        let summary = OnboardingPermission.missingSummary([.screenRecording, .microphone], talkKeyName: "fn") ?? ""
        recorder.check(summary.hasPrefix("You can carry on without them."), "missing permissions: says the tour can go on")
        let microphoneIndex = summary.range(of: "Microphone")?.lowerBound
        let screenIndex = summary.range(of: "Screen Recording")?.lowerBound
        recorder.check(microphoneIndex != nil && screenIndex != nil && microphoneIndex! < screenIndex!, "missing permissions are listed in the rows' order")
        recorder.check(summary.contains("only type") && summary.contains("can't see your screen"), "says what won't work without each")
        let allMissing = OnboardingPermission.missingSummary(OnboardingPermission.allCases, talkKeyName: "fn") ?? ""
        recorder.check(allMissing.contains("(Microphone); ") && allMissing.contains("; and Cognify can't see") && allMissing.hasSuffix("(Screen Recording)."), "three missing read as one sentence: a; b; and c")
        recorder.check(OnboardingPermission.missingSummary([.accessibility], talkKeyName: "fn") == "You can carry on without them. Until you allow them, holding fn does nothing outside Cognify's windows (Accessibility).", "one missing reads plainly")
        recorder.check(OnboardingPermission.accessibility.whyItsNeeded(talkKeyName: "Right Option").contains("Right Option"), "the words name the chosen talk key")
        recorder.check(OnboardingPermission.screenRecording.whyItsNeeded(talkKeyName: "fn").contains("reopen Cognify"), "Screen Recording warns that macOS reopens Cognify")
    }

    // MARK: Microphone

    static func checkMicrophone(_ recorder: inout OnboardingCheckRecorder) {
        let name = "MacBook Pro Microphone"
        recorder.check(OnboardingMicrophoneCheck.check(durationSeconds: 0.2, receivedBufferCount: 20, peakLevel: 0.5, microphoneName: name) == .tooShort, "under 0.3 s is a tap")
        recorder.check(OnboardingMicrophoneCheck.check(durationSeconds: 2, receivedBufferCount: 0, peakLevel: 0, microphoneName: name) == .noAudio(microphoneName: name), "no buffers: no audio from the microphone")
        recorder.check(OnboardingMicrophoneCheck.check(durationSeconds: 2, receivedBufferCount: 190, peakLevel: 0.001, microphoneName: name) == .silent(microphoneName: name), "buffers but a flat peak: silent")
        recorder.check(OnboardingMicrophoneCheck.check(durationSeconds: 2, receivedBufferCount: 190, peakLevel: 0.3, microphoneName: name) == .soundCameThrough, "a real recording goes on to be transcribed")

        let heard = OnboardingMicrophoneTestPhase.heard("The quick brown fox.")
        recorder.check(heard.showsMicrophoneWorks && heard.tone == .good && heard.detail(holding: "fn")?.contains("The quick brown fox.") == true, "heard words: works, in Mint, with the words")
        let nothingHeard = OnboardingMicrophoneTestPhase.heard("")
        recorder.check(!nothingHeard.showsMicrophoneWorks && nothingHeard.tone == .warning, "sound but no words: a warning, not done")
        recorder.check(OnboardingMicrophoneTestPhase.soundWithoutWords.showsMicrophoneWorks, "no ElevenLabs key: the microphone still counts as working")
        let silent = OnboardingMicrophoneTestPhase.problem(.silent(microphoneName: name))
        recorder.check(silent.tone == .problem && silent.detail(holding: "fn")?.contains(name) == true && silent.detail(holding: "fn")?.contains("Settings") == true, "silent: a problem naming the microphone and where to change it")
        recorder.check(OnboardingMicrophoneTestPhase.problem(.tooShort).tone == .warning, "a tap is only a warning")
        recorder.check(OnboardingMicrophoneTestPhase.ready.detail(holding: "fn") == nil && OnboardingMicrophoneTestPhase.recording.tone == .neutral, "ready and recording say nothing extra")
        recorder.check(OnboardingMicrophoneTestPhase.ready.title(holding: "fn") == "Hold fn and say a sentence", "ready names the talk key to hold")
        recorder.check(OnboardingMicrophoneTestPhase.ready.title(holding: "the button") == "Hold the button and say a sentence", "the button's test names the button")
        recorder.check(OnboardingMicrophoneTestPhase.problem(.tooShort).detail(holding: "Right Option")?.contains("Hold Right Option the whole time") == true, "a tap says to hold the chosen talk key")
    }

    /// The microphone step on the real talk key: the coordinator rehearses,
    /// so a hold's words come back to the tour instead of Claude.
    static func checkTalkKeyMicrophoneTest(_ recorder: inout OnboardingCheckRecorder) {
        var test = OnboardingTalkKeyMicrophoneTest()
        recorder.check(test.phase == .ready && !test.isUnderway, "the talk key's test starts ready")
        recorder.check(!test.voiceActivityChanged(to: .listening) && test.phase == .recording, "holding the talk key records")
        recorder.check(!test.voiceActivityChanged(to: .transcribing) && test.phase == .transcribing, "letting go works out the words")
        // The coordinator goes back to idle, then hands over the words, in the same moment.
        recorder.check(test.voiceActivityChanged(to: .idle), "back to idle with no words yet: wait a moment for them")
        test.heard("  The quick brown fox.  ")
        test.holdEndedWithoutWords()
        recorder.check(test.phase == .heard("The quick brown fox.") && test.phase.showsMicrophoneWorks, "the words heard: the microphone works (the late tap check changes nothing)")

        var nothingHeard = OnboardingTalkKeyMicrophoneTest()
        _ = nothingHeard.voiceActivityChanged(to: .listening)
        _ = nothingHeard.voiceActivityChanged(to: .transcribing)
        _ = nothingHeard.voiceActivityChanged(to: .idle)
        nothingHeard.heard("")
        recorder.check(nothingHeard.phase == .heard("") && !nothingHeard.phase.showsMicrophoneWorks, "sound but no words: not done yet")

        var tap = OnboardingTalkKeyMicrophoneTest()
        _ = tap.voiceActivityChanged(to: .listening)
        recorder.check(tap.voiceActivityChanged(to: .idle), "a hold dropped while listening asks for the outcome")
        tap.holdEndedWithoutWords()
        recorder.check(tap.phase == .problem(.tooShort), "no words and no problem: it was a tap")

        var silent = OnboardingTalkKeyMicrophoneTest()
        _ = silent.voiceActivityChanged(to: .listening)
        _ = silent.voiceActivityChanged(to: .idle)
        silent.problemReported("MacBook Pro Microphone is silent.")
        silent.holdEndedWithoutWords()
        recorder.check(silent.phase == .failed("MacBook Pro Microphone is silent.") && silent.phase.tone == .problem, "the coordinator's problem (silent, no key) is the result, not a tap")

        var again = test
        _ = again.voiceActivityChanged(to: .listening)
        recorder.check(again.phase == .recording, "holding again after a result starts a new test")
        recorder.check(!test.voiceActivityChanged(to: .idle), "idle after a result asks nothing")

        var leaving = OnboardingTalkKeyMicrophoneTest()
        _ = leaving.voiceActivityChanged(to: .listening)
        leaving.cancel()
        recorder.check(leaving.phase == .ready, "leaving the step mid-hold drops it")
        var leavingAfterResult = test
        leavingAfterResult.cancel()
        recorder.check(leavingAfterResult.phase == test.phase, "leaving after a result keeps the result")
    }

    // MARK: Talk key

    static func checkTalkKeyPractice(_ recorder: inout OnboardingCheckRecorder) {
        let start = Date(timeIntervalSince1970: 1_000)
        var practice = OnboardingTalkKeyPractice()
        practice.voiceActivityChanged(from: .idle, to: .listening, at: start)
        recorder.check(practice.isHolding && practice.completedGoals.isEmpty, "holding the key: listening, nothing ticked yet")
        practice.voiceActivityChanged(from: .listening, to: .transcribing, at: start)
        recorder.check(practice.completedGoals == [.holdTalkRelease] && practice.isWaitingForAnswer, "let go and sent: the first move ticks, the answer is awaited")
        practice.voiceActivityChanged(from: .transcribing, to: .thinking, at: start)
        practice.voiceActivityChanged(from: .thinking, to: .speaking, at: start)
        recorder.check(practice.completedGoals.contains(.cognifyAnswers) && !practice.isWaitingForAnswer, "Cognify speaking is the island's answer")

        var escapeFirst = OnboardingTalkKeyPractice()
        escapeFirst.voiceActivityChanged(from: .idle, to: .listening, at: start)
        escapeFirst.escapePressedWhileTalkKeyHeld(at: start)
        escapeFirst.voiceActivityChanged(from: .listening, to: .idle, at: start)
        recorder.check(escapeFirst.completedGoals == [.cancelWithEscape], "Esc during the hold, then the hold drops: cancelled")

        var dropFirst = OnboardingTalkKeyPractice()
        dropFirst.voiceActivityChanged(from: .idle, to: .listening, at: start)
        dropFirst.voiceActivityChanged(from: .listening, to: .idle, at: start)
        dropFirst.escapePressedWhileTalkKeyHeld(at: start.addingTimeInterval(0.2))
        recorder.check(dropFirst.completedGoals == [.cancelWithEscape], "the hold drops a moment before the Esc arrives: still cancelled")

        var lateEscape = OnboardingTalkKeyPractice()
        lateEscape.voiceActivityChanged(from: .idle, to: .listening, at: start)
        lateEscape.voiceActivityChanged(from: .listening, to: .idle, at: start)
        lateEscape.escapePressedWhileTalkKeyHeld(at: start.addingTimeInterval(3))
        recorder.check(lateEscape.completedGoals.isEmpty, "an Esc long after a tap isn't a cancel")

        var tapOnly = OnboardingTalkKeyPractice()
        tapOnly.voiceActivityChanged(from: .idle, to: .listening, at: start)
        tapOnly.voiceActivityChanged(from: .listening, to: .idle, at: start)
        recorder.check(tapOnly.completedGoals.isEmpty, "a tap or a dropped hold without Esc ticks nothing")

        var silentReply = OnboardingTalkKeyPractice()
        silentReply.voiceActivityChanged(from: .idle, to: .listening, at: start)
        silentReply.voiceActivityChanged(from: .listening, to: .transcribing, at: start)
        silentReply.voiceActivityChanged(from: .transcribing, to: .thinking, at: start)
        silentReply.voiceActivityChanged(from: .thinking, to: .idle, at: start)
        silentReply.replyFinished(hadText: true)
        recorder.check(silentReply.completedGoals.contains(.cognifyAnswers), "without a voice, a reply arriving is the answer")

        var notUnderstood = OnboardingTalkKeyPractice()
        notUnderstood.voiceActivityChanged(from: .idle, to: .listening, at: start)
        notUnderstood.voiceActivityChanged(from: .listening, to: .transcribing, at: start)
        notUnderstood.voiceActivityChanged(from: .transcribing, to: .idle, at: start)
        notUnderstood.replyFinished(hadText: true)
        recorder.check(!notUnderstood.completedGoals.contains(.cognifyAnswers) && !notUnderstood.isWaitingForAnswer, "nothing understood: no answer is awaited, and a later reply doesn't count")

        var unrelatedSpeech = OnboardingTalkKeyPractice()
        unrelatedSpeech.voiceActivityChanged(from: .idle, to: .speaking, at: start)
        recorder.check(unrelatedSpeech.completedGoals.isEmpty, "speech the student didn't ask for here doesn't count")

        var all = practice
        all.voiceActivityChanged(from: .speaking, to: .listening, at: start)
        all.escapePressedWhileTalkKeyHeld(at: start)
        all.voiceActivityChanged(from: .listening, to: .idle, at: start)
        recorder.check(all.isComplete, "all three moves: the practice is complete")
        recorder.check(OnboardingTalkKeyGoal.holdTalkRelease.instruction(talkKeyName: "Right Option").contains("Right Option"), "the instructions name the chosen talk key")
    }

    // MARK: Sample lesson

    static func checkSampleLesson(_ recorder: inout OnboardingCheckRecorder) {
        let seeing = OnboardingSampleLesson.message(canSeeScreen: true)
        recorder.check(seeing.contains("denominators") && seeing.contains("fraction bars") && seeing.contains("board"), "the message asks to point at the denominators and draw the bars on a board")
        recorder.check(seeing.contains(OnboardingSampleLesson.title), "the message names the lesson as Preview shows it")
        let blind = OnboardingSampleLesson.message(canSeeScreen: false)
        recorder.check(blind.contains("can't see my screen") && blind.contains("1/3 + 1/4"), "without Screen Recording, the message gives the example instead")

        var progress = OnboardingSampleLessonProgress()
        progress.pointerMoved()
        progress.replyFinished(screenshotCount: 1, canvasCount: 1)
        recorder.check(progress.phase == .ready && !progress.pointed, "nothing counts before the lesson starts")
        progress.start()
        recorder.check(progress.isRunning && progress.phase == .openingLesson, "starting opens the lesson")
        progress.messageSent()
        progress.replyStarted()
        progress.pointerMoved()
        progress.replyFinished(screenshotCount: 1, canvasCount: 1)
        recorder.check(progress.phase == .finished && progress.pointed && progress.drew && progress.lookedAtScreen, "a reply that looked, pointed and drew finishes with all three")
        progress.start()
        recorder.check(!progress.pointed && !progress.drew, "running it again starts fresh")
        progress.messageSent()
        progress.replyFinished(screenshotCount: 0, canvasCount: 0)
        recorder.check(progress.phase == .finished && !progress.pointed && !progress.drew, "a reply that only talked finishes without the ticks")
        progress.failed("Claude isn't available")
        recorder.check(progress.phase == .failed("Claude isn't available") && !progress.isRunning, "a failure says why and stops")
    }

    // MARK: Placement offer

    static func checkPlacementOffer(_ recorder: inout OnboardingCheckRecorder) {
        func offer(loaded: Bool = true, ready: Bool = true, route: String? = "C-20 to VTU", answered: Int? = nil, placed: Bool = false) -> OnboardingPlacementOffer {
            OnboardingPlacementOffer.make(hasLoaded: loaded, isGraphReady: ready, graphMessage: nil, routeName: route, placementInProgressAnsweredCount: answered, hasFinishedPlacement: placed)
        }
        recorder.check(offer(loaded: false) == .loading, "before the bridge answers: loading")
        recorder.check(offer(route: nil) == .needsTrack, "no route: pick the track first")
        if case .graphNotReady = offer(ready: false, route: nil) {
            recorder.check(true, "no route and the map still being written: says so")
        } else {
            recorder.check(false, "no route and the map still being written: says so")
        }
        recorder.check(offer() == .readyToStart(routeName: "C-20 to VTU"), "a route and no test: start it now or later")
        recorder.check(offer(answered: 7) == .inProgress(routeName: "C-20 to VTU", answeredCount: 7), "a test part-way: carry on")
        recorder.check(offer(placed: true) == .alreadyPlaced(routeName: "C-20 to VTU"), "already placed: nothing to start")
    }
}
