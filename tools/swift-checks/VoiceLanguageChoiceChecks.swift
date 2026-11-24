//
//  VoiceLanguageChoiceChecks.swift
//  Cognify swift-checks
//
//  Offline checks for Cognify/ElevenLabsVoiceLanguage.swift: what the
//  bridge's speech choice for each explanation language means for the voice
//  pipeline (Scribe's language, the on-device locale, which player speaks),
//  and that anything missing or unknown keeps today's English pipeline.
//  Also: a running tutor session keeps the voice of the language it started
//  in, whatever Settings says since (`VoiceLanguageChoice.forChat`; review
//  finding voice-2: a Kannada session was spoken by the Flash voice).
//  Compiled with that file and OnDeviceSpeechSupport.swift into a small
//  program and run, like the other checks; nothing goes over the network.
//
//    compile_and_run VoiceLanguageChoiceChecks \
//      "$CHECKS_DIRECTORY/VoiceLanguageChoiceChecks.swift" \
//      "$REPOSITORY_ROOT/Cognify/ElevenLabsVoiceLanguage.swift" \
//      "$REPOSITORY_ROOT/Cognify/OnDeviceSpeechSupport.swift"
//

import Foundation

@main
struct VoiceLanguageChoiceChecks {
    /// What the bridge's `speechChoiceFor` returns for each language, with its
    /// default options (printed from bridge/src/languages/speechLanguages.ts,
    /// 2026-11-13): speechToText.languageCode, onDeviceLocale,
    /// textToSpeech.transport and textToSpeech.languageCode.
    struct BridgeSpeechChoice {
        let language: String
        let speechToTextLanguageCode: String
        let onDeviceLocale: String
        let textToSpeechTransport: String
        let textToSpeechLanguageCode: String?
    }

    static let bridgeSpeechChoices = [
        BridgeSpeechChoice(language: "english", speechToTextLanguageCode: "en", onDeviceLocale: "en-IN", textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: nil),
        BridgeSpeechChoice(language: "kannada", speechToTextLanguageCode: "kn", onDeviceLocale: "kn-IN", textToSpeechTransport: "text-to-dialogue", textToSpeechLanguageCode: "kn"),
        BridgeSpeechChoice(language: "hindi", speechToTextLanguageCode: "hi", onDeviceLocale: "hi-IN", textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: "hi"),
        BridgeSpeechChoice(language: "kannada-english", speechToTextLanguageCode: "kn", onDeviceLocale: "kn-IN", textToSpeechTransport: "text-to-dialogue", textToSpeechLanguageCode: nil),
        BridgeSpeechChoice(language: "hindi-english", speechToTextLanguageCode: "hi", onDeviceLocale: "hi-IN", textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: nil),
    ]

    static func main() {
        var checkRecorder = VoiceLanguageCheckRecorder()

        checkEnglishIsTodaysPipeline(&checkRecorder)
        checkEachLanguage(&checkRecorder)
        checkTheKannadaVoiceLeavesItsLanguageUnset(&checkRecorder)
        checkForcingTheLanguageCodeLater(&checkRecorder)
        checkUnknownValuesFallBackToEnglish(&checkRecorder)
        checkOnDeviceLocales(&checkRecorder)
        checkLogDescription(&checkRecorder)
        checkTheLanguageByNameMatchesTheBridge(&checkRecorder)
        checkATutorSessionKeepsItsLanguage(&checkRecorder)

        print("")
        print("\(checkRecorder.passedCount) passed, \(checkRecorder.failedCount) failed")
        exit(checkRecorder.failedCount == 0 ? 0 : 1)
    }

    static func choice(for bridgeSpeechChoice: BridgeSpeechChoice, forcingLanguageCode: Bool = VoiceLanguageChoice.textToDialogueForcesLanguageCode) -> VoiceLanguageChoice {
        VoiceLanguageChoice(
            speechToTextLanguageCode: bridgeSpeechChoice.speechToTextLanguageCode,
            onDeviceLocale: bridgeSpeechChoice.onDeviceLocale,
            textToSpeechTransport: bridgeSpeechChoice.textToSpeechTransport,
            textToSpeechLanguageCode: bridgeSpeechChoice.textToSpeechLanguageCode,
            forcesTextToDialogueLanguageCode: forcingLanguageCode
        )
    }

