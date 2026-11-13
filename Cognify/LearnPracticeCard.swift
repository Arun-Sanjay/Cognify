//
//  LearnPracticeCard.swift
//  Cognify
//
//  The tutor's practice card: the open problem of a tutor session (plan
//  §6.4, "[[practice:item-id]] puts an item card on screen"). The bridge
//  sends it as practice_item, the coordinator holds it until the voice
//  reaches it, and LearningController keeps it as `tutorCard`. It's drawn at
//  the end of the tutor chat's conversation: in the window (Learn, or the
//  chat itself) and, smaller, in the expanded island.
//
//  It is the Practice screen's card (PracticeCardView, with the maths answer
//  field, or an mcq's choices), wired to the tutor instead of free practice:
//    Check (Return)   submit_answer, graded by code; the grade comes back as
//                     answer_graded (LearningController.tutorFeedback)
//    Hint, Example?   tutor_help hint / example (the tutor answers in the chat)
//    I don't know     tutor_dont_know
//    Carry On         once the problem is done: tutor_continue
//  Under the card: "Show me the answer" once the tutor allows it, and a
//  reminder that saying the answer works too (an ordinary voice turn).
//
//  The window's card and the island's are two views of the same problem, so
//  what's typed or picked, and whether it's being checked, lives in one
//  place (`TutorPracticeCardDrafts`): moving from the island to the window
//  keeps the answer.
//
//    ╭──────────────────────────────────────────────╮
//    │ SIMPLIFY SURDS                Guided · 3 of 5 │
//    │ Simplify √72.                                 │
//    │ So far: 1. 72 = 36 × 2                         │
//    │ [ answer field                              ] │
//    │ (Hint) (Example?) (I don't know)              │
//    ╰──────────────────────────────────────────────╯
//    🎙 Or say your answer: hold fn and talk.   (Show me the answer)
//

import SwiftUI

/// Where the card is drawn: its width and how much it says around it.
enum TutorPracticeCardStyle: Equatable {
    /// The window (Learn, or the chat): a readable column.
    case window
    /// The expanded island's conversation: the pane's width, fewer words around it.
    case island

    var maximumWidth: CGFloat {
        switch self {
        case .window: 600
        case .island: .infinity
        }
    }
}

/// What the student asked the tutor's card for. Every callback runs on the main actor.
struct TutorPracticeCardActions {
    var answerChanged: (MathAnswerValue) -> Void = { _ in }
    /// Return or Check with a whole answer.
    var submit: (MathAnswerValue) -> Void = { _ in }
    /// An mcq's choice was picked (not sent yet).
    var selectChoice: (String) -> Void = { _ in }
    /// Check with the picked choice, by its stable id.
    var choose: (String) -> Void = { _ in }
    var askForHint: () -> Void = {}
    var askForExample: () -> Void = {}
    var dontKnow: () -> Void = {}
    /// Offered only once the tutor allows it (plan §5: after an attempt and two hints).
    var showAnswer: () -> Void = {}
    /// The problem is done: carry the session on.
    var carryOn: () -> Void = {}
    var answerFocusChanged: (Bool) -> Void = { _ in }
}

/// The tutor's card as a pure view of plain values (what snapshots draw).
struct TutorPracticeCardPanel: View {
    let card: TutorPracticeCard
    /// The last grade of this card's problem (nil before any).
    var feedback: AnswerFeedback?
    /// Which check of this problem the feedback answers (MathAnswerFeedback.checkNumber).
    var checkNumber = 1
    var draftLatex = ""
    /// An mcq's picked choice, not yet sent.
    var selectedChoiceID: String?
    var isChecking = false
    var mayRevealAnswer = false
    var style: TutorPracticeCardStyle = .window
    /// The talk key as hints name it ("fn", "Right Option").
    var pushToTalkKeyName = "fn"
    var actions = TutorPracticeCardActions()
    /// Snapshots only: the answer field as a flat stand-in (a WKWebView can't be drawn offscreen).
    var drawsAnswerFieldAsStandIn = false
    var standInIsFocused = false
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette
    private typealias Presentation = TutorPracticeCardPresentation

