//
//  OnboardingStepViews.swift
//  Cognify
//
//  The welcome tour's steps as pure views of OnboardingScreenState (the
//  frame, the state and the connected view are in OnboardingView.swift):
//
//    Welcome        what Cognify is, and its three tracks
//    Permissions    microphone, Accessibility, Screen Recording: why, and Grant
//    Microphone     hold the talk key (or the button): the level, then the words heard
//    Talk key       hold, let go, the island answers; Esc cancels a hold
//    Sample lesson  our PDF in Preview; Cognify points at it and draws
//    Your track     the app's track setup over the window
//    Placement      start the test now, or later from Today
//
//  Reading surfaces are solid (surface-2 cards with a hairline); the glow
//  appears only where it says what's happening.
//

import SwiftUI

/// The step on screen.
struct OnboardingStepBody: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions
    var fixedTime: TimeInterval?

    var body: some View {
        switch state.progress.currentStep {
        case .welcome: OnboardingWelcomeStep(fixedTime: fixedTime)
        case .permissions: OnboardingPermissionsStep(state: state, actions: actions)
        case .microphone: OnboardingMicrophoneStep(state: state, actions: actions, fixedTime: fixedTime)
        case .talkKey: OnboardingTalkKeyStep(state: state, actions: actions, fixedTime: fixedTime)
        case .sampleLesson: OnboardingSampleLessonStep(state: state, actions: actions, fixedTime: fixedTime)
        case .track: OnboardingTrackStep(state: state, actions: actions)
        case .placement: OnboardingPlacementStep(state: state, actions: actions)
        }
    }
}

// MARK: - Shared pieces

/// A step's title and the line under it.
struct OnboardingStepHeading: View {
    let title: String
    var subtitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .font(.system(size: 14))
                    .lineSpacing(3)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// A short note in a meaning's colour (an icon and words on a tinted wash).
struct OnboardingNote: View {
    let meaning: CognifyMeaning
    let text: String
    var systemImageName: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Image(systemName: systemImageName ?? meaning.symbolName)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(meaning.color)
                .accessibilityHidden(true)
            Text(text)
                .font(CognifyDesign.Typography.body)
                .lineSpacing(2)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .meaningBackground(meaning, in: RoundedRectangle(cornerRadius: 10, style: .continuous), opacity: 0.12)
        .accessibilityElement(children: .combine)
    }
}

/// A forward button's words with the arrow after them.
struct OnboardingForwardLabel: View {
    let title: String
    var systemImageName = "arrow.right"

    var body: some View {
        HStack(spacing: 6) {
            Text(title)
            Image(systemName: systemImageName)
                .accessibilityHidden(true)
        }
    }
}

/// A row that's done or not yet: a Mint check or an empty circle, and its words.
struct OnboardingChecklistRow: View {
    let text: String
    let isDone: Bool
    /// Not done, and won't be this time (shown in Amber with why).
    var isMissed = false
    var isInProgress = false
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            ZStack {
                if isInProgress, !isDone {
                    ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                        .scaleEffect(0.8)
                } else {
                    Image(systemName: isDone ? "checkmark.circle.fill" : (isMissed ? "exclamationmark.circle" : "circle"))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isDone ? Palette.correct : (isMissed ? Palette.almost : Palette.tertiaryText))
                }
            }
            .frame(width: 24)
            .accessibilityHidden(true)
            Text(text)
                .font(.system(size: 13.5))
                .lineSpacing(2)
                .foregroundStyle(isDone ? Palette.primaryText : Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(isDone ? "Done" : (isInProgress ? "In progress" : "Not yet"))
    }
}

/// A round icon on a faint Violet disc, like track setup's.
struct OnboardingIconDisc: View {
    let systemImageName: String
    var isActive = true
    var diameter: CGFloat = 34

    var body: some View {
        Image(systemName: systemImageName)
            .font(.system(size: diameter * 0.42, weight: .semibold))
            .foregroundStyle(isActive ? CognifyDesign.Palette.accent : CognifyDesign.Palette.tertiaryText)
            .frame(width: diameter, height: diameter)
            .background(Circle().fill(isActive ? CognifyDesign.Palette.accent.opacity(0.14) : Color.white.opacity(0.05)))
            .accessibilityHidden(true)
    }
}

