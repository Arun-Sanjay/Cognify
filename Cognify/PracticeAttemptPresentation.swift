//
//  PracticeAttemptPresentation.swift
//  Cognify
//
//  How the bridge's learning values become what the practice card and the
//  practice screens show: an attempt (free practice or a review) and its
//  last grade as a PracticeCardState, a placement question in the card's
//  placement mode, a verdict in the meaning colours, and a skill's status in
//  words. Pure functions of plain values, so PracticeView, ReviewSessionView,
//  PlacementTestView and the snapshots all draw the same card.
//
//  The rules it follows (docs/learning-protocol.md, decision 6): the worked
//  solution shows only once the attempt is over; any hint makes the attempt
//  aided (practice) or caps a review at Hard, and the card says so once one
//  is given; unreadable and cannot-grade answers were not recorded, and the
//  card says that too. Tries and hints are the attempt's own: a
//  prerequisite probe ("Quick check") has one try and no hints, a review one
//  try, and an unreadable answer doesn't use a try up, so nothing assumes two.
//

import SwiftUI

extension PracticeCardState {
    /// A free-practice or review attempt as the card shows it.
    /// - Parameters:
    ///   - feedback: the last check of this attempt (nil before the first).
    ///   - draftLatex: what the student had typed, put back if the card is drawn again.
    ///   - isChecking: an answer is on its way to the bridge.
    ///   - checksSent: answers sent for this attempt so far (PracticeSessionMemory),
    ///     which tells two checks with the same result apart: an unreadable
    ///     answer doesn't use up a try, so the tries used can't. Nil counts tries.
    static func forAttempt(
        _ attempt: LearningAttempt,
        feedback: AnswerFeedback?,
        skillChange: SkillStateChange?,
        draftLatex: String,
        selectedChoiceID: String?,
        isChecking: Bool,
        choiceKeysEnabled: Bool = false,
        focusesOnNewQuestion: Bool = true,
        checksSent: Int? = nil
    ) -> PracticeCardState {
        let item = attempt.item
        // Feedback for an earlier item (a stale reply) never shows on this one.
        let currentFeedback = feedback?.itemId == item.itemId ? feedback : nil
        let isReview = attempt.mode == .review
        var state = PracticeCardState(
            skillName: attempt.skill.name,
            // A review's place in the queue is the review session's title, so the card gives the class.
            detail: isReview ? attempt.skill.gradeLabel : (attempt.detail ?? attempt.skill.gradeLabel),
            questionID: attempt.attemptId,
            promptMarkdown: item.promptMarkdown,
            draftLatex: draftLatex,
            feedback: currentFeedback.flatMap { PracticeVerdictPresentation.fieldFeedback(for: $0, checkNumber: checkNumber(attempt: attempt, checksSent: checksSent, isChecking: isChecking)) },
            isChecking: isChecking,
            isFinished: attempt.finished,
            // Hint shows while the attempt has hints to give or has given some (then disabled at the top rung).
            offersHelp: attempt.nextHintLevel != nil || !attempt.hintsGiven.isEmpty,
            focusesOnNewQuestion: focusesOnNewQuestion
        )
        state.noHelpNote = PracticeHintPresentation.noHelpNote(maximumTries: attempt.maximumTries)
        state.mode = isReview ? .review : .practice
        state.choices = item.isMultipleChoice ? item.choices : nil
        state.selectedChoiceID = selectedChoiceID
        state.choiceMarks = PracticeVerdictPresentation.choiceMarks(feedback: currentFeedback, isFinished: attempt.finished)
        state.choiceKeysEnabled = choiceKeysEnabled
        state.answerFormatHint = item.isMultipleChoice ? nil : item.answerFormat.hint
        // Free practice never calls Claude, so there's no worked example to ask for: the ladder's top rung is the solution.
        state.offersExample = false
        state.hintsGiven = attempt.hintsGiven
        state.hasMoreHints = attempt.nextHintLevel != nil
        state.nextHintButtonTitle = attempt.nextHintLevel.map { PracticeHintPresentation.buttonTitle(forLevel: $0, hintsGivenCount: attempt.hintsGiven.count) }
        state.hintHelpText = isReview ? PracticeHintPresentation.reviewHelpText : PracticeHintPresentation.practiceHelpText
        state.hintCostNote = isReview ? PracticeHintPresentation.reviewCostNote : PracticeHintPresentation.practiceCostNote
        state.note = currentFeedback.flatMap(PracticeVerdictPresentation.note(for:))
        state.misconception = attempt.finished || currentFeedback?.verdict == .incorrect ? currentFeedback?.misconception : nil
        state.solution = attempt.finished ? currentFeedback?.solution : nil
        state.masteryChange = skillChange.flatMap { change in
            change.skillId == attempt.skill.skillId ? PracticeVerdictPresentation.masteryChange(change, skillName: attempt.skill.name) : nil
        }
        if !attempt.finished, attempt.triesUsed > 0, currentFeedback?.verdict == .incorrect {
            let triesLeft = attempt.maximumTries - attempt.triesUsed
            if triesLeft > 0 { state.triesLeftText = triesLeft == 1 ? "1 try left" : "\(triesLeft) tries left" }
        }
        state.nextButtonTitle = isReview ? "Next review" : "Next question"
        return state
    }

