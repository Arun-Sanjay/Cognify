//
//  LearningProtocol.swift
//  Cognify
//
//  Mirrors of the learning protocol's types (bridge/src/learning/
//  learningProtocol.ts; the guide is docs/learning-protocol.md): the graph,
//  the student, placement, practice, reviews, Today, data export and the
//  tutor session that runs inside a chat. Foundation only, so the decoding
//  checks (tools/swift-checks/LearningProtocolChecks.swift) compile it alone.
//
//  Decoding is tolerant on purpose, because the bridge and the app are
//  built at different times: unknown fields are ignored (Codable's default),
//  optional fields may be missing, and every string enum decodes a value it
//  doesn't know as `.unrecognized` instead of failing the whole reply.
//
//  Property names are the JSON keys (skillId, routeId), like the rest of the
//  protocol mirrors in ClaudeBridgeClient.swift.
//

import Foundation

// MARK: - Tolerant enums

/// A string enum from the bridge that may gain cases: an unknown value decodes as `unrecognized`.
protocol LearningWireEnum: RawRepresentable, Codable, Hashable where RawValue == String {
    static var unrecognized: Self { get }
}

extension LearningWireEnum {
    init(from decoder: Decoder) throws {
        let rawValue = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: rawValue) ?? Self.unrecognized
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

// MARK: - Errors

enum LearningErrorCode: String, LearningWireEnum {
    case notBuiltYet = "not-built-yet"
    case graphMissing = "graph-missing"
    case graphNotReady = "graph-not-ready"
    case learnerDataUnavailable = "learner-data-unavailable"
    case noStudent = "no-student"
    case unknownRoute = "unknown-route"
    case placementInProgress = "placement-in-progress"
    case noPlacement = "no-placement"
    case notFound = "not-found"
    case invalidRequest = "invalid-request"
    case noItems = "no-items"
    case conflict
    case notConfirmed = "not-confirmed"
    case noTutorSession = "no-tutor-session"
    case unrecognized
}

// MARK: - The graph

enum LearningGraphState: String, LearningWireEnum {
    /// No graph/build/graph.json.
    case missing
    /// A skeleton: the authors are still writing it.
    case building
    case ready
    /// There, but couldn't be read.
    case unreadable
    case unrecognized
}

struct LearningGraphCounts: Codable, Equatable {
    var strands: Int
    var clusters: Int
    var skills: Int
    var stubs: Int
    var edges: Int
    var items: Int
    var routes: Int
}

struct LearningGraphStatus: Codable, Equatable {
    var status: LearningGraphState
    var contentHash: String?
    var graphVersion: String?
    var counts: LearningGraphCounts?
    var fileModifiedAt: String?
    var loadedAt: String?
    /// Plain words to show when it isn't ready; nil when ready.
    var message: String?

    var isReady: Bool { status == .ready }
}

enum LearningSkillKind: String, LearningWireEnum {
    case concept
    case procedure
    case representation
    case unrecognized
}

enum LearningEdgeStrength: String, LearningWireEnum {
    case essential
    case helpful
    case unrecognized
}

struct LearningStrand: Codable, Equatable, Identifiable {
    var strandId: String
    var name: String
    var clusterIds: [String]
    var skillCount: Int
    var id: String { strandId }
}

struct LearningCluster: Codable, Equatable, Identifiable {
    var clusterId: String
    var name: String
    var strandId: String
    var skillIds: [String]
    var lowestGrade: Int?
    var highestGrade: Int?
    var gatewaySkillIds: [String]
    var id: String { clusterId }
}

struct LearningSkill: Codable, Equatable, Identifiable {
    var skillId: String
    var name: String
    var clusterId: String
    var strandId: String
    /// 5–12 school class, 13 BE semester 1, 14 BE semester 2.
    var grade: Int
    /// "Class 8", "BE semester 1".
    var gradeLabel: String
    var kind: LearningSkillKind
    var gateway: Bool
    var description: String?
    var isStub: Bool
    var itemCount: Int
    var id: String { skillId }
}

/// `skillId` requires `prerequisiteSkillId`.
struct LearningEdge: Codable, Equatable {
    var skillId: String
    var prerequisiteSkillId: String
    var strength: LearningEdgeStrength
    var weight: Double
    var conf: Double
}

struct LearningRouteSummary: Codable, Equatable, Identifiable {
    var routeId: String
    var name: String
    var track: LearningTrack
    var id: String { routeId }
}

struct LearningGraphView: Codable, Equatable {
    var contentHash: String
    var graphVersion: String
    var strands: [LearningStrand]
    var clusters: [LearningCluster]
    var skills: [LearningSkill]
    var edges: [LearningEdge]
    var routes: [LearningRouteSummary]

