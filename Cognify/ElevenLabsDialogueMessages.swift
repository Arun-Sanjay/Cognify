//
//  ElevenLabsDialogueMessages.swift
//  Cognify
//
//  The Text to Dialogue websocket's messages as plain values, and the
//  bookkeeping that ties its audio back to the text sent. Pure (Foundation
//  only: no audio, no sockets, no logging), so tools/swift-checks compiles it
//  on its own (ElevenLabsDialogueChecks.swift). The player that uses it is
//  ElevenLabsDialogueSpeechPlayer.swift.
//
//  Why a second socket: Cognify's TTS socket (multi-context stream-input,
//  ElevenLabsStreamingSpeechPlayer) only takes Flash v2.5 and Multilingual v2,
//  and neither speaks Kannada. Eleven v4 Turbo does, and only over this socket
//  (docs/languages/voice-and-speech.md §4).
//
//    wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input
//        ?model_id=eleven_v4_turbo&output_format=pcm_24000&sync_alignment=true[&language_code=kn]
//    send:    {"voices":["<voice>"]}                                        first message: the one voice v4 Turbo allows
//             {"flush":true,"inputs":[{"text":"A sentence. ","voice_id":"<voice>"}]}   speak a sentence now
//             {"keep_alive":true}       the server closes after 20 s without a client message (fixed, not configurable)
//             {"close_socket":true}     speak what's left, send is_final, close
//    receive: {"audio":<base64 PCM16 24 kHz>,"alignment":{"chars":[…],"char_start_times_ms":[…],"char_durations_ms":[…]},"normalized_alignment":{…}}
//             {"is_final_audio_for_turn":true}   after each flushed sentence's last audio
//             {"is_final":true}                  after close_socket
//             {"message":"…","error":"authentication_required","code":1008}   then the server closes
//
//  Docs read 2026-11-13: the realtime Text to Dialogue guide
//  (elevenlabs.io/docs/eleven-api/guides/how-to/websockets/realtime-tdd), the
//  TTS vs TTD websockets guide (…/websockets/tts-vs-ttd-websockets), the
//  websocket API reference (elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket),
//  the Text to Dialogue stream reference for the output formats
//  (…/api-reference/text-to-dialogue/stream), the models page, and the
//  2026-09-28 changelog.
//
//  Measured 2026-11-13 against the live API from a scratch program (three
//  Kannada sentences under 80 characters, the user's voice, a socket opened
//  1.5 s before the text, as at push-to-talk arming):
//  - pcm_24000 is accepted, so playback is the same 24 kHz mono PCM16 as the
//    English voice.
//  - `alignment.chars` is one Unicode scalar per element (ಸ, ್ and ಕ arrive
//    separately) and, joined, is exactly the text sent: trailing space,
//    English words and digits included (no number normalization shows in
//    it), with or without language_code=kn. So counting Unicode scalars, as
//    the English voice does, ties each audio message to its text.
//  - The first and last audio messages of a sentence carry no alignment (a
//    little lead-in and tail), so a message's character count can be 0.
//  - First audio 195–504 ms after the text was sent; the socket opened in
//    310–435 ms. Messages were small (≤ 67 KB, a few characters each).
//  - `flush` in the same message as `inputs` speaks at once, without
//    close_socket; `is_final` came ~120 ms after close_socket.
//

import Foundation