    /// Which check the feedback on screen answers. The one still being
    /// checked doesn't count yet: until its grade is back, the feedback on
    /// screen is the last check's, and a new number would show it again.
    static func checkNumber(attempt: LearningAttempt, checksSent: Int?, isChecking: Bool) -> Int {
        guard let checksSent else { return max(attempt.triesUsed, 1) }
        return max(checksSent - (isChecking ? 1 : 0), attempt.triesUsed, 1)
    }

    /// A placement question: no hints, no right or wrong, I don't know prominent.
    /// - Parameter acknowledgement: "Got it." after the last answer, shown quietly.
    static func forPlacementQuestion(
        _ question: PlacementQuestionView,
        draftLatex: String,
        selectedChoiceID: String?,
        isSending: Bool,
        acknowledgement: String?,
        problemMessage: String?
    ) -> PracticeCardState {
        let item = question.item
        var state = PracticeCardState(
            // The strand, never the skill: a skill's name can give the answer away.
            skillName: question.strandName ?? "Placement",
            detail: nil,
            // The item, not the question number: a question asked again after a restart keeps its draft.
            questionID: "placement/\(item.itemId)",
            promptMarkdown: item.promptMarkdown,
            draftLatex: draftLatex,
            feedback: nil,
            isChecking: isSending,
            isFinished: false,
            offersHelp: false,
            focusesOnNewQuestion: true
        )
        state.mode = .placement
        state.choices = item.isMultipleChoice ? item.choices : nil
        state.selectedChoiceID = selectedChoiceID
        state.choiceKeysEnabled = true
        state.answerFormatHint = item.isMultipleChoice ? nil : item.answerFormat.hint
        state.offersExample = false
        if let problemMessage {
            state.note = PracticeCardNote(meaning: .almost, text: problemMessage)
        } else if let acknowledgement {
            state.note = PracticeCardNote(meaning: .info, text: acknowledgement)
        }
        return state
    }
}

/// A verdict as the card shows it.
enum PracticeVerdictPresentation {
    /// The field's tint and the feedback words: Mint right, soft red wrong,
    /// Amber for an answer that couldn't be graded. Nil for I don't know (a
    /// quiet note says it instead: it isn't wrong).
    static func fieldFeedback(for feedback: AnswerFeedback, checkNumber: Int) -> MathAnswerFeedback? {
        let result: MathAnswerResult
        switch feedback.verdict {
        case .correct: result = .correct
        case .incorrect: result = .wrong
        case .unreadable, .cannotGrade: result = .almost
        case .dontKnow, .unrecognized: return nil
        }
        let isUnrecorded = !feedback.recorded && (feedback.verdict == .unreadable || feedback.verdict == .cannotGrade)
        let text = isUnrecorded ? "\(feedback.feedbackMarkdown) Nothing was recorded." : feedback.feedbackMarkdown
        return MathAnswerFeedback(result: result, text: text, checkNumber: checkNumber)
    }