    func skill(withID skillID: String) -> LearningSkill? { skills.first { $0.skillId == skillID } }
    func cluster(withID clusterID: String) -> LearningCluster? { clusters.first { $0.clusterId == clusterID } }
    func strand(withID strandID: String) -> LearningStrand? { strands.first { $0.strandId == strandID } }
}

struct GraphGetReply: Codable, Equatable {
    var graph: LearningGraphStatus
    var view: LearningGraphView?
    var unchanged: Bool
}

// MARK: - The student

/// The graph's track names (routes.yaml).
enum LearningTrack: String, LearningWireEnum {
    /// Diploma to engineering (lateral entry).
    case lateral
    case boardSwitch = "board-switch"
    case catchUp = "catch-up"
    case unrecognized
}

/// mastery.ts's statuses. `known`: placement says they know it; mastery not shown yet.
enum LearnerSkillStatus: String, LearningWireEnum {
    case unknown
    case uncertain
    case ready
    case known
    case learning
    case mastered
    case due
    case unrecognized
}

enum LearnerKnowledgeClass: String, LearningWireEnum {
    case known
    case uncertain
    case unknown
    case unrecognized
}

struct ExamCountdown: Codable, Equatable {
    /// YYYY-MM-DD.
    var date: String
    var label: String?
    var daysLeft: Int
}

struct LearningStudent: Codable, Equatable {
    var studentId: String
    var track: LearningTrack
    var routeId: String?
    var routeName: String?
    var createdAt: String
    var exam: ExamCountdown?
    /// Answers to set-up questions that pick no route (medium of instruction, academic year,
    /// catch-up goals), questionId → answer, as learner_enrol / learner_change_route gave them.
    var profileAnswers: [String: String] = [:]
}

extension LearningStudent {
    // Written out (in an extension, so the memberwise init stays) only so a
    // bridge built before set-up answers existed still decodes: no answers.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        studentId = try container.decode(String.self, forKey: .studentId)
        track = try container.decode(LearningTrack.self, forKey: .track)
        routeId = try container.decodeIfPresent(String.self, forKey: .routeId)
        routeName = try container.decodeIfPresent(String.self, forKey: .routeName)
        createdAt = try container.decode(String.self, forKey: .createdAt)
        exam = try container.decodeIfPresent(ExamCountdown.self, forKey: .exam)
        profileAnswers = try container.decodeIfPresent([String: String].self, forKey: .profileAnswers) ?? [:]
    }
}

struct LearnerSkillState: Codable, Equatable, Identifiable {
    var skillId: String
    var probability: Double
    var status: LearnerSkillStatus
    var knowledge: LearnerKnowledgeClass
    var dueAt: String?
    var isDue: Bool
    var directAttempts: Int
    var unaidedAttempts: Int
    var activeMisconceptionIds: [String]
    var lastPractisedAt: String?
    var inScope: Bool
    var id: String { skillId }
}

enum PlacementOverviewStatus: String, LearningWireEnum {
    case inProgress = "in-progress"
    case finished
    case abandoned
    case unrecognized
}

struct PlacementOverview: Codable, Equatable {
    var placementId: String
    var status: PlacementOverviewStatus
    var startedAt: String
    var finishedAt: String?
    var answeredCount: Int
    var aboutTotal: Int
}

/// learner_get's reply.
struct LearnerState: Codable, Equatable {
    var graph: LearningGraphStatus
    /// nil until the student enrols.
    var student: LearningStudent?
    var skills: [LearnerSkillState]
    /// Keyed by LearnerSkillStatus raw value.
    var statusCounts: [String: Int]
    var goalSkillIds: [String]
    var readySkillIds: [String]
    var nextSkillIds: [String]
    var latestPlacement: PlacementOverview?
    /// The language explanations are in (English at the track's default until the student chooses).
    /// nil only from a bridge built before languages.
    var languageProfile: LearnerLanguageProfile? = nil
    /// That language's speech-to-text and text-to-speech settings.
    var speech: LearnerSpeechChoice? = nil

    func skill(withID skillID: String) -> LearnerSkillState? { skills.first { $0.skillId == skillID } }
    func count(of status: LearnerSkillStatus) -> Int { statusCounts[status.rawValue] ?? 0 }
}

// MARK: - Tracks and routes

enum LearningFrameworkLevel: String, LearningWireEnum {
    case diploma
    case school
    case be
    case unrecognized
}

struct LearningFrameworkSummary: Codable, Equatable {
    var frameworkId: String
    var board: String
    var name: String
    var level: LearningFrameworkLevel
}

struct RouteQuestionChoice: Codable, Equatable, Identifiable {
    var choiceId: String
    var label: String
    var detail: String?
    var id: String { choiceId }
}

struct RouteQuestion: Codable, Equatable, Identifiable {
    var questionId: String
    var prompt: String
    var choices: [RouteQuestionChoice]
    var id: String { questionId }
}

struct LearningRouteOption: Codable, Equatable, Identifiable {
    var routeId: String
    var name: String
    var track: LearningTrack
    var origin: [LearningFrameworkSummary]
    var destination: [LearningFrameworkSummary]
    var goalSkillCount: Int
    var scopeSkillCount: Int
    /// questionId → choiceId.
    var answers: [String: String]
    var id: String { routeId }
}

