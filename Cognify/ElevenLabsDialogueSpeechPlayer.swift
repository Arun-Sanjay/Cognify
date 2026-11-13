//
//  ElevenLabsDialogueSpeechPlayer.swift
//  Cognify
//
//  Speaks voice replies in Kannada while they are still being written, as
//  ElevenLabsStreamingSpeechPlayer does in English, over ElevenLabs' Text to
//  Dialogue websocket with eleven_v4_turbo. Cognify's English socket only
//  takes Flash v2.5 and Multilingual v2, and neither speaks Kannada
//  (docs/languages/voice-and-speech.md §4). The messages, the PCM decoding
//  and the cue bookkeeping are plain values in ElevenLabsDialogueMessages.swift,
//  checked by tools/swift-checks/ElevenLabsDialogueChecks.swift.
//
//  Same public shape as the English player (`SpokenReplySpeechPlayer`, below),
//  so the coordinator can pick one player or the other per language:
//  sentences are cut by the same `SpokenSentenceSplitter` and flushed one by
//  one; audio is 24 kHz PCM16 into an AVAudioPlayerNode; the talk key pauses
//  and stops it; the output level drives the glow; cues tie the pointer to
//  the sentence being heard.
//
//  What differs, and why:
//  - One socket per reply. This socket is a single stream with no context
//    IDs, so after a stop, late audio from the old reply can't be told from
//    the new reply's. The socket is the context: stopping a reply cancels its
//    socket (the server then stops generating too), and only audio from the
//    current reply's socket is played.
//  - A standby socket. prepareForReply() (push-to-talk arming) opens the next
//    reply's socket and registers the voice while the user is still talking,
//    so the reply doesn't wait for the 310–435 ms connection (measured). A
//    standby unused for `standbySocketMaximumAgeSeconds` is closed.
//  - Keep-alives. The server closes a socket after a fixed 20 s without a
//    client message (the English socket's limit is configurable to 180 s), and
//    a reply can be quiet that long around a screenshot or a slow tool call.
//    Every open socket sends {"keep_alive":true} after 10 s of quiet.
//  - No warm-up. The English socket generates a throwaway character at arming;
//    here that audio would arrive on the reply's own stream. The first audio
//    came 195–504 ms after the text on a socket opened ahead (measured).
//  - The end of a reply is close_socket, then is_final, then the server closes.
//

import AVFoundation
import Foundation

/// What the coordinator needs from a voice, so it can hold either player:
/// `ElevenLabsStreamingSpeechPlayer` (English, Flash v2.5) or
/// `ElevenLabsDialogueSpeechPlayer` (Kannada, eleven_v4_turbo).
@MainActor
protocol SpokenReplySpeechPlayer: AnyObject {
    /// Called once per reply when its first audio buffer starts playing.
    var onFirstAudioStartedPlaying: (() -> Void)? { get set }
    /// Called when a finished reply has played out, with what `beginReply` returned. Never for a stopped reply.
    var onReplyPlaybackFinished: ((_ finishedReplyID: String) -> Void)? { get set }
    /// 0...1 loudness of the voice as it plays (~20 times a second), on the main actor.
    var onOutputLevel: ((Float) -> Void)? { get set }
    /// True while a reply is being spoken or still has audio queued.
    var isSpeaking: Bool { get }
    var isPausedForPossibleInterrupt: Bool { get }
    /// What the user has heard of the current reply so far.
    var heardTextOfCurrentReply: String { get }
    func prepareForReply()
    @discardableResult func beginReply() -> String
    func appendReplyText(_ textDelta: String)
    func finishReply()
    func pauseForPossibleInterrupt()
    func resumeAfterPossibleInterrupt()
    func stopImmediately()
    func runWhenSpeechReachesCurrentText(_ action: @escaping () -> Void)
}

extension ElevenLabsStreamingSpeechPlayer: SpokenReplySpeechPlayer {}

