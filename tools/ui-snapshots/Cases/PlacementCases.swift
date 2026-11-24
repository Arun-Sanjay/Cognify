//
//  PlacementCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for track setup, the placement test and its result
//  ("where your foundations break"), drawn over the full window as
//  LearningFlowHost draws them (swift-practice-placement). Review sessions
//  are in PracticeCases.swift (`practice-review-…`).
//
//  Each case is `UISnapshotCase("placement-<what>", size: …) { view }`, drawn
//  from LearningSampleData through each flow's pure `…Content` view with
//  `scrolls: false` (ImageRenderer draws nothing inside a ScrollView). The
//  window's default size is 1040 × 700 and its smallest 760 × 520; "-tall"
//  cases are taller than the window to show the whole column, which scrolls
//  in the app. The answer field is its flat stand-in (a WKWebView can't be
//  drawn here); every flow carries its Sample badge, as with sample data.
//
//  The board-switch questions below are this file's own sample (the
//  bridge's routes list will have the real ones), to see how a longer
//  question set lays out.
//
//  The question and choices are MathPromptView (maths drawn as maths in the
//  app); here they draw its readable text, because the pictures come from a
//  web view ImageRenderer can't wait for. PracticeCases' practice-card-real-maths
//  draws the real thing on request.
//

import SwiftUI

func placementSnapshotCases() -> [UISnapshotCase] {
    let window = CGSize(width: 1040, height: 700)
    let smallestWindow = CGSize(width: 760, height: 520)
    return [
        // Track setup
        UISnapshotCase("placement-track-setup-start", size: window) {
            TrackSetupContent(state: PlacementSnapshotSamples.trackSetup(), scrolls: false)
        },
        UISnapshotCase("placement-track-setup-question", size: window) {
            TrackSetupContent(state: PlacementSnapshotSamples.trackSetup(track: .lateral, answers: ["origin": "DTE-C20"]), scrolls: false)
        },
        UISnapshotCase("placement-track-setup-ready-tall", size: CGSize(width: 1040, height: 1080)) {
            TrackSetupContent(state: PlacementSnapshotSamples.trackSetup(track: .lateral, answers: ["origin": "DTE-C20", "destination": "RVCE-2025"]), scrolls: false)
        },
        UISnapshotCase("placement-track-setup-saving", size: CGSize(width: 1040, height: 1080)) {
            TrackSetupContent(state: PlacementSnapshotSamples.trackSetup(track: .lateral, answers: ["origin": "DTE-C25", "destination": "VTU-2025"], isSaving: true), scrolls: false)
        },
        UISnapshotCase("placement-track-setup-board-switch-tall", size: CGSize(width: 1040, height: 1120)) {
            TrackSetupContent(state: PlacementSnapshotSamples.boardSwitchSetup, scrolls: false)
        },
        UISnapshotCase("placement-track-setup-change-route-tall", size: CGSize(width: 1040, height: 1120)) {
            TrackSetupContent(state: PlacementSnapshotSamples.changeRouteSetup, scrolls: false)
        },
        UISnapshotCase("placement-track-setup-graph-building", size: window) {
            TrackSetupContent(state: PlacementSnapshotSamples.graphBuildingSetup, scrolls: false)
        },
        UISnapshotCase("placement-track-setup-not-built", size: smallestWindow) {
            TrackSetupContent(state: TrackSetupState(routes: nil, routesNotBuilt: true, isSampleData: true), scrolls: false)
        },
        UISnapshotCase("placement-track-setup-placement-not-built", size: CGSize(width: 760, height: 1100)) {
            TrackSetupContent(state: PlacementSnapshotSamples.placementNotBuiltSetup, scrolls: false)
        },
        UISnapshotCase("placement-track-setup-smallest-window", size: smallestWindow) {
            TrackSetupContent(state: PlacementSnapshotSamples.trackSetup(track: .lateral, answers: ["origin": "DTE-C20"]), scrolls: false)
        },

        // The placement test
        UISnapshotCase("placement-test-choice", size: window) {
            placementTest(PlacementSnapshotSamples.testState(selectedChoiceID: "choice-sample-b"))
        },
        UISnapshotCase("placement-test-typed", size: window) {
            placementTest(PlacementSnapshotSamples.testState(question: PlacementSnapshotSamples.typedQuestion, draftLatex: "12x^2-5"))
        },
        UISnapshotCase("placement-test-got-it", size: window) {
            placementTest(PlacementSnapshotSamples.testState(question: PlacementSnapshotSamples.typedQuestion, acknowledgement: "Got it."))
        },
        UISnapshotCase("placement-test-saving", size: window) {
            placementTest(PlacementSnapshotSamples.testState(selectedChoiceID: "choice-sample-b", isSending: true))
        },
        UISnapshotCase("placement-test-unreadable", size: window) {
            placementTest(PlacementSnapshotSamples.testState(
                question: PlacementSnapshotSamples.typedQuestion,
                draftLatex: "12x^{2-",
                problemMessage: "I couldn't read that as maths. Check it and send it again."
            ))
        },
        UISnapshotCase("placement-test-paused", size: window) {
            placementTest(PlacementSnapshotSamples.pausedTestState)
        },
        UISnapshotCase("placement-test-finished", size: window) {
            placementTest(PlacementSnapshotSamples.finishedTestState)
        },
        UISnapshotCase("placement-test-not-started", size: smallestWindow) {
            placementTest(PlacementTestState(routeName: LearningSampleData.student.routeName, isSampleData: true))
        },
        UISnapshotCase("placement-test-not-built", size: smallestWindow) {
            placementTest(PlacementTestState(isNotBuilt: true, isSampleData: true))
        },
        UISnapshotCase("placement-test-smallest-window", size: smallestWindow) {
            placementTest(PlacementSnapshotSamples.testState(selectedChoiceID: nil))
        },
        UISnapshotCase("placement-test-display-maths", size: window) {
            placementTest(PlacementSnapshotSamples.testState(question: PlacementSnapshotSamples.displayMathsQuestion))
        },
        UISnapshotCase("placement-test-maths-choices", size: window) {
            placementTest(PlacementSnapshotSamples.testState(question: PlacementSnapshotSamples.mathsChoicesQuestion, selectedChoiceID: "choice-log-c"))
        },

        // The result
        UISnapshotCase("placement-result-tall", size: CGSize(width: 1040, height: 1560)) {
            PlacementResultContent(state: PlacementSnapshotSamples.resultState, scrolls: false)
        },
        UISnapshotCase("placement-result-window", size: window) {
            PlacementResultContent(state: PlacementSnapshotSamples.resultState, scrolls: false)
        },
        UISnapshotCase("placement-result-smallest-window-tall", size: CGSize(width: 760, height: 1620)) {
            PlacementResultContent(state: PlacementSnapshotSamples.resultState, scrolls: false)
        },
        UISnapshotCase("placement-result-gaps-without-breaks-tall", size: CGSize(width: 1040, height: 1560)) {
            PlacementResultContent(state: PlacementSnapshotSamples.resultWithGapsButNoBreaksState, scrolls: false)
        },
        UISnapshotCase("placement-result-no-gaps-tall", size: CGSize(width: 1040, height: 1560)) {
            PlacementResultContent(state: PlacementSnapshotSamples.resultWithNoGapsState, scrolls: false)
        },
        UISnapshotCase("placement-result-loading", size: smallestWindow) {
            PlacementResultContent(state: PlacementResultState(isLoading: true, isSampleData: true), scrolls: false, fixedTime: 0.4)
        },
        UISnapshotCase("placement-result-not-built", size: smallestWindow) {
            PlacementResultContent(state: PlacementResultState(isNotBuilt: true, isSampleData: true), scrolls: false)
        },
    ]
}