    private var isFinished: Bool { Presentation.isFinished(card: card, feedback: feedback) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            PracticeCardView(
                state: Presentation.cardState(
                    for: card,
                    feedback: feedback,
                    checkNumber: checkNumber,
                    draftLatex: draftLatex,
                    selectedChoiceID: selectedChoiceID,
                    isChecking: isChecking
                ),
                actions: PracticeCardActions(
                    answerChanged: actions.answerChanged,
                    submit: actions.submit,
                    askForHint: actions.askForHint,
                    askForExample: actions.askForExample,
                    dontKnow: actions.dontKnow,
                    next: actions.carryOn,
                    answerFocusChanged: actions.answerFocusChanged,
                    selectChoice: actions.selectChoice,
                    submitChoice: actions.choose
                ),
                drawsAnswerFieldAsStandIn: drawsAnswerFieldAsStandIn,
                standInIsFocused: standInIsFocused,
                fixedTime: fixedTime
            )
            if !isFinished {
                footer
                    .padding(.horizontal, 4)
            }
        }
        .frame(maxWidth: style.maximumWidth, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Practice problem, \(card.skillName)")
    }

    /// Saying it works too; and the answer, once the tutor allows it. Side
    /// by side when they fit, the button under the words when not.
    private var footer: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                voiceLine
                Spacer(minLength: 8)
                showAnswerButton
            }
            VStack(alignment: .leading, spacing: 8) {
                voiceLine
                showAnswerButton
            }
        }
    }

    private var voiceLine: some View {
        Label(style == .island ? "Or say it: hold \(pushToTalkKeyName)." : "Or say your answer: hold \(pushToTalkKeyName) and talk.", systemImage: "mic")
            .font(CognifyDesign.Typography.meta)
            .foregroundStyle(Palette.tertiaryText)
            .lineLimit(1)
            .fixedSize()
    }

    @ViewBuilder
    private var showAnswerButton: some View {
        if mayRevealAnswer {
            Button(action: actions.showAnswer) {
                Label("Show me the answer", systemImage: "eye")
            }
            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            .disabled(isChecking)
            .help("See it worked through; a problem like it follows")
            .fixedSize()
        }
    }
}

// MARK: - From the tutor's card to the practice card

/// How a TutorPracticeCard reads on the practice card. Plain functions, so the
/// window's card, the island's and the snapshots say the same.
enum TutorPracticeCardPresentation {
    /// Everything the practice card shows for the tutor's problem.
    static func cardState(
        for card: TutorPracticeCard,
        feedback: AnswerFeedback?,
        checkNumber: Int,
        draftLatex: String,
        selectedChoiceID: String?,
        isChecking: Bool
    ) -> PracticeCardState {
        let isFinished = isFinished(card: card, feedback: feedback)
        let choices = card.item.choices.flatMap { $0.isEmpty ? nil : $0 }
        var state = PracticeCardState(
            skillName: card.skillName,
            detail: detail(for: card),
            questionID: card.itemId,
            promptMarkdown: promptMarkdown(for: card),
            draftLatex: draftLatex,
            feedback: feedback.flatMap { fieldFeedback(from: $0, checkNumber: checkNumber) },
            isChecking: isChecking,
            isFinished: isFinished,
            offersHelp: card.offersHelp
        )
        state.choices = choices
        state.selectedChoiceID = selectedChoiceID ?? feedback?.chosenChoiceId
        state.choiceMarks = choiceMarks(feedback: feedback, isFinished: isFinished)
        let formatHint = card.item.answerFormat.hint.trimmingCharacters(in: .whitespacesAndNewlines)
        state.answerFormatHint = choices == nil && !formatHint.isEmpty ? formatHint : nil
        state.note = feedback.flatMap(note(from:))
        state.misconception = feedback?.verdict == .incorrect ? feedback?.misconception : nil
        state.solution = isFinished ? feedback?.solution : nil
        state.nextButtonTitle = "Carry On"
        // Nothing to answer: no field, choices or help, and Carry On straight away.
        state.isWorkedExample = card.purpose == .workedExample
        return state
    }

