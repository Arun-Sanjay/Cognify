//
//  CompanionCoordinator.swift
//  Cognify
//
//  The app's central state. Owns the Claude bridge, the chat list and the
//  active chat, the push-to-talk voice pipeline (hotkey → microphone →
//  Scribe → Claude → streaming TTS), screenshots (Claude's take_screenshot
//  requests and the fn+S queue), pointing, model selection and
//  permissions. The panel and the cursor overlay only observe it.
//
//  The talk key is fn (🌐) unless Settings says Right Option
//  (`pushToTalkKey`); every hint and notice names the chosen key. While it's
//  fn, `globeKeySystemAction` is macOS's own "Press 🌐 key to" setting, so
//  Settings and the island can ask for Do Nothing (`showsGlobeKeyNotice`).
//
//  Lessons (Phase 6): the bridge plays a prepared lesson unit itself, as a
//  "lesson turn" (turn_started with source "lesson"). It becomes the active
//  turn like a reply the user asked for and is spoken as a voice reply,
//  with its drawing, guide and pointing in step with the voice. Once its
//  audio has played out (or at once, without a voice) the app answers
//  lesson_turn_presented and the lesson moves on. Push-to-talk, a message,
//  or a lesson control cuts it off like any reply.
//
//  Glow (Cognify Phase 1, "ink and living light"): the coordinator drives the
//  screen-edge glow (EdgeGlowOverlayController) from its own state, so the
//  glow always means what Cognify is doing: listening, thinking (and
//  transcribing), speaking (following the voice's level), a steady low glow
//  while a drawing is open on the live screen, and a 300 ms Mint flash each
//  time a screenshot is taken for Claude. Settings → Companion → Screen-edge
//  glow turns all of it off (`screenEdgeGlowEnabled`). The island shows the
//  same states itself, plus two moments only it has (`islandStatusFlash`):
//  a voice-turn problem (3 s) and a spoken reply that played to its end.
//
//  Learning (docs/learning-protocol.md): `learning` holds the graph, the
//  student, placement, practice, reviews, Today and the active chat's tutor
//  session for every learning screen. The coordinator connects it to the
//  bridge, refreshes it when the bridge is ready, hands it the learning
//  events (a tutor card waits for its sentence to be spoken, like a point),
//  and sends its tutor turns as turns of the chat (`runTutorTurn`), so voice,
//  canvas and interruptions work as for a typed message.
//
//  Languages (Phase 7): Scribe is pinned to the student's explanation
//  language at each press, and replies are spoken by that language's voice:
//  the Kannada voice (ElevenLabsDialogueSpeechPlayer) for Kannada and
//  Kanglish, the English one otherwise. With no language chosen it's all
//  English, as before. See "The student's language".
//

import AppKit
import ApplicationServices
import AVFoundation
import Combine
import Foundation
import os

/// What the companion is doing for the current voice turn. Drives the
/// cursor overlay. Typed turns don't use it; they show in the panel only.
enum CompanionActivityState: Equatable {
    case idle
    /// Push-to-talk key held, microphone streaming to Scribe.
    case listening
    /// Key released, waiting for Scribe's final transcript.
    case transcribing
    /// Transcript sent, waiting for Claude's reply to start being spoken.
    case thinking
    /// The spoken reply is playing.
    case speaking
}

/// The live microphone and voice levels, published on their own so only the
/// views that draw them (VoiceBars, the edge glow) redraw with every buffer.
@MainActor
final class VoiceLevelMeter: ObservableObject {
    static let shared = VoiceLevelMeter()
    @Published var microphoneInputLevel: Float = 0
    @Published var speechOutputLevel: Float = 0
}

/// Where Claude's point_at sent the companion pointer.
struct CompanionPointerTarget: Equatable {
    let identifier = UUID()
    /// AppKit global coordinates (bottom-left origin).
    let globalPoint: CGPoint
    let displayFrame: CGRect
    let label: String
    /// Where the pointer already was when this point came (the previous
    /// target in the same reply), so it flies on from there instead of
    /// starting again from the mouse. Nil for a reply's first point.
    var previousGlobalPoint: CGPoint? = nil
}

/// A moment the island shows by itself once a voice turn is over (Cognify
/// Phase 1; the spec's "error" and "done" island states). Voice states
/// (listening, thinking, speaking) always win over it on screen.
enum IslandStatusFlash: Equatable {
    /// A voice turn went wrong: red tint, an icon, a few words, a shake; gone after 3 s.
    case problem(IslandProblem)
    /// A spoken reply played to its end: a check, then the wings fold away.
    /// The identifier makes each one new, so two in a row both show.
    case done(identifier: UUID)
}

/// A voice-turn problem as the island says it: a few words beside the notch
/// (`title`), and the whole sentence for the tooltip, the panel's error line
/// and the note by the cursor (`detail`).
struct IslandProblem: Equatable {
    let title: String
    let detail: String
    /// Each problem is new, so the same one twice shakes twice.
    let identifier = UUID()
}

/// How push-to-talk speech becomes text.
enum VoiceTranscriptionMode: String {
    /// Realtime Scribe streams while the key is held; transcript ~0.5 s after release.
    case fast
    /// Batch Scribe on the whole utterance after release (personal2's approach); ~1.2 s after release.
    case accurate
}

@MainActor
final class CompanionCoordinator: ObservableObject {
    // MARK: - Published State

    @Published private(set) var activityState: CompanionActivityState = .idle
    /// 0...1 microphone loudness while listening. Lives in VoiceLevelMeter,
    /// not here: it changes ~100 times a second, and publishing it on the
    /// coordinator redrew every view that observes the coordinator.
    var microphoneInputLevel: Float {
        get { VoiceLevelMeter.shared.microphoneInputLevel }
        set { VoiceLevelMeter.shared.microphoneInputLevel = newValue }
    }
    /// 0...1 loudness of the spoken reply as it plays (also in VoiceLevelMeter).
    var speechOutputLevel: Float {
        get { VoiceLevelMeter.shared.speechOutputLevel }
        set { VoiceLevelMeter.shared.speechOutputLevel = newValue }
    }
    /// Live transcript while the key is held.
    @Published private(set) var liveTranscriptText: String = ""

    @Published private(set) var claudeBridgeStatus: ClaudeBridgeStatus = .notStarted
    /// All chats, most recently updated first.
    @Published private(set) var chatSummaries: [CompanionChatSummary] = []
    @Published private(set) var activeChatSessionID: String? {
        didSet {
            if activeChatSessionID != oldValue { learning.activeChatDidChange(to: activeChatSessionID) }
        }
    }
    @Published private(set) var activeChatMessages: [CompanionChatMessage] = []
    /// Text of the reply currently streaming in. Empty when no reply is in progress.
    @Published private(set) var streamingReplyText: String = ""
    @Published private(set) var isReplyInProgress = false
    @Published private(set) var lastErrorMessage: String?
    /// A typed message that couldn't go (the chat changed while it was being
    /// sent): the composer puts it back in its field, so nothing typed is lost.
    @Published var unsentTypedMessage: String?
    /// Short message shown next to the cursor for a few seconds when a voice
    /// turn fails (the user is talking, not looking at the panel), or to
    /// confirm a screenshot-chord (fn+S) capture.
    @Published private(set) var overlayNoticeText: String?
    /// False for confirmations ("Screenshot queued"), true for problems.
    @Published private(set) var overlayNoticeIsProblem = true
    /// The island's own moment after a voice turn: a problem, or "done". Nil the rest of the time.
    @Published private(set) var islandStatusFlash: IslandStatusFlash?
    /// The light round the screen's edges (Settings → Companion → Screen-edge glow). On by default.
    @Published private(set) var screenEdgeGlowEnabled: Bool =
        UserDefaults.standard.object(forKey: CompanionCoordinator.screenEdgeGlowEnabledDefaultsKey) as? Bool ?? true
    /// Text-voice: typed messages go as if spoken, so the reply is a short
    /// spoken-style answer, read aloud (the composer's waveform button,
    /// Settings → Companion). Off by default.
    @Published private(set) var textVoiceModeEnabled: Bool =
        UserDefaults.standard.bool(forKey: CompanionCoordinator.textVoiceModeEnabledDefaultsKey)

    /// Screenshot-chord (fn+S) captures waiting to go with the next message.
    @Published private(set) var queuedManualScreenSets: [CapturedScreenSet] = []
    /// The active chat's screenshots by number (for the screenshot tags in the panel).
    @Published private(set) var activeChatScreenshotsByNumber: [Int: StoredScreenshot] = [:]
    @Published private(set) var activeChatScreenshotsFolderPath: String?
    /// The active chat's Quick Step Guide; nil when it has none. Only the
    /// active chat has one: switching chats retires the old chat's guide.
    @Published private(set) var activeChatGuide: QuickStepGuide? {
        didSet {
            // The floating guide belongs to its chat's guide: no guide, no panel.
            if activeChatGuide == nil, isGuideFloating { isGuideFloating = false }
            // Answers and the ask field belong to the guide they were about.
            if activeChatGuide?.id != oldValue?.id {
                guideStepAnswers = [:]
                guideQuestionStepID = nil
                guideQuestionSurface = nil
            }
        }
    }
    /// Answers to questions asked from the guide, by step ID, shown under their step
    /// (not saved: the chat keeps every answer).
    @Published private(set) var guideStepAnswers: [String: GuideStepAnswer] = [:]
    /// The step whose ask field is open. The next message (typed there, or
    /// spoken with the talk key or the field's mic) is about this step.
    @Published private(set) var guideQuestionStepID: String?
    /// Which guide card the ask field is in. Several cards can show at once
    /// (the window's inspector and the floating panel); the field shows only
    /// in the one it was opened from, so typing never goes to a hidden copy.
    @Published private(set) var guideQuestionSurface: QuickStepGuideCard.Style?
    /// Ask and edit fields open in any guide card. While one is, the
    /// expanded island stays open and Esc belongs to the field. Read by the
    /// island's 40 Hz mouse poll and its Esc monitor, so it needn't publish.
    private static var openGuideTextFieldCount = 0
    var isGuideTextFieldOpen: Bool { Self.openGuideTextFieldCount > 0 }
    /// Steps Claude just edited or added to an existing guide, lit for a few seconds.
    @Published private(set) var recentlyChangedGuideStepIDs: Set<String> = []
    /// The step whose target is being looked for on screen (the row shows it's searching).
    @Published private(set) var guideStepBeingLocatedID: String?
    /// Asks the island to open the chat (a long answer's Open button in the floating guide).
    let openChatRequests = PassthroughSubject<Void, Never>()
    /// The guide is out of the island, in its own panel over the user's app.
    @Published private(set) var isGuideFloating = false
    /// Set with isGuideFloating by a drag out of the island: the panel follows the mouse until it's released.
    private(set) var floatingGuideFollowsMouse = false
    /// Claude just made a new guide: the island opens by itself to show it (CompanionIslandController).
    let guideRevealRequests = PassthroughSubject<Void, Never>()
    /// Where point_at sent the pointer; nil when not pointing.
    @Published private(set) var pointerTarget: CompanionPointerTarget?
    @Published private(set) var screenshotNamingEnabled: Bool =
        UserDefaults.standard.object(forKey: CompanionCoordinator.screenshotNamingEnabledDefaultsKey) as? Bool ?? true
    /// The companion stays next to the cursor all the time (like Clicky), not
    /// only during a voice turn or while pointing. Off by default.
    @Published private(set) var companionAlwaysVisible: Bool =
        UserDefaults.standard.bool(forKey: CompanionCoordinator.companionAlwaysVisibleDefaultsKey)
    @Published private(set) var companionPointerColor: CompanionPointerColor =
        UserDefaults.standard.string(forKey: CompanionCoordinator.companionPointerColorDefaultsKey)
            .flatMap(CompanionPointerColor.init(rawValue:)) ?? .defaultColor
    /// The user is typing (macOS hides the mouse cursor then); cleared when the mouse moves.
    @Published private(set) var isCompanionHiddenWhileTyping = false

    // MARK: Talk key

    /// The key held to talk (Settings → Shortcuts): fn (🌐) unless the user
    /// picked Right Option. Every hint and notice names this key.
    @Published private(set) var pushToTalkKey: PushToTalkKey =
        UserDefaults.standard.string(forKey: CompanionCoordinator.pushToTalkKeyDefaultsKey)
            .flatMap(PushToTalkKey.init(rawValue:)) ?? .function
    /// macOS's own "Press 🌐 key to" setting, re-read when Settings or the
    /// island opens and when Cognify becomes active. Starts as Do Nothing so
    /// nothing warns before the first read.
    @Published private(set) var globeKeySystemAction: GlobeKeySystemAction = .doNothing
    /// fn is the talk key and macOS also acts on it (emoji, input source,
    /// dictation): Settings and the island ask for Do Nothing.
    var showsGlobeKeyNotice: Bool { pushToTalkKey == .function && globeKeySystemAction != .doNothing }

    // MARK: Canvas (Phase 5)

    /// The active chat's canvas, shared by the window pane, the island and the live layer.
    private(set) lazy var canvasSession = CanvasSession(claudeBridgeClient: claudeBridgeClient)
    /// Claude opened a board or screenshot canvas while the full window isn't on screen: the island shows it.
    let canvasRevealInIslandRequests = PassthroughSubject<Void, Never>()
    /// The full window is on screen (it shows the canvas beside the chat when it is).
    private(set) var isFullWindowVisible = false
    /// The live canvas's panels, for a screenshot that includes the user's drawing (set by the app delegate).
    var liveCanvasWindowNumbers: () -> [Int] = { [] }

    // MARK: Projects (Phase 6)

    /// Projects, their materials, lessons and prep jobs, and the active chat's
    /// lesson progress, for the window's sidebar and project page, the island and the lesson controls.
    private(set) lazy var projectsSession: ProjectsSession = {
        let projectsSession = ProjectsSession(claudeBridgeClient: claudeBridgeClient)
        // A chat moved in or out of a project comes back from the bridge like a chat_updated event.
        projectsSession.onChatSummaryChanged = { [weak self] changedChat in self?.handleBridgeEvent(.chatUpdated(changedChat)) }
        // Pause, next and the other controls silence the unit at the click.
        projectsSession.onLessonControlWillRun = { [weak self] action, sessionID in self?.lessonControlWillRun(action, inChat: sessionID) }
        return projectsSession
    }()

    /// Where "Send to Obsidian" writes canvases: the vault folder.
    @Published private(set) var obsidianVaultPath: String? =
        UserDefaults.standard.string(forKey: CompanionCoordinator.obsidianVaultPathDefaultsKey) ?? CompanionCoordinator.detectedObsidianVaultPath()

    @Published private(set) var hasMicrophonePermission = false
    @Published private(set) var hasAccessibilityPermission = false
    /// Needed only for screenshots; voice works without it.
    @Published private(set) var hasScreenRecordingPermission = false

    /// Microphones currently connected (refreshed when the panel opens and on each press).
    @Published private(set) var availableMicrophones: [AudioInputDevice] = []
    /// A device UID, or AudioInputDeviceCatalog.automaticSelectionIdentifier.
    @Published private(set) var selectedMicrophoneIdentifier: String =
        UserDefaults.standard.string(forKey: CompanionCoordinator.selectedMicrophoneDefaultsKey)
        ?? AudioInputDeviceCatalog.automaticSelectionIdentifier
    /// The microphone push-to-talk will actually record from right now.
    @Published private(set) var resolvedMicrophone: AudioInputDevice?

    @Published private(set) var voiceTranscriptionMode: VoiceTranscriptionMode =
        VoiceTranscriptionMode(rawValue: UserDefaults.standard.string(forKey: CompanionCoordinator.voiceTranscriptionModeDefaultsKey) ?? "")
        ?? .fast

    /// Claude Code model alias: "sonnet" (default), "opus" or "haiku".
    @Published private(set) var selectedModelAlias: String =
        UserDefaults.standard.string(forKey: CompanionCoordinator.selectedModelAliasDefaultsKey) ?? "sonnet"

    var allPermissionsGranted: Bool { hasMicrophonePermission && hasAccessibilityPermission && hasScreenRecordingPermission }

    var activeChatSummary: CompanionChatSummary? {
        chatSummaries.first { $0.sessionId == activeChatSessionID }
    }

    /// How many views currently show the active chat's conversation (expanded
    /// island, full app window). A reply that finishes while one is
    /// visible counts as read.
    private var visibleConversationViewCount = 0
    var isActiveChatOnScreen: Bool { visibleConversationViewCount > 0 }

    // MARK: - Components

    private let claudeBridgeClient = ClaudeBridgeClient()
    /// The learning state every learning screen reads (LearningController.swift).
    let learning = LearningController()
    private let pushToTalkShortcutMonitor = PushToTalkShortcutMonitor()
    private let pushToTalkAudioRecorder = PushToTalkAudioRecorder()
    private let voiceTurnLatencyRecorder = VoiceTurnLatencyRecorder()
    private let screenCaptureService = ScreenCaptureService()
    private let scribeTranscriber: ElevenLabsScribeTranscriber?
    private let batchTranscriber: ElevenLabsBatchTranscriber?
    /// The voice speaking replies now: `englishSpeechPlayer`, or
    /// `kannadaSpeechPlayer` for a student who chose Kannada or Kanglish
    /// (see "The student's language"). Only this one is ever speaking: the
    /// switch is made between replies. Nil when no ElevenLabs key/voice is
    /// configured; voice replies are then text-only.
    private var speechPlayer: (any SpokenReplySpeechPlayer)?
    /// Flash v2.5 on the multi-context socket: English, and Hindi and
    /// Hinglish too (Flash speaks Hindi; voice-and-speech.md §6).
    private let englishSpeechPlayer: ElevenLabsStreamingSpeechPlayer?
    /// eleven_v4_turbo over Text to Dialogue, for Kannada and Kanglish (Flash
    /// has no Kannada). Made the first time a reply needs it, because it runs
    /// an audio engine of its own; kept after that, so switching back is free.
    private var kannadaSpeechPlayer: ElevenLabsDialogueSpeechPlayer?
    /// The screen-edge glow. Its panels are made in start(), not here, so
    /// creating a coordinator draws nothing.
    private let edgeGlowOverlayController = EdgeGlowOverlayController()

