//
//  OnDeviceSpeechSupport.swift
//  Cognify
//
//  The plain values behind OnDeviceSpeechTranscriber (Apple's SpeechAnalyzer
//  and SpeechTranscriber, macOS 26+; Cognify targets 27): which languages
//  Cognify offers for on-device speech, what state a language's models are in
//  on this Mac, and how a stream of volatile and final results becomes one
//  transcript. Nothing here talks to the Speech framework's engine, so all of
//  it is checked offline by tools/swift-checks/OnDeviceSpeechChecks.swift.
//
//  What this Mac said (query-only probe, 2026-11-13, macOS 27.2; details in
//  docs/languages/voice-and-speech.md):
//  - SpeechTranscriber supports en_IN, hi_IN, kn_IN and mul_IN ("Multiple
//    languages (India)"), among 45 locales. Only the English locales are
//    installed: en_IN is in `installedLocales`, hi_IN and kn_IN are not.
//  - AssetInventory.status(forModules:) still says `.supported` for en_IN,
//    although its model is on the Mac: the status is Cognify's own (the
//    probe's process had reserved no locales), not the Mac's. Apple's
//    AssetInventory docs: an app assigns one of its limited reservations to a
//    locale, then asks for an installation request, which "may finish
//    immediately" when the assets are already on the system.
//  - DictationTranscriber has hi_IN but no kn_IN, and the old
//    SFSpeechRecognizer has no kn-IN at all, so SpeechTranscriber is the only
//    on-device route to Kannada.
//

import Foundation
import Speech

// MARK: - Languages

/// A language Cognify can transcribe on the Mac. The raw value is the BCP-47
/// identifier; Apple's lists spell the same locales with an underscore (kn_IN).
nonisolated enum OnDeviceSpeechLanguage: String, CaseIterable, Sendable, Identifiable {
    case englishIndia = "en-IN"
    case hindiIndia = "hi-IN"
    case kannadaIndia = "kn-IN"
    /// Apple's "Multiple languages (India)". Listed by SpeechTranscriber on
    /// this Mac, but what it writes for code-mixed speech (Kanglish, Hinglish:
    /// which script, whether English words stay in Latin letters) is untested.
    /// Measure it before offering it as the "mix" setting.
    case multipleLanguagesIndia = "mul-IN"

    var id: String { rawValue }

    var locale: Locale { Locale(identifier: rawValue) }

    /// The name shown in Settings.
    var displayName: String {
        switch self {
        case .englishIndia: "English (India)"
        case .hindiIndia: "Hindi"
        case .kannadaIndia: "Kannada"
        case .multipleLanguagesIndia: "Mixed Indian languages (experimental)"
        }
    }

    /// The language in its own script, for the language picker.
    var endonym: String {
        switch self {
        case .englishIndia: "English"
        case .hindiIndia: "हिन्दी"
        case .kannadaIndia: "ಕನ್ನಡ"
        case .multipleLanguagesIndia: "Mixed"
        }
    }

    /// Whether this language is ready to offer to the student. The mixed
    /// locale stays off until its output on code-mixed speech is measured.
    var isOfferedToStudents: Bool { self != .multipleLanguagesIndia }

    /// The language whose BCP-47 identifier matches `localeIdentifier`, which
    /// may use either separator ("kn_IN" or "kn-IN").
    static func matching(localeIdentifier: String) -> OnDeviceSpeechLanguage? {
        let normalizedIdentifier = OnDeviceSpeechLocaleIdentifier.normalized(localeIdentifier)
        return allCases.first { $0.rawValue.lowercased() == normalizedIdentifier.lowercased() }
    }
}

nonisolated enum OnDeviceSpeechLocaleIdentifier {
    /// "kn_IN" → "kn-IN". Apple's Speech lists use underscores, Cognify's
    /// settings use BCP-47 hyphens, and the two must compare equal.
    static func normalized(_ localeIdentifier: String) -> String {
        localeIdentifier
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "_", with: "-")
    }

    /// Whether `localeIdentifiers` (as Apple returns them) contain `language`.
    static func contains(_ localeIdentifiers: [String], _ language: OnDeviceSpeechLanguage) -> Bool {
        localeIdentifiers.contains { OnDeviceSpeechLanguage.matching(localeIdentifier: $0) == language }
    }
}

