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
//  Three modes (PracticeCardMode):
//  - practice: the default, and the tutor's card in Learn. Free practice
//    turns Example? off (it never calls Claude) and passes the hint ladder
//    (hints given so far, what the next one is, what a hint costs), the
//    worked solution once the attempt is over, and how mastery moved.
//  - placement: no hints, no example and no right or wrong (plan decision
//    5); "I don't know" is a full-size button with a line saying it's a real
//    answer here.
//  - review: practice's card for an FSRS review, with a Review tag.
//
//  The question, an mcq's choices, hints, worked steps and the feedback's
//  words are MathPromptView: native text with each formula drawn as real
//  maths (pictures of MathLive's drawing, from one shared hidden web view),
//  and the readable text (x² − 5x + 6, a/b) until the pictures are ready.
//  So the question sits above the maths field rather than inside its page,
//  and an mcq's choices are rows with an Answer or Check button. Snapshots
//  (`drawsAnswerFieldAsStandIn`) draw the readable text.
//
//  A worked example (the tutor's TutorItemPurpose.workedExample) has
//  nothing to answer: `isWorkedExample` drops the field, the choices and the
//  help buttons, and offers Next (Carry On) straight away.
//

import SwiftUI

/// What the card is for: free practice (and the tutor's card), the placement test, or a review.
enum PracticeCardMode: Equatable {
    case practice
    case placement
    case review
}

/// How a choice looks after a check.
enum PracticeChoiceMark: Equatable {
    /// The student picked it and it isn't right.
    case chosenWrong
    /// The right answer (shown once the attempt is over).
    case correct
}

/// A line under the answer in a meaning's colour, for what isn't a right or
/// wrong check: "That's fine" after I don't know, "Got it." in the placement
/// test, "Nothing was recorded".
struct PracticeCardNote: Equatable {
    var meaning: CognifyMeaning
    /// Markdown with $…$ maths, one or two lines.
    var text: String
}