    // MARK: - Private State

    private var currentScribeSession: ElevenLabsScribeSession?
    /// Accurate mode: the utterance's audio, collected while the key is held
    /// (appended from the recorder's processing queue, hence the lock).
    private let recordedUtteranceAudio = OSAllocatedUnfairLock(initialState: Data())
    /// This voice turn already fell back from an empty live transcript to one batch request (it's tried once).
    private var currentVoiceTurnTriedBatchFallback = false
    private var batchTranscriptionTask: Task<Void, Never>?
    /// Identifies the current push-to-talk turn, so a transcript that arrives
    /// late for an earlier, abandoned turn is ignored.
    private var currentVoiceTurnIdentifier = UUID()
    /// Display name of the microphone the current recording uses, for error messages.
    private var currentRecordingMicrophoneName = "the microphone"
    /// The language Scribe is pinned to for the current recording, chosen when the hold armed.
    private var currentRecordingTranscriptionLanguageCode = VoiceLanguageChoice.english.transcriptionLanguageCode
    /// The turn whose text is streaming into streamingReplyText. The app
    /// names each turn itself (send_message's turnId), so events from a reply
    /// it has already moved on from (superseded by a new message, cancelled
    /// by the hotkey) never match and are ignored.
    private var activeTurnID: String?
    /// Input mode of the turn most recently sent; decides whether its reply is spoken.
    private var activeTurnInputMode: CompanionTurnInputMode = .typed
    private var bridgeEventCancellable: AnyCancellable?
    private var canvasRevealCancellable: AnyCancellable?
    private var bridgeStatusCancellable: AnyCancellable?
    private var permissionPollingTimer: Timer?
    private var appDidBecomeActiveCancellable: AnyCancellable?
    /// Re-reads "Press 🌐 key to" for a while after Keyboard settings was opened from Cognify.
    private var globeKeySettingWatchTask: Task<Void, Never>?
    private var overlayNoticeClearTask: Task<Void, Never>?
    private var islandStatusFlashClearTask: Task<Void, Never>?
    /// Feeds the coordinator's state to the screen-edge glow.
    private var screenEdgeGlowCancellable: AnyCancellable?
    /// The voice's level for the speaking glow, smoothed: the player reports
    /// it about 23 times a second, and the raw value made the screen's edges
    /// flicker. Quick to rise, slow to fall, like the audio bars.
    private var smoothedSpeakingGlowLevel: Double = 0
    private var pointerTargetClearTask: Task<Void, Never>?
    /// Screenshots Claude took during the reply in progress, recorded on the reply.
    private var activeTurnTakenScreenshotNumbers: [Int] = []
    /// Canvases Claude drew on during the reply in progress (chips on the reply).
    private var activeTurnCanvasNumbers: [Int] = []
    private let typedCanvasPacer = CanvasActionPacer()
    /// The user cut the last spoken reply off: what they'd heard, for the next message.
    private var interruptedReplyHeardText: String?
    /// Keeps code blocks (a file Claude wrote) out of the spoken reply.
    private var spokenReplyTextFilter = SpokenReplyTextFilter()
    /// A guide made in a voice turn is read out three steps at a time (the
    /// user, 2026-10-18); a tap of the talk key (fn) asks for the next three.
    /// The guide being read, and how many of its steps have been asked for so far.
    private var spokenGuideID: String?
    private var spokenGuideStepCount = 0
    private var pushToTalkPressedAt: Date?
    /// Arms the hold once the talk key has been held alone a moment (see "Push-To-Talk").
    private var pushToTalkArmTask: Task<Void, Never>?
    /// The current hold has armed: the voice is paused and recording started (or a problem found).
    private var isPushToTalkHoldArmed = false
    /// Claude's voice stays paused while an armed hold lasts, a reply that starts speaking then too.
    private var isPushToTalkHoldPausingVoice = false
    /// The activity before the hold armed, back on screen if the hold was another shortcut.
    private var activityStateBeforePushToTalkHold: CompanionActivityState = .idle
    /// Why the armed hold couldn't record: shown only if it's let go as push-to-talk.
    private var pushToTalkHoldProblem: PushToTalkHoldProblem?
    /// This press stopped a reply (so a short press isn't also "next steps").
    private var currentPressInterruptedReply = false
    /// The reply in progress answers this step's question.
    private var answeringGuideStepID: String?
    /// The welcome tour's microphone step is listening (`beginVoiceRehearsal`):
    /// what the talk key hears goes here instead of to Claude.
    private var voiceRehearsalTranscriptHandler: ((String) -> Void)?
    /// The current voice turn is a rehearsal (it armed, or was let go, while
    /// one was on): its transcript is the tour's, or nobody's once the tour has
    /// moved on. Never Claude's.
    private var currentVoiceTurnIsRehearsal = false
    /// The turn that started the current guide: its steps arriving aren't "changes".
    private var guideCreatedDuringTurnID: String?
    private var changedStepHighlightClearTask: Task<Void, Never>?
    private var guideStepPointingTask: Task<Void, Never>?
    /// The step the pointer is on, so hovering it again doesn't search again.
    private var pointedGuideStepID: String?
    private static let changedStepHighlightNanoseconds: UInt64 = 4_000_000_000

    // MARK: Lesson turns (Phase 6)

    /// Where a lesson turn's unit is in its lesson. The unit's ID (for its
    /// message's label in the chat) is looked up from it once the lesson is loaded.
    private struct LessonTurnUnitPosition {
        let projectID: String
        let lessonID: String
        let unitIndex: Int
    }

    /// A lesson turn whose text has all arrived while its voice still plays.
    private struct LessonTurnAwaitingPlayback {
        let sessionID: String
        let turnID: String
        /// The speech player's reply that speaks it: lesson_turn_presented goes when this one has played out.
        let speechReplyID: String
    }

    /// The active turn is a lesson unit the bridge is playing (turn_started
    /// with source "lesson"), not Claude's reply to a message. It's spoken
    /// like a voice reply, though nobody spoke.
    private var activeTurnIsLesson = false
    /// The bridge has started the active turn. A message's turn is named here
    /// before the bridge starts it; a lesson unit that starts in between was
    /// sent before the message got there, and the message cuts it off.
    private var hasActiveTurnStarted = false
    /// The unit the active lesson turn presents.
    private var activeLessonTurnUnit: LessonTurnUnitPosition?
    /// The speech player's ID for the active turn's spoken reply.
    private var activeTurnSpeechReplyID: String?
    /// A lesson turn whose text is done and whose voice is still going:
    /// lesson_turn_presented goes once it has played out.
    private var lessonTurnAwaitingPlayback: LessonTurnAwaitingPlayback?
    /// A lesson turn that started while the reply before it was still being
    /// spoken. The bridge moves the lesson on as soon as Claude's text ends
    /// ("That's it!" with [[lesson:passed]]), seconds before Claude's voice
    /// does. The unit's speech, and the drawing and pointing timed by it,
    /// wait here in order until that reply has played out, so neither is cut off.
    private var lessonSpeechWaitingForPreviousReply: [() -> Void]?
    /// A lesson unit started in the bridge and wasn't played here (the user
    /// was talking, or a message of theirs was on its way). Their next
    /// message cuts it off, and nothing of it was heard: the message says so,
    /// rather than carrying what was heard of an earlier reply, which the
    /// bridge would take as a position in this unit.
    private var lessonTurnStartedUnheard = false

    /// Tutor cards (practice_item) from the reply being spoken, each waiting
    /// for its sentence in the voice. The voice's cue for one is dropped if it
    /// stops first, so whatever is still here then is shown at once
    /// (`stopSpeakingImmediately`; see `handleLearningEvent`).
    private var tutorCardsWaitingForVoice = VoiceTimedDeliveries<LearningBridgeEvent>()

    private static let selectedModelAliasDefaultsKey = "selectedModelAlias"
    private static let voiceTranscriptionModeDefaultsKey = "voiceTranscriptionMode"
    private static let selectedMicrophoneDefaultsKey = "selectedMicrophoneIdentifier"
    private static let activeChatSessionIDDefaultsKey = "activeChatSessionID"
    private static let screenshotNamingEnabledDefaultsKey = "screenshotNamingEnabled"
    private static let companionAlwaysVisibleDefaultsKey = "companionAlwaysVisible"
    private static let companionPointerColorDefaultsKey = "companionPointerColor"
    private static let pushToTalkKeyDefaultsKey = "pushToTalkKey"
    private static let obsidianVaultPathDefaultsKey = "obsidianVaultPath"
    private static let screenEdgeGlowEnabledDefaultsKey = "screenEdgeGlowEnabled"
    private static let textVoiceModeEnabledDefaultsKey = "textVoiceModeEnabled"
    /// How long the island shows a voice-turn problem (spec: auto-dismiss after 3 s).
    private static let islandProblemFlashNanoseconds: UInt64 = 3_000_000_000
    /// How long the island's check shows after a spoken reply, before the wings fold.
    private static let islandDoneFlashNanoseconds: UInt64 = 1_200_000_000
    /// How long the pointer stays on its target after point_at, at least; it
    /// also stays while the voice is still speaking (and briefly after).
    private static let pointerDisplayNanoseconds: UInt64 = 8_000_000_000
    private static let pointerLingerAfterSpeechNanoseconds: UInt64 = 2_000_000_000
    /// Steps read out per spoken reply.
    static let spokenGuideStepsPerReply = 3
    /// Longer answers (or any with code) stay in the chat; the guide says "Answered in the chat".
    static let guideAnswerMaximumCharacters = 280
    /// A press of the talk key shorter than this is a tap: "next steps", not talking.
    private static let pushToTalkTapMaximumSeconds: TimeInterval = 0.45
    /// Shorter than this, a press can't hold speech (Scribe needs 0.3 s of audio): it's only a tap.
    private static let pushToTalkShortestUtteranceSeconds: TimeInterval = 0.3
    /// The talk key held alone this long arms the hold (pauses the voice,
    /// starts the microphone). fn+arrow (Page Up and friends), fn+Delete and
    /// the F-keys almost always meet their second key sooner, so they cost
    /// nothing; any that come later are still undone (see "Push-To-Talk").
    private static let pushToTalkArmDelayNanoseconds: UInt64 = 150_000_000

    init() {
        let localConfiguration = CognifyLocalConfiguration.shared
        let elevenLabsAPIKey = localConfiguration.elevenLabsAPIKey ?? ""
        let elevenLabsVoiceID = localConfiguration.elevenLabsVoiceID ?? ""
        // Both transcribers are pinned to the student's language at each press
        // (English until they choose another): with noisy audio, Scribe's
        // automatic language detection drifted into other languages.
        scribeTranscriber = elevenLabsAPIKey.isEmpty ? nil : ElevenLabsScribeTranscriber(elevenLabsAPIKey: elevenLabsAPIKey)
        batchTranscriber = elevenLabsAPIKey.isEmpty ? nil : ElevenLabsBatchTranscriber(elevenLabsAPIKey: elevenLabsAPIKey)
        englishSpeechPlayer = (elevenLabsAPIKey.isEmpty || elevenLabsVoiceID.isEmpty)
            ? nil
            : ElevenLabsStreamingSpeechPlayer(elevenLabsAPIKey: elevenLabsAPIKey, elevenLabsVoiceID: elevenLabsVoiceID)
        speechPlayer = englishSpeechPlayer
        learning.connect(bridge: claudeBridgeClient)
        learning.tutorTurnRunner = { [weak self] tutorTurnAction in self?.runTutorTurn(tutorTurnAction) }
        learning.openTutorChat = { [weak self] tutorChat in await self?.openTutorChat(tutorChat) }
    }

    // MARK: - Lifecycle

    func start() {
        // Before refreshPermissions, which starts the shortcut tap.
        pushToTalkShortcutMonitor.pushToTalkKey = pushToTalkKey
        refreshGlobeKeySystemAction()
        // Back from System Settings (the usual way to change "Press 🌐 key
        // to"): the notices update without reopening anything.
        appDidBecomeActiveCancellable = NotificationCenter.default
            .publisher(for: NSApplication.didBecomeActiveNotification)
            .sink { [weak self] _ in self?.refreshGlobeKeySystemAction() }
        refreshPermissions()
        refreshMicrophones()
        startPermissionPollingUntilGranted()

        ScreenCaptureService.clearStagingDirectory()
        pushToTalkShortcutMonitor.onShortcutTransition = { [weak self] shortcutTransition in
            switch shortcutTransition {
            case .pressed: self?.handlePushToTalkPressed()
            case .released: self?.handlePushToTalkReleased()
            case .screenshotChordPressed: self?.handleScreenshotChordPressed()
            case .releasedAfterScreenshotChord: break
            case .quickTextChordPressed:
                self?.abandonPushToTalkHold()
                if let self { QuickTextPanelController.shared.toggle(companionCoordinator: self) }
            case .otherKeyPressedDuringHold: self?.handleOtherShortcutDuringHold()
            case .releasedAfterOtherShortcut: break
            }
        }
        if let englishSpeechPlayer { bindCallbacks(of: englishSpeechPlayer) }
        startClaudeBridge()
        // Claude opened a drawing: the full window shows it if it's on screen, the island otherwise.
        canvasRevealCancellable = canvasSession.revealRequests
            .sink { [weak self] _ in
                guard let self, !self.isFullWindowVisible else { return }
                self.canvasRevealInIslandRequests.send()
            }
        startScreenEdgeGlow()
    }

    func stop() {
        screenEdgeGlowCancellable = nil
        edgeGlowOverlayController.stop()
        pushToTalkShortcutMonitor.stop()
        pushToTalkArmTask?.cancel()
        pushToTalkAudioRecorder.stopRecording()
        currentScribeSession?.cancel()
        batchTranscriptionTask?.cancel()
        stopSpeakingImmediately()
        claudeBridgeClient.stop()
        permissionPollingTimer?.invalidate()
        globeKeySettingWatchTask?.cancel()
    }

    // MARK: - Permissions

    func refreshPermissions() {
        hasMicrophonePermission = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        hasAccessibilityPermission = AXIsProcessTrusted()
        hasScreenRecordingPermission = ScreenCaptureService.hasScreenRecordingPermission
        if hasAccessibilityPermission && !pushToTalkShortcutMonitor.isRunning {
            pushToTalkShortcutMonitor.start()
        }
    }

