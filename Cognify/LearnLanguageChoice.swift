//
//  LearnLanguageChoice.swift
//  Cognify
//
//  The language the tutor explains in (plan §8 item 9, rule 22; Phase 7):
//  English, Kannada, Kanglish, Hindi or Hinglish, with the maths terms always
//  in English and explained the first time. Learn's start page offers it as a
//  chip row beside the session length; the bridge saves the choice with the
//  student (`learner_set_language`) and a session uses it.
//
//  Kannada and Hindi (and their mixes) are marked Preview: their maths words
//  come from Cognify's glossary, which a native speaker hasn't checked yet
//  (docs/languages/glossary-method.md). English stays the default.
//
//  Moving toward English (docs/languages/explanation-pipeline.md §5): after
//  a session the tutor may suggest the next stage. Learn offers it as a
//  gentle card (Yes, Next Time / Not Now); it's never applied silently.
//

import SwiftUI

// MARK: - Words

/// How each explanation language reads on Learn.
enum LearnLanguageWords {
    /// In the order Learn offers them: English first, then each Indian language before its mix.
    static let choices: [ExplanationLanguage] = [.english, .kannada, .kannadaEnglish, .hindi, .hindiEnglish]

    /// The chip's name (the mixes by the names students use for them).
    static func title(_ language: ExplanationLanguage) -> String {
        switch language {
        case .english, .unrecognized: "English"
        case .kannada: "Kannada"
        case .kannadaEnglish: "Kanglish"
        case .hindi: "Hindi"
        case .hindiEnglish: "Hinglish"
        }
    }

    /// What VoiceOver says for the chip: the mixes in full, and Preview.
    static func spokenTitle(_ language: ExplanationLanguage) -> String {
        let name = switch language {
        case .kannadaEnglish: "Kanglish, Kannada and English mixed"
        case .hindiEnglish: "Hinglish, Hindi and English mixed"
        default: title(language)
        }
        return isPreview(language) ? "\(name), preview" : name
    }

    /// The Indian languages wait on a native speaker's check of their maths words.
    static func isPreview(_ language: ExplanationLanguage) -> Bool {
        switch language {
        case .kannada, .kannadaEnglish, .hindi, .hindiEnglish: true
        case .english, .unrecognized: false
        }
    }

    /// The Indian language a choice explains in ("Kannada" for Kanglish too), or nil for English.
    static func indianLanguageName(_ language: ExplanationLanguage) -> String? {
        switch language {
        case .kannada, .kannadaEnglish: "Kannada"
        case .hindi, .hindiEnglish: "Hindi"
        case .english, .unrecognized: nil
        }
    }

    /// The chip's tooltip.
    static func help(_ language: ExplanationLanguage) -> String {
        switch language {
        case .english, .unrecognized: "Explanations in English"
        case .kannada: "Explanations in Kannada, with the maths terms in English"
        case .kannadaEnglish: "Kannada and English mixed, with the maths terms in English"
        case .hindi: "Explanations in Hindi, with the maths terms in English"
        case .hindiEnglish: "Hindi and English mixed, with the maths terms in English"
        }
    }

    /// The line under the chips, for the language chosen.
    static func caption(for language: ExplanationLanguage) -> String {
        guard let indianLanguageName = indianLanguageName(language) else {
            return "Kannada and Hindi are previews: a native speaker still has to check their maths words."
        }
        return "Maths terms stay in English, each explained in \(indianLanguageName) the first time. A preview: a native speaker still has to check the \(indianLanguageName) words."
    }
}

// MARK: - The controller's side

extension LearningController {
    /// The language the student chose for explanations (English until they choose).
    var chosenExplanationLanguage: ExplanationLanguage {
        guard let language = languageProfile?.explanationLanguage, language != .unrecognized else { return .english }
        return language
    }

    /// The student's answer to the tutor's offer of more English.
    func answerEnglishStageSuggestion(accepts: Bool) {
        if accepts {
            Task { await acceptEnglishStageSuggestion() }
        } else {
            // Not now is saved by the bridge, so the next session doesn't offer it again straight away.
            Task { await dismissEnglishStageSuggestion() }
        }
    }
}

// MARK: - The suggestion

/// The tutor's offer, after a session, to move one stage toward English
/// (explanation-pipeline.md §5). Only for a student who explains in an
/// Indian language: English has no stage to move to.
struct LearnEnglishStageSuggestion: Equatable {
    /// The stage suggested: 1 their language, glossing only new terms; 2
    /// mostly English, their language to re-explain; 3 English, their
    /// language only on request.
    let stage: Int
    let language: ExplanationLanguage

    init(stage: Int, language: ExplanationLanguage) {
        self.stage = stage
        self.language = language
    }

    /// The controller's pending suggestion, or nil when there's none to offer.
    init?(learning: LearningController) {
        guard let stage = learning.pendingEnglishStageSuggestion else { return nil }
        let language = learning.chosenExplanationLanguage
        guard LearnLanguageWords.indianLanguageName(language) != nil else { return nil }
        self.init(stage: stage, language: language)
    }

    static let title = "Try more English terms next time?"

    /// What changes next time, in the student's terms.
    var detail: String {
        let languageName = LearnLanguageWords.indianLanguageName(language) ?? "your language"
        switch stage {
        case 1: return "You know a lot of the maths words now. Next time the tutor still explains in \(languageName), and explains only the words that are new to you."
        case 2: return "Next time the tutor explains mostly in English, and goes back to \(languageName) when something's hard or you ask."
        case 3: return "Next time the tutor explains in English, and uses \(languageName) only when you ask."
        default: return "Next time the tutor uses a little more English."
        }
    }
}

/// The suggestion as a card: gentle (Indigo, the info colour, not a
/// warning), with the choice left to the student.
struct LearnEnglishStageSuggestionCard: View {
    let suggestion: LearnEnglishStageSuggestion
    var isSample = false
    let onAnswer: (_ accepts: Bool) -> Void

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: "character.bubble")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.info)
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(Palette.info.opacity(0.14)))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(LearnEnglishStageSuggestion.title)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        if isSample { SampleBadge() }
                    }
                    Text(suggestion.detail)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 560, alignment: .leading)
                    HStack(spacing: 10) {
                        Button(action: { onAnswer(true) }) {
                            Label("Yes, Next Time", systemImage: "checkmark")
                        }
                        .buttonStyle(CognifyProminentCapsuleButtonStyle())
                        .accessibilityHint("The next session uses more English")
                        Button("Not Now") { onAnswer(false) }
                            .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                            .accessibilityHint("Keeps explanations as they are")
                    }
                    .padding(.top, 2)
                    Text("Your choice. You can change the language any time on Learn.")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    if isSample { SampleDataFootnote("An example suggestion. The tutor offers one after a session when you're ready.") }
                }
                Spacer(minLength: 0)
            }
        }
        .accessibilityElement(children: .contain)
    }
}