    /// The line beside the feedback for what isn't right or wrong.
    static func note(for feedback: AnswerFeedback) -> PracticeCardNote? {
        switch feedback.verdict {
        case .dontKnow:
            return PracticeCardNote(meaning: .info, text: "\(feedback.feedbackMarkdown) Here's how it goes, then try another like it.")
        case .unrecognized:
            return PracticeCardNote(meaning: .info, text: feedback.feedbackMarkdown)
        case .correct, .incorrect, .unreadable, .cannotGrade:
            // Said by the feedback panel (an unrecorded answer says so there).
            return nil
        }
    }

    /// The wrong pick, and the right answer once the attempt is over.
    static func choiceMarks(feedback: AnswerFeedback?, isFinished: Bool) -> [String: PracticeChoiceMark] {
        guard let feedback else { return [:] }
        var marks: [String: PracticeChoiceMark] = [:]
        if feedback.verdict == .incorrect, let chosenChoiceID = feedback.chosenChoiceId {
            marks[chosenChoiceID] = .chosenWrong
        }
        if isFinished, let correctChoiceID = feedback.solution?.correctChoiceId {
            marks[correctChoiceID] = .correct
        } else if feedback.verdict == .correct, let chosenChoiceID = feedback.chosenChoiceId {
            marks[chosenChoiceID] = .correct
        }
        return marks
    }

    static func masteryChange(_ change: SkillStateChange, skillName: String) -> PracticeMasteryChange {
        var statusText: String?
        if change.statusAfter != change.statusBefore, !change.becameMastered {
            statusText = "Now: \(PracticeSkillStatusPresentation.words(for: change.statusAfter).lowercased())"
        }
        return PracticeMasteryChange(
            skillName: skillName,
            probabilityBefore: change.probabilityBefore,
            probabilityAfter: change.probabilityAfter,
            statusText: statusText,
            becameMastered: change.becameMastered
        )
    }
}

/// The hint ladder in words (levels 1–4: the idea, the first step, most of the way, the worked solution).
enum PracticeHintPresentation {
    static func buttonTitle(forLevel level: Int, hintsGivenCount: Int) -> String {
        if level >= 4 { return "Worked solution" }
        return hintsGivenCount == 0 ? "Hint" : "Next hint"
    }

    /// Mastery comes only from unaided work (plan §5 rule 12): say so before and after.
    static let practiceHelpText = "A hint, one step at a time. With a hint, this one won't count as done on your own."
    static let practiceCostNote = "Hint used: this one counts as practice, not as done on your own."
    /// A hinted review is rated at most Hard, so it comes back sooner.
    static let reviewHelpText = "A hint, one step at a time. With a hint, this skill comes back for review sooner."
    static let reviewCostNote = "Hint used: this skill comes back for review a little sooner."

    /// Where the Hint button would be when the attempt has none: a quick
    /// check (one try) says so, other problems that it's theirs alone.
    static func noHelpNote(maximumTries: Int) -> String {
        maximumTries == 1 ? "One try, no hints: a quick check" : "On your own: no hints on this one"
    }
}

/// A skill's status in words and its colour (the Map's language: mastered
/// Mint, ready Violet, gaps Amber).
enum PracticeSkillStatusPresentation {
    static func words(for status: LearnerSkillStatus) -> String {
        switch status {
        case .mastered: "Mastered"
        case .due: "Due for review"
        case .known: "Known"
        case .learning: "Learning"
        case .ready: "Ready to learn"
        case .unknown: "Gap"
        case .uncertain: "Not placed yet"
        case .unrecognized: "Not sure yet"
        }
    }

    /// The status's dot: Mint for what they have, Violet for what's ready or
    /// under way, Indigo for a review, Amber for a gap, grey for not placed.
    static func color(for status: LearnerSkillStatus) -> Color {
        switch status {
        case .mastered, .known: CognifyDesign.Palette.correct
        case .ready, .learning: CognifyDesign.Palette.accent
        case .due: CognifyDesign.Palette.info
        case .unknown: CognifyDesign.Palette.almost
        case .uncertain, .unrecognized: CognifyDesign.Palette.tertiaryText
        }
    }
}
