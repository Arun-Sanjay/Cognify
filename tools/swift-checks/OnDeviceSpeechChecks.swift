//
//  OnDeviceSpeechChecks.swift
//  Cognify swift-checks
//
//  Offline checks for Cognify/OnDeviceSpeechSupport.swift, the plain values
//  behind OnDeviceSpeechTranscriber: locale matching (Apple writes kn_IN,
//  Cognify kn-IN), how the Speech framework's facts become a model state
//  (including what this Mac really reported on 2026-11-13), and how volatile
//  and final results become one transcript. Compiled with that one source
//  file into a small program and run, like SpokenReplyTextFilterChecks; it
//  never starts an analyzer, downloads, reserves or asks for permission.
//
//    compile_and_run OnDeviceSpeechChecks \
//      "$CHECKS_DIRECTORY/OnDeviceSpeechChecks.swift" \
//      "$REPOSITORY_ROOT/Cognify/OnDeviceSpeechSupport.swift"
//

import Foundation
import Speech

@main
struct OnDeviceSpeechChecks {
    static func main() {
        var checkRecorder = OnDeviceSpeechCheckRecorder()

        checkLocaleIdentifiers(&checkRecorder)
        checkLanguageMetadata(&checkRecorder)
        checkWhatThisMacReported(&checkRecorder)
        checkAssetStateRules(&checkRecorder)
        checkVolatileAndFinalResults(&checkRecorder)
        checkWhitespaceAndEmptyResults(&checkRecorder)
        checkIndianScripts(&checkRecorder)
        checkDraftPromotionAtTheEnd(&checkRecorder)
        checkLocaleReportSummary(&checkRecorder)

        print("")
        print("\(checkRecorder.passedCount) passed, \(checkRecorder.failedCount) failed")
        exit(checkRecorder.failedCount == 0 ? 0 : 1)
    }

    /// The probe's lists (SpeechTranscriber.supportedLocales and
    /// installedLocales on this Mac, macOS 27.2, 2026-11-13), verbatim.
    static let probedSupportedLocaleIdentifiers = "bn_IN de_AT de_CH de_DE en_AU en_CA en_GB en_IE en_IN en_NZ en_SG en_US en_ZA es_CL es_ES es_MX es_US fr_BE fr_CA fr_CH fr_FR gu_IN hi_IN it_CH it_IT ja_JP kn_IN ko_KR ks_IN mai_IN ml_IN mr_IN mul_IN ne_IN or_IN pa_IN pt_BR pt_PT ta_IN te_IN ur_IN yue_CN zh_CN zh_HK zh_TW"
        .split(separator: " ").map(String.init)
    static let probedInstalledLocaleIdentifiers = "en_AU en_CA en_GB en_IE en_IN en_NZ en_SG en_US en_ZA"
        .split(separator: " ").map(String.init)

    // MARK: Cases

