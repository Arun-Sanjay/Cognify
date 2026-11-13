//
//  PracticeCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for practice: the practice card (PracticeCardView) in
//  each of its states, at the island's width and the window's, and the
//  feedback panel with the plain-text maths it falls back on. Each case is
//  `UISnapshotCase("practice-<what>", size: …) { view }`; see README.md.
//
//  What can't be drawn here: the answer field is a WKWebView (MathLive),
//  which ImageRenderer draws as a "prohibited" box, so every card here draws
//  it with `drawsAnswerFieldAsStandIn`: a flat copy of the page's look
//  (mathfield.css) with the maths as plain text. The field itself, its
//  maths keyboard and the drawn maths are checked in headless Chrome by
//  `cd canvas-web && npm run check:mathfield`, which saves pictures too.
//

import SwiftUI

func practiceSnapshotCases() -> [UISnapshotCase] {
    [
        UISnapshotCase("practice-card-states", size: CGSize(width: 1260, height: 760)) { PracticeCardStatesSheet() },
        UISnapshotCase("practice-card-window", size: CGSize(width: 760, height: 300)) { PracticeCardWindowSheet() },
        UISnapshotCase("practice-feedback-panels", size: CGSize(width: 900, height: 470)) { PracticeFeedbackPanelsSheet() },
    ]
}

/// Sample questions (our own words; nothing from a textbook).
private enum PracticeSnapshotSamples {
    static func linearEquation(
        draft: String = "",
        feedback: MathAnswerFeedback? = nil,
        isChecking: Bool = false,
        isFinished: Bool = false,
        offersHelp: Bool = true
    ) -> PracticeCardState {
        PracticeCardState(
            skillName: "Linear equations",
            detail: "Class 8 · 2 of 5",
            questionID: "linear-equations/q2",
            promptMarkdown: "Solve for $x$: $3x - 7 = 11$",
            draftLatex: draft,
            feedback: feedback,
            isChecking: isChecking,
            isFinished: isFinished,
            offersHelp: offersHelp
        )
    }

    static let wrong = MathAnswerFeedback(result: .wrong, text: "Not quite: with $x = 4$, $3 \\times 4 - 7 = 5$, not $11$. Add $7$ to both sides first.", checkNumber: 1)
    static let almost = MathAnswerFeedback(result: .almost, text: "Almost: $\\frac{18}{3}$ is right, now simplify it.", checkNumber: 2)
    static let correct = MathAnswerFeedback(result: .correct, text: "Right: $3 \\times 6 - 7 = 11$. You undid the $-7$ before dividing, which is the move.", checkNumber: 3)
}

// MARK: - States

private struct PracticeCardStatesSheet: View {
    private let cardWidth: CGFloat = 384

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Practice card at about the island's width. THE ANSWER FIELD IS A FLAT STAND-IN (a WKWebView can't be drawn here); npm run check:mathfield shows the real page")
            HStack(alignment: .top, spacing: 20) {
                card("New question, the field focused", PracticeSnapshotSamples.linearEquation(), isFocused: true)
                card("Checking (field read-only)", PracticeSnapshotSamples.linearEquation(draft: "x=6", isChecking: true))
                card("Almost: Amber", PracticeSnapshotSamples.linearEquation(draft: "x=\\frac{18}{3}", feedback: PracticeSnapshotSamples.almost))
            }
            HStack(alignment: .top, spacing: 20) {
                card("Not quite: soft red (#FF6464)", PracticeSnapshotSamples.linearEquation(draft: "x=4", feedback: PracticeSnapshotSamples.wrong), isFocused: true)
                card("Right: Mint, finished, with Next", PracticeSnapshotSamples.linearEquation(draft: "x=6", feedback: PracticeSnapshotSamples.correct, isFinished: true), offersNext: true)
                card("Help switched off (the unaided problem)", PracticeSnapshotSamples.linearEquation(draft: "x=", offersHelp: false))
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func card(_ caption: String, _ state: PracticeCardState, isFocused: Bool = false, offersNext: Bool = false) -> some View {
        SnapshotLabeled(caption) {
            PracticeCardView(
                state: state,
                actions: PracticeCardActions(next: offersNext ? {} : nil),
                drawsAnswerFieldAsStandIn: true,
                standInIsFocused: isFocused,
                fixedTime: 0.4
            )
            .frame(width: cardWidth)
        }
    }
}

// MARK: - Window Width

private struct PracticeCardWindowSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("In the window (Practice): a longer question, a kept draft. Field: flat stand-in")
            PracticeCardView(
                state: PracticeCardState(
                    skillName: "Algebraic fractions",
                    detail: "Gap from class 9",
                    questionID: "algebraic-fractions/q1",
                    promptMarkdown: "Simplify $\\frac{x^2-1}{x-1}$ for $x \\ne 1$. Give your answer **in its simplest form**.",
                    draftLatex: "x+1"
                ),
                drawsAnswerFieldAsStandIn: true,
                fixedTime: 0.4
            )
            .frame(width: 640)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Feedback Panels

private struct PracticeFeedbackPanelsSheet: View {
    /// LaTeX the plain-text fallback should make readable.
    private let readableSamples = [
        "$\\frac{x^2-1}{x-1}$",
        "$\\sqrt{2} \\approx 1.41$ and $\\sqrt[3]{8} = 2$",
        "$x \\le -3$ or $x \\geq 2$, so $x \\ne 0$",
        "$\\sin^{-1}\\left(\\frac{1}{2}\\right) = 30^{\\circ}$",
        "$a_1 + a_2 = 2^{n+1}$",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Feedback panels (meaning colours), then how their maths reads as plain text")
            VStack(alignment: .leading, spacing: 10) {
                PracticeFeedbackPanel(feedback: PracticeSnapshotSamples.correct)
                PracticeFeedbackPanel(feedback: PracticeSnapshotSamples.almost)
                PracticeFeedbackPanel(feedback: PracticeSnapshotSamples.wrong)
            }
            .frame(width: 560)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(readableSamples, id: \.self) { sample in
                    HStack(spacing: 16) {
                        Text(sample)
                            .font(CognifyDesign.Typography.code)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .frame(width: 420, alignment: .leading)
                        Text(MathAnswerReadableText.readable(fromMarkdownWithMath: sample))
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
