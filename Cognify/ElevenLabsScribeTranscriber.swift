//
//  ElevenLabsScribeTranscriber.swift
//  Cognify
//
//  Push-to-talk transcription with ElevenLabs Scribe realtime
//  (`scribe_v2_realtime`) over a websocket.
//
//  Protocol (verified live against the API):
//    wss://api.elevenlabs.io/v1/speech-to-text/realtime
//        ?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual
//        &language_code=en   (the student's language: en, kn or hi; see VoiceLanguageChoice)
//    auth:    `xi-api-key` header
//    send:    {"message_type":"input_audio_chunk","audio_base_64":…,"commit":false,"sample_rate":16000}
//    commit:  the same message with empty audio and "commit": true (sent on key release)
//    receive: session_started, partial_transcript {text}, committed_transcript {text}
//  Measured: committed_transcript arrives ~0.4–0.6 s after the commit.
//
//  The socket takes ~0.4–0.8 s to open, but recording starts the moment the
//  key goes down. Audio is therefore buffered locally until Scribe reports
//  session_started, so the first words of an utterance are never lost.
//

import Foundation

struct ElevenLabsScribeTranscriberError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Creates one transcription session per push-to-talk utterance.
nonisolated final class ElevenLabsScribeTranscriber: @unchecked Sendable {
    private let elevenLabsAPIKey: String
    /// Scribe's `filter_background_audio` option: suppresses background
    /// noise and music before transcription.
    private let filterBackgroundAudio: Bool

    /// One long-lived URLSession for every Scribe socket. Creating and
    /// invalidating a URLSession per socket corrupts the OS connection pool
    /// after a few rapid reconnects ("Socket is not connected").
    private let sharedWebSocketURLSession = URLSession(configuration: .default)

    init(elevenLabsAPIKey: String, filterBackgroundAudio: Bool = false) {
        self.elevenLabsAPIKey = elevenLabsAPIKey
        self.filterBackgroundAudio = filterBackgroundAudio
    }

    /// Opens a session and returns immediately; audio can be appended right away.
    /// - Parameter languageCode: ISO 639-1 ("en", "kn", "hi"), the student's
    ///   explanation language (`VoiceLanguageChoice`). Pinning it stops Scribe
    ///   drifting into other languages (with noisy audio, auto-detection
    ///   switched languages mid-utterance); nil lets Scribe detect it. Chosen
    ///   per utterance, so a language picked in Settings applies from the next press.
    func startSession(
        languageCode: String?,
        onTranscriptUpdate: @escaping @Sendable (String) -> Void,
        onFinalTranscript: @escaping @Sendable (String) -> Void,
        onError: @escaping @Sendable (Error) -> Void
    ) -> ElevenLabsScribeSession {
        let scribeSession = ElevenLabsScribeSession(
            elevenLabsAPIKey: elevenLabsAPIKey,
            languageCode: languageCode,
            filterBackgroundAudio: filterBackgroundAudio,
            urlSession: sharedWebSocketURLSession,
            onTranscriptUpdate: onTranscriptUpdate,
            onFinalTranscript: onFinalTranscript,
            onError: onError
        )
        scribeSession.connect()
        return scribeSession
    }
}

