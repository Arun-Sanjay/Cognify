//
//  PracticeCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for practice: the practice card (PracticeCardView) in
//  each of its states and modes (practice, placement, review; typed maths
//  and choices; hints, the worked solution, the mastery change), at the
//  island's width and the window's; the feedback panel with the plain-text
//  maths it falls back on; the Practice screen in each of its states; and a
//  review session over the window (ReviewSessionView). Each case is
//  `UISnapshotCase("practice-<what>", size: …) { view }`; see README.md.
//  Screens and flows are drawn through their pure `…Content` views from
//  LearningSampleData, with their Sample badge.
//
//  What can't be drawn here: the answer field is a WKWebView (MathLive),
//  which ImageRenderer draws as a "prohibited" box, so every card here draws
//  it with `drawsAnswerFieldAsStandIn`: a flat copy of the page's look
//  (mathfield.css) with the maths as plain text. The field itself, its
//  maths keyboard and the drawn maths are checked in headless Chrome by
//  `cd canvas-web && npm run check:mathfield`, which saves pictures too.
//
//  The maths in questions, choices, hints and steps (MathPromptView) is
//  drawn from pictures a hidden web view makes, which ImageRenderer can't
//  wait for, so these cases draw its readable text (x² − 5x + 6, a/b). One
//  case draws the real thing when asked: `practice-card-real-maths` with
//  COGNIFY_SNAPSHOT_RENDERS_MATH=1 makes the pictures first (it needs
//  canvas-web/dist; nothing is drawn on screen), and says which it drew.
//

import SwiftUI