struct LearningTrackOption: Codable, Equatable, Identifiable {
    var track: LearningTrack
    var title: String
    var summary: String
    var available: Bool
    var unavailableReason: String?
    var questions: [RouteQuestion]
    var routes: [LearningRouteOption]
    var id: String { track.rawValue }

    /// The routes that fit the answers given so far (questionId → choiceId).
    func routes(matching answers: [String: String]) -> [LearningRouteOption] {
        routes.filter { route in answers.allSatisfy { route.answers[$0.key] == $0.value } }
    }
}

/// routes_list's reply.
struct LearningRoutes: Codable, Equatable {
    var graph: LearningGraphStatus
    var tracks: [LearningTrackOption]
    var currentRouteId: String?
}

struct LearnerEnrolReply: Codable, Equatable {
    var learner: LearnerState
    var created: Bool
    var abandonedPlacementId: String?
}

// MARK: - The explanation language (plan §8 item 9; docs/languages/)

/// bridge/src/languages/languageTypes.ts LanguageProfile.
struct LearnerLanguageProfile: Codable, Equatable {
    var explanationLanguage: ExplanationLanguage
    /// How far along the move toward English: 0 their language with every key term glossed once
    /// a session, 1 only terms not yet known glossed, 2 mostly English, 3 English (always 3 for English).
    var englishStage: Int
    /// "Move toward English": the tutor may suggest the next stage (the app offers it, never applies it silently).
    var moveTowardEnglish: Bool
    /// ISO 8601; nil until the student changes anything.
    var changedAt: String?
    /// ISO 8601: the last "Not now" to a stage a session offered (learner_set_language `declineStageSuggestion`);
    /// the tutor counts its sessions from then before offering again. Nil when never declined, or from an older bridge.
    var stageOfferDeclinedAt: String? = nil

    static let englishStages = 0...3
}

/// learner_set_language's fields for what the student changed: only what's given is sent, so "Not now"
/// or the "Move toward English" switch leaves the language and its stage as they are
/// (docs/learning-protocol.md, "The student").
enum LearnerLanguageCommandFields {
    static func fields(
        explanationLanguage: ExplanationLanguage? = nil,
        englishStage: Int? = nil,
        moveTowardEnglish: Bool? = nil,
        declinesStageSuggestion: Bool = false
    ) -> [String: Any] {
        var fields: [String: Any] = ["type": "learner_set_language"]
        if let explanationLanguage { fields["explanationLanguage"] = explanationLanguage.rawValue }
        if let englishStage { fields["englishStage"] = englishStage }
        if let moveTowardEnglish { fields["moveTowardEnglish"] = moveTowardEnglish }
        if declinesStageSuggestion { fields["declineStageSuggestion"] = true }
        return fields
    }
}

/// languages/speechLanguages.ts ScribeModel.
enum LearnerSpeechToTextModel: String, LearningWireEnum {
    case scribeV2Realtime = "scribe_v2_realtime"
    case scribeV3Live = "scribe_v3_live"
    case unrecognized
}

/// languages/speechLanguages.ts TextToSpeechModel.
enum LearnerTextToSpeechModel: String, LearningWireEnum {
    case elevenFlashV2_5 = "eleven_flash_v2_5"
    case elevenV4Turbo = "eleven_v4_turbo"
    case unrecognized
}

/// Which ElevenLabs socket speaks it: the multi-context TTS socket
/// (ElevenLabsStreamingSpeechPlayer) or Text to Dialogue (the Kannada voice).
enum LearnerTextToSpeechTransport: String, LearningWireEnum {
    case multiContextSocket = "tts-multi-context"
    case textToDialogue = "text-to-dialogue"
    case unrecognized
}

struct LearnerSpeechToTextChoice: Codable, Equatable {
    var model: LearnerSpeechToTextModel
    /// Scribe's `language_code`: "en", "hi" or "kn".
    var languageCode: String
    /// scribe_v3_live's multilingual mode (the mixes, when trialled).
    var multilingualMode: Bool
    /// The same language for the on-device transcriber: "en-IN", "hi-IN" or "kn-IN" (OnDeviceSpeechLanguage's raw values).
    var onDeviceLocale: String
}

struct LearnerTextToSpeechChoice: Codable, Equatable {
    var model: LearnerTextToSpeechModel
    var transport: LearnerTextToSpeechTransport
    /// The socket's `language_code`; nil leaves it unset (the model detects the language), as English does.
    var languageCode: String?
}

/// languages/speechLanguages.ts SpeechChoice: how to listen and speak in the explanation language.
struct LearnerSpeechChoice: Codable, Equatable {
    var speechToText: LearnerSpeechToTextChoice
    var textToSpeech: LearnerTextToSpeechChoice
}

