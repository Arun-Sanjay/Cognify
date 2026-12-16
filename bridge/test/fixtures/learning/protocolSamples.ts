// One sample of every learning reply and event, typed with the bridge's own
// types (learning/learningProtocol.ts), with every optional field filled in.
// protocol-samples.json is this, written out; learningContract.test.ts keeps
// the two equal, and tools/swift-checks/LearningProtocolChecks.swift decodes
// every sample with the app's types and encodes it back, so a field named
// differently on the two sides fails one check or the other.
//
// After changing a type: update the sample here, then rewrite the JSON with
//   node <your build>/test/fixtures/learning/protocolSamples.js > test/fixtures/learning/protocol-samples.json

import type {
  AnswerFeedback,
  LanguageProfile,
  LearningAttempt,
  LearningBridgeEvent,
  LearningGraphStatus,
  LearningReplyByCommand,
  PlacementResultView,
  PlacementState,
  PresentedItem,
  SpeechChoice,
  TutorPracticeCard,
  TutorReplyByCommand,
  TutorSessionSummaryView,
  TutorStateView,
} from "../../../src/learning/learningProtocol.js";
import { speechChoiceFor } from "../../../src/languages/speechLanguages.js";

const graph: LearningGraphStatus = {
  status: "ready",
  contentHash: "sha256:abc",
  graphVersion: "sha256:def",
  counts: { strands: 2, clusters: 3, skills: 6, stubs: 1, edges: 5, items: 15, routes: 1 },
  fileModifiedAt: "2026-11-13T07:54:00.000Z",
  loadedAt: "2026-11-13T09:00:00.000Z",
  message: "Cognify's maths map is still being written.",
};

const item: PresentedItem = {
  itemId: "ALG.LIN.SOLVE.I3",
  skillId: "ALG.LIN.SOLVE",
  kind: "mcq",
  difficulty: 1,
  promptMarkdown: "Which value of $x$ solves $5x - 7 = 13$?",
  choices: [
    { choiceId: "choice-1", latex: "4" },
    { choiceId: "choice-2", latex: "15" },
  ],
  answerFormat: { kind: "choice", hint: "Pick one answer.", exampleLatex: "\\frac{3}{4}" },
  gradedByCode: true,
  hintLevels: [1, 2, 4],
};

const feedback: AnswerFeedback = {
  itemId: "ALG.LIN.SOLVE.I3",
  verdict: "incorrect",
  feedbackMarkdown: "Not quite. Check your method on this one.",
  chosenChoiceId: "choice-2",
  misconception: { misconceptionId: "MIS.ALG.LIN.SOLVE.SIGN-CHANGE", text: "Moves a term without changing its sign.", remediation: "Do the same to both sides.", evidenceCount: 2 },
  solution: { answerLatex: "4", correctChoiceId: "choice-1", stepsMarkdown: ["$5x = 20$", "$x = 4$"] },
  recorded: true,
};

const attempt: LearningAttempt = {
  attemptId: "attempt-1",
  mode: "review",
  item,
  skill: { skillId: "ALG.LIN.SOLVE", name: "Solve a linear equation", gradeLabel: "Class 8", clusterName: "Linear equations" },
  detail: "Class 8 · 2 of 5",
  triesUsed: 0,
  maximumTries: 1,
  hintsGiven: [{ level: 1, title: "The idea", markdown: "This uses **Solve a linear equation**.", isFullSolution: false }],
  nextHintLevel: 2,
  // A review has one try, so nothing waits for a second one.
  moreHintsAfterTry: false,
  finished: false,
  review: { dueAt: "2026-11-12T08:00:00.000Z", lastReviewedAt: "2026-11-05T08:00:00.000Z" },
  startedAt: "2026-11-13T09:00:00.000Z",
};

const placement: PlacementState = {
  placementId: "placement-1",
  status: "in-progress",
  startedAt: "2026-11-13T08:40:00.000Z",
  answeredCount: 6,
  aboutTotal: 30,
  sitting: 1,
  question: { questionNumber: 7, item, strandName: "Algebra" },
};

