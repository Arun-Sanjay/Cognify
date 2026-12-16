//
//  LearnScreenChecks.swift
//  Cognify swift-checks
//
//  Offline checks for the learning screens' pure logic, on plain values and
//  sample controllers (no bridge, no window, nothing drawn):
//  - TutorChatText.readable: a tutor chat's maths made readable, code fences
//    and inline code left alone, ordinary text untouched;
//  - TodayStreakLayout: the heat map's 84 cells, Monday-aligned with the
//    newest week on the right, days after the bridge's last one empty, and
//    minutes to levels;
//  - TutorPracticeCardPresentation: verdicts to the field's colours or a
//    note, choice marks, when a problem is over, the prompt with its steps,
//    a worked example's card with nothing to answer;
//  - Learn's explanation languages and the offer of more English;
//  - which tutor session Learn shows (none after erasure), and the window
//    following each learning request once;
//  - what practice and placement keep while off screen, emptied for a new
//    student (an erased student's typed placement answer never comes back);
//  - a review session whose first fetch failed (not "nothing to review");
//  - Practice's "Choose another skill" waiting while an answer is on its way;
//  - the placement result's words: no route named, and "no breaks" only
//    when nothing is missing;
//  - "It picks up from there" by the bridge's own same-day rule (the
//    session's start).
//
//  These live in app files that import SwiftUI, so the program is built
//  from every app source by run-learn-screen-checks.sh (like the UI
//  snapshots), not by run.sh's compile_and_run.
//
//  Exit status 0 means every check passed.
//

import Foundation