/// learner_set_language's reply.
struct LearnerSetLanguageReply: Codable, Equatable {
    var languageProfile: LearnerLanguageProfile
    var speech: LearnerSpeechChoice
}

// MARK: - Items as the student sees them

enum LearningItemKind: String, LearningWireEnum {
    case numeric
    case expression
    case mcq
    case solutions
    case interval
    case matrix
    case worked
    case unrecognized
}

enum AnswerFormatKind: String, LearningWireEnum {
    case choice
    case number
    case expression
    case equation
    case solutions
    case interval
    case matrix
    case working
    case unrecognized
}

struct AnswerFormat: Codable, Equatable {
    var kind: AnswerFormatKind
    /// "A number. A fraction like 3/4 or a root is fine."
    var hint: String
    var exampleLatex: String?
}

struct PresentedChoice: Codable, Equatable, Identifiable {
    var choiceId: String
    var latex: String
    var id: String { choiceId }
}

/// An item with nothing that gives its answer away.
struct PresentedItem: Codable, Equatable, Identifiable {
    var itemId: String
    var skillId: String
    var kind: LearningItemKind
    var difficulty: Int
    /// Markdown with $…$ maths.
    var promptMarkdown: String
    /// mcq only, in display order.
    var choices: [PresentedChoice]?
    var answerFormat: AnswerFormat
    /// False for worked items (the tutor or a person grades them).
    var gradedByCode: Bool
    var hintLevels: [Int]
    var id: String { itemId }

    var isMultipleChoice: Bool { !(choices ?? []).isEmpty }
}

/// What the student answered. Encodes as {"kind":"latex","latex":…}, {"kind":"choice","choiceId":…} or {"kind":"dont-know"}.
enum LearnerAnswer: Codable, Equatable {
    case latex(String)
    case choice(choiceID: String)
    case dontKnow

    private enum CodingKeys: String, CodingKey {
        case kind, latex, choiceId
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .kind) {
        case "latex": self = .latex(try container.decode(String.self, forKey: .latex))
        case "choice": self = .choice(choiceID: try container.decode(String.self, forKey: .choiceId))
        default: self = .dontKnow
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .latex(let latex):
            try container.encode("latex", forKey: .kind)
            try container.encode(latex, forKey: .latex)
        case .choice(let choiceID):
            try container.encode("choice", forKey: .kind)
            try container.encode(choiceID, forKey: .choiceId)
        case .dontKnow:
            try container.encode("dont-know", forKey: .kind)
        }
    }
}

enum AnswerVerdict: String, LearningWireEnum {
    case correct
    case incorrect
    case dontKnow = "dont-know"
    /// Couldn't be read as maths: nothing was recorded; fix it and send again.
    case unreadable
    /// Code can't grade this item: nothing was recorded.
    case cannotGrade = "cannot-grade"
    case unrecognized
}

struct MisconceptionNote: Codable, Equatable {
    var misconceptionId: String
    var text: String
    var remediation: String
    /// Different questions it has shown on since it was last put right, this one included (practice and reviews).
    var evidenceCount: Int?
}

struct ItemSolution: Codable, Equatable {
    var answerLatex: String?
    var correctChoiceId: String?
    var stepsMarkdown: [String]
}

struct AnswerFeedback: Codable, Equatable {
    var itemId: String
    var verdict: AnswerVerdict
    /// One short line; never the answer until the attempt is over.
    var feedbackMarkdown: String
    var chosenChoiceId: String?
    var misconception: MisconceptionNote?
    /// Set once the attempt is over.
    var solution: ItemSolution?
    var recorded: Bool
}

struct SkillStateChange: Codable, Equatable {
    var skillId: String
    var statusBefore: LearnerSkillStatus
    var statusAfter: LearnerSkillStatus
    var probabilityBefore: Double
    var probabilityAfter: Double
    var becameMastered: Bool
}

// MARK: - Placement

enum PlacementStateStatus: String, LearningWireEnum {
    case inProgress = "in-progress"
    /// In progress with no sitting open: Resume carries on.
    case paused
    case finished
    case abandoned
    case unrecognized
}

struct PlacementQuestionView: Codable, Equatable {
    /// "Question 7 of about 30".
    var questionNumber: Int
    var item: PresentedItem
    var strandName: String?
}

struct PlacementState: Codable, Equatable {
    var placementId: String
    var status: PlacementStateStatus
    var startedAt: String
    var answeredCount: Int
    var aboutTotal: Int
    var sitting: Int
    var question: PlacementQuestionView?
}

struct PlacementStateReply: Codable, Equatable {
    var placement: PlacementState
}

struct PlacementAnswerReply: Codable, Equatable {
    var placement: PlacementState
    /// "Got it." No right or wrong during the test.
    var acknowledgement: String
    var result: PlacementResultView?
}

struct PlacementResultReply: Codable, Equatable {
    var result: PlacementResultView
}