const placementResult: PlacementResultView = {
  placementId: "placement-1",
  startedAt: "2026-11-13T08:40:00.000Z",
  finishedAt: "2026-11-13T09:10:00.000Z",
  questionsAsked: 24,
  scopeSize: 6,
  classifiedShare: 0.83,
  knownCount: 3,
  unknownCount: 2,
  uncertainCount: 1,
  foundationBreaks: [
    { skillId: "ALG.QUAD.STANDARD-FORM", name: "Standard form", clusterId: "ALG.QUAD", strandId: "ALG", grade: 10, gradeLabel: "Class 10", neverTaughtBefore: true, unlockedGoalSkillCount: 2 },
  ],
  clusters: [
    {
      clusterId: "ALG.QUAD",
      name: "Quadratics",
      strandId: "ALG",
      verdict: "gap",
      skillCount: 3,
      knownCount: 0,
      unknownCount: 2,
      uncertainCount: 1,
      gapsFromGradeLabel: "Class 10",
      routeGapCount: 1,
      gapSkillIds: ["ALG.QUAD.STANDARD-FORM", "ALG.QUAD.FACTOR"],
    },
  ],
  gapsByGrade: [{ grade: 10, gradeLabel: "Class 10", known: 0, unknown: 2, uncertain: 1 }],
  nextSkills: [{ skillId: "ALG.QUAD.STANDARD-FORM", name: "Standard form", clusterId: "ALG.QUAD", strandId: "ALG", grade: 10, gradeLabel: "Class 10", unlockedGoalSkillCount: 2 }],
  readySkillIds: ["ALG.QUAD.STANDARD-FORM"],
};

const card: TutorPracticeCard = {
  itemId: "ALG.LIN.SOLVE.I3",
  skillId: "ALG.LIN.SOLVE",
  skillName: "Solve a linear equation",
  detail: "2 of 5",
  item,
  purpose: "your-turn",
  offersHelp: true,
  shownStepsMarkdown: ["$5x = 20$"],
};

const tutor: TutorStateView = {
  chatSessionId: "chat-1",
  tutorSessionId: "session-1",
  status: "running",
  language: "kannada-english",
  startedAt: "2026-11-13T08:50:00.000Z",
  updatedAt: "2026-11-13T09:00:00.000Z",
  sessionMinutes: 30,
  estimatedMinutes: 28.5,
  segments: [{ index: 0, kind: "quick-win", skillIds: ["ALG.LIN.SOLVE"], title: "Quick win: Solve a linear equation", estimatedMinutes: 2, state: "done", result: "correct" }],
  segmentNumber: 1,
  segmentCount: 5,
  step: "guided-practice",
  skillId: "ALG.LIN.SOLVE",
  skillName: "Solve a linear equation",
  returnsToSkillName: "Standard form",
  card,
  allowedHintLevel: 2,
  maximumHintLevel: 3,
  mayRevealAnswer: false,
  remediation: "wrap-up",
  retrieval: { questionNumber: 1, questionCount: 3 },
};

const summary: TutorSessionSummaryView = {
  chatSessionId: "chat-1",
  tutorSessionId: "session-1",
  endedEarly: true,
  minutes: 18,
  segments: [{ kind: "new-skill", skillId: "ALG.QUAD.FACTOR", skillName: "Factorising", result: "deferred" }],
  masteredSkillIds: ["ALG.LIN.SOLVE"],
  deferredSkillIds: ["ALG.QUAD.FACTOR"],
  resumeSkillId: "ALG.QUAD.FACTOR",
};

const languageProfile: LanguageProfile = {
  explanationLanguage: "kannada-english",
  englishStage: 2,
  moveTowardEnglish: true,
  changedAt: "2026-11-12T18:00:00.000Z",
  stageOfferDeclinedAt: "2026-11-13T08:30:00.000Z",
};

// The real choice for Kannada, which sets every field (a mix or English leaves textToSpeech.languageCode null).
const speech: SpeechChoice = speechChoiceFor("kannada");

