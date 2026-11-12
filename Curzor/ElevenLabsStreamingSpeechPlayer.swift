//
//  ElevenLabsStreamingSpeechPlayer.swift
//  Curzor
//
//  Speaks Claude's voice replies while they are still being written.
//  Text deltas stream in, are cut into sentences, and each sentence is sent
//  to ElevenLabs as soon as it is complete, so audio starts after the first
//  sentence instead of after the whole reply.
//
//  Transport: ElevenLabs' multi-context TTS websocket, kept open between
//  replies (inactivity_timeout=180). Each reply is its own context.
//    wss://api.elevenlabs.io/v1/text-to-speech/{voice}/multi-stream-input
//        ?model_id=eleven_flash_v2_5&output_format=pcm_24000&inactivity_timeout=180
//    send:    {"text":" ","context_id":…,"voice_settings":…}        open a context
//             {"text":"A sentence. ","context_id":…,"flush":true}   speak a sentence now
//             {"context_id":…,"close_context":true}                 end the context
//    receive: {"audio":<base64 PCM16 24 kHz>,"contextId":…}, {"isFinal":true,"contextId":…}
//
//  Measured against the live API (cloned voice, eleven_flash_v2_5):
//  - first audio for a context on a warm socket: ~0.3–0.4 s; the first
//    context on a fresh socket is slower (~0.5–0.8 s), so prepareForReply()
//    opens the socket and sends a one-character warm-up while the user is
//    still holding the push-to-talk key.
//  - close_context does NOT stop audio already in flight (20 more chunks
//    arrived after closing). Instant stop is therefore local: stop the
//    player node and drop every frame whose contextId isn't the current one.
//  - Every audio message carries `alignment.chars`: exactly the text that
//    chunk speaks, trailing space included, never the context-opening " ".
//
//  Speech cues (pointing in step with the voice): Claude writes "The user
//  box up top…" followed by a point marker. The pointer should move as that
//  sentence is heard, not when the text arrives, which is seconds ahead of
//  the audio. runWhenSpeechReaches(…) ties an action to the start of the last
//  sentence sent; counting alignment characters tells which audio buffer
//  holds it, and the action runs when that buffer starts playing.
//

import AVFoundation
import Foundation

@MainActor
final class ElevenLabsStreamingSpeechPlayer {
    /// Called once per reply when its first audio buffer starts playing.
    var onFirstAudioStartedPlaying: (() -> Void)?
    /// Called when a finished reply's last audio buffer has played out, with
    /// that reply's ID (what `beginReply` returned). A lesson unit moves on
    /// only once its own audio is over, so the caller needs to know which
    /// reply finished. Never called for a reply that was stopped.
    var onReplyPlaybackFinished: ((_ finishedReplyID: String) -> Void)?
    /// 0...1 loudness of the voice as it plays (~20 times a second), for the
    /// island's "speaking" bars. Called on the main actor.
    var onOutputLevel: ((Float) -> Void)?

    private let elevenLabsAPIKey: String
    private let elevenLabsVoiceID: String

    private static let outputSampleRate: Double = 24_000
    private static let ttsModelID = "eleven_flash_v2_5"

    /// One long-lived URLSession; never recreated per socket (see the Scribe provider for why).
    private let webSocketURLSession = URLSession(configuration: .default)
    private var webSocketTask: URLSessionWebSocketTask?

