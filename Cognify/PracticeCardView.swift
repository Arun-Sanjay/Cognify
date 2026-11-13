//
//  PracticeCardView.swift
//  Cognify
//
//  A practice card (plan §6.4 "[[practice:item-id]] puts an item card on
//  screen", §7 Practice): the skill as the overline, the question and the
//  maths answer field (MathAnswerField), what the check said, and help that
//  is easy to ask for (plan §5 rule 21, "hint or example?").
//
//  A pure view of plain values and callbacks: it never grades (code grades,
//  plan §5 rule 4) and holds no state of its own. Whoever shows it (the
//  bridge's grading, once connected) owns the state and answers the
//  callbacks. The field's tint goes when the student edits a checked answer
//  (the page does that); the words stay until the owner changes them, so
//  they can be read while fixing the answer.
//

import SwiftUI

/// What the card shows.
struct PracticeCardState: Equatable {
    /// The overline: the skill being practised ("Linear equations").
    var skillName: String
    /// Beside the overline, quieter: where the question sits ("Class 9 · 2 of 5"), or nil.
    var detail: String?
    /// A new ID is a new question: the field empties and the feedback goes.
    var questionID: String
    /// Markdown with $…$ maths, drawn by MathLive in the field's page.
    var promptMarkdown: String
    /// Put in the field when it loads or the question changes (a kept draft).
    var draftLatex: String = ""
    /// The last check's result; the owner sets it from the grading.
    var feedback: MathAnswerFeedback?
    /// The answer is being checked: the field is read-only and "Checking…" shows.
    var isChecking = false
    /// The question is done (right, or worked through): the field is
    /// read-only, help goes, and Next shows when there's a next.
    var isFinished = false
    /// Hint and Example? are offered. Off for the problem where help is
    /// switched off (plan §5 rule 12: mastery only from unaided work).
    var offersHelp = true
    /// Give the field the keyboard on each new question (off for a card that appears by itself).
    var focusesOnNewQuestion = false
}

/// What the student asked for. Every callback runs on the main actor.
struct PracticeCardActions {
    /// Each edit of the answer (to keep a draft).
    var answerChanged: (MathAnswerValue) -> Void = { _ in }
    /// Return or Check with a whole answer: grade it.
    var submit: (MathAnswerValue) -> Void = { _ in }
    /// The next rung of the hint ladder (plan §5 rule 7).
    var askForHint: () -> Void = {}
    /// A worked example like this one (plan §5 rule 9), then a near-identical problem.
    var askForExample: () -> Void = {}
    /// Show how it's done; a "your turn" problem always follows (plan §5 rule 10).
    var dontKnow: () -> Void = {}
    /// The next question, offered once the card is finished. Nil: no Next button.
    var next: (() -> Void)?
    /// The field took or lost the keyboard (the island stays open while it has it).
    var answerFocusChanged: (Bool) -> Void = { _ in }
}

struct PracticeCardView: View {
    let state: PracticeCardState
    var actions = PracticeCardActions()
    /// Snapshots only: draw the field as a flat stand-in, because
    /// ImageRenderer can't draw its WKWebView. `standInIsFocused` draws its focus ring.
    var drawsAnswerFieldAsStandIn = false
    var standInIsFocused = false
    /// Snapshots: draw the checking dots at this moment instead of animating.
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                header
                answerField
                if state.isChecking {
                    checkingLine
                } else if let feedback = state.feedback {
                    PracticeFeedbackPanel(feedback: feedback)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
                buttons
            }
            .animation(.easeOut(duration: 0.18), value: state.feedback)
            .animation(.easeOut(duration: 0.18), value: state.isChecking)
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            OverlineLabel(state.skillName)
                .lineLimit(1)
            Spacer(minLength: 8)
            if let detail = state.detail {
                Text(detail)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
        }
    }

    private var fieldConfiguration: MathAnswerFieldConfiguration {
        MathAnswerFieldConfiguration(
            questionID: state.questionID,
            promptMarkdown: state.promptMarkdown,
            draftLatex: state.draftLatex,
            isDisabled: state.isChecking || state.isFinished,
            feedback: state.feedback,
            focusesOnNewQuestion: state.focusesOnNewQuestion
        )
    }

    @ViewBuilder
    private var answerField: some View {
        if drawsAnswerFieldAsStandIn {
            MathAnswerFieldStandIn(configuration: fieldConfiguration, isFocused: standInIsFocused)
        } else {
            MathAnswerField(
                configuration: fieldConfiguration,
                pageStyle: .embeddedInCard,
                events: MathAnswerFieldEvents(
                    valueChanged: actions.answerChanged,
                    submitted: actions.submit,
                    focusChanged: actions.answerFocusChanged
                )
            )
        }
    }

    private var checkingLine: some View {
        HStack(spacing: 8) {
            ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
            Text("Checking…")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Checking your answer")
    }

    @ViewBuilder
    private var buttons: some View {
        HStack(spacing: 8) {
            if !state.isFinished {
                if state.offersHelp {
                    Button(action: actions.askForHint) {
                        Label("Hint", systemImage: "lightbulb")
                    }
                    .help("A hint, one step at a time")
                    Button(action: actions.askForExample) {
                        Label("Example?", systemImage: "text.book.closed")
                    }
                    .help("A worked example like this one")
                }
                Button(action: actions.dontKnow) {
                    Label("I don't know", systemImage: "questionmark.bubble")
                }
                .help("See how it's done, then try one like it")
                if !state.offersHelp {
                    Text("On your own: no hints on this one")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if state.isFinished, let next = actions.next {
                Button(action: next) {
                    Label("Next", systemImage: "arrow.right")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                .keyboardShortcut(.defaultAction)
            }
        }
        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
        .disabled(state.isChecking)
    }
}

/// What the check said: the meaning's symbol and the words on its tint
/// (Mint right, Amber almost, soft red wrong; never a full-screen flash).
/// The words' maths is plain text here (MathAnswerReadableText); the
/// field's page draws maths properly.
struct PracticeFeedbackPanel: View {
    let feedback: MathAnswerFeedback

    var body: some View {
        let meaning = feedback.result.meaning
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: meaning.symbolName)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(meaning.color)
            Text(Self.inlineMarkdown(MathAnswerReadableText.readable(fromMarkdownWithMath: feedback.text)))
                .font(CognifyDesign.Typography.body)
                .lineSpacing(2)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .meaningBackground(meaning, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(meaning.accessibilityName): \(MathAnswerReadableText.readable(fromMarkdownWithMath: feedback.text))")
    }

    /// Bold, italics and code; feedback is a line or two, never blocks.
    private static func inlineMarkdown(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}