const learnerState: LearningReplyByCommand["learner_get"] = {
  graph,
  student: {
    studentId: "stu-0123456789",
    track: "lateral",
    routeId: "lateral-test",
    routeName: "Test diploma to test BE",
    createdAt: "2026-11-02T10:00:00.000Z",
    exam: { date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25 },
    profileAnswers: { medium: "kannada", "academic-year": "2026-27" },
  },
  skills: [
    {
      skillId: "ALG.LIN.SOLVE",
      probability: 0.97,
      status: "mastered",
      knowledge: "known",
      dueAt: "2026-11-20T08:00:00.000Z",
      isDue: false,
      directAttempts: 4,
      unaidedAttempts: 3,
      activeMisconceptionIds: ["MIS.ALG.LIN.SOLVE.SIGN-CHANGE"],
      lastPractisedAt: "2026-11-12T18:20:00.000Z",
      inScope: true,
    },
  ],
  statusCounts: { mastered: 1, unknown: 5 },
  goalSkillIds: ["ALG.QUAD.FACTOR"],
  readySkillIds: ["ALG.QUAD.STANDARD-FORM"],
  nextSkillIds: ["ALG.QUAD.STANDARD-FORM"],
  latestPlacement: { placementId: "placement-1", status: "finished", startedAt: "2026-11-13T08:40:00.000Z", finishedAt: "2026-11-13T09:10:00.000Z", answeredCount: 24, aboutTotal: 30 },
  languageProfile,
  speech,
};