nonisolated enum ElevenLabsDialogueMessages {
    static let streamEndpoint = "wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input"
    /// The only fast model that speaks Kannada (voice-and-speech.md §4).
    static let kannadaModelID = "eleven_v4_turbo"
    /// Accepted by the live API (measured 2026-11-13); the same format as the English voice.
    static let pcmOutputFormat = "pcm_24000"
    static let outputSampleRate: Double = 24_000
    /// The server ends a session after this long without a client message.
    static let serverInactivityTimeoutSeconds: TimeInterval = 20
    /// Half the server's limit, so one late ping never loses the socket.
    static let keepAliveIntervalSeconds: TimeInterval = 10

    /// The socket's URL. `languageCode` (ISO 639-1, "kn") forces the
    /// language; nil lets the model tell from the text, which matters for
    /// Kanglish, where forcing Kannada may colour the English terms.
    static func streamURL(
        modelID: String = kannadaModelID,
        outputFormat: String = pcmOutputFormat,
        languageCode: String?,
        syncAlignment: Bool = true
    ) -> URL {
        var urlComponents = URLComponents(string: streamEndpoint)!
        var queryItems = [
            URLQueryItem(name: "model_id", value: modelID),
            URLQueryItem(name: "output_format", value: outputFormat),
            URLQueryItem(name: "sync_alignment", value: syncAlignment ? "true" : "false"),
        ]
        if let languageCode, !languageCode.isEmpty {
            queryItems.append(URLQueryItem(name: "language_code", value: languageCode))
        }
        urlComponents.queryItems = queryItems
        return urlComponents.url!
    }

    // MARK: Client messages

    /// The first message: registers the voice (eleven_v4_turbo allows exactly
    /// one). Voice settings are only accepted here; nil keeps the server's
    /// defaults (stability 0.5, the same as the English voice sends).
    static func sessionStartMessage(voiceID: String, stability: Double? = nil) -> String {
        encode(SessionStart(voices: [voiceID], voiceSettings: stability.map { VoiceSettings(stability: $0) }))
    }

    /// Text to speak. With `flush` the server speaks it now instead of
    /// waiting for about 40 characters and 8 words; Cognify sends whole
    /// sentences and always flushes, as with the English voice.
    static func speakTextMessage(_ text: String, voiceID: String, flush: Bool = true) -> String {
        encode(SpeakText(inputs: [VoiceInput(text: text, voiceID: voiceID)], flush: flush ? true : nil))
    }

    static let keepAliveMessage = #"{"keep_alive":true}"#
    static let closeSocketMessage = #"{"close_socket":true}"#

    private struct SessionStart: Encodable {
        let voices: [String]
        let voiceSettings: VoiceSettings?
        enum CodingKeys: String, CodingKey {
            case voices
            case voiceSettings = "voice_settings"
        }
    }

    private struct VoiceSettings: Encodable {
        let stability: Double
    }

    private struct SpeakText: Encodable {
        let inputs: [VoiceInput]
        let flush: Bool?
    }

    private struct VoiceInput: Encodable {
        let text: String
        let voiceID: String
        enum CodingKeys: String, CodingKey {
            case text
            case voiceID = "voice_id"
        }
    }

    /// Sorted keys, so the same message is always the same text (the checks compare it).
    private static func encode(_ message: some Encodable) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let messageData = try? encoder.encode(message) else { return "{}" }
        return String(decoding: messageData, as: UTF8.self)
    }

    // MARK: Server messages

    /// Reads one server message. Nil when it isn't a JSON object. Tolerant on
    /// purpose: a field of an unexpected type is treated as absent rather than
    /// losing the whole message (and its audio).
    static func decodeServerMessage(_ messageData: Data) -> ElevenLabsDialogueServerMessage? {
        guard let messageObject = try? JSONSerialization.jsonObject(with: messageData) as? [String: Any] else { return nil }
        var serverMessage = ElevenLabsDialogueServerMessage()

        if let base64Audio = messageObject["audio"] as? String, !base64Audio.isEmpty,
           let audioData = Data(base64Encoded: base64Audio), !audioData.isEmpty {
            serverMessage.audio = audioData
        }
        if let alignment = messageObject["alignment"] as? [String: Any],
           let alignmentCharacters = alignment["chars"] as? [String] {
            serverMessage.alignmentCharacters = alignmentCharacters
        }
        serverMessage.isFinalAudioForTurn = messageObject["is_final_audio_for_turn"] as? Bool == true
        // The docs say is_final; the TTS socket says isFinal. Either ends the stream.
        serverMessage.isFinal = messageObject["is_final"] as? Bool == true || messageObject["isFinal"] as? Bool == true

        let errorIdentifier = messageObject["error"] as? String
        let errorMessage = messageObject["message"] as? String
            ?? (messageObject["error"] as? [String: Any])?["message"] as? String
        if serverMessage.audio == nil, !serverMessage.isFinal, errorIdentifier != nil || errorMessage != nil {
            serverMessage.error = ElevenLabsDialogueServerError(
                identifier: errorIdentifier,
                message: errorMessage ?? errorIdentifier ?? "",
                closeCode: messageObject["code"] as? Int
            )
        }
        return serverMessage
    }
}