@main
struct LearnScreenChecks {
    static func main() {
        var recorder = LearnScreenCheckRecorder()
        checkTutorChatText(&recorder)
        checkMarkdownMaths(&recorder)
        checkStreakLayout(&recorder)
        checkTutorCardPresentation(&recorder)
        checkLanguageWords(&recorder)
        checkEnglishStageSuggestion(&recorder)
        checkSessionShownOnLearn(&recorder)
        checkWindowRequests(&recorder)
        checkPracticeSessionMemory(&recorder)
        checkReviewSessionPhase(&recorder)
        checkLeavingAQuestion(&recorder)
        checkPlacementResultWords(&recorder)
        checkUnfinishedSessionDay(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Tutor chats' maths

    static func checkTutorChatText(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let plain = "Nice one. Try the next."
        expect(TutorChatText.readable(plain), plain, "text without maths", &failures)

        let surd = TutorChatText.readable("Simplify $\\sqrt{72}$ first.")
        if !surd.contains("√72") || surd.contains("$") { failures.append("inline maths: got \(surd)") }

        let squared = TutorChatText.readable("So $x^2 = 9$.")
        if !squared.contains("x²") { failures.append("a power: got \(squared)") }

        let price = "It costs $5 at the shop."
        expect(TutorChatText.readable(price), price, "a lone dollar sign (money, not maths)", &failures)
        recorder.record("TutorChatText makes maths readable and leaves other text alone", failures: failures)

        failures = []
        let fenced = "Here's the script:\n```bash\necho $x^2 $HOME\n```\nThen $x^2$."
        let fencedResult = TutorChatText.readable(fenced)
        if !fencedResult.contains("echo $x^2 $HOME") { failures.append("the fenced block changed: \(fencedResult)") }
        if !fencedResult.hasSuffix("Then x².") { failures.append("the prose after the fence wasn't made readable: \(fencedResult)") }

        let inlineCode = TutorChatText.readable("Type `$x^2$` to get $x^2$.")
        if !inlineCode.contains("`$x^2$`") { failures.append("inline code changed: \(inlineCode)") }
        if !inlineCode.hasSuffix("to get x².") { failures.append("the maths beside inline code wasn't made readable: \(inlineCode)") }

        let unclosed = TutorChatText.readable("An unclosed ` backtick and $x^2$.")
        if !unclosed.contains("x²") { failures.append("an unclosed backtick should count as prose: \(unclosed)") }
        recorder.record("TutorChatText leaves code fences and inline code untouched", failures: failures)
    }

    // MARK: Maths drawn in replies

    static func checkMarkdownMaths(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        func latex(_ markdown: String) -> [String] { MarkdownMaths(markdown: markdown, fontSize: 16).formulas.map(\.latex) }
        expect(latex("So $x^2 = 9$, and\n\n$$\\frac{a}{b}$$"), ["x^2 = 9", "\\frac{a}{b}"], "inline and display maths", &failures)
        expect(latex("No maths, just $5 and $10."), [], "prices", &failures)
        expect(latex("```bash\necho $x $y\n```\nThen `$a$` and $b$."), ["b"], "code keeps its dollar signs", &failures)

        let code = "```\n$x^2$\n```"
        expect(MarkdownMaths(markdown: code, fontSize: 16).markdown, code, "a code block is untouched", &failures)
        // Quotes and tables are drawn by their own views: readable text, never a stray placeholder.
        let table = MarkdownMaths(markdown: "| $x^2$ | 4 |\n> about $x^2$", fontSize: 16)
        if !table.formulas.isEmpty || !table.markdown.contains("x²") || table.markdown.contains(where: MathPromptParagraph.isPlaceholder) { failures.append("a table or quote: got \(table.markdown)") }
        // The formula keeps its place, and a placeholder typed by somebody else goes.
        let stray = MarkdownMaths(markdown: "a\u{E000}b $x$ c", fontSize: 16)
        expect(stray.markdown, "ab \u{E000} c", "placeholders are the parser's own", &failures)
        recorder.record("a reply's formulas are found in its prose and nowhere else", failures: failures)
    }

    // MARK: The streak heat map

    /// India, like the sample student: day boundaries fall where the checks expect.
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kolkata") ?? .current
        return calendar
    }()

    /// `count` days ending on Friday 13 November 2026, oldest first, each with its minutes.
    static func activityDays(endingNovember13 count: Int, minutes: (Int) -> Double) -> [ActivityDay] {
        let newest = calendar.date(from: DateComponents(year: 2026, month: 11, day: 13)) ?? Date()
        return (0..<count).reversed().map { daysBefore in
            let date = calendar.date(byAdding: .day, value: -daysBefore, to: newest) ?? newest
            let dayMinutes = minutes(daysBefore)
            return ActivityDay(date: LearningController.calendarDayString(for: date, calendar: calendar), minutes: dayMinutes, active: dayMinutes > 0)
        }
    }

    static func checkStreakLayout(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let cellCount = StreakHeatMap.weekCount * StreakHeatMap.dayCount
        expect(cellCount, 84, "84 cells (12 weeks of 7 days)", &failures)

        let empty = TodayStreakLayout.dailyLevels(for: [], calendar: calendar)
        expect(empty.count, cellCount, "no days: still every cell", &failures)
        expect(empty.allSatisfy { $0 == 0 }, true, "no days: every cell empty", &failures)

        // Only the newest day (Friday 13 Nov) studied: the newest column's
        // Monday is the 9th, so Friday is the fifth cell of the last week.
        let onlyToday = TodayStreakLayout.dailyLevels(for: activityDays(endingNovember13: 84) { $0 == 0 ? 25 : 0 }, calendar: calendar)
        let fridayIndex = (StreakHeatMap.weekCount - 1) * 7 + 4
        expect(onlyToday.count, cellCount, "84 days: every cell", &failures)
        expect(onlyToday[fridayIndex], 3, "Friday 13 Nov (25 min) in the last week's fifth cell", &failures)
        expect(onlyToday.enumerated().filter { $0.element > 0 }.map(\.offset), [fridayIndex], "only that cell lit", &failures)
        expect(Array(onlyToday.suffix(2)), [0, 0], "Saturday and Sunday after the newest day are empty", &failures)

        // Every day studied: the cells from the oldest Monday shown up to Friday are lit, the weekend after isn't.
        let everyDay = TodayStreakLayout.dailyLevels(for: activityDays(endingNovember13: 84) { _ in 12 }, calendar: calendar)
        expect(everyDay.prefix(fridayIndex + 1).allSatisfy { $0 == 2 }, true, "every day of 12 minutes is level 2, Monday to the newest day", &failures)
        recorder.record("TodayStreakLayout.dailyLevels lines days up Monday to Sunday, newest week last", failures: failures)

        failures = []
        let levels = [(0.0, false, 0), (0.0, true, 1), (5.0, true, 1), (9.9, true, 1), (10.0, true, 2), (19.0, true, 2), (20.0, true, 3), (34.0, true, 3), (35.0, true, 4), (90.0, true, 4)]
        for (minutes, active, level) in levels {
            expect(TodayStreakLayout.level(for: ActivityDay(date: "2026-11-13", minutes: minutes, active: active)), level, "\(minutes) min, active \(active)", &failures)
        }
        recorder.record("TodayStreakLayout.level: none, then under 10, 20, 35 minutes, and more", failures: failures)
    }

    // MARK: The tutor's practice card

    static func feedback(_ verdict: AnswerVerdict, text: String = "Words.", chosenChoiceID: String? = nil, solution: ItemSolution? = nil) -> AnswerFeedback {
        AnswerFeedback(itemId: "ITEM", verdict: verdict, feedbackMarkdown: text, chosenChoiceId: chosenChoiceID, misconception: nil, solution: solution, recorded: verdict == .correct || verdict == .incorrect)
    }

    static func checkTutorCardPresentation(_ recorder: inout LearnScreenCheckRecorder) {
        typealias Presentation = TutorPracticeCardPresentation
        var failures: [String] = []
        expect(Presentation.fieldFeedback(from: feedback(.correct), checkNumber: 2)?.result, .correct, "right: the field's Mint", &failures)
        expect(Presentation.fieldFeedback(from: feedback(.correct), checkNumber: 2)?.checkNumber, 2, "the check's number travels", &failures)
        expect(Presentation.fieldFeedback(from: feedback(.incorrect), checkNumber: 1)?.result, .wrong, "wrong: the field's soft red", &failures)
        for verdict in [AnswerVerdict.dontKnow, .unreadable, .cannotGrade] {
            expect(Presentation.fieldFeedback(from: feedback(verdict), checkNumber: 1) == nil, true, "\(verdict) never colours the field", &failures)
        }
        expect(Presentation.note(from: feedback(.dontKnow, text: ""))?.meaning, .almost, "I don't know: an Amber note", &failures)
        expect(Presentation.note(from: feedback(.unreadable))?.meaning, .almost, "unreadable: an Amber note", &failures)
        expect(Presentation.note(from: feedback(.cannotGrade))?.meaning, .info, "can't grade: an Indigo note", &failures)
        expect(Presentation.note(from: feedback(.cannotGrade, text: " ")) == nil, true, "can't grade with no words: no note", &failures)
        expect(Presentation.note(from: feedback(.correct)) == nil, true, "right: no note", &failures)
        recorder.record("TutorPracticeCardPresentation: verdicts to the field's colours or a note", failures: failures)

        failures = []
        let solution = ItemSolution(answerLatex: "x = 2", correctChoiceId: "choice-b", stepsMarkdown: [])
        expect(Presentation.choiceMarks(feedback: nil, isFinished: false), [:], "no feedback: no marks", &failures)
        expect(Presentation.choiceMarks(feedback: feedback(.incorrect, chosenChoiceID: "choice-a"), isFinished: false), ["choice-a": .chosenWrong], "a wrong pick, not over", &failures)
        expect(
            Presentation.choiceMarks(feedback: feedback(.incorrect, chosenChoiceID: "choice-a", solution: solution), isFinished: true),
            ["choice-a": .chosenWrong, "choice-b": .correct],
            "a wrong pick, over: the right one shows too",
            &failures
        )
        expect(Presentation.choiceMarks(feedback: feedback(.correct, chosenChoiceID: "choice-b"), isFinished: true), ["choice-b": .correct], "a right pick", &failures)
        recorder.record("TutorPracticeCardPresentation.choiceMarks", failures: failures)

        failures = []
        let card = LearningSampleData.tutorCard
        var workedExample = card
        workedExample.purpose = .workedExample
        expect(Presentation.isFinished(card: workedExample, feedback: nil), true, "a worked example has nothing to answer", &failures)
        expect(Presentation.isFinished(card: card, feedback: nil), false, "a new problem", &failures)
        expect(Presentation.isFinished(card: card, feedback: feedback(.incorrect)), false, "wrong, tries left", &failures)
        expect(Presentation.isFinished(card: card, feedback: feedback(.correct)), true, "right", &failures)
        expect(Presentation.isFinished(card: card, feedback: feedback(.dontKnow, solution: solution)), true, "worked through (the solution came)", &failures)
        expect(Presentation.detail(for: card), "Guided · 3 of 5", "what the problem is for, and where it sits", &failures)
        let workedState = Presentation.cardState(for: workedExample, feedback: nil, checkNumber: 0, draftLatex: "", selectedChoiceID: nil, isChecking: false)
        expect(workedState.isWorkedExample, true, "a worked example's card has no field to answer in", &failures)
        expect(workedState.nextButtonTitle, "Carry On", "and carries on straight away", &failures)
        if !workedState.promptMarkdown.contains("**Worked through:**\n1. ") { failures.append("a worked example's steps are 'Worked through': \(workedState.promptMarkdown)") }
        let guidedState = Presentation.cardState(for: card, feedback: nil, checkNumber: 0, draftLatex: "6", selectedChoiceID: nil, isChecking: false)
        expect(guidedState.isWorkedExample, false, "a guided problem keeps its field", &failures)
        let prompt = Presentation.promptMarkdown(for: card)
        if !prompt.hasPrefix(card.item.promptMarkdown) || !prompt.contains("**So far:**\n1. $72 = 36 \\times 2$") {
            failures.append("the prompt with its steps so far: \(prompt)")
        }
        var noSteps = card
        noSteps.shownStepsMarkdown = []
        expect(Presentation.promptMarkdown(for: noSteps), card.item.promptMarkdown, "no steps: the prompt alone", &failures)
        recorder.record("TutorPracticeCardPresentation: when a problem is over, its detail and prompt", failures: failures)
    }

    // MARK: Explanation languages

    static func checkLanguageWords(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        expect(LearnLanguageWords.choices, [.english, .kannada, .kannadaEnglish, .hindi, .hindiEnglish], "English first, each language before its mix", &failures)
        expect(LearnLanguageWords.choices.map(LearnLanguageWords.title), ["English", "Kannada", "Kanglish", "Hindi", "Hinglish"], "the chips' names", &failures)
        expect(LearnLanguageWords.choices.filter(LearnLanguageWords.isPreview), [.kannada, .kannadaEnglish, .hindi, .hindiEnglish], "every Indian language is a preview, English isn't", &failures)
        expect(LearnLanguageWords.spokenTitle(.kannadaEnglish), "Kanglish, Kannada and English mixed, preview", "VoiceOver hears the mix and Preview", &failures)
        expect(LearnLanguageWords.indianLanguageName(.hindiEnglish), "Hindi", "Hinglish explains in Hindi", &failures)
        if !LearnLanguageWords.caption(for: .kannada).contains("Maths terms stay in English") { failures.append("the Kannada caption says the terms stay English") }
        if !LearnLanguageWords.caption(for: .english).contains("previews") { failures.append("the English caption says the others are previews") }

        let english = LearningController.sample(.placed)
        expect(english.chosenExplanationLanguage, .english, "the sample student explains in English", &failures)
        let kannada = LearningController.sample(.placed, languageProfile: LearningSampleData.languageProfileKannada)
        expect(kannada.chosenExplanationLanguage, .kannada, "a student who chose Kannada", &failures)
        let start = LearnStartState(learning: kannada, subjects: [], chosenSubjectID: nil, unfinishedSession: nil)
        expect(start.explanationLanguage, .kannada, "Learn's chips show the saved language", &failures)
        let saving = LearnStartState(learning: kannada, subjects: [], chosenSubjectID: nil, languageBeingSaved: .hindi, unfinishedSession: nil)
        expect(saving.explanationLanguage, .hindi, "a language being saved shows at once", &failures)
        recorder.record("Learn's explanation languages: order, names, Preview, the saved choice", failures: failures)
    }

    static func checkEnglishStageSuggestion(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        expect(LearnEnglishStageSuggestion(learning: .sample(.placed)) == nil, true, "nothing pending: no card", &failures)
        let kannadaWithOffer = LearningController.sample(.placed, languageProfile: LearningSampleData.languageProfileKannada, englishStageSuggestion: 3)
        let suggestion = LearnEnglishStageSuggestion(learning: kannadaWithOffer)
        expect(suggestion, LearnEnglishStageSuggestion(stage: 3, language: .kannada), "a pending stage in Kannada", &failures)
        expect(LearnStartState(learning: kannadaWithOffer, subjects: [], chosenSubjectID: nil, unfinishedSession: nil).englishStageSuggestion, suggestion, "the start page offers it", &failures)
        let englishWithOffer = LearningController.sample(.placed, englishStageSuggestion: 2)
        expect(LearnEnglishStageSuggestion(learning: englishWithOffer) == nil, true, "English has no stage to offer", &failures)
        for stage in 1...3 {
            let detail = LearnEnglishStageSuggestion(stage: stage, language: .hindiEnglish).detail
            if !detail.contains("Hindi") { failures.append("stage \(stage) names the student's language: \(detail)") }
        }
        if !LearnEnglishStageSuggestion(stage: 2, language: .kannada).detail.contains("mostly in English") { failures.append("stage 2 is mostly English") }
        recorder.record("The offer of more English: only when pending, only for an Indian language", failures: failures)
    }

    // MARK: Learn's session and the window

    static func checkSessionShownOnLearn(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let tutoring = LearningController.sample(.tutoring)
        expect(tutoring.tutorSessionShownOnLearn?.chatSessionId, LearningSampleData.tutorState.chatSessionId, "a running session shows on Learn", &failures)
        expect(tutoring.isKnownToHaveNoStudent, false, "the sample student is enrolled", &failures)
        expect(LearningController.sample(.placed).tutorSessionShownOnLearn == nil, true, "no session: the start page", &failures)
        expect(LearningController.sample(.newStudent).isKnownToHaveNoStudent, true, "no student (erased or never enrolled) is known", &failures)
        expect(LearningController.sample(.graphBuilding).isKnownToHaveNoStudent, false, "not loaded yet isn't the same as no student", &failures)
        expect(LearningController().isKnownToHaveNoStudent, false, "a controller the bridge hasn't answered", &failures)
        recorder.record("Learn shows the active chat's running session, and none without a student", failures: failures)
    }

    static func checkWindowRequests(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        // A throwaway defaults domain that is only read (nothing is shown, so nothing is saved).
        let defaults = UserDefaults(suiteName: "cognify-learn-screen-checks-\(UUID().uuidString)") ?? .standard
        let navigation = FullWindowNavigation(userDefaults: defaults)
        let first = LearningWindowRequest(screen: .map(skillID: "ALG.NUM.SURDS"))
        expect(navigation.takeLearningRequest(first.id), true, "a new request is followed", &failures)
        expect(navigation.takeLearningRequest(first.id), false, "the same request again (the window shown again) isn't", &failures)
        let second = LearningWindowRequest(screen: .learn)
        expect(navigation.takeLearningRequest(second.id), true, "the next request is", &failures)
        recorder.record("The window follows each learning request once", failures: failures)
    }

    // MARK: Practice, placement and review

    static func checkPracticeSessionMemory(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let memory = PracticeSessionMemory()
        let placementQuestion = "placement/item-fractions-1"
        memory.forStudent("student-erased").keepDraftLatex("\\frac{3}{4}", forQuestion: placementQuestion)
        memory.forStudent("student-erased").keepSelectedChoice("choice-b", forQuestion: "placement/item-choice")
        memory.forStudent("student-erased").noteCheckSent(forQuestion: "attempt-1")
        memory.forStudent("student-erased").chosenSkillID = "ALG.NUM.SURDS"
        memory.forStudent("student-erased").reviewSessionResults = [ReviewSessionResult(attemptID: "attempt-r1", skillName: "Surds", gradeLabel: "Class 9", verdict: .correct, rating: .good, usedHints: false)]
        let requestID = UUID()
        _ = memory.forStudent("student-erased").takeWindowRequest(requestID)
        // The same student again (a bridge restart keeps them): everything is kept.
        expect(memory.forStudent("student-erased").draftLatex(forQuestion: placementQuestion), "\\frac{3}{4}", "the same student's paused answer", &failures)
        // Erased: the learner comes back with no student.
        let afterErasure = memory.forStudent(nil)
        expect(afterErasure.draftLatex(forQuestion: placementQuestion), "", "after erasure, the typed placement answer", &failures)
        expect(afterErasure.selectedChoice(forQuestion: "placement/item-choice") == nil, true, "after erasure, the picked choice is gone", &failures)
        expect(afterErasure.checksSent(forQuestion: "attempt-1"), 0, "after erasure, the check counts", &failures)
        expect(afterErasure.chosenSkillID == nil, true, "after erasure, the chosen skill is gone", &failures)
        expect(afterErasure.reviewSessionResults.isEmpty, true, "after erasure, the review results are gone", &failures)
        expect(afterErasure.takeWindowRequest(requestID), false, "a window request already acted on stays acted on", &failures)
        // A new student enrols (a new ID) and starts the same placement: an empty field.
        memory.forStudent("student-new").keepDraftLatex("2", forQuestion: "placement/item-other")
        expect(memory.forStudent("student-new").draftLatex(forQuestion: placementQuestion), "", "the new student's first question", &failures)
        // Erasure whose refresh failed (the old student still showing), then a new enrolment: emptied too.
        memory.forStudent("student-new").keepDraftLatex("x+1", forQuestion: placementQuestion)
        expect(memory.forStudent("student-newer").draftLatex(forQuestion: placementQuestion), "", "straight from one student to another", &failures)
        recorder.record("What practice and placement keep belongs to one student: a new or erased one starts empty", failures: failures)
    }

    static func checkReviewSessionPhase(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let failedFirstFetch = ReviewSessionState(dueCount: 3, nextDueAt: "2026-11-13T08:00:00.000Z", firstReviewFailed: true, errorMessage: "Cognify's helper is restarting.")
        expect(failedFirstFetch.phase, .couldNotLoad, "the first review_next failed", &failures)
        expect(ReviewSessionState(dueCount: 3, firstReviewFailed: true, errorMessage: nil).phase, .couldNotLoad, "the banner dismissed: still didn't load", &failures)
        expect(ReviewSessionState(dueCount: 0, nextDueAt: "2026-11-15T08:00:00.000Z").phase, .nothingDue, "a fetch that worked, with nothing due", &failures)
        var retrying = failedFirstFetch
        retrying.pendingAction = .next
        expect(retrying.phase, .loading, "Try again: finding the reviews", &failures)
        var withResults = failedFirstFetch
        withResults.results = [ReviewSessionResult(attemptID: "attempt-r1", skillName: "Surds", gradeLabel: "Class 9", verdict: .correct, rating: .good, usedHints: false)]
        expect(withResults.phase, .summary, "reviews done before a later failure: the summary", &failures)
        var withQuestion = failedFirstFetch
        withQuestion.attempt = LearningSampleData.reviewAttempt
        expect(withQuestion.phase, .question, "a question on screen wins", &failures)
        recorder.record("A review session whose first fetch failed says the reviews didn't load, not \"nothing to review\"", failures: failures)
    }

    static func checkLeavingAQuestion(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        var state = PracticeScreenState.sample
        state.pendingAction = nil
        expect(state.allowsLeavingTheQuestion, true, "nothing on its way: Choose another skill works", &failures)
        for pendingAction in [PracticePendingAction.submit, .next, .hint] {
            state.pendingAction = pendingAction
            expect(state.allowsLeavingTheQuestion, false, "\(pendingAction) on its way: Choose another skill waits", &failures)
        }
        recorder.record("Practice can't leave a question while its check or the next question is on its way", failures: failures)
    }

    static func checkPlacementResultWords(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        let sample = LearningSampleData.placementResult
        let opening = PlacementResultContent.openingSentence(sample)
        if !opening.contains("\(sample.scopeSize) skills this test covered") { failures.append("the opening line: \(opening)") }
        if opening.contains("route") { failures.append("the opening line names a route (after a route change it would be the wrong one): \(opening)") }

        // A real run on the lateral route: 30 answers, nothing known, roots uncertain, so no break.
        var gapsWithoutBreaks = sample
        gapsWithoutBreaks.knownCount = 0
        gapsWithoutBreaks.unknownCount = 168
        gapsWithoutBreaks.uncertainCount = 142
        gapsWithoutBreaks.foundationBreaks = []
        let gapsWords = PlacementResultContent.noBreaksWords(gapsWithoutBreaks)
        let gapsText = gapsWords.title + " " + (gapsWords.detail ?? "")
        if gapsText.contains("No breaks found") || gapsText.contains("foundations you already have") {
            failures.append("168 gaps, nothing known, yet: \(gapsText)")
        }
        if let firstNext = sample.nextSkills.first, !gapsText.contains("Start with \(firstNext.name)") {
            failures.append("it doesn't point at the first skill to learn: \(gapsText)")
        }
        if let lowest = sample.gapsByGrade.filter({ $0.unknown > 0 }).min(by: { $0.grade < $1.grade }), !gapsText.contains(lowest.gradeLabel) {
            failures.append("it doesn't say where the gaps show from (\(lowest.gradeLabel)): \(gapsText)")
        }

        var nothingMissing = sample
        nothingMissing.unknownCount = 0
        nothingMissing.uncertainCount = 0
        nothingMissing.foundationBreaks = []
        if !PlacementResultContent.noBreaksWords(nothingMissing).title.contains("No breaks found") { failures.append("nothing missing should say no breaks were found") }
        var nothingMissingSomeUnplaced = nothingMissing
        nothingMissingSomeUnplaced.uncertainCount = 12
        let unplacedWords = PlacementResultContent.noBreaksWords(nothingMissingSomeUnplaced)
        if unplacedWords.title.contains("everything") || unplacedWords.detail == nil { failures.append("skills not placed yet can't be called foundations they have: \(unplacedWords)") }
        recorder.record("The placement result names no route and says \"no breaks\" only when nothing is missing", failures: failures)
    }

    static func checkUnfinishedSessionDay(_ recorder: inout LearnScreenCheckRecorder) {
        var failures: [String] = []
        // In India (the checks' calendar): started 23:50 on the 12th, last changed 00:10 on the 13th.
        let acrossMidnight = LearnUnfinishedSession(
            chatSessionID: "chat-1", tutorSessionID: "tutor-1", skillName: "Simplify surds", segmentNumber: 2, segmentCount: 4,
            updatedAt: "2026-11-12T18:40:00.000Z", startedAt: "2026-11-12T18:20:00.000Z"
        )
        let halfPastMidnight = Date(timeIntervalSince1970: 1_794_510_000) // 2026-11-12T19:00:00Z, 00:30 on the 13th in India
        expect(acrossMidnight.isFrom(sameDayAs: halfPastMidnight, calendar: calendar), false, "started yesterday, changed today: the bridge starts a new one", &failures)
        var startedToday = acrossMidnight
        startedToday.startedAt = "2026-11-12T18:35:00.000Z" // 00:05 on the 13th
        expect(startedToday.isFrom(sameDayAs: halfPastMidnight, calendar: calendar), true, "started today: carried on", &failures)
        // What an older build remembered (no start): not promised.
        let olderJSON = #"{"chatSessionID":"chat-1","tutorSessionID":"tutor-1","skillName":"Simplify surds","segmentNumber":2,"segmentCount":4,"updatedAt":"2026-11-12T18:40:00.000Z"}"#
        if let older = LearnUnfinishedSession.decoded(from: olderJSON) {
            expect(older.isFrom(sameDayAs: halfPastMidnight, calendar: calendar), false, "an older build's memory without the start", &failures)
        } else {
            failures.append("an older build's memory no longer decodes")
        }
        let remembered = LearnUnfinishedSession(LearningSampleData.tutorState)
        expect(remembered.startedAt, LearningSampleData.tutorState.startedAt, "the tutor state's start is remembered", &failures)
        recorder.record("\"It picks up from there\" follows the bridge's rule: the session started today", failures: failures)
    }

    // MARK: Helpers

    static func expect<Value: Equatable>(_ actual: Value, _ expected: Value, _ what: String, _ failures: inout [String]) {
        if actual != expected { failures.append("\(what): expected \(expected), got \(actual)") }
    }
}

struct LearnScreenCheckRecorder {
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