    static func bridgeChoice(_ language: String) -> BridgeSpeechChoice {
        bridgeSpeechChoices.first { $0.language == language }!
    }

    // MARK: Cases

    static func checkEnglishIsTodaysPipeline(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        // Exactly what the coordinator used before languages: Scribe pinned to
        // English, the Flash voice.
        expect(VoiceLanguageChoice.english.transcriptionLanguageCode, equals: "en", "English pins Scribe to en", &failures)
        expect(VoiceLanguageChoice.english.replyVoice, equals: .multiContextFlash, "English speaks with the Flash voice", &failures)
        expect(VoiceLanguageChoice.english.onDeviceSpeechLanguage, equals: .englishIndia, "English is en-IN on device", &failures)
        expect(choice(for: bridgeChoice("english")), equals: .english, "the bridge's English choice is today's pipeline", &failures)
        checkRecorder.record("English (and the default) is the pipeline as it was", failures: failures)
    }

    static func checkEachLanguage(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        let expectations: [(language: String, scribe: String, onDevice: OnDeviceSpeechLanguage, voice: SpokenReplyVoice)] = [
            ("english", "en", .englishIndia, .multiContextFlash),
            ("kannada", "kn", .kannadaIndia, .textToDialogue(languageCode: nil)),
            ("kannada-english", "kn", .kannadaIndia, .textToDialogue(languageCode: nil)),
            // Flash v2.5 speaks Hindi, so Hindi and Hinglish stay on the English socket.
            ("hindi", "hi", .hindiIndia, .multiContextFlash),
            ("hindi-english", "hi", .hindiIndia, .multiContextFlash),
        ]
        for expectation in expectations {
            var failures: [String] = []
            let voiceLanguageChoice = choice(for: bridgeChoice(expectation.language))
            expect(voiceLanguageChoice.transcriptionLanguageCode, equals: expectation.scribe, "Scribe language", &failures)
            expect(voiceLanguageChoice.onDeviceSpeechLanguage, equals: expectation.onDevice, "on-device locale", &failures)
            expect(voiceLanguageChoice.replyVoice, equals: expectation.voice, "reply voice", &failures)
            checkRecorder.record("\(expectation.language): Scribe \(expectation.scribe), \(expectation.onDevice.rawValue), \(describe(expectation.voice))", failures: failures)
        }
    }

    /// Lead decision C8: the Kannada voice's language code stays unset until
    /// the user has listened to the samples, even though the bridge sends
    /// "kn" for Kannada.
    static func checkTheKannadaVoiceLeavesItsLanguageUnset(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        expect(VoiceLanguageChoice.textToDialogueForcesLanguageCode, equals: false, "forcing is off by default", &failures)
        expect(choice(for: bridgeChoice("kannada")).replyVoice, equals: .textToDialogue(languageCode: nil), "Kannada's \"kn\" isn't applied", &failures)
        checkRecorder.record("the Kannada voice leaves language_code unset until the user has listened", failures: failures)
    }

    static func checkForcingTheLanguageCodeLater(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        expect(choice(for: bridgeChoice("kannada"), forcingLanguageCode: true).replyVoice, equals: .textToDialogue(languageCode: "kn"), "Kannada forced is kn", &failures)
        // The bridge leaves the mixes unset; forcing in the app doesn't invent a code.
        expect(choice(for: bridgeChoice("kannada-english"), forcingLanguageCode: true).replyVoice, equals: .textToDialogue(languageCode: nil), "Kanglish keeps the bridge's unset code", &failures)
        // Forcing only concerns the Kannada voice: Hindi stays on Flash.
        expect(choice(for: bridgeChoice("hindi"), forcingLanguageCode: true).replyVoice, equals: .multiContextFlash, "Hindi stays on the Flash voice", &failures)
        checkRecorder.record("once forcing is turned on, Kannada gets kn and Kanglish stays unset", failures: failures)
    }

