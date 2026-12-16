//
//  LearningSampleData.swift
//  Cognify
//
//  SAMPLE DATA, for previews and UI snapshots only: a small, realistic maths
//  graph (4 strands, 9 clusters, 31 skills from Class 8 to BE semester 1),
//  a lateral-entry student part-way through, and one of everything the
//  learning screens draw (a placement in progress and its result, Today, a
//  practice item as an mcq and as typed maths, a review, a tutor session).
//  Nothing here is a real student's data, and the questions are our own
//  words. A screen showing any of it must carry a visible SampleBadge
//  (LearningController.isShowingSampleData is true for `.sample(…)`).
//

import Foundation

enum LearningSampleData {
    static let sampleTime = "2026-11-13T09:00:00.000Z"

    // MARK: - Graph

    private struct SkillSeed {
        let id: String
        let name: String
        let cluster: String
        let grade: Int
        var gateway = false
    }

    private static let strandSeeds: [(id: String, name: String)] = [
        ("ALG", "Algebra"),
        ("TRIG", "Geometry and trigonometry"),
        ("CALC", "Calculus"),
        ("ENG", "Engineering maths"),
    ]

    private static let clusterSeeds: [(id: String, name: String, strand: String)] = [
        ("ALG.NUM", "Numbers and indices", "ALG"),
        ("ALG.LIN", "Linear equations", "ALG"),
        ("ALG.QUAD", "Quadratics", "ALG"),
        ("ALG.LOG", "Logarithms and series", "ALG"),
        ("TRIG.RATIOS", "Trigonometric ratios", "TRIG"),
        ("TRIG.IDENT", "Identities and coordinates", "TRIG"),
        ("CALC.DIFF", "Differentiation", "CALC"),
        ("CALC.INT", "Integration", "CALC"),
        ("ENG.LINALG", "Matrices and differential equations", "ENG"),
    ]

    private static let skillSeeds: [SkillSeed] = [
        SkillSeed(id: "ALG.NUM.FRACTIONS", name: "Add and subtract fractions", cluster: "ALG.NUM", grade: 8),
        SkillSeed(id: "ALG.NUM.INDICES", name: "Laws of indices", cluster: "ALG.NUM", grade: 8, gateway: true),
        SkillSeed(id: "ALG.NUM.SURDS", name: "Simplify surds", cluster: "ALG.NUM", grade: 9),
        SkillSeed(id: "ALG.LIN.SOLVE", name: "Solve a linear equation", cluster: "ALG.LIN", grade: 8, gateway: true),
        SkillSeed(id: "ALG.LIN.SIMULTANEOUS", name: "Solve two equations together", cluster: "ALG.LIN", grade: 10),
        SkillSeed(id: "ALG.QUAD.STANDARD-FORM", name: "Write a quadratic in standard form", cluster: "ALG.QUAD", grade: 10),
        SkillSeed(id: "ALG.QUAD.FACTOR", name: "Solve a quadratic by factorising", cluster: "ALG.QUAD", grade: 10),
        SkillSeed(id: "ALG.QUAD.FORMULA", name: "Use the quadratic formula", cluster: "ALG.QUAD", grade: 10),
        SkillSeed(id: "ALG.LOG.LAWS", name: "Laws of logarithms", cluster: "ALG.LOG", grade: 11, gateway: true),
        SkillSeed(id: "ALG.LOG.AP", name: "Arithmetic progressions", cluster: "ALG.LOG", grade: 10),
        SkillSeed(id: "ALG.LOG.BINOMIAL", name: "The binomial theorem", cluster: "ALG.LOG", grade: 11),
        SkillSeed(id: "TRIG.RATIOS.BASIC", name: "Ratios in a right triangle", cluster: "TRIG.RATIOS", grade: 10),
        SkillSeed(id: "TRIG.RATIOS.STANDARD", name: "Values at 30°, 45° and 60°", cluster: "TRIG.RATIOS", grade: 10),
        SkillSeed(id: "TRIG.RATIOS.RADIANS", name: "Radian measure", cluster: "TRIG.RATIOS", grade: 11),
        SkillSeed(id: "TRIG.IDENT.PYTHAGOREAN", name: "sin² + cos² = 1", cluster: "TRIG.IDENT", grade: 10),
        SkillSeed(id: "TRIG.IDENT.COMPOUND", name: "Compound angle formulas", cluster: "TRIG.IDENT", grade: 11),
        SkillSeed(id: "TRIG.IDENT.DISTANCE", name: "Distance between two points", cluster: "TRIG.IDENT", grade: 9),
        SkillSeed(id: "TRIG.IDENT.LINE", name: "Equation of a straight line", cluster: "TRIG.IDENT", grade: 11),
        SkillSeed(id: "CALC.DIFF.LIMITS", name: "Evaluate a limit", cluster: "CALC.DIFF", grade: 11),
        SkillSeed(id: "CALC.DIFF.POWER-RULE", name: "The power rule", cluster: "CALC.DIFF", grade: 11, gateway: true),
        SkillSeed(id: "CALC.DIFF.PRODUCT-RULE", name: "The product rule", cluster: "CALC.DIFF", grade: 12),
        SkillSeed(id: "CALC.DIFF.CHAIN-RULE", name: "The chain rule", cluster: "CALC.DIFF", grade: 12, gateway: true),
        SkillSeed(id: "CALC.DIFF.DOMAIN", name: "Domain and range of a function", cluster: "CALC.DIFF", grade: 11),
        SkillSeed(id: "CALC.INT.STANDARD", name: "Standard integrals", cluster: "CALC.INT", grade: 12),
        SkillSeed(id: "CALC.INT.PARTS", name: "Integration by parts", cluster: "CALC.INT", grade: 12),
        SkillSeed(id: "CALC.INT.DEFINITE", name: "Definite integrals", cluster: "CALC.INT", grade: 12),
        SkillSeed(id: "ENG.LINALG.DETERMINANT", name: "Determinant of a 3×3 matrix", cluster: "ENG.LINALG", grade: 12),
        SkillSeed(id: "ENG.LINALG.RANK", name: "Rank of a matrix", cluster: "ENG.LINALG", grade: 13),
        SkillSeed(id: "ENG.LINALG.PARTIAL", name: "Partial derivatives", cluster: "ENG.LINALG", grade: 13),
        SkillSeed(id: "ENG.LINALG.SEPARABLE", name: "Separable differential equations", cluster: "ENG.LINALG", grade: 13),
        SkillSeed(id: "ENG.LINALG.LINEAR-ODE", name: "First-order linear ODEs", cluster: "ENG.LINALG", grade: 13),
    ]