func practiceSnapshotCases() -> [UISnapshotCase] {
    [
        UISnapshotCase("practice-card-states", size: CGSize(width: 1260, height: 760)) { PracticeCardStatesSheet() },
        UISnapshotCase("practice-card-window", size: CGSize(width: 760, height: 300)) { PracticeCardWindowSheet() },
        UISnapshotCase("practice-feedback-panels", size: CGSize(width: 900, height: 470)) { PracticeFeedbackPanelsSheet() },
        UISnapshotCase("practice-card-modes", size: CGSize(width: 1260, height: 1180)) { PracticeCardModesSheet() },
        UISnapshotCase("practice-card-ladder", size: CGSize(width: 1260, height: 980)) { PracticeCardLadderSheet() },
        UISnapshotCase("practice-card-variants", size: CGSize(width: 1260, height: 1500)) { PracticeCardVariantsSheet() },
        UISnapshotCase("practice-card-real-maths", size: CGSize(width: 1260, height: 1180)) { PracticeRealMathsSheet() },
    ] + practiceScreenSnapshotCases() + practiceReviewSnapshotCases()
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

// MARK: - Modes

/// The card's new modes at about the island's width (384 pt): the placement
/// test's (no right or wrong, I don't know prominent), choices before and
/// after a check, and a review.
private struct PracticeCardModesSheet: View {
    private let cardWidth: CGFloat = 384

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Placement mode and choices, at about the island's width. Typed answers use the FLAT STAND-IN for the field")
            HStack(alignment: .top, spacing: 20) {
                card("Placement: choices, B picked", PracticeCardSamples.placementChoice(selected: "choice-sample-b"))
                card("Placement: typed, Got it. after the last answer", PracticeCardSamples.placementTyped(acknowledgement: "Got it."), isFocused: true)
                card("Placement: saving the answer", PracticeCardSamples.placementChoice(selected: "choice-sample-b", isSending: true))
            }
            HStack(alignment: .top, spacing: 20) {
                card("Practice: choices, nothing picked", PracticeCardSamples.practiceChoice(feedback: nil))
                card("Practice: wrong pick, a mix-up named, 1 try left", PracticeCardSamples.practiceChoice(feedback: LearningSampleData.feedbackIncorrect, triesUsed: 1, selected: "choice-sample-a"))
                card("Practice: right, worked solution, mastery up", PracticeCardSamples.practiceChoiceFinished, offersNext: true)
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

/// The hint ladder and the other verdicts: a hint given (and what it costs),
/// the worked solution as the top rung, I don't know, an answer that couldn't
/// be read, and a review.
private struct PracticeCardLadderSheet: View {
    private let cardWidth: CGFloat = 384

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("The hint ladder and the other verdicts (island width). Field: flat stand-in")
            HStack(alignment: .top, spacing: 20) {
                card("Hint 1 given: what it costs", PracticeCardSamples.typedWithHints(levels: [1], nextLevel: 2), isFocused: true)
                card("Up to the worked solution (top rung)", PracticeCardSamples.typedWithHints(levels: [1, 2, 3, 4], nextLevel: nil))
                card("I don't know: the solution, no red", PracticeCardSamples.typedDontKnow, offersNext: true)
            }
            HStack(alignment: .top, spacing: 20) {
                card("Couldn't read it: Amber, nothing recorded", PracticeCardSamples.typedUnreadable, isFocused: true)
                card("Review: Review tag, right", PracticeCardSamples.reviewFinished, offersNext: true)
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

// MARK: - Variants

/// The card's variants from what the bridge sends: a worked example (the
/// tutor's, nothing to answer), a prerequisite quick check (one try, no
/// hints), a review (one try, hints allowed) and choices with maths in them.
private struct PracticeCardVariantsSheet: View {
    private let cardWidth: CGFloat = 384

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Variants: worked example, quick check, one-try review, maths in choices (island width; maths as readable text, field as stand-in)")
            HStack(alignment: .top, spacing: 20) {
                card("Worked example: no field, no help, Carry On", PracticeCardVariantSamples.workedExample, offersNext: true)
                card("Quick check: one try, no hints", PracticeCardVariantSamples.quickCheck(answered: false), isFocused: true)
                card("Quick check answered wrong: over in one try", PracticeCardVariantSamples.quickCheck(answered: true), offersNext: true)
            }
            HStack(alignment: .top, spacing: 20) {
                card("Review, one try: wrong, so the solution", PracticeCardVariantSamples.reviewMissed, offersNext: true)
                card("Choices with maths in them", PracticeCardVariantSamples.fractionChoices(selected: "choice-fraction-c"))
                card("Hints given, none left: Hint stays, off", PracticeCardSamples.typedWithHints(levels: [1, 2], nextLevel: nil))
            }
            SnapshotLabeled("Worked example at the window's width (Learn)") {
                PracticeCardView(
                    state: PracticeCardVariantSamples.workedExample,
                    actions: PracticeCardActions(next: {}),
                    drawsAnswerFieldAsStandIn: true,
                    fixedTime: 0.4
                )
                .frame(width: 600)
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

/// The variants' cards, built as the screens build them where there's a builder.
@MainActor
enum PracticeCardVariantSamples {
    /// As Learn's tutor card shows a worked example (LearnPracticeCard builds it the same way, plus `isWorkedExample`).
    static var workedExample: PracticeCardState {
        var state = PracticeCardState(
            skillName: "Simplify surds",
            detail: "Worked example · 2 of 5",
            questionID: "ALG.NUM.SURDS.SAMPLE4",
            promptMarkdown: "Simplify $\\sqrt{72}$.\n\n**Worked through:**\n1. $72 = 36 \\times 2$, and $36$ is a square.\n2. $\\sqrt{72} = \\sqrt{36}\\,\\sqrt{2}$\n3. $\\sqrt{72} = 6\\sqrt{2}$",
            isFinished: true,
            offersHelp: false
        )
        state.isWorkedExample = true
        state.nextButtonTitle = "Carry On"
        return state
    }

    /// A prerequisite probe: the bridge sends one try and no hints, with "Quick check · Needed for: …".
    static func quickCheck(answered: Bool) -> PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptExpression
        attempt.detail = "Quick check · Needed for: Tangents"
        attempt.maximumTries = 1
        attempt.hintsGiven = []
        attempt.nextHintLevel = nil
        attempt.item.hintLevels = []
        attempt.triesUsed = answered ? 1 : 0
        attempt.finished = answered
        let feedback = answered ? AnswerFeedback(
            itemId: attempt.item.itemId,
            verdict: .incorrect,
            feedbackMarkdown: "Not this time: the $-5x$ term becomes $-5$.",
            chosenChoiceId: nil,
            misconception: nil,
            solution: ItemSolution(answerLatex: "12x^2 - 5", correctChoiceId: nil, stepsMarkdown: ["$\\frac{d}{dx}(4x^3) = 12x^2$", "$\\frac{d}{dx}(-5x) = -5$, and $\\frac{d}{dx}(2) = 0$"]),
            recorded: true
        ) : nil
        return .forAttempt(attempt, feedback: feedback, skillChange: nil, draftLatex: answered ? "12x^2-5x" : "", selectedChoiceID: nil, isChecking: false, checksSent: answered ? 1 : 0)
    }

    /// A review has one try; a wrong one is rated Again and the attempt is over with its solution.
    static var reviewMissed: PracticeCardState {
        var attempt = LearningSampleData.reviewAttempt
        attempt.maximumTries = 1
        attempt.triesUsed = 1
        attempt.finished = true
        attempt.nextHintLevel = nil
        let feedback = AnswerFeedback(
            itemId: attempt.item.itemId,
            verdict: .incorrect,
            feedbackMarkdown: "Not quite: expand both brackets before collecting terms.",
            chosenChoiceId: nil,
            misconception: nil,
            solution: ItemSolution(answerLatex: "x^2 + 3x - 4 = 0", correctChoiceId: nil, stepsMarkdown: ["Expand: $(x + 4)(x - 1) = x^2 - x + 4x - 4$", "Collect the $x$ terms: $x^2 + 3x - 4 = 0$"]),
            recorded: true
        )
        return .forAttempt(attempt, feedback: feedback, skillChange: nil, draftLatex: "x^2+4x-4=0", selectedChoiceID: nil, isChecking: false, checksSent: 1)
    }

    static func fractionChoices(selected: String?) -> PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptMultipleChoice
        attempt.item.promptMarkdown = "Which is equal to $\\dfrac{3}{4} + \\dfrac{1}{6}$?"
        attempt.item.choices = [
            PresentedChoice(choiceId: "choice-fraction-a", latex: "\\frac{4}{10}"),
            PresentedChoice(choiceId: "choice-fraction-b", latex: "\\frac{4}{24}"),
            PresentedChoice(choiceId: "choice-fraction-c", latex: "\\frac{11}{12}"),
            PresentedChoice(choiceId: "choice-fraction-d", latex: "1\\tfrac{1}{12}"),
        ]
        attempt.skill = AttemptSkill(skillId: "NUM.FRAC.ADD", name: "Add fractions", gradeLabel: "Class 6", clusterName: "Fractions")
        attempt.detail = "Class 6 · 3 of 5"
        return .forAttempt(attempt, feedback: nil, skillChange: nil, draftLatex: "", selectedChoiceID: selected, isChecking: false)
    }
}

// MARK: - Real Maths (opt-in)

/// Cards with their maths drawn as maths: MathLive's drawing, photographed
/// by MathFormulaRenderer's hidden web view, set in the card's text. Only
/// with COGNIFY_SNAPSHOT_RENDERS_MATH=1, because it needs canvas-web/dist
/// and WebKit (offscreen; nothing opens); otherwise the readable text, and
/// the title says so.
private struct PracticeRealMathsSheet: View {
    static let environmentKey = "COGNIFY_SNAPSHOT_RENDERS_MATH"

    private let cards: [(caption: String, state: PracticeCardState, offersNext: Bool)]
    private let drawnCount: Int
    private let formulaCount: Int
    private let wasAsked: Bool

    init() {
        var typed = PracticeCardSamples.typedWithHints(levels: [1, 2], nextLevel: 3)
        typed.promptMarkdown = "Differentiate $y = 4x^3 - 5x + 2$ with respect to $x$, then find $\\dfrac{dy}{dx}$ at $x = \\tfrac{1}{2}$."
        cards = [
            ("A typed question, two hints given", typed, false),
            ("Choices with fractions", PracticeCardVariantSamples.fractionChoices(selected: "choice-fraction-c"), false),
            ("Right: the worked solution", PracticeCardSamples.practiceChoiceFinished, true),
            ("Worked example (the tutor's)", PracticeCardVariantSamples.workedExample, true),
            ("Quick check answered wrong", PracticeCardVariantSamples.quickCheck(answered: true), true),
            ("Review, one try, missed", PracticeCardVariantSamples.reviewMissed, true),
        ]
        let keys = Array(Set(cards.flatMap { Self.formulaKeys(in: $0.state) }))
        formulaCount = keys.count
        wasAsked = ProcessInfo.processInfo.environment[Self.environmentKey] == "1"
        if wasAsked {
            let renderer = MathFormulaRenderer.shared
            _ = renderer.drawSynchronouslyForTools(keys, timeout: 30)
            drawnCount = keys.filter { renderer.pictures[$0] != nil }.count
            // Only this case draws pictures: the others keep their readable text.
            renderer.isEnabled = false
        } else {
            drawnCount = 0
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle(title)
            ForEach([0, 3], id: \.self) { rowStart in
                HStack(alignment: .top, spacing: 20) {
                    ForEach(rowStart..<min(rowStart + 3, cards.count), id: \.self) { index in
                        SnapshotLabeled(cards[index].caption) {
                            PracticeCardView(
                                state: cards[index].state,
                                actions: PracticeCardActions(next: cards[index].offersNext ? {} : nil),
                                drawsAnswerFieldAsStandIn: true,
                                fixedTime: 0.4,
                                mathDrawing: drawnCount > 0 ? .pictures : .readableText
                            )
                            .frame(width: 384)
                        }
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var title: String {
        if drawnCount > 0 {
            return "REAL MATHS: \(drawnCount) of \(formulaCount) formulas drawn by MathLive through the hidden web view (the rest stay text). Field: flat stand-in"
        }
        return wasAsked
            ? "Maths as READABLE TEXT: the pictures couldn't be made (is canvas-web built?)"
            : "Maths as READABLE TEXT. Run with \(Self.environmentKey)=1 to draw it with MathLive (needs canvas-web/dist)"
    }

    /// Every formula the card would draw, with the size and style it draws it at.
    private static func formulaKeys(in state: PracticeCardState) -> [MathFormulaKey] {
        var texts: [(String, MathPromptStyle)] = [(state.promptMarkdown, .question)]
        texts += state.hintsGiven.map { ($0.markdown, .body) }
        if let feedback = state.feedback { texts.append((feedback.text, .body)) }
        if let note = state.note { texts.append((note.text, .body)) }
        if let misconception = state.misconception { texts += [(misconception.text, .body), ("Try this: \(misconception.remediation)", .body)] }
        if let solution = state.solution {
            texts += solution.stepsMarkdown.map { ($0, .step) }
            if let answerLatex = solution.answerLatex { texts.append(("**Answer:** $\(answerLatex)$", .body)) }
        }
        if let answerFormatHint = state.answerFormatHint { texts.append((answerFormatHint, .meta)) }
        var keys = texts.flatMap { text, style in
            MathPromptDocument.parse(markdown: text).formulas.map { MathFormulaKey(latex: $0.latex, isDisplay: $0.isDisplay, fontSize: style.mathFontSize) }
        }
        keys += (state.choices ?? []).map { MathFormulaKey(latex: $0.latex, isDisplay: true, fontSize: MathPromptStyle.choice.mathFontSize) }
        return keys
    }
}

/// Cards built the way the screens build them (PracticeAttemptPresentation), from LearningSampleData.
@MainActor
enum PracticeCardSamples {
    static func placementChoice(selected: String?, isSending: Bool = false) -> PracticeCardState {
        .forPlacementQuestion(LearningSampleData.placementInProgress.question!, draftLatex: "", selectedChoiceID: selected, isSending: isSending, acknowledgement: nil, problemMessage: nil)
    }

    static func placementTyped(acknowledgement: String?) -> PracticeCardState {
        .forPlacementQuestion(
            PlacementQuestionView(questionNumber: 8, item: LearningSampleData.expressionItem, strandName: "Calculus"),
            draftLatex: "",
            selectedChoiceID: nil,
            isSending: false,
            acknowledgement: acknowledgement,
            problemMessage: nil
        )
    }

    static func practiceChoice(feedback: AnswerFeedback?, triesUsed: Int = 0, selected: String? = nil) -> PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptMultipleChoice
        attempt.triesUsed = triesUsed
        return .forAttempt(attempt, feedback: feedback, skillChange: nil, draftLatex: "", selectedChoiceID: selected, isChecking: false)
    }

    static var finishedChoiceAttempt: LearningAttempt {
        var attempt = LearningSampleData.practiceAttemptMultipleChoice
        attempt.triesUsed = 2
        attempt.finished = true
        attempt.nextHintLevel = nil
        return attempt
    }

    static let masteryUp = SkillStateChange(
        skillId: "ALG.QUAD.FACTOR",
        statusBefore: .learning,
        statusAfter: .learning,
        probabilityBefore: 0.62,
        probabilityAfter: 0.71,
        becameMastered: false
    )

    static var practiceChoiceFinished: PracticeCardState {
        var state = PracticeCardState.forAttempt(
            finishedChoiceAttempt,
            feedback: LearningSampleData.feedbackCorrectWithSolution,
            skillChange: masteryUp,
            draftLatex: "",
            selectedChoiceID: "choice-sample-b",
            isChecking: false
        )
        state.animatesMasteryChange = false
        return state
    }

    static let hintLadder: [ItemHint] = [
        ItemHint(level: 1, title: "The idea", markdown: "This uses **the power rule**: $\\frac{d}{dx}x^n = nx^{n-1}$.", isFullSolution: false),
        ItemHint(level: 2, title: "First step", markdown: "Differentiate each term on its own: $\\frac{d}{dx}(4x^3) = 12x^2$.", isFullSolution: false),
        ItemHint(level: 3, title: "Most of the way", markdown: "$\\frac{d}{dx}(-5x) = -5$, and a constant's derivative is $0$.", isFullSolution: false),
        ItemHint(level: 4, title: "Worked solution", markdown: "$\\frac{dy}{dx} = 12x^2 - 5 + 0 = 12x^2 - 5$", isFullSolution: true),
    ]

    static func typedWithHints(levels: [Int], nextLevel: Int?) -> PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptExpression
        attempt.triesUsed = 0
        attempt.hintsGiven = hintLadder.filter { levels.contains($0.level) }
        attempt.nextHintLevel = nextLevel
        return .forAttempt(attempt, feedback: nil, skillChange: nil, draftLatex: "12x^2", selectedChoiceID: nil, isChecking: false)
    }

    static var typedDontKnow: PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptExpression
        attempt.finished = true
        attempt.nextHintLevel = nil
        attempt.hintsGiven = []
        let feedback = AnswerFeedback(
            itemId: attempt.item.itemId,
            verdict: .dontKnow,
            feedbackMarkdown: "That's fine.",
            chosenChoiceId: nil,
            misconception: nil,
            solution: ItemSolution(answerLatex: "12x^2 - 5", correctChoiceId: nil, stepsMarkdown: ["$\\frac{d}{dx}(4x^3) = 12x^2$", "$\\frac{d}{dx}(-5x) = -5$ and $\\frac{d}{dx}(2) = 0$", "So $\\frac{dy}{dx} = 12x^2 - 5$"]),
            recorded: true
        )
        let change = SkillStateChange(skillId: attempt.skill.skillId, statusBefore: .learning, statusAfter: .learning, probabilityBefore: 0.62, probabilityAfter: 0.55, becameMastered: false)
        var state = PracticeCardState.forAttempt(attempt, feedback: feedback, skillChange: change, draftLatex: "", selectedChoiceID: nil, isChecking: false)
        state.animatesMasteryChange = false
        return state
    }

    static var typedUnreadable: PracticeCardState {
        var attempt = LearningSampleData.practiceAttemptExpression
        attempt.hintsGiven = []
        attempt.nextHintLevel = 1
        attempt.triesUsed = 0
        let feedback = AnswerFeedback(
            itemId: attempt.item.itemId,
            verdict: .unreadable,
            feedbackMarkdown: "I couldn't read that as maths. Check it and send it again.",
            chosenChoiceId: nil,
            misconception: nil,
            solution: nil,
            recorded: false
        )
        return .forAttempt(attempt, feedback: feedback, skillChange: nil, draftLatex: "12x^{2", selectedChoiceID: nil, isChecking: false)
    }

    static var finishedReviewAttempt: LearningAttempt {
        var attempt = LearningSampleData.reviewAttempt
        attempt.triesUsed = 1
        attempt.finished = true
        attempt.nextHintLevel = nil
        return attempt
    }

    static var reviewCorrectFeedback: AnswerFeedback {
        AnswerFeedback(
            itemId: LearningSampleData.reviewAttempt.item.itemId,
            verdict: .correct,
            feedbackMarkdown: "That's right.",
            chosenChoiceId: nil,
            misconception: nil,
            solution: ItemSolution(answerLatex: "x^2 + 3x - 4 = 0", correctChoiceId: nil, stepsMarkdown: ["Expand: $(x + 4)(x - 1) = x^2 - x + 4x - 4$", "Collect the $x$ terms: $x^2 + 3x - 4 = 0$"]),
            recorded: true
        )
    }

    static var reviewFinished: PracticeCardState {
        .forAttempt(finishedReviewAttempt, feedback: reviewCorrectFeedback, skillChange: nil, draftLatex: "x^2+3x-4=0", selectedChoiceID: nil, isChecking: false)
    }
}

// MARK: - The Practice Screen

/// The Practice page in the window's detail pane (about 740 pt wide), as
/// WindowScreenPage lays it out in WindowCases (no ScrollView).
private struct PracticeScreenPage: View {
    let state: PracticeScreenState

    var body: some View {
        // A Next action, as the app always passes, so a finished card shows its button.
        PracticeScreenContent(state: state, actions: PracticeScreenActions(card: PracticeCardActions(next: {})), fixedTime: 0.4)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: FullWindowScreenMetrics.maximumContentWidth, alignment: .leading)
            .padding(.horizontal, FullWindowScreenMetrics.horizontalMargin)
            .padding(.top, 20)
            .padding(.bottom, 36)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

@MainActor
private func practiceScreenSnapshotCases() -> [UISnapshotCase] {
    let detailWidth: CGFloat = 740
    return [
        UISnapshotCase("practice-screen-choose", size: CGSize(width: detailWidth, height: 1180)) {
            PracticeScreenPage(state: PracticeScreenSamples.choosing)
        },
        UISnapshotCase("practice-screen-attempt-hint", size: CGSize(width: detailWidth, height: 1500)) {
            PracticeScreenPage(state: PracticeScreenSamples.typedWithHintAndWrong)
        },
        UISnapshotCase("practice-screen-finished", size: CGSize(width: detailWidth, height: 1500)) {
            PracticeScreenPage(state: PracticeScreenSamples.finishedChoice)
        },
        // A check on its way: "Choose another skill" waits (the grade would put the question back).
        UISnapshotCase("practice-screen-checking", size: CGSize(width: detailWidth, height: 1500)) {
            PracticeScreenPage(state: PracticeScreenSamples.checking)
        },
        UISnapshotCase("practice-screen-wide", size: CGSize(width: 1100, height: 1100)) {
            PracticeScreenPage(state: PracticeScreenSamples.choosing)
        },
        UISnapshotCase("practice-screen-empty", size: CGSize(width: detailWidth, height: 1080)) {
            PracticeScreenPage(state: PracticeScreenSamples.empty)
        },
        UISnapshotCase("practice-screen-expired", size: CGSize(width: detailWidth, height: 1080)) {
            PracticeScreenPage(state: PracticeScreenSamples.expired)
        },
        UISnapshotCase("practice-screen-needs-route", size: CGSize(width: detailWidth, height: 380)) {
            PracticeScreenPage(state: PracticeScreenSamples.availability(.needsRoute))
        },
        UISnapshotCase("practice-screen-graph-building", size: CGSize(width: detailWidth, height: 380)) {
            PracticeScreenPage(state: PracticeScreenSamples.availability(.graphNotReady(message: LearningSampleData.graphStatusBuilding.message ?? "")))
        },
        UISnapshotCase("practice-screen-connecting", size: CGSize(width: detailWidth, height: 380)) {
            PracticeScreenPage(state: PracticeScreenSamples.availability(.connecting))
        },
        UISnapshotCase("practice-screen-not-built", size: CGSize(width: detailWidth, height: 380)) {
            PracticeScreenPage(state: PracticeScreenSamples.availability(.notBuilt))
        },
    ]
}

@MainActor
private enum PracticeScreenSamples {
    static var choosing: PracticeScreenState {
        var state = PracticeScreenState.sample
        state.attempt = nil
        state.filter = .ready
        return state
    }

    static var typedWithHintAndWrong: PracticeScreenState {
        var state = PracticeScreenState.sample
        var attempt = LearningSampleData.practiceAttemptExpression
        attempt.triesUsed = 1
        state.attempt = attempt
        state.feedback = AnswerFeedback(
            itemId: attempt.item.itemId,
            verdict: .incorrect,
            feedbackMarkdown: "Not quite. Check your method on this one.",
            chosenChoiceId: nil,
            misconception: MisconceptionNote(
                misconceptionId: "MIS.CALC.DIFF.POWER-RULE.CONSTANT",
                text: "Keeps the constant term when differentiating, so $+2$ stays as $+2$.",
                remediation: "A constant doesn't change as $x$ changes, so its derivative is $0$.",
                evidenceCount: 2
            ),
            solution: nil,
            recorded: true
        )
        state.draftLatex = "12x^2-5+2"
        state.drawsAnswerFieldAsStandIn = true
        state.filter = .learning
        return state
    }

    static var finishedChoice: PracticeScreenState {
        var state = PracticeScreenState.sample
        state.attempt = PracticeCardSamples.finishedChoiceAttempt
        state.feedback = LearningSampleData.feedbackCorrectWithSolution
        state.skillChange = PracticeCardSamples.masteryUp
        state.selectedChoiceID = "choice-sample-b"
        state.animatesMasteryChange = false
        state.filter = .learning
        return state
    }

    static var checking: PracticeScreenState {
        var state = typedWithHintAndWrong
        state.feedback = nil
        state.pendingAction = .submit
        return state
    }

    static var empty: PracticeScreenState {
        var state = choosing
        state.emptyReply = PracticeNextReply(attempt: nil, emptyReason: .noItems, message: nil)
        return state
    }

    static var expired: PracticeScreenState {
        var state = choosing
        state.errorMessage = "That attempt isn't open any more."
        state.attemptExpired = true
        return state
    }

    static func availability(_ availability: PracticeScreenState.Availability) -> PracticeScreenState {
        var state = PracticeScreenState.sample
        state.availability = availability
        return state
    }
}

// MARK: - Review Sessions

@MainActor
private func practiceReviewSnapshotCases() -> [UISnapshotCase] {
    let window = CGSize(width: 1040, height: 700)
    return [
        UISnapshotCase("practice-review-question", size: window) {
            reviewSession(PracticeReviewSamples.question)
        },
        UISnapshotCase("practice-review-answered", size: CGSize(width: 1040, height: 900)) {
            reviewSession(PracticeReviewSamples.answered)
        },
        UISnapshotCase("practice-review-summary", size: window) {
            reviewSession(PracticeReviewSamples.summary)
        },
        UISnapshotCase("practice-review-nothing-due", size: CGSize(width: 760, height: 520)) {
            reviewSession(ReviewSessionState(dueCount: 0, nextDueAt: "2026-11-15T08:00:00.000Z", isSampleData: true))
        },
        UISnapshotCase("practice-review-not-built", size: CGSize(width: 760, height: 520)) {
            reviewSession(ReviewSessionState(isNotBuilt: true, isSampleData: true))
        },
        // The first review_next failed (the helper was restarting): not "nothing to review".
        UISnapshotCase("practice-review-could-not-load", size: CGSize(width: 760, height: 520)) {
            reviewSession(ReviewSessionState(
                dueCount: 3,
                nextDueAt: "2026-11-13T08:00:00.000Z",
                firstReviewFailed: true,
                errorMessage: "Cognify's helper is restarting. Try again in a moment.",
                isSampleData: true
            ))
        },
    ]
}

@MainActor
private func reviewSession(_ state: ReviewSessionState) -> some View {
    // A Next action, as the app always passes, so the finished card shows its button.
    ReviewSessionContent(state: state, actions: ReviewSessionActions(card: PracticeCardActions(next: {})), scrolls: false, drawsAnswerFieldAsStandIn: true, fixedTime: 0.4)
}

@MainActor
private enum PracticeReviewSamples {
    static let earlierResult = ReviewSessionResult(attemptID: "attempt-sample-review-0", skillName: "Laws of indices", gradeLabel: "Class 8", verdict: .correct, rating: .easy, usedHints: false)

    static var question: ReviewSessionState {
        ReviewSessionState(
            attempt: LearningSampleData.reviewAttempt,
            dueCount: 3,
            nextDueAt: nil,
            results: [earlierResult],
            draftLatex: "x^2+3x-4=0",
            isSampleData: true
        )
    }

    static var answered: ReviewSessionState {
        let attempt = PracticeCardSamples.finishedReviewAttempt
        return ReviewSessionState(
            attempt: attempt,
            feedback: PracticeCardSamples.reviewCorrectFeedback,
            rating: .good,
            dueCount: 2,
            nextDueAt: "2026-11-14T08:00:00.000Z",
            results: [
                earlierResult,
                ReviewSessionResult(attemptID: attempt.attemptId, skillName: attempt.skill.name, gradeLabel: attempt.skill.gradeLabel, verdict: .correct, rating: .good, usedHints: false),
            ],
            draftLatex: "x^2+3x-4=0",
            isSampleData: true,
            animatesMasteryChange: false
        )
    }

    static var summary: ReviewSessionState {
        ReviewSessionState(
            dueCount: 0,
            nextDueAt: "2026-11-16T08:00:00.000Z",
            results: [
                earlierResult,
                ReviewSessionResult(attemptID: "r2", skillName: "Write a quadratic in standard form", gradeLabel: "Class 10", verdict: .correct, rating: .good, usedHints: false),
                ReviewSessionResult(attemptID: "r3", skillName: "Values at 30°, 45° and 60°", gradeLabel: "Class 10", verdict: .incorrect, rating: .again, usedHints: true),
            ],
            isSampleData: true
        )
    }
}