/// One utterance. `appendPCM16Audio` is called on the audio thread and the
/// other methods on the main thread, so all mutable state lives on `stateQueue`.
nonisolated final class ElevenLabsScribeSession: @unchecked Sendable {
    private static let sampleRate = 16_000
    /// ~100 ms of 16 kHz mono PCM16. Scribe recommends 0.1–1 s chunks.
    private static let audioChunkByteCount = 3_200

    private let elevenLabsAPIKey: String
    private let languageCode: String?
    private let filterBackgroundAudio: Bool
    private let urlSession: URLSession
    private let onTranscriptUpdate: @Sendable (String) -> Void
    private let onFinalTranscript: @Sendable (String) -> Void
    private let onError: @Sendable (Error) -> Void

    private let stateQueue = DispatchQueue(label: "cognify.scribe-session")

    // Everything below is only touched on stateQueue.
    private var webSocketTask: URLSessionWebSocketTask?
    /// True once Scribe sent session_started; until then outgoing messages queue up.
    private var isScribeSessionStarted = false
    private var pendingOutgoingMessages: [String] = []
    private var unsentAudioBytes = Data()
    private var committedTranscriptText = ""
    private var latestPartialTranscriptText = ""
    private var hasRequestedFinalTranscript = false
    private var hasFinished = false
    // Diagnostics for the debug log.
    private var connectStartedAt = Date()
    private var totalAudioBytesAppended = 0

    init(
        elevenLabsAPIKey: String,
        languageCode: String?,
        filterBackgroundAudio: Bool,
        urlSession: URLSession,
        onTranscriptUpdate: @escaping @Sendable (String) -> Void,
        onFinalTranscript: @escaping @Sendable (String) -> Void,
        onError: @escaping @Sendable (Error) -> Void
    ) {
        self.elevenLabsAPIKey = elevenLabsAPIKey
        self.languageCode = languageCode
        self.filterBackgroundAudio = filterBackgroundAudio
        self.urlSession = urlSession
        self.onTranscriptUpdate = onTranscriptUpdate
        self.onFinalTranscript = onFinalTranscript
        self.onError = onError
    }

    fileprivate func connect() {
        var urlComponents = URLComponents(string: "wss://api.elevenlabs.io/v1/speech-to-text/realtime")!
        urlComponents.queryItems = [
            URLQueryItem(name: "model_id", value: "scribe_v2_realtime"),
            URLQueryItem(name: "audio_format", value: "pcm_16000"),
            URLQueryItem(name: "commit_strategy", value: "manual"),
        ]
        if let languageCode {
            urlComponents.queryItems?.append(URLQueryItem(name: "language_code", value: languageCode))
        }
        if filterBackgroundAudio {
            urlComponents.queryItems?.append(URLQueryItem(name: "filter_background_audio", value: "true"))
        }
        var webSocketRequest = URLRequest(url: urlComponents.url!)
        webSocketRequest.setValue(elevenLabsAPIKey, forHTTPHeaderField: "xi-api-key")

        let newWebSocketTask = urlSession.webSocketTask(with: webSocketRequest)
        stateQueue.sync {
            webSocketTask = newWebSocketTask
            connectStartedAt = Date()
        }
        newWebSocketTask.resume()
        receiveNextMessage(from: newWebSocketTask)
    }

    /// Appends 16 kHz mono PCM16 audio. Safe to call from the audio thread.
    func appendPCM16Audio(_ pcm16AudioData: Data) {
        stateQueue.async {
            guard !self.hasFinished, !self.hasRequestedFinalTranscript else { return }
            self.totalAudioBytesAppended += pcm16AudioData.count
            self.unsentAudioBytes.append(pcm16AudioData)
            while self.unsentAudioBytes.count >= Self.audioChunkByteCount {
                let audioChunk = Data(self.unsentAudioBytes.prefix(Self.audioChunkByteCount))
                self.unsentAudioBytes.removeFirst(Self.audioChunkByteCount)
                self.sendAudioChunk(audioChunk, shouldCommit: false)
            }
        }
    }

    /// Key released: flush remaining audio and ask Scribe for the final transcript.
    /// If Scribe hasn't answered within `fallbackDelaySeconds`, the latest
    /// partial transcript is delivered instead, so the UI can never hang here.
    func requestFinalTranscript(fallbackDelaySeconds: TimeInterval = 3) {
        stateQueue.async {
            guard !self.hasFinished, !self.hasRequestedFinalTranscript else { return }
            self.hasRequestedFinalTranscript = true
            if !self.unsentAudioBytes.isEmpty {
                self.sendAudioChunk(self.unsentAudioBytes, shouldCommit: false)
                self.unsentAudioBytes.removeAll()
            }
            self.sendAudioChunk(Data(), shouldCommit: true)
            let recordedSeconds = Double(self.totalAudioBytesAppended) / Double(Self.sampleRate * 2)
            CognifyDebugLog.write("📝 Scribe commit: \(String(format: "%.1f", recordedSeconds)) s of audio, socket \(self.isScribeSessionStarted ? "open" : "still connecting")")
        }
        stateQueue.asyncAfter(deadline: .now() + fallbackDelaySeconds) {
            guard !self.hasFinished else { return }
            print("⚠️ Scribe: no committed transcript after \(fallbackDelaySeconds)s; using the latest partial")
            self.finish(withTranscript: self.combinedTranscriptText())
        }
    }

    func cancel() {
        stateQueue.async {
            self.hasFinished = true
            self.webSocketTask?.cancel(with: .normalClosure, reason: nil)
            self.webSocketTask = nil
        }
    }

    // MARK: - Sending (stateQueue only)

    private func sendAudioChunk(_ audioChunk: Data, shouldCommit: Bool) {
        let audioChunkMessage: [String: Any] = [
            "message_type": "input_audio_chunk",
            "audio_base_64": audioChunk.base64EncodedString(),
            "commit": shouldCommit,
            "sample_rate": Self.sampleRate,
        ]
        guard let messageData = try? JSONSerialization.data(withJSONObject: audioChunkMessage),
              let messageText = String(data: messageData, encoding: .utf8) else { return }

        if isScribeSessionStarted {
            sendTextMessage(messageText)
        } else {
            pendingOutgoingMessages.append(messageText)
        }
    }

    private func sendTextMessage(_ messageText: String) {
        webSocketTask?.send(.string(messageText)) { [weak self] sendError in
            guard let self, let sendError else { return }
            self.stateQueue.async { self.fail(with: sendError) }
        }
    }

    // MARK: - Receiving

    private func receiveNextMessage(from receivingWebSocketTask: URLSessionWebSocketTask) {
        receivingWebSocketTask.receive { [weak self] receiveResult in
            guard let self else { return }
            self.stateQueue.async {
                guard !self.hasFinished else { return }
                switch receiveResult {
                case .success(.string(let messageText)):
                    self.handleScribeMessage(Data(messageText.utf8))
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .success(.data(let messageData)):
                    self.handleScribeMessage(messageData)
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .success:
                    self.receiveNextMessage(from: receivingWebSocketTask)
                case .failure(let receiveError):
                    self.fail(with: receiveError)
                }
            }
        }
    }

    private func handleScribeMessage(_ messageData: Data) {
        guard let messageObject = try? JSONSerialization.jsonObject(with: messageData) as? [String: Any],
              let messageType = messageObject["message_type"] as? String else { return }

        switch messageType {
        case "session_started":
            isScribeSessionStarted = true
            CognifyDebugLog.write("📝 Scribe connected in \(Int(Date().timeIntervalSince(connectStartedAt) * 1000)) ms (language \(languageCode ?? "detected"))")
            let queuedMessages = pendingOutgoingMessages
            pendingOutgoingMessages.removeAll()
            queuedMessages.forEach(sendTextMessage)

        case "partial_transcript":
            latestPartialTranscriptText = messageObject["text"] as? String ?? ""
            onTranscriptUpdate(combinedTranscriptText())

        case "committed_transcript":
            let committedSegmentText = (messageObject["text"] as? String ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !committedSegmentText.isEmpty {
                committedTranscriptText = [committedTranscriptText, committedSegmentText]
                    .filter { !$0.isEmpty }
                    .joined(separator: " ")
            }
            latestPartialTranscriptText = ""
            onTranscriptUpdate(committedTranscriptText)
            // With manual commits, our key-release commit yields the final segment.
            if hasRequestedFinalTranscript {
                finish(withTranscript: committedTranscriptText)
            }

        case "committed_transcript_with_timestamps":
            break

        default:
            // Every other message type is an error: auth_error, quota_exceeded,
            // insufficient_audio_activity, rate_limited, input_error, ...
            let errorDetail = messageObject["message"] as? String ?? messageObject["error"] as? String ?? ""
            fail(with: ElevenLabsScribeTranscriberError(message: "Scribe \(messageType): \(errorDetail)"))
        }
    }

    // MARK: - Finishing (stateQueue only)

    private func finish(withTranscript transcriptText: String) {
        guard !hasFinished else { return }
        hasFinished = true
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        let finalTranscriptText = ScribeTranscriptCleanup.removingAudioEventTags(from: transcriptText)
        CognifyDebugLog.write("📝 Scribe final transcript (\(finalTranscriptText.count) chars): \"\(finalTranscriptText.prefix(80))\"")
        onFinalTranscript(finalTranscriptText)
    }

    /// After the key is released, an error still yields whatever was heard so
    /// far; before that, it's reported as an error.
    private func fail(with error: Error) {
        guard !hasFinished else { return }
        CognifyDebugLog.write("📝 Scribe error (\(hasRequestedFinalTranscript ? "after" : "before") key release): \(error.localizedDescription)")
        if hasRequestedFinalTranscript {
            print("⚠️ Scribe error after key release (\(error.localizedDescription)); using what was heard")
            finish(withTranscript: combinedTranscriptText())
        } else {
            hasFinished = true
            webSocketTask?.cancel(with: .normalClosure, reason: nil)
            webSocketTask = nil
            onError(error)
        }
    }

    private func combinedTranscriptText() -> String {
        [committedTranscriptText, latestPartialTranscriptText]
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }
}