    /// skill → what it requires (all essential but the last few).
    private static let edgeSeeds: [(skill: String, requires: String, strength: LearningEdgeStrength)] = [
        ("ALG.NUM.SURDS", "ALG.NUM.INDICES", .essential),
        ("ALG.LIN.SIMULTANEOUS", "ALG.LIN.SOLVE", .essential),
        ("ALG.QUAD.STANDARD-FORM", "ALG.LIN.SOLVE", .essential),
        ("ALG.QUAD.FACTOR", "ALG.QUAD.STANDARD-FORM", .essential),
        ("ALG.QUAD.FORMULA", "ALG.QUAD.STANDARD-FORM", .essential),
        ("ALG.QUAD.FORMULA", "ALG.NUM.SURDS", .essential),
        ("ALG.LOG.LAWS", "ALG.NUM.INDICES", .essential),
        ("ALG.LOG.BINOMIAL", "ALG.NUM.INDICES", .essential),
        ("TRIG.RATIOS.STANDARD", "TRIG.RATIOS.BASIC", .essential),
        ("TRIG.IDENT.PYTHAGOREAN", "TRIG.RATIOS.BASIC", .essential),
        ("TRIG.IDENT.COMPOUND", "TRIG.IDENT.PYTHAGOREAN", .essential),
        ("TRIG.IDENT.LINE", "TRIG.IDENT.DISTANCE", .essential),
        ("CALC.DIFF.POWER-RULE", "ALG.NUM.INDICES", .essential),
        ("CALC.DIFF.PRODUCT-RULE", "CALC.DIFF.POWER-RULE", .essential),
        ("CALC.DIFF.CHAIN-RULE", "CALC.DIFF.POWER-RULE", .essential),
        ("CALC.INT.STANDARD", "CALC.DIFF.POWER-RULE", .essential),
        ("CALC.INT.PARTS", "CALC.INT.STANDARD", .essential),
        ("CALC.INT.PARTS", "CALC.DIFF.PRODUCT-RULE", .essential),
        ("CALC.INT.DEFINITE", "CALC.INT.STANDARD", .essential),
        ("ENG.LINALG.RANK", "ENG.LINALG.DETERMINANT", .essential),
        ("ENG.LINALG.PARTIAL", "CALC.DIFF.CHAIN-RULE", .essential),
        ("ENG.LINALG.SEPARABLE", "CALC.INT.STANDARD", .essential),
        ("ENG.LINALG.LINEAR-ODE", "ENG.LINALG.SEPARABLE", .essential),
        ("CALC.DIFF.LIMITS", "ALG.NUM.FRACTIONS", .helpful),
        ("TRIG.IDENT.COMPOUND", "TRIG.RATIOS.RADIANS", .helpful),
        ("ALG.LOG.AP", "ALG.LIN.SOLVE", .helpful),
    ]

    static func gradeLabel(_ grade: Int) -> String {
        switch grade {
        case 13: "BE semester 1"
        case 14: "BE semester 2"
        default: "Class \(grade)"
        }
    }

    static let graphStatus = LearningGraphStatus(
        status: .ready,
        contentHash: "sha256:sample",
        graphVersion: "sha256:sample-learner",
        counts: LearningGraphCounts(strands: 4, clusters: 9, skills: 31, stubs: 0, edges: 26, items: 124, routes: 4),
        fileModifiedAt: sampleTime,
        loadedAt: sampleTime,
        message: nil
    )

    static let graphStatusBuilding = LearningGraphStatus(
        status: .building,
        contentHash: "sha256:sample-skeleton",
        graphVersion: "sha256:sample-skeleton-learner",
        counts: LearningGraphCounts(strands: 4, clusters: 9, skills: 31, stubs: 31, edges: 0, items: 0, routes: 0),
        fileModifiedAt: sampleTime,
        loadedAt: sampleTime,
        message: "Cognify's maths map is still being written. Placement and practice open once it's ready."
    )