    /// Beside the skill: what the problem is for, and where it sits ("Guided · 3 of 5").
    static func detail(for card: TutorPracticeCard) -> String? {
        let parts = [purposeTitle(card.purpose), card.detail].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func purposeTitle(_ purpose: TutorItemPurpose) -> String? {
        switch purpose {
        case .quickWin: "Warm-up"
        case .review: "Review"
        case .workedExample: "Worked example"
        case .guided: "Guided"
        case .independentCheck, .noHelpCheck: "On your own"
        case .yourTurn: "Your turn"
        case .probe: "Building block"
        case .retrieval: "Quick recall"
        case .unrecognized: nil
        }
    }

    /// The question, then the steps already worked (guided practice fades
    /// them, and the student does the rest; a worked example shows them all).
    static func promptMarkdown(for card: TutorPracticeCard) -> String {
        guard !card.shownStepsMarkdown.isEmpty else { return card.item.promptMarkdown }
        let numberedSteps = card.shownStepsMarkdown.enumerated().map { stepIndex, stepMarkdown in
            "\(stepIndex + 1). \(stepMarkdown)"
        }
        let heading = card.purpose == .workedExample ? "Worked through:" : "So far:"
        // A numbered line straight after a paragraph's line starts the list (promptMarkup.ts).
        return card.item.promptMarkdown + "\n\n**\(heading)**\n" + numberedSteps.joined(separator: "\n")
    }

    /// The problem is over: answered right, worked through (the solution is
    /// only sent then), or a worked example, which has nothing to answer.
    static func isFinished(card: TutorPracticeCard, feedback: AnswerFeedback?) -> Bool {
        if card.purpose == .workedExample { return true }
        guard let feedback else { return false }
        return feedback.verdict == .correct || feedback.solution != nil
    }

    /// A right or wrong check, in the field's colours (Mint, soft red). Anything else is a note.
    static func fieldFeedback(from feedback: AnswerFeedback, checkNumber: Int) -> MathAnswerFeedback? {
        let text = feedback.feedbackMarkdown.trimmingCharacters(in: .whitespacesAndNewlines)
        switch feedback.verdict {
        case .correct: return MathAnswerFeedback(result: .correct, text: text, checkNumber: checkNumber)
        case .incorrect: return MathAnswerFeedback(result: .wrong, text: text, checkNumber: checkNumber)
        case .dontKnow, .unreadable, .cannotGrade, .unrecognized: return nil
        }
    }

    /// What isn't a verdict, in Amber (the colour of help): I don't know, an
    /// answer that couldn't be read (nothing was recorded; fix it and check
    /// again), or one that can't be graded by code.
    static func note(from feedback: AnswerFeedback) -> PracticeCardNote? {
        let text = feedback.feedbackMarkdown.trimmingCharacters(in: .whitespacesAndNewlines)
        switch feedback.verdict {
        case .correct, .incorrect: return nil
        case .dontKnow: return PracticeCardNote(meaning: .almost, text: text.isEmpty ? "That's fine: here's how it goes." : text)
        case .unreadable: return PracticeCardNote(meaning: .almost, text: text.isEmpty ? "That answer couldn't be read. Nothing was recorded; fix it and check again." : text)
        case .cannotGrade, .unrecognized: return text.isEmpty ? nil : PracticeCardNote(meaning: .info, text: text)
        }
    }

    /// After a check: the wrong pick, and the right answer once the problem is over.
    static func choiceMarks(feedback: AnswerFeedback?, isFinished: Bool) -> [String: PracticeChoiceMark] {
        guard let feedback else { return [:] }
        var marks: [String: PracticeChoiceMark] = [:]
        if feedback.verdict == .incorrect, let chosenChoiceID = feedback.chosenChoiceId {
            marks[chosenChoiceID] = .chosenWrong
        }
        if feedback.verdict == .correct, let chosenChoiceID = feedback.chosenChoiceId {
            marks[chosenChoiceID] = .correct
        }
        if isFinished, let correctChoiceID = feedback.solution?.correctChoiceId {
            marks[correctChoiceID] = .correct
        }
        return marks
    }
}

// MARK: - The card's shared state

/// What the student has typed into the tutor's card and whether it's being
/// checked, shared by every view of the card (the window's and the island's
/// are two views of one problem). Only the problem on screen is kept.
@MainActor
@Observable
final class TutorPracticeCardDrafts {
    static let shared = TutorPracticeCardDrafts()

    /// The problem these belong to; a new one starts afresh.
    @ObservationIgnored private var itemID: String?
    /// Not observed: the field owns the answer while the student types, and
    /// this is only read when a card's field loads (a draft kept as it moves).
    @ObservationIgnored private var draftLatex = ""
    @ObservationIgnored private var firstShownAt: Date?
    /// An mcq's picked choice, not sent yet (observed: the window's and the island's cards both light it).
    private(set) var selectedChoiceID: String?
    /// Checks sent for this problem (each new grade is a later check).
    private(set) var checkCount = 0
    /// The answer is being checked: set when it's sent, until its grade (or the tutor's reply) is back.
    private var isAwaitingGrade = false
    @ObservationIgnored private var feedbackWhenSent: AnswerFeedback?

    private func switchTo(_ newItemID: String) {
        guard newItemID != itemID else { return }
        itemID = newItemID
        draftLatex = ""
        firstShownAt = Date()
        selectedChoiceID = nil
        checkCount = 0
        isAwaitingGrade = false
        feedbackWhenSent = nil
    }

