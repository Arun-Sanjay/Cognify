//
//  ElevenLabsBatchTranscriber.swift
//  Cognify
//
//  "Accurate" transcription mode: the whole utterance is recorded while the
//  key is held, then sent in one request to ElevenLabs' batch Speech to Text
//  (`POST /v1/speech-to-text`) after release. This is how the user's
//  personal2 web voice mode transcribes, which they found more accurate than
//  streaming; the model hears the whole sentence before deciding.
//
//  Request (from the API reference):
//    model_id=scribe_v1, language_code=en (the student's language: en, kn or
//    hi; see VoiceLanguageChoice), tag_audio_events=false,
//    file_format=pcm_s16le_16 (raw 16 kHz mono PCM16, the format Cognify
//    already produces; the docs say it has lower latency than encoded audio)
//
//  Measured on speech mixed into the user's real room noise (0 and −6 dB SNR):
//  scribe_v1 answered ~1.1–1.3 s after release (realtime: ~0.5 s); scribe_v2
//  batch was as accurate but spiked to 4–5.5 s, so v1 is used.
//

import Foundation

struct ElevenLabsBatchTranscriberError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

nonisolated final class ElevenLabsBatchTranscriber: @unchecked Sendable {
    static let modelID = "scribe_v1"

    private let elevenLabsAPIKey: String
    private let urlSession: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }()

    init(elevenLabsAPIKey: String) {
        self.elevenLabsAPIKey = elevenLabsAPIKey
    }

    /// Transcribes 16 kHz mono little-endian PCM16 audio.
    /// - Parameter languageCode: ISO 639-1 ("en", "kn", "hi"), the student's
    ///   explanation language (`VoiceLanguageChoice`), pinned for the same
    ///   reason as realtime Scribe's.
    func transcribe(pcm16Audio: Data, languageCode: String) async throws -> String {
        // The API rejects anything under 100 ms (3,200 bytes at 16 kHz PCM16).
        guard pcm16Audio.count >= 3_200 else { return "" }

        var transcriptionRequest = URLRequest(url: URL(string: "https://api.elevenlabs.io/v1/speech-to-text")!)
        transcriptionRequest.httpMethod = "POST"
        transcriptionRequest.setValue(elevenLabsAPIKey, forHTTPHeaderField: "xi-api-key")
        let multipartBoundary = "cognify-\(UUID().uuidString)"
        transcriptionRequest.setValue("multipart/form-data; boundary=\(multipartBoundary)", forHTTPHeaderField: "Content-Type")

        var requestBody = Data()
        let formFields = [
            ("model_id", Self.modelID),
            ("language_code", languageCode),
            ("tag_audio_events", "false"),
            ("file_format", "pcm_s16le_16"),
        ]
        for (fieldName, fieldValue) in formFields {
            requestBody.append(Data("--\(multipartBoundary)\r\nContent-Disposition: form-data; name=\"\(fieldName)\"\r\n\r\n\(fieldValue)\r\n".utf8))
        }
        requestBody.append(Data("--\(multipartBoundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.pcm\"\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
        requestBody.append(pcm16Audio)
        requestBody.append(Data("\r\n--\(multipartBoundary)--\r\n".utf8))
        transcriptionRequest.httpBody = requestBody

        let (responseData, response) = try await urlSession.data(for: transcriptionRequest)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw ElevenLabsBatchTranscriberError(message: "No response from ElevenLabs.")
        }
        guard httpResponse.statusCode == 200 else {
            let responseText = String(decoding: responseData.prefix(300), as: UTF8.self)
            throw ElevenLabsBatchTranscriberError(message: "ElevenLabs transcription failed (HTTP \(httpResponse.statusCode)): \(responseText)")
        }
        let responseObject = try JSONSerialization.jsonObject(with: responseData) as? [String: Any]
        return ScribeTranscriptCleanup.removingAudioEventTags(from: responseObject?["text"] as? String ?? "")
    }
}

/// Scribe marks non-speech audio in parentheses or brackets ("(background
/// noise)", "(laughs)", "[music]"). Those are never words the user said; in a
/// noisy room they would otherwise be sent to Claude as the message. Same
/// cleanup as personal2's `stripAudioEventTags`.
nonisolated enum ScribeTranscriptCleanup {
    static func removingAudioEventTags(from transcriptText: String) -> String {
        transcriptText
            .replacingOccurrences(of: #"\([^()]*\)"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\[[^\[\]]*\]"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
