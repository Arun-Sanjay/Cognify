//
//  ElevenLabsVoiceLanguage.swift
//  Cognify
//
//  What the student's explanation language (Settings → Language) means for
//  the voice pipeline: which language Scribe is pinned to, which on-device
//  locale matches it, and which voice speaks the replies. The bridge decides
//  the mapping (learner_get's `speech`, from `speechChoiceFor` in
//  bridge/src/languages/speechLanguages.ts); the app only reads it:
//
//    explanation language   Scribe   on-device   reply voice
//    English                en       en-IN       Flash v2.5, the multi-context TTS socket (as before Phase 7)
//    Hindi, Hinglish        hi       hi-IN       Flash v2.5 (it speaks Hindi)
//    Kannada, Kanglish      kn       kn-IN       eleven_v4_turbo over Text to Dialogue (Flash has no Kannada)
//
//  A tutor session keeps the language it started in until it ends (the
//  bridge writes all its briefs in it), so in its chat the voice follows the
//  session, not a later change in Settings (`forChat`).
//
//  Plain values, checked offline by tools/swift-checks/VoiceLanguageChoiceChecks.swift.
//  Anything missing or unrecognised falls back to English, which is exactly
//  the pipeline as it was before languages: a newer bridge can never leave
//  the student without a voice or a transcriber.
//

import Foundation

/// Which player speaks a reply.
nonisolated enum SpokenReplyVoice: Equatable, Sendable {
    /// `ElevenLabsStreamingSpeechPlayer`: Flash v2.5 on the multi-context TTS socket.
    case multiContextFlash
    /// `ElevenLabsDialogueSpeechPlayer`: eleven_v4_turbo over Text to Dialogue.
    /// `languageCode` is the socket's `language_code`, or nil to let the model
    /// tell the language from the text.
    case textToDialogue(languageCode: String?)
}