    static let graph: LearningGraphView = {
        let skills = skillSeeds.map { seed in
            LearningSkill(
                skillId: seed.id,
                name: seed.name,
                clusterId: seed.cluster,
                strandId: String(seed.cluster.prefix { $0 != "." }),
                grade: seed.grade,
                gradeLabel: gradeLabel(seed.grade),
                kind: .procedure,
                gateway: seed.gateway,
                description: nil,
                isStub: false,
                itemCount: 4
            )
        }
        let clusters = clusterSeeds.map { seed in
            let clusterSkills = skills.filter { $0.clusterId == seed.id }
            return LearningCluster(
                clusterId: seed.id,
                name: seed.name,
                strandId: seed.strand,
                skillIds: clusterSkills.map(\.skillId),
                lowestGrade: clusterSkills.map(\.grade).min(),
                highestGrade: clusterSkills.map(\.grade).max(),
                gatewaySkillIds: clusterSkills.filter(\.gateway).map(\.skillId)
            )
        }
        let strands = strandSeeds.map { seed in
            let strandClusters = clusters.filter { $0.strandId == seed.id }
            return LearningStrand(
                strandId: seed.id,
                name: seed.name,
                clusterIds: strandClusters.map(\.clusterId),
                skillCount: strandClusters.reduce(0) { $0 + $1.skillIds.count }
            )
        }
        let edges = edgeSeeds.map { seed in
            LearningEdge(skillId: seed.skill, prerequisiteSkillId: seed.requires, strength: seed.strength, weight: seed.strength == .essential ? 0.8 : 0.4, conf: 0.9)
        }
        return LearningGraphView(
            contentHash: "sha256:sample",
            graphVersion: "sha256:sample-learner",
            strands: strands,
            clusters: clusters,
            skills: skills,
            edges: edges,
            routes: routes.tracks.flatMap(\.routes).map { LearningRouteSummary(routeId: $0.routeId, name: $0.name, track: $0.track) }
        )
    }()

    // MARK: - Routes

    private static let diplomaC20 = LearningFrameworkSummary(frameworkId: "DTE-C20", board: "DTE Karnataka", name: "Diploma, C-20 scheme", level: .diploma)
    private static let diplomaC25 = LearningFrameworkSummary(frameworkId: "DTE-C25", board: "DTE Karnataka", name: "Diploma, C-25 scheme", level: .diploma)
    private static let visvesvaraya = LearningFrameworkSummary(frameworkId: "VTU-2025", board: "VTU", name: "VTU first year, 2025 scheme", level: .be)
    private static let rashtreeya = LearningFrameworkSummary(frameworkId: "RVCE-2025", board: "RVCE", name: "RVCE first year, 2025 scheme", level: .be)

    static let routes: LearningRoutes = {
        let originQuestion = RouteQuestion(questionId: "origin", prompt: "Which diploma scheme did you study?", choices: [
            RouteQuestionChoice(choiceId: "DTE-C20", label: "C-20", detail: "Diplomas started 2020 to 2024"),
            RouteQuestionChoice(choiceId: "DTE-C25", label: "C-25", detail: "Diplomas started from 2025"),
        ])
        let destinationQuestion = RouteQuestion(questionId: "destination", prompt: "Where are you joining engineering?", choices: [
            RouteQuestionChoice(choiceId: "VTU-2025", label: "A VTU college", detail: nil),
            RouteQuestionChoice(choiceId: "RVCE-2025", label: "RVCE", detail: nil),
        ])
        let lateralRoutes = [(diplomaC20, visvesvaraya), (diplomaC20, rashtreeya), (diplomaC25, visvesvaraya), (diplomaC25, rashtreeya)].map { origin, destination in
            LearningRouteOption(
                routeId: "lateral-\(origin.frameworkId.lowercased())-\(destination.frameworkId.lowercased())",
                name: "\(origin.name) to \(destination.name)",
                track: .lateral,
                origin: [origin],
                destination: [destination],
                goalSkillCount: 24,
                scopeSkillCount: 31,
                answers: ["origin": origin.frameworkId, "destination": destination.frameworkId]
            )
        }
        return LearningRoutes(
            graph: graphStatus,
            tracks: [
                LearningTrackOption(
                    track: .lateral,
                    title: "Diploma to engineering",
                    summary: "You finished a diploma and are joining BE in the second year.",
                    available: true,
                    unavailableReason: nil,
                    questions: [originQuestion, destinationQuestion],
                    routes: lateralRoutes
                ),
                LearningTrackOption(
                    track: .boardSwitch,
                    title: "Changing boards",
                    summary: "You're moving from one school board to another.",
                    available: false,
                    unavailableReason: "Coming after the diploma route.",
                    questions: [],
                    routes: []
                ),
                LearningTrackOption(
                    track: .catchUp,
                    title: "Catching up",
                    summary: "You want to fill gaps from earlier classes.",
                    available: false,
                    unavailableReason: "Coming after changing boards.",
                    questions: [],
                    routes: []
                ),
            ],
            currentRouteId: lateralRoutes[0].routeId
        )
    }()

    // MARK: - The student

    static let student = LearningStudent(
        studentId: "stu-SAMPLE0001",
        track: .lateral,
        routeId: routes.tracks[0].routes[0].routeId,
        routeName: routes.tracks[0].routes[0].name,
        createdAt: "2026-11-02T10:00:00.000Z",
        exam: ExamCountdown(date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25),
        profileAnswers: ["medium": "english", "academic-year": "2026-27"]
    )

    // MARK: - The explanation language