    static func checkLocaleIdentifiers(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        expect(OnDeviceSpeechLocaleIdentifier.normalized("kn_IN"), equals: "kn-IN", "kn_IN normalizes", &failures)
        expect(OnDeviceSpeechLocaleIdentifier.normalized(" hi-IN \n"), equals: "hi-IN", "whitespace is trimmed", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "kn_IN"), equals: .kannadaIndia, "kn_IN is Kannada", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "hi-in"), equals: .hindiIndia, "case doesn't matter", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "en_IN"), equals: .englishIndia, "en_IN is English (India)", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "mul_IN"), equals: .multipleLanguagesIndia, "mul_IN is the mixed locale", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "en_US"), equals: nil, "en_US isn't one of Cognify's languages", &failures)
        expect(OnDeviceSpeechLanguage.matching(localeIdentifier: "kn"), equals: nil, "a bare language code isn't a match", &failures)
        expect(OnDeviceSpeechLocaleIdentifier.contains(["en_US", "kn_IN"], .kannadaIndia), equals: true, "lists are searched by language", &failures)
        expect(OnDeviceSpeechLocaleIdentifier.contains(["en_US", "kn_IN"], .hindiIndia), equals: false, "a missing language isn't found", &failures)
        checkRecorder.record("locale identifiers: Apple's underscores match Cognify's BCP-47", failures: failures)
    }

    static func checkLanguageMetadata(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        let rawValues = OnDeviceSpeechLanguage.allCases.map(\.rawValue)
        expect(Set(rawValues).count, equals: rawValues.count, "raw values are unique", &failures)
        for language in OnDeviceSpeechLanguage.allCases {
            expect(language.locale.identifier(.bcp47), equals: language.rawValue, "\(language) locale round-trips", &failures)
            if language.displayName.isEmpty || language.endonym.isEmpty {
                failures.append("\(language) has an empty name")
            }
        }
        expect(OnDeviceSpeechLanguage.kannadaIndia.endonym, equals: "ಕನ್ನಡ", "Kannada's own name is in Kannada script", &failures)
        expect(OnDeviceSpeechLanguage.hindiIndia.endonym, equals: "हिन्दी", "Hindi's own name is in Devanagari", &failures)
        expect(OnDeviceSpeechLanguage.multipleLanguagesIndia.isOfferedToStudents, equals: false, "the untested mixed locale isn't offered", &failures)
        let offeredLanguages = OnDeviceSpeechLanguage.allCases.filter(\.isOfferedToStudents)
        expect(offeredLanguages, equals: [.englishIndia, .hindiIndia, .kannadaIndia], "English, Hindi and Kannada are offered", &failures)
        checkRecorder.record("languages: names, scripts and what's offered", failures: failures)
    }

    static func checkWhatThisMacReported(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        for language in OnDeviceSpeechLanguage.allCases {
            expect(OnDeviceSpeechLocaleIdentifier.contains(probedSupportedLocaleIdentifiers, language), equals: true, "\(language.rawValue) is supported on this Mac", &failures)
        }
        expect(OnDeviceSpeechLocaleIdentifier.contains(probedInstalledLocaleIdentifiers, .englishIndia), equals: true, "en-IN is installed", &failures)
        expect(OnDeviceSpeechLocaleIdentifier.contains(probedInstalledLocaleIdentifiers, .hindiIndia), equals: false, "hi-IN isn't installed", &failures)
        expect(OnDeviceSpeechLocaleIdentifier.contains(probedInstalledLocaleIdentifiers, .kannadaIndia), equals: false, "kn-IN isn't installed", &failures)

        // The probe's process had no reservations, and AssetInventory said
        // `.supported` for every locale, installed or not.
        let englishState = OnDeviceSpeechAssetState.classify(
            isTranscriberAvailable: true, supportedLocaleIdentifier: "en_IN",
            installedLocaleIdentifiers: probedInstalledLocaleIdentifiers, inventoryStatus: .supported
        )
        let kannadaState = OnDeviceSpeechAssetState.classify(
            isTranscriberAvailable: true, supportedLocaleIdentifier: "kn_IN",
            installedLocaleIdentifiers: probedInstalledLocaleIdentifiers, inventoryStatus: .supported
        )
        let hindiState = OnDeviceSpeechAssetState.classify(
            isTranscriberAvailable: true, supportedLocaleIdentifier: "hi_IN",
            installedLocaleIdentifiers: probedInstalledLocaleIdentifiers, inventoryStatus: .supported
        )
        expect(englishState, equals: .onThisMacButNotReservedForCognify, "en-IN: on the Mac, not reserved", &failures)
        expect(kannadaState, equals: .downloadRequired, "kn-IN: needs a download", &failures)
        expect(hindiState, equals: .downloadRequired, "hi-IN: needs a download", &failures)
        checkRecorder.record("what this Mac reported (2026-11-13) classifies as expected", failures: failures)
    }

    static func checkAssetStateRules(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        let installedLocales = ["kn_IN"]
        func state(available: Bool = true, locale: String? = "kn_IN", installed: [String] = installedLocales, _ status: AssetInventory.Status) -> OnDeviceSpeechAssetState {
            OnDeviceSpeechAssetState.classify(
                isTranscriberAvailable: available, supportedLocaleIdentifier: locale,
                installedLocaleIdentifiers: installed, inventoryStatus: status
            )
        }
        expect(state(available: false, .installed), equals: .transcriberUnavailableOnThisMac, "no transcriber beats every status", &failures)
        expect(state(locale: nil, .installed), equals: .languageUnsupported, "no supported locale means unsupported", &failures)
        expect(state(.unsupported), equals: .languageUnsupported, "inventory says unsupported", &failures)
        expect(state(.installed), equals: .ready, "installed for Cognify is ready", &failures)
        expect(state(.downloading), equals: .downloading, "downloading", &failures)
        expect(state(installed: ["kn-IN"], .supported), equals: .onThisMacButNotReservedForCognify, "installed lists may use hyphens too", &failures)
        expect(state(installed: [], .supported), equals: .downloadRequired, "not on the Mac needs a download", &failures)

        let everyState: [OnDeviceSpeechAssetState] = [
            .transcriberUnavailableOnThisMac, .languageUnsupported, .ready,
            .onThisMacButNotReservedForCognify, .downloadRequired, .downloading,
        ]
        expect(everyState.filter(\.canStartSession), equals: [.ready], "only ready can start a session", &failures)
        for assetState in everyState where assetState.settingsDescription.isEmpty {
            failures.append("\(assetState) has no Settings line")
        }
        checkRecorder.record("model state rules (only ready starts a session)", failures: failures)
    }

    static func checkVolatileAndFinalResults(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        var accumulator = OnDeviceTranscriptAccumulator()

        accumulator.applyResult(text: "what is", isFinal: false)
        expect(accumulator.combinedText, equals: "what is", "a first draft shows", &failures)
        accumulator.applyResult(text: "what is the derivative", isFinal: false)
        expect(accumulator.combinedText, equals: "what is the derivative", "a later draft replaces the earlier one", &failures)
        expect(accumulator.finalizedText, equals: "", "drafts never become final by themselves", &failures)

        accumulator.applyResult(text: "What is the derivative", isFinal: true)
        expect(accumulator.finalizedText, equals: "What is the derivative", "a final result is kept", &failures)
        expect(accumulator.volatileText, equals: "", "a final result clears the draft", &failures)

        accumulator.applyResult(text: "of x", isFinal: false)
        accumulator.applyResult(text: "of x squared", isFinal: false)
        let draftUpdate = accumulator.update(isFinalTranscript: false)
        expect(draftUpdate.finalizedText, equals: "What is the derivative", "the update carries the final part", &failures)
        expect(draftUpdate.volatileText, equals: "of x squared", "the update carries the draft", &failures)
        expect(draftUpdate.transcriptText, equals: "What is the derivative of x squared", "the caption joins both", &failures)
        expect(draftUpdate.isFinalTranscript, equals: false, "a draft update isn't final", &failures)

        accumulator.applyResult(text: "of x squared?", isFinal: true)
        expect(accumulator.combinedText, equals: "What is the derivative of x squared?", "segments join with one space", &failures)
        expect(accumulator.finalizedSegments.count, equals: 2, "two final segments", &failures)
        checkRecorder.record("drafts are replaced, finals are appended", failures: failures)
    }

    static func checkWhitespaceAndEmptyResults(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        var accumulator = OnDeviceTranscriptAccumulator()
        accumulator.applyResult(text: " two plus three", isFinal: true)
        accumulator.applyResult(text: " equals five ", isFinal: true)
        expect(accumulator.finalizedText, equals: "two plus three equals five", "leading and trailing spaces don't double up", &failures)

        accumulator.applyResult(text: "um", isFinal: false)
        accumulator.applyResult(text: "  ", isFinal: true)
        expect(accumulator.finalizedSegments.count, equals: 2, "an empty final result adds nothing", &failures)
        expect(accumulator.volatileText, equals: "", "but still clears the draft", &failures)

        accumulator.applyResult(text: "\n", isFinal: false)
        expect(accumulator.combinedText, equals: "two plus three equals five", "a blank draft shows nothing extra", &failures)
        expect(OnDeviceTranscriptText.joined(["", " a ", "", "b"]), equals: "a b", "joining skips empty pieces", &failures)
        expect(OnDeviceTranscriptAccumulator().combinedText, equals: "", "nothing heard is empty", &failures)
        checkRecorder.record("whitespace and empty results", failures: failures)
    }

    static func checkIndianScripts(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        var kannadaAccumulator = OnDeviceTranscriptAccumulator()
        kannadaAccumulator.applyResult(text: "ಛೇದ", isFinal: true)
        kannadaAccumulator.applyResult(text: "ಅಂದರೆ denominator", isFinal: false)
        expect(kannadaAccumulator.combinedText, equals: "ಛೇದ ಅಂದರೆ denominator", "Kannada with an English term", &failures)

        var hindiAccumulator = OnDeviceTranscriptAccumulator()
        hindiAccumulator.applyResult(text: "हर का मतलब", isFinal: true)
        hindiAccumulator.applyResult(text: "denominator है", isFinal: true)
        expect(hindiAccumulator.finalizedText, equals: "हर का मतलब denominator है", "Hindi with an English term", &failures)
        // Combining marks (virama, vowel signs) must survive trimming and joining.
        expect(kannadaAccumulator.finalizedText.unicodeScalars.count, equals: "ಛೇದ".unicodeScalars.count, "Kannada vowel signs are kept", &failures)
        checkRecorder.record("Kannada and Devanagari transcripts, code-mixed", failures: failures)
    }

    static func checkDraftPromotionAtTheEnd(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        var accumulator = OnDeviceTranscriptAccumulator()
        accumulator.applyResult(text: "find the slope", isFinal: true)
        accumulator.applyResult(text: "of this line", isFinal: false)
        let promotedUpdate = accumulator.finalUpdatePromotingDraft()
        expect(promotedUpdate.isFinalTranscript, equals: true, "the end is final", &failures)
        expect(promotedUpdate.volatileText, equals: "", "nothing is left as a draft", &failures)
        expect(promotedUpdate.transcriptText, equals: "find the slope of this line", "the draft is promoted, not lost", &failures)
        expect(OnDeviceTranscriptAccumulator().finalUpdatePromotingDraft().transcriptText, equals: "", "nothing heard ends empty", &failures)
        checkRecorder.record("a fallback ending keeps what was heard", failures: failures)
    }

    static func checkLocaleReportSummary(_ checkRecorder: inout OnDeviceSpeechCheckRecorder) {
        var failures: [String] = []
        let report = OnDeviceSpeechLocaleReport(
            isTranscriberAvailable: true,
            supportedLocaleIdentifiers: probedSupportedLocaleIdentifiers,
            installedLocaleIdentifiers: probedInstalledLocaleIdentifiers,
            reservedLocaleIdentifiers: [],
            maximumReservedLocaleCount: 5,
            availabilityByLanguage: [
                OnDeviceSpeechAvailability(language: .englishIndia, transcriberLocaleIdentifier: "en_IN", assetState: .onThisMacButNotReservedForCognify),
                OnDeviceSpeechAvailability(language: .kannadaIndia, transcriberLocaleIdentifier: "kn_IN", assetState: .downloadRequired),
            ]
        )
        let summaryLines = report.debugSummary.split(separator: "\n").map(String.init)
        expect(summaryLines.count, equals: 3, "one header line and one line per language", &failures)
        expect(summaryLines.first, equals: "SpeechTranscriber available: true; reserved 0/5", "the header", &failures)
        if !(summaryLines.last ?? "").hasPrefix("kn-IN: downloadRequired") {
            failures.append("the Kannada line reads \"\(summaryLines.last ?? "")\"")
        }
        checkRecorder.record("the locale report's debug summary", failures: failures)
    }

    // MARK: Helpers

    static func expect<Value: Equatable>(_ actualValue: Value, equals expectedValue: Value, _ description: String, _ failures: inout [String]) {
        if actualValue != expectedValue {
            failures.append("\(description): expected \(String(describing: expectedValue)), got \(String(describing: actualValue))")
        }
    }
}

struct OnDeviceSpeechCheckRecorder {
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