// MARK: - Model availability

/// Where a language's speech models stand, for Cognify, on this Mac.
nonisolated enum OnDeviceSpeechAssetState: Equatable, Sendable {
    /// SpeechTranscriber can't run on this hardware at all.
    case transcriberUnavailableOnThisMac
    /// SpeechTranscriber has no model for this language.
    case languageUnsupported
    /// The model is on the Mac and reserved for Cognify: a session can start.
    case ready
    /// The model is on the Mac (another app or the system installed it), but
    /// Cognify hasn't reserved the locale. Preparing it should finish without
    /// a download, per Apple's AssetInventory docs (not yet tried here).
    case onThisMacButNotReservedForCognify
    /// Supported, but its model has to be downloaded first.
    case downloadRequired
    /// A download is under way.
    case downloading

    /// Only `ready` can start a session without first preparing the language
    /// (`OnDeviceSpeechTranscriber.prepareLanguage`, an explicit user action).
    var canStartSession: Bool { self == .ready }

    /// One line for Settings.
    var settingsDescription: String {
        switch self {
        case .transcriberUnavailableOnThisMac: "On-device speech isn't available on this Mac."
        case .languageUnsupported: "This Mac can't transcribe this language on device."
        case .ready: "Ready, works offline."
        case .onThisMacButNotReservedForCognify: "On this Mac; turn it on for Cognify (no download)."
        case .downloadRequired: "Needs a one-time download."
        case .downloading: "Downloading…"
        }
    }

    /// Classifies the facts the Speech framework reports. Pure, so the rules
    /// are checked offline:
    /// - `isTranscriberAvailable`: `SpeechTranscriber.isAvailable`.
    /// - `supportedLocaleIdentifier`: `SpeechTranscriber.supportedLocale(equivalentTo:)`, nil if none.
    /// - `installedLocaleIdentifiers`: `SpeechTranscriber.installedLocales`.
    /// - `inventoryStatus`: `AssetInventory.status(forModules:)` for a transcriber in that locale.
    static func classify(
        isTranscriberAvailable: Bool,
        supportedLocaleIdentifier: String?,
        installedLocaleIdentifiers: [String],
        inventoryStatus: AssetInventory.Status
    ) -> OnDeviceSpeechAssetState {
        guard isTranscriberAvailable else { return .transcriberUnavailableOnThisMac }
        guard let supportedLocaleIdentifier else { return .languageUnsupported }
        switch inventoryStatus {
        case .unsupported:
            return .languageUnsupported
        case .installed:
            return .ready
        case .downloading:
            return .downloading
        case .supported:
            let normalizedSupportedIdentifier = OnDeviceSpeechLocaleIdentifier.normalized(supportedLocaleIdentifier).lowercased()
            let isModelOnThisMac = installedLocaleIdentifiers.contains {
                OnDeviceSpeechLocaleIdentifier.normalized($0).lowercased() == normalizedSupportedIdentifier
            }
            return isModelOnThisMac ? .onThisMacButNotReservedForCognify : .downloadRequired
        @unknown default:
            // A status added after macOS 27: treat it as not ready, never as ready.
            return .downloadRequired
        }
    }
}

/// One language's availability, as `OnDeviceSpeechTranscriber.availability(of:)` reports it.
nonisolated struct OnDeviceSpeechAvailability: Equatable, Sendable {
    let language: OnDeviceSpeechLanguage
    /// The locale SpeechTranscriber will actually use ("kn_IN"), nil when unsupported.
    let transcriberLocaleIdentifier: String?
    let assetState: OnDeviceSpeechAssetState
}