    static func checkUnknownValuesFallBackToEnglish(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        let nothingKnown = VoiceLanguageChoice(speechToTextLanguageCode: nil, onDeviceLocale: nil, textToSpeechTransport: nil, textToSpeechLanguageCode: nil)
        expect(nothingKnown, equals: .english, "nothing known is English", &failures)
        let unknownLanguage = VoiceLanguageChoice(speechToTextLanguageCode: "ta", onDeviceLocale: "ta-IN", textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: "ta")
        expect(unknownLanguage, equals: .english, "a language the app doesn't offer is English", &failures)
        let spacedAndCapitalised = VoiceLanguageChoice(speechToTextLanguageCode: " KN ", onDeviceLocale: "kn_IN", textToSpeechTransport: "text-to-dialogue", textToSpeechLanguageCode: "kn")
        expect(spacedAndCapitalised.transcriptionLanguageCode, equals: "kn", "a code is trimmed and lowercased", &failures)
        // A newer bridge's transport: Kannada still goes to the voice that speaks it, anything else to Flash.
        let unknownTransportKannada = VoiceLanguageChoice(speechToTextLanguageCode: "kn", onDeviceLocale: "kn-IN", textToSpeechTransport: "text-to-dialogue-v2", textToSpeechLanguageCode: "kn")
        expect(unknownTransportKannada.replyVoice, equals: .textToDialogue(languageCode: nil), "an unknown transport keeps Kannada on Text to Dialogue", &failures)
        let unknownTransportHindi = VoiceLanguageChoice(speechToTextLanguageCode: "hi", onDeviceLocale: "hi-IN", textToSpeechTransport: "something-new", textToSpeechLanguageCode: "hi")
        expect(unknownTransportHindi.replyVoice, equals: .multiContextFlash, "an unknown transport puts Hindi on Flash", &failures)
        // The bridge's option to try v4 Turbo for Hindi: the app follows the transport.
        let hindiOnTextToDialogue = VoiceLanguageChoice(speechToTextLanguageCode: "hi", onDeviceLocale: "hi-IN", textToSpeechTransport: "text-to-dialogue", textToSpeechLanguageCode: "hi")
        expect(hindiOnTextToDialogue.replyVoice, equals: .textToDialogue(languageCode: nil), "Hindi on v4 Turbo follows the transport", &failures)
        checkRecorder.record("missing or unknown values never leave the student without a voice", failures: failures)
    }

    static func checkOnDeviceLocales(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        // The mixed locale isn't offered until it's measured: the language's own locale instead.
        let mixedLocale = VoiceLanguageChoice(speechToTextLanguageCode: "kn", onDeviceLocale: "mul-IN", textToSpeechTransport: "text-to-dialogue", textToSpeechLanguageCode: nil)
        expect(mixedLocale.onDeviceSpeechLanguage, equals: .kannadaIndia, "mul-IN falls back to kn-IN", &failures)
        // Apple's spelling with an underscore matches too.
        let underscoreLocale = VoiceLanguageChoice(speechToTextLanguageCode: "hi", onDeviceLocale: "hi_IN", textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: nil)
        expect(underscoreLocale.onDeviceSpeechLanguage, equals: .hindiIndia, "hi_IN is Hindi", &failures)
        let missingLocale = VoiceLanguageChoice(speechToTextLanguageCode: "hi", onDeviceLocale: nil, textToSpeechTransport: "tts-multi-context", textToSpeechLanguageCode: nil)
        expect(missingLocale.onDeviceSpeechLanguage, equals: .hindiIndia, "no locale: the transcription language's", &failures)
        checkRecorder.record("the on-device locale follows the language, never the untested mixed one", failures: failures)
    }

    static func checkLogDescription(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        expect(choice(for: bridgeChoice("kannada")).logDescription, equals: "Scribe kn, on-device kn-IN, Text to Dialogue voice (language unset)", "Kannada", &failures)
        expect(VoiceLanguageChoice.english.logDescription, equals: "Scribe en, on-device en-IN, Flash voice", "English", &failures)
        checkRecorder.record("the debug log says which language and voice", failures: failures)
    }