/// How the skill's mastery moved with the last answer (the bridge's SkillStateChange, in words).
struct PracticeMasteryChange: Equatable {
    var skillName: String
    var probabilityBefore: Double
    var probabilityAfter: Double
    /// "Now learning", "Back to learning"; nil says nothing about the status.
    var statusText: String?
    var becameMastered: Bool
}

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

    // Added for free practice, placement and reviews; the defaults draw the card as before.

    var mode: PracticeCardMode = .practice
    /// An mcq's choices in display order: drawn instead of the maths field.
    var choices: [PresentedChoice]?
    var selectedChoiceID: String?
    /// After a check: the chosen wrong choice, and the right one once the attempt is over.
    var choiceMarks: [String: PracticeChoiceMark] = [:]
    /// Number keys 1–4 pick a choice. Only where nothing else on screen takes typing (the full-window flows).
    var choiceKeysEnabled = false
    /// What kind of answer to give ("A number. A fraction like 3/4 is fine."), under the answer.
    var answerFormatHint: String?
    /// Example? is offered with Hint (free practice turns it off: it never calls Claude).
    var offersExample = true
    /// The hint ladder's rungs given so far, lowest first.
    var hintsGiven: [ItemHint] = []
    /// The Hint button's words for the next rung ("Next hint", "Worked solution"); nil keeps "Hint".
    var nextHintButtonTitle: String?
    /// False once the ladder's top rung is given: Hint stays, disabled.
    var hasMoreHints = true
    /// What a hint costs, shown once one is given ("this one counts as practice, not as done on your own").
    var hintCostNote: String?
    /// The Hint button's tooltip before any hint, saying the same.
    var hintHelpText = "A hint, one step at a time"
    var note: PracticeCardNote?
    /// The slip the wrong answer looks like, and how to fix it.
    var misconception: MisconceptionNote?
    /// The worked solution, once the attempt is over.
    var solution: ItemSolution?
    var masteryChange: PracticeMasteryChange?
    /// "1 try left", after a wrong first try.
    var triesLeftText: String?
    var nextButtonTitle = "Next"
    /// Snapshots: draw the mastery number at its new value at once.
    var animatesMasteryChange = true
    /// The card shows sample data (LearningController.sample): the Sample badge.
    var showsSampleBadge = false
    /// A worked example to read (the tutor's TutorItemPurpose.workedExample):
    /// the question and its worked steps with no field, choices or help, and
    /// Next straight away.
    var isWorkedExample = false
    /// Said instead of Hint when help is off (`offersHelp` false): what kind of problem this is.
    var noHelpNote = "On your own: no hints on this one"

    var hasChoices: Bool { !(choices ?? []).isEmpty }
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
    /// A choice was picked (not yet sent).
    var selectChoice: (String) -> Void = { _ in }
    /// Answer or Check with the picked choice.
    var submitChoice: (String) -> Void = { _ in }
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
    /// How the maths is drawn. Nil: as maths in the app, as readable text
    /// with the field's stand-in (snapshots can't wait for the pictures). A
    /// snapshot that drew the pictures beforehand passes `.pictures`.
    var mathDrawing: MathPromptDrawing?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                header
                if state.isWorkedExample {
                    prompt
                    workedExampleNote
                } else if state.hasChoices {
                    prompt
                    PracticeChoiceList(state: state, actions: actions)
                } else {
                    VStack(alignment: .leading, spacing: 10) {
                        prompt
                        answerField
                    }
                }
                if let answerFormatHint = state.answerFormatHint, !state.isFinished, state.feedback == nil, !state.isWorkedExample {
                    MathPromptView(markdown: answerFormatHint, style: .meta)
                        .foregroundStyle(Palette.tertiaryText)
                }
                if !state.hintsGiven.isEmpty, state.mode != .placement {
                    PracticeHintList(hints: state.hintsGiven)
                        .transition(panelTransition)
                }
                if state.isChecking {
                    checkingLine
                } else if let feedback = state.feedback, state.mode != .placement {
                    PracticeFeedbackPanel(feedback: feedback)
                        .transition(panelTransition)
                }
                if let note = state.note, !state.isChecking {
                    PracticeMeaningPanel(meaning: note.meaning, text: note.text)
                        .transition(panelTransition)
                }
                if let triesLeftText = state.triesLeftText, !state.isChecking {
                    Text(triesLeftText)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.secondaryText)
                }
                if let misconception = state.misconception, !misconception.text.isEmpty, state.mode != .placement {
                    PracticeMisconceptionPanel(misconception: misconception)
                        .transition(panelTransition)
                }
                if state.isFinished, let solution = state.solution, state.mode != .placement {
                    PracticeSolutionPanel(solution: solution, choices: state.choices)
                        .transition(panelTransition)
                }
                if let masteryChange = state.masteryChange, state.mode != .placement {
                    PracticeMasteryChangeRow(change: masteryChange, animatesOnAppear: state.animatesMasteryChange)
                        .transition(panelTransition)
                }
                buttons
                if let hintCostNote = state.hintCostNote, !state.hintsGiven.isEmpty, !state.isFinished, state.mode != .placement {
                    Label {
                        Text(hintCostNote)
                    } icon: {
                        Image(systemName: CognifyMeaning.almost.symbolName)
                            .foregroundStyle(Palette.almost)
                    }
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            .animation(panelAnimation, value: state.feedback)
            .animation(panelAnimation, value: state.isChecking)
            .animation(panelAnimation, value: state.hintsGiven)
            .animation(panelAnimation, value: state.isFinished)
            .animation(panelAnimation, value: state.note)
        }
        // Snapshots can't wait for the maths's pictures: they read the text.
        .environment(\.mathPromptDrawing, mathDrawing ?? (drawsAnswerFieldAsStandIn ? .readableText : .pictures))
    }

    /// Feedback slides in from above; under Reduce Motion it only fades.
    private var panelTransition: AnyTransition {
        reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top))
    }

    private var panelAnimation: Animation {
        .easeOut(duration: reduceMotion ? 0.12 : 0.18)
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            OverlineLabel(state.skillName)
                .lineLimit(1)
            // The Review tag, unless the detail already says it ("Review 1 of 3").
            if state.mode == .review, !(state.detail ?? "").localizedCaseInsensitiveContains("review") {
                Text("Review")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Palette.info)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(CognifyMeaning.info.tint()))
                    .accessibilityLabel("A review")
            }
            Spacer(minLength: 8)
            if let detail = state.detail {
                Text(detail)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
            if state.showsSampleBadge { SampleBadge() }
        }
    }

    private var fieldConfiguration: MathAnswerFieldConfiguration {
        MathAnswerFieldConfiguration(
            questionID: state.questionID,
            // The question is drawn above the field (MathPromptView), so it shows before the field's page has loaded.
            promptMarkdown: nil,
            draftLatex: state.draftLatex,
            isDisabled: state.isChecking || state.isFinished,
            // The placement test shows no right or wrong, not even as the field's tint.
            feedback: state.mode == .placement ? nil : state.feedback,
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

    /// The question, with its maths drawn as maths.
    private var prompt: some View {
        MathPromptView(markdown: state.promptMarkdown, style: .question)
            .foregroundStyle(Palette.primaryText)
    }

    /// Under a worked example: it's there to read, and one like it follows.
    private var workedExampleNote: some View {
        Label("A worked example: read it through, then you'll try one like it.", systemImage: "text.book.closed")
            .font(CognifyDesign.Typography.meta.weight(.regular))
            .foregroundStyle(Palette.tertiaryText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var checkingLine: some View {
        HStack(spacing: 8) {
            ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
            Text(state.mode == .placement ? "Saving your answer…" : "Checking…")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.mode == .placement ? "Saving your answer" : "Checking your answer")
    }

    @ViewBuilder
    private var buttons: some View {
        if state.isWorkedExample {
            workedExampleButtons
        } else if state.mode == .placement {
            placementButtons
        } else {
            practiceButtons
        }
    }

    /// Nothing to answer: only Next (Carry On), the default action.
    private var workedExampleButtons: some View {
        HStack(spacing: 8) {
            Spacer(minLength: 0)
            if let next = actions.next {
                Button(action: next) {
                    Label(state.nextButtonTitle, systemImage: "arrow.right")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                .keyboardShortcut(.defaultAction)
                .help("Carry on to a problem like it")
            }
        }
        .disabled(state.isChecking)
    }

    private var practiceButtons: some View {
        HStack(spacing: 8) {
            if !state.isFinished {
                if state.offersHelp {
                    Button(action: actions.askForHint) {
                        Label(state.nextHintButtonTitle ?? "Hint", systemImage: "lightbulb")
                    }
                    .disabled(!state.hasMoreHints)
                    .help(state.hasMoreHints ? state.hintHelpText : "That's every hint for this one")
                    .accessibilityHint(state.hasMoreHints ? state.hintHelpText : "No more hints")
                    if state.offersExample {
                        Button(action: actions.askForExample) {
                            Label("Example?", systemImage: "text.book.closed")
                        }
                        .help("A worked example like this one")
                    }
                }
                Button(action: actions.dontKnow) {
                    Label("I don't know", systemImage: "questionmark.bubble")
                }
                .help("See how it's done, then try one like it")
                if !state.offersHelp {
                    Text(state.noHelpNote)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if !state.isFinished, state.hasChoices {
                choiceSubmitButton(title: "Check")
            }
            if state.isFinished, let next = actions.next {
                Button(action: next) {
                    Label(state.nextButtonTitle, systemImage: "arrow.right")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                .keyboardShortcut(.defaultAction)
            }
        }
        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
        .disabled(state.isChecking)
    }

    /// I don't know as a real button with a line saying why it's welcome (a guess would mislead the test).
    private var placementButtons: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Button(action: actions.dontKnow) {
                    Label("I don't know", systemImage: "questionmark.bubble")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .help("Skip it honestly: that helps the test find where to start")
                .accessibilityHint("Counts as not known yet, which helps the test find your level")
                Spacer(minLength: 0)
                if state.hasChoices {
                    choiceSubmitButton(title: "Answer", isSmall: false)
                }
            }
            Text("Not sure? I don't know is a real answer here: a guess makes your starting point less accurate.")
                .font(CognifyDesign.Typography.meta.weight(.regular))
                .foregroundStyle(Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .disabled(state.isChecking || state.isFinished)
    }

    /// Sends the picked choice (Return). Disabled until one is picked, and on a choice already marked wrong.
    private func choiceSubmitButton(title: String, isSmall: Bool = true) -> some View {
        let selectedChoiceID = state.selectedChoiceID
        let canSubmit = selectedChoiceID != nil
            && state.choiceMarks[selectedChoiceID ?? ""] == nil
            && !state.isChecking
        return Button {
            if let selectedChoiceID { actions.submitChoice(selectedChoiceID) }
        } label: {
            Text(title)
        }
        .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: isSmall))
        .disabled(!canSubmit)
        .keyboardShortcut(canSubmit ? .defaultAction : nil)
        .accessibilityHint(canSubmit ? "Sends the choice you picked" : "Pick a choice first")
    }
}

// MARK: - Choices

/// An mcq's choices as rows: a letter, the choice's maths drawn as maths,
/// and after a check a mark (the wrong pick in soft red, the right answer in Mint).
private struct PracticeChoiceList: View {
    let state: PracticeCardState
    let actions: PracticeCardActions

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array((state.choices ?? []).enumerated()), id: \.element.choiceId) { index, choice in
                row(choice, index: index)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Choices")
    }

    private func row(_ choice: PresentedChoice, index: Int) -> some View {
        let letter = PracticeCardText.choiceLetter(index)
        let isSelected = state.selectedChoiceID == choice.choiceId
        let mark = state.choiceMarks[choice.choiceId]
        let spokenChoice = MathPromptView.spokenText(forLatex: choice.latex, style: .choice)
        let isLocked = state.isChecking || state.isFinished || mark == .chosenWrong
        let rowShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return Button {
            if !isLocked { actions.selectChoice(choice.choiceId) }
        } label: {
            HStack(spacing: 10) {
                Text(letter)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(isSelected && mark == nil ? Palette.textOnAccent : Palette.secondaryText)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(isSelected && mark == nil ? Palette.accent : Color.white.opacity(0.07)))
                MathPromptView(latex: choice.latex, style: .choice)
                    .foregroundStyle(mark == .chosenWrong ? Palette.secondaryText : Palette.primaryText)
                if let mark {
                    let meaning: CognifyMeaning = mark == .correct ? .correct : .wrong
                    Image(systemName: meaning.symbolName)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(meaning.color)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(minHeight: 40)
            .background(rowShape.fill(fill(isSelected: isSelected, mark: mark)))
            .overlay(rowShape.strokeBorder(rim(isSelected: isSelected, mark: mark), lineWidth: 1))
            .contentShape(rowShape)
        }
        .buttonStyle(.plain)
        // Not `.disabled`: that greys the whole row, and the right answer's
        // Mint mark must read clearly once the attempt is over.
        .allowsHitTesting(!isLocked)
        .modifier(PointingHandCursorUnlessLocked(isLocked: isLocked))
        .keyboardShortcut(state.choiceKeysEnabled && index < 9 && !isLocked ? KeyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: []) : nil)
        .accessibilityLabel("Choice \(letter): \(spokenChoice)")
        .accessibilityValue(accessibilityValue(mark: mark))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .help(state.choiceKeysEnabled && index < 9 ? "Choice \(letter) (press \(index + 1))" : "Choice \(letter)")
    }

    /// The pointing hand only on rows that can still be picked.
    private struct PointingHandCursorUnlessLocked: ViewModifier {
        let isLocked: Bool

        func body(content: Content) -> some View {
            if isLocked { content } else { content.pointingHandCursorOnHover() }
        }
    }

    private func fill(isSelected: Bool, mark: PracticeChoiceMark?) -> Color {
        switch mark {
        case .correct: CognifyMeaning.correct.tint(opacity: 0.12)
        case .chosenWrong: CognifyMeaning.wrong.tint(opacity: 0.1)
        case nil: isSelected ? Palette.selectedFill : Palette.surface1
        }
    }

    private func rim(isSelected: Bool, mark: PracticeChoiceMark?) -> Color {
        switch mark {
        case .correct: CognifyMeaning.correct.rim
        case .chosenWrong: CognifyMeaning.wrong.rim
        case nil: isSelected ? Palette.selectedRim : Palette.strongHairline
        }
    }

    private func accessibilityValue(mark: PracticeChoiceMark?) -> String {
        switch mark {
        case .correct: "The right answer"
        case .chosenWrong: "Your answer, not right"
        case nil: ""
        }
    }
}

// MARK: - Hints, Notes, Solution, Mastery

/// The hint ladder's rungs given so far, each on an Amber wash (Amber means a hint).
private struct PracticeHintList: View {
    let hints: [ItemHint]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(hints) { hint in
                VStack(alignment: .leading, spacing: 5) {
                    Label {
                        Text("Hint \(hint.level) · \(hint.title)")
                    } icon: {
                        Image(systemName: CognifyMeaning.almost.symbolName)
                            .foregroundStyle(CognifyDesign.Palette.almost)
                    }
                    .font(CognifyDesign.Typography.meta.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    MathPromptView(markdown: hint.markdown, style: .body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .meaningBackground(.almost, in: RoundedRectangle(cornerRadius: 10, style: .continuous), opacity: 0.08)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Hint \(hint.level), \(hint.title): \(MathPromptView.spokenText(forMarkdown: hint.markdown, style: .body))")
            }
        }
    }
}

/// A meaning's symbol and words on its tint: the feedback panel's look, for any line.
struct PracticeMeaningPanel: View {
    let meaning: CognifyMeaning
    /// Markdown with $…$ maths (drawn as maths).
    let text: String

    var body: some View {
        let spokenText = MathPromptView.spokenText(forMarkdown: text, style: .body)
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: meaning.symbolName)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(meaning.color)
            MathPromptView(markdown: text, style: .body)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .meaningBackground(meaning, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(meaning == .info ? spokenText : "\(meaning.accessibilityName): \(spokenText)")
    }
}

/// The slip a wrong answer looks like, and what to do instead (plan §5 rule
/// 17: where the error is and what to do next; rule 19: the strategy, never the student).
private struct PracticeMisconceptionPanel: View {
    let misconception: MisconceptionNote

    /// The second question it shows on makes it the student's pattern, not just a common one.
    private var title: String {
        guard let count = misconception.evidenceCount, count >= 2 else { return "A common mix-up" }
        return "A mix-up that keeps coming back · \(count) questions"
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: CognifyMeaning.info.symbolName)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.info)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(CognifyDesign.Typography.meta.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                MathPromptView(markdown: misconception.text, style: .body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                if !misconception.remediation.isEmpty {
                    MathPromptView(markdown: "Try this: \(misconception.remediation)", style: .body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .meaningBackground(.info, in: RoundedRectangle(cornerRadius: 10, style: .continuous), opacity: 0.1)
        .accessibilityElement(children: .combine)
    }
}

/// The worked solution after the attempt: numbered steps and the answer.
private struct PracticeSolutionPanel: View {
    let solution: ItemSolution
    let choices: [PresentedChoice]?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            OverlineLabel("Worked solution")
            ForEach(Array(solution.stepsMarkdown.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("\(index + 1)")
                        .font(CognifyDesign.Typography.metric(size: 12))
                        .foregroundStyle(Palette.tertiaryText)
                        .frame(minWidth: 14, alignment: .trailing)
                    MathPromptView(markdown: step, style: .step)
                        .foregroundStyle(Palette.primaryText)
                }
            }
            if let answerMarkdown {
                MathPromptView(markdown: answerMarkdown, style: .body)
                    .foregroundStyle(Palette.primaryText)
                    .padding(.top, 2)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Palette.surface1))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.hairline, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    /// "**Answer:** $x = 6$", the answer drawn as maths.
    private var answerMarkdown: String? {
        if let answerLatex = solution.answerLatex?.trimmingCharacters(in: .whitespacesAndNewlines), !answerLatex.isEmpty {
            return "**Answer:** $\(answerLatex)$"
        }
        if let correctChoiceID = solution.correctChoiceId, let index = choices?.firstIndex(where: { $0.choiceId == correctChoiceID }) {
            return "**Answer:** \(PracticeCardText.choiceLetter(index))"
        }
        return nil
    }
}

/// "Mastery 62% → 71%": the new number counts up from the old one (`.numericText`).
private struct PracticeMasteryChangeRow: View {
    let change: PracticeMasteryChange
    let animatesOnAppear: Bool

    @State private var shownProbability: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private typealias Palette = CognifyDesign.Palette

    init(change: PracticeMasteryChange, animatesOnAppear: Bool) {
        self.change = change
        self.animatesOnAppear = animatesOnAppear
        _shownProbability = State(initialValue: animatesOnAppear ? change.probabilityBefore : change.probabilityAfter)
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: change.probabilityAfter >= change.probabilityBefore ? "arrow.up.right" : "arrow.down.right")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Palette.tertiaryText)
            VStack(alignment: .leading, spacing: 2) {
                // The card's overline already names the skill.
                Text("Your mastery")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                if let statusText = change.statusText {
                    Text(statusText)
                        .font(CognifyDesign.Typography.meta.weight(.regular))
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
            Spacer(minLength: 8)
            Text(PracticeCardText.percent(change.probabilityBefore))
                .font(CognifyDesign.Typography.metric(size: 13))
                .foregroundStyle(Palette.tertiaryText)
            Image(systemName: "arrow.right")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Palette.tertiaryText)
            Text(PracticeCardText.percent(shownProbability))
                .font(CognifyDesign.Typography.inlineMetric)
                .foregroundStyle(Palette.primaryText)
                .contentTransition(.numericText(value: shownProbability))
            if change.becameMastered {
                MeaningLabel(.correct, "Mastered")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Palette.surface1))
        .onAppear { settle(on: change.probabilityAfter) }
        .onChange(of: change) { _, newChange in settle(on: newChange.probabilityAfter) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Mastery of \(change.skillName)")
        .accessibilityValue("\(PracticeCardText.percent(change.probabilityBefore)) to \(PracticeCardText.percent(change.probabilityAfter))\(change.becameMastered ? ", mastered" : "")")
    }

    private func settle(on probability: Double) {
        guard shownProbability != probability else { return }
        if reduceMotion {
            shownProbability = probability
        } else {
            withAnimation(CognifyDesign.Motion.numberChange) { shownProbability = probability }
        }
    }
}

// MARK: - Feedback

/// What the check said: the meaning's symbol and the words on its tint
/// (Mint right, Amber almost, soft red wrong; never a full-screen flash),
/// the words' maths drawn as maths (MathPromptView).
struct PracticeFeedbackPanel: View {
    let feedback: MathAnswerFeedback

    var body: some View {
        PracticeMeaningPanel(meaning: feedback.result.meaning, text: feedback.text)
    }
}

/// Small text helpers the card's parts share.
enum PracticeCardText {
    /// Bold, italics and code; feedback is a line or two, never blocks.
    static func inlineMarkdown(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }

    /// A, B, C… for a choice's place in the list.
    static func choiceLetter(_ index: Int) -> String {
        guard index >= 0, index < 26 else { return "\(index + 1)" }
        return String(UnicodeScalar(UInt8(65 + index)))
    }

    /// 0.62 → "62%".
    static func percent(_ share: Double) -> String {
        share.formatted(.percent.precision(.fractionLength(0)))
    }
}