    /// A lateral-entry student who hasn't chosen: English (stage 3), "Move toward English" on.
    static let languageProfileEnglish = LearnerLanguageProfile(explanationLanguage: .english, englishStage: 3, moveTowardEnglish: true, changedAt: nil)
    /// Kannada at lateral entry's starting stage (mostly English, Kannada to re-explain).
    static let languageProfileKannada = LearnerLanguageProfile(
        explanationLanguage: .kannada,
        englishStage: 2,
        moveTowardEnglish: true,
        changedAt: "2026-11-12T18:00:00.000Z"
    )

    /// The bridge's speechChoiceFor("english").
    static let speechChoiceEnglish = LearnerSpeechChoice(
        speechToText: LearnerSpeechToTextChoice(model: .scribeV2Realtime, languageCode: "en", multilingualMode: false, onDeviceLocale: "en-IN"),
        textToSpeech: LearnerTextToSpeechChoice(model: .elevenFlashV2_5, transport: .multiContextSocket, languageCode: nil)
    )

    /// The bridge's speechChoiceFor("kannada"): Kannada speaks over Text to Dialogue with v4 Turbo.
    static let speechChoiceKannada = speechChoice(for: .kannada)

    /// What the bridge's speechChoiceFor(language) answers with its default options
    /// (bridge/src/languages/speechLanguages.ts), for previews and snapshots only:
    /// the app always takes the real one from the bridge.
    static func speechChoice(for language: ExplanationLanguage) -> LearnerSpeechChoice {
        let code: String = switch language {
        case .kannada, .kannadaEnglish: "kn"
        case .hindi, .hindiEnglish: "hi"
        case .english, .unrecognized: "en"
        }
        let isMix = language == .kannadaEnglish || language == .hindiEnglish
        let isKannada = code == "kn"
        return LearnerSpeechChoice(
            speechToText: LearnerSpeechToTextChoice(model: .scribeV2Realtime, languageCode: code, multilingualMode: false, onDeviceLocale: "\(code)-IN"),
            textToSpeech: LearnerTextToSpeechChoice(
                model: isKannada ? .elevenV4Turbo : .elevenFlashV2_5,
                transport: isKannada ? .textToDialogue : .multiContextSocket,
                // A mix leaves the language unset (the model detects it), as English does.
                languageCode: code == "en" || isMix ? nil : code
            )
        )
    }

    /// Each skill's status for the sample student: Class 8 solid, a Class 9 gap, calculus under way.
    private static let sampleStatuses: [String: LearnerSkillStatus] = [
        "ALG.NUM.FRACTIONS": .mastered, "ALG.NUM.INDICES": .mastered, "ALG.NUM.SURDS": .unknown,
        "ALG.LIN.SOLVE": .mastered, "ALG.LIN.SIMULTANEOUS": .known, "ALG.QUAD.STANDARD-FORM": .due,
        "ALG.QUAD.FACTOR": .learning, "ALG.QUAD.FORMULA": .unknown, "ALG.LOG.LAWS": .ready,
        "ALG.LOG.AP": .known, "ALG.LOG.BINOMIAL": .ready, "TRIG.RATIOS.BASIC": .mastered,
        "TRIG.RATIOS.STANDARD": .due, "TRIG.RATIOS.RADIANS": .uncertain, "TRIG.IDENT.PYTHAGOREAN": .known,
        "TRIG.IDENT.COMPOUND": .ready, "TRIG.IDENT.DISTANCE": .mastered, "TRIG.IDENT.LINE": .known,
        "CALC.DIFF.LIMITS": .uncertain, "CALC.DIFF.POWER-RULE": .learning, "CALC.DIFF.PRODUCT-RULE": .unknown,
        "CALC.DIFF.CHAIN-RULE": .unknown, "CALC.DIFF.DOMAIN": .uncertain, "CALC.INT.STANDARD": .unknown,
        "CALC.INT.PARTS": .unknown, "CALC.INT.DEFINITE": .unknown, "ENG.LINALG.DETERMINANT": .ready,
        "ENG.LINALG.RANK": .unknown, "ENG.LINALG.PARTIAL": .unknown, "ENG.LINALG.SEPARABLE": .unknown,
        "ENG.LINALG.LINEAR-ODE": .unknown,
    ]

    private static func probability(for status: LearnerSkillStatus) -> Double {
        switch status {
        case .mastered, .due: 0.97
        case .known: 0.86
        case .learning: 0.62
        case .ready, .uncertain: 0.5
        case .unknown: 0.14
        case .unrecognized: 0.5
        }
    }

    static let learner: LearnerState = {
        let skills = skillSeeds.map { seed in
            let status = sampleStatuses[seed.id] ?? .uncertain
            let knowledge: LearnerKnowledgeClass = switch status {
            case .mastered, .due, .known: .known
            case .unknown: .unknown
            default: .uncertain
            }
            return LearnerSkillState(
                skillId: seed.id,
                probability: probability(for: status),
                status: status,
                knowledge: knowledge,
                dueAt: status == .due ? "2026-11-12T08:00:00.000Z" : (status == .mastered ? "2026-11-20T08:00:00.000Z" : nil),
                isDue: status == .due,
                directAttempts: status == .mastered || status == .due ? 4 : (status == .learning ? 2 : 0),
                unaidedAttempts: status == .mastered || status == .due ? 3 : 0,
                activeMisconceptionIds: seed.id == "ALG.QUAD.FACTOR" ? ["MIS.ALG.QUAD.FACTOR.ROOT-SIGN"] : [],
                lastPractisedAt: status == .learning ? "2026-11-12T18:20:00.000Z" : nil,
                inScope: true
            )
        }
        var statusCounts: [String: Int] = [:]
        for skill in skills { statusCounts[skill.status.rawValue, default: 0] += 1 }
        return LearnerState(
            graph: graphStatus,
            student: student,
            skills: skills,
            statusCounts: statusCounts,
            goalSkillIds: skillSeeds.filter { $0.grade >= 12 }.map(\.id),
            readySkillIds: skills.filter { $0.status == .ready }.map(\.skillId),
            nextSkillIds: ["ALG.NUM.SURDS", "ALG.LOG.LAWS", "ENG.LINALG.DETERMINANT"],
            latestPlacement: PlacementOverview(placementId: "placement-sample", status: .finished, startedAt: "2026-11-02T10:05:00.000Z", finishedAt: "2026-11-03T17:40:00.000Z", answeredCount: 28, aboutTotal: 30),
            languageProfile: languageProfileEnglish,
            speech: speechChoiceEnglish
        )
    }()