nonisolated struct ElevenLabsDialogueServerMessage: Equatable {
    /// PCM16 little-endian audio in the requested format; nil when the message has none.
    var audio: Data?
    /// The text this audio speaks, one Unicode scalar per element; empty
    /// without alignment (a sentence's first and last audio has none).
    var alignmentCharacters: [String] = []
    /// The last audio for everything flushed so far has been sent.
    var isFinalAudioForTurn = false
    /// The stream is over (after close_socket).
    var isFinal = false
    var error: ElevenLabsDialogueServerError?
}

nonisolated struct ElevenLabsDialogueServerError: Equatable {
    /// Machine-readable, e.g. "authentication_required".
    var identifier: String?
    var message: String
    /// The websocket close code that follows.
    var closeCode: Int?

    var logDescription: String {
        let details = [identifier, closeCode.map { "close code \($0)" }].compactMap { $0 }
        return details.isEmpty ? message : "\(message) (\(details.joined(separator: ", ")))"
    }
}

// MARK: - PCM16 decoding

/// Turns the socket's base64-decoded PCM16 (little-endian, mono) into Float32
/// samples for AVAudioPlayerNode. A sample can straddle two messages: the odd
/// byte waits for the next one.
nonisolated struct PCM16LittleEndianSampleDecoder {
    private var leftoverByte: UInt8?

    mutating func floatSamples(from pcm16Data: Data) -> [Float] {
        var audioBytes = pcm16Data
        if let leftoverByte {
            audioBytes.insert(leftoverByte, at: audioBytes.startIndex)
            self.leftoverByte = nil
        }
        if audioBytes.count % 2 == 1 {
            leftoverByte = audioBytes.removeLast()
        }
        let sampleCount = audioBytes.count / 2
        guard sampleCount > 0 else { return [] }
        return audioBytes.withUnsafeBytes { rawAudioBytes in
            (0..<sampleCount).map { sampleIndex in
                let littleEndianSample = rawAudioBytes.loadUnaligned(fromByteOffset: sampleIndex * 2, as: Int16.self)
                return Float(Int16(littleEndian: littleEndianSample)) / 32_768
            }
        }
    }

    mutating func reset() {
        leftoverByte = nil
    }
}

// MARK: - Speech cues