struct FoundationBreakView: Codable, Equatable, Identifiable {
    var skillId: String
    var name: String
    var clusterId: String
    var strandId: String
    var grade: Int
    var gradeLabel: String
    var neverTaughtBefore: Bool
    var unlockedGoalSkillCount: Int
    var id: String { skillId }
}

enum PlacementClusterVerdict: String, LearningWireEnum {
    case solid
    case gap
    case mixed
    case uncertain
    case unrecognized
}

struct PlacementClusterView: Codable, Equatable, Identifiable {
    var clusterId: String
    var name: String
    var strandId: String
    var verdict: PlacementClusterVerdict
    var skillCount: Int
    var knownCount: Int
    var unknownCount: Int
    var uncertainCount: Int
    var gapsFromGradeLabel: String?
    var routeGapCount: Int
    var gapSkillIds: [String]
    var id: String { clusterId }
}

struct PlacementGradeView: Codable, Equatable, Identifiable {
    var grade: Int
    var gradeLabel: String
    var known: Int
    var unknown: Int
    var uncertain: Int
    var id: Int { grade }
}

struct PlacementNextSkill: Codable, Equatable, Identifiable {
    var skillId: String
    var name: String
    var clusterId: String
    var strandId: String
    var grade: Int
    var gradeLabel: String
    var unlockedGoalSkillCount: Int
    var id: String { skillId }
}

/// "Where your foundations break".
struct PlacementResultView: Codable, Equatable {
    var placementId: String
    var startedAt: String
    var finishedAt: String
    var questionsAsked: Int
    var scopeSize: Int
    var classifiedShare: Double
    var knownCount: Int
    var unknownCount: Int
    var uncertainCount: Int
    var foundationBreaks: [FoundationBreakView]
    var clusters: [PlacementClusterView]
    var gapsByGrade: [PlacementGradeView]
    var nextSkills: [PlacementNextSkill]
    var readySkillIds: [String]
}

// MARK: - Practice and reviews

enum LearningAttemptMode: String, LearningWireEnum {
    case practice
    case review
    case unrecognized
}

struct ItemHint: Codable, Equatable, Identifiable {
    /// 1 the idea, 2 the first step, 3 most of the way, 4 the worked solution.
    var level: Int
    var title: String
    var markdown: String
    var isFullSolution: Bool
    var id: Int { level }
}

struct AttemptSkill: Codable, Equatable {
    var skillId: String
    var name: String
    var gradeLabel: String
    var clusterName: String?
}

struct ReviewCardInfo: Codable, Equatable {
    var dueAt: String
    var lastReviewedAt: String?
}

struct LearningAttempt: Codable, Equatable, Identifiable {
    var attemptId: String
    var mode: LearningAttemptMode
    var item: PresentedItem
    var skill: AttemptSkill
    var detail: String?
    var triesUsed: Int
    var maximumTries: Int
    var hintsGiven: [ItemHint]
    /// The next hint's level; nil when none are left, or while the next one waits for a try (plan §5 rule 7:
    /// before a graded try only the idea and the first step, never one that states the answer).
    var nextHintLevel: Int?
    /// The ladder has more after a try ("more help after you try"); false from an older bridge.
    var moreHintsAfterTry: Bool = false
    /// Over: right, I don't know, the last try, or the worked solution taken as a hint (it ends the attempt).
    var finished: Bool
    var review: ReviewCardInfo?
    var startedAt: String
    var id: String { attemptId }
}

extension LearningAttempt {
    // Written out (in an extension, so the memberwise init stays) only so a
    // bridge built before `moreHintsAfterTry` still decodes: false.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        attemptId = try container.decode(String.self, forKey: .attemptId)
        mode = try container.decode(LearningAttemptMode.self, forKey: .mode)
        item = try container.decode(PresentedItem.self, forKey: .item)
        skill = try container.decode(AttemptSkill.self, forKey: .skill)
        detail = try container.decodeIfPresent(String.self, forKey: .detail)
        triesUsed = try container.decode(Int.self, forKey: .triesUsed)
        maximumTries = try container.decode(Int.self, forKey: .maximumTries)
        hintsGiven = try container.decode([ItemHint].self, forKey: .hintsGiven)
        nextHintLevel = try container.decodeIfPresent(Int.self, forKey: .nextHintLevel)
        moreHintsAfterTry = try container.decodeIfPresent(Bool.self, forKey: .moreHintsAfterTry) ?? false
        finished = try container.decode(Bool.self, forKey: .finished)
        review = try container.decodeIfPresent(ReviewCardInfo.self, forKey: .review)
        startedAt = try container.decode(String.self, forKey: .startedAt)
    }
}

enum PracticeEmptyReason: String, LearningWireEnum {
    case noItems = "no-items"
    case nothingReady = "nothing-ready"
    case unknownSkill = "unknown-skill"
    case unrecognized
}

struct PracticeNextReply: Codable, Equatable {
    var attempt: LearningAttempt?
    var emptyReason: PracticeEmptyReason?
    var message: String?
}