/// What the Speech framework lists on this Mac, for diagnostics and Settings.
nonisolated struct OnDeviceSpeechLocaleReport: Equatable, Sendable {
    let isTranscriberAvailable: Bool
    let supportedLocaleIdentifiers: [String]
    let installedLocaleIdentifiers: [String]
    let reservedLocaleIdentifiers: [String]
    let maximumReservedLocaleCount: Int
    let availabilityByLanguage: [OnDeviceSpeechAvailability]

    /// One line per language, for the debug log.
    var debugSummary: String {
        let languageLines = availabilityByLanguage.map { availability in
            "\(availability.language.rawValue): \(availability.assetState) (transcriber locale \(availability.transcriberLocaleIdentifier ?? "none"))"
        }
        return (["SpeechTranscriber available: \(isTranscriberAvailable); reserved \(reservedLocaleIdentifiers.count)/\(maximumReservedLocaleCount)"] + languageLines)
            .joined(separator: "\n")
    }
}

// MARK: - Transcript accumulation

/// What a caption shows at one moment, and whether the utterance is over.
nonisolated struct OnDeviceTranscriptUpdate: Equatable, Sendable {
    /// Text the recognizer won't revise any more.
    let finalizedText: String
    /// The recognizer's current guess for the audio after `finalizedText`.
    /// It is replaced by the next result, so it suits a draft caption, never
    /// a message to Claude.
    let volatileText: String
    /// True only on the last update of an utterance (after the key is
    /// released): `transcriptText` is then what should be sent.
    let isFinalTranscript: Bool

    /// Finalized text followed by the draft, for the caption.
    var transcriptText: String { OnDeviceTranscriptText.joined([finalizedText, volatileText]) }
}

/// Folds SpeechTranscriber results into one transcript.
///
/// SpeechTranscriber (with `.volatileResults`) sends, for the audio after
/// what's already final, a volatile result that each later result replaces;
/// once that audio is settled it sends a final result, and later results
/// only cover audio after it. Apple's sample code keeps the same two parts:
/// a final result is appended and clears the draft, a volatile one replaces
/// the draft. Clearing the draft can shorten the caption for a moment, when
/// the draft ran further than the final result; that's better than showing
/// the overlap twice, since splitting the draft by time would need the
/// audio-time-range attributes on every run.
nonisolated struct OnDeviceTranscriptAccumulator: Equatable, Sendable {
    private(set) var finalizedSegments: [String] = []
    private(set) var volatileText = ""

    var finalizedText: String { OnDeviceTranscriptText.joined(finalizedSegments) }

    /// Finalized text plus the current draft.
    var combinedText: String { OnDeviceTranscriptText.joined([finalizedText, volatileText]) }

    mutating func applyResult(text resultText: String, isFinal: Bool) {
        if isFinal {
            let trimmedResultText = resultText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedResultText.isEmpty {
                finalizedSegments.append(trimmedResultText)
            }
            volatileText = ""
        } else {
            volatileText = resultText.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    /// The caption update for the current state.
    func update(isFinalTranscript: Bool) -> OnDeviceTranscriptUpdate {
        OnDeviceTranscriptUpdate(
            finalizedText: finalizedText,
            volatileText: volatileText,
            isFinalTranscript: isFinalTranscript
        )
    }

    /// The utterance's end, when the recognizer stopped before finalizing
    /// everything (the fallback timer, or an error after the key was
    /// released): the draft is promoted, because what was heard is better
    /// than nothing, as with Scribe's partial-transcript fallback.
    func finalUpdatePromotingDraft() -> OnDeviceTranscriptUpdate {
        OnDeviceTranscriptUpdate(finalizedText: combinedText, volatileText: "", isFinalTranscript: true)
    }
}

nonisolated enum OnDeviceTranscriptText {
    /// Joins transcript pieces with one space. Results may or may not carry
    /// their own leading space, so each piece is trimmed first; Kannada,
    /// Hindi and English all separate words with spaces.
    static func joined(_ transcriptPieces: [String]) -> String {
        transcriptPieces
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }
}