    func requestMicrophonePermission() {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                Task { @MainActor in self?.refreshPermissions() }
            }
        default:
            openSystemSettingsPrivacyPane("Privacy_Microphone")
        }
    }

    func requestAccessibilityPermission() {
        // Shows the system prompt the first time; afterwards it only opens Settings.
        let promptOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        if !AXIsProcessTrustedWithOptions(promptOptions) {
            openSystemSettingsPrivacyPane("Privacy_Accessibility")
        }
    }

    func requestScreenRecordingPermission() {
        ScreenCaptureService.requestScreenRecordingPermission()
    }

    private func openSystemSettingsPrivacyPane(_ privacyPaneAnchor: String) {
        if let settingsURL = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(privacyPaneAnchor)") {
            NSWorkspace.shared.open(settingsURL)
        }
    }

    /// Permissions are granted in System Settings, outside the app, so poll
    /// until both are on; the panel updates live and the hotkey starts working.
    private func startPermissionPollingUntilGranted() {
        permissionPollingTimer?.invalidate()
        permissionPollingTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] pollingTimer in
            Task { @MainActor [weak self] in
                guard let self else { return pollingTimer.invalidate() }
                self.refreshPermissions()
                if self.allPermissionsGranted { pollingTimer.invalidate() }
            }
        }
    }

    // MARK: - Microphone

    func refreshMicrophones() {
        availableMicrophones = AudioInputDeviceCatalog.allInputDevices()
        resolvedMicrophone = AudioInputDeviceCatalog.resolveRecordingDevice(
            preferredDeviceUniqueIdentifier: selectedMicrophoneIdentifier
        )
    }

    func selectMicrophone(_ microphoneIdentifier: String) {
        selectedMicrophoneIdentifier = microphoneIdentifier
        UserDefaults.standard.set(microphoneIdentifier, forKey: Self.selectedMicrophoneDefaultsKey)
        refreshMicrophones()
    }

    // MARK: - Talk Key

    /// Settings → Shortcuts. Applies from the next press, live: the tap reads
    /// the key at each press (a hold already in progress ends on its own key).
    func selectPushToTalkKey(_ newPushToTalkKey: PushToTalkKey) {
        guard newPushToTalkKey != pushToTalkKey else { return }
        pushToTalkKey = newPushToTalkKey
        UserDefaults.standard.set(newPushToTalkKey.rawValue, forKey: Self.pushToTalkKeyDefaultsKey)
        pushToTalkShortcutMonitor.pushToTalkKey = newPushToTalkKey
        CognifyDebugLog.write("⌨️ Talk key is now \(newPushToTalkKey.nameInText)")
    }

    /// Reads macOS's "Press 🌐 key to" (read-only; a CFPreferences read, cheap
    /// enough for every time Settings or the island opens).
    func refreshGlobeKeySystemAction() {
        let currentGlobeKeySystemAction = GlobeKeySystemAction.readFromSystemSettings()
        guard currentGlobeKeySystemAction != globeKeySystemAction else { return }
        globeKeySystemAction = currentGlobeKeySystemAction
    }

    /// The notice's button: System Settings → Keyboard, where "Press 🌐 key
    /// to" is. The setting is re-read every 1.5 s for three minutes (or until
    /// it's Do Nothing), so the notice goes away while System Settings is
    /// still in front: the island never makes Cognify active.
    func openKeyboardSettingsForGlobeKey() {
        if let keyboardSettingsURL = URL(string: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension") {
            NSWorkspace.shared.open(keyboardSettingsURL)
        }
        globeKeySettingWatchTask?.cancel()
        globeKeySettingWatchTask = Task { [weak self] in
            for _ in 0..<120 {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                guard !Task.isCancelled, let self else { return }
                self.refreshGlobeKeySystemAction()
                if self.globeKeySystemAction == .doNothing { return }
            }
        }
    }

    // MARK: - Transcription Mode

    func selectVoiceTranscriptionMode(_ newMode: VoiceTranscriptionMode) {
        voiceTranscriptionMode = newMode
        UserDefaults.standard.set(newMode.rawValue, forKey: Self.voiceTranscriptionModeDefaultsKey)
    }

    // MARK: - Model

    func selectModel(_ modelAlias: String) {
        selectedModelAlias = modelAlias
        UserDefaults.standard.set(modelAlias, forKey: Self.selectedModelAliasDefaultsKey)
        Task {
            do {
                try await claudeBridgeClient.setModel(modelAlias: modelAlias)
            } catch {
                lastErrorMessage = "Could not switch model: \(error.localizedDescription)"
            }
        }
    }

    // MARK: - Sign-in per chat

    /// How the active chat's Claude signs in, for the Terminal | API switch at
    /// the top of a chat: "subscription" (the terminal login) or "api_key"
    /// (.env's key). Nil until the bridge has said. Both get the same instructions.
    @Published private(set) var activeChatSignIn: String?

    /// Asks the bridge for the active chat's sign-in (when the chat on screen changes).
    func refreshActiveChatSignIn() async {
        guard let sessionID = activeChatSessionID else { activeChatSignIn = nil; return }
        let mode = try? await claudeBridgeClient.chatSignIn(sessionID: sessionID)
        if activeChatSessionID == sessionID { activeChatSignIn = mode }
    }

    /// Switches the active chat's sign-in; its session starts again with it, resuming the conversation.
    func setActiveChatSignIn(_ mode: String) {
        guard let sessionID = activeChatSessionID else { return }
        activeChatSignIn = mode
        Task {
            do {
                let confirmedMode = try await claudeBridgeClient.setChatSignIn(sessionID: sessionID, mode: mode)
                if activeChatSessionID == sessionID { activeChatSignIn = confirmedMode }
            } catch {
                lastErrorMessage = "Could not switch how Claude signs in: \(error.localizedDescription)"
                await refreshActiveChatSignIn()
            }
        }
    }

    // MARK: - Push-To-Talk
    //
    // fn, the talk key, is also half of the Mac's own chords: fn+arrow is Page
    // Up and friends, then fn+Delete, the F-keys, and fn+F11 the volume. So a
    // press does nothing at first. Held alone for a moment
    // (`pushToTalkArmDelayNanoseconds`), the hold arms: Claude's voice pauses,
    // a voice turn still being transcribed gives way to this one, and the
    // microphone, Scribe and the TTS socket start. Only a clean release (no
    // other key during the hold) makes it push-to-talk for sure. Then the
    // reply stops, the pointer and the error line clear, and any problem found
    // at arming (no microphone access, no ElevenLabs key) is shown. Another key
    // before that makes the hold the other shortcut's. Before arming, nothing
    // had happened. After it, the voice carries on and the recording is
    // dropped; the reply, the pointer and the error line are as they were.

    /// Why an armed hold couldn't record, said if it's let go as push-to-talk.
    private enum PushToTalkHoldProblem {
        case microphoneAccessNeeded
        case elevenLabsKeyMissing
        case noMicrophone
        case recordingFailed(String)
    }

    /// The talk key went down alone. `armsAtOnce`: the guide's hold-to-talk
    /// mic, which can't be half of a chord, starts recording straight away.
    private func handlePushToTalkPressed(armsAtOnce: Bool = false) {
        pushToTalkArmTask?.cancel()
        pushToTalkArmTask = nil
        pushToTalkPressedAt = Date()
        isPushToTalkHoldArmed = false
        pushToTalkHoldProblem = nil
        currentPressInterruptedReply = false
        if armsAtOnce { return armPushToTalkHold() }
        pushToTalkArmTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.pushToTalkArmDelayNanoseconds)
            guard !Task.isCancelled else { return }
            self?.armPushToTalkHold()
        }
    }

    /// Held alone long enough that it isn't fn+arrow typed at speed: the voice
    /// pauses until the release decides, and recording starts. Problems wait
    /// for the release too: this can still turn out to be another shortcut.
    private func armPushToTalkHold() {
        pushToTalkArmTask = nil
        isPushToTalkHoldArmed = true
        // A voice turn still being transcribed gives way to this one.
        batchTranscriptionTask?.cancel()
        dropVoiceTurn()
        // Decided here for the whole hold, problems included (see handlePushToTalkReleased).
        currentVoiceTurnIsRehearsal = voiceRehearsalTranscriptHandler != nil
        activityStateBeforePushToTalkHold = activityState
        isPushToTalkHoldPausingVoice = true
        speechPlayer?.pauseForPossibleInterrupt()

        guard hasMicrophonePermission else {
            pushToTalkHoldProblem = .microphoneAccessNeeded
            return
        }
        guard let scribeTranscriber, batchTranscriber != nil else {
            pushToTalkHoldProblem = .elevenLabsKeyMissing
            return
        }

        // Re-resolve on every hold: headsets connect and disconnect between turns.
        refreshMicrophones()
        guard let recordingMicrophone = resolvedMicrophone else {
            pushToTalkHoldProblem = .noMicrophone
            return
        }
        currentRecordingMicrophoneName = recordingMicrophone.displayName

        let voiceTurnIdentifier = UUID()
        currentVoiceTurnIdentifier = voiceTurnIdentifier
        let transcriptionMode = voiceTranscriptionMode
        let languageChoice = voiceLanguageChoice
        currentRecordingTranscriptionLanguageCode = languageChoice.transcriptionLanguageCode
        CognifyDebugLog.write("⌨️ Push-to-talk armed\(currentVoiceTurnIsRehearsal ? " (the welcome tour's rehearsal: nothing goes to Claude)" : ""); microphone: \(currentRecordingMicrophoneName); transcription: \(transcriptionMode.rawValue); \(languageChoice.logDescription)")

        // Open and warm the voice for the student's language while they're
        // still talking (the switch itself waits if a reply is still speaking).
        // A rehearsal gets no reply, so no voice is opened for one.
        if !currentVoiceTurnIsRehearsal {
            chooseSpeechPlayerForStudentsLanguage(replacingReplyStillSpeaking: false)?.prepareForReply()
        }
        liveTranscriptText = ""

        // Fast mode streams to realtime Scribe while the key is held.
        let realtimeScribeSession: ElevenLabsScribeSession? = transcriptionMode == .fast
            ? scribeTranscriber.startSession(
                languageCode: languageChoice.transcriptionLanguageCode,
                onTranscriptUpdate: { [weak self] transcriptText in
                    Task { @MainActor [weak self] in
                        guard let self, self.currentVoiceTurnIdentifier == voiceTurnIdentifier,
                              self.activityState == .listening || self.activityState == .transcribing else { return }
                        self.liveTranscriptText = ScribeTranscriptCleanup.removingAudioEventTags(from: transcriptText)
                    }
                },
                onFinalTranscript: { [weak self] finalTranscriptText in
                    Task { @MainActor [weak self] in
                        self?.handleFinalTranscript(finalTranscriptText, forVoiceTurn: voiceTurnIdentifier)
                    }
                },
                onError: { [weak self] transcriptionError in
                    Task { @MainActor [weak self] in
                        self?.handleTranscriptionError(transcriptionError, forVoiceTurn: voiceTurnIdentifier)
                    }
                }
            )
            : nil
        currentScribeSession = realtimeScribeSession

        // The whole utterance is kept in both modes: Accurate sends it in one
        // batch request on release, and Fast falls back to that request when the
        // live transcript comes back empty (a slow network: the live socket
        // answered nothing within its wait).
        let recordedUtteranceAudio = recordedUtteranceAudio
        recordedUtteranceAudio.withLock { $0.removeAll(keepingCapacity: true) }
        let collectsWholeUtterance = true

        do {
            try pushToTalkAudioRecorder.startRecording(
                inputDevice: recordingMicrophone,
                onPCM16AudioChunk: { pcm16AudioChunk in
                    realtimeScribeSession?.appendPCM16Audio(pcm16AudioChunk)
                    if collectsWholeUtterance {
                        recordedUtteranceAudio.withLock { $0.append(pcm16AudioChunk) }
                    }
                },
                onInputLevel: { inputLevel in
                    Task { @MainActor in VoiceLevelMeter.shared.microphoneInputLevel = inputLevel }
                }
            )
            activityState = .listening
        } catch {
            realtimeScribeSession?.cancel()
            currentScribeSession = nil
            CognifyDebugLog.write("⚠️ Push-to-talk recording didn't start: \(error.localizedDescription)")
            pushToTalkHoldProblem = .recordingFailed(error.localizedDescription)
        }
    }

    /// The talk key came up with no other key pressed during the hold: push-to-talk.
    private func handlePushToTalkReleased() {
        let pressDuration = pushToTalkPressedAt.map { Date().timeIntervalSince($0) } ?? .infinity
        let isShortPress = pressDuration < Self.pushToTalkTapMaximumSeconds
        let holdHadArmed = isPushToTalkHoldArmed
        pushToTalkArmTask?.cancel()
        pushToTalkArmTask = nil
        isPushToTalkHoldArmed = false
        isPushToTalkHoldPausingVoice = false
        let holdProblem = pushToTalkHoldProblem
        pushToTalkHoldProblem = nil
        // The welcome tour's microphone test (beginVoiceRehearsal), or a hold
        // that armed while it was on: what's heard is the tour's, and the
        // press stops nothing.
        let isRehearsal = voiceRehearsalTranscriptHandler != nil || (holdHadArmed && currentVoiceTurnIsRehearsal)
        if isRehearsal { currentVoiceTurnIsRehearsal = true }

        // Push-to-talk for sure now, so what a press stands for happens. A tap
        // too quick to arm still stops a voice turn being transcribed.
        if !holdHadArmed {
            batchTranscriptionTask?.cancel()
            dropVoiceTurn()
        }
        lastErrorMessage = nil
        overlayNoticeText = nil
        clearIslandStatusFlash()
        if isRehearsal {
            // A rehearsal cuts nothing off: a voice paused since the hold
            // armed carries on, and the pointer stays where it is.
            speechPlayer?.resumeAfterPossibleInterrupt()
        } else if isReplyInProgress || speechPlayer?.isSpeaking == true {
            // A tap stops the reply, and so does talking over it. (Its voice
            // has been paused since the hold armed.)
            commitReplyInterrupt()
        } else {
            clearPointerTarget()
        }

        guard activityState == .listening else {
            // Nothing was recorded: let go before arming, or arming found a problem.
            if isShortPress {
                if currentPressInterruptedReply {
                    CognifyDebugLog.write("⌨️ Tap stopped the reply")
                } else if !isRehearsal, hasMoreGuideStepsToSpeak, guideQuestionStepID == nil {
                    CognifyDebugLog.write("⌨️ Push-to-talk tapped: next guide steps")
                    speakNextGuideSteps()
                }
            } else if let holdProblem {
                reportPushToTalkHoldProblem(holdProblem)
            }
            return
        }
        let recordingStatistics = pushToTalkAudioRecorder.stopRecording()
        microphoneInputLevel = 0
        CognifyDebugLog.write("⌨️ Push-to-talk released after \(Int(pressDuration * 1000)) ms; \(recordingStatistics.receivedAudioBufferCount) audio buffers, peak level \(String(format: "%.3f", recordingStatistics.peakInputLevel)), capture restarts \(recordingStatistics.captureRestartCount), failed renders \(recordingStatistics.failedRenderCount), average level \(String(format: "%.1f", recordingStatistics.averageFilteredLevelDecibels)) dBFS (quiet room ≈ −55)")

        // A tap while Claude was replying: it stopped the reply, and that's all.
        if isShortPress, currentPressInterruptedReply {
            CognifyDebugLog.write("⌨️ Tap stopped the reply")
            dropVoiceTurn()
            return
        }
        // A tap while a spoken guide has more steps: read the next ones.
        if isShortPress, !isRehearsal, hasMoreGuideStepsToSpeak, guideQuestionStepID == nil {
            CognifyDebugLog.write("⌨️ Push-to-talk tapped: next guide steps")
            dropVoiceTurn()
            speakNextGuideSteps()
            return
        }
        // Too short to hold a word: a tap, with nothing to do. (These used
        // to report "the microphone is silent": a tap has no audio yet.)
        if pressDuration < Self.pushToTalkShortestUtteranceSeconds {
            dropVoiceTurn()
            return
        }

        // Explain a dead or silent microphone instead of waiting on Scribe for
        // nothing; a short press without sound was just a tap.
        if recordingStatistics.receivedAudioBufferCount == 0 {
            if isShortPress { return dropVoiceTurn() }
            abandonVoiceTurn(problemDescription: "No audio came from \(currentRecordingMicrophoneName). Pick another microphone in Settings.", islandTitle: "No audio")
            return
        }
        if recordingStatistics.peakInputLevel < 0.002 {
            if isShortPress { return dropVoiceTurn() }
            abandonVoiceTurn(problemDescription: "\(currentRecordingMicrophoneName) is silent. Check it isn't muted, or pick another microphone in Settings.", islandTitle: "Mic is silent")
            return
        }

        // A rehearsal gets no reply: nothing to time.
        if !isRehearsal { voiceTurnLatencyRecorder.recordKeyReleased(modelAlias: selectedModelAlias) }
        activityState = .transcribing
        currentVoiceTurnTriedBatchFallback = false

        switch voiceTranscriptionMode {
        case .fast:
            currentScribeSession?.requestFinalTranscript()
        case .accurate:
            transcribeRecordedUtteranceInBatch()
        }
    }

    /// A hold that couldn't record was let go as push-to-talk: say why. Never
    /// opens System Settings from the talk key (Settings → Permissions does);
    /// the system's own microphone prompt shows once, the first time.
    private func reportPushToTalkHoldProblem(_ holdProblem: PushToTalkHoldProblem) {
        switch holdProblem {
        case .microphoneAccessNeeded:
            if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
                requestMicrophonePermission()
                reportVoiceProblem("Cognify needs microphone access. Allow it, then hold \(pushToTalkKey.nameInText) again.", islandTitle: "No mic access")
            } else {
                reportVoiceProblem("Cognify needs microphone access. Grant it in Settings → Permissions, then hold \(pushToTalkKey.nameInText) again.", islandTitle: "No mic access")
            }
        case .elevenLabsKeyMissing:
            reportVoiceProblem("Add elevenLabsAPIKey to cognify.local.json to talk to Cognify.", islandTitle: "No voice key")
        case .noMicrophone:
            reportVoiceProblem("No microphone found. Connect one and try again.", islandTitle: "No microphone")
        case .recordingFailed(let failureDescription):
            reportVoiceProblem(failureDescription, islandTitle: "Mic didn't start")
        }
    }

    // MARK: The welcome tour's rehearsal

    /// The welcome tour's microphone step: until `endVoiceRehearsal`, the
    /// talk key works as always (hold to talk, Scribe in the student's
    /// language, the island's listening and transcribing), but what's heard
    /// goes to `onTranscript` instead of Claude, empty when nothing was heard.
    /// The activity then returns to idle. A rehearsal press stops nothing: it
    /// doesn't cut a reply off (a voice paused while the key was held carries
    /// on), clear the pointer, or count as a tap for a spoken guide's next
    /// steps. What isn't a transcript shows as for any press: a press too
    /// short to hold a word ends quietly, and a silent or missing microphone,
    /// a missing key or a failed transcription are the usual problems
    /// (`lastErrorMessage`, `islandStatusFlash`).
    func beginVoiceRehearsal(onTranscript: @escaping (String) -> Void) {
        voiceRehearsalTranscriptHandler = onTranscript
        CognifyDebugLog.write("⌨️ The welcome tour's voice rehearsal is on: the talk key's words go to the tour")
    }

    /// The tour has moved on: the talk key talks to Claude again. A rehearsal
    /// still being transcribed is dropped (it never becomes a message); a hold
    /// that armed during the rehearsal and is let go later is dropped too.
    func endVoiceRehearsal() {
        guard voiceRehearsalTranscriptHandler != nil else { return }
        voiceRehearsalTranscriptHandler = nil
        if currentVoiceTurnIsRehearsal, activityState == .transcribing {
            batchTranscriptionTask?.cancel()
            dropVoiceTurn()
        }
        CognifyDebugLog.write("⌨️ The welcome tour's voice rehearsal is over")
    }

    var isVoiceRehearsalOn: Bool { voiceRehearsalTranscriptHandler != nil }

    // MARK: Interrupting a reply with the hotkey

    /// It was push-to-talk (held, or tapped): stop the reply for good.
    private func commitReplyInterrupt() {
        currentPressInterruptedReply = true
        rememberHeardTextIfSpeaking()
        clearPointerTarget()
        cancelActiveReplyIfAny()
    }

    /// A spoken reply is being cut off: keep what the user heard of it, so the
    /// next message tells Claude where it stopped (it offers to carry on).
    private func rememberHeardTextIfSpeaking() {
        // A lesson unit still waiting for the reply before it to be spoken:
        // none of it was heard (what plays is that earlier reply). The bridge
        // takes this text as how far into the unit they got.
        if lessonSpeechWaitingForPreviousReply != nil {
            interruptedReplyHeardText = ""
            return
        }
        guard isReplyInProgress || speechPlayer?.isSpeaking == true,
              activeTurnInputMode == .voice, let speechPlayer, speechPlayer.isSpeaking else { return }
        interruptedReplyHeardText = speechPlayer.heardTextOfCurrentReply
    }

    /// The hold was the screenshot chord (fn+S) or another app's shortcut,
    /// not push-to-talk: whatever arming did is undone, and nothing else
    /// changes. The reply carries on, the pointer and the error line stay.
    private func abandonPushToTalkHold() {
        pushToTalkArmTask?.cancel()
        pushToTalkArmTask = nil
        pushToTalkHoldProblem = nil
        // Not armed yet: nothing had happened.
        guard isPushToTalkHoldArmed else { return }
        isPushToTalkHoldArmed = false
        if activityState == .listening {
            pushToTalkAudioRecorder.stopRecording()
            microphoneInputLevel = 0
            dropVoiceTurn()
            // A reply still going shows as it did (dropVoiceTurn left "idle").
            let wasShowingReply = activityStateBeforePushToTalkHold == .thinking || activityStateBeforePushToTalkHold == .speaking
            if wasShowingReply, isReplyInProgress || speechPlayer?.isSpeaking == true {
                activityState = activityStateBeforePushToTalkHold
            }
        }
        // After the state above: the reply's first audio moves "thinking" on to "speaking".
        isPushToTalkHoldPausingVoice = false
        speechPlayer?.resumeAfterPossibleInterrupt()
    }

    /// The talk key plus another key (fn+arrow, fn+Shift+A, fn+F11…): that shortcut, not push-to-talk.
    private func handleOtherShortcutDuringHold() {
        abandonPushToTalkHold()
    }

    /// Accurate mode: send the whole utterance to batch Scribe in one request.
    private func transcribeRecordedUtteranceInBatch() {
        guard let batchTranscriber else { return }
        let utteranceAudio = recordedUtteranceAudio.withLock { $0 }
        let voiceTurnIdentifier = currentVoiceTurnIdentifier
        let transcriptionLanguageCode = currentRecordingTranscriptionLanguageCode
        let requestStartedAt = Date()
        batchTranscriptionTask = Task { [weak self] in
            do {
                let transcriptText = try await batchTranscriber.transcribe(pcm16Audio: utteranceAudio, languageCode: transcriptionLanguageCode)
                CognifyDebugLog.write("📝 Batch Scribe (\(ElevenLabsBatchTranscriber.modelID), \(transcriptionLanguageCode)) transcript in \(Int(Date().timeIntervalSince(requestStartedAt) * 1000)) ms for \(String(format: "%.1f", Double(utteranceAudio.count) / 32_000)) s of audio: \"\(transcriptText.prefix(80))\"")
                self?.handleFinalTranscript(transcriptText, forVoiceTurn: voiceTurnIdentifier)
            } catch {
                guard !Task.isCancelled else { return }
                self?.handleTranscriptionError(error, forVoiceTurn: voiceTurnIdentifier)
            }
        }
    }

    private func abandonVoiceTurn(problemDescription: String, islandTitle: String) {
        dropVoiceTurn()
        reportVoiceProblem(problemDescription, islandTitle: islandTitle)
    }

    /// Ends the current push-to-talk turn without sending anything or saying why.
    private func dropVoiceTurn() {
        currentScribeSession?.cancel()
        currentScribeSession = nil
        currentVoiceTurnIdentifier = UUID()
        liveTranscriptText = ""
        if activityState == .listening || activityState == .transcribing { activityState = .idle }
        voiceTurnLatencyRecorder.discardCurrentTurn()
    }

    private func handleFinalTranscript(_ finalTranscriptText: String, forVoiceTurn voiceTurnIdentifier: UUID) {
        guard voiceTurnIdentifier == currentVoiceTurnIdentifier, activityState == .transcribing else { return }
        currentScribeSession = nil
        liveTranscriptText = ""

        let cleanedTranscriptText = ScribeTranscriptCleanup.removingAudioEventTags(from: finalTranscriptText)
        // The welcome tour's microphone test: the words are the tour's (empty
        // ones too: it says it heard nothing), never a message to Claude.
        if currentVoiceTurnIsRehearsal {
            currentVoiceTurnIsRehearsal = false
            voiceTurnLatencyRecorder.discardCurrentTurn()
            activityState = .idle
            guard let voiceRehearsalTranscriptHandler else {
                CognifyDebugLog.write("⌨️ A rehearsal's transcript came after the welcome tour had moved on: dropped")
                return
            }
            CognifyDebugLog.write("⌨️ Rehearsal transcript (\(cleanedTranscriptText.count) characters) went to the welcome tour")
            voiceRehearsalTranscriptHandler(cleanedTranscriptText)
            return
        }
        // Fast mode heard nothing live: try the whole recording once more in one
        // batch request before giving up (it works on networks too slow for the live socket).
        if cleanedTranscriptText.isEmpty, voiceTranscriptionMode == .fast, !currentVoiceTurnTriedBatchFallback, batchTranscriber != nil,
           recordedUtteranceAudio.withLock({ $0.count }) >= 24_000 {
            currentVoiceTurnTriedBatchFallback = true
            CognifyDebugLog.write("📝 Live transcript empty: trying the whole recording in one batch request")
            transcribeRecordedUtteranceInBatch()
            return
        }
        guard !cleanedTranscriptText.isEmpty else {
            voiceTurnLatencyRecorder.discardCurrentTurn()
            // Pressed without saying anything, mid-guide: the next steps.
            if hasMoreGuideStepsToSpeak, guideQuestionStepID == nil {
                speakNextGuideSteps()
                return
            }
            activityState = .idle
            reportVoiceProblem("Didn't catch that. Hold \(pushToTalkKey.nameInText) and try again.", islandTitle: "Didn't catch that")
            return
        }
        voiceTurnLatencyRecorder.recordFinalTranscriptReady()
        activityState = .thinking
        // Spoken with the guide's ask field open: a question about that step.
        let aboutStepID = guideQuestionStepID
        closeGuideQuestion()
        Task { await sendMessageToClaude(messageText: cleanedTranscriptText, inputMode: .voice, aboutStepID: aboutStepID) }
    }

    private func handleTranscriptionError(_ transcriptionError: Error, forVoiceTurn voiceTurnIdentifier: UUID) {
        guard voiceTurnIdentifier == currentVoiceTurnIdentifier,
              activityState == .listening || activityState == .transcribing else { return }
        print("⚠️ Transcription failed: \(transcriptionError.localizedDescription)")
        pushToTalkAudioRecorder.stopRecording()
        currentScribeSession = nil
        microphoneInputLevel = 0
        liveTranscriptText = ""
        activityState = .idle
        reportVoiceProblem("Voice input failed: \(transcriptionError.localizedDescription)", islandTitle: "Voice failed")
    }

    /// Shows a voice-turn problem in the panel, briefly next to the cursor,
    /// and for 3 s in the island.
    /// - Parameter islandTitle: the problem in two or three words, for the
    ///   island's wing beside the notch (about 100 pt; the whole sentence is its tooltip).
    private func reportVoiceProblem(_ problemDescription: String, islandTitle: String) {
        CognifyDebugLog.write("⚠️ Voice problem shown to user: \(problemDescription)")
        lastErrorMessage = problemDescription
        showOverlayNotice(problemDescription, isProblem: true)
        showIslandStatusFlash(
            .problem(IslandProblem(title: islandTitle, detail: problemDescription)),
            forNanoseconds: Self.islandProblemFlashNanoseconds
        )
    }

    /// The island's moment after a voice turn, cleared after `duration`
    /// unless another one replaced it first.
    private func showIslandStatusFlash(_ flash: IslandStatusFlash, forNanoseconds duration: UInt64) {
        islandStatusFlash = flash
        islandStatusFlashClearTask?.cancel()
        islandStatusFlashClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: duration)
            guard !Task.isCancelled, let self, self.islandStatusFlash == flash else { return }
            self.islandStatusFlash = nil
        }
    }

    /// A new push-to-talk turn clears the island's problem or check, as it
    /// clears the panel's error line.
    private func clearIslandStatusFlash() {
        islandStatusFlashClearTask?.cancel()
        islandStatusFlashClearTask = nil
        if islandStatusFlash != nil { islandStatusFlash = nil }
    }

    /// A spoken reply played to its end: the island's check.
    private func showIslandDoneFlash() {
        showIslandStatusFlash(.done(identifier: UUID()), forNanoseconds: Self.islandDoneFlashNanoseconds)
    }

    private func showOverlayNotice(_ noticeText: String, isProblem: Bool) {
        overlayNoticeText = noticeText
        overlayNoticeIsProblem = isProblem
        overlayNoticeClearTask?.cancel()
        overlayNoticeClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled else { return }
            self?.overlayNoticeText = nil
        }
    }

    // MARK: - Screenshots

    /// The screenshot chord, fn+S (or Right Option+S). It starts as a
    /// push-to-talk press (the talk key comes first): if that hold had armed,
    /// its recording is dropped without a word.
    private func handleScreenshotChordPressed() {
        // Queuing a screenshot while Claude talks doesn't cut the reply off.
        abandonPushToTalkHold()
        refreshPermissions()
        guard hasScreenRecordingPermission else {
            requestScreenRecordingPermission()
            reportVoiceProblem("Cognify needs Screen Recording permission for screenshots. Turn it on, then reopen Cognify.", islandTitle: "No screen access")
            return
        }
        Task {
            do {
                let capturedScreenSet = try await screenCaptureService.captureAllDisplays()
                flashScreenEdgesForScreenCapture()
                queuedManualScreenSets.append(capturedScreenSet)
                let queuedCount = queuedManualScreenSets.count
                showOverlayNotice(
                    queuedCount == 1
                        ? "Screenshot queued. It goes with your next message."
                        : "\(queuedCount) screenshots queued. They go with your next message.",
                    isProblem: false
                )
            } catch {
                reportVoiceProblem("Screenshot failed: \(error.localizedDescription)", islandTitle: "Screenshot failed")
            }
        }
    }

    func clearQueuedScreenshots() {
        queuedManualScreenSets.forEach(ScreenCaptureService.deleteStagedFiles(of:))
        queuedManualScreenSets.removeAll()
    }

    func setScreenshotNamingEnabled(_ isEnabled: Bool) {
        screenshotNamingEnabled = isEnabled
        UserDefaults.standard.set(isEnabled, forKey: Self.screenshotNamingEnabledDefaultsKey)
        Task { try? await claudeBridgeClient.setPreferences(screenshotNamingEnabled: isEnabled, obsidianVaultPath: obsidianVaultPath) }
    }

    func setCompanionAlwaysVisible(_ isVisible: Bool) {
        companionAlwaysVisible = isVisible
        UserDefaults.standard.set(isVisible, forKey: Self.companionAlwaysVisibleDefaultsKey)
    }

    func setCompanionPointerColor(_ pointerColor: CompanionPointerColor) {
        companionPointerColor = pointerColor
        UserDefaults.standard.set(pointerColor.rawValue, forKey: Self.companionPointerColorDefaultsKey)
    }

    func setCompanionHiddenWhileTyping(_ isHidden: Bool) {
        if isCompanionHiddenWhileTyping != isHidden { isCompanionHiddenWhileTyping = isHidden }
    }

    func setScreenEdgeGlowEnabled(_ isEnabled: Bool) {
        screenEdgeGlowEnabled = isEnabled
        UserDefaults.standard.set(isEnabled, forKey: Self.screenEdgeGlowEnabledDefaultsKey)
    }

    func setTextVoiceModeEnabled(_ isEnabled: Bool) {
        textVoiceModeEnabled = isEnabled
        UserDefaults.standard.set(isEnabled, forKey: Self.textVoiceModeEnabledDefaultsKey)
    }

    // MARK: - Screen-Edge Glow

    /// The glow round every display's edges follows the voice turn and the
    /// live canvas from here on (see the header). Its panels are made now and
    /// stay ordered out until something glows.
    private func startScreenEdgeGlow() {
        edgeGlowOverlayController.start()
        let isLiveCanvasOpen = canvasSession.$activeCanvas
            .map { $0?.isLive == true }
            .removeDuplicates()
        // The published values arrive as arguments: a @Published sends before
        // the property itself changes, so reading self here would be one step behind.
        screenEdgeGlowCancellable = Publishers.CombineLatest4(
            $activityState.removeDuplicates(),
            VoiceLevelMeter.shared.$speechOutputLevel,
            isLiveCanvasOpen,
            $screenEdgeGlowEnabled.removeDuplicates()
        )
        .sink { [weak self] activityState, speechOutputLevel, isLiveCanvasOpen, isEnabled in
            self?.updateScreenEdgeGlow(
                activityState: activityState,
                speechOutputLevel: speechOutputLevel,
                isLiveCanvasOpen: isLiveCanvasOpen,
                isEnabled: isEnabled
            )
        }
    }

    /// The voice turn wins over the live canvas: while Claude talks about a
    /// drawing on the screen, the glow says it's talking, and goes back to the
    /// drawing's steady low glow when it stops.
    private func updateScreenEdgeGlow(activityState: CompanionActivityState, speechOutputLevel: Float, isLiveCanvasOpen: Bool, isEnabled: Bool) {
        guard isEnabled else {
            smoothedSpeakingGlowLevel = 0
            edgeGlowOverlayController.hide()
            return
        }
        switch activityState {
        case .listening:
            edgeGlowOverlayController.show(.listening)
        case .transcribing, .thinking:
            edgeGlowOverlayController.show(.thinking)
        case .speaking:
            let level = Double(min(max(speechOutputLevel, 0), 1))
            let shareOfTheWay = level > smoothedSpeakingGlowLevel ? 0.5 : 0.18
            smoothedSpeakingGlowLevel += (level - smoothedSpeakingGlowLevel) * shareOfTheWay
            // In steps of 0.02: a change too small to see doesn't redraw every display.
            edgeGlowOverlayController.show(.speaking(level: (smoothedSpeakingGlowLevel * 50).rounded() / 50))
        case .idle:
            smoothedSpeakingGlowLevel = 0
            edgeGlowOverlayController.show(isLiveCanvasOpen ? .drawingLive : .idle)
        }
    }

    /// Cognify just took a screenshot that Claude (or Haiku) gets: a 300 ms
    /// Mint flash round the screen's edges, a privacy cue as much as feedback.
    /// Captures that never leave the Mac (reading a guide step's target on
    /// hover) don't flash; they'd flicker the screen's edges on every hover.
    private func flashScreenEdgesForScreenCapture() {
        guard screenEdgeGlowEnabled else { return }
        edgeGlowOverlayController.flashScreenCapture()
    }

    /// Claude called take_screenshot: capture now and hand the images to the bridge.
    private func answerScreenCaptureRequest(captureRequestID: String) async {
        do {
            let capturedScreenSet = try await screenCaptureService.captureAllDisplays()
            flashScreenEdgesForScreenCapture()
            do {
                try await claudeBridgeClient.screensCaptured(captureRequestID: captureRequestID, screenSet: capturedScreenSet, errorMessage: nil)
            } catch {
                ScreenCaptureService.deleteStagedFiles(of: capturedScreenSet)
            }
        } catch {
            CognifyDebugLog.write("⚠️ Screenshot for Claude failed: \(error.localizedDescription)")
            try? await claudeBridgeClient.screensCaptured(captureRequestID: captureRequestID, screenSet: nil, errorMessage: error.localizedDescription)
        }
    }

    /// Claude writes "The user box up top…" followed by a point marker, and
    /// the point arrives seconds before the voice gets there. In a spoken reply the pointer waits for
    /// that sentence to start playing, so a step-by-step walkthrough points
    /// at each thing as it is said.
    private func handlePointAt(_ pointAtEvent: CompanionPointAtEvent) {
        guard pointAtEvent.sessionId == activeChatSessionID, pointAtEvent.turnId == activeTurnID else { return }
        showPointerInStepWithVoice(for: pointAtEvent)
    }

    private func showPointerInStepWithVoice(for pointAtEvent: CompanionPointAtEvent) {
        // A lesson unit not being spoken yet (the reply before it still is): the point waits with its sentence.
        if lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply?.append { [weak self] in self?.showPointerInStepWithVoice(for: pointAtEvent) }
            return
        }
        if let speechPlayer, speechPlayer.isSpeaking {
            CognifyDebugLog.write("👉 Point at \"\(pointAtEvent.label)\" waits for its sentence to be spoken")
            speechPlayer.runWhenSpeechReachesCurrentText { [weak self] in
                self?.showPointer(for: pointAtEvent)
            }
        } else {
            showPointer(for: pointAtEvent)
        }
    }

    private func showPointer(for pointAtEvent: CompanionPointAtEvent) {
        CognifyDebugLog.write("👉 Pointing at \"\(pointAtEvent.label)\" (\(Int(pointAtEvent.x)), \(Int(pointAtEvent.y))) from screenshot \(pointAtEvent.screenshotNumber)")
        pointedGuideStepID = nil
        showPointer(at: CGPoint(x: pointAtEvent.x, y: pointAtEvent.y), displayFrame: pointAtEvent.displayFrame.rect, label: pointAtEvent.label)
    }

    /// Flies the pointer to a spot (from where it already is, if it's pointing) and keeps it there a while.
    private func showPointer(at globalPoint: CGPoint, displayFrame: CGRect, label: String) {
        pointerTarget = CompanionPointerTarget(
            globalPoint: globalPoint,
            displayFrame: displayFrame,
            label: label,
            previousGlobalPoint: pointerTarget?.globalPoint
        )
        pointerTargetClearTask?.cancel()
        pointerTargetClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.pointerDisplayNanoseconds)
            while !Task.isCancelled, self?.speechPlayer?.isSpeaking == true {
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
            try? await Task.sleep(nanoseconds: Self.pointerLingerAfterSpeechNanoseconds)
            guard !Task.isCancelled else { return }
            self?.pointerTarget = nil
        }
    }

    private func clearPointerTarget() {
        pointerTargetClearTask?.cancel()
        pointerTarget = nil
        pointedGuideStepID = nil
    }

    private func loadScreenshots(forChat sessionID: String) async {
        guard let screenshotList = try? await claudeBridgeClient.listScreenshots(sessionID: sessionID),
              sessionID == activeChatSessionID else { return }
        activeChatScreenshotsByNumber = Dictionary(uniqueKeysWithValues: screenshotList.map { ($0.number, $0) })
    }

    /// Opens a screenshot's image (or the screenshots folder when its file isn't known).
    func openScreenshot(number screenshotNumber: Int) {
        guard let activeChatScreenshotsFolderPath else { return }
        let folderURL = URL(fileURLWithPath: activeChatScreenshotsFolderPath, isDirectory: true)
        if let fileName = activeChatScreenshotsByNumber[screenshotNumber]?.displays.first?.fileName,
           FileManager.default.fileExists(atPath: folderURL.appendingPathComponent(fileName).path) {
            NSWorkspace.shared.open(folderURL.appendingPathComponent(fileName))
        } else {
            NSWorkspace.shared.open(folderURL)
        }
    }

    // MARK: - Claude Bridge

    private func startClaudeBridge() {
        bridgeStatusCancellable = claudeBridgeClient.$bridgeStatus
            .sink { [weak self] bridgeStatus in self?.handleBridgeStatusChange(bridgeStatus) }
        bridgeEventCancellable = claudeBridgeClient.bridgeEventPublisher
            .sink { [weak self] bridgeEvent in self?.handleBridgeEvent(bridgeEvent) }
        claudeBridgeClient.start()
    }

    /// The bridge exited (it restarts itself): the reply it was streaming, and
    /// any point or speech still coming from it, are gone. End them here so
    /// the app doesn't wait on "thinking" forever; the chat reloads from disk
    /// when the bridge is ready again.
    private func handleBridgeStatusChange(_ newBridgeStatus: ClaudeBridgeStatus) {
        let previousBridgeStatus = claudeBridgeStatus
        claudeBridgeStatus = newBridgeStatus
        guard previousBridgeStatus == .ready, newBridgeStatus != .ready else { return }
        learning.bridgeDidStop()
        let hadReplyInProgress = isReplyInProgress
        stopSpeakingImmediately()
        settleReplyInProgressLocally(completionStatus: "error")
        // A lesson unit still being spoken is gone with it; the restarted bridge finds the lesson paused there.
        lessonTurnAwaitingPlayback = nil
        if activityState == .thinking || activityState == .speaking { activityState = .idle }
        clearPointerTarget()
        if hadReplyInProgress {
            lastErrorMessage = "Claude stopped mid-reply and is restarting. Send that again in a moment."
        }
    }

    private func handleBridgeEvent(_ bridgeEvent: ClaudeBridgeEvent) {
        switch bridgeEvent {
        case .ready:
            Task { await loadChatsAfterBridgeBecameReady() }
            Task { await projectsSession.bridgeDidBecomeReady() }
            Task { await learning.bridgeDidBecomeReady() }

        case .turnStarted(let sessionID, let turnID, let source):
            // A lesson unit the bridge plays itself: no message of the app's named it.
            if source == .lesson {
                handleLessonTurnStarted(sessionID: sessionID, turnID: turnID)
                return
            }
            guard sessionID == activeChatSessionID, turnID == activeTurnID else { return }
            hasActiveTurnStarted = true
            streamingReplyText = ""
            isReplyInProgress = true
            if activeTurnInputMode == .voice { beginReplySpeech() }

        case .textDelta(_, let turnID, let text):
            guard turnID == activeTurnID else { return }
            streamingReplyText += text
            if let answeringGuideStepID {
                guideStepAnswers[answeringGuideStepID] = GuideStepAnswer(text: streamingReplyText, isFinished: false)
            }
            if activeTurnInputMode == .voice {
                voiceTurnLatencyRecorder.recordFirstReplyText()
                speakReplyText(text)
            }

        case .turnFinished(let turnFinishedEvent):
            handleTurnFinished(turnFinishedEvent)

        case .chatUpdated(let updatedChatSummary):
            upsertChatSummary(updatedChatSummary)
            if updatedChatSummary.sessionId == activeChatSessionID {
                activeChatScreenshotsFolderPath = (updatedChatSummary.folderPath as NSString).appendingPathComponent("screenshots")
                // A reply the user watched stream in, or heard spoken, isn't unread.
                if updatedChatSummary.hasUnreadReply, isActiveChatOnScreen || activeTurnInputMode == .voice {
                    markActiveChatReadIfUnread()
                }
            }

        case .captureScreensRequested(_, let captureRequestID):
            Task { await answerScreenCaptureRequest(captureRequestID: captureRequestID) }

        case .screenshotSaved(let sessionID, let screenshot, let folderPath):
            guard sessionID == activeChatSessionID else { return }
            activeChatScreenshotsByNumber[screenshot.number] = screenshot
            activeChatScreenshotsFolderPath = folderPath
            if screenshot.source == "claude", isReplyInProgress, !activeTurnTakenScreenshotNumbers.contains(screenshot.number) {
                activeTurnTakenScreenshotNumbers.append(screenshot.number)
            }

        case .pointAt(let pointAtEvent):
            handlePointAt(pointAtEvent)

        case .chatDeleted(let sessionID):
            if chatSummaries.contains(where: { $0.sessionId == sessionID }) {
                removeDeletedChat(sessionID)
            }

        case .guideUpdated(let guideUpdatedEvent):
            guard guideUpdatedEvent.sessionId == activeChatSessionID else { return }
            let previousGuideID = activeChatGuide?.id
            activeChatGuide = guideUpdatedEvent.guide
            if guideUpdatedEvent.changedBy == "claude", let newGuide = guideUpdatedEvent.guide, newGuide.id != previousGuideID {
                // A new guide (its steps follow in more events): show it, and in a
                // voice turn Claude reads out the first three.
                if activeTurnInputMode == .voice {
                    spokenGuideID = newGuide.id
                    spokenGuideStepCount = Self.spokenGuideStepsPerReply
                }
                guideCreatedDuringTurnID = activeTurnID
                guideRevealRequests.send()
            } else if guideUpdatedEvent.changedBy == "claude", !guideUpdatedEvent.changedStepIds.isEmpty,
                      guideCreatedDuringTurnID == nil || guideCreatedDuringTurnID != activeTurnID {
                highlightChangedGuideSteps(guideUpdatedEvent.changedStepIds)
            }

        case .canvas(let canvasEvent):
            handleCanvasEvent(canvasEvent)

        case .bridgeError(let message):
            lastErrorMessage = message

        // Projects, materials, prep and lessons (Phase 6): the projects session keeps them.
        case .projectUpdated(let project):
            projectsSession.handleProjectUpdated(project)
        case .materialUpdated(let projectID, let material):
            projectsSession.handleMaterialUpdated(material, inProject: projectID)
        case .prepUpdated(let prepJob):
            projectsSession.handlePrepUpdated(prepJob)
        case .lessonProgress(let sessionID, let lessonProgress):
            projectsSession.handleLessonProgress(lessonProgress, inChat: sessionID)

        case .learning(let learningEvent):
            handleLearningEvent(learningEvent)
        }
    }

    // MARK: - Learning

    /// A tutor card belongs at its place in the reply: in a spoken reply it
    /// waits for the sentence before it, like a point. Everything else goes
    /// straight to the learning controller.
    ///
    /// Unlike a point, a card can't be dropped: it's the open problem, and the
    /// bridge sends it once (the brief said "the card shows it", so Claude
    /// doesn't read it out). A voice stopped before that sentence (the talk
    /// key, a new message, an interrupted or failed turn) drops the cue, so
    /// the card also waits in `tutorCardsWaitingForVoice`, and
    /// `stopSpeakingImmediately` shows whatever is still there.
    private func handleLearningEvent(_ learningEvent: LearningBridgeEvent) {
        if case .practiceItem(let sessionID, let turnID, _) = learningEvent,
           sessionID == activeChatSessionID, turnID != nil, turnID == activeTurnID,
           lessonSpeechWaitingForPreviousReply != nil || speechPlayer?.isSpeaking == true {
            showTutorCardInStepWithVoice(tutorCardsWaitingForVoice.add(learningEvent))
            return
        }
        learning.handle(learningEvent)
    }

    /// The waiting card `token` shows when the voice reaches its sentence (a
    /// lesson unit waiting for the reply before it waits first, as a point does).
    private func showTutorCardInStepWithVoice(_ token: Int) {
        if lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply?.append { [weak self] in self?.showTutorCardInStepWithVoice(token) }
            return
        }
        if let speechPlayer, speechPlayer.isSpeaking {
            speechPlayer.runWhenSpeechReachesCurrentText { [weak self] in self?.showTutorCardsWaitingForVoice(through: token) }
        } else {
            showTutorCardsWaitingForVoice(through: token)
        }
    }

    /// The voice reached the card `token`: it shows (with any earlier one still waiting).
    /// Nothing, if a stop already showed it.
    private func showTutorCardsWaitingForVoice(through token: Int) {
        tutorCardsWaitingForVoice.take(through: token).forEach(learning.handle)
    }

    /// The voice stopped: every card it hadn't reached shows now. The chat may
    /// have changed already; the learning controller then ignores a card for
    /// another chat, and the bridge gives it back when that chat opens again.
    private func showAllTutorCardsWaitingForVoice() {
        guard !tutorCardsWaitingForVoice.isEmpty else { return }
        let waitingCards = tutorCardsWaitingForVoice.takeAll()
        CognifyDebugLog.write("🎓 The voice stopped before \(waitingCards.count == 1 ? "a tutor card's sentence: the card shows now" : "\(waitingCards.count) tutor cards' sentences: they show now")")
        waitingCards.forEach(learning.handle)
    }

    /// Sends a tutor action as a turn of the active chat (the tutor session's).
    func runTutorTurn(_ tutorTurnAction: TutorTurnAction) {
        guard activeChatSessionID != nil else {
            learning.handleTutorActionFailure(ClaudeBridgeError(message: "Open the session's chat to carry on."))
            return
        }
        Task { await sendMessageToClaude(messageText: tutorTurnAction.displayText, inputMode: .typed, tutorTurnAction: tutorTurnAction) }
    }

    /// A new tutor session's chat: open it, then start the session's first turn.
    private func openTutorChat(_ tutorChat: CompanionChatSummary) async {
        upsertChatSummary(tutorChat)
        await openChat(sessionID: tutorChat.sessionId)
        guard activeChatSessionID == tutorChat.sessionId else { return }
        runTutorTurn(.startSession)
    }

    // MARK: - Lessons

    /// The bridge started playing a lesson unit (turn_started with source
    /// "lesson"). It becomes the active turn, like a reply the user asked
    /// for: its text streams into the chat, it's spoken as a voice reply,
    /// and its drawing, guide and pointing come in step with the voice.
    private func handleLessonTurnStarted(sessionID: String, turnID: String) {
        // A unit in a chat that isn't on screen would play to nobody. Cut off,
        // the lesson pauses at it, and play carries on there later.
        guard sessionID == activeChatSessionID else {
            CognifyDebugLog.write("🎓 Lesson turn in a chat that isn't open: paused there")
            Task { try? await claudeBridgeClient.cancelTurn(sessionID: sessionID) }
            return
        }
        // A message of theirs is on its way (or sent and not started yet): the
        // bridge cuts this unit off when the message gets there, so it isn't played.
        // One still getting ready hasn't said what was heard yet: nothing of this unit.
        if isPreparingMessage || (activeTurnID != nil && !activeTurnIsLesson && !hasActiveTurnStarted) {
            CognifyDebugLog.write("🎓 Lesson turn not played: a message of the user's comes first")
            if isPreparingMessage { lessonTurnStartedUnheard = true }
            return
        }
        // They're talking: the unit isn't played over them. Cut off now, it
        // waits at its start (their message, if one comes, says what they want).
        if activityState == .listening || activityState == .transcribing {
            CognifyDebugLog.write("🎓 Lesson turn not played: the user is talking")
            lessonTurnStartedUnheard = true
            Task { try? await claudeBridgeClient.cancelTurn(sessionID: sessionID) }
            return
        }

        // The unit supersedes a reply still streaming (Next or Play pressed
        // mid-reply: the bridge interrupted it), and an earlier unit still
        // being spoken (the bridge has moved on from it).
        if isReplyInProgress || activeTurnID != nil || lessonTurnAwaitingPlayback != nil {
            stopSpeakingImmediately()
            settleReplyInProgressLocally()
            lessonTurnAwaitingPlayback = nil
        }
        // Claude's reply before it (its text done, its voice still going) is heard to the end first.
        let waitsForPreviousReply = speechPlayer?.isSpeaking == true

        activeTurnID = turnID
        activeTurnIsLesson = true
        hasActiveTurnStarted = true
        activeTurnInputMode = .voice
        activeTurnSpeechReplyID = nil
        activeLessonTurnUnit = projectsSession.activeChatLessonProgress.map { progress in
            LessonTurnUnitPosition(projectID: progress.projectId, lessonID: progress.lessonId, unitIndex: progress.currentUnitIndex)
        }
        answeringGuideStepID = nil
        activeTurnTakenScreenshotNumbers = []
        activeTurnCanvasNumbers = []
        streamingReplyText = ""
        isReplyInProgress = true
        lastErrorMessage = nil
        // What was heard of an earlier reply no longer says where they are; this unit's own is kept if it's cut off.
        interruptedReplyHeardText = nil
        lessonTurnStartedUnheard = false
        CognifyDebugLog.write("🎓 Lesson turn \(turnID.prefix(15))… playing\(waitsForPreviousReply ? " after the reply still being spoken" : "")")

        if waitsForPreviousReply {
            lessonSpeechWaitingForPreviousReply = [{ [weak self] in self?.beginLessonTurnSpeech() }]
            // Nobody pressed a key, so nothing opened the unit's socket ahead:
            // open it now, while the reply before it plays out (the Kannada
            // voice needs a socket of its own per reply, 0.3–0.45 s to connect).
            speechPlayer(for: voiceLanguageChoice.replyVoice)?.prepareForReply()
        } else {
            beginLessonTurnSpeech()
        }
    }

    /// The lesson turn's voice starts: "thinking" until its first audio, then "speaking", like a voice reply.
    private func beginLessonTurnSpeech() {
        if activityState == .idle { activityState = .thinking }
        beginReplySpeech()
    }

    /// The reply before a lesson unit has played out: the unit's speech, and
    /// the drawing and pointing that waited with it, run now, in their order.
    private func startLessonSpeechWaitingForPreviousReply() {
        guard let waitingSpeechActions = lessonSpeechWaitingForPreviousReply else { return }
        lessonSpeechWaitingForPreviousReply = nil
        waitingSpeechActions.forEach { $0() }
    }

    /// The unit was heard (or shown, without a voice) to its end: the lesson moves on.
    private func reportLessonTurnPresented(sessionID: String, turnID: String) {
        CognifyDebugLog.write("🎓 Lesson turn \(turnID.prefix(15))… presented")
        Task {
            do {
                try await claudeBridgeClient.lessonTurnPresented(sessionID: sessionID, turnID: turnID)
            } catch {
                // The bridge is restarting: it finds the lesson paused at this unit, and play carries on.
                CognifyDebugLog.write("⚠️ Couldn't report the lesson turn presented: \(error.localizedDescription)")
            }
        }
    }

    /// A lesson control was clicked for this chat. The voice stops at once:
    /// the bridge stops sending the unit (pause, stop) or replaces it (next,
    /// previous, a jump, play), but the audio already here would otherwise
    /// play on for seconds. Play while a unit is playing changes nothing.
    private func lessonControlWillRun(_ action: LessonControlAction, inChat sessionID: String) {
        guard sessionID == activeChatSessionID else { return }
        let isLessonUnitBeingPresented = activeTurnIsLesson || lessonTurnAwaitingPlayback != nil || lessonSpeechWaitingForPreviousReply != nil
        if action == .play, isLessonUnitBeingPresented { return }
        // Paused partway: what they heard goes with their next message, so a
        // question then is about where they stopped, and the unit carries on from there.
        if action == .pause, isLessonUnitBeingPresented { rememberHeardTextIfSpeaking() }
        stopSpeakingImmediately()
        clearPointerTarget()
        // The control itself stops or replaces the unit in the bridge: no cancel_turn for it.
        lessonTurnAwaitingPlayback = nil
        if activityState == .thinking || activityState == .speaking { activityState = .idle }
        guard isReplyInProgress else { return }
        if !activeTurnIsLesson {
            // Claude's answer still streaming is stopped too, as by the stop button.
            Task { try? await claudeBridgeClient.cancelTurn(sessionID: sessionID) }
        }
        settleReplyInProgressLocally()
    }

    /// The ID of the unit the active lesson turn presents, once its lesson is
    /// loaded (the lesson controls load it with the first progress). Nil
    /// before: the chat then shows the narration without its unit's label
    /// until it's reopened (messages.jsonl always has it).
    private var activeLessonTurnUnitID: String? {
        guard let activeLessonTurnUnit,
              let lesson = projectsSession.preparedLesson(projectID: activeLessonTurnUnit.projectID, lessonID: activeLessonTurnUnit.lessonID),
              lesson.units.indices.contains(activeLessonTurnUnit.unitIndex) else { return nil }
        return lesson.units[activeLessonTurnUnit.unitIndex].unitID
    }

    // MARK: - Canvas

    /// Claude's drawing, at its place in the reply: drawn when the voice gets
    /// there (the same timing as pointing), or paced as the text arrives.
    private func handleCanvasEvent(_ canvasEvent: CanvasEvent) {
        guard canvasEvent.sessionID == activeChatSessionID else { return }
        if let turnID = canvasEvent.turnID {
            // From a reply that was superseded or cancelled: not drawn.
            guard turnID == activeTurnID else { return }
            let canvasNumber: Int = switch canvasEvent.change {
            case .opened(let canvas, _, _, _): canvas.number
            case .changed(let canvasNumber, _, _, _): canvasNumber
            case .closed(let canvasNumber): canvasNumber
            }
            if !activeTurnCanvasNumbers.contains(canvasNumber) { activeTurnCanvasNumbers.append(canvasNumber) }
        }
        let change = canvasEvent.change
        let changeSessionID = canvasEvent.sessionID
        let applyChange: () -> Void = { [weak self] in self?.canvasSession.handleClaudeChange(change, inChat: changeSessionID) }
        applyCanvasChangeInStepWithVoice(applyChange, belongsToActiveTurn: canvasEvent.turnID != nil)
    }

    /// Drawn when the voice reaches the sentence before it, or paced when nothing is spoken.
    /// - Parameter belongsToActiveTurn: part of the reply in progress (a change
    ///   with no turn isn't, so it never waits for a lesson unit's voice).
    private func applyCanvasChangeInStepWithVoice(_ applyChange: @escaping () -> Void, belongsToActiveTurn: Bool) {
        // A lesson unit not being spoken yet (the reply before it still is): the drawing waits with its sentence.
        if belongsToActiveTurn, lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply?.append { [weak self] in
                self?.applyCanvasChangeInStepWithVoice(applyChange, belongsToActiveTurn: true)
            }
            return
        }
        if activeTurnInputMode == .voice, let speechPlayer, speechPlayer.isSpeaking {
            speechPlayer.runWhenSpeechReachesCurrentText(applyChange)
        } else {
            typedCanvasPacer.run(applyChange)
        }
    }

    /// The full window's controller reports when it's on screen.
    func fullWindowVisibilityDidChange(isVisible: Bool) {
        isFullWindowVisible = isVisible
    }

    func setObsidianVaultPath(_ vaultPath: String?) {
        obsidianVaultPath = vaultPath
        UserDefaults.standard.set(vaultPath, forKey: Self.obsidianVaultPathDefaultsKey)
        Task { try? await claudeBridgeClient.setPreferences(screenshotNamingEnabled: screenshotNamingEnabled, obsidianVaultPath: vaultPath) }
    }

    /// The vault Obsidian itself has open (or opened last): Obsidian lists its
    /// vaults in ~/Library/Application Support/obsidian/obsidian.json with
    /// `open` and a last-opened `ts`. Falls back to a vault under ~/Documents/obsidian.
    private static func detectedObsidianVaultPath() -> String? {
        let obsidianConfigurationURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/obsidian/obsidian.json")
        if let configurationData = FileManager.default.contents(atPath: obsidianConfigurationURL.path),
           let configuration = try? JSONSerialization.jsonObject(with: configurationData) as? [String: Any],
           let vaults = configuration["vaults"] as? [String: [String: Any]] {
            let existingVaults = vaults.values.filter { vault in
                guard let vaultPath = vault["path"] as? String else { return false }
                return FileManager.default.fileExists(atPath: (vaultPath as NSString).appendingPathComponent(".obsidian"))
            }
            let preferredVault = existingVaults.first { $0["open"] as? Bool == true }
                ?? existingVaults.max { (($0["ts"] as? Double) ?? 0) < (($1["ts"] as? Double) ?? 0) }
            if let vaultPath = preferredVault?["path"] as? String { return vaultPath }
        }
        let obsidianFolderURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/obsidian", isDirectory: true)
        guard let enumerator = FileManager.default.enumerator(at: obsidianFolderURL, includingPropertiesForKeys: nil, options: [.skipsPackageDescendants]) else { return nil }
        for case let candidateURL as URL in enumerator {
            if enumerator.level > 3 { enumerator.skipDescendants(); continue }
            if candidateURL.lastPathComponent == ".obsidian" { return candidateURL.deletingLastPathComponent().path }
        }
        return nil
    }

    private func handleTurnFinished(_ turnFinishedEvent: CompanionTurnFinishedEvent) {
        let latency = turnFinishedEvent.latency
        print("⏱️ \(latency.resolvedModel) \(latency.inputMode): first token \(latency.firstTokenMilliseconds ?? -1)ms, first sentence \(latency.firstSentenceMilliseconds ?? -1)ms, total \(latency.totalMilliseconds)ms")

        guard turnFinishedEvent.turnId == activeTurnID else { return }
        let finishedTurnWasLesson = activeTurnIsLesson
        let finishedLessonUnitID = finishedTurnWasLesson ? activeLessonTurnUnitID : nil
        activeTurnID = nil
        activeTurnIsLesson = false
        hasActiveTurnStarted = false
        activeLessonTurnUnit = nil
        if let answeringGuideStepID {
            self.answeringGuideStepID = nil
            if turnFinishedEvent.fullText.isEmpty {
                guideStepAnswers[answeringGuideStepID] = nil
            } else {
                guideStepAnswers[answeringGuideStepID] = GuideStepAnswer(text: turnFinishedEvent.fullText, isFinished: true)
            }
        }

        if !turnFinishedEvent.fullText.isEmpty {
            activeChatMessages.append(CompanionChatMessage(
                role: "assistant",
                text: turnFinishedEvent.fullText,
                inputMode: latency.inputMode,
                completionStatus: turnFinishedEvent.completionStatus,
                screenshotNumbers: activeTurnTakenScreenshotNumbers.isEmpty ? nil : activeTurnTakenScreenshotNumbers,
                canvasNumbers: activeTurnCanvasNumbers.isEmpty ? nil : activeTurnCanvasNumbers,
                timestamp: ISO8601DateFormatter().string(from: Date()),
                lessonUnitId: finishedLessonUnitID
            ))
        }
        activeTurnTakenScreenshotNumbers = []
        activeTurnCanvasNumbers = []
        streamingReplyText = ""
        isReplyInProgress = false
        Task { await canvasSession.refreshCanvasList() }

        if turnFinishedEvent.completionStatus == "error" {
            let claudeErrorMessage = turnFinishedEvent.errorMessage ?? "Claude ran into an error"
            if latency.inputMode == CompanionTurnInputMode.voice.rawValue {
                reportVoiceProblem(claudeErrorMessage, islandTitle: "Claude hit a snag")
            } else {
                lastErrorMessage = claudeErrorMessage
            }
        }

        // A lesson unit that played to its end is reported once it's been heard; a cut-off one never is.
        let completedLessonTurn: (sessionID: String, turnID: String)? =
            finishedTurnWasLesson && turnFinishedEvent.completionStatus == "completed"
                ? (turnFinishedEvent.sessionId, turnFinishedEvent.turnId)
                : nil
        // A lesson turn is spoken whatever started it (its latency says "voice" too).
        guard finishedTurnWasLesson || latency.inputMode == CompanionTurnInputMode.voice.rawValue else { return }
        finishReplySpeech(completionStatus: turnFinishedEvent.completionStatus, completedLessonTurn: completedLessonTurn)
    }

    // MARK: Speaking the active turn

    /// Silences the voice now. A lesson unit waiting for that voice to end
    /// goes with it: the end it waits for will never come (its turn was cut
    /// off too, and the bridge hears of that from whoever stopped it), and
    /// everything spoken afterwards would otherwise queue up behind it.
    /// A tutor card still waiting for its sentence shows now (it's the open
    /// problem; the voice's own cue for it went with the voice).
    private func stopSpeakingImmediately() {
        speechPlayer?.stopImmediately()
        lessonSpeechWaitingForPreviousReply = nil
        showAllTutorCardsWaitingForVoice()
    }

    /// The active turn's reply starts being spoken (its sentences follow as they stream in).
    private func beginReplySpeech() {
        // In the student's language's voice. The new reply replaces anything
        // still playing, as beginReply does in one voice.
        chooseSpeechPlayerForStudentsLanguage(replacingReplyStillSpeaking: true)
        spokenReplyTextFilter = SpokenReplyTextFilter()
        activeTurnSpeechReplyID = speechPlayer?.beginReply()
        // The talk key is held (an armed hold): this reply waits paused too, until the release decides.
        if isPushToTalkHoldPausingVoice { speechPlayer?.pauseForPossibleInterrupt() }
    }

    /// Speaks a piece of the active turn's text (code blocks and citation targets left out).
    private func speakReplyText(_ text: String) {
        // A lesson unit not being spoken yet (the reply before it still is): its words wait their turn.
        if lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply?.append { [weak self] in self?.speakReplyText(text) }
            return
        }
        let speakableText = spokenReplyTextFilter.speakableText(from: text)
        if !speakableText.isEmpty { speechPlayer?.appendReplyText(speakableText) }
    }

    /// The active turn's text is complete: what's left is spoken and the voice
    /// plays out, or it stops (an interrupted or failed turn).
    /// - Parameter completedLessonTurn: a lesson unit that played to its end:
    ///   reported to the bridge once its voice has played out (at once without a voice).
    private func finishReplySpeech(completionStatus: String, completedLessonTurn: (sessionID: String, turnID: String)?) {
        if lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply?.append { [weak self] in
                self?.finishReplySpeech(completionStatus: completionStatus, completedLessonTurn: completedLessonTurn)
            }
            return
        }
        let finalSpeakableText = spokenReplyTextFilter.finish()
        if completionStatus == "completed", !finalSpeakableText.isEmpty {
            speechPlayer?.appendReplyText(finalSpeakableText)
        }
        if completionStatus == "completed", let speechPlayer, speechPlayer.isSpeaking {
            if let completedLessonTurn {
                if let activeTurnSpeechReplyID {
                    // Set before finishReply: a unit with nothing to say has already played out inside it.
                    lessonTurnAwaitingPlayback = LessonTurnAwaitingPlayback(
                        sessionID: completedLessonTurn.sessionID,
                        turnID: completedLessonTurn.turnID,
                        speechReplyID: activeTurnSpeechReplyID
                    )
                } else {
                    reportLessonTurnPresented(sessionID: completedLessonTurn.sessionID, turnID: completedLessonTurn.turnID)
                }
            }
            // Let the last sentences play out; onReplyPlaybackFinished returns to idle.
            speechPlayer.finishReply()
        } else {
            stopSpeakingImmediately()
            // An interrupted turn finishes after the user already pressed the
            // hotkey again; don't knock them out of listening.
            if activityState == .thinking || activityState == .speaking {
                activityState = .idle
                // A voice reply that finished with nothing to play (no voice
                // configured, or nothing speakable) still finished.
                if completionStatus == "completed" { showIslandDoneFlash() }
            }
            // No voice (no ElevenLabs key): the unit was shown, which is all it gets.
            if let completedLessonTurn {
                reportLessonTurnPresented(sessionID: completedLessonTurn.sessionID, turnID: completedLessonTurn.turnID)
            }
        }
    }

    /// Once per player, when it's made. Only the current voice is ever
    /// speaking, but a player that isn't current is ignored all the same.
    private func bindCallbacks(of boundSpeechPlayer: any SpokenReplySpeechPlayer) {
        boundSpeechPlayer.onOutputLevel = { [weak self, weak boundSpeechPlayer] outputLevel in
            guard let self, boundSpeechPlayer === self.speechPlayer, self.activityState == .speaking else { return }
            self.speechOutputLevel = outputLevel
        }
        boundSpeechPlayer.onFirstAudioStartedPlaying = { [weak self, weak boundSpeechPlayer] in
            guard let self, boundSpeechPlayer === self.speechPlayer else { return }
            self.voiceTurnLatencyRecorder.recordFirstAudioPlaying()
            if self.activityState == .thinking {
                self.activityState = .speaking
            }
        }
        boundSpeechPlayer.onReplyPlaybackFinished = { [weak self, weak boundSpeechPlayer] finishedReplyID in
            guard let self, boundSpeechPlayer === self.speechPlayer else { return }
            // A lesson unit was heard to its end: the lesson moves on.
            if let lessonTurn = self.lessonTurnAwaitingPlayback, lessonTurn.speechReplyID == finishedReplyID {
                self.lessonTurnAwaitingPlayback = nil
                self.reportLessonTurnPresented(sessionID: lessonTurn.sessionID, turnID: lessonTurn.turnID)
            }
            if self.activityState == .speaking || self.activityState == .thinking {
                self.activityState = .idle
                // Played to its end (a stopped reply never gets here): the island's check.
                self.showIslandDoneFlash()
            }
            // A lesson unit that waited for this reply's voice is spoken now.
            self.startLessonSpeechWaitingForPreviousReply()
        }
    }

    // MARK: The student's language (Phase 7)
    //
    // The explanation language the student picked (Settings → Language; the
    // bridge's speech choice in `learning.speechChoice`) decides the language
    // Scribe is pinned to and the voice that speaks: the Kannada voice for
    // Kannada and Kanglish, the English one for everything else. English, a
    // bridge that hasn't said yet, and anything unknown keep the pipeline
    // exactly as it was (`VoiceLanguageChoice.english`).
    //
    // The voice is only ever switched between replies: as a reply's speech
    // begins (it replaces whatever still plays, as one voice's beginReply
    // does), and at push-to-talk arming when nothing is speaking. A reply
    // paused by a hold that may yet be fn+S keeps its voice and resumes in it.

    /// What the student's explanation language means for the voice right now,
    /// in the chat on screen: a running tutor session's own language there
    /// (it keeps the language it started in until it ends, whatever Settings
    /// says since), the saved choice everywhere else (`VoiceLanguageChoice.forChat`).
    var voiceLanguageChoice: VoiceLanguageChoice {
        let savedChoice = learning.speechChoice.map { speechChoice in
            VoiceLanguageChoice(
                speechToTextLanguageCode: speechChoice.speechToText.languageCode,
                onDeviceLocale: speechChoice.speechToText.onDeviceLocale,
                textToSpeechTransport: speechChoice.textToSpeech.transport.rawValue,
                textToSpeechLanguageCode: speechChoice.textToSpeech.languageCode
            )
        }
        return VoiceLanguageChoice.forChat(
            runningTutorSessionLanguage: runningTutorSessionLanguageInActiveChat?.rawValue,
            savedExplanationLanguage: learning.languageProfile?.explanationLanguage.rawValue,
            savedChoice: savedChoice
        )
    }

    /// The language of the tutor session in the chat on screen while it runs;
    /// nil when the chat has none, or once it has ended (a finished session's
    /// chat carries on as an ordinary chat, in the saved language).
    var runningTutorSessionLanguageInActiveChat: ExplanationLanguage? {
        guard let tutor = learning.tutor, tutor.chatSessionId == activeChatSessionID,
              tutor.status == .running || tutor.status == .notStarted,
              tutor.language != .unrecognized else { return nil }
        return tutor.language
    }

    /// The player for `replyVoice`; the Kannada one is made here the first
    /// time it's needed. Nil without an ElevenLabs key and voice (no voice at all).
    private func speechPlayer(for replyVoice: SpokenReplyVoice) -> (any SpokenReplySpeechPlayer)? {
        guard let englishSpeechPlayer else { return nil }
        switch replyVoice {
        case .multiContextFlash:
            return englishSpeechPlayer
        case .textToDialogue(let languageCode):
            if let kannadaSpeechPlayer {
                kannadaSpeechPlayer.languageCode = languageCode
                return kannadaSpeechPlayer
            }
            // The same key and voice as the English player (cognify.local.json, read at launch).
            let localConfiguration = CognifyLocalConfiguration.shared
            let newKannadaSpeechPlayer = ElevenLabsDialogueSpeechPlayer(
                elevenLabsAPIKey: localConfiguration.elevenLabsAPIKey ?? "",
                elevenLabsVoiceID: localConfiguration.elevenLabsVoiceID ?? "",
                languageCode: languageCode
            )
            bindCallbacks(of: newKannadaSpeechPlayer)
            kannadaSpeechPlayer = newKannadaSpeechPlayer
            CognifyDebugLog.write("🔈 Made the Text to Dialogue voice for Kannada (language \(languageCode ?? "from the text"))")
            return newKannadaSpeechPlayer
        }
    }

    /// Makes the student's language's voice the current one, if it isn't.
    /// - Parameter replacingReplyStillSpeaking: true as a new reply begins
    ///   (whatever still plays is cut off anyway); false at arming, where a
    ///   reply still speaking keeps its voice and the next reply switches.
    /// - Returns: the voice for the next reply, so its socket can be opened ahead.
    @discardableResult
    private func chooseSpeechPlayerForStudentsLanguage(replacingReplyStillSpeaking: Bool) -> (any SpokenReplySpeechPlayer)? {
        let languageChoice = voiceLanguageChoice
        let nextReplySpeechPlayer = speechPlayer(for: languageChoice.replyVoice)
        guard nextReplySpeechPlayer !== speechPlayer else { return nextReplySpeechPlayer }
        if speechPlayer?.isSpeaking == true {
            guard replacingReplyStillSpeaking else { return nextReplySpeechPlayer }
            // Cut off, as by any stop: a card it hadn't reached shows now.
            stopSpeakingImmediately()
        }
        speechPlayer = nextReplySpeechPlayer
        CognifyDebugLog.write("🔈 Voice switched for the student's language: \(languageChoice.logDescription)")
        return nextReplySpeechPlayer
    }

    /// Restores the chat open last time (or the most recent, or a new one).
    private func loadChatsAfterBridgeBecameReady() async {
        do {
            try await claudeBridgeClient.setModel(modelAlias: selectedModelAlias)
            try await claudeBridgeClient.setPreferences(screenshotNamingEnabled: screenshotNamingEnabled, obsidianVaultPath: obsidianVaultPath)
            chatSummaries = try await claudeBridgeClient.listChats()
            let savedActiveChatSessionID = UserDefaults.standard.string(forKey: Self.activeChatSessionIDDefaultsKey)
            let chatToOpen = chatSummaries.first(where: { $0.sessionId == savedActiveChatSessionID }) ?? chatSummaries.first
            if let chatToOpen {
                // After a bridge restart the same chat may already be on
                // screen; reload it so it matches what the bridge saved.
                await openChat(sessionID: chatToOpen.sessionId, marksAsRead: false, forceReload: true)
            } else {
                await createNewChat()
            }
        } catch {
            lastErrorMessage = "Could not load chats: \(error.localizedDescription)"
        }
    }

    // MARK: - Chats

    /// Makes `sessionID` the active chat everywhere (island, full app, overlay).
    /// - Parameter marksAsRead: false when restoring the last chat at launch,
    ///   which the user hasn't looked at yet.
    /// The chat most recently asked for; an older open that finishes later loses.
    private var latestRequestedChatSessionID: String?

    func openChat(sessionID: String, marksAsRead: Bool = true, forceReload: Bool = false) async {
        latestRequestedChatSessionID = sessionID
        guard forceReload || sessionID != activeChatSessionID || activeChatMessages.isEmpty else {
            if marksAsRead { markActiveChatReadIfUnread() }
            return
        }
        cancelActiveReplyIfAny()
        retireActiveChatGuideIfSwitching(to: sessionID)
        do {
            let (openedChat, chatMessages) = try await claudeBridgeClient.openChat(sessionID: sessionID)
            // Another chat was opened while this one loaded: that one wins.
            if let latestRequestedSessionID = latestRequestedChatSessionID, latestRequestedSessionID != sessionID { return }
            upsertChatSummary(openedChat)
            showChat(openedChat.sessionId, messages: chatMessages)
            if marksAsRead { markActiveChatReadIfUnread() }
        } catch {
            lastErrorMessage = "Could not open chat: \(error.localizedDescription)"
        }
    }

    /// - Parameter projectID: the project the new chat belongs to (Phase 6), or nil for an ungrouped chat.
    func createNewChat(inProject projectID: String? = nil) async {
        cancelActiveReplyIfAny()
        retireActiveChatGuideIfSwitching(to: nil)
        do {
            let createdChat = try await claudeBridgeClient.createChat(projectID: projectID)
            upsertChatSummary(createdChat)
            showChat(createdChat.sessionId, messages: [])
        } catch {
            lastErrorMessage = "Could not create chat: \(error.localizedDescription)"
        }
    }

    private func showChat(_ sessionID: String, messages chatMessages: [CompanionChatMessage]) {
        activeChatSessionID = sessionID
        activeChatMessages = chatMessages
        activeChatScreenshotsByNumber = [:]
        activeChatScreenshotsFolderPath = chatSummaries.first(where: { $0.sessionId == sessionID })
            .map { ($0.folderPath as NSString).appendingPathComponent("screenshots") }
        Task { await loadScreenshots(forChat: sessionID) }
        activeChatGuide = nil
        Task { await loadGuide(forChat: sessionID) }
        canvasSession.chatDidChange(to: sessionID)
        projectsSession.chatDidChange(to: sessionID)
        // Drawing still being paced, and what was heard of a cut-off reply, belong to the old chat.
        typedCanvasPacer.dropWaitingActions()
        interruptedReplyHeardText = nil
        // So does a lesson unit still being spoken (one that started while this
        // chat opened): it stops here, and the bridge pauses it in its chat.
        if activeTurnIsLesson || lessonTurnAwaitingPlayback != nil || lessonSpeechWaitingForPreviousReply != nil {
            stopSpeakingImmediately()
            if activityState == .thinking || activityState == .speaking { activityState = .idle }
        }
        lessonTurnAwaitingPlayback = nil
        lessonTurnStartedUnheard = false
        activeTurnIsLesson = false
        hasActiveTurnStarted = false
        activeLessonTurnUnit = nil
        activeTurnID = nil
        streamingReplyText = ""
        isReplyInProgress = false
        lastErrorMessage = nil
        UserDefaults.standard.set(sessionID, forKey: Self.activeChatSessionIDDefaultsKey)
    }

    // MARK: - Quick Step Guide

    private func loadGuide(forChat sessionID: String) async {
        guard let loadedGuide = try? await claudeBridgeClient.getGuide(sessionID: sessionID),
              sessionID == activeChatSessionID else { return }
        activeChatGuide = loadedGuide
    }

    /// One guide at a time, the active chat's (the user, 2026-10-17: most
    /// tasks don't run across chats, and the chat remembers anyway, so a
    /// new guide is one question away). Leaving a chat retires its guide;
    /// guide.json keeps it.
    private func retireActiveChatGuideIfSwitching(to nextSessionID: String?) {
        guard let previousSessionID = activeChatSessionID, previousSessionID != nextSessionID,
              activeChatGuide != nil else { return }
        activeChatGuide = nil
        Task { try? await claudeBridgeClient.retireGuide(sessionID: previousSessionID, reason: "chat_switched") }
    }

    /// Ticks or unticks a step. Shown at once; the bridge's guide_updated confirms it.
    func setGuideStep(_ stepID: String, done: Bool) {
        guard let activeChatSessionID, var guide = activeChatGuide,
              let stepIndex = guide.steps.firstIndex(where: { $0.id == stepID }) else { return }
        guide.steps[stepIndex].done = done
        activeChatGuide = guide
        // Done with one: the pointer moves on to the next step's target.
        if done, let nextStep = guide.currentStep, nextStep.target != nil {
            pointAtGuideStep(nextStep.id, isExplicit: true)
        }
        Task {
            do {
                try await claudeBridgeClient.setGuideStepDone(sessionID: activeChatSessionID, guideID: guide.id, stepID: stepID, done: done)
            } catch {
                lastErrorMessage = "Could not update the guide: \(error.localizedDescription)"
                await loadGuide(forChat: activeChatSessionID)
            }
        }
    }

    // MARK: Editing the guide

    /// The user's edits show at once; the bridge's reply (and guide_updated) confirms them.
    func editGuideStep(_ stepID: String, text: String) {
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedText.isEmpty, let activeChatSessionID, var guide = activeChatGuide,
              let stepIndex = guide.steps.firstIndex(where: { $0.id == stepID }),
              guide.steps[stepIndex].text != trimmedText else { return }
        guide.steps[stepIndex].text = trimmedText
        activeChatGuide = guide
        let guideID = guide.id
        runGuideEdit(sessionID: activeChatSessionID) { try await $0.editGuideStep(sessionID: activeChatSessionID, guideID: guideID, stepID: stepID, text: trimmedText) }
    }

    /// After `afterStepID`, or at the end when it's nil. Shown when the bridge replies (it makes the step's ID).
    func addGuideStep(after afterStepID: String?, text: String) {
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedText.isEmpty, let activeChatSessionID, let guideID = activeChatGuide?.id else { return }
        runGuideEdit(sessionID: activeChatSessionID) { try await $0.addGuideStep(sessionID: activeChatSessionID, guideID: guideID, afterStepID: afterStepID, text: trimmedText) }
    }

    func removeGuideStep(_ stepID: String) {
        guard let activeChatSessionID, var guide = activeChatGuide else { return }
        guide.steps.removeAll { $0.id == stepID }
        activeChatGuide = guide
        guideStepAnswers[stepID] = nil
        if guideQuestionStepID == stepID { closeGuideQuestion() }
        let guideID = guide.id
        runGuideEdit(sessionID: activeChatSessionID) { try await $0.removeGuideStep(sessionID: activeChatSessionID, guideID: guideID, stepID: stepID) }
    }

    /// Drag and drop: the step goes in just above the target step (where the
    /// drop line is drawn), whether it was dragged up or down.
    func moveGuideStep(_ movedStepID: String, to targetStepID: String) {
        guard movedStepID != targetStepID, let activeChatSessionID, var guide = activeChatGuide,
              let fromIndex = guide.steps.firstIndex(where: { $0.id == movedStepID }) else { return }
        let movedStep = guide.steps.remove(at: fromIndex)
        guard let targetIndex = guide.steps.firstIndex(where: { $0.id == targetStepID }) else { return }
        guide.steps.insert(movedStep, at: targetIndex)
        activeChatGuide = guide
        let stepIDs = guide.steps.map(\.id)
        let guideID = guide.id
        runGuideEdit(sessionID: activeChatSessionID) { try await $0.reorderGuideSteps(sessionID: activeChatSessionID, guideID: guideID, stepIDs: stepIDs) }
    }

    private func runGuideEdit(sessionID: String, _ edit: @escaping (ClaudeBridgeClient) async throws -> QuickStepGuide?) {
        Task {
            do {
                let updatedGuide = try await edit(claudeBridgeClient)
                if sessionID == activeChatSessionID, let updatedGuide { activeChatGuide = updatedGuide }
            } catch {
                lastErrorMessage = "Could not update the guide: \(error.localizedDescription)"
                await loadGuide(forChat: sessionID)
            }
        }
    }

    private func highlightChangedGuideSteps(_ changedStepIDs: [String]) {
        recentlyChangedGuideStepIDs.formUnion(changedStepIDs)
        changedStepHighlightClearTask?.cancel()
        changedStepHighlightClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.changedStepHighlightNanoseconds)
            guard !Task.isCancelled else { return }
            self?.recentlyChangedGuideStepIDs = []
        }
    }

    // MARK: Pointing at a step's target

    /// Flies the pointer to the step's target on screen (GuideStepTargetFinder).
    /// Hover (`isExplicit` false) tries Accessibility and text recognition and
    /// stays quiet if they miss; a click or a tick also asks Haiku, and says
    /// so when the target isn't on screen.
    func pointAtGuideStep(_ stepID: String, isExplicit: Bool) {
        guard let step = activeChatGuide?.steps.first(where: { $0.id == stepID }),
              let targetLabel = step.target, !targetLabel.isEmpty else { return }
        // Already pointing there: hovering again changes nothing.
        if !isExplicit, pointedGuideStepID == stepID, pointerTarget != nil { return }
        if !isExplicit, guideStepBeingLocatedID == stepID { return }
        guideStepPointingTask?.cancel()
        guideStepBeingLocatedID = stepID
        let stepText = step.text
        guideStepPointingTask = Task { [weak self] in
            let foundTarget = await self?.locateGuideTarget(targetLabel, stepText: stepText, asksHaiku: isExplicit)
            guard let self, !Task.isCancelled else { return }
            self.guideStepBeingLocatedID = nil
            if let foundTarget {
                CognifyDebugLog.write("👉 Step target \"\(targetLabel)\" found by \(foundTarget.method) at (\(Int(foundTarget.globalPoint.x)), \(Int(foundTarget.globalPoint.y)))")
                self.showPointer(at: foundTarget.globalPoint, displayFrame: foundTarget.displayFrame, label: targetLabel)
                self.pointedGuideStepID = stepID
            } else if isExplicit {
                CognifyDebugLog.write("👉 Step target \"\(targetLabel)\" not found on screen")
                self.showOverlayNotice("Can't see “\(targetLabel)” on screen. Open the window it's in, or ask about this step.", isProblem: true)
            }
        }
    }

    func cancelGuideStepPointing() {
        guard guideStepBeingLocatedID != nil else { return }
        guideStepPointingTask?.cancel()
        guideStepPointingTask = nil
        guideStepBeingLocatedID = nil
    }

    private func locateGuideTarget(_ targetLabel: String, stepText: String, asksHaiku: Bool) async -> FoundGuideTarget? {
        let searchStartedAt = Date()
        // 1. Accessibility (Cognify already has it, for the hotkey).
        if AXIsProcessTrusted(), let processID = AccessibilityTargetSearch.userApplicationProcessID() {
            let screenFrames = NSScreen.screens.map(\.frame)
            let primaryScreenHeight = NSScreen.screens.first?.frame.height ?? 0
            let accessibilityTarget = await Task.detached(priority: .userInitiated) {
                AccessibilityTargetSearch.find(label: targetLabel, inProcess: processID, screenFrames: screenFrames, primaryScreenHeight: primaryScreenHeight)
            }.value
            CognifyDebugLog.write("🔎 Accessibility search for \"\(targetLabel)\": \(accessibilityTarget == nil ? "no match" : "found") in \(Int(Date().timeIntervalSince(searchStartedAt) * 1000)) ms")
            if let accessibilityTarget { return accessibilityTarget }
        }
        guard !Task.isCancelled, ScreenCaptureService.hasScreenRecordingPermission,
              let screenSet = try? await screenCaptureService.captureAllDisplays() else { return nil }
        defer { ScreenCaptureService.deleteStagedFiles(of: screenSet) }

        // 2. Text on screen, read on this Mac.
        let recognizedTarget = await Task.detached(priority: .userInitiated) {
            TextRecognitionTargetSearch.find(label: targetLabel, in: screenSet)
        }.value
        CognifyDebugLog.write("🔎 Text recognition for \"\(targetLabel)\": \(recognizedTarget == nil ? "no match" : "found") at \(Int(Date().timeIntervalSince(searchStartedAt) * 1000)) ms")
        if let recognizedTarget { return recognizedTarget }

        // 3. Haiku looks at the screen (seconds), only when asked.
        guard asksHaiku, !Task.isCancelled else { return nil }
        showOverlayNotice("Looking for “\(targetLabel)”…", isProblem: false)
        // The capture leaves the Mac only now, for Haiku: that's when the edges flash.
        flashScreenEdgesForScreenCapture()
        guard let haikuPoint = try? await claudeBridgeClient.locateOnScreen(targetLabel: targetLabel, stepText: stepText, displays: screenSet.displays) else {
            CognifyDebugLog.write("🔎 Haiku couldn't see \"\(targetLabel)\" (\(Int(Date().timeIntervalSince(searchStartedAt) * 1000)) ms)")
            return nil
        }
        if overlayNoticeText?.hasPrefix("Looking for") == true { overlayNoticeText = nil }
        let displayFrame = NSScreen.screens.first(where: { $0.frame.contains(haikuPoint) })?.frame ?? NSScreen.screens.first?.frame ?? .zero
        CognifyDebugLog.write("🔎 Haiku found \"\(targetLabel)\" in \(Int(Date().timeIntervalSince(searchStartedAt) * 1000)) ms")
        return FoundGuideTarget(globalPoint: haikuPoint, displayFrame: displayFrame, method: "Haiku")
    }

    // MARK: Asking from the guide

    func openGuideQuestion(stepID: String, surface: QuickStepGuideCard.Style) {
        guideQuestionStepID = stepID
        guideQuestionSurface = surface
    }

    func closeGuideQuestion() {
        guideQuestionStepID = nil
        guideQuestionSurface = nil
    }

    /// The card holding the ask field went away (the island closed, the floating guide docked).
    func closeGuideQuestion(ifOpenIn surface: QuickStepGuideCard.Style) {
        guard guideQuestionSurface == surface else { return }
        closeGuideQuestion()
    }

    static func guideTextFieldDidAppear() {
        openGuideTextFieldCount += 1
    }

    static func guideTextFieldDidDisappear() {
        openGuideTextFieldCount = max(0, openGuideTextFieldCount - 1)
    }

    /// Typed in a step's ask field.
    func askAboutGuideStep(_ stepID: String, question: String) {
        let trimmedQuestion = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedQuestion.isEmpty else { return }
        closeGuideQuestion()
        Task { await sendMessageToClaude(messageText: trimmedQuestion, inputMode: .typed, aboutStepID: stepID) }
    }

    /// The ask field's mic, held: push-to-talk about this step.
    func beginGuideVoiceQuestion(stepID: String) {
        guideQuestionStepID = stepID
        handlePushToTalkPressed(armsAtOnce: true)
    }

    func endGuideVoiceQuestion() {
        handlePushToTalkReleased()
    }

    func dismissGuideStepAnswer(_ stepID: String) {
        guideStepAnswers[stepID] = nil
    }

    func requestOpenChat() {
        openChatRequests.send()
    }

    /// A guide read out loud still has steps Claude hasn't said.
    private var hasMoreGuideStepsToSpeak: Bool {
        guard let activeChatGuide, activeChatGuide.id == spokenGuideID else { return false }
        return spokenGuideStepCount < activeChatGuide.steps.count
    }

    /// Asks Claude to say the next three steps, as a spoken turn ("Next steps: 4–6 of 8").
    /// The persona reads exactly those, by position in the guide as it is now.
    private func speakNextGuideSteps() {
        guard let activeChatGuide else { return }
        let firstStepNumber = spokenGuideStepCount + 1
        let lastStepNumber = min(activeChatGuide.steps.count, spokenGuideStepCount + Self.spokenGuideStepsPerReply)
        spokenGuideStepCount = lastStepNumber
        let messageText = firstStepNumber == lastStepNumber
            ? "Next step: \(firstStepNumber) of \(activeChatGuide.steps.count)"
            : "Next steps: \(firstStepNumber)–\(lastStepNumber) of \(activeChatGuide.steps.count)"
        activityState = .thinking
        Task { await sendMessageToClaude(messageText: messageText, inputMode: .voice) }
    }

    /// Pops the guide out into its floating panel (pop-out button, or a drag out of the island).
    func floatGuide(followingMouse: Bool) {
        guard activeChatGuide != nil else { return }
        floatingGuideFollowsMouse = followingMouse
        isGuideFloating = true
    }

    /// Back into the island (the panel's dock button).
    func dockGuide() {
        isGuideFloating = false
        closeGuideQuestion(ifOpenIn: .floating)
    }

    /// The guide's ×: retired as "closed" (guide.json keeps it).
    func closeGuide() {
        guard let activeChatSessionID, activeChatGuide != nil else { return }
        activeChatGuide = nil
        Task { try? await claudeBridgeClient.retireGuide(sessionID: activeChatSessionID, reason: "closed") }
    }

    /// Renames the chat; its folder in ~/Documents/Cognify/chats takes the new name.
    func renameChat(sessionID: String, to newTitle: String) async {
        let trimmedTitle = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedTitle.isEmpty else { return }
        do {
            upsertChatSummary(try await claudeBridgeClient.renameChat(sessionID: sessionID, title: trimmedTitle))
        } catch {
            lastErrorMessage = "Could not rename chat: \(error.localizedDescription)"
        }
    }

    /// Moves the chat's folder to the Trash. If it was the active chat, the
    /// next most recent chat opens (or a new one).
    func deleteChat(sessionID: String) async {
        let wasActiveChat = sessionID == activeChatSessionID
        if wasActiveChat { cancelActiveReplyIfAny() }
        do {
            try await claudeBridgeClient.deleteChat(sessionID: sessionID)
            removeDeletedChat(sessionID)
        } catch {
            lastErrorMessage = "Could not delete chat: \(error.localizedDescription)"
        }
    }

    private func removeDeletedChat(_ sessionID: String) {
        chatSummaries.removeAll { $0.sessionId == sessionID }
        guard sessionID == activeChatSessionID else { return }
        activeChatSessionID = nil
        activeChatMessages = []
        activeChatGuide = nil
        // The lesson controls belong to the chat that's gone.
        projectsSession.chatDidChange(to: nil)
        Task {
            if let nextChat = chatSummaries.first {
                // Read only if a conversation view shows it: deleted from the
                // window while it shows Today or a subject's page, the next
                // chat becomes active there unseen.
                await openChat(sessionID: nextChat.sessionId, marksAsRead: isActiveChatOnScreen)
            } else {
                await createNewChat()
            }
        }
    }

    /// Conversation views call these from onAppear/onDisappear.
    func conversationViewDidAppear() {
        visibleConversationViewCount += 1
        markActiveChatReadIfUnread()
    }

    func conversationViewDidDisappear() {
        visibleConversationViewCount = max(0, visibleConversationViewCount - 1)
    }

    private func markActiveChatReadIfUnread() {
        guard let activeChatSummary, activeChatSummary.hasUnreadReply else { return }
        let sessionID = activeChatSummary.sessionId
        Task { try? await claudeBridgeClient.markRead(sessionID: sessionID) } // chat_updated follows
    }

    private func upsertChatSummary(_ chatSummary: CompanionChatSummary) {
        chatSummaries.removeAll { $0.sessionId == chatSummary.sessionId }
        chatSummaries.append(chatSummary)
        chatSummaries.sort { $0.updatedAt > $1.updatedAt }
    }

    // MARK: - Sending Messages

    /// The composer's message: typed, or as if spoken while text-voice is on.
    func sendTypedMessage(_ messageText: String) {
        sendMessage(messageText, inputMode: textVoiceModeEnabled ? .voice : .typed)
    }

    /// Sends `text` to the active chat as typed, or as if it had been spoken:
    /// a `.voice` message's reply is spoken, with its pointing and drawing in
    /// step with the voice (the welcome tour's sample lesson sends its request
    /// that way). Nobody pressed the talk key for it, so the island shows
    /// "thinking" from now and the voice is opened ahead here. Empty text sends nothing.
    func sendMessage(_ text: String, inputMode: CompanionTurnInputMode) {
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedText.isEmpty else { return }
        if inputMode == .voice {
            // No key release to time it from.
            voiceTurnLatencyRecorder.discardCurrentTurn()
            // A voice turn of the student's own still under way keeps its state.
            if activityState != .listening, activityState != .transcribing { activityState = .thinking }
            chooseSpeechPlayerForStudentsLanguage(replacingReplyStillSpeaking: false)?.prepareForReply()
        }
        Task { await sendMessageToClaude(messageText: trimmedText, inputMode: inputMode) }
    }

    /// Sends one message to the active chat (creating a chat if needed).
    /// Sending while a reply streams interrupts it; the bridge keeps the
    /// message log in order. The reply arrives as bridge events.
    /// `tutorTurnAction`: a tutor action (an answer, a hint request…) sent as
    /// this turn instead of a plain message; its reply goes to `learning`.
    private func sendMessageToClaude(
        messageText: String,
        inputMode: CompanionTurnInputMode,
        aboutStepID: String? = nil,
        tutorTurnAction: TutorTurnAction? = nil
    ) async {
        if activeChatSessionID == nil {
            await createNewChat()
        }
        guard let activeChatSessionID else {
            // A tutor action that can't go is the card's to say (it stops waiting for a reply).
            if tutorTurnAction != nil { learning.handleTutorActionFailure(Self.tutorActionNotSentError) }
            if inputMode == .voice { activityState = .idle }
            return
        }
        // Messages get ready one at a time, in the order they were sent: two
        // at once would both capture the live screen, and could reach the
        // bridge in the wrong order.
        await waitForTurnToPrepareMessage()
        // Claude sees the canvas as it is. Before anything else (the turn
        // doesn't exist yet, so an interrupt can't fall between): a finished
        // reply's drawing still waiting to be paced is drawn now, every
        // change is saved, and a drawing on the live screen is captured with it.
        if !isReplyInProgress { typedCanvasPacer.runAllWaitingActionsNow() }
        await canvasSession.flushPendingReports()
        var liveCanvasScreenSet: CapturedScreenSet?
        if canvasSession.isActiveCanvasLive, canvasSession.userChangedLiveCanvasSinceLastMessage {
            // At most 3 s: a stuck capture must never hold this message (and every one after it).
            liveCanvasScreenSet = await captureScreenWithLiveDrawing(timeoutSeconds: 3)
        }
        // The user switched chats while that was saving: this message belonged
        // to the old one. It isn't sent; the user is told (with what they wrote).
        guard activeChatSessionID == self.activeChatSessionID else {
            liveCanvasScreenSet.map(ScreenCaptureService.deleteStagedFiles(of:))
            finishPreparingMessage()
            if tutorTurnAction != nil {
                // A card's button, not typing: nothing goes back in a text
                // field (it would land in another chat's composer). The card
                // stops waiting for a reply, so it works again back in its chat.
                learning.handleTutorActionFailure(Self.tutorActionNotSentError)
            } else if inputMode == .voice {
                activityState = .idle
                reportVoiceProblem("Not sent: the chat changed while it was being sent", islandTitle: "Not sent")
            } else {
                unsentTypedMessage = messageText
                lastErrorMessage = "Not sent: the chat changed while it was being sent. It's back in the text field."
            }
            return
        }
        // A typed reply that finished while that was saving: its drawing still
        // waiting to be paced is drawn now (Claude is told it was drawn).
        if !isReplyInProgress { typedCanvasPacer.runAllWaitingActionsNow() }

        rememberHeardTextIfSpeaking()
        stopSpeakingImmediately()
        clearPointerTarget()
        // A reply still streaming is superseded by this message (the bridge
        // interrupts it); it ends here, with what it had, before the new one starts.
        settleReplyInProgressLocally()
        // A lesson unit whose voice was still playing is cut off by the message
        // itself: the bridge pauses the lesson at what was heard (sent below).
        lessonTurnAwaitingPlayback = nil
        let turnID = "turn-\(UUID().uuidString.lowercased())"
        activeTurnID = turnID
        hasActiveTurnStarted = false
        activeTurnSpeechReplyID = nil
        activeTurnInputMode = inputMode
        answeringGuideStepID = aboutStepID
        if let aboutStepID { guideStepAnswers[aboutStepID] = GuideStepAnswer(text: "", isFinished: false) }
        activeTurnTakenScreenshotNumbers = []
        activeChatMessages.append(CompanionChatMessage(
            role: "user",
            text: messageText,
            inputMode: inputMode.rawValue,
            completionStatus: nil,
            timestamp: ISO8601DateFormatter().string(from: Date())
        ))
        let sentMessageIndex = activeChatMessages.count - 1
        streamingReplyText = ""
        isReplyInProgress = true
        lastErrorMessage = nil

        // Screenshot-chord (fn+S) captures go with this message, whether typed or spoken
        // (a tutor action carries none: they wait for the next message).
        let attachedScreenSets = tutorTurnAction == nil ? queuedManualScreenSets : []
        if tutorTurnAction == nil { queuedManualScreenSets = [] }
        let canvasState = canvasSession.stateForMessage
        canvasSession.didSendMessage()
        // A lesson unit that started unheard is the one this message cuts off:
        // nothing of it was heard. What was heard of an earlier reply would be
        // taken as a place in this unit, so it goes as "" (none at all goes as
        // nothing, which the bridge reads the same way).
        let heardTextOfInterruptedReply = lessonTurnStartedUnheard && interruptedReplyHeardText != nil ? "" : interruptedReplyHeardText
        interruptedReplyHeardText = nil
        lessonTurnStartedUnheard = false
        // The next message may get ready now: this one's line goes to the
        // bridge below before this task waits for anything (so they stay in order).
        finishPreparingMessage()
        do {
            if let tutorTurnAction {
                let tutorReply = try await claudeBridgeClient.runTutorTurn(
                    tutorTurnAction,
                    sessionID: activeChatSessionID,
                    turnID: turnID,
                    inputMode: inputMode,
                    canvasState: canvasState,
                    interruptedReplyHeardText: heardTextOfInterruptedReply
                )
                learning.handleTutorActionReply(tutorReply)
                return
            }
            let sendResult = try await claudeBridgeClient.sendMessage(
                sessionID: activeChatSessionID,
                messageText: messageText,
                inputMode: inputMode,
                attachedScreenSets: attachedScreenSets,
                aboutStepID: aboutStepID,
                turnID: turnID,
                interruptedReplyHeardText: heardTextOfInterruptedReply,
                canvasState: canvasState,
                liveCanvasScreenSet: liveCanvasScreenSet
            )
            if !sendResult.attachedScreenshotNumbers.isEmpty, activeChatMessages.indices.contains(sentMessageIndex) {
                activeChatMessages[sentMessageIndex].screenshotNumbers = sendResult.attachedScreenshotNumbers
            }
        } catch {
            if tutorTurnAction != nil { learning.handleTutorActionFailure(error) }
            // Keep the captures for the next attempt.
            queuedManualScreenSets = attachedScreenSets + queuedManualScreenSets
            guard activeTurnID == turnID else { return }
            activeTurnID = nil
            isReplyInProgress = false
            if inputMode == .voice {
                activityState = .idle
                reportVoiceProblem("Could not send: \(error.localizedDescription)", islandTitle: "Couldn't send")
            } else {
                lastErrorMessage = "Could not send: \(error.localizedDescription)"
            }
        }
    }

    /// A tutor action (a card's Check, Hint…) that never went: the chat
    /// changed while it was getting ready, or there was no chat to send it in.
    private static let tutorActionNotSentError = ClaudeBridgeError(message: "Not sent: you left the session's chat while it was being sent. Try it again there.")

    /// The screen with the user's live drawing on it, for the message; nil
    /// when the capture fails or takes longer than `timeoutSeconds` (the
    /// message then goes without it). A race, not a task group: a group would
    /// wait for a stuck capture before returning.
    private func captureScreenWithLiveDrawing(timeoutSeconds: Double) async -> CapturedScreenSet? {
        let windowNumbers = liveCanvasWindowNumbers()
        let captureService = screenCaptureService
        let answer = OneTimeAnswer<CapturedScreenSet?>()
        return await withCheckedContinuation { continuation in
            answer.continuation = continuation
            Task { [weak self] in
                do {
                    let screenSet = try await captureService.captureAllDisplays(includingCognifyWindowNumbers: windowNumbers)
                    // Too late: the message went without it (and nobody looked, so no flash).
                    if answer.give(screenSet) {
                        self?.flashScreenEdgesForScreenCapture()
                    } else {
                        ScreenCaptureService.deleteStagedFiles(of: screenSet)
                    }
                } catch {
                    CognifyDebugLog.write("🎨 Couldn't capture the screen with the drawing: \(error.localizedDescription)")
                    answer.give(nil)
                }
            }
            Task {
                try? await Task.sleep(nanoseconds: UInt64(timeoutSeconds * 1_000_000_000))
                if answer.give(nil) { CognifyDebugLog.write("🎨 The screen capture with the drawing didn't come in \(timeoutSeconds) s: sent without it") }
            }
        }
    }

    // MARK: One message getting ready at a time

    private var isPreparingMessage = false
    private var messagesWaitingToPrepare: [CheckedContinuation<Void, Never>] = []

    private func waitForTurnToPrepareMessage() async {
        guard isPreparingMessage else {
            isPreparingMessage = true
            return
        }
        await withCheckedContinuation { messagesWaitingToPrepare.append($0) }
    }

    /// The next waiting message starts getting ready once this task next waits.
    private func finishPreparingMessage() {
        if messagesWaitingToPrepare.isEmpty {
            isPreparingMessage = false
        } else {
            messagesWaitingToPrepare.removeFirst().resume()
        }
    }

    /// Silences speech instantly and interrupts the reply in progress, if any.
    /// The partial reply stays in the chat, marked as interrupted.
    func cancelActiveReplyIfAny() {
        // A lesson unit whose text is all here but that's still being
        // presented (its voice playing, or waiting for the reply before it)
        // is cut off too. Told so, the bridge pauses the lesson at it (a
        // message that follows says how much was heard); untold, the lesson
        // would stay "presenting" and play would do nothing.
        let isPresentingFinishedLessonTurn = !isReplyInProgress
            && (lessonTurnAwaitingPlayback != nil || lessonSpeechWaitingForPreviousReply != nil)
        // Stopped by a button rather than the hotkey, a unit still keeps what
        // was heard of it, so it carries on from there (as after the hotkey).
        if activeTurnIsLesson || isPresentingFinishedLessonTurn { rememberHeardTextIfSpeaking() }
        lessonTurnAwaitingPlayback = nil
        stopSpeakingImmediately()
        if activityState == .thinking || activityState == .speaking {
            activityState = .idle
        }
        if isPresentingFinishedLessonTurn, let activeChatSessionID {
            Task { try? await claudeBridgeClient.cancelTurn(sessionID: activeChatSessionID) }
        }
        guard isReplyInProgress, let activeChatSessionID else { return }
        Task {
            try? await claudeBridgeClient.cancelTurn(sessionID: activeChatSessionID)
        }
        // Ends here; its late text, points and turn_finished are ignored.
        settleReplyInProgressLocally()
    }

    /// Ends the reply in progress on this side: its text so far stays in the
    /// chat as an interrupted reply (the bridge saves the same thing to
    /// messages.jsonl), a guide answer keeps what it had, and the turn stops
    /// being active so nothing more from it is shown, spoken or pointed at.
    private func settleReplyInProgressLocally(completionStatus: String = "interrupted") {
        // A lesson unit waiting to be spoken after the reply before it belongs
        // to the turn ending here (a card that waited with it shows now).
        if lessonSpeechWaitingForPreviousReply != nil {
            lessonSpeechWaitingForPreviousReply = nil
            showAllTutorCardsWaitingForVoice()
        }
        guard isReplyInProgress || activeTurnID != nil else { return }
        if !streamingReplyText.isEmpty {
            activeChatMessages.append(CompanionChatMessage(
                role: "assistant",
                text: streamingReplyText,
                inputMode: activeTurnInputMode.rawValue,
                completionStatus: completionStatus,
                screenshotNumbers: activeTurnTakenScreenshotNumbers.isEmpty ? nil : activeTurnTakenScreenshotNumbers,
                canvasNumbers: activeTurnCanvasNumbers.isEmpty ? nil : activeTurnCanvasNumbers,
                timestamp: ISO8601DateFormatter().string(from: Date()),
                // A lesson unit cut off partway is still its unit's (as the bridge saves it).
                lessonUnitId: activeTurnIsLesson ? activeLessonTurnUnitID : nil
            ))
        }
        activeTurnIsLesson = false
        hasActiveTurnStarted = false
        activeLessonTurnUnit = nil
        // Drawing the voice hadn't reached yet stays undrawn (the bridge tells Claude next turn).
        typedCanvasPacer.dropWaitingActions()
        activeTurnCanvasNumbers = []
        if let answeringGuideStepID, var interruptedAnswer = guideStepAnswers[answeringGuideStepID] {
            interruptedAnswer.isFinished = true
            guideStepAnswers[answeringGuideStepID] = interruptedAnswer.text.isEmpty ? nil : interruptedAnswer
        }
        answeringGuideStepID = nil
        activeTurnID = nil
        activeTurnTakenScreenshotNumbers = []
        streamingReplyText = ""
        isReplyInProgress = false
    }
}

/// Resumes a continuation once: the first answer wins (a result or a timeout).
@MainActor
final class OneTimeAnswer<Value> {
    var continuation: CheckedContinuation<Value, Never>?

    /// False when an answer was already given.
    @discardableResult
    func give(_ value: Value) -> Bool {
        guard let continuation else { return false }
        self.continuation = nil
        continuation.resume(returning: value)
        return true
    }
}