    static let learnerBeforeEnrolment = LearnerState(
        graph: graphStatus,
        student: nil,
        skills: [],
        statusCounts: [:],
        goalSkillIds: [],
        readySkillIds: [],
        nextSkillIds: [],
        latestPlacement: nil,
        languageProfile: LearnerLanguageProfile(explanationLanguage: .english, englishStage: 3, moveTowardEnglish: false, changedAt: nil),
        speech: speechChoiceEnglish
    )

    // MARK: - Items

    static let multipleChoiceItem = PresentedItem(
        itemId: "ALG.QUAD.FACTOR.SAMPLE1",
        skillId: "ALG.QUAD.FACTOR",
        kind: .mcq,
        difficulty: 1,
        promptMarkdown: "Which values of $x$ solve $x^2 - 5x + 6 = 0$?",
        choices: [
            PresentedChoice(choiceId: "choice-sample-a", latex: "x = -2, x = -3"),
            PresentedChoice(choiceId: "choice-sample-b", latex: "x = 2, x = 3"),
            PresentedChoice(choiceId: "choice-sample-c", latex: "x = 1, x = 6"),
            PresentedChoice(choiceId: "choice-sample-d", latex: "x = -1, x = 6"),
        ],
        answerFormat: AnswerFormat(kind: .choice, hint: "Pick one answer.", exampleLatex: nil),
        gradedByCode: true,
        hintLevels: [1, 2, 4]
    )

    static let expressionItem = PresentedItem(
        itemId: "CALC.DIFF.POWER-RULE.SAMPLE2",
        skillId: "CALC.DIFF.POWER-RULE",
        kind: .expression,
        difficulty: 2,
        promptMarkdown: "Differentiate $y = 4x^3 - 5x + 2$ with respect to $x$.",
        choices: nil,
        answerFormat: AnswerFormat(kind: .expression, hint: "The derivative, as an expression.", exampleLatex: nil),
        gradedByCode: true,
        hintLevels: [1, 2, 3, 4]
    )

    // MARK: - Placement

    static let placementInProgress = PlacementState(
        placementId: "placement-sample",
        status: .inProgress,
        startedAt: "2026-11-13T08:40:00.000Z",
        answeredCount: 6,
        aboutTotal: 30,
        sitting: 1,
        question: PlacementQuestionView(questionNumber: 7, item: multipleChoiceItem, strandName: "Algebra")
    )

    static let placementResult: PlacementResultView = {
        func note(_ skillID: String, unlocking count: Int, neverTaught: Bool) -> FoundationBreakView {
            let seed = skillSeeds.first { $0.id == skillID }!
            return FoundationBreakView(
                skillId: seed.id,
                name: seed.name,
                clusterId: seed.cluster,
                strandId: String(seed.cluster.prefix { $0 != "." }),
                grade: seed.grade,
                gradeLabel: gradeLabel(seed.grade),
                neverTaughtBefore: neverTaught,
                unlockedGoalSkillCount: count
            )
        }
        let breaks = [
            note("ALG.NUM.SURDS", unlocking: 3, neverTaught: false),
            note("CALC.DIFF.POWER-RULE", unlocking: 9, neverTaught: false),
            note("ALG.LOG.LAWS", unlocking: 2, neverTaught: true),
        ]
        return PlacementResultView(
            placementId: "placement-sample",
            startedAt: "2026-11-02T10:05:00.000Z",
            finishedAt: "2026-11-03T17:40:00.000Z",
            questionsAsked: 28,
            scopeSize: 31,
            classifiedShare: 0.81,
            knownCount: 13,
            unknownCount: 12,
            uncertainCount: 6,
            foundationBreaks: breaks,
            clusters: [
                PlacementClusterView(clusterId: "ALG.NUM", name: "Numbers and indices", strandId: "ALG", verdict: .mixed, skillCount: 3, knownCount: 2, unknownCount: 1, uncertainCount: 0, gapsFromGradeLabel: "Class 9", routeGapCount: 0, gapSkillIds: ["ALG.NUM.SURDS"]),
                PlacementClusterView(clusterId: "ALG.LIN", name: "Linear equations", strandId: "ALG", verdict: .solid, skillCount: 2, knownCount: 2, unknownCount: 0, uncertainCount: 0, gapsFromGradeLabel: nil, routeGapCount: 0, gapSkillIds: []),
                PlacementClusterView(clusterId: "CALC.DIFF", name: "Differentiation", strandId: "CALC", verdict: .gap, skillCount: 5, knownCount: 0, unknownCount: 3, uncertainCount: 2, gapsFromGradeLabel: "Class 11", routeGapCount: 1, gapSkillIds: ["CALC.DIFF.POWER-RULE", "CALC.DIFF.PRODUCT-RULE", "CALC.DIFF.CHAIN-RULE"]),
                PlacementClusterView(clusterId: "TRIG.RATIOS", name: "Trigonometric ratios", strandId: "TRIG", verdict: .uncertain, skillCount: 3, knownCount: 1, unknownCount: 0, uncertainCount: 2, gapsFromGradeLabel: nil, routeGapCount: 0, gapSkillIds: []),
            ],
            gapsByGrade: [
                PlacementGradeView(grade: 8, gradeLabel: "Class 8", known: 3, unknown: 0, uncertain: 0),
                PlacementGradeView(grade: 9, gradeLabel: "Class 9", known: 1, unknown: 1, uncertain: 0),
                PlacementGradeView(grade: 10, gradeLabel: "Class 10", known: 6, unknown: 2, uncertain: 1),
                PlacementGradeView(grade: 11, gradeLabel: "Class 11", known: 2, unknown: 2, uncertain: 4),
                PlacementGradeView(grade: 12, gradeLabel: "Class 12", known: 1, unknown: 5, uncertain: 1),
                PlacementGradeView(grade: 13, gradeLabel: "BE semester 1", known: 0, unknown: 2, uncertain: 0),
            ],
            nextSkills: breaks.map {
                PlacementNextSkill(skillId: $0.skillId, name: $0.name, clusterId: $0.clusterId, strandId: $0.strandId, grade: $0.grade, gradeLabel: $0.gradeLabel, unlockedGoalSkillCount: $0.unlockedGoalSkillCount)
            },
            readySkillIds: ["ALG.LOG.LAWS", "ENG.LINALG.DETERMINANT", "TRIG.IDENT.COMPOUND"]
        )
    }()