struct AttemptSubmitReply: Codable, Equatable {
    var attempt: LearningAttempt
    var feedback: AnswerFeedback
    var skillChange: SkillStateChange?
}

struct AttemptHintReply: Codable, Equatable {
    var attempt: LearningAttempt
    var hint: ItemHint
}

enum ReviewRating: String, LearningWireEnum {
    case again
    case hard
    case good
    case easy
    case unrecognized
}

struct ReviewNextReply: Codable, Equatable {
    var attempt: LearningAttempt?
    var dueCount: Int
    var nextDueAt: String?
}

struct ReviewSubmitReply: Codable, Equatable {
    var attempt: LearningAttempt
    var feedback: AnswerFeedback
    var skillChange: SkillStateChange?
    var rating: ReviewRating?
    var nextDueAt: String?
    var dueCount: Int
}

// MARK: - Today

enum TodayHeroState: String, LearningWireEnum {
    case graphNotReady = "graph-not-ready"
    case needsRoute = "needs-route"
    case needsPlacement = "needs-placement"
    case placementInProgress = "placement-in-progress"
    case ready
    case allCaughtUp = "all-caught-up"
    case unrecognized
}

enum PlannedSegmentKind: String, LearningWireEnum {
    case quickWin = "quick-win"
    case review
    case newSkill = "new-skill"
    case noHelpCheck = "no-help-check"
    case retrieval
    case unrecognized
}

struct PlanPreviewItem: Codable, Equatable {
    var kind: PlannedSegmentKind
    var skillId: String?
    var title: String
    var estimatedMinutes: Double
}

struct TodayHero: Codable, Equatable {
    var state: TodayHeroState
    var estimatedMinutes: Double?
    var planPreview: [PlanPreviewItem]
    var placementAnsweredCount: Int?
    var placementAboutTotal: Int?
    var nextReviewAt: String?
    var message: String?
}

struct DueReviewSkill: Codable, Equatable, Identifiable {
    var skillId: String
    var name: String
    var gradeLabel: String
    var dueAt: String
    var id: String { skillId }
}

struct DueReviews: Codable, Equatable {
    var count: Int
    var skills: [DueReviewSkill]
}

struct ActivityDay: Codable, Equatable, Identifiable {
    /// YYYY-MM-DD.
    var date: String
    var minutes: Double
    var active: Bool
    var id: String { date }
}

struct StreakSummary: Codable, Equatable {
    var current: Int
    var longest: Int
    var activeToday: Bool
    /// The last 84 days, oldest first.
    var days: [ActivityDay]
}

struct FixedGap: Codable, Equatable, Identifiable {
    var skillId: String
    var name: String
    var fromGradeLabel: String
    var fixedAt: String
    var id: String { skillId }
}

struct GapsFixed: Codable, Equatable {
    var count: Int
    var skills: [FixedGap]
}

struct StrandProgress: Codable, Equatable, Identifiable {
    var strandId: String
    var name: String
    var skillCount: Int
    var masteredCount: Int
    var knownCount: Int
    var share: Double
    var id: String { strandId }
}

struct WeeklyMinutes: Codable, Equatable, Identifiable {
    var weekStart: String
    var minutes: Double
    var id: String { weekStart }
}

struct ActiveMisconception: Codable, Equatable, Identifiable {
    var misconceptionId: String
    var text: String
    var skillId: String
    var skillName: String
    var lastSeenAt: String
    /// Different questions it has shown on since it was last put right.
    var evidenceCount: Int = 1
    /// On two or more questions: a pattern, not a one-off.
    var isRecurring: Bool = false
    var id: String { misconceptionId }
}

struct PlacementComparison: Codable, Equatable {
    var knownShareAtPlacement: Double
    var knownShareNow: Double
}

struct ProgressSummary: Codable, Equatable {
    var strands: [StrandProgress]
    var weeklyMinutes: [WeeklyMinutes]
    var activeMisconceptions: [ActiveMisconception]
    var placementComparison: PlacementComparison?
}

struct TodaySummary: Codable, Equatable {
    var graph: LearningGraphStatus
    var generatedAt: String
    var hero: TodayHero
    var dueReviews: DueReviews
    var streak: StreakSummary
    var gapsFixedThisWeek: GapsFixed
    var exam: ExamCountdown?
    var progress: ProgressSummary
}

struct TodayGetReply: Codable, Equatable {
    var today: TodaySummary
}

// MARK: - Skill forecast

/// The knowledge tracing model's second opinion on a skill. Shown beside the learner model's view; it never changes it.
struct SkillForecast: Codable, Equatable {
    var skillId: String
    /// P(the student gets a question on this skill right now).
    var probability: Double
    /// false: one of the predictions the model is least certain of, so the app says it isn't sure.
    var isConfident: Bool
    var answersUsed: Int
    /// "simulated students".
    var trainedOn: String
}

