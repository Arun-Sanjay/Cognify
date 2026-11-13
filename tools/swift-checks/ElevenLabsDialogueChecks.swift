//
//  ElevenLabsDialogueChecks.swift
//  Cognify swift-checks
//
//  Offline checks for the Kannada voice's plain values
//  (Cognify/ElevenLabsDialogueMessages.swift): the Text to Dialogue socket's
//  URL and messages, reading what the server sends, PCM16 decoding, and the
//  cue timeline that ties audio back to the text sent. Also the sentence
//  splitter both voices share (`SpokenSentenceSplitter`, in
//  Cognify/SpokenReplyTextFilter.swift), with Hindi's danda (।, ॥) as a
//  sentence end. Compiled with those two source files into a small program
//  and run, like SpokenReplyTextFilterChecks; it never opens a socket or plays audio.
//
//    compile_and_run ElevenLabsDialogueChecks \
//      "$CHECKS_DIRECTORY/ElevenLabsDialogueChecks.swift" \
//      "$REPOSITORY_ROOT/Cognify/ElevenLabsDialogueMessages.swift" \
//      "$REPOSITORY_ROOT/Cognify/SpokenReplyTextFilter.swift"
//
//  The server messages and alignment arrays below are what the live API sent
//  on 2026-11-13 (eleven_v4_turbo, pcm_24000, sync_alignment=true, the user's
//  voice), with the audio left out.
//

import Foundation

@main
struct ElevenLabsDialogueChecks {
    /// nil feeds the whole text in one chunk.
    static let chunkCharacterCounts: [Int?] = [1, 2, 5, nil]