@MainActor
private func placementTest(_ state: PlacementTestState) -> some View {
    PlacementTestContent(state: state, scrolls: false, drawsAnswerFieldAsStandIn: true, fixedTime: 0.4)
}

/// The cases' sample values, from LearningSampleData (our own words; no real student).
@MainActor
private enum PlacementSnapshotSamples {
    static func trackSetup(track: LearningTrack? = nil, answers: [String: String] = [:], isSaving: Bool = false) -> TrackSetupState {
        TrackSetupState(
            routes: LearningSampleData.routes,
            graphStatus: LearningSampleData.graphStatus,
            student: nil,
            selectedTrack: track,
            answers: answers,
            isSaving: isSaving,
            isSampleData: true
        )
    }

    static var changeRouteSetup: TrackSetupState {
        var state = trackSetup(track: .lateral, answers: ["origin": "DTE-C20", "destination": "VTU-2025"])
        state.student = LearningSampleData.student
        state.hasPlacementInProgress = true
        return state
    }

    static var placementNotBuiltSetup: TrackSetupState {
        var state = trackSetup(track: .lateral, answers: ["origin": "DTE-C20", "destination": "VTU-2025"])
        state.student = LearningSampleData.student
        state.placementNotBuilt = true
        return state
    }

    static var graphBuildingSetup: TrackSetupState {
        var routes = LearningSampleData.routes
        routes.graph = LearningSampleData.graphStatusBuilding
        routes.tracks = routes.tracks.map { option in
            var unavailable = option
            unavailable.available = false
            unavailable.unavailableReason = "Opens when the maths map is ready."
            unavailable.routes = []
            return unavailable
        }
        return TrackSetupState(routes: routes, graphStatus: LearningSampleData.graphStatusBuilding, isSampleData: true)
    }