/// Why there's no forecast.
enum SkillForecastGap: String, LearningWireEnum {
    case noModel = "no-model"
    case notCovered = "not-covered"
    case tooFewAnswers = "too-few-answers"
    case unrecognized
}

struct SkillForecastGetReply: Codable, Equatable {
    var forecast: SkillForecast?
    var gap: SkillForecastGap?
}

struct SetExamDateReply: Codable, Equatable {
    var exam: ExamCountdown?
}

// MARK: - The student's data

struct LearnerExportReply: Codable, Equatable {
    var folderPath: String
    var files: [String]
    var exportedAt: String
}

struct LearnerEraseReply: Codable, Equatable {
    var erased: Bool
    var evidenceRowsRemoved: Int
}

// MARK: - Tutor sessions

enum ExplanationLanguage: String, LearningWireEnum {
    case english
    case kannada
    case hindi
    case kannadaEnglish = "kannada-english"
    case hindiEnglish = "hindi-english"
    case unrecognized
}

enum TutorHelpKind: String, LearningWireEnum {
    case hint
    case example
    case answer
    case unrecognized
}

enum TutorStep: String, LearningWireEnum {
    case brief
    case teach
    case workedExample = "worked-example"
    case guidedPractice = "guided-practice"
    case independentCheck = "independent-check"
    case prerequisiteProbe = "prerequisite-probe"
    case practice
    case mastered
    case checked
    case deferred
    case done
    case unrecognized
}

/// What a tutor card is on screen for (tutor/practiceItemChoice.ts).
enum TutorItemPurpose: String, LearningWireEnum {
    case quickWin = "quick-win"
    case review
    case workedExample = "worked-example"
    case guided
    case independentCheck = "independent-check"
    case yourTurn = "your-turn"
    case probe
    case noHelpCheck = "no-help-check"
    case retrieval
    case unrecognized
}

enum TutorRemediationStatus: String, LearningWireEnum {
    case none
    case within
    case wrapUp = "wrap-up"
    case moveOn = "move-on"
    case unrecognized
}

enum TutorSegmentState: String, LearningWireEnum {
    case done
    case current
    case upcoming
    case unrecognized
}

enum TutorSegmentResult: String, LearningWireEnum {
    case mastered
    case checked
    case correct
    case wrong
    case deferred
    case skipped
    case stopped
    case unrecognized
}

enum TutorSessionStatus: String, LearningWireEnum {
    case notStarted = "not-started"
    case running
    case finished
    case unrecognized
}

struct TutorSegmentView: Codable, Equatable, Identifiable {
    var index: Int
    var kind: PlannedSegmentKind
    var skillIds: [String]
    var title: String
    var estimatedMinutes: Double
    var state: TutorSegmentState
    var result: TutorSegmentResult?
    var id: Int { index }
}

struct TutorPracticeCard: Codable, Equatable, Identifiable {
    var itemId: String
    var skillId: String
    var skillName: String
    var detail: String?
    var item: PresentedItem
    var purpose: TutorItemPurpose
    var offersHelp: Bool
    var shownStepsMarkdown: [String]
    var id: String { itemId }
}

struct TutorRetrievalProgress: Codable, Equatable {
    var questionNumber: Int
    var questionCount: Int
}

struct TutorStateView: Codable, Equatable {
    var chatSessionId: String
    var tutorSessionId: String
    var status: TutorSessionStatus
    var language: ExplanationLanguage
    var startedAt: String
    var updatedAt: String
    var sessionMinutes: Double
    var estimatedMinutes: Double
    var segments: [TutorSegmentView]
    var segmentNumber: Int
    var segmentCount: Int
    var step: TutorStep?
    var skillId: String?
    var skillName: String?
    var returnsToSkillName: String?
    var card: TutorPracticeCard?
    var allowedHintLevel: Int?
    var maximumHintLevel: Int?
    var mayRevealAnswer: Bool
    var remediation: TutorRemediationStatus
    var retrieval: TutorRetrievalProgress?
}

struct TutorSegmentSummary: Codable, Equatable {
    var kind: PlannedSegmentKind
    var skillId: String
    var skillName: String
    var result: TutorSegmentResult
}

struct TutorSessionSummaryView: Codable, Equatable {
    var chatSessionId: String
    var tutorSessionId: String
    var endedEarly: Bool
    var minutes: Double
    var segments: [TutorSegmentSummary]
    var masteredSkillIds: [String]
    var deferredSkillIds: [String]
    var resumeSkillId: String?
}

/// The reply to a tutor turn command (submit_answer, tutor_dont_know, tutor_help, tutor_continue).
/// start_tutor_session's reply is in ClaudeBridgeClient.swift, beside CompanionChatSummary.
struct TutorActionReply: Codable, Equatable {
    var turnId: String
    var tutor: TutorStateView
    var feedback: AnswerFeedback?
}

struct EndTutorSessionReply: Codable, Equatable {
    var tutor: TutorStateView?
    var summary: TutorSessionSummaryView?
}