    // MARK: - Practice and reviews

    static let practiceAttemptMultipleChoice = LearningAttempt(
        attemptId: "attempt-sample-1",
        mode: .practice,
        item: multipleChoiceItem,
        skill: AttemptSkill(skillId: "ALG.QUAD.FACTOR", name: "Solve a quadratic by factorising", gradeLabel: "Class 10", clusterName: "Quadratics"),
        detail: "Class 10 · 2 of 5",
        triesUsed: 0,
        maximumTries: 2,
        hintsGiven: [],
        nextHintLevel: 1,
        finished: false,
        review: nil,
        startedAt: sampleTime
    )

    static let practiceAttemptExpression = LearningAttempt(
        attemptId: "attempt-sample-2",
        mode: .practice,
        item: expressionItem,
        skill: AttemptSkill(skillId: "CALC.DIFF.POWER-RULE", name: "The power rule", gradeLabel: "Class 11", clusterName: "Differentiation"),
        detail: "Class 11 · 1 of 5",
        triesUsed: 1,
        maximumTries: 2,
        hintsGiven: [ItemHint(level: 1, title: "The idea", markdown: "This uses **the power rule**: $\\frac{d}{dx}x^n = nx^{n-1}$.", isFullSolution: false)],
        nextHintLevel: 2,
        finished: false,
        review: nil,
        startedAt: sampleTime
    )

    /// Before any try, the idea and the first step given: the worked solution waits for a try
    /// (plan §5 rule 7), so there's no next hint yet, but more comes after a try.
    static let practiceAttemptHintsAfterTry = LearningAttempt(
        attemptId: "attempt-sample-3",
        mode: .practice,
        item: multipleChoiceItem,
        skill: AttemptSkill(skillId: "ALG.QUAD.FACTOR", name: "Solve a quadratic by factorising", gradeLabel: "Class 10", clusterName: "Quadratics"),
        detail: "Class 10 · 3 of 5",
        triesUsed: 0,
        maximumTries: 2,
        hintsGiven: [
            ItemHint(level: 1, title: "The idea", markdown: "This uses **Solve a quadratic by factorising**.", isFullSolution: false),
            ItemHint(level: 2, title: "First step", markdown: "Start like this: $(x - 2)(x - 3) = 0$", isFullSolution: false),
        ],
        nextHintLevel: nil,
        moreHintsAfterTry: true,
        finished: false,
        review: nil,
        startedAt: sampleTime
    )

    static let feedbackIncorrect = AnswerFeedback(
        itemId: multipleChoiceItem.itemId,
        verdict: .incorrect,
        feedbackMarkdown: "Not quite. Check your method on this one.",
        chosenChoiceId: "choice-sample-a",
        misconception: MisconceptionNote(
            misconceptionId: "MIS.ALG.QUAD.FACTOR.ROOT-SIGN",
            text: "Takes the roots' signs straight from the factors, so (x − 2)(x − 3) = 0 gives x = −2, −3.",
            remediation: "Set each factor to zero and solve it: x − 2 = 0 means x = 2."
        ),
        solution: nil,
        recorded: true
    )

    static let feedbackCorrectWithSolution = AnswerFeedback(
        itemId: multipleChoiceItem.itemId,
        verdict: .correct,
        feedbackMarkdown: "That's right.",
        chosenChoiceId: "choice-sample-b",
        misconception: nil,
        solution: ItemSolution(answerLatex: "x = 2, x = 3", correctChoiceId: "choice-sample-b", stepsMarkdown: ["$(x - 2)(x - 3) = 0$", "$x = 2$ or $x = 3$"]),
        recorded: true
    )