// MARK: - 1. Welcome

struct OnboardingWelcomeStep: View {
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette
    private let tracks: [LearningTrack] = [.lateral, .boardSwitch, .catchUp]

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            CognifyCard(glowState: .highlight, fixedGlowTime: fixedTime) {
                HStack(alignment: .top, spacing: 18) {
                    OnboardingIconDisc(systemImageName: "graduationcap", diameter: 52)
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Welcome to Cognify")
                            .font(.system(size: 26, weight: .semibold))
                            .foregroundStyle(Palette.primaryText)
                            .accessibilityAddTraits(.isHeader)
                        Text("Cognify is a maths tutor on your Mac that finds where your foundations break, often years before the chapter you're stuck on, and teaches you from there: by voice, on a whiteboard and on your own PDFs.")
                            .font(.system(size: 15, design: .serif))
                            .lineSpacing(5)
                            .foregroundStyle(Palette.primaryText.opacity(0.92))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 12) {
                OverlineLabel("Three tracks")
                ForEach(tracks, id: \.self) { track in
                    HStack(alignment: .center, spacing: 14) {
                        OnboardingIconDisc(systemImageName: TrackSetupTrackWords.systemImageName(for: track))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(TrackSetupTrackWords.title(for: track))
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Palette.primaryText)
                            Text(TrackSetupTrackWords.whoItsFor(track))
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(18)
            .cognifyCardSurface()
            Text("The tour takes about five minutes: permissions, a quick test of your microphone and the talk key, a sample lesson, then your track and placement test. Skip any step; Esc goes back.")
                .font(CognifyDesign.Typography.body)
                .lineSpacing(2)
                .foregroundStyle(Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - 2. Permissions

struct OnboardingPermissionsStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            OnboardingStepHeading(
                title: "Three permissions",
                subtitle: "macOS asks you once for each. Cognify uses them only when you talk to it or ask it to look."
            )
            VStack(spacing: 10) {
                ForEach(OnboardingPermission.allCases) { permission in
                    let isGranted = state.grantedPermissions.contains(permission)
                    HStack(alignment: .center, spacing: 14) {
                        OnboardingIconDisc(systemImageName: permission.systemImageName, isActive: !isGranted)
                        // Settings' own row: the same words for Granted, the same Grant.
                        SettingsPermissionRow(
                            title: permission.title,
                            detail: permission.whyItsNeeded(talkKeyName: state.talkKeyName),
                            isGranted: isGranted,
                            grantAction: { actions.grantPermission(permission) }
                        )
                        .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                        .accessibilityElement(children: .contain)
                        .accessibilityLabel(permission.title)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 14)
                    .cognifyCardSurface()
                }
            }
            if let missingSummary = OnboardingPermission.missingSummary(state.missingPermissions, talkKeyName: state.talkKeyName) {
                OnboardingNote(meaning: .almost, text: missingSummary, systemImageName: "exclamationmark.triangle.fill")
            } else {
                OnboardingNote(meaning: .correct, text: "All three are on. Cognify can hear you, notice \(state.talkKeyName) anywhere and look when you ask.")
            }
        }
    }
}

// MARK: - 3. Microphone

struct OnboardingMicrophoneStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let microphone = state.microphone
        let holding = microphone.holdingName(talkKeyName: state.talkKeyName)
        VStack(alignment: .leading, spacing: 20) {
            OnboardingStepHeading(
                title: "Test your microphone",
                subtitle: microphone.usesTalkKey
                    ? "Hold \(state.talkKeyName) and say a sentence, like “The quick brown fox jumps over the lazy dog.” Let go when you're done. It's the key you'll talk to Cognify with."
                    : "Hold the button and say a sentence, like “The quick brown fox jumps over the lazy dog.” Let go when you're done."
            )
            CognifyCard(glowState: microphone.phase == .recording ? .listening : .idle, fixedGlowTime: fixedTime) {
                VStack(spacing: 16) {
                    if microphone.hasPermission {
                        if microphone.usesTalkKey {
                            talkKeyPicture
                        } else {
                            OnboardingHoldToTestButton(
                                isRecording: microphone.phase == .recording,
                                levelSource: microphone.levelSource,
                                fixedTime: fixedTime,
                                start: actions.startMicrophoneTest,
                                stop: actions.stopMicrophoneTest
                            )
                            .disabled(microphone.phase == .transcribing)
                        }
                        result(holding: holding)
                    } else {
                        VStack(spacing: 12) {
                            Text("Microphone access is off")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(Palette.primaryText)
                            Text("Cognify needs the microphone to hear you. Allow it, then test it here.")
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.secondaryText)
                                .multilineTextAlignment(.center)
                            Button("Allow the Microphone") { actions.grantPermission(.microphone) }
                                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                        }
                    }
                    if let microphoneName = microphone.microphoneName {
                        HStack(spacing: 6) {
                            Image(systemName: "mic")
                                .accessibilityHidden(true)
                            Text("Using \(microphoneName)")
                            Text("·").accessibilityHidden(true)
                            Button("Change in Settings", action: actions.openSettings)
                                .buttonStyle(.plain)
                                .foregroundStyle(Palette.accent)
                                .pointingHandCursorOnHover()
                        }
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                    }
                }
                .frame(maxWidth: .infinity)
            }
            if microphone.hasPermission {
                if let reason = microphone.talkKeyUnavailableReason {
                    Text(reason)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    // An fn key that doesn't reach the Mac (some keyboards keep it to themselves).
                    HStack(spacing: 10) {
                        Text("Does \(state.talkKeyName) not reach the Mac?")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(Palette.tertiaryText)
                        OnboardingHoldToTestButton(
                            isRecording: microphone.source == .button && microphone.phase == .recording,
                            levelSource: microphone.levelSource,
                            isCompact: true,
                            fixedTime: fixedTime,
                            start: actions.startMicrophoneTest,
                            stop: actions.stopMicrophoneTest
                        )
                        .disabled(microphone.phase == .transcribing || (microphone.source == .talkKey && microphone.phase == .recording))
                        Spacer(minLength: 0)
                    }
                }
            }
            Text(microphone.usesTalkKey
                ? "What you say goes to ElevenLabs to be turned into words, as your voice messages do. On this step nothing goes to Claude and no chat changes: \(state.talkKeyName) only tests the microphone. On the next step it talks to Cognify for real."
                : "What you say goes to ElevenLabs to be turned into words, as your voice messages do. Nothing goes to Claude, and no chat changes.")
                .font(CognifyDesign.Typography.body)
                .lineSpacing(2)
                .foregroundStyle(Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The talk key, as the island shows it: its keycap, or the level while it's held.
    private var talkKeyPicture: some View {
        let microphone = state.microphone
        return ZStack {
            if microphone.source == .talkKey, microphone.phase == .recording {
                OnboardingLevelBars(source: microphone.talkKeyLevelSource, maximumHeight: 26, fixedTime: fixedTime)
            } else {
                SettingsKeycap(state.pushToTalkKey.keycapLabel)
                    .scaleEffect(1.5)
                    .opacity(microphone.phase == .transcribing ? 0.5 : 1)
            }
        }
        .frame(height: 50)
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func result(holding: String) -> some View {
        let phase = state.microphone.phase
        VStack(spacing: 6) {
            HStack(spacing: 8) {
                if phase == .transcribing {
                    ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                        .accessibilityHidden(true)
                } else if phase.tone != .neutral {
                    Image(systemName: Self.symbolName(for: phase.tone))
                        .foregroundStyle(Self.color(for: phase.tone))
                        .accessibilityHidden(true)
                }
                Text(phase.title(holding: holding))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
            }
            if let detail = phase.detail(holding: holding) {
                Text(detail)
                    .font(phase.showsMicrophoneWorks ? .system(size: 15, design: .serif) : CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    static func color(for tone: OnboardingTone) -> Color {
        switch tone {
        case .good: CognifyDesign.Palette.correct
        case .warning: CognifyDesign.Palette.almost
        case .problem: CognifyDesign.Palette.wrong
        case .neutral: CognifyDesign.Palette.secondaryText
        }
    }

    static func symbolName(for tone: OnboardingTone) -> String {
        switch tone {
        case .good: "checkmark.circle.fill"
        case .warning: "exclamationmark.triangle.fill"
        case .problem: "xmark.octagon.fill"
        case .neutral: "info.circle"
        }
    }
}

/// Press and hold (mouse, or Space when it has focus) to record; let go
/// to stop. VoiceOver's activate starts it, and activating again stops it.
struct OnboardingHoldToTestButton: View {
    let isRecording: Bool
    let levelSource: OnboardingLevelSource
    /// The small fallback beside the talk key's test.
    var isCompact = false
    var fixedTime: TimeInterval?
    let start: () -> Void
    let stop: () -> Void

    @Environment(\.isEnabled) private var isEnabled
    @State private var isPressed = false
    @State private var isHovered = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let capsule = Capsule()
        HStack(spacing: isCompact ? 8 : 12) {
            if !isRecording {
                Image(systemName: "mic.fill")
                    .font(.system(size: isCompact ? 12 : 15, weight: .semibold))
            }
            if isRecording {
                OnboardingLevelBars(source: levelSource, maximumHeight: isCompact ? 14 : 20, fixedTime: fixedTime)
                    .colorMultiply(Palette.textOnAccent)
                Text("Let go to stop")
                    .font(.system(size: isCompact ? 12 : 13, weight: .semibold))
            } else {
                Text(isCompact ? "Hold here to test" : "Hold to test")
                    .font(.system(size: isCompact ? 12.5 : 14, weight: .semibold))
            }
        }
        .foregroundStyle(isRecording ? Palette.textOnAccent : Palette.primaryText)
        .padding(.horizontal, isCompact ? 14 : 26)
        .frame(minWidth: isCompact ? 176 : 240, minHeight: isCompact ? 32 : 50)
        .background(capsule.fill(isRecording ? Palette.accent : (isHovered ? Palette.surface2.mix(with: .white, by: 0.06) : Palette.surface2)))
        .overlay(capsule.strokeBorder(isRecording ? Color.white.opacity(0.3) : Palette.strongHairline, lineWidth: 1))
        .opacity(isEnabled ? 1 : 0.5)
        .contentShape(capsule)
        .onHover { isHovered = $0 }
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard isEnabled, !isPressed else { return }
                    isPressed = true
                    start()
                }
                .onEnded { _ in
                    guard isPressed else { return }
                    isPressed = false
                    stop()
                }
        )
        .focusable(isEnabled)
        .onKeyPress(.space, phases: [.down, .up]) { keyPress in
            guard isEnabled else { return .ignored }
            if keyPress.phase == .down, !isRecording {
                start()
            } else if keyPress.phase == .up, isRecording {
                stop()
            }
            return .handled
        }
        .pointingHandCursorOnHover()
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(isRecording ? "Stop the microphone test" : "Test the microphone")
        .accessibilityHint("Hold to record a sentence, then let go. With VoiceOver, activate to start and again to stop.")
        .accessibilityAction {
            if isRecording { stop() } else { start() }
        }
        .help("Hold with the mouse, or hold Space")
    }
}

// MARK: - 4. Talk key

struct OnboardingTalkKeyStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let talkKey = state.talkKey
        VStack(alignment: .leading, spacing: 18) {
            OnboardingStepHeading(
                title: "Practise the talk key",
                subtitle: "Hold \(state.talkKeyName) to talk to Cognify from any app, and let go to send. It answers out loud, and the island at the top of your screen shows what it's doing."
            )
            if let blocker {
                blocker
            }
            if let globeKeyNotice = talkKey.globeKeyNotice {
                SettingsNoticeBanner(
                    meaning: .almost,
                    title: "macOS also uses the fn key",
                    detail: "“Press 🌐 key to” is set to \(globeKeyNotice.systemSettingsName) in Keyboard settings, so pressing fn also \(globeKeyNotice.effectOfPressingFn). Set it to Do Nothing so fn only talks to Cognify.",
                    buttonTitle: "Open Keyboard Settings…",
                    buttonAction: actions.openKeyboardSettings
                )
            }
            liveCard
            VStack(alignment: .leading, spacing: 12) {
                OverlineLabel("Try each of these")
                ForEach(OnboardingTalkKeyGoal.allCases) { goal in
                    OnboardingChecklistRow(
                        text: goal.instruction(talkKeyName: state.talkKeyName),
                        isDone: talkKey.practice.completedGoals.contains(goal),
                        isInProgress: goal == .cognifyAnswers && talkKey.practice.isWaitingForAnswer,
                        fixedTime: fixedTime
                    )
                }
            }
            .padding(18)
            .cognifyCardSurface()
            VStack(alignment: .leading, spacing: 6) {
                Text("While Cognify speaks, a tap of \(state.talkKeyName) stops it.")
                if state.pushToTalkKey == .function {
                    HStack(spacing: 4) {
                        Text("Does your keyboard's fn key not reach the Mac?")
                        Button("Use Right Option instead") { actions.useTalkKey(.rightOption) }
                            .buttonStyle(.plain)
                            .foregroundStyle(Palette.accent)
                            .pointingHandCursorOnHover()
                    }
                } else {
                    HStack(spacing: 4) {
                        Text("You're using Right Option.")
                        Button("Use fn instead") { actions.useTalkKey(.function) }
                            .buttonStyle(.plain)
                            .foregroundStyle(Palette.accent)
                            .pointingHandCursorOnHover()
                    }
                }
            }
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(Palette.tertiaryText)
        }
    }

    /// What stops the talk key working at all, with the way to fix it.
    private var blocker: OnboardingNoteWithButton? {
        let talkKey = state.talkKey
        if !talkKey.hasAccessibilityPermission {
            return OnboardingNoteWithButton(
                text: "The talk key needs Accessibility, so Cognify can notice \(state.talkKeyName) in any app.",
                buttonTitle: "Allow Accessibility",
                action: { actions.grantPermission(.accessibility) }
            )
        }
        if !talkKey.hasMicrophonePermission {
            return OnboardingNoteWithButton(
                text: "Cognify can't hear you without the microphone.",
                buttonTitle: "Allow the Microphone",
                action: { actions.grantPermission(.microphone) }
            )
        }
        if !talkKey.hasVoiceKey {
            return OnboardingNoteWithButton(
                text: "Talking needs an ElevenLabs key (it turns your voice into words). Add it in Settings → Voice; it works after Cognify restarts. Until then you can type to Cognify.",
                buttonTitle: "Open Settings",
                action: actions.openSettings
            )
        }
        return nil
    }

    /// What the voice is doing now, as the island shows it, with the state's glow.
    private var liveCard: some View {
        let talkKey = state.talkKey
        let glowState: GlowState = switch talkKey.activity {
        case .idle: .idle
        case .listening: .listening
        case .transcribing, .thinking: .thinking
        case .speaking: .speaking(level: 0.6)
        }
        return CognifyCard(glowState: glowState, fixedGlowTime: fixedTime) {
            HStack(alignment: .center, spacing: 16) {
                ZStack {
                    switch talkKey.activity {
                    case .idle:
                        SettingsKeycap(state.pushToTalkKey.keycapLabel)
                            .scaleEffect(1.25)
                    case .listening:
                        OnboardingLevelBars(source: talkKey.microphoneLevelSource, maximumHeight: 22, fixedTime: fixedTime)
                    case .transcribing, .thinking:
                        ThinkingDots(fixedTime: fixedTime)
                    case .speaking:
                        OnboardingLevelBars(source: talkKey.speechLevelSource, style: .speaking, maximumHeight: 22, fixedTime: fixedTime)
                    }
                }
                .frame(width: 70, height: 30)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(liveTitle)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                    if let liveDetail {
                        Text(liveDetail)
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(liveDetailIsProblem ? Palette.almost : Palette.secondaryText)
                            .lineLimit(2)
                            .truncationMode(.head)
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Now: \(liveTitle)")
    }

    private var liveTitle: String {
        switch state.talkKey.activity {
        case .idle: "Hold \(state.talkKeyName) to start"
        case .listening: "Listening…"
        case .transcribing: "Got it, sending…"
        case .thinking: "Cognify is thinking…"
        case .speaking: "Cognify is answering"
        }
    }

    private var liveDetail: String? {
        let talkKey = state.talkKey
        switch talkKey.activity {
        case .listening:
            return talkKey.liveTranscript.isEmpty ? "Say something, then let go." : "“\(talkKey.liveTranscript)”"
        case .idle:
            return talkKey.problemText ?? "Watch the top of your screen: the island lights up while you hold."
        default:
            return nil
        }
    }

    private var liveDetailIsProblem: Bool {
        state.talkKey.activity == .idle && state.talkKey.problemText != nil
    }
}

/// An Amber note with one button: something to fix before a step can work.
struct OnboardingNoteWithButton: View {
    let text: String
    let buttonTitle: String
    let action: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(CognifyDesign.Palette.almost)
                .accessibilityHidden(true)
            Text(text)
                .font(CognifyDesign.Typography.body)
                .lineSpacing(2)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Button(buttonTitle, action: action)
                .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .meaningBackground(.almost, in: RoundedRectangle(cornerRadius: 12, style: .continuous), opacity: 0.1)
        .accessibilityElement(children: .contain)
    }
}

// MARK: - 5. Sample lesson

struct OnboardingSampleLessonStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let lesson = state.sampleLesson
        let progress = lesson.progress
        VStack(alignment: .leading, spacing: 18) {
            OnboardingStepHeading(
                title: "Try a sample lesson",
                subtitle: "Cognify can read your PDFs and your screen, point at the exact step, and draw on a whiteboard while it talks you through it. Try it on a two-page lesson we wrote: adding fractions with unlike denominators. Turn your sound up: it answers out loud."
            )
            if !lesson.canSeeScreen {
                OnboardingNoteWithButton(
                    text: "Without Screen Recording, Cognify can't see the PDF, so it won't point this time. It will still draw.",
                    buttonTitle: "Allow Screen Recording",
                    action: { actions.grantPermission(.screenRecording) }
                )
            }
            CognifyCard {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .center, spacing: 14) {
                        OnboardingIconDisc(systemImageName: "doc.richtext", diameter: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(OnboardingSampleLesson.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Palette.primaryText)
                            Text("A worked example (1/3 + 1/4) and a picture of fraction bars. It opens in Preview.")
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                    }
                    VStack(alignment: .leading, spacing: 10) {
                        OnboardingChecklistRow(
                            text: "The lesson opens in Preview, in front.",
                            isDone: progress.phase != .ready && progress.phase != .openingLesson && !isFailedBeforeSending,
                            isInProgress: progress.phase == .openingLesson,
                            fixedTime: fixedTime
                        )
                        OnboardingChecklistRow(
                            text: lesson.canSeeScreen
                                ? "Cognify looks at it (a Mint flash round your screen) and points at the two denominators."
                                : "Cognify points at the denominators (needs Screen Recording).",
                            isDone: progress.pointed,
                            isMissed: progress.phase == .finished && !progress.pointed,
                            isInProgress: (progress.phase == .waitingForCognify || progress.phase == .replying) && lesson.canSeeScreen,
                            fixedTime: fixedTime
                        )
                        OnboardingChecklistRow(
                            text: "It draws the fraction bars on a board: in the island at the top of your screen, or in the Cognify window if that's open.",
                            isDone: progress.drew,
                            isMissed: progress.phase == .finished && !progress.drew,
                            isInProgress: progress.phase == .replying,
                            fixedTime: fixedTime
                        )
                        OnboardingChecklistRow(
                            text: "Then come back to this window.",
                            isDone: progress.phase == .finished,
                            fixedTime: fixedTime
                        )
                    }
                    lessonButton
                }
            }
            if case .failed(let reason) = progress.phase {
                OnboardingNote(meaning: .wrong, text: reason)
            }
            if !lesson.replyText.isEmpty {
                replyCard
            }
            if progress.phase == .finished, !progress.pointed || !progress.drew {
                Text("Cognify decides for itself when to point and draw, so it can skip one. Run it again, or ask it in your own words later.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var isFailedBeforeSending: Bool {
        if case .failed = state.sampleLesson.progress.phase { return !state.sampleLesson.progress.pointed && state.sampleLesson.replyText.isEmpty }
        return false
    }

    @ViewBuilder
    private var lessonButton: some View {
        let progress = state.sampleLesson.progress
        HStack(spacing: 10) {
            if progress.isRunning {
                Button {} label: {
                    Label("Cognify is on it…", systemImage: "sparkles")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .disabled(true)
                ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                    .accessibilityLabel("Working")
            } else if progress.phase == .ready {
                Button(action: actions.startSampleLesson) {
                    Label("Open the sample lesson", systemImage: "play.fill")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(!state.sampleLesson.isClaudeReady)
                if !state.sampleLesson.isClaudeReady {
                    Text("Waiting for Claude to start…")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                }
            } else {
                Button(action: actions.startSampleLesson) {
                    Label(progress.phase == .finished ? "Run it again" : "Try again", systemImage: "arrow.counterclockwise")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .disabled(!state.sampleLesson.isClaudeReady)
            }
        }
    }

    private var replyCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            OverlineLabel("Cognify said")
            Text(Self.readable(state.sampleLesson.replyText))
                .font(.system(size: 15, design: .serif))
                .lineSpacing(5)
                .foregroundStyle(Palette.primaryText)
                .lineLimit(9)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cognifyCardSurface()
    }

    /// The reply's inline markdown (bold, code), or its plain words.
    static func readable(_ replyText: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: replyText, options: options)) ?? AttributedString(replyText)
    }
}

// MARK: - 6. Your track

struct OnboardingTrackStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let track = state.track
        VStack(alignment: .leading, spacing: 20) {
            OnboardingStepHeading(
                title: "Where are you starting from?",
                subtitle: "Pick your track and answer a few questions about your course. Cognify works out the maths your route needs, then the placement test finds what you already have."
            )
            if let routeName = track.routeName {
                CognifyCard {
                    HStack(alignment: .center, spacing: 14) {
                        OnboardingIconDisc(systemImageName: track.track.map(TrackSetupTrackWords.systemImageName(for:)) ?? "map", diameter: 40)
                        VStack(alignment: .leading, spacing: 3) {
                            CardTitleLine(title: "Your route")
                            Text(routeName)
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(Palette.primaryText)
                                .fixedSize(horizontal: false, vertical: true)
                            if let trackKind = track.track {
                                Text(TrackSetupTrackWords.title(for: trackKind))
                                    .font(CognifyDesign.Typography.body)
                                    .foregroundStyle(Palette.secondaryText)
                            }
                        }
                        Spacer(minLength: 8)
                        Button("Change", action: actions.showTrackSetup)
                            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                            .accessibilityLabel("Change your route")
                    }
                }
                OnboardingNote(meaning: .correct, text: "Saved. Your placement test is next.")
            } else {
                if track.hasLoaded, !track.isGraphReady {
                    OnboardingNote(
                        meaning: .info,
                        text: track.graphMessage ?? "Cognify's maths map is still being written. You can pick your track once it's ready: Today will ask you.",
                        systemImageName: "hammer"
                    )
                }
                VStack(alignment: .leading, spacing: 12) {
                    ForEach([LearningTrack.lateral, .boardSwitch, .catchUp], id: \.self) { trackKind in
                        HStack(spacing: 12) {
                            OnboardingIconDisc(systemImageName: TrackSetupTrackWords.systemImageName(for: trackKind), diameter: 28)
                            Text(TrackSetupTrackWords.title(for: trackKind))
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Palette.primaryText)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    Button(action: actions.showTrackSetup) {
                        OnboardingForwardLabel(title: "Pick my track")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    .padding(.top, 4)
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cognifyCardSurface()
                Text("“Start the placement test” in the next screen starts it straight away, in the Cognify window. “Save my route, test later” brings you back here.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// MARK: - 7. Placement

struct OnboardingPlacementStep: View {
    let state: OnboardingScreenState
    let actions: OnboardingScreenActions

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            OnboardingStepHeading(title: title, subtitle: subtitle)
            switch state.placement {
            case .loading:
                OnboardingNote(meaning: .info, text: "Cognify is still starting. Today shows your next step once it's ready.", systemImageName: "hourglass")
                finishButtons(startTitle: nil)
            case .needsTrack:
                OnboardingNote(meaning: .info, text: "The test needs your track first, so it knows which maths to look at.")
                HStack(spacing: 10) {
                    Button(action: actions.showTrackSetup) {
                        OnboardingForwardLabel(title: "Pick my track")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    Button("Later, from Today") { actions.finish(.today) }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                }
            case .graphNotReady(let message):
                OnboardingNote(meaning: .info, text: message, systemImageName: "hammer")
                finishButtons(startTitle: nil)
            case .readyToStart:
                testNoteCard
                finishButtons(startTitle: "Start the placement test")
            case .inProgress(_, let answeredCount):
                OnboardingNote(meaning: .info, text: "You've answered \(answeredCount) so far. Your answers are saved; you carry on from the next question.")
                finishButtons(startTitle: "Carry on with the test")
            case .alreadyPlaced:
                OnboardingNote(meaning: .correct, text: "You've taken your placement test. Today has your next session.")
                finishButtons(startTitle: nil)
            }
            if !state.progress.stepsToComeBackTo.isEmpty {
                Text("You skipped \(Self.listed(state.progress.stepsToComeBackTo.map(\.skippedName))). To try \(state.progress.stepsToComeBackTo.count == 1 ? "it" : "them"), choose Show the Welcome Tour Again from Cognify's menu bar icon.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var title: String {
        switch state.placement {
        case .alreadyPlaced: "You're all set"
        case .inProgress: "Your placement test"
        default: "Your placement test"
        }
    }

    private var subtitle: String {
        switch state.placement {
        case .readyToStart(let routeName), .inProgress(let routeName, _):
            "For \(routeName). It finds where your foundations break, so your first lesson starts at your real level, not your class's."
        case .alreadyPlaced(let routeName):
            "For \(routeName)."
        default:
            "It finds where your foundations break, so your first lesson starts at your real level, not your class's."
        }
    }

    private var testNoteCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 10) {
                CardTitleLine(title: "The placement test", systemImageName: "timer")
                Text("About 20–30 questions, 15–25 minutes")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                VStack(alignment: .leading, spacing: 6) {
                    noteLine("No marks, and no right or wrong while you take it: it only finds where to start.")
                    noteLine("I don't know is a real answer. A guess makes your starting point less accurate.")
                    noteLine("Pause any time with Esc. Your answers are saved.")
                }
            }
        }
    }

    private func noteLine(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "circle.fill")
                .font(.system(size: 4))
                .foregroundStyle(Palette.tertiaryText)
                .frame(width: 12)
                .accessibilityHidden(true)
            Text(text)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The test now (in the Cognify window), or the tour ends on Today.
    private func finishButtons(startTitle: String?) -> some View {
        HStack(spacing: 10) {
            if let startTitle {
                Button {
                    actions.finish(.placementTest)
                } label: {
                    OnboardingForwardLabel(title: startTitle)
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                .keyboardShortcut(.defaultAction)
                Button("Later, from Today") { actions.finish(.today) }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                    .help("Ends the tour. Today's first card starts the test when you're ready.")
            } else {
                Button {
                    actions.finish(.today)
                } label: {
                    Label("Finish and go to Today", systemImage: "checkmark")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                .keyboardShortcut(.defaultAction)
            }
        }
    }

    /// "a", "a and b", "a, b and c".
    static func listed(_ items: [String]) -> String {
        switch items.count {
        case 0: ""
        case 1: items[0]
        default: items.dropLast().joined(separator: ", ") + " and " + items[items.count - 1]
        }
    }
}