    /// A card for this problem is on screen (the time to answer counts from the first one).
    func noteShown(itemID shownItemID: String) {
        switchTo(shownItemID)
    }

    func draft(forItem shownItemID: String) -> String {
        shownItemID == itemID ? draftLatex : ""
    }

    func keepDraft(_ latex: String, forItem editedItemID: String) {
        switchTo(editedItemID)
        draftLatex = latex
    }

    func selectChoice(_ choiceID: String, forItem shownItemID: String) {
        switchTo(shownItemID)
        selectedChoiceID = choiceID
    }

    func selectedChoice(forItem shownItemID: String) -> String? {
        shownItemID == itemID ? selectedChoiceID : nil
    }

    /// An answer went to the tutor. Returns how long the student took, from the card first showing.
    func noteAnswerSent(forItem answeredItemID: String, currentFeedback: AnswerFeedback?) -> Int? {
        switchTo(answeredItemID)
        checkCount += 1
        isAwaitingGrade = true
        feedbackWhenSent = currentFeedback
        return firstShownAt.map { Int(Date().timeIntervalSince($0) * 1000) }
    }

    /// "Checking…": an answer to this problem is out, and neither its grade nor the turn's reply is back.
    func isChecking(item shownItemID: String, isTurnInFlight: Bool, currentFeedback: AnswerFeedback?) -> Bool {
        shownItemID == itemID && isAwaitingGrade && isTurnInFlight && currentFeedback == feedbackWhenSent
    }
}

// MARK: - Connected card

/// The card on screen in a tutor chat: reads the tutor's card and its grade
/// from LearningController and sends the student's actions back as tutor turns.
struct TutorPracticeCardContainer: View {
    let learning: LearningController
    let card: TutorPracticeCard
    var style: TutorPracticeCardStyle = .window
    var pushToTalkKeyName = "fn"
    var onAnswerFieldFocusChange: (Bool) -> Void = { _ in }

    private var drafts: TutorPracticeCardDrafts { .shared }

    var body: some View {
        // A grade belongs to its own problem: a new card never shows the last one's.
        let feedback = learning.tutorFeedback.flatMap { $0.itemId == card.itemId ? $0 : nil }
        TutorPracticeCardPanel(
            card: card,
            feedback: feedback,
            checkNumber: max(drafts.checkCount, 1),
            draftLatex: drafts.draft(forItem: card.itemId),
            selectedChoiceID: drafts.selectedChoice(forItem: card.itemId),
            isChecking: drafts.isChecking(item: card.itemId, isTurnInFlight: learning.isTutorTurnInFlight, currentFeedback: learning.tutorFeedback),
            mayRevealAnswer: learning.tutor?.mayRevealAnswer ?? false,
            style: style,
            pushToTalkKeyName: pushToTalkKeyName,
            actions: TutorPracticeCardActions(
                answerChanged: { value in drafts.keepDraft(value.latex, forItem: card.itemId) },
                submit: { value in send(.latex(value.latex)) },
                selectChoice: { choiceID in drafts.selectChoice(choiceID, forItem: card.itemId) },
                choose: { choiceID in send(.choice(choiceID: choiceID)) },
                askForHint: { runUnlessBusy { learning.askTutorForHelp(.hint) } },
                askForExample: { runUnlessBusy { learning.askTutorForHelp(.example) } },
                dontKnow: { runUnlessBusy { learning.tutorDontKnow() } },
                showAnswer: { runUnlessBusy { learning.askTutorForHelp(.answer) } },
                carryOn: { runUnlessBusy { learning.continueTutorSession() } },
                answerFocusChanged: onAnswerFieldFocusChange
            )
        )
        .onAppear { drafts.noteShown(itemID: card.itemId) }
        .onDisappear { onAnswerFieldFocusChange(false) }
    }

    /// One tutor action at a time: a second press while the first is on its
    /// way would race it to the bridge. (Once its reply is back, a press
    /// while Claude is still talking interrupts it, like any message.)
    private func runUnlessBusy(_ action: () -> Void) {
        guard !learning.isTutorTurnInFlight else { return }
        action()
    }

    private func send(_ answer: LearnerAnswer) {
        runUnlessBusy {
            let timeTakenMilliseconds = drafts.noteAnswerSent(forItem: card.itemId, currentFeedback: learning.tutorFeedback)
            learning.submitTutorAnswer(answer, timeTakenMilliseconds: timeTakenMilliseconds)
        }
    }
}