export const learningProtocolSamples = {
  replies: {
    graph_get: {
      graph,
      view: {
        contentHash: "sha256:abc",
        graphVersion: "sha256:def",
        strands: [{ strandId: "ALG", name: "Algebra", clusterIds: ["ALG.LIN"], skillCount: 1 }],
        clusters: [{ clusterId: "ALG.LIN", name: "Linear equations", strandId: "ALG", skillIds: ["ALG.LIN.SOLVE"], lowestGrade: 8, highestGrade: 8, gatewaySkillIds: ["ALG.LIN.SOLVE"] }],
        skills: [
          {
            skillId: "ALG.LIN.SOLVE",
            name: "Solve a linear equation",
            clusterId: "ALG.LIN",
            strandId: "ALG",
            grade: 8,
            gradeLabel: "Class 8",
            kind: "procedure",
            gateway: true,
            description: "Undo each operation in turn.",
            isStub: false,
            itemCount: 3,
          },
        ],
        edges: [{ skillId: "ALG.QUAD.STANDARD-FORM", prerequisiteSkillId: "ALG.LIN.SOLVE", strength: "essential", weight: 0.8, conf: 0.9 }],
        routes: [{ routeId: "lateral-test", name: "Test diploma to test BE", track: "lateral" }],
      },
      unchanged: false,
    },
    learner_get: learnerState,
    routes_list: {
      graph,
      tracks: [
        {
          track: "lateral",
          title: "Diploma to engineering",
          summary: "You finished a diploma and are joining BE in the second year.",
          available: true,
          unavailableReason: "Not yet.",
          questions: [{ questionId: "origin", prompt: "Which diploma scheme did you study?", choices: [{ choiceId: "TEST-DIPLOMA", label: "Test diploma", detail: "2020 to 2024" }] }],
          routes: [
            {
              routeId: "lateral-test",
              name: "Test diploma to test BE",
              track: "lateral",
              origin: [{ frameworkId: "TEST-DIPLOMA", board: "Test Board", name: "Test diploma", level: "diploma" }],
              destination: [{ frameworkId: "TEST-BE", board: "Test University", name: "Test BE", level: "be" }],
              goalSkillCount: 4,
              scopeSkillCount: 6,
              answers: { origin: "TEST-DIPLOMA" },
            },
          ],
        },
      ],
      currentRouteId: "lateral-test",
    },
    learner_enrol: { learner: learnerState, created: true, abandonedPlacementId: "placement-0" },
    placement_start: { placement },
    placement_answer: { placement: { ...placement, status: "finished", question: null }, acknowledgement: "Got it.", result: placementResult },
    placement_result: { result: placementResult },
    practice_next: { attempt, emptyReason: "nothing-ready", message: "Nothing is ready to practise yet." },
    practice_submit: {
      attempt: { ...attempt, finished: true },
      feedback,
      skillChange: { skillId: "ALG.LIN.SOLVE", statusBefore: "learning", statusAfter: "mastered", probabilityBefore: 0.9, probabilityAfter: 0.96, becameMastered: true },
    },
    practice_hint: { attempt, hint: { level: 2, title: "First step", markdown: "Start like this: $5x = 20$", isFullSolution: false } },
    review_next: { attempt, dueCount: 3, nextDueAt: "2026-11-14T08:00:00.000Z" },
    review_submit: {
      attempt,
      feedback,
      skillChange: { skillId: "ALG.LIN.SOLVE", statusBefore: "due", statusAfter: "mastered", probabilityBefore: 0.95, probabilityAfter: 0.97, becameMastered: false },
      rating: "hard",
      nextDueAt: "2026-11-20T08:00:00.000Z",
      dueCount: 2,
    },
    today_get: {
      today: {
        graph,
        generatedAt: "2026-11-13T09:00:00.000Z",
        hero: {
          state: "ready",
          estimatedMinutes: 28.5,
          planPreview: [{ kind: "retrieval", skillId: "ALG.LIN.SOLVE", title: "Retrieval: 3 questions", estimatedMinutes: 4.5 }],
          placementAnsweredCount: 6,
          placementAboutTotal: 30,
          nextReviewAt: "2026-11-14T08:00:00.000Z",
          message: "Ready when you are.",
        },
        dueReviews: { count: 1, skills: [{ skillId: "ALG.LIN.SOLVE", name: "Solve a linear equation", gradeLabel: "Class 8", dueAt: "2026-11-12T08:00:00.000Z" }] },
        streak: { current: 4, longest: 9, activeToday: true, days: [{ date: "2026-11-13", minutes: 22, active: true }] },
        gapsFixedThisWeek: { count: 1, skills: [{ skillId: "ALG.LIN.SOLVE", name: "Solve a linear equation", fromGradeLabel: "Class 8", fixedAt: "2026-11-12T18:00:00.000Z" }] },
        exam: { date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25 },
        progress: {
          strands: [{ strandId: "ALG", name: "Algebra", skillCount: 4, masteredCount: 1, knownCount: 1, share: 0.5 }],
          weeklyMinutes: [{ weekStart: "2026-11-09", minutes: 96 }],
          activeMisconceptions: [{ misconceptionId: "MIS.ALG.LIN.SOLVE.SIGN-CHANGE", text: "Moves a term without changing its sign.", skillId: "ALG.LIN.SOLVE", skillName: "Solve a linear equation", lastSeenAt: "2026-11-12T18:20:00.000Z", evidenceCount: 2, isRecurring: true }],
          placementComparison: { knownShareAtPlacement: 0.42, knownShareNow: 0.55 },
        },
      },
    },
    skill_forecast_get: { forecast: { skillId: "ALG.LIN.SOLVE", probability: 0.72, isConfident: true, answersUsed: 34, trainedOn: "simulated students" }, gap: null },
    set_exam_date: { exam: { date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25 } },
    learner_export: { folderPath: "/tmp/export", files: ["/tmp/export/cognify-learner-data.json", "/tmp/export/evidence.jsonl"], exportedAt: "2026-11-13T09:00:00.000Z" },
    learner_erase: { erased: true, evidenceRowsRemoved: 42 },
    learner_set_language: { languageProfile, speech },
  } satisfies Partial<LearningReplyByCommand>,
  tutorReplies: {
    submit_answer: { turnId: "turn-1", tutor, feedback },
    end_tutor_session: { tutor, summary },
    tutor_get: { tutor },
  } satisfies Partial<TutorReplyByCommand>,
  events: [
    { type: "event", event: "learner_updated", reason: "practice", changedSkillIds: ["ALG.LIN.SOLVE"] },
    { type: "event", event: "graph_updated", graph },
    { type: "event", event: "practice_item", sessionId: "chat-1", turnId: "turn-1", card },
    { type: "event", event: "answer_graded", sessionId: "chat-1", turnId: "turn-1", feedback },
    { type: "event", event: "tutor_state", sessionId: "chat-1", tutor },
    { type: "event", event: "tutor_session_finished", sessionId: "chat-1", summary, englishStageSuggestion: 3 },
  ] satisfies LearningBridgeEvent[],
};

// Run directly, it prints the JSON (see the header).
if (process.argv[1]?.endsWith("protocolSamples.js")) process.stdout.write(`${JSON.stringify(learningProtocolSamples, null, 2)}\n`);