struct TutorGetReply: Codable, Equatable {
    var tutor: TutorStateView?
}

/// A tutor action that makes Claude reply: a turn of the session's chat.
enum TutorTurnAction: Equatable {
    case submitAnswer(itemID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?)
    case dontKnow(itemID: String)
    case help(TutorHelpKind)
    /// "Got it, carry on."
    case continueSession
    /// The session's first turn, sent right after its chat opens: a tutor_continue that reads "Let's start.".
    case startSession

    /// What the chat shows as the student's message (the bridge saves the same).
    var displayText: String {
        switch self {
        case .submitAnswer(_, .latex(let latex), _): return "My answer: $\(latex)$"
        case .submitAnswer(_, .choice, _): return "That's my choice."
        case .submitAnswer(_, .dontKnow, _), .dontKnow: return "I don't know."
        case .help(.hint): return "Can I have a hint?"
        case .help(.example): return "Can you show me an example?"
        case .help(.answer): return "Can you show me the answer?"
        case .help(.unrecognized): return "Can you help?"
        case .continueSession: return "Got it, carry on."
        case .startSession: return "Let's start."
        }
    }

    var commandType: String {
        switch self {
        case .submitAnswer: "submit_answer"
        case .dontKnow: "tutor_dont_know"
        case .help: "tutor_help"
        case .continueSession, .startSession: "tutor_continue"
        }
    }
}

// MARK: - Events

enum LearnerUpdateReason: String, LearningWireEnum {
    case enrolled
    case routeChanged = "route-changed"
    case placement
    case practice
    case review
    case tutor
    case examDate = "exam-date"
    case erased
    case rebuilt
    /// The explanation language or English stage changed (learner_set_language).
    case language
    case unrecognized
}

enum LearningBridgeEvent: Equatable {
    /// The student's state changed: refetch learner_get and today_get.
    case learnerUpdated(reason: LearnerUpdateReason, changedSkillIDs: [String])
    /// graph.json changed: refetch graph_get.
    case graphUpdated(LearningGraphStatus)
    /// A tutor card goes on screen here in the reply (the coordinator times it to the voice).
    case practiceItem(sessionID: String, turnID: String?, card: TutorPracticeCard)
    case answerGraded(sessionID: String, turnID: String?, feedback: AnswerFeedback)
    case tutorState(sessionID: String, tutor: TutorStateView)
    /// `englishStageSuggestion`: the English stage (0–3) to offer next, or nil. Offered, never applied silently.
    case tutorSessionFinished(sessionID: String, summary: TutorSessionSummaryView, englishStageSuggestion: Int?)

    static let eventNames: Set<String> = [
        "learner_updated", "graph_updated", "practice_item", "answer_graded", "tutor_state", "tutor_session_finished",
    ]

    /// nil for an event name that isn't a learning event. Throws when one is malformed.
    static func decode(eventName: String, from lineData: Data) throws -> LearningBridgeEvent? {
        let decoder = JSONDecoder()
        switch eventName {
        case "learner_updated":
            struct Payload: Decodable { let reason: LearnerUpdateReason; let changedSkillIds: [String]? }
            let payload = try decoder.decode(Payload.self, from: lineData)
            return .learnerUpdated(reason: payload.reason, changedSkillIDs: payload.changedSkillIds ?? [])
        case "graph_updated":
            struct Payload: Decodable { let graph: LearningGraphStatus }
            return .graphUpdated(try decoder.decode(Payload.self, from: lineData).graph)
        case "practice_item":
            struct Payload: Decodable { let sessionId: String; let turnId: String?; let card: TutorPracticeCard }
            let payload = try decoder.decode(Payload.self, from: lineData)
            return .practiceItem(sessionID: payload.sessionId, turnID: payload.turnId, card: payload.card)
        case "answer_graded":
            struct Payload: Decodable { let sessionId: String; let turnId: String?; let feedback: AnswerFeedback }
            let payload = try decoder.decode(Payload.self, from: lineData)
            return .answerGraded(sessionID: payload.sessionId, turnID: payload.turnId, feedback: payload.feedback)
        case "tutor_state":
            struct Payload: Decodable { let sessionId: String; let tutor: TutorStateView }
            let payload = try decoder.decode(Payload.self, from: lineData)
            return .tutorState(sessionID: payload.sessionId, tutor: payload.tutor)
        case "tutor_session_finished":
            struct Payload: Decodable { let sessionId: String; let summary: TutorSessionSummaryView; let englishStageSuggestion: Int? }
            let payload = try decoder.decode(Payload.self, from: lineData)
            let suggestion = payload.englishStageSuggestion.flatMap { LearnerLanguageProfile.englishStages.contains($0) ? $0 : nil }
            return .tutorSessionFinished(sessionID: payload.sessionId, summary: payload.summary, englishStageSuggestion: suggestion)
        default:
            return nil
        }
    }
}
