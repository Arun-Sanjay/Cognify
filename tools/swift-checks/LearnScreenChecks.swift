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
//    following each learning request once.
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
        checkStreakLayout(&recorder)
        checkTutorCardPresentation(&recorder)
        checkLanguageWords(&recorder)
        checkEnglishStageSuggestion(&recorder)
        checkSessionShownOnLearn(&recorder)
        checkWindowRequests(&recorder)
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
