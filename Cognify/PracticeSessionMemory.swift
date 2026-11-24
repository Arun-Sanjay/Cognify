//
//  PracticeSessionMemory.swift
//  Cognify
//
//  What the practice and placement screens keep while they're off screen,
//  for as long as the app runs: the answer the student was typing or the
//  choice they had picked (so pausing the placement test, or switching away
//  from Practice and back, never loses it), how many answers were sent for
//  each question (an unreadable one uses no try, so the bridge's tries can't
//  tell two checks apart), the skill they chose to practise, which window
//  requests Practice has already acted on, and the reviews done in the
//  current review session.
//
//  It's one student's: the screens reach it through
//  `forStudent(learning.student?.studentId)`, and once the student isn't the
//  one it was kept for (Erase My Learning Data, then enrolling again, makes
//  a new student) it starts empty. Otherwise the placement test, which asks
//  the same first question on the same route, would put the erased
//  student's unsent answer back on the field.
//
//  Why not in the views: FullAppView rebuilds a screen each time the window
//  shows it, and LearningFlowHost is rebuilt for each flow, so a view's
//  @State is gone by the time the student comes back. Why not in
//  LearningController: it's the contract's (frozen in stage 2), and none of
//  this is the bridge's business: an answer counts only once it's sent.
//

import Foundation

@MainActor
final class PracticeSessionMemory {
    static let shared = PracticeSessionMemory()

    /// Whose answers these are (nil before anyone has enrolled, or after erasure).
    private var ownerStudentID: String?

    /// The student's unsent answer per question (an attempt ID, or "placement/<item>").
    private var draftLatexByQuestionID: [String: String] = [:]
    private var selectedChoiceByQuestionID: [String: String] = [:]
    /// Questions in the order their drafts were written, so old ones can be let go.
    private var draftOrder: [String] = []
    private static let maximumKeptDrafts = 40
    /// Answers sent per question, kept after the draft goes (the last check's feedback still shows).
    private var checksSentByQuestionID: [String: Int] = [:]
    private var checkOrder: [String] = []

    /// The skill the student picked to practise; nil lets the bridge pick each time.
    var chosenSkillID: String?
    /// LearningWindowRequest IDs Practice has acted on (a request outlives the screen that read it).
    private var handledWindowRequestIDs: Set<UUID> = []
    /// The reviews done since the review session opened.
    var reviewSessionResults: [ReviewSessionResult] = []

    /// The memory for `studentID`, emptied first if it was kept for another
    /// student (or for one since erased: `studentID` nil). The student
    /// getting a new ID is the only change that empties it; a bridge restart
    /// keeps the same student, so a paused answer survives that.
    func forStudent(_ studentID: String?) -> PracticeSessionMemory {
        if let ownerStudentID, ownerStudentID != studentID { reset() }
        ownerStudentID = studentID
        return self
    }

    /// Forgets every draft, choice, check count, the chosen skill and the
    /// review session's results. Window requests already acted on stay
    /// acted on: a request outlives the student it was made for.
    func reset() {
        draftLatexByQuestionID = [:]
        selectedChoiceByQuestionID = [:]
        draftOrder = []
        checksSentByQuestionID = [:]
        checkOrder = []
        chosenSkillID = nil
        reviewSessionResults = []
    }

    func draftLatex(forQuestion questionID: String) -> String {
        draftLatexByQuestionID[questionID] ?? ""
    }

    func selectedChoice(forQuestion questionID: String) -> String? {
        selectedChoiceByQuestionID[questionID]
    }

    func keepDraftLatex(_ latex: String, forQuestion questionID: String) {
        draftLatexByQuestionID[questionID] = latex
        noteDraft(for: questionID)
    }

    func keepSelectedChoice(_ choiceID: String?, forQuestion questionID: String) {
        selectedChoiceByQuestionID[questionID] = choiceID
        noteDraft(for: questionID)
    }

    /// The answer was sent (or the question is over): nothing to put back.
    func forgetDraft(forQuestion questionID: String) {
        draftLatexByQuestionID[questionID] = nil
        selectedChoiceByQuestionID[questionID] = nil
        draftOrder.removeAll { $0 == questionID }
    }

    func checksSent(forQuestion questionID: String) -> Int {
        checksSentByQuestionID[questionID] ?? 0
    }

    /// An answer to this question is on its way to the bridge.
    func noteCheckSent(forQuestion questionID: String) {
        checksSentByQuestionID[questionID, default: 0] += 1
        checkOrder.removeAll { $0 == questionID }
        checkOrder.append(questionID)
        while checkOrder.count > Self.maximumKeptDrafts {
            checksSentByQuestionID[checkOrder.removeFirst()] = nil
        }
    }

    /// True the first time it's asked about a request, false after.
    func takeWindowRequest(_ requestID: UUID) -> Bool {
        handledWindowRequestIDs.insert(requestID).inserted
    }

    private func noteDraft(for questionID: String) {
        draftOrder.removeAll { $0 == questionID }
        draftOrder.append(questionID)
        while draftOrder.count > Self.maximumKeptDrafts {
            let oldestQuestionID = draftOrder.removeFirst()
            draftLatexByQuestionID[oldestQuestionID] = nil
            selectedChoiceByQuestionID[oldestQuestionID] = nil
        }
    }
}

/// One review done in a review session, for the summary at the end.
struct ReviewSessionResult: Equatable, Identifiable {
    let attemptID: String
    let skillName: String
    let gradeLabel: String
    let verdict: AnswerVerdict
    let rating: ReviewRating?
    /// Hints were used (a review with a hint is rated at most Hard).
    let usedHints: Bool
    var id: String { attemptID }
}