    static let reviewAttempt = LearningAttempt(
        attemptId: "attempt-sample-review",
        mode: .review,
        item: PresentedItem(
            itemId: "ALG.QUAD.STANDARD-FORM.SAMPLE3",
            skillId: "ALG.QUAD.STANDARD-FORM",
            kind: .expression,
            difficulty: 1,
            promptMarkdown: "Write $(x + 4)(x - 1) = 0$ in the form $ax^2 + bx + c = 0$.",
            choices: nil,
            answerFormat: AnswerFormat(kind: .equation, hint: "An equation.", exampleLatex: "y = 3x + 1"),
            gradedByCode: true,
            hintLevels: [1, 2, 4]
        ),
        skill: AttemptSkill(skillId: "ALG.QUAD.STANDARD-FORM", name: "Write a quadratic in standard form", gradeLabel: "Class 10", clusterName: "Quadratics"),
        detail: "Review 1 of 3",
        triesUsed: 0,
        // Reviews have one graded try (the FSRS rating is of that try).
        maximumTries: 1,
        hintsGiven: [],
        nextHintLevel: 1,
        finished: false,
        review: ReviewCardInfo(dueAt: "2026-11-12T08:00:00.000Z", lastReviewedAt: "2026-11-05T08:00:00.000Z"),
        startedAt: sampleTime
    )

    // MARK: - Today

    static let heroReady = TodayHero(
        state: .ready,
        estimatedMinutes: 28,
        planPreview: [
            PlanPreviewItem(kind: .quickWin, skillId: "ALG.LIN.SOLVE", title: "Quick win: Solve a linear equation", estimatedMinutes: 2),
            PlanPreviewItem(kind: .review, skillId: "ALG.QUAD.STANDARD-FORM", title: "Review: Write a quadratic in standard form", estimatedMinutes: 3),
            PlanPreviewItem(kind: .newSkill, skillId: "ALG.NUM.SURDS", title: "New: Simplify surds", estimatedMinutes: 12),
            PlanPreviewItem(kind: .noHelpCheck, skillId: "ALG.NUM.SURDS", title: "On your own: Simplify surds", estimatedMinutes: 3),
            PlanPreviewItem(kind: .retrieval, skillId: nil, title: "Retrieval: 3 questions", estimatedMinutes: 4.5),
        ],
        placementAnsweredCount: nil,
        placementAboutTotal: nil,
        nextReviewAt: nil,
        message: nil
    )

    static let heroNeedsRoute = TodayHero(state: .needsRoute, estimatedMinutes: nil, planPreview: [], placementAnsweredCount: nil, placementAboutTotal: nil, nextReviewAt: nil, message: nil)

    static let heroPlacementInProgress = TodayHero(state: .placementInProgress, estimatedMinutes: nil, planPreview: [], placementAnsweredCount: 6, placementAboutTotal: 30, nextReviewAt: nil, message: nil)

    static let heroGraphNotReady = TodayHero(
        state: .graphNotReady,
        estimatedMinutes: nil,
        planPreview: [],
        placementAnsweredCount: nil,
        placementAboutTotal: nil,
        nextReviewAt: nil,
        message: graphStatusBuilding.message
    )