@MainActor
final class ElevenLabsDialogueSpeechPlayer: SpokenReplySpeechPlayer {
    var onFirstAudioStartedPlaying: (() -> Void)?
    var onReplyPlaybackFinished: ((_ finishedReplyID: String) -> Void)?
    var onOutputLevel: ((Float) -> Void)?

    private let elevenLabsAPIKey: String
    private let elevenLabsVoiceID: String
    /// ISO 639-1 ("kn"), or nil to let the model tell from the text. It's
    /// part of the socket's URL, so a change applies from the next socket: a
    /// standby opened with the old one is closed, and a reply still speaking
    /// keeps its own.
    var languageCode: String? {
        didSet {
            guard languageCode != oldValue else { return }
            standbySocket?.close()
            standbySocket = nil
        }
    }

    /// The largest message the socket accepts. The live messages were small
    /// (≤ 67 KB, a few characters of audio each), but the English socket once
    /// sent a whole sentence's audio in one message and URLSessionWebSocketTask's
    /// default 1 MiB limit closed it mid-reply (Curzor, 2026-11-12; see
    /// `ElevenLabsStreamingSpeechPlayer.maximumTTSMessageBytes`). 16 MiB is
    /// over four minutes of 24 kHz PCM16 in one message.
    private static let maximumDialogueMessageBytes = 16 * 1024 * 1024
    /// A standby socket (opened at push-to-talk arming) unused this long is
    /// closed. It covers a long question plus Claude's slowest start (the
    /// bridge gives up on a silent turn after 90 s); after that, the next
    /// reply opens its own.
    private static let standbySocketMaximumAgeSeconds: TimeInterval = 90
    /// ElevenLabs normally ends a reply with is_final; if it never comes, the
    /// reply would stay "speaking" forever and the pointer would never clear.
    private static let finalAudioWaitSeconds: TimeInterval = 10

    /// One reply's connection. Messages from any socket but the current
    /// reply's are ignored, which is how a stopped reply's late audio is dropped.
    private final class DialogueSocket {
        let webSocketTask: URLSessionWebSocketTask
        let openedAt = Date()
        var lastClientMessageSentAt = Date()
        var hasSentCloseSocket = false
        var keepAliveTask: Task<Void, Never>?

        init(webSocketTask: URLSessionWebSocketTask) {
            self.webSocketTask = webSocketTask
        }

        func close() {
            keepAliveTask?.cancel()
            webSocketTask.cancel(with: .normalClosure, reason: nil)
        }
    }

    /// One long-lived URLSession; never recreated per socket (see the Scribe provider for why).
    private let webSocketURLSession = URLSession(configuration: .default)
    /// Opened ahead for the next reply.
    private var standbySocket: DialogueSocket?
    /// The current reply's socket.
    private var replySocket: DialogueSocket?