    static func main() {
        var checkRecorder = ElevenLabsDialogueCheckRecorder()

        checkDandasEndSentences(&checkRecorder)
        checkOtherSentenceEndsUnchanged(&checkRecorder)
        checkStreamedRepliesSplitTheSameAtAnyChunkSize(&checkRecorder)
        checkSpeakableTextKeepsIndicScripts(&checkRecorder)
        checkStreamURL(&checkRecorder)
        checkClientMessages(&checkRecorder)
        checkLiveServerMessages(&checkRecorder)
        checkTolerantDecoding(&checkRecorder)
        checkLiveAlignmentMatchesTheTextSent(&checkRecorder)
        checkCuesRunWhenTheirSentenceStartsPlaying(&checkRecorder)
        checkCuesAtTheEdges(&checkRecorder)
        checkHeardTextIsWholeCharacters(&checkRecorder)
        checkPCM16Decoding(&checkRecorder)

        print("")
        print("\(checkRecorder.passedCount) passed, \(checkRecorder.failedCount) failed")
        exit(checkRecorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Live data (2026-11-13)

    /// Request 1: "ನಮಸ್ಕಾರ! ಇವತ್ತು ನಾವು fractions ಬಗ್ಗೆ ಕಲಿಯೋಣ. ", sent as one
    /// flushed input. Each element is one audio message's `alignment.chars`;
    /// the first and last messages had no alignment.
    static let liveKannadaSentence = "ನಮಸ್ಕಾರ! ಇವತ್ತು ನಾವು fractions ಬಗ್ಗೆ ಕಲಿಯೋಣ. "
    static let liveKannadaAlignment: [[String]] = [
        [],
        ["ನ", "ಮ"],
        ["ಸ", "\u{0CCD}", "ಕ"],
        ["\u{0CBE}"],
        ["ರ", "!"],
        [" ", "ಇ", "ವ"],
        ["ತ", "\u{0CCD}", "ತ", "\u{0CC1}", " ", "ನ", "\u{0CBE}"],
        ["ವ", "\u{0CC1}", " ", "f", "r", "a"],
        ["c", "t", "i", "o", "n", "s", " ", "ಬ", "ಗ", "\u{0CCD}", "ಗ", "\u{0CC6}", " "],
        ["ಕ", "ಲ", "\u{0CBF}", "ಯ"],
        ["\u{0CCB}", "ಣ", ".", " "],
        [],
    ]

    /// Request 3 (language_code=kn): English terms and digits in a Kannada sentence.
    static let liveCodeMixedSentence = "ಮೇಲಿನ 3 numerator, ಕೆಳಗಿನ 4 denominator. "
    static let liveCodeMixedAlignment: [[String]] = [
        [],
        ["ಮ", "\u{0CC7}"],
        ["ಲ", "\u{0CBF}"],
        ["ನ"],
        [" ", "3"],
        [" ", "n"],
        ["u", "m", "e", "r", "a", "t", "o", "r", ","],
        [" ", "ಕ"],
        ["\u{0CC6}", "ಳ", "ಗ", "\u{0CBF}", "ನ", " "],
        ["4", " ", "d", "e", "n"],
        ["o", "m", "i", "n", "a", "t", "o", "r", ".", " "],
        [],
    ]

    // MARK: Sentence splitting

    static func checkDandasEndSentences(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        expect(firstSentence(of: "यह भिन्न है। अब हर देखो"), equals: "यह भिन्न है। ", "a danda and a space end a sentence", &failures)
        expect(firstSentence(of: "पूरा हुआ॥ फिर"), equals: "पूरा हुआ॥ ", "a double danda ends one", &failures)
        expect(firstSentence(of: "ठीक है।। अगला"), equals: "ठीक है।। ", "two dandas stay with their sentence", &failures)
        expect(firstSentence(of: "उसने कहा “ठीक है।” फिर"), equals: "उसने कहा “ठीक है।” ", "a closing quote after the danda stays with it", &failures)
        expect(firstSentence(of: "यह भिन्न है।"), equals: nil, "a danda still waits for what follows, as a full stop does", &failures)
        expect(firstSentence(of: "ठीक है।\nअगला"), equals: "ठीक है।\n", "a line break after a danda", &failures)
        checkRecorder.record("। and ॥ end a sentence", failures: failures)
    }

    static func checkOtherSentenceEndsUnchanged(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        expect(firstSentence(of: "Hello there. Next"), equals: "Hello there. ", "English full stop", &failures)
        expect(firstSentence(of: "It's 3.5 cm"), equals: nil, "a decimal point isn't a sentence end", &failures)
        expect(firstSentence(of: "Really?) Yes"), equals: "Really?) ", "closing bracket after a question mark", &failures)
        expect(firstSentence(of: "first line\nsecond"), equals: "first line\n", "a line break", &failures)
        expect(firstSentence(of: "ಇದು ಭಿನ್ನರಾಶಿ. ಮುಂದೆ"), equals: "ಇದು ಭಿನ್ನರಾಶಿ. ", "Kannada uses the full stop", &failures)
        expect(firstSentence(of: "ಸರಿನಾ? ಹೌದು"), equals: "ಸರಿನಾ? ", "Kannada question mark", &failures)

        // A long run with no sentence end is cut at its last comma within the limit.
        let longHindiRun = String(repeating: "क ", count: 50) + "," + String(repeating: "ख ", count: 70)
        let longRunCut = firstSentence(of: longHindiRun)
        expect(longRunCut?.count, equals: 101, "a long Hindi run is cut after its comma", &failures)
        expect(longRunCut?.hasSuffix(","), equals: true, "the cut keeps the comma", &failures)
        expect(firstSentence(of: String(repeating: "क ", count: 100)), equals: nil, "200 characters still wait", &failures)
        checkRecorder.record("other sentence ends are as before", failures: failures)
    }

    static func checkStreamedRepliesSplitTheSameAtAnyChunkSize(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        let hindiReply = "भिन्न में ऊपर वाली संख्या numerator है। नीचे वाली denominator है। अब 3/4 देखो॥ ठीक है?"
        let expectedHindiSentences = [
            "भिन्न में ऊपर वाली संख्या numerator है।",
            "नीचे वाली denominator है।",
            "अब 3/4 देखो॥",
            "ठीक है?",
        ]
        let kannadaReply = "ಮೇಲಿನ ಸಂಖ್ಯೆ numerator. ಕೆಳಗಿನದು denominator! ಸರಿನಾ?"
        let expectedKannadaSentences = ["ಮೇಲಿನ ಸಂಖ್ಯೆ numerator.", "ಕೆಳಗಿನದು denominator!", "ಸರಿನಾ?"]
        for chunkCharacterCount in chunkCharacterCounts {
            let chunkLabel = chunkCharacterCount.map { "\($0)-character chunks" } ?? "whole"
            expect(spokenSentences(of: hindiReply, chunkCharacterCount: chunkCharacterCount), equals: expectedHindiSentences,
                   "Hindi reply, \(chunkLabel)", &failures)
            expect(spokenSentences(of: kannadaReply, chunkCharacterCount: chunkCharacterCount), equals: expectedKannadaSentences,
                   "Kannada reply, \(chunkLabel)", &failures)
        }
        checkRecorder.record("streamed Hindi and Kannada replies split the same at any chunk size", failures: failures)
    }

    static func checkSpeakableTextKeepsIndicScripts(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        expect(SpokenSentenceSplitter.makeTextSpeakable("**ಛೇದ** (denominator) ಅಂದರೆ `x`"), equals: "ಛೇದ (denominator) ಅಂದರೆ x",
               "markdown goes, Kannada stays", &failures)
        expect(SpokenSentenceSplitter.makeTextSpeakable("- हर को देखो।"), equals: "हर को देखो।", "a list bullet goes, the danda stays", &failures)
        expect(SpokenSentenceSplitter.makeTextSpeakable("[ಪಾಠ 3](cite:m1?page=4) ನೋಡಿ"), equals: "ಪಾಠ 3 ನೋಡಿ", "a link keeps its Kannada text", &failures)
        checkRecorder.record("speakable text keeps Kannada and Devanagari", failures: failures)
    }

    // MARK: Client messages

    static func checkStreamURL(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        let kannadaURL = ElevenLabsDialogueMessages.streamURL(languageCode: "kn")
        let urlComponents = URLComponents(url: kannadaURL, resolvingAgainstBaseURL: false)
        expect(urlComponents?.scheme, equals: "wss", "secure websocket", &failures)
        expect(urlComponents?.host, equals: "api.elevenlabs.io", "host", &failures)
        expect(urlComponents?.path, equals: "/v1/text-to-dialogue/stream-input", "the single-stream Text to Dialogue path", &failures)
        let queryValues = Dictionary(uniqueKeysWithValues: (urlComponents?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        expect(queryValues, equals: [
            "model_id": "eleven_v4_turbo",
            "output_format": "pcm_24000",
            "sync_alignment": "true",
            "language_code": "kn",
        ], "query", &failures)
        expect(urlComponents?.queryItems?.contains { $0.name.contains("key") }, equals: false, "the key never goes in the URL (it's a header)", &failures)

        for unsetLanguageCode in [nil, ""] as [String?] {
            let unsetQueryNames = URLComponents(url: ElevenLabsDialogueMessages.streamURL(languageCode: unsetLanguageCode), resolvingAgainstBaseURL: false)?
                .queryItems?.map(\.name) ?? []
            expect(unsetQueryNames.contains("language_code"), equals: false, "no language_code for \(String(describing: unsetLanguageCode))", &failures)
        }
        expect(ElevenLabsDialogueMessages.outputSampleRate, equals: 24_000, "playback rate matches pcm_24000", &failures)
        checkRecorder.record("the socket URL", failures: failures)
    }

    static func checkClientMessages(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        expect(ElevenLabsDialogueMessages.sessionStartMessage(voiceID: "voice-1"), equals: #"{"voices":["voice-1"]}"#,
               "first message registers the one voice", &failures)
        expect(ElevenLabsDialogueMessages.sessionStartMessage(voiceID: "voice-1", stability: 0.5),
               equals: #"{"voice_settings":{"stability":0.5},"voices":["voice-1"]}"#, "voice settings ride on the first message", &failures)
        expect(ElevenLabsDialogueMessages.speakTextMessage("ನಮಸ್ಕಾರ! ", voiceID: "voice-1"),
               equals: #"{"flush":true,"inputs":[{"text":"ನಮಸ್ಕಾರ! ","voice_id":"voice-1"}]}"#,
               "a sentence goes with its voice and a flush, as sent live", &failures)
        expect(ElevenLabsDialogueMessages.speakTextMessage("Hi ", voiceID: "voice-1", flush: false),
               equals: #"{"inputs":[{"text":"Hi ","voice_id":"voice-1"}]}"#, "no flush field without a flush", &failures)
        expect(ElevenLabsDialogueMessages.keepAliveMessage, equals: #"{"keep_alive":true}"#, "keep-alive", &failures)
        expect(ElevenLabsDialogueMessages.closeSocketMessage, equals: #"{"close_socket":true}"#, "close", &failures)

        // Text that needs escaping survives the trip.
        let awkwardText = "He said \"x\\y\"\nಹೊಸ ಸಾಲು । "
        let awkwardMessage = ElevenLabsDialogueMessages.speakTextMessage(awkwardText, voiceID: "voice-1")
        let parsedMessage = (try? JSONSerialization.jsonObject(with: Data(awkwardMessage.utf8))) as? [String: Any]
        let parsedInputs = parsedMessage?["inputs"] as? [[String: Any]]
        expect(parsedInputs?.first?["text"] as? String, equals: awkwardText, "quotes, backslashes and line breaks are escaped", &failures)
        expect(parsedInputs?.first?["voice_id"] as? String, equals: "voice-1", "voice id", &failures)
        expect(parsedMessage?["flush"] as? Bool, equals: true, "flush", &failures)
        checkRecorder.record("client messages", failures: failures)
    }

    // MARK: Server messages

    static func checkLiveServerMessages(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        let audioBase64 = Data([0x00, 0x80, 0xFF, 0x7F]).base64EncodedString()
        // The shapes the live API sent, audio shortened.
        let alignedAudio = decode(#"{"alignment":{"char_durations_ms":[80,80],"char_start_times_ms":[0,80],"chars":["ನ","ಮ"]},"audio":"\#(audioBase64)","normalized_alignment":{"char_durations_ms":[80,80],"char_start_times_ms":[0,80],"chars":["ನ","ಮ"]}}"#)
        expect(alignedAudio?.audio, equals: Data([0x00, 0x80, 0xFF, 0x7F]), "audio is decoded", &failures)
        expect(alignedAudio?.alignmentCharacters, equals: ["ನ", "ಮ"], "alignment characters", &failures)
        expect(alignedAudio?.error, equals: nil, "audio isn't an error", &failures)

        let leadInAudio = decode(#"{"audio":"\#(audioBase64)"}"#)
        expect(leadInAudio?.audio?.count, equals: 4, "audio without alignment", &failures)
        expect(leadInAudio?.alignmentCharacters, equals: [], "no alignment counts as no characters", &failures)

        let endOfTurn = decode(#"{"is_final_audio_for_turn":true}"#)
        expect(endOfTurn?.isFinalAudioForTurn, equals: true, "end of a flushed turn", &failures)
        expect(endOfTurn?.isFinal, equals: false, "is not the end of the stream", &failures)
        expect(endOfTurn?.audio, equals: nil, "no audio", &failures)

        expect(decode(#"{"is_final":true}"#)?.isFinal, equals: true, "end of the stream", &failures)

        // The error shape in the API reference.
        let authenticationError = decode(#"{"message":"Invalid API key","error":"authentication_required","code":1008}"#)
        expect(authenticationError?.error, equals: ElevenLabsDialogueServerError(identifier: "authentication_required", message: "Invalid API key", closeCode: 1008),
               "error fields", &failures)
        expect(authenticationError?.error?.logDescription, equals: "Invalid API key (authentication_required, close code 1008)", "error log line", &failures)
        checkRecorder.record("the live server messages are read", failures: failures)
    }

    static func checkTolerantDecoding(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        expect(decode(#"{"isFinal":true}"#)?.isFinal, equals: true, "the TTS socket's camelCase isFinal also ends it", &failures)
        let nulls = decode(#"{"audio":null,"alignment":null,"normalized_alignment":null}"#)
        expect(nulls?.audio, equals: nil, "null audio", &failures)
        expect(nulls?.alignmentCharacters, equals: [], "null alignment", &failures)
        expect(nulls?.error, equals: nil, "nulls aren't an error", &failures)
        expect(decode(#"{"audio":""}"#)?.audio, equals: nil, "empty audio is none", &failures)
        let badAlignment = decode(#"{"audio":"AAA=","alignment":{"chars":"ನಮ"}}"#)
        expect(badAlignment?.audio?.count, equals: 2, "a malformed alignment keeps the audio", &failures)
        expect(badAlignment?.alignmentCharacters, equals: [], "and counts no characters", &failures)
        expect(decode(#"{"error":"quota_exceeded"}"#)?.error?.message, equals: "quota_exceeded", "an error with no message", &failures)
        expect(decode(#"{"error":{"message":"Voice not found","code":1008}}"#)?.error?.message, equals: "Voice not found", "an error object", &failures)
        expect(decode(#"{"message":"done","is_final":true}"#)?.error, equals: nil, "a final message isn't an error", &failures)
        expect(decode("not json") == nil, equals: true, "not JSON", &failures)
        expect(decode("[1,2]") == nil, equals: true, "not an object", &failures)
        checkRecorder.record("decoding is tolerant", failures: failures)
    }

    static func checkLiveAlignmentMatchesTheTextSent(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        for (sentText, alignment, label) in [
            (liveKannadaSentence, liveKannadaAlignment, "Kannada"),
            (liveCodeMixedSentence, liveCodeMixedAlignment, "code-mixed with digits"),
        ] {
            expect(alignment.joined().joined(), equals: sentText, "\(label): joined alignment is the text sent", &failures)
            expect(alignment.allSatisfy { $0.allSatisfy { $0.unicodeScalars.count == 1 } }, equals: true,
                   "\(label): one Unicode scalar per element", &failures)
            var timeline = SpeechCueTimeline<String>()
            timeline.recordTextSent(sentText)
            for (bufferIdentifier, characters) in alignment.enumerated() {
                _ = timeline.recordAlignment(characters)
                timeline.recordAudioBufferQueued(identifier: bufferIdentifier)
            }
            expect(timeline.receivedAlignmentCharacterCount, equals: timeline.sentCharacterCount, "\(label): every character sent came back", &failures)
            for bufferIdentifier in alignment.indices { _ = timeline.recordAudioBufferPlayedBack(identifier: bufferIdentifier) }
            expect(timeline.heardText, equals: sentText, "\(label): all of it heard", &failures)
        }
        checkRecorder.record("the live alignment counts exactly the text sent", failures: failures)
    }

    // MARK: Cues

    static func checkCuesRunWhenTheirSentenceStartsPlaying(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        // The splitter sends the live sentence as two: "ನಮಸ್ಕಾರ! " (9 scalars) and the rest.
        let firstSentence = "ನಮಸ್ಕಾರ! "
        let secondSentence = String(liveKannadaSentence.dropFirst(firstSentence.count))

        // A pointer cue written after the second sentence, before any audio.
        var timeline = SpeechCueTimeline<String>()
        timeline.recordTextSent(firstSentence)
        timeline.recordTextSent(secondSentence)
        expect(timeline.lastSentSentenceStartOffset, equals: 9, "the second sentence starts at scalar 9", &failures)
        expect(timeline.addCueAtLastSentSentence("point at the fraction"), equals: [], "no audio yet: it waits", &failures)
        expect(cueRunMoments(&timeline, alignment: liveKannadaAlignment), equals: ["point at the fraction": "buffer 4 played back"],
               "it runs as buffer 5 (\" ಇವ\", which holds scalar 9) starts playing", &failures)

        // The same cue when all the audio is already queued.
        var queuedTimeline = SpeechCueTimeline<String>()
        queuedTimeline.recordTextSent(firstSentence)
        queuedTimeline.recordTextSent(secondSentence)
        for (bufferIdentifier, characters) in liveKannadaAlignment.enumerated() {
            _ = queuedTimeline.recordAlignment(characters)
            queuedTimeline.recordAudioBufferQueued(identifier: bufferIdentifier)
        }
        expect(queuedTimeline.addCueAtLastSentSentence("point"), equals: [], "attached to a queued buffer", &failures)
        var playedCues: [String: String] = [:]
        for bufferIdentifier in liveKannadaAlignment.indices {
            for cue in queuedTimeline.recordAudioBufferPlayedBack(identifier: bufferIdentifier) { playedCues[cue] = "buffer \(bufferIdentifier) played back" }
        }
        expect(playedCues, equals: ["point": "buffer 4 played back"], "already queued: the same moment", &failures)

        // A cue for the first sentence: the lead-in buffer (no alignment) plays first.
        var firstSentenceTimeline = SpeechCueTimeline<String>()
        firstSentenceTimeline.recordTextSent(firstSentence)
        _ = firstSentenceTimeline.addCueAtLastSentSentence("first")
        expect(cueRunMoments(&firstSentenceTimeline, alignment: liveKannadaAlignment), equals: ["first": "buffer 0 played back"],
               "a first-sentence cue runs after the lead-in, as the first characters start", &failures)
        checkRecorder.record("cues run when their sentence starts playing (live Kannada alignment)", failures: failures)
    }

    static func checkCuesAtTheEdges(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        var emptyTimeline = SpeechCueTimeline<String>()
        expect(emptyTimeline.addCueAtLastSentSentence("now"), equals: ["now"], "nothing sent: runs at once", &failures)

        // The buffer holding the cue's sentence is already playing: runs at once.
        var playingTimeline = SpeechCueTimeline<String>()
        playingTimeline.recordTextSent("ಒಂದು. ")
        _ = playingTimeline.recordAlignment(["ಒ", "\u{0C82}", "ದ", "\u{0CC1}", ".", " "])
        playingTimeline.recordAudioBufferQueued(identifier: 0)
        expect(playingTimeline.addCueAtLastSentSentence("now"), equals: ["now"], "its audio is the one playing", &failures)

        // Audio arrives with nothing queued: a reached cue runs at once.
        var idleTimeline = SpeechCueTimeline<String>()
        idleTimeline.recordTextSent("ಎರಡು. ")
        _ = idleTimeline.addCueAtLastSentSentence("arrival")
        expect(idleTimeline.recordAlignment(["ಎ", "ರ"]), equals: ["arrival"], "nothing queued ahead of it", &failures)

        // The reply ends: queued cues first, then those whose text never got audio.
        var endingTimeline = SpeechCueTimeline<String>()
        endingTimeline.recordTextSent("ಮೂರು. ")
        _ = endingTimeline.recordAlignment([])
        endingTimeline.recordAudioBufferQueued(identifier: 0)
        _ = endingTimeline.recordAlignment(["ಮ"])
        endingTimeline.recordAudioBufferQueued(identifier: 1)
        endingTimeline.recordTextSent("ನಾಲ್ಕು. ")
        _ = endingTimeline.addCueAtLastSentSentence("never voiced")
        endingTimeline.recordTextSent("ಐದು. ")
        _ = endingTimeline.addCueAtLastSentSentence("also never voiced")
        var droppedTimeline = endingTimeline
        expect(endingTimeline.pendingCueCount, equals: 2, "two cues wait for audio", &failures)
        expect(endingTimeline.takeAllRemainingCues(), equals: ["never voiced", "also never voiced"], "every cue runs at the end, in order", &failures)
        expect(endingTimeline.pendingCueCount + endingTimeline.queuedAudioBufferCount, equals: 0, "nothing left", &failures)

        // The output device changed: queued buffers are gone, their cues run, waiting cues stay.
        _ = droppedTimeline.recordAlignment(["\u{0CC2}", "ರ", "\u{0CC1}", ".", " ", "ನ"])
        droppedTimeline.recordAudioBufferQueued(identifier: 2)
        expect(droppedTimeline.dropQueuedAudioBuffers(), equals: ["never voiced"], "the reached cue ran with its dropped buffer", &failures)
        expect(droppedTimeline.pendingCueCount, equals: 1, "the other still waits", &failures)
        expect(droppedTimeline.queuedAudioBufferCount, equals: 0, "no buffers left", &failures)
        expect(droppedTimeline.recordAudioBufferPlayedBack(identifier: 1), equals: [], "a dropped buffer's late callback does nothing", &failures)
        checkRecorder.record("cues at the edges: nothing sent, already playing, reply end, device change", failures: failures)
    }

    static func checkHeardTextIsWholeCharacters(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        var timeline = SpeechCueTimeline<String>()
        timeline.recordTextSent(liveKannadaSentence)
        for (bufferIdentifier, characters) in liveKannadaAlignment.enumerated() {
            _ = timeline.recordAlignment(characters)
            timeline.recordAudioBufferQueued(identifier: bufferIdentifier)
        }
        expect(timeline.heardText, equals: "", "nothing played yet", &failures)
        for bufferIdentifier in 0...2 { _ = timeline.recordAudioBufferPlayedBack(identifier: bufferIdentifier) }
        // Buffer 2 ends on ಕ, whose vowel sign ಾ is in buffer 3: Swift's
        // characters are ನ ಮ ಸ್ ಕಾ, so what was heard stops before ಕಾ.
        expect(timeline.playedBackCharacterCount, equals: 5, "5 scalars played", &failures)
        expect(timeline.heardText, equals: "ನಮಸ್", "no half character", &failures)
        _ = timeline.recordAudioBufferPlayedBack(identifier: 3)
        expect(timeline.heardText, equals: "ನಮಸ್ಕಾ", "the vowel sign completes it", &failures)
        // A stop drops the cues (the player discards what this returns); what was heard stays.
        _ = timeline.takeAllRemainingCues()
        expect(timeline.heardText, equals: "ನಮಸ್ಕಾ", "what was heard survives dropping the cues", &failures)

        // Devanagari conjuncts are one Swift character (हि न्दी): a part-played one isn't heard.
        var hindiTimeline = SpeechCueTimeline<String>()
        hindiTimeline.recordTextSent("हिन्दी ")
        _ = hindiTimeline.recordAlignment(["ह", "\u{093F}", "न", "\u{094D}"])
        hindiTimeline.recordAudioBufferQueued(identifier: 0)
        _ = hindiTimeline.recordAudioBufferPlayedBack(identifier: 0)
        expect(hindiTimeline.heardText, equals: "हि", "Hindi conjunct", &failures)

        var englishTimeline = SpeechCueTimeline<String>()
        englishTimeline.recordTextSent("Hello there. ")
        _ = englishTimeline.recordAlignment(["H", "e", "l", "l", "o", " "])
        englishTimeline.recordAudioBufferQueued(identifier: 0)
        _ = englishTimeline.recordAudioBufferPlayedBack(identifier: 0)
        expect(englishTimeline.heardText, equals: "Hello ", "English, as before", &failures)
        checkRecorder.record("what was heard is whole characters", failures: failures)
    }

    // MARK: PCM16

    static func checkPCM16Decoding(_ checkRecorder: inout ElevenLabsDialogueCheckRecorder) {
        var failures: [String] = []
        var decoder = PCM16LittleEndianSampleDecoder()
        expect(decoder.floatSamples(from: Data([0x00, 0x00, 0x00, 0x80, 0xFF, 0x7F])), equals: [0, -1, Float(32_767) / 32_768],
               "little-endian Int16 to Float", &failures)
        expect(decoder.floatSamples(from: Data([0x01])), equals: [], "an odd byte waits", &failures)
        expect(decoder.floatSamples(from: Data([0x00, 0x02, 0x00])), equals: [Float(1) / 32_768, Float(2) / 32_768],
               "and joins the next message's first byte", &failures)
        expect(decoder.floatSamples(from: Data()), equals: [], "an empty message", &failures)
        _ = decoder.floatSamples(from: Data([0x05]))
        decoder.reset()
        expect(decoder.floatSamples(from: Data([0x03, 0x00])), equals: [Float(3) / 32_768], "a new reply starts clean", &failures)
        // A Data slice (non-zero start index), as a message's audio can be.
        let slicedAudio = Data([0xAA, 0x04, 0x00]).dropFirst()
        var sliceDecoder = PCM16LittleEndianSampleDecoder()
        expect(sliceDecoder.floatSamples(from: slicedAudio), equals: [Float(4) / 32_768], "a sliced Data", &failures)
        checkRecorder.record("PCM16 decoding", failures: failures)
    }

    // MARK: Helpers

    static func decode(_ messageText: String) -> ElevenLabsDialogueServerMessage? {
        ElevenLabsDialogueMessages.decodeServerMessage(Data(messageText.utf8))
    }

    static func firstSentence(of text: String) -> String? {
        SpokenSentenceSplitter.indexAfterFirstSentenceBoundary(in: text).map { String(text[..<$0]) }
    }

    /// The speech players' loop: stream chunks in, send each complete sentence, then the tail.
    static func spokenSentences(of reply: String, chunkCharacterCount: Int?) -> [String] {
        var unspokenText = ""
        var sentSentences: [String] = []
        for chunk in chunks(of: reply, characterCount: chunkCharacterCount) {
            unspokenText += chunk
            while let sentenceEndIndex = SpokenSentenceSplitter.indexAfterFirstSentenceBoundary(in: unspokenText) {
                sentSentences.append(SpokenSentenceSplitter.makeTextSpeakable(String(unspokenText[..<sentenceEndIndex])))
                unspokenText = String(unspokenText[sentenceEndIndex...])
            }
        }
        sentSentences.append(SpokenSentenceSplitter.makeTextSpeakable(unspokenText))
        return sentSentences.filter { !$0.isEmpty }
    }

    static func chunks(of text: String, characterCount: Int?) -> [String] {
        guard let characterCount else { return [text] }
        var remainingText = Substring(text)
        var textChunks: [String] = []
        while !remainingText.isEmpty {
            textChunks.append(String(remainingText.prefix(characterCount)))
            remainingText = remainingText.dropFirst(characterCount)
        }
        return textChunks
    }

    /// Feeds the alignment as arriving audio, then plays every buffer back in
    /// order, and says when each cue ran.
    static func cueRunMoments(_ timeline: inout SpeechCueTimeline<String>, alignment: [[String]]) -> [String: String] {
        var cueRunMoments: [String: String] = [:]
        for (bufferIdentifier, characters) in alignment.enumerated() {
            for cue in timeline.recordAlignment(characters) { cueRunMoments[cue] = "buffer \(bufferIdentifier) arrived" }
            timeline.recordAudioBufferQueued(identifier: bufferIdentifier)
        }
        for bufferIdentifier in alignment.indices {
            for cue in timeline.recordAudioBufferPlayedBack(identifier: bufferIdentifier) { cueRunMoments[cue] = "buffer \(bufferIdentifier) played back" }
        }
        return cueRunMoments
    }

    static func expect<Value: Equatable>(_ actualValue: Value, equals expectedValue: Value, _ description: String, _ failures: inout [String]) {
        if actualValue != expectedValue {
            failures.append("\(description): expected \(String(describing: expectedValue)), got \(String(describing: actualValue))")
        }
    }
}

struct ElevenLabsDialogueCheckRecorder {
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