    /// 84 days ending on the sample day (13 Nov 2026), a few rest days, a four-day streak now.
    static let activityDays: [ActivityDay] = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kolkata") ?? .current
        let lastDay = calendar.date(from: DateComponents(year: 2026, month: 11, day: 13)) ?? Date(timeIntervalSince1970: 1_794_528_000)
        return (0..<84).map { index in
            let daysBack = 83 - index
            let date = calendar.date(byAdding: .day, value: -daysBack, to: lastDay) ?? lastDay
            let isRest = daysBack == 4 || daysBack == 11 || (daysBack > 20 && (daysBack % 3 == 0 || daysBack % 7 == 1))
            let minutes = isRest ? 0 : Double(12 + (index * 7) % 26)
            return ActivityDay(date: LearningController.calendarDayString(for: date, calendar: calendar), minutes: minutes, active: !isRest)
        }
    }()

    static func today(hero: TodayHero = heroReady, graph: LearningGraphStatus = graphStatus) -> TodaySummary {
        TodaySummary(
            graph: graph,
            generatedAt: sampleTime,
            hero: hero,
            dueReviews: DueReviews(count: 3, skills: [
                DueReviewSkill(skillId: "ALG.QUAD.STANDARD-FORM", name: "Write a quadratic in standard form", gradeLabel: "Class 10", dueAt: "2026-11-12T08:00:00.000Z"),
                DueReviewSkill(skillId: "TRIG.RATIOS.STANDARD", name: "Values at 30°, 45° and 60°", gradeLabel: "Class 10", dueAt: "2026-11-12T20:00:00.000Z"),
                DueReviewSkill(skillId: "ALG.NUM.INDICES", name: "Laws of indices", gradeLabel: "Class 8", dueAt: "2026-11-13T07:00:00.000Z"),
            ]),
            streak: StreakSummary(current: 4, longest: 9, activeToday: true, days: activityDays),
            gapsFixedThisWeek: GapsFixed(count: 2, skills: [
                FixedGap(skillId: "ALG.NUM.FRACTIONS", name: "Add and subtract fractions", fromGradeLabel: "Class 8", fixedAt: "2026-11-10T17:30:00.000Z"),
                FixedGap(skillId: "TRIG.IDENT.DISTANCE", name: "Distance between two points", fromGradeLabel: "Class 9", fixedAt: "2026-11-12T18:05:00.000Z"),
            ]),
            exam: student.exam,
            progress: ProgressSummary(
                strands: [
                    StrandProgress(strandId: "ALG", name: "Algebra", skillCount: 11, masteredCount: 4, knownCount: 2, share: 6.0 / 11.0),
                    StrandProgress(strandId: "TRIG", name: "Geometry and trigonometry", skillCount: 7, masteredCount: 3, knownCount: 2, share: 5.0 / 7.0),
                    StrandProgress(strandId: "CALC", name: "Calculus", skillCount: 8, masteredCount: 0, knownCount: 0, share: 0),
                    StrandProgress(strandId: "ENG", name: "Engineering maths", skillCount: 5, masteredCount: 0, knownCount: 0, share: 0),
                ],
                weeklyMinutes: [
                    WeeklyMinutes(weekStart: "2026-09-21", minutes: 0),
                    WeeklyMinutes(weekStart: "2026-09-28", minutes: 0),
                    WeeklyMinutes(weekStart: "2026-10-05", minutes: 35),
                    WeeklyMinutes(weekStart: "2026-10-12", minutes: 62),
                    WeeklyMinutes(weekStart: "2026-10-19", minutes: 48),
                    WeeklyMinutes(weekStart: "2026-10-26", minutes: 90),
                    WeeklyMinutes(weekStart: "2026-11-02", minutes: 124),
                    WeeklyMinutes(weekStart: "2026-11-09", minutes: 96),
                ],
                activeMisconceptions: [
                    ActiveMisconception(
                        misconceptionId: "MIS.ALG.QUAD.FACTOR.ROOT-SIGN",
                        text: "Takes the roots' signs straight from the factors.",
                        skillId: "ALG.QUAD.FACTOR",
                        skillName: "Solve a quadratic by factorising",
                        lastSeenAt: "2026-11-12T18:20:00.000Z",
                        evidenceCount: 3,
                        isRecurring: true
                    ),
                    ActiveMisconception(
                        misconceptionId: "MIS.CALC.DIFF.POWER-RULE.CONSTANT",
                        text: "Keeps the constant term when differentiating.",
                        skillId: "CALC.DIFF.POWER-RULE",
                        skillName: "The power rule",
                        lastSeenAt: "2026-11-11T17:00:00.000Z"
                    ),
                ],
                placementComparison: PlacementComparison(knownShareAtPlacement: 0.42, knownShareNow: 0.55)
            )
        )
    }

    // MARK: - Tutor session

    static let tutorCard = TutorPracticeCard(
        itemId: "ALG.NUM.SURDS.SAMPLE4",
        skillId: "ALG.NUM.SURDS",
        skillName: "Simplify surds",
        detail: "3 of 5",
        item: PresentedItem(
            itemId: "ALG.NUM.SURDS.SAMPLE4",
            skillId: "ALG.NUM.SURDS",
            kind: .expression,
            difficulty: 1,
            promptMarkdown: "Simplify $\\sqrt{72}$.",
            choices: nil,
            answerFormat: AnswerFormat(kind: .expression, hint: "An expression.", exampleLatex: "3x^2 + 2x - 1"),
            gradedByCode: true,
            hintLevels: [1, 2, 3, 4]
        ),
        purpose: .guided,
        offersHelp: true,
        shownStepsMarkdown: ["$72 = 36 \\times 2$"]
    )

    static let tutorState = TutorStateView(
        chatSessionId: "chat-sample-tutor",
        tutorSessionId: "session-sample-tutor",
        status: .running,
        language: .english,
        startedAt: "2026-11-13T08:50:00.000Z",
        updatedAt: sampleTime,
        sessionMinutes: 30,
        estimatedMinutes: 28,
        segments: heroReady.planPreview.enumerated().map { index, preview in
            TutorSegmentView(
                index: index,
                kind: preview.kind,
                skillIds: preview.skillId.map { [$0] } ?? ["ALG.LIN.SOLVE", "ALG.NUM.SURDS"],
                title: preview.title,
                estimatedMinutes: preview.estimatedMinutes,
                state: index < 2 ? .done : (index == 2 ? .current : .upcoming),
                result: index == 0 ? .correct : (index == 1 ? .correct : nil)
            )
        },
        segmentNumber: 3,
        segmentCount: 5,
        step: .guidedPractice,
        skillId: "ALG.NUM.SURDS",
        skillName: "Simplify surds",
        returnsToSkillName: nil,
        card: tutorCard,
        allowedHintLevel: 2,
        maximumHintLevel: 3,
        mayRevealAnswer: false,
        remediation: .none,
        retrieval: nil
    )

    static let tutorSummary = TutorSessionSummaryView(
        chatSessionId: "chat-sample-tutor",
        tutorSessionId: "session-sample-tutor",
        endedEarly: false,
        minutes: 27,
        segments: [
            TutorSegmentSummary(kind: .quickWin, skillId: "ALG.LIN.SOLVE", skillName: "Solve a linear equation", result: .correct),
            TutorSegmentSummary(kind: .review, skillId: "ALG.QUAD.STANDARD-FORM", skillName: "Write a quadratic in standard form", result: .correct),
            TutorSegmentSummary(kind: .newSkill, skillId: "ALG.NUM.SURDS", skillName: "Simplify surds", result: .checked),
        ],
        masteredSkillIds: [],
        deferredSkillIds: [],
        resumeSkillId: nil
    )
}