    /// A board switch with a longer question set: old and new board, class, year, medium.
    static var boardSwitchSetup: TrackSetupState {
        func choice(_ id: String, _ label: String, _ detail: String? = nil) -> RouteQuestionChoice {
            RouteQuestionChoice(choiceId: id, label: label, detail: detail)
        }
        let questions = [
            RouteQuestion(questionId: "origin", prompt: "Which board were you on?", choices: [
                choice("KSEAB", "Karnataka State Board", "KSEAB"), choice("CBSE-OLD", "CBSE"), choice("ICSE", "ICSE"),
            ]),
            RouteQuestion(questionId: "destination", prompt: "Which board are you moving to?", choices: [
                choice("CBSE", "CBSE"), choice("KSEAB-NEW", "Karnataka State Board", "KSEAB"),
            ]),
            RouteQuestion(questionId: "class", prompt: "Which class are you joining?", choices: [
                choice("9", "Class 9"), choice("10", "Class 10"), choice("11", "Class 11"),
            ]),
            RouteQuestion(questionId: "year", prompt: "Which academic year?", choices: [
                choice("2026-27", "2026–27"), choice("2027-28", "2027–28"),
            ]),
            RouteQuestion(questionId: "medium", prompt: "Which language were you taught maths in?", choices: [
                choice("english", "English"), choice("kannada", "Kannada"), choice("hindi", "Hindi"),
            ]),
        ]
        let routeOptions: [LearningRouteOption] = ["9", "10", "11"].flatMap { classID in
            [("KSEAB", "CBSE"), ("CBSE-OLD", "KSEAB-NEW"), ("ICSE", "CBSE")].map { origin, destination in
                LearningRouteOption(
                    routeId: "board-switch-\(origin.lowercased())-\(destination.lowercased())-class-\(classID)",
                    name: "\(origin == "KSEAB" ? "Karnataka State Board" : origin) to \(destination.hasPrefix("KSEAB") ? "Karnataka State Board" : destination), class \(classID)",
                    track: .boardSwitch,
                    origin: [LearningFrameworkSummary(frameworkId: origin, board: origin, name: origin == "KSEAB" ? "Karnataka State Board, classes 8–\(classID)" : "\(origin), classes 8–\(classID)", level: .school)],
                    destination: [LearningFrameworkSummary(frameworkId: destination, board: destination, name: "\(destination.hasPrefix("KSEAB") ? "Karnataka State Board" : destination), class \(classID)", level: .school)],
                    goalSkillCount: 40,
                    scopeSkillCount: 96,
                    answers: ["origin": origin, "destination": destination, "class": classID]
                )
            }
        }
        var routes = LearningSampleData.routes
        routes.tracks[1] = LearningTrackOption(
            track: .boardSwitch,
            title: "Changing boards",
            summary: "You're moving from one school board to another.",
            available: true,
            unavailableReason: nil,
            questions: questions,
            routes: routeOptions
        )
        return TrackSetupState(
            routes: routes,
            graphStatus: LearningSampleData.graphStatus,
            selectedTrack: .boardSwitch,
            answers: ["origin": "KSEAB", "destination": "CBSE", "class": "10", "year": "2026-27"],
            isSampleData: true
        )
    }

    // MARK: The test

    /// A question with a formula on its own line (drawn above the field, centred).
    static let displayMathsQuestion = PlacementQuestionView(
        questionNumber: 11,
        item: PresentedItem(
            itemId: "ALG.FRAC.SIMPLIFY.SAMPLE6",
            skillId: "ALG.FRAC.SIMPLIFY",
            kind: .expression,
            difficulty: 2,
            promptMarkdown: "Simplify, for $x \\ne 1$:\n\n$$\\frac{x^2 - 1}{x - 1}$$",
            choices: nil,
            answerFormat: AnswerFormat(kind: .expression, hint: "An expression in $x$.", exampleLatex: nil),
            gradedByCode: true,
            hintLevels: []
        ),
        strandName: "Algebra"
    )

    /// Choices that are maths, not words.
    static let mathsChoicesQuestion = PlacementQuestionView(
        questionNumber: 14,
        item: PresentedItem(
            itemId: "ALG.LOG.LAWS.SAMPLE7",
            skillId: "ALG.LOG.LAWS",
            kind: .mcq,
            difficulty: 2,
            promptMarkdown: "Which is equal to $\\log_2 8 + \\log_2 4$?",
            choices: [
                PresentedChoice(choiceId: "choice-log-a", latex: "\\log_2 12"),
                PresentedChoice(choiceId: "choice-log-b", latex: "\\log_4 32"),
                PresentedChoice(choiceId: "choice-log-c", latex: "5"),
                PresentedChoice(choiceId: "choice-log-d", latex: "\\sqrt{32}"),
            ],
            answerFormat: AnswerFormat(kind: .choice, hint: "Pick one answer.", exampleLatex: nil),
            gradedByCode: true,
            hintLevels: []
        ),
        strandName: "Algebra"
    )