    /// The mapping by name (for a session's own language) is the bridge's speech choice, field for field.
    static func checkTheLanguageByNameMatchesTheBridge(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        for bridgeSpeechChoice in bridgeSpeechChoices {
            for forcing in [false, true] {
                let byName = VoiceLanguageChoice(explanationLanguage: bridgeSpeechChoice.language, forcesTextToDialogueLanguageCode: forcing)
                expect(byName, equals: choice(for: bridgeSpeechChoice, forcingLanguageCode: forcing), "\(bridgeSpeechChoice.language)\(forcing ? ", forcing the code" : "")", &failures)
            }
        }
        expect(VoiceLanguageChoice(explanationLanguage: "tamil"), equals: nil, "a language this app doesn't know", &failures)
        expect(VoiceLanguageChoice(explanationLanguage: "unrecognized"), equals: nil, "the decoder's stand-in for one", &failures)
        checkRecorder.record("a language by name gives the bridge's own choice for it", failures: failures)
    }

    static func checkATutorSessionKeepsItsLanguage(_ checkRecorder: inout VoiceLanguageCheckRecorder) {
        var failures: [String] = []
        let savedEnglish = choice(for: bridgeChoice("english"))
        let savedKannada = choice(for: bridgeChoice("kannada"))
        // The finding: a Kannada session, then Settings → Language switched to English.
        let kannadaSessionAfterSwitchingToEnglish = VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "kannada", savedExplanationLanguage: "english", savedChoice: savedEnglish)
        expect(describe(kannadaSessionAfterSwitchingToEnglish.replyVoice), equals: "Text to Dialogue (unset)", "a Kannada session after a switch to English: the Kannada voice", &failures)
        expect(kannadaSessionAfterSwitchingToEnglish.transcriptionLanguageCode, equals: "kn", "and Scribe in Kannada", &failures)
        let kanglishSessionAfterSwitchingToHindi = VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "kannada-english", savedExplanationLanguage: "hindi", savedChoice: choice(for: bridgeChoice("hindi")))
        expect(describe(kanglishSessionAfterSwitchingToHindi.replyVoice), equals: "Text to Dialogue (unset)", "a Kanglish session after a switch to Hindi", &failures)
        let englishSessionAfterSwitchingToKannada = VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "english", savedExplanationLanguage: "kannada", savedChoice: savedKannada)
        expect(englishSessionAfterSwitchingToKannada, equals: .english, "an English session after a switch to Kannada stays English", &failures)
        // Everywhere else, the saved choice, exactly as the bridge sent it.
        expect(VoiceLanguageChoice.forChat(runningTutorSessionLanguage: nil, savedExplanationLanguage: "kannada", savedChoice: savedKannada), equals: savedKannada, "no session: the saved choice", &failures)
        expect(VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "kannada", savedExplanationLanguage: "kannada", savedChoice: savedKannada), equals: savedKannada, "a session in the saved language: the bridge's choice", &failures)
        expect(VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "kannada", savedExplanationLanguage: nil, savedChoice: nil), equals: VoiceLanguageChoice(explanationLanguage: "kannada"), "before learner_get answers: the session's", &failures)
        expect(VoiceLanguageChoice.forChat(runningTutorSessionLanguage: "unrecognized", savedExplanationLanguage: "english", savedChoice: savedEnglish), equals: savedEnglish, "a session language this app doesn't know: the saved choice", &failures)
        expect(VoiceLanguageChoice.forChat(runningTutorSessionLanguage: nil, savedExplanationLanguage: nil, savedChoice: nil), equals: .english, "nothing known: English, as before", &failures)
        checkRecorder.record("a running tutor session keeps its language's voice and Scribe; other chats follow Settings", failures: failures)
    }

    // MARK: Helpers

    static func describe(_ voice: SpokenReplyVoice) -> String {
        switch voice {
        case .multiContextFlash: "Flash"
        case .textToDialogue(let languageCode): "Text to Dialogue (\(languageCode ?? "unset"))"
        }
    }

    static func expect<Value: Equatable>(_ actual: Value, equals expected: Value, _ description: String, _ failures: inout [String]) {
        if actual != expected {
            failures.append("\(description): got \(actual), expected \(expected)")
        }
    }
}

struct VoiceLanguageCheckRecorder {
    private(set) var passedCount = 0
    private(set) var failedCount = 0

    mutating func record(_ checkName: String, failures: [String]) {
        if failures.isEmpty {
            passedCount += 1
            print("PASS  \(checkName)")
        } else {
            failedCount += 1
            print("FAIL  \(checkName)")
            failures.forEach { print("      \($0)") }
        }
    }
}