/// Which audio buffer holds which text, and when each cue runs, for one
/// reply. A cue (move the pointer, draw a mark) is tied to the start of the
/// last sentence sent; it runs when the buffer holding that sentence starts
/// playing. Offsets count Unicode scalars of the text sent, which is how the
/// socket's alignment counts (measured: one scalar per `chars` element).
///
/// The same rules as the English voice's cues (`ElevenLabsStreamingSpeechPlayer`),
/// kept as a value here so they can be checked without audio: the player
/// runs whatever cues a call returns, in order. `Cue` is the action type
/// (closures in the app, labels in the checks).
nonisolated struct SpeechCueTimeline<Cue> {
    /// Everything sent for synthesis in this reply, in order.
    private(set) var sentText = ""
    private(set) var sentCharacterCount = 0
    /// Where the last sentence sent starts (nil before any).
    private(set) var lastSentSentenceStartOffset: Int?
    /// How much of the sent text has audio back.
    private(set) var receivedAlignmentCharacterCount = 0
    /// How much of it has finished playing: what the user has heard.
    private(set) var playedBackCharacterCount = 0
    /// Cues whose sentence has no audio yet.
    private var pendingCues: [(characterOffset: Int, cue: Cue)] = []
    /// Buffers scheduled and not yet played, oldest first. Their cues run when
    /// that buffer has played back, i.e. when the next one starts.
    private var queuedAudioBuffers: [(identifier: Int, characterEndOffset: Int, cuesWhenPlayedBack: [Cue])] = []

    var queuedAudioBufferCount: Int { queuedAudioBuffers.count }
    var pendingCueCount: Int { pendingCues.count }

    /// What the user has heard so far, in whole characters: an audio message
    /// can end inside a Kannada cluster (ಸ್ಕ then ಾ), and half a cluster
    /// shouldn't reach Claude as what was heard.
    var heardText: String {
        var heardText = ""
        var heardScalarCount = 0
        for character in sentText {
            heardScalarCount += character.unicodeScalars.count
            guard heardScalarCount <= playedBackCharacterCount else { break }
            heardText.append(character)
        }
        return heardText
    }

    /// A sentence was sent for synthesis (exactly the text sent, trailing space included).
    mutating func recordTextSent(_ sentSentence: String) {
        guard !sentSentence.isEmpty else { return }
        sentText += sentSentence
        lastSentSentenceStartOffset = sentCharacterCount
        sentCharacterCount += sentSentence.unicodeScalars.count
    }

    /// Ties `cue` to the start of the last sentence sent.
    /// - Returns: the cues to run now (`cue` itself when nothing was sent, or its audio is already playing).
    mutating func addCueAtLastSentSentence(_ cue: Cue) -> [Cue] {
        guard let cueOffset = lastSentSentenceStartOffset else { return [cue] }
        if cueOffset >= receivedAlignmentCharacterCount {
            pendingCues.append((cueOffset, cue))
            return []
        }
        // Its audio is already here: run when the buffer holding it starts.
        guard let bufferIndex = queuedAudioBuffers.firstIndex(where: { $0.characterEndOffset > cueOffset }),
              bufferIndex > 0 else { return [cue] }
        queuedAudioBuffers[bufferIndex - 1].cuesWhenPlayedBack.append(cue)
        return []
    }

    /// An audio message arrived speaking these characters. Cues whose
    /// sentence starts in it run when it starts playing: attached to the
    /// buffer before it, or returned to run now when nothing is queued.
    /// Call before `recordAudioBufferQueued` for the same message.
    mutating func recordAlignment(_ alignmentCharacters: [String]) -> [Cue] {
        receivedAlignmentCharacterCount += alignmentCharacters.reduce(0) { $0 + $1.unicodeScalars.count }
        let reachedCues = pendingCues.filter { $0.characterOffset < receivedAlignmentCharacterCount }.map(\.cue)
        pendingCues.removeAll { $0.characterOffset < receivedAlignmentCharacterCount }
        guard !reachedCues.isEmpty else { return [] }
        if queuedAudioBuffers.isEmpty { return reachedCues }
        queuedAudioBuffers[queuedAudioBuffers.count - 1].cuesWhenPlayedBack += reachedCues
        return []
    }

    /// That message's audio was scheduled as buffer `identifier`.
    mutating func recordAudioBufferQueued(identifier: Int) {
        queuedAudioBuffers.append((identifier, receivedAlignmentCharacterCount, []))
    }

    /// Buffer `identifier` finished playing.
    /// - Returns: its cues, to run now (the next buffer is starting).
    mutating func recordAudioBufferPlayedBack(identifier: Int) -> [Cue] {
        guard let playedBufferIndex = queuedAudioBuffers.firstIndex(where: { $0.identifier == identifier }) else { return [] }
        let playedBuffer = queuedAudioBuffers.remove(at: playedBufferIndex)
        playedBackCharacterCount = max(playedBackCharacterCount, playedBuffer.characterEndOffset)
        return playedBuffer.cuesWhenPlayedBack
    }

    /// The queued audio is gone (the output device changed under the engine).
    /// - Returns: its cues, to run now, since their buffers will never play.
    mutating func dropQueuedAudioBuffers() -> [Cue] {
        let droppedCues = queuedAudioBuffers.flatMap(\.cuesWhenPlayedBack)
        queuedAudioBuffers = []
        return droppedCues
    }

    /// The reply is over, or its audio was lost.
    /// - Returns: every cue still waiting, to run now, so a pointer is never silently dropped.
    mutating func takeAllRemainingCues() -> [Cue] {
        let remainingCues = queuedAudioBuffers.flatMap(\.cuesWhenPlayedBack) + pendingCues.map(\.cue)
        queuedAudioBuffers = []
        pendingCues = []
        return remainingCues
    }
}