    static let typedQuestion = PlacementQuestionView(
        questionNumber: 8,
        item: PresentedItem(
            itemId: "CALC.DIFF.POWER-RULE.SAMPLE5",
            skillId: "CALC.DIFF.POWER-RULE",
            kind: .expression,
            difficulty: 2,
            promptMarkdown: "Find $\\frac{dy}{dx}$ when $y = 4x^3 - 5x + 2$.",
            choices: nil,
            answerFormat: AnswerFormat(kind: .expression, hint: "An expression in $x$, such as $3x^2 + 1$.", exampleLatex: "3x^2 + 1"),
            gradedByCode: true,
            hintLevels: [1, 2, 3, 4]
        ),
        strandName: "Calculus"
    )

    static func testState(
        question: PlacementQuestionView? = nil,
        draftLatex: String = "",
        selectedChoiceID: String? = nil,
        acknowledgement: String? = nil,
        isSending: Bool = false,
        problemMessage: String? = nil
    ) -> PlacementTestState {
        var placement = LearningSampleData.placementInProgress
        if let question {
            placement.question = question
            placement.answeredCount = question.questionNumber - 1
        }
        return PlacementTestState(
            placement: placement,
            routeName: LearningSampleData.student.routeName,
            acknowledgement: acknowledgement,
            draftLatex: draftLatex,
            selectedChoiceID: selectedChoiceID,
            isSending: isSending,
            problemMessage: problemMessage,
            isSampleData: true
        )
    }

    static var pausedTestState: PlacementTestState {
        var placement = LearningSampleData.placementInProgress
        placement.status = .paused
        placement.answeredCount = 12
        placement.question = nil
        return PlacementTestState(placement: placement, routeName: LearningSampleData.student.routeName, isSampleData: true)
    }

    static var finishedTestState: PlacementTestState {
        var placement = LearningSampleData.placementInProgress
        placement.status = .finished
        placement.answeredCount = 28
        placement.question = nil
        return PlacementTestState(placement: placement, routeName: LearningSampleData.student.routeName, isSampleData: true)
    }

    // MARK: The result

    static var resultState: PlacementResultState {
        PlacementResultState(
            result: LearningSampleData.placementResult,
            graph: LearningSampleData.graph,
            learner: LearningSampleData.learner,
            isSampleData: true
        )
    }

    /// The test placed nothing as known and its root skills stayed
    /// uncertain, so it found gaps but no break (a real run: 30 questions,
    /// guesses and "I don't know").
    static var resultWithGapsButNoBreaksState: PlacementResultState {
        var result = LearningSampleData.placementResult
        result.knownCount = 0
        result.unknownCount = 168
        result.uncertainCount = 142
        result.classifiedShare = 168.0 / 310.0
        result.scopeSize = 310
        result.foundationBreaks = []
        // Nothing known anywhere: what was known in the sample is a gap here.
        result.gapsByGrade = result.gapsByGrade.map { grade in
            var grade = grade
            grade.unknown += grade.known
            grade.known = 0
            return grade
        }
        result.clusters = result.clusters.map { cluster in
            var cluster = cluster
            cluster.unknownCount += cluster.knownCount
            cluster.knownCount = 0
            cluster.verdict = cluster.unknownCount > 0 ? .gap : .uncertain
            return cluster
        }
        var state = resultState
        state.result = result
        return state
    }

    /// Nothing missing: the test placed every skill as known.
    static var resultWithNoGapsState: PlacementResultState {
        var result = LearningSampleData.placementResult
        result.knownCount = result.scopeSize
        result.unknownCount = 0
        result.uncertainCount = 0
        result.classifiedShare = 1
        result.foundationBreaks = []
        result.nextSkills = []
        result.gapsByGrade = result.gapsByGrade.map { grade in
            var grade = grade
            grade.known += grade.unknown + grade.uncertain
            grade.unknown = 0
            grade.uncertain = 0
            return grade
        }
        result.clusters = result.clusters.map { cluster in
            var cluster = cluster
            cluster.knownCount = cluster.skillCount
            cluster.unknownCount = 0
            cluster.uncertainCount = 0
            cluster.verdict = .solid
            cluster.gapsFromGradeLabel = nil
            cluster.routeGapCount = 0
            cluster.gapSkillIds = []
            return cluster
        }
        var state = resultState
        state.result = result
        return state
    }
}