    private let audioEngine = AVAudioEngine()
    private let audioPlayerNode = AVAudioPlayerNode()
    private let playbackAudioFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: ElevenLabsDialogueMessages.outputSampleRate,
        channels: 1,
        interleaved: false
    )!

    /// The reply being spoken (what `beginReply` returned).
    private var currentReplyID: String?
    private var unspokenReplyText = ""
    private var hasCurrentReplyFinishedStreamingText = false
    private var hasCurrentReplyReceivedFinalAudio = false
    private var hasStartedPlayingCurrentReply = false
    /// Whether any sentence of the current reply has been sent for synthesis.
    private var hasSentTextForCurrentReply = false
    private var scheduledAudioBufferCount = 0
    private var sampleDecoder = PCM16LittleEndianSampleDecoder()
    /// Bumped whenever queued audio is discarded (stop, or the engine being
    /// reset by a device change), so completion callbacks from discarded
    /// buffers are ignored instead of corrupting scheduledAudioBufferCount.
    private var playbackGeneration = 0
    private var audioEngineConfigurationObserver: NSObjectProtocol?
    /// Which buffer holds which text, and when each pointer cue runs.
    private var speechCues = SpeechCueTimeline<() -> Void>()
    private var nextAudioBufferIdentifier = 0
    /// Paused by a talk-key (fn) press that may still turn out to be the
    /// screenshot chord, fn+S; new audio queues but doesn't start playing.
    private(set) var isPausedForPossibleInterrupt = false
    /// When the last audio message for the current reply arrived.
    private var lastAudioMessageReceivedAt = Date.distantPast
    private var finalAudioWatchdogTask: Task<Void, Never>?
    /// For the log: when the reply's first sentence went out, and whether its first audio has come back.
    private var firstSentenceSentAt: Date?
    private var hasReceivedFirstAudioForCurrentReply = false

    /// - Parameter languageCode: ISO 639-1 ("kn") to force the language, or
    ///   nil to let the model tell from the text. Both were accepted live; which
    ///   sounds right for Kanglish is for the user's ears to decide.
    init(elevenLabsAPIKey: String, elevenLabsVoiceID: String, languageCode: String?) {
        self.elevenLabsAPIKey = elevenLabsAPIKey
        self.elevenLabsVoiceID = elevenLabsVoiceID
        self.languageCode = languageCode
        audioEngine.attach(audioPlayerNode)
        // The throwing form (macOS 27) reports a failed connection instead of
        // raising an Objective-C exception; with no connection nothing plays,
        // so the log says why the voice is silent.
        do {
            try audioEngine.connectNode(audioPlayerNode, to: audioEngine.mainMixerNode, format: playbackAudioFormat)
        } catch {
            CognifyDebugLog.write("⚠️ Could not connect the Text to Dialogue speech player to the mixer: \(error)")
        }
        installOutputLevelTap()

        // The output device can change under a running engine (headphones
        // connected, a Bluetooth headset switching profile). macOS then stops
        // the engine and drops everything queued; recover instead of hanging.
        audioEngineConfigurationObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: audioEngine,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in self?.handleAudioEngineConfigurationChange() }
        }
    }

    /// Measures what the player node actually outputs, so the glow and the
    /// bars move with the voice the user hears (not with audio that's only queued).
    private func installOutputLevelTap() {
        let deliverOutputLevel: @Sendable (Float) -> Void = { [weak self] outputLevel in
            Task { @MainActor [weak self] in self?.onOutputLevel?(outputLevel) }
        }
        do {
            try audioPlayerNode.installAudioTap(
                onBus: 0,
                bufferSize: 1024,
                format: playbackAudioFormat,
                tapProvider: Self.makeOutputLevelTapProvider(deliver: deliverOutputLevel)
            )
        } catch {
            // Only the voice bars and the glow depend on it; speech still plays.
            CognifyDebugLog.write("⚠️ Could not install the Text to Dialogue speech output level tap: \(error)")
        }
    }

    /// Built outside the main actor: Core Audio calls the tap on its own
    /// thread, and a main-actor-isolated closure would trap there.
    nonisolated private static func makeOutputLevelTapProvider(
        deliver: @escaping @Sendable (Float) -> Void
    ) -> @Sendable (AVReadOnlyAudioPCMBuffer, AVAudioTime) -> Void {
        { playedBuffer, _ in deliver(normalizedLevel(of: playedBuffer)) }
    }

    /// RMS on the English player's fixed scale (−50 dBFS → 0, −12 dBFS → 1),
    /// so the glow looks the same whichever voice is speaking.
    nonisolated private static func normalizedLevel(of buffer: AVReadOnlyAudioPCMBuffer) -> Float {
        guard case .float(let samples) = buffer.channelData(0) else { return 0 }
        // Never past the span's end: indexing a Span out of range traps, on
        // the audio thread.
        let sampleCount = min(buffer.frameLength, samples.count)
        guard sampleCount > 0 else { return 0 }
        var sumOfSquares: Float = 0
        for sampleIndex in 0..<sampleCount {
            sumOfSquares += samples[sampleIndex] * samples[sampleIndex]
        }
        let rootMeanSquare = (sumOfSquares / Float(sampleCount)).squareRoot()
        let decibels = 20 * log10(max(rootMeanSquare, 0.000_01))
        return min(1, max(0, (decibels + 50) / 38))
    }

    /// True while a reply is being spoken or still has audio queued.
    var isSpeaking: Bool {
        currentReplyID != nil
    }

    // MARK: - Connection

    /// Opens the next reply's socket and registers the voice. Call on
    /// push-to-talk arming, so the connection is ready by the time Claude's
    /// first sentence arrives. A standby already open is kept.
    func prepareForReply() {
        if let standbySocket, !Self.hasOutlivedStandby(standbySocket) { return }
        standbySocket?.close()
        standbySocket = openSocket()
    }

    private static func hasOutlivedStandby(_ socket: DialogueSocket) -> Bool {
        Date().timeIntervalSince(socket.openedAt) > standbySocketMaximumAgeSeconds
    }

    private func openSocket() -> DialogueSocket {
        var webSocketRequest = URLRequest(url: ElevenLabsDialogueMessages.streamURL(languageCode: languageCode))
        webSocketRequest.setValue(elevenLabsAPIKey, forHTTPHeaderField: "xi-api-key")

        let newWebSocketTask = webSocketURLSession.webSocketTask(with: webSocketRequest)
        // Before resume(), so it holds from the first message (why: maximumDialogueMessageBytes).
        newWebSocketTask.maximumMessageSize = Self.maximumDialogueMessageBytes
        let socket = DialogueSocket(webSocketTask: newWebSocketTask)
        newWebSocketTask.resume()
        receiveNextMessage(on: socket)
        send(ElevenLabsDialogueMessages.sessionStartMessage(voiceID: elevenLabsVoiceID), on: socket)
        startKeepAlive(for: socket)
        return socket
    }

    /// Keeps a socket past the server's 20 s limit while it may still be
    /// needed: a standby until it's used or too old, a reply's socket until
    /// close_socket has gone out (the server then finishes and closes it).
    private func startKeepAlive(for socket: DialogueSocket) {
        socket.keepAliveTask = Task { [weak self, weak socket] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard let self, let socket else { return }
                let isStandby = socket === self.standbySocket
                let isReplySocketStillOpen = socket === self.replySocket && !socket.hasSentCloseSocket
                guard isStandby || isReplySocketStillOpen else { return }
                if isStandby, Self.hasOutlivedStandby(socket) {
                    CognifyDebugLog.write("🔈 Text to Dialogue voice: closing the standby socket, unused for \(Int(Self.standbySocketMaximumAgeSeconds)) s")
                    self.standbySocket = nil
                    socket.close()
                    return
                }
                if Date().timeIntervalSince(socket.lastClientMessageSentAt) >= ElevenLabsDialogueMessages.keepAliveIntervalSeconds {
                    self.send(ElevenLabsDialogueMessages.keepAliveMessage, on: socket)
                }
            }
        }
    }

    /// Ends the current reply's session at once: the server stops generating,
    /// and anything still in flight from it is never played.
    private func closeReplySocketNow() {
        replySocket?.close()
        replySocket = nil
    }

    // MARK: - Speaking a Reply

    /// Starts a new spoken reply. Any reply still playing is stopped first.
    /// - Returns: the reply's ID, which `onReplyPlaybackFinished` reports when it has played out.
    @discardableResult
    func beginReply() -> String {
        stopImmediately()
        startAudioEngineIfNeeded()

        let socketNote: String
        if let standbySocket, !Self.hasOutlivedStandby(standbySocket) {
            socketNote = "socket opened \(Int(Date().timeIntervalSince(standbySocket.openedAt) * 1000)) ms ago"
            replySocket = standbySocket
        } else {
            standbySocket?.close()
            socketNote = "no socket ready, opening one"
            replySocket = openSocket()
        }
        standbySocket = nil

        let replyID = UUID().uuidString
        currentReplyID = replyID
        unspokenReplyText = ""
        hasCurrentReplyFinishedStreamingText = false
        hasCurrentReplyReceivedFinalAudio = false
        hasStartedPlayingCurrentReply = false
        hasSentTextForCurrentReply = false
        sampleDecoder.reset()
        speechCues = SpeechCueTimeline()
        isPausedForPossibleInterrupt = false
        lastAudioMessageReceivedAt = Date()
        firstSentenceSentAt = nil
        hasReceivedFirstAudioForCurrentReply = false
        finalAudioWatchdogTask?.cancel()

        CognifyDebugLog.write("🔊 Speaking a reply on the Text to Dialogue voice (\(ElevenLabsDialogueMessages.kannadaModelID), language \(languageCode ?? "from the text"); \(socketNote); audio engine \(audioEngine.isRunning ? "running" : "stopped"))")
        return replyID
    }

    /// Feeds streamed reply text. Each complete sentence is sent immediately.
    func appendReplyText(_ textDelta: String) {
        guard currentReplyID != nil else { return }
        unspokenReplyText += textDelta
        sendCompleteSentencesFromUnspokenText()
    }

    /// The reply's text is complete: speak whatever is left and end the stream.
    func finishReply() {
        guard let currentReplyID else { return }
        sendUnspokenTailNow()
        hasCurrentReplyFinishedStreamingText = true
        CognifyDebugLog.write("🔊 Reply text complete; \(speechCues.sentCharacterCount) characters sent for speech, \(speechCues.receivedAlignmentCharacterCount) spoken so far")

        if hasSentTextForCurrentReply {
            // Everything was flushed already; the server answers with is_final once it's all sent.
            if let replySocket {
                send(ElevenLabsDialogueMessages.closeSocketMessage, on: replySocket)
                replySocket.hasSentCloseSocket = true
            }
        } else {
            // Nothing speakable, so no audio is coming: free the session now.
            hasCurrentReplyReceivedFinalAudio = true
            closeReplySocketNow()
        }
        finishReplyIfPlaybackDrained()
        startFinalAudioWatchdog(replyID: currentReplyID)
    }

    private func startFinalAudioWatchdog(replyID: String) {
        finalAudioWatchdogTask?.cancel()
        finalAudioWatchdogTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard let self, self.currentReplyID == replyID else { return }
                if self.hasCurrentReplyReceivedFinalAudio { return }
                if self.isPausedForPossibleInterrupt { continue }
                if Date().timeIntervalSince(self.lastAudioMessageReceivedAt) > Self.finalAudioWaitSeconds {
                    CognifyDebugLog.write("🔈 No end-of-audio from the Text to Dialogue socket for \(Int(Self.finalAudioWaitSeconds)) s; finishing the reply")
                    self.hasCurrentReplyReceivedFinalAudio = true
                    self.finishReplyIfPlaybackDrained()
                    return
                }
            }
        }
    }

    /// What the user has heard of the current reply so far (speakable text,
    /// up to the end of the last audio buffer that finished playing, in whole characters).
    var heardTextOfCurrentReply: String {
        speechCues.heardText
    }

    /// The talk key (fn) has been held alone a moment while speaking: pause,
    /// and let the caller decide when the hold ends whether it was push-to-talk
    /// (then `stopImmediately`) or fn+S or another fn chord (then
    /// `resumeAfterPossibleInterrupt`). The socket keeps receiving meanwhile.
    func pauseForPossibleInterrupt() {
        guard currentReplyID != nil, !isPausedForPossibleInterrupt else { return }
        isPausedForPossibleInterrupt = true
        audioPlayerNode.pause()
    }

    func resumeAfterPossibleInterrupt() {
        guard isPausedForPossibleInterrupt else { return }
        isPausedForPossibleInterrupt = false
        guard currentReplyID != nil else { return }
        if scheduledAudioBufferCount > 0 {
            startAudioEngineIfNeeded()
            startPlayerNode()
            if !hasStartedPlayingCurrentReply {
                hasStartedPlayingCurrentReply = true
                onFirstAudioStartedPlaying?()
            }
        }
    }

    /// Silences playback instantly (hotkey pressed, reply cancelled) and ends
    /// the reply's socket, so none of its audio still in flight is played.
    /// A standby socket for the next reply stays open.
    func stopImmediately() {
        isPausedForPossibleInterrupt = false
        finalAudioWatchdogTask?.cancel()
        guard currentReplyID != nil else { return }
        currentReplyID = nil
        audioPlayerNode.stop()
        playbackGeneration += 1
        scheduledAudioBufferCount = 0
        unspokenReplyText = ""
        // On stop, cues go with the audio: dropped, never run. What was heard
        // stays readable until the next reply, as in the English voice.
        _ = speechCues.takeAllRemainingCues()
        closeReplySocketNow()
    }

    // MARK: - Speech Cues

    /// Runs `action` when the voice starts saying the last sentence sent so
    /// far, i.e. the text Claude wrote just before this moment. Runs at once
    /// when nothing is being spoken.
    func runWhenSpeechReachesCurrentText(_ action: @escaping () -> Void) {
        guard currentReplyID != nil else { return action() }
        sendUnspokenTailNow()
        runCues(speechCues.addCueAtLastSentSentence(action))
    }

    private func runCues(_ cues: [() -> Void]) {
        cues.forEach { $0() }
    }

    // MARK: - Sentences

    /// Sends every complete sentence in unspokenReplyText, keeping the tail
    /// (the same splitter as the English voice, with । and ॥ as sentence ends).
    private func sendCompleteSentencesFromUnspokenText() {
        while let sentenceEndIndex = SpokenSentenceSplitter.indexAfterFirstSentenceBoundary(in: unspokenReplyText) {
            let completeSentence = String(unspokenReplyText[..<sentenceEndIndex])
            unspokenReplyText = String(unspokenReplyText[sentenceEndIndex...])
            sendSpeakableText(SpokenSentenceSplitter.makeTextSpeakable(completeSentence))
        }
    }

    /// Sends text without a sentence ending yet (the end of a reply, or the
    /// words just before a cue).
    private func sendUnspokenTailNow() {
        let remainingText = SpokenSentenceSplitter.makeTextSpeakable(unspokenReplyText)
        unspokenReplyText = ""
        sendSpeakableText(remainingText)
    }

    private func sendSpeakableText(_ speakableText: String) {
        guard currentReplyID != nil, !speakableText.isEmpty else { return }
        // A trailing space, as the English voice sends: the live alignment
        // returned it, so the counts stay equal.
        let sentText = speakableText + " "
        if let replySocket {
            send(ElevenLabsDialogueMessages.speakTextMessage(sentText, voiceID: elevenLabsVoiceID), on: replySocket)
        }
        speechCues.recordTextSent(sentText)
        hasSentTextForCurrentReply = true
        if firstSentenceSentAt == nil { firstSentenceSentAt = Date() }
    }

    // MARK: - Websocket

    private func send(_ messageText: String, on socket: DialogueSocket) {
        socket.lastClientMessageSentAt = Date()
        socket.webSocketTask.send(.string(messageText)) { sendError in
            if let sendError {
                CognifyDebugLog.write("⚠️ Text to Dialogue send failed: \(sendError.localizedDescription)")
            }
        }
    }

    private func receiveNextMessage(on socket: DialogueSocket) {
        socket.webSocketTask.receive { [weak self] receiveResult in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch receiveResult {
                case .success(.string(let messageText)):
                    self.handleServerMessage(Data(messageText.utf8), from: socket)
                    self.receiveNextMessage(on: socket)
                case .success(.data(let messageData)):
                    self.handleServerMessage(messageData, from: socket)
                    self.receiveNextMessage(on: socket)
                case .success:
                    self.receiveNextMessage(on: socket)
                case .failure(let receiveError):
                    self.handleSocketClosed(socket, receiveError: receiveError)
                }
            }
        }
    }

    private func handleSocketClosed(_ socket: DialogueSocket, receiveError: Error) {
        socket.keepAliveTask?.cancel()
        if socket === standbySocket {
            // Nothing is lost; the next reply opens its own.
            CognifyDebugLog.write("🔈 Text to Dialogue standby socket closed: \(receiveError.localizedDescription)")
            standbySocket = nil
            return
        }
        // A stopped or finished reply's socket, closed on purpose.
        guard socket === replySocket else { return }
        replySocket = nil
        guard currentReplyID != nil, !hasCurrentReplyReceivedFinalAudio else { return }
        logReplyLostItsVoice(socketError: receiveError)
        // Mid-reply loss: finish cleanly rather than hang in "speaking". Audio
        // already queued still plays; there's no reconnect mid-reply, the next
        // reply opens a new socket.
        hasCurrentReplyFinishedStreamingText = true
        hasCurrentReplyReceivedFinalAudio = true
        finishReplyIfPlaybackDrained()
    }

    /// The socket closed while the current reply still had audio to come. On
    /// its own that looks like the reply simply ending, so it's a warning that
    /// says how much the user never heard.
    private func logReplyLostItsVoice(socketError: Error) {
        // Both counts are Unicode scalars, as the socket's alignment counts them.
        let charactersSentWithoutAudio = max(0, speechCues.sentCharacterCount - speechCues.receivedAlignmentCharacterCount)
        let charactersNotSentYet = unspokenReplyText.unicodeScalars.count
        let socketNSError = socketError as NSError
        let messageTooLongNote = socketNSError.domain == NSPOSIXErrorDomain && socketNSError.code == Int(EMSGSIZE)
            ? " An audio message was over the socket's \(Self.maximumDialogueMessageBytes)-byte limit."
            : ""
        let restOfReplyNote = hasCurrentReplyFinishedStreamingText
            ? ""
            : " Whatever Claude writes after this in the reply won't be spoken either."
        CognifyDebugLog.write(
            "⚠️ The reply lost its voice: the Text to Dialogue socket closed mid-reply (\(socketError.localizedDescription))."
                + " \(charactersSentWithoutAudio + charactersNotSentYet) characters were never spoken"
                + " (\(charactersSentWithoutAudio) sent with no audio back, \(charactersNotSentYet) not sent yet)."
                + messageTooLongNote + restOfReplyNote
        )
    }

    private func handleServerMessage(_ messageData: Data, from socket: DialogueSocket) {
        guard let serverMessage = ElevenLabsDialogueMessages.decodeServerMessage(messageData) else { return }
        if let serverError = serverMessage.error {
            // Usually followed by the server closing the socket (a bad key, a voice not allowed).
            CognifyDebugLog.write("⚠️ ElevenLabs Text to Dialogue: \(serverError.logDescription)")
        }

        guard socket === replySocket, currentReplyID != nil else { return }
        lastAudioMessageReceivedAt = Date()

        if let audioData = serverMessage.audio {
            if !hasReceivedFirstAudioForCurrentReply {
                hasReceivedFirstAudioForCurrentReply = true
                let sinceFirstSentence = firstSentenceSentAt.map { "\(Int(Date().timeIntervalSince($0) * 1000)) ms after the first sentence was sent" } ?? "before any sentence was sent"
                CognifyDebugLog.write("🔊 Text to Dialogue: first audio arrived \(sinceFirstSentence)")
            }
            scheduleAudioForPlayback(audioData, alignmentCharacters: serverMessage.alignmentCharacters)
        } else if !serverMessage.alignmentCharacters.isEmpty {
            // Not seen live, but text with no audio still counts as reached.
            runCues(speechCues.recordAlignment(serverMessage.alignmentCharacters))
        }

        if serverMessage.isFinal {
            hasCurrentReplyReceivedFinalAudio = true
            finishReplyIfPlaybackDrained()
        }
    }

    // MARK: - Playback

    private func startAudioEngineIfNeeded() {
        guard !audioEngine.isRunning else { return }
        do {
            try audioEngine.start()
        } catch {
            CognifyDebugLog.write("⚠️ Could not start the Text to Dialogue audio playback engine: \(error)")
        }
    }

    /// Starts or resumes the player node. The throwing form (macOS 27) returns
    /// as an error what the old `play()` could only raise as an Objective-C
    /// exception (for example, when the engine failed to start), so it's logged.
    private func startPlayerNode() {
        do {
            try audioPlayerNode.playAudio()
        } catch {
            CognifyDebugLog.write("⚠️ Could not start Text to Dialogue speech playback: \(error)")
        }
    }

    /// Converts the message's PCM16 to Float32 and queues it on the player node.
    private func scheduleAudioForPlayback(_ pcm16AudioData: Data, alignmentCharacters: [String]) {
        guard let bufferReplyID = currentReplyID else { return }
        // Cues whose sentence starts in this audio run when it starts playing.
        runCues(speechCues.recordAlignment(alignmentCharacters))
        // A cue can stop the reply (it runs the coordinator's code).
        guard currentReplyID == bufferReplyID else { return }

        let floatSamples = sampleDecoder.floatSamples(from: pcm16AudioData)
        guard !floatSamples.isEmpty,
              let playbackBuffer = AVAudioPCMBuffer(
                pcmFormat: playbackAudioFormat,
                frameCapacity: AVAudioFrameCount(floatSamples.count)
              ),
              let floatChannelData = playbackBuffer.floatChannelData else { return }
        playbackBuffer.frameLength = AVAudioFrameCount(floatSamples.count)
        floatSamples.withUnsafeBufferPointer { sampleBuffer in
            floatChannelData[0].update(from: sampleBuffer.baseAddress!, count: sampleBuffer.count)
        }

        let bufferPlaybackGeneration = playbackGeneration
        let bufferIdentifier = nextAudioBufferIdentifier
        nextAudioBufferIdentifier += 1
        speechCues.recordAudioBufferQueued(identifier: bufferIdentifier)
        scheduledAudioBufferCount += 1
        audioPlayerNode.scheduleBuffer(playbackBuffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self,
                      self.currentReplyID == bufferReplyID,
                      self.playbackGeneration == bufferPlaybackGeneration else { return }
                self.scheduledAudioBufferCount -= 1
                self.runCues(self.speechCues.recordAudioBufferPlayedBack(identifier: bufferIdentifier))
                self.finishReplyIfPlaybackDrained()
            }
        }

        if !audioPlayerNode.isPlaying, !isPausedForPossibleInterrupt {
            startAudioEngineIfNeeded()
            startPlayerNode()
        }
        if !hasStartedPlayingCurrentReply, !isPausedForPossibleInterrupt {
            CognifyDebugLog.write("🔊 First audio playing (Text to Dialogue; engine \(audioEngine.isRunning ? "running" : "stopped"), player \(audioPlayerNode.isPlaying ? "playing" : "stopped"))")
            hasStartedPlayingCurrentReply = true
            onFirstAudioStartedPlaying?()
        }
    }

    /// The engine was stopped by a hardware change and its queued buffers are
    /// gone. Restart it so the rest of the reply still plays.
    private func handleAudioEngineConfigurationChange() {
        playbackGeneration += 1
        scheduledAudioBufferCount = 0
        guard currentReplyID != nil else { return }
        // The queued audio is gone, so its cues would never run.
        runCues(speechCues.dropQueuedAudioBuffers())
        CognifyDebugLog.write("🔈 Audio output configuration changed mid-reply; restarting Text to Dialogue speech playback")
        startAudioEngineIfNeeded()
        if hasStartedPlayingCurrentReply, !isPausedForPossibleInterrupt {
            startPlayerNode()
        }
        finishReplyIfPlaybackDrained()
    }

    private func finishReplyIfPlaybackDrained() {
        guard let finishedReplyID = currentReplyID,
              hasCurrentReplyFinishedStreamingText,
              hasCurrentReplyReceivedFinalAudio,
              scheduledAudioBufferCount <= 0 else { return }
        runCues(speechCues.takeAllRemainingCues())
        // A cue can stop the reply; a stopped reply never reports finishing.
        guard currentReplyID == finishedReplyID else { return }
        currentReplyID = nil
        finalAudioWatchdogTask?.cancel()
        // The stream is over (is_final, or given up on): free the session.
        closeReplySocketNow()
        onReplyPlaybackFinished?(finishedReplyID)
    }
}