/// The transcription language and the reply voice for one explanation language.
nonisolated struct VoiceLanguageChoice: Equatable, Sendable {
    /// Scribe's `language_code`, for realtime (Fast) and batch (Accurate).
    /// Always pinned: with noisy audio, Scribe's automatic detection drifted
    /// into other languages. Scribe keeps English words in Latin script
    /// whatever the code, so "denominator" still arrives as an English word.
    let transcriptionLanguageCode: String
    /// The same language for Apple's on-device transcriber (voice-and-speech.md §7).
    let onDeviceSpeechLanguage: OnDeviceSpeechLanguage
    let replyVoice: SpokenReplyVoice

    /// Before anything is known about the student's language (no bridge yet,
    /// learner data unavailable), and for English: the pipeline as it was.
    static let english = VoiceLanguageChoice(
        transcriptionLanguageCode: "en",
        onDeviceSpeechLanguage: .englishIndia,
        replyVoice: .multiContextFlash
    )

    /// Whether the Kannada voice is told its language (`language_code=kn`) or
    /// left to tell it from the text. Off until the user has listened to the
    /// saved samples, the same Kanglish sentence with the code unset and
    /// forced (lead decision C8; docs/languages/voice-samples/kanglish-language-unset.wav and docs/languages/voice-samples/kanglish-language-kn.wav,
    /// docs/languages/voice-and-speech.md §8). Turned on, Kannada gets "kn" and
    /// Kanglish keeps whatever the bridge sends (unset for the mixes).
    static let textToDialogueForcesLanguageCode = false

    /// The languages Scribe is pinned to (ISO 639-1); anything else is English.
    static let transcriptionLanguageCodes: Set<String> = ["en", "hi", "kn"]

    init(transcriptionLanguageCode: String, onDeviceSpeechLanguage: OnDeviceSpeechLanguage, replyVoice: SpokenReplyVoice) {
        self.transcriptionLanguageCode = transcriptionLanguageCode
        self.onDeviceSpeechLanguage = onDeviceSpeechLanguage
        self.replyVoice = replyVoice
    }

    /// Reads the bridge's speech choice (`SpeechChoice` in speechLanguages.ts).
    /// - Parameters:
    ///   - speechToTextLanguageCode: `speechToText.languageCode` ("en", "hi", "kn").
    ///   - onDeviceLocale: `speechToText.onDeviceLocale` ("en-IN", "hi-IN", "kn-IN").
    ///   - textToSpeechTransport: `textToSpeech.transport` ("tts-multi-context" or "text-to-dialogue").
    ///   - textToSpeechLanguageCode: `textToSpeech.languageCode`, nil when the bridge leaves it unset.
    ///   - forcesTextToDialogueLanguageCode: see `textToDialogueForcesLanguageCode`.
    init(
        speechToTextLanguageCode: String?,
        onDeviceLocale: String?,
        textToSpeechTransport: String?,
        textToSpeechLanguageCode: String?,
        forcesTextToDialogueLanguageCode: Bool = VoiceLanguageChoice.textToDialogueForcesLanguageCode
    ) {
        let transcriptionLanguageCode = speechToTextLanguageCode
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .flatMap { Self.transcriptionLanguageCodes.contains($0) ? $0 : nil }
            ?? "en"
        self.transcriptionLanguageCode = transcriptionLanguageCode

        // The locale the bridge names, if it's one offered to students;
        // otherwise the one that goes with the transcription language.
        let namedOnDeviceLanguage = onDeviceLocale
            .flatMap(OnDeviceSpeechLanguage.matching(localeIdentifier:))
            .flatMap { $0.isOfferedToStudents ? $0 : nil }
        onDeviceSpeechLanguage = namedOnDeviceLanguage ?? Self.onDeviceSpeechLanguage(forTranscriptionLanguageCode: transcriptionLanguageCode)

        let usesTextToDialogue: Bool
        switch textToSpeechTransport {
        case "text-to-dialogue": usesTextToDialogue = true
        case "tts-multi-context": usesTextToDialogue = false
        // A transport this app doesn't know: Flash can't speak Kannada, so
        // Kannada still goes to the voice that can.
        default: usesTextToDialogue = transcriptionLanguageCode == "kn"
        }
        if usesTextToDialogue {
            replyVoice = .textToDialogue(languageCode: forcesTextToDialogueLanguageCode ? textToSpeechLanguageCode : nil)
        } else {
            replyVoice = .multiContextFlash
        }
    }

    /// The choice for an explanation language by name (the wire values of
    /// `ExplanationLanguage`: "english", "kannada", "kannada-english", "hindi",
    /// "hindi-english"), mapped as the bridge's `speechChoiceFor` does with its
    /// default options. Nil for a name this app doesn't know. For a language
    /// the bridge hasn't sent a speech choice for: a tutor session's own.
    init?(explanationLanguage: String, forcesTextToDialogueLanguageCode: Bool = VoiceLanguageChoice.textToDialogueForcesLanguageCode) {
        let speechToTextLanguageCode: String
        let textToSpeechTransport: String
        let textToSpeechLanguageCode: String?
        switch explanationLanguage {
        case "english":
            (speechToTextLanguageCode, textToSpeechTransport, textToSpeechLanguageCode) = ("en", "tts-multi-context", nil)
        case "kannada":
            (speechToTextLanguageCode, textToSpeechTransport, textToSpeechLanguageCode) = ("kn", "text-to-dialogue", "kn")
        case "kannada-english":
            // A mix leaves the voice's language unset (the model hears both in the text).
            (speechToTextLanguageCode, textToSpeechTransport, textToSpeechLanguageCode) = ("kn", "text-to-dialogue", nil)
        case "hindi":
            (speechToTextLanguageCode, textToSpeechTransport, textToSpeechLanguageCode) = ("hi", "tts-multi-context", "hi")
        case "hindi-english":
            (speechToTextLanguageCode, textToSpeechTransport, textToSpeechLanguageCode) = ("hi", "tts-multi-context", nil)
        default:
            return nil
        }
        self.init(
            speechToTextLanguageCode: speechToTextLanguageCode,
            onDeviceLocale: nil,
            textToSpeechTransport: textToSpeechTransport,
            textToSpeechLanguageCode: textToSpeechLanguageCode,
            forcesTextToDialogueLanguageCode: forcesTextToDialogueLanguageCode
        )
    }

    /// The choice for the chat on screen. A tutor session keeps the language
    /// it started in until it ends: the bridge fixes it when the session is
    /// planned and writes every brief of it in that language
    /// (tutorSessions.ts, `sessionLanguageProfile`), whatever Settings says
    /// later. So while the chat holds a running session in another language
    /// than the saved one, the voice and Scribe follow the session (a Kannada
    /// session is never spoken by the Flash voice, which has no Kannada).
    /// Every other chat, and a session in the saved language, follows the
    /// saved choice, the bridge's own `speech`.
    /// - Parameters:
    ///   - runningTutorSessionLanguage: the running session's language in the
    ///     chat on screen (`TutorStateView.language`), nil when there's none.
    ///   - savedExplanationLanguage: Settings → Language (learner_get's profile), nil until known.
    ///   - savedChoice: that language's choice from the bridge, nil until known.
    static func forChat(
        runningTutorSessionLanguage: String?,
        savedExplanationLanguage: String?,
        savedChoice: VoiceLanguageChoice?
    ) -> VoiceLanguageChoice {
        let sessionChoice = runningTutorSessionLanguage.flatMap { VoiceLanguageChoice(explanationLanguage: $0) }
        guard let sessionChoice else { return savedChoice ?? .english }
        if runningTutorSessionLanguage == savedExplanationLanguage { return savedChoice ?? sessionChoice }
        return sessionChoice
    }

    private static func onDeviceSpeechLanguage(forTranscriptionLanguageCode languageCode: String) -> OnDeviceSpeechLanguage {
        switch languageCode {
        case "kn": .kannadaIndia
        case "hi": .hindiIndia
        default: .englishIndia
        }
    }

    /// For the debug log: "Scribe kn, on-device kn-IN, Text to Dialogue voice (language unset)".
    var logDescription: String {
        let voiceDescription = switch replyVoice {
        case .multiContextFlash: "Flash voice"
        case .textToDialogue(let languageCode): "Text to Dialogue voice (language \(languageCode ?? "unset"))"
        }
        return "Scribe \(transcriptionLanguageCode), on-device \(onDeviceSpeechLanguage.rawValue), \(voiceDescription)"
    }
}