    private let audioEngine = AVAudioEngine()
    private let audioPlayerNode = AVAudioPlayerNode()
    private let playbackAudioFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: outputSampleRate,
        channels: 1,
        interleaved: false
    )!

    /// Context of the reply currently being spoken. Audio for any other context is dropped.
    private var currentReplyContextID: String?
    private var unspokenReplyText = ""
    private var hasCurrentReplyFinishedStreamingText = false
    private var hasCurrentReplyReceivedFinalAudio = false
    private var hasStartedPlayingCurrentReply = false
    /// Whether any sentence of the current reply has been sent for synthesis.
    private var hasSentTextForCurrentReply = false
    private var scheduledAudioBufferCount = 0
    /// A PCM16 sample can straddle two base64 chunks; the odd byte waits here.
    private var leftoverAudioByte: UInt8?
    /// Bumped whenever queued audio is discarded (stop, or the engine being
    /// reset by a device change), so completion callbacks from discarded
    /// buffers are ignored instead of corrupting scheduledAudioBufferCount.
    private var playbackGeneration = 0
    private var audioEngineConfigurationObserver: NSObjectProtocol?

    // Speech cues. Offsets count Unicode scalars of the text sent to
    // ElevenLabs for the current reply, which is how its alignment counts.
    private var sentCharacterCount = 0
    private var lastSentSentenceStartOffset: Int?
    private var receivedAlignmentCharacterCount = 0
    /// Cues whose sentence has no audio yet.
    private var pendingSpeechCues: [(characterOffset: Int, action: () -> Void)] = []
    /// Buffers scheduled and not yet played, oldest first. Actions run when
    /// that buffer has played back, i.e. when the next one starts.
    private var queuedAudioBuffers: [(identifier: Int, characterEndOffset: Int, actionsWhenPlayedBack: [() -> Void])] = []
    private var nextAudioBufferIdentifier = 0

    /// The speakable text sent for the current reply, and how much of it has
    /// actually played: what the user heard if they interrupt now.
    private var sentSpeakableTextForCurrentReply = ""
    private var playedBackCharacterCount = 0
    /// Paused by a Control+Option press that may still turn out to be
    /// Control+Option+S; new audio queues but doesn't start playing.
    private(set) var isPausedForPossibleInterrupt = false
    /// When the last audio message for the current reply arrived.
    private var lastAudioMessageReceivedAt = Date.distantPast
    private var finalAudioWatchdogTask: Task<Void, Never>?
    /// ElevenLabs normally ends a context with isFinal; if it never comes
    /// (an error that leaves the socket open), the reply would stay
    /// "speaking" forever and the pointer would never clear.
    private static let finalAudioWaitSeconds: TimeInterval = 10

    init(elevenLabsAPIKey: String, elevenLabsVoiceID: String) {
        self.elevenLabsAPIKey = elevenLabsAPIKey
        self.elevenLabsVoiceID = elevenLabsVoiceID
        audioEngine.attach(audioPlayerNode)
        audioEngine.connect(audioPlayerNode, to: audioEngine.mainMixerNode, format: playbackAudioFormat)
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

    /// Measures what the player node actually outputs, so the bars move with
    /// the voice the user hears (not with audio that's only queued).
    private func installOutputLevelTap() {
        let deliverOutputLevel: @Sendable (Float) -> Void = { [weak self] outputLevel in
            Task { @MainActor [weak self] in self?.onOutputLevel?(outputLevel) }
        }
        audioPlayerNode.installTap(
            onBus: 0,
            bufferSize: 1024,
            format: playbackAudioFormat,
            block: Self.makeOutputLevelTapBlock(deliver: deliverOutputLevel)
        )
    }

    /// Built outside the main actor: Core Audio calls the tap on its own
    /// thread, and a main-actor-isolated closure would trap there.
    nonisolated private static func makeOutputLevelTapBlock(deliver: @escaping @Sendable (Float) -> Void) -> AVAudioNodeTapBlock {
        { playedBuffer, _ in deliver(normalizedLevel(of: playedBuffer)) }
    }

    /// RMS on a fixed scale: −50 dBFS → 0, −12 dBFS → 1.
    nonisolated private static func normalizedLevel(of buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sumOfSquares: Float = 0
        for sampleIndex in 0..<Int(buffer.frameLength) {
            sumOfSquares += samples[sampleIndex] * samples[sampleIndex]
        }
        let rootMeanSquare = (sumOfSquares / Float(buffer.frameLength)).squareRoot()
        let decibels = 20 * log10(max(rootMeanSquare, 0.000_01))
        return min(1, max(0, (decibels + 50) / 38))
    }

    /// True while a reply is being spoken or still has audio queued.
    var isSpeaking: Bool {
        currentReplyContextID != nil
    }

    // MARK: - Connection

    /// Opens (or reuses) the websocket and warms up the voice. Call on
    /// push-to-talk key-down so the connection is ready by the time Claude's
    /// first sentence arrives.
    func prepareForReply() {
        guard webSocketTask == nil else { return }

        var urlComponents = URLComponents(
            string: "wss://api.elevenlabs.io/v1/text-to-speech/\(elevenLabsVoiceID)/multi-stream-input"
        )!
        urlComponents.queryItems = [
            URLQueryItem(name: "model_id", value: Self.ttsModelID),
            URLQueryItem(name: "output_format", value: "pcm_24000"),
            URLQueryItem(name: "inactivity_timeout", value: "180"),
        ]
        var webSocketRequest = URLRequest(url: urlComponents.url!)
        webSocketRequest.setValue(elevenLabsAPIKey, forHTTPHeaderField: "xi-api-key")

        let newWebSocketTask = webSocketURLSession.webSocketTask(with: webSocketRequest)
        webSocketTask = newWebSocketTask
        newWebSocketTask.resume()
        receiveNextMessage(from: newWebSocketTask)

        // Warm-up: generating one throwaway character makes the next real
        // context start ~0.2–0.4 s faster. Its audio is dropped (wrong context).
        let warmUpContextID = "warmup-\(UUID().uuidString)"
        sendJSON(["text": " ", "context_id": warmUpContextID])
        sendJSON(["text": ". ", "context_id": warmUpContextID, "flush": true])
        sendJSON(["context_id": warmUpContextID, "close_context": true])
    }

    // MARK: - Speaking a Reply

    /// Starts a new spoken reply. Any reply still playing is stopped first.
    /// - Returns: the reply's ID, which `onReplyPlaybackFinished` reports when it has played out.
    @discardableResult
    func beginReply() -> String {
        stopImmediately()
        prepareForReply()
        startAudioEngineIfNeeded()

        let replyContextID = UUID().uuidString
        currentReplyContextID = replyContextID
        unspokenReplyText = ""
        hasCurrentReplyFinishedStreamingText = false
        hasCurrentReplyReceivedFinalAudio = false
        hasStartedPlayingCurrentReply = false
        hasSentTextForCurrentReply = false
        leftoverAudioByte = nil
        sentSpeakableTextForCurrentReply = ""
        playedBackCharacterCount = 0
        isPausedForPossibleInterrupt = false
        lastAudioMessageReceivedAt = Date()
        finalAudioWatchdogTask?.cancel()
        resetSpeechCues()

        CurzorDebugLog.write("🔊 Speaking a reply (socket \(webSocketTask == nil ? "missing" : "ready"), audio engine \(audioEngine.isRunning ? "running" : "stopped"))")
        sendJSON([
            "text": " ",
            "context_id": replyContextID,
            "voice_settings": ["stability": 0.5, "similarity_boost": 0.75],
        ])
        return replyContextID
    }

    /// Feeds streamed reply text. Each complete sentence is sent immediately.
    func appendReplyText(_ textDelta: String) {
        guard currentReplyContextID != nil else { return }
        unspokenReplyText += textDelta
        sendCompleteSentencesFromUnspokenText()
    }

    /// The reply's text is complete: speak whatever is left and close the context.
    func finishReply() {
        guard let currentReplyContextID else { return }
        sendUnspokenTailNow()
        sendJSON(["context_id": currentReplyContextID, "close_context": true])
        hasCurrentReplyFinishedStreamingText = true
        CurzorDebugLog.write("🔊 Reply text complete; \(sentCharacterCount) characters sent for speech, \(receivedAlignmentCharacterCount) spoken so far")

        // A reply that never sent any speakable text gets no audio, so there
        // is nothing to wait for. Otherwise wait for isFinal and playback.
        if !hasSentTextForCurrentReply {
            hasCurrentReplyReceivedFinalAudio = true
        }
        finishReplyIfPlaybackDrained()
        startFinalAudioWatchdog(contextID: currentReplyContextID)
    }

    private func startFinalAudioWatchdog(contextID: String) {
        finalAudioWatchdogTask?.cancel()
        finalAudioWatchdogTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard let self, self.currentReplyContextID == contextID else { return }
                if self.hasCurrentReplyReceivedFinalAudio { return }
                if self.isPausedForPossibleInterrupt { continue }
                if Date().timeIntervalSince(self.lastAudioMessageReceivedAt) > Self.finalAudioWaitSeconds {
                    CurzorDebugLog.write("🔈 No end-of-audio from ElevenLabs for \(Int(Self.finalAudioWaitSeconds)) s; finishing the reply")
                    self.hasCurrentReplyReceivedFinalAudio = true
                    self.finishReplyIfPlaybackDrained()
                    return
                }
            }
        }
    }

    /// What the user has heard of the current reply so far (speakable text,
    /// up to the end of the last audio chunk that finished playing).
    var heardTextOfCurrentReply: String {
        String(String.UnicodeScalarView(sentSpeakableTextForCurrentReply.unicodeScalars.prefix(playedBackCharacterCount)))
    }

    /// Control+Option went down while speaking: pause at once (it feels
    /// instant), and let the caller decide in a moment whether it was a
    /// push-to-talk press (then `stopImmediately`) or Control+Option+S (then
    /// `resumeAfterPossibleInterrupt`, so queuing a screenshot doesn't cut the reply off).
    func pauseForPossibleInterrupt() {
        guard currentReplyContextID != nil, !isPausedForPossibleInterrupt else { return }
        isPausedForPossibleInterrupt = true
        audioPlayerNode.pause()
    }

    func resumeAfterPossibleInterrupt() {
        guard isPausedForPossibleInterrupt else { return }
        isPausedForPossibleInterrupt = false
        guard currentReplyContextID != nil else { return }
        if scheduledAudioBufferCount > 0 {
            startAudioEngineIfNeeded()
            audioPlayerNode.play()
            if !hasStartedPlayingCurrentReply {
                hasStartedPlayingCurrentReply = true
                onFirstAudioStartedPlaying?()
            }
        }
    }

    /// Silences playback instantly (hotkey pressed, reply cancelled). Audio
    /// still arriving for this reply is ignored because its context is no
    /// longer current.
    func stopImmediately() {
        isPausedForPossibleInterrupt = false
        finalAudioWatchdogTask?.cancel()
        guard let stoppedContextID = currentReplyContextID else { return }
        currentReplyContextID = nil
        audioPlayerNode.stop()
        playbackGeneration += 1
        scheduledAudioBufferCount = 0
        unspokenReplyText = ""
        resetSpeechCues()
        sendJSON(["context_id": stoppedContextID, "close_context": true])
    }

    // MARK: - Speech Cues

    /// Runs `action` when the voice starts saying the last sentence sent so
    /// far, i.e. the text Claude wrote just before this moment. Runs at once
    /// when nothing is being spoken.
    func runWhenSpeechReachesCurrentText(_ action: @escaping () -> Void) {
        guard currentReplyContextID != nil else { return action() }
        sendUnspokenTailNow()
        guard let cueOffset = lastSentSentenceStartOffset else { return action() }

        if cueOffset >= receivedAlignmentCharacterCount {
            pendingSpeechCues.append((cueOffset, action))
            return
        }
        // Its audio is already here: run when the buffer holding it starts.
        guard let bufferIndex = queuedAudioBuffers.firstIndex(where: { $0.characterEndOffset > cueOffset }),
              bufferIndex > 0 else { return action() }
        queuedAudioBuffers[bufferIndex - 1].actionsWhenPlayedBack.append(action)
    }

    private func resetSpeechCues() {
        sentCharacterCount = 0
        lastSentSentenceStartOffset = nil
        receivedAlignmentCharacterCount = 0
        pendingSpeechCues = []
        queuedAudioBuffers = []
    }

    /// Runs every cue still waiting (audio lost, or its text produced none),
    /// so a pointer is never silently dropped.
    private func runAllRemainingSpeechCues() {
        let remainingActions = queuedAudioBuffers.flatMap(\.actionsWhenPlayedBack) + pendingSpeechCues.map(\.action)
        queuedAudioBuffers = []
        pendingSpeechCues = []
        remainingActions.forEach { $0() }
    }

    // MARK: - Sentence Splitting

    /// Sends every complete sentence in unspokenReplyText, keeping the tail.
    /// A sentence ends at . ! ? or … followed by whitespace, or at a line break.
    /// Very long runs without punctuation are cut at a comma or space so
    /// speech never waits too long.
    private func sendCompleteSentencesFromUnspokenText() {
        guard let currentReplyContextID else { return }

        while let sentenceEndIndex = Self.indexAfterFirstSentenceBoundary(in: unspokenReplyText) {
            let completeSentence = String(unspokenReplyText[..<sentenceEndIndex])
            unspokenReplyText = String(unspokenReplyText[sentenceEndIndex...])

            sendSpeakableText(Self.makeTextSpeakable(completeSentence), contextID: currentReplyContextID)
        }
    }

    /// Sends text without a sentence ending yet (the end of a reply, or the
    /// words just before a point_at).
    private func sendUnspokenTailNow() {
        guard let currentReplyContextID else { return }
        let remainingText = Self.makeTextSpeakable(unspokenReplyText)
        unspokenReplyText = ""
        sendSpeakableText(remainingText, contextID: currentReplyContextID)
    }

    private func sendSpeakableText(_ speakableText: String, contextID: String) {
        guard !speakableText.isEmpty else { return }
        let sentText = speakableText + " "
        sendJSON(["text": sentText, "context_id": contextID, "flush": true])
        sentSpeakableTextForCurrentReply += sentText
        hasSentTextForCurrentReply = true
        lastSentSentenceStartOffset = sentCharacterCount
        sentCharacterCount += sentText.unicodeScalars.count
    }

    private static let sentenceBoundaryRegex = try! NSRegularExpression(pattern: #"[.!?…]["'”’)\]]*\s+|\n+"#)
    private static let maximumCharactersWithoutBoundary = 220

    private static func indexAfterFirstSentenceBoundary(in text: String) -> String.Index? {
        let fullRange = NSRange(text.startIndex..., in: text)
        if let boundaryMatch = sentenceBoundaryRegex.firstMatch(in: text, range: fullRange),
           let matchRange = Range(boundaryMatch.range, in: text) {
            return matchRange.upperBound
        }

        guard text.count > maximumCharactersWithoutBoundary else { return nil }
        let searchableText = text.prefix(maximumCharactersWithoutBoundary)
        if let lastCommaIndex = searchableText.lastIndex(of: ",") {
            return text.index(after: lastCommaIndex)
        }
        if let lastSpaceIndex = searchableText.lastIndex(of: " ") {
            return text.index(after: lastSpaceIndex)
        }
        return nil
    }

    /// The persona already writes voice replies as plain speech; this is a
    /// safety net so stray markdown is never read aloud.
    static func makeTextSpeakable(_ rawText: String) -> String {
        var speakableText = rawText
        // [link text](url) → link text
        speakableText = speakableText.replacingOccurrences(
            of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression
        )
        // Code fences and inline code markers, emphasis, heading hashes, list bullets.
        speakableText = speakableText.replacingOccurrences(of: "```", with: "")
        speakableText = speakableText.replacingOccurrences(of: #"[`*_#]"#, with: "", options: .regularExpression)
        speakableText = speakableText.replacingOccurrences(
            of: #"(?m)^\s*([-•]|\d+\.)\s+"#, with: "", options: .regularExpression
        )
        return speakableText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Websocket

    private func sendJSON(_ messageObject: [String: Any]) {
        guard let webSocketTask,
              let messageData = try? JSONSerialization.data(withJSONObject: messageObject),
              let messageText = String(data: messageData, encoding: .utf8) else { return }
        webSocketTask.send(.string(messageText)) { sendError in
            if let sendError {
                CurzorDebugLog.write("⚠️ ElevenLabs TTS send failed: \(sendError.localizedDescription)")
            }
        }
    }

    private func receiveNextMessage(from receivingWebSocketTask: URLSessionWebSocketTask) {
        receivingWebSocketTask.receive { [weak self] receiveResult in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch receiveResult {
                case .success(.string(let messageText)):
                    self.handleServerMessage(Data(messageText.utf8))
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .success(.data(let messageData)):
                    self.handleServerMessage(messageData)
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .success:
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .failure(let receiveError):
                    // Socket closed (idle timeout, network). The next reply reconnects.
                    CurzorDebugLog.write("🔈 ElevenLabs TTS socket closed: \(receiveError.localizedDescription)")
                    if self.webSocketTask === receivingWebSocketTask {
                        self.webSocketTask = nil
                        if self.currentReplyContextID != nil {
                            // Mid-reply loss: finish cleanly rather than hang in "speaking".
                            self.hasCurrentReplyFinishedStreamingText = true
                            self.hasCurrentReplyReceivedFinalAudio = true
                            self.finishReplyIfPlaybackDrained()
                        }
                    }
                }
            }
        }
    }

    private func handleServerMessage(_ messageData: Data) {
        guard let messageObject = try? JSONSerialization.jsonObject(with: messageData) as? [String: Any] else { return }
        let messageContextID = messageObject["contextId"] as? String ?? messageObject["context_id"] as? String

        if let errorMessage = messageObject["error"] as? String ?? messageObject["message"] as? String,
           messageObject["audio"] == nil, messageObject["isFinal"] == nil {
            CurzorDebugLog.write("⚠️ ElevenLabs TTS: \(errorMessage)")
        }

        guard let currentReplyContextID, messageContextID == currentReplyContextID else { return }
        lastAudioMessageReceivedAt = Date()

        if let base64Audio = messageObject["audio"] as? String,
           let pcm16AudioData = Data(base64Encoded: base64Audio) {
            let alignmentCharacters = (messageObject["alignment"] as? [String: Any])?["chars"] as? [String] ?? []
            scheduleAudioForPlayback(pcm16AudioData, spokenCharacterCount: alignmentCharacters.joined().unicodeScalars.count)
        }

        if messageObject["isFinal"] as? Bool == true {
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
            CurzorDebugLog.write("⚠️ Could not start audio playback engine: \(error)")
        }
    }

    /// Converts little-endian PCM16 to Float32 and queues it on the player node.
    private func scheduleAudioForPlayback(_ pcm16AudioData: Data, spokenCharacterCount: Int) {
        // Cues whose sentence starts in this chunk run when this chunk starts playing.
        receivedAlignmentCharacterCount += spokenCharacterCount
        let reachedCueActions = pendingSpeechCues
            .filter { $0.characterOffset < receivedAlignmentCharacterCount }
            .map(\.action)
        pendingSpeechCues.removeAll { $0.characterOffset < receivedAlignmentCharacterCount }
        if !reachedCueActions.isEmpty {
            if queuedAudioBuffers.isEmpty {
                reachedCueActions.forEach { $0() }
            } else {
                queuedAudioBuffers[queuedAudioBuffers.count - 1].actionsWhenPlayedBack += reachedCueActions
            }
        }

        var audioBytes = pcm16AudioData
        if let leftoverAudioByte {
            audioBytes.insert(leftoverAudioByte, at: audioBytes.startIndex)
            self.leftoverAudioByte = nil
        }
        if audioBytes.count % 2 == 1 {
            leftoverAudioByte = audioBytes.removeLast()
        }

        let sampleCount = audioBytes.count / 2
        guard sampleCount > 0,
              let playbackBuffer = AVAudioPCMBuffer(
                pcmFormat: playbackAudioFormat,
                frameCapacity: AVAudioFrameCount(sampleCount)
              ),
              let floatChannelData = playbackBuffer.floatChannelData else { return }

        playbackBuffer.frameLength = AVAudioFrameCount(sampleCount)
        audioBytes.withUnsafeBytes { rawAudioBytes in
            for sampleIndex in 0..<sampleCount {
                let littleEndianSample = rawAudioBytes.loadUnaligned(fromByteOffset: sampleIndex * 2, as: Int16.self)
                floatChannelData[0][sampleIndex] = Float(Int16(littleEndian: littleEndianSample)) / 32_768
            }
        }

        let bufferContextID = currentReplyContextID
        let bufferPlaybackGeneration = playbackGeneration
        let bufferIdentifier = nextAudioBufferIdentifier
        nextAudioBufferIdentifier += 1
        queuedAudioBuffers.append((bufferIdentifier, receivedAlignmentCharacterCount, []))
        scheduledAudioBufferCount += 1
        audioPlayerNode.scheduleBuffer(playbackBuffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self,
                      self.currentReplyContextID == bufferContextID,
                      self.playbackGeneration == bufferPlaybackGeneration else { return }
                self.scheduledAudioBufferCount -= 1
                if let playedBufferIndex = self.queuedAudioBuffers.firstIndex(where: { $0.identifier == bufferIdentifier }) {
                    let playedBuffer = self.queuedAudioBuffers.remove(at: playedBufferIndex)
                    self.playedBackCharacterCount = max(self.playedBackCharacterCount, playedBuffer.characterEndOffset)
                    playedBuffer.actionsWhenPlayedBack.forEach { $0() }
                }
                self.finishReplyIfPlaybackDrained()
            }
        }

        if !audioPlayerNode.isPlaying, !isPausedForPossibleInterrupt {
            startAudioEngineIfNeeded()
            audioPlayerNode.play()
        }
        if !hasStartedPlayingCurrentReply, !isPausedForPossibleInterrupt {
            CurzorDebugLog.write("🔊 First audio playing (engine \(audioEngine.isRunning ? "running" : "stopped"), player \(audioPlayerNode.isPlaying ? "playing" : "stopped"))")
            hasStartedPlayingCurrentReply = true
            onFirstAudioStartedPlaying?()
        }
    }

    /// The engine was stopped by a hardware change and its queued buffers are
    /// gone. Restart it so the rest of the reply still plays.
    private func handleAudioEngineConfigurationChange() {
        playbackGeneration += 1
        scheduledAudioBufferCount = 0
        guard currentReplyContextID != nil else { return }
        // The queued audio is gone, so its cues would never run.
        let droppedBufferActions = queuedAudioBuffers.flatMap(\.actionsWhenPlayedBack)
        queuedAudioBuffers = []
        droppedBufferActions.forEach { $0() }
        CurzorDebugLog.write("🔈 Audio output configuration changed mid-reply; restarting speech playback")
        startAudioEngineIfNeeded()
        if hasStartedPlayingCurrentReply, !isPausedForPossibleInterrupt {
            audioPlayerNode.play()
        }
        finishReplyIfPlaybackDrained()
    }

    private func finishReplyIfPlaybackDrained() {
        guard let finishedReplyID = currentReplyContextID,
              hasCurrentReplyFinishedStreamingText,
              hasCurrentReplyReceivedFinalAudio,
              scheduledAudioBufferCount <= 0 else { return }
        runAllRemainingSpeechCues()
        currentReplyContextID = nil
        finalAudioWatchdogTask?.cancel()
        onReplyPlaybackFinished?(finishedReplyID)
    }
}
