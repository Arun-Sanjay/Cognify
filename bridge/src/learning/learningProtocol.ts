// The learning half of the wire protocol (Phases 3–6): the graph, the
// student, placement, free practice, reviews, Today, data export and erasure,
// and the tutor session that runs inside a chat. docs/learning-protocol.md is
// the guide to it: which bridge file answers each command and what the app
// does with it. Cognify/LearningProtocol.swift mirrors every type here.
//
// The rules every type follows:
// - the bridge owns all learner data (learner.sqlite); the app never opens it
//   and reads everything through these commands;
// - nothing sent to the app gives an answer away before it should: items are
//   presented without their answers, verify blocks, solutions, distractor
//   misconceptions or purpose (held-out); solutions travel only in
//   `AnswerFeedback.solution`, once an attempt is over;
// - a missing or half-built graph is a normal state, reported in
//   `LearningGraphStatus`, never a crash;
// - every enum is a const array, so the Swift side can list the same cases
//   and decode unknown future ones as "unrecognized".
//
// Commands are request/reply pairs like the rest of protocol.ts: every one
// carries `requestId` and gets one reply. A failed learning command replies
// ok: false with `error` (plain words the app may show) and `errorCode`
// (one of `learningErrorCodes`, for the app to decide what to do).

import type { CoverageDepth, EdgeStrength, FrameworkLevel, ItemKind, RouteTrack, SkillKind } from "../graph/types.js";
import type { AttemptOutcome, KnowledgeClass, MasteryStatus } from "../learner/learnerTypes.js";
import type { PlannedSegmentKind } from "../tutor/sessionPlanner.js";
import type { ItemPurpose } from "../tutor/practiceItemChoice.js";
import type { SegmentOutcome, TutorStep } from "../tutor/stepMachine.js";
import type { ExplanationLanguage, HintLevel } from "../tutor/tutorTypes.js";
import type { EnglishStage, LanguageProfile } from "../languages/languageTypes.js";
import type { SpeechChoice } from "../languages/speechLanguages.js";
import type { AppCanvasStateRecord, ChatSummary, MessagePresentation, TurnInputMode } from "../protocol.js";

export type {
  AttemptOutcome,
  CoverageDepth,
  EdgeStrength,
  EnglishStage,
  ExplanationLanguage,
  FrameworkLevel,
  HintLevel,
  ItemKind,
  KnowledgeClass,
  LanguageProfile,
  MasteryStatus,
  RouteTrack,
  SkillKind,
  SpeechChoice,
};

// MARK: - Errors

export const learningErrorCodes = [
  /** A stub: the builder hasn't filled this command in yet. */
  "not-built-yet",
  /** graph/build/graph.json isn't there. */
  "graph-missing",
  /** The graph is there but can't do this yet (a skeleton: no routes, edges or items). */
  "graph-not-ready",
  /** learner.sqlite couldn't be opened (for example, a newer schema than this bridge knows). */
  "learner-data-unavailable",
  /** Nobody has enrolled on this Mac yet: the app shows track setup. */
  "no-student",
  "unknown-route",
  /** placement_start while one is in progress (send abandonCurrent, or placement_resume). */
  "placement-in-progress",
  /** No placement to resume, answer, pause or show. */
  "no-placement",
  /** An attempt, item or session id the bridge doesn't know (stale after a restart or a graph reload). */
  "not-found",
  /** The command's fields are wrong (a choice id on a typed item, an empty folder path…). */
  "invalid-request",
  /** The skill or route has no usable items yet. */
  "no-items",
  /** The command arrived out of order (an answer to a question that's no longer on screen…). */
  "conflict",
  /** learner_erase without confirm: true. */
  "not-confirmed",
  /** A tutor command for a chat that has no tutor session. */
  "no-tutor-session",
] as const;
export type LearningErrorCode = (typeof learningErrorCodes)[number];

/** Thrown by any learning or tutor command handler; main.ts replies with its message and code. */
export class LearningCommandError extends Error {
  constructor(
    readonly code: LearningErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LearningCommandError";
  }
}

/** The stubs' reply, until each builder fills its commands in. */
export function notBuiltYet(commandType: string): LearningCommandError {
  return new LearningCommandError("not-built-yet", `This part of Cognify isn't built yet (${commandType}).`);
}

// MARK: - The graph

export const graphStatuses = [
  /** No graph/build/graph.json. */
  "missing",
  /** It's there but is still a skeleton (no routes or no items): the authors are writing it. */
  "building",
  /** Routes, edges and items: everything works. */
  "ready",
  /** It's there but couldn't be read (a format this bridge doesn't know, or broken JSON). */
  "unreadable",
] as const;
export type GraphStatus = (typeof graphStatuses)[number];

export type LearningGraphCounts = {
  strands: number;
  clusters: number;
  skills: number;
  /** Skills that are still skeleton stubs (no mastery check yet). */
  stubs: number;
  edges: number;
  /** Items code can grade (manual ones excluded). */
  items: number;
  routes: number;
};

/** Sent with every reply that depends on the graph, and with graph_updated. */
export type LearningGraphStatus = {
  status: GraphStatus;
  /** graph.json's own contentHash ("sha256:…"); null when missing or unreadable. */
  contentHash: string | null;
  /** The learner model's version of the graph (only learner-relevant fields); null without a graph. */
  graphVersion: string | null;
  counts: LearningGraphCounts | null;
  /** graph.json's modification time when it was loaded (ISO 8601). */
  fileModifiedAt: string | null;
  loadedAt: string | null;
  /** Plain words for the app to show when it isn't ready; null when ready. */
  message: string | null;
};

export type LearningStrand = {
  strandId: string;
  name: string;
  clusterIds: string[];
  skillCount: number;
};

export type LearningCluster = {
  clusterId: string;
  name: string;
  strandId: string;
  skillIds: string[];
  lowestGrade: number | null;
  highestGrade: number | null;
  gatewaySkillIds: string[];
};

export type LearningSkill = {
  skillId: string;
  name: string;
  clusterId: string;
  strandId: string;
  /** 5–12 school class, 13 BE semester 1, 14 BE semester 2 (graph/README.md). */
  grade: number;
  /** The graph's label for it: "Class 8", "BE semester 1". */
  gradeLabel: string;
  kind: SkillKind;
  gateway: boolean;
  description: string | null;
  /** A skeleton stub: no mastery check, usually no items yet. */
  isStub: boolean;
  /** Items code can grade (practice and placement can use these). */
  itemCount: number;
};

/** `skillId` requires `prerequisiteSkillId`. */
export type LearningEdge = {
  skillId: string;
  prerequisiteSkillId: string;
  strength: EdgeStrength;
  /** How much of the prerequisite is used, (0, 1]. */
  weight: number;
  /** How sure the graph is the edge is real: 0.9 (two passes agreed) or 0.5. */
  conf: number;
};

export type LearningRouteSummary = {
  routeId: string;
  name: string;
  track: RouteTrack;
};

/** The app's view of the graph: what the Map draws and every screen looks names up in. */
export type LearningGraphView = {
  contentHash: string;
  graphVersion: string;
  strands: LearningStrand[];
  clusters: LearningCluster[];
  skills: LearningSkill[];
  edges: LearningEdge[];
  routes: LearningRouteSummary[];
};

export type GraphGetCommand = {
  type: "graph_get";
  requestId: string;
  /** The contentHash the app already has: when it matches, `view` is null and `unchanged` true. */
  knownContentHash?: string | null;
};
export type GraphGetReply = {
  graph: LearningGraphStatus;
  /** null when there's no graph, or when `unchanged`. */
  view: LearningGraphView | null;
  unchanged: boolean;
};

// MARK: - The student

/** The protocol's tracks are the graph's (routes.yaml); the learner model calls lateral "diploma-to-engineering". */
export type LearningTrack = RouteTrack;

export type ExamCountdown = {
  /** YYYY-MM-DD, in the student's own calendar. */
  date: string;
  /** What the student called it ("Maths 1 end-sem"); null when they didn't say. */
  label: string | null;
  /** Whole days from today to the date (0 on the day; negative once it has passed). */
  daysLeft: number;
};

/** The one local student on this Mac (pseudonymous id; never a name). */
export type LearningStudent = {
  studentId: string;
  track: LearningTrack;
  routeId: string | null;
  routeName: string | null;
  createdAt: string;
  exam: ExamCountdown | null;
  /**
   * The student's answers to set-up questions that pick no route (medium of
   * instruction, academic year, catch-up goals…), questionId → answer, as
   * learner_enrol and learner_change_route last gave them. {} when none.
   */
  profileAnswers: Record<string, string>;
};

/** One skill as the learner model sees this student now (mastery.ts statuses). */
export type LearnerSkillState = {
  skillId: string;
  /** P(the student knows it). */
  probability: number;
  /** unknown | uncertain | ready | known | learning | mastered | due. "known": placement says so, mastery not yet shown. */
  status: MasteryStatus;
  knowledge: KnowledgeClass;
  /** The FSRS card's due time (mastered skills only). */
  dueAt: string | null;
  isDue: boolean;
  directAttempts: number;
  unaidedAttempts: number;
  activeMisconceptionIds: string[];
  lastPractisedAt: string | null;
  /** In the route's scope (its goals and everything they rest on). */
  inScope: boolean;
};

export type PlacementOverviewStatus = "in-progress" | "finished" | "abandoned";

export type PlacementOverview = {
  placementId: string;
  status: PlacementOverviewStatus;
  startedAt: string;
  finishedAt: string | null;
  answeredCount: number;
  /** "about 30": the test's question limit. */
  aboutTotal: number;
};

export type LearnerGetCommand = { type: "learner_get"; requestId: string };
export type LearnerStateReply = {
  graph: LearningGraphStatus;
  /** null until the student enrols (the app shows track setup). */
  student: LearningStudent | null;
  /** Every skill in the graph (empty without a student or a graph). */
  skills: LearnerSkillState[];
  /** How many skills have each status, keyed by MasteryStatus. */
  statusCounts: Record<string, number>;
  goalSkillIds: string[];
  /** The outer fringe: ready to learn now. */
  readySkillIds: string[];
  /** The best next skills toward the goals, best first (at most 5). */
  nextSkillIds: string[];
  latestPlacement: PlacementOverview | null;
  /**
   * The language explanations are in (plan §8 item 9; docs/languages/). Before
   * the student has chosen, the default for their track in English
   * (`defaultLanguageProfile("english", track)`); before enrolment, what
   * learner_set_language chose for the student who enrols next.
   */
  languageProfile: LanguageProfile;
  /** The speech-to-text and text-to-speech settings for that language (languages/speechLanguages.ts `speechChoiceFor`). */
  speech: SpeechChoice;
};

// MARK: - Tracks and routes

export type LearningFrameworkSummary = {
  frameworkId: string;
  board: string;
  name: string;
  level: FrameworkLevel;
};

export type RouteQuestionChoice = {
  choiceId: string;
  label: string;
  detail: string | null;
};

/**
 * One question the app asks to find the student's route ("Which diploma
 * scheme did you study?"). Each route says which choice of each question it
 * is (`LearningRouteOption.answers`), so the app filters routes by the answers.
 */
export type RouteQuestion = {
  questionId: string;
  prompt: string;
  choices: RouteQuestionChoice[];
};

export type LearningRouteOption = {
  routeId: string;
  name: string;
  track: LearningTrack;
  origin: LearningFrameworkSummary[];
  destination: LearningFrameworkSummary[];
  goalSkillCount: number;
  /** Goals plus everything they rest on: what placement covers. */
  scopeSkillCount: number;
  /** questionId → choiceId. */
  answers: Record<string, string>;
};

export type LearningTrackOption = {
  track: LearningTrack;
  /** "Diploma to engineering", "Changing boards", "Catching up". */
  title: string;
  summary: string;
  /** False until the graph has a route for it. */
  available: boolean;
  unavailableReason: string | null;
  questions: RouteQuestion[];
  routes: LearningRouteOption[];
};

export type RoutesListCommand = { type: "routes_list"; requestId: string };
export type RoutesListReply = {
  graph: LearningGraphStatus;
  /** Always the three tracks, in build order: lateral, board-switch, catch-up. */
  tracks: LearningTrackOption[];
  currentRouteId: string | null;
};

/**
 * Answers to set-up questions that pick no route (medium of instruction,
 * academic year, catch-up goals…), questionId → answer. They are merged into
 * the student's stored answers: a question answered again takes the new
 * answer, an empty answer removes it, and questions left out keep theirs.
 * Returned on learner_get as `student.profileAnswers`.
 */
export type ProfileAnswers = Record<string, string>;

/** Creates the local student on first use; after that it is learner_change_route. */
export type LearnerEnrolCommand = { type: "learner_enrol"; requestId: string; track: LearningTrack; routeId: string; answers?: ProfileAnswers | null };
export type LearnerChangeRouteCommand = {
  type: "learner_change_route";
  requestId: string;
  track: LearningTrack;
  routeId: string;
  answers?: ProfileAnswers | null;
};
export type LearnerEnrolReply = {
  learner: LearnerStateReply;
  /** True when this created the student. */
  created: boolean;
  /** A placement in progress is abandoned by a route change (every prior changed). */
  abandonedPlacementId: string | null;
};

// MARK: - The explanation language (plan §8 item 9; docs/languages/)

/**
 * Sets the language the tutor explains in and, optionally, how far along the
 * move toward English the student is (0 their language with every key term
 * glossed … 3 English; languages/languageTypes.ts EnglishStage). Without a
 * stage, a new language starts at its default stage for the student's track
 * and the same language keeps its stage. Works before enrolment too: the
 * choice is kept for the student who enrols next.
 *
 * Also the two other things the student decides about their language, each
 * on its own or with a language: "Move toward English" (`moveTowardEnglish`,
 * the Settings switch; it changes `changedAt`), and "Not now" to the English
 * stage a finished session offered (`declineStageSuggestion: true`, which sets
 * `languageProfile.stageOfferDeclinedAt` and changes nothing else, so the
 * tutor counts its sessions from then before offering again). At least one
 * field must be given.
 */
export type LearnerSetLanguageCommand = {
  type: "learner_set_language";
  requestId: string;
  /** Left out (or null): the language and its stage stay as they are. */
  explanationLanguage?: ExplanationLanguage | null;
  /** Left out with no language either: the stage stays. With a stage but no language, the current language at that stage. */
  englishStage?: EnglishStage | null;
  moveTowardEnglish?: boolean | null;
  /** true: "Not now" to the stage the last session suggested (before enrolment there is none, and it's ignored). */
  declineStageSuggestion?: boolean | null;
};
export type LearnerSetLanguageReply = {
  languageProfile: LanguageProfile;
  speech: SpeechChoice;
};

// MARK: - Items as the student sees them (decision 7)

export const answerFormatKinds = ["choice", "number", "expression", "equation", "solutions", "interval", "matrix", "working"] as const;
export type AnswerFormatKind = (typeof answerFormatKinds)[number];

export type AnswerFormat = {
  kind: AnswerFormatKind;
  /** What to type, in plain words: "A number, like 12 or 3/4". */
  hint: string;
  /** A sample answer in the right shape (LaTeX), never this item's answer; null when none helps. */
  exampleLatex: string | null;
};

/** An mcq choice. Ids are stable for the item (hash of item id and choice), order is a fixed shuffle by item id. */
export type PresentedChoice = {
  choiceId: string;
  latex: string;
};

/** An item with nothing that gives its answer away: no answer, verify block, solution, misconceptions or purpose. */
export type PresentedItem = {
  itemId: string;
  skillId: string;
  kind: ItemKind;
  difficulty: number;
  /** Markdown with $…$ maths, in our own words. */
  promptMarkdown: string;
  /** mcq only, in display order. */
  choices: PresentedChoice[] | null;
  answerFormat: AnswerFormat;
  /** False for worked items: code can't grade them (the tutor or a person does). */
  gradedByCode: boolean;
  /** The practice hint levels this item has (1 the idea, 2 the first step, 3 most of the way, 4 the worked solution). */
  hintLevels: number[];
};

/** What the student answered. */
export type LearnerAnswer =
  | { kind: "latex"; latex: string }
  | { kind: "choice"; choiceId: string }
  | { kind: "dont-know" };

export const answerVerdicts = [
  "correct",
  "incorrect",
  "dont-know",
  /** The CAS couldn't read it as maths: nothing is recorded, the student fixes it and sends again. */
  "unreadable",
  /** Code can't grade this item (worked, manual): nothing is recorded. */
  "cannot-grade",
] as const;
export type AnswerVerdict = (typeof answerVerdicts)[number];

export type MisconceptionNote = {
  misconceptionId: string;
  /** The wrong idea, in the graph's words. */
  text: string;
  /** How to put it right. */
  remediation: string;
  /**
   * After a recorded answer in practice or a review: how many different
   * questions it has shown on since it was last put right, this one
   * included (misconceptionPatterns.ts). Left out elsewhere.
   */
  evidenceCount?: number | null;
};

/** The worked solution, shown once an attempt is over (never before). */
export type ItemSolution = {
  answerLatex: string | null;
  correctChoiceId: string | null;
  stepsMarkdown: string[];
};

/** The answer to one submission. Placement never sends this to the app (no right/wrong during the test). */
export type AnswerFeedback = {
  itemId: string;
  verdict: AnswerVerdict;
  /** One short line, warm, never the answer (unless the attempt is over and the solution is shown). */
  feedbackMarkdown: string;
  chosenChoiceId: string | null;
  /** The misconception a chosen distractor (or a matched wrong answer) shows. */
  misconception: MisconceptionNote | null;
  /** Set once the attempt is over (or the tutor allows the answer). */
  solution: ItemSolution | null;
  /** Whether this submission became an evidence row. */
  recorded: boolean;
};

/** How one skill moved after an answer. */
export type SkillStateChange = {
  skillId: string;
  statusBefore: MasteryStatus;
  statusAfter: MasteryStatus;
  probabilityBefore: number;
  probabilityAfter: number;
  becameMastered: boolean;
};

// MARK: - Placement (decision 5)

/** "paused": in progress in learner.sqlite, with no sitting open. */
export type PlacementStateStatus = "in-progress" | "paused" | "finished" | "abandoned";

export type PlacementQuestionView = {
  /** 1-based, across sittings: "Question 7 of about 30". */
  questionNumber: number;
  item: PresentedItem;
  /** The strand it's from ("Algebra"), for a quiet label; null when unknown. */
  strandName: string | null;
};

export type PlacementState = {
  placementId: string;
  status: PlacementStateStatus;
  startedAt: string;
  answeredCount: number;
  /** The question limit: "of about 30". The test may stop sooner. */
  aboutTotal: number;
  sitting: number;
  /** The question on screen; null once finished, abandoned or paused. */
  question: PlacementQuestionView | null;
};

export type PlacementStartCommand = {
  type: "placement_start";
  requestId: string;
  /** Abandon a placement in progress first (otherwise that's error placement-in-progress). */
  abandonCurrent?: boolean;
};
/** Carries on the student's placement in progress in a new sitting. */
export type PlacementResumeCommand = { type: "placement_resume"; requestId: string };
export type PlacementAnswerCommand = {
  type: "placement_answer";
  requestId: string;
  placementId: string;
  /** The item on screen; an answer for any other is error conflict. */
  itemId: string;
  answer: LearnerAnswer;
  timeTakenMs: number | null;
};
export type PlacementPauseCommand = { type: "placement_pause"; requestId: string; placementId: string };
export type PlacementAbandonCommand = { type: "placement_abandon"; requestId: string; placementId: string };
/** The result of a finished placement; the latest when placementId is left out. */
export type PlacementResultCommand = { type: "placement_result"; requestId: string; placementId?: string | null };

export type PlacementStateReply = { placement: PlacementState };
export type PlacementAnswerReply = {
  placement: PlacementState;
  /** Just "Got it." No right or wrong: it's a diagnostic. */
  acknowledgement: string;
  /** Set when that answer ended the test. */
  result: PlacementResultView | null;
};
export type PlacementResultReply = { result: PlacementResultView };

export type PlacementSkillNote = {
  skillId: string;
  name: string;
  clusterId: string;
  strandId: string;
  grade: number;
  gradeLabel: string;
};

/** A place the foundations break: an unknown skill whose essential prerequisites are all known. */
export type FoundationBreakView = PlacementSkillNote & {
  /** The old syllabus never taught it (route gap): "never taught on your old syllabus". */
  neverTaughtBefore: boolean;
  /** Not-yet-known goal skills that stand on it. */
  unlockedGoalSkillCount: number;
};

export const placementClusterVerdicts = ["solid", "gap", "mixed", "uncertain"] as const;
export type PlacementClusterVerdict = (typeof placementClusterVerdicts)[number];

export type PlacementClusterView = {
  clusterId: string;
  name: string;
  strandId: string;
  verdict: PlacementClusterVerdict;
  skillCount: number;
  knownCount: number;
  unknownCount: number;
  uncertainCount: number;
  /** "Class 8": where its gaps start; null with no gaps. */
  gapsFromGradeLabel: string | null;
  /** Gaps the old syllabus never taught. */
  routeGapCount: number;
  gapSkillIds: string[];
};

export type PlacementGradeView = {
  grade: number;
  gradeLabel: string;
  known: number;
  unknown: number;
  uncertain: number;
};

/** "Where your foundations break" (decision 5). Never holds the held-out question. */
export type PlacementResultView = {
  placementId: string;
  startedAt: string;
  finishedAt: string;
  questionsAsked: number;
  scopeSize: number;
  /** The share of the scope classified known or unknown. */
  classifiedShare: number;
  knownCount: number;
  unknownCount: number;
  /** Not placed yet. */
  uncertainCount: number;
  /** Lowest grade first. */
  foundationBreaks: FoundationBreakView[];
  clusters: PlacementClusterView[];
  gapsByGrade: PlacementGradeView[];
  /** What to learn first, best first. */
  nextSkills: Array<PlacementSkillNote & { unlockedGoalSkillCount: number }>;
  readySkillIds: string[];
};

// MARK: - Free practice and reviews (decisions 6 and 8)

export type AttemptMode = "practice" | "review";

export type ItemHint = {
  /** 1 the idea, 2 the first step, 3 the steps up to the last, 4 the full worked solution. */
  level: number;
  /** "The idea", "First step", "Most of the way", "Worked solution". */
  title: string;
  markdown: string;
  /** Level 4: the attempt no longer counts as independent. */
  isFullSolution: boolean;
};

export type AttemptSkill = {
  skillId: string;
  name: string;
  gradeLabel: string;
  clusterName: string | null;
};

export type ReviewCardInfo = {
  dueAt: string;
  lastReviewedAt: string | null;
};

/** One item on screen in practice or a review, from first look to the worked solution. */
export type LearningAttempt = {
  /** The bridge's id for this attempt (stale after a bridge restart: error not-found). */
  attemptId: string;
  mode: AttemptMode;
  item: PresentedItem;
  skill: AttemptSkill;
  /** "Class 8 · 2 of 5" or "Review 1 of 4"; null when nothing helps. */
  detail: string | null;
  triesUsed: number;
  maximumTries: number;
  hintsGiven: ItemHint[];
  /**
   * The level the next hint would be; null when none are left, or when the
   * next one waits for a try (plan §5 rule 7: before a graded try only the
   * idea and the first step, never a hint that states the answer; so a
   * review, with one try, never shows the worked solution before its answer).
   */
  nextHintLevel: number | null;
  /** The ladder has more, after a try: "more help after you try" (false once no wrong try would leave the attempt open). */
  moreHintsAfterTry: boolean;
  /** Over: right, I don't know, the last try, or the worked solution given as a hint (it ends the attempt). */
  finished: boolean;
  /** Reviews only. */
  review: ReviewCardInfo | null;
  startedAt: string;
};

export type PracticeNextCommand = {
  type: "practice_next";
  requestId: string;
  /** Practise this skill; left out, the bridge picks (ready skills first, then shaky known ones). */
  skillId?: string | null;
};
export type PracticeEmptyReason = "no-items" | "nothing-ready" | "unknown-skill";
export type PracticeNextReply = {
  attempt: LearningAttempt | null;
  emptyReason: PracticeEmptyReason | null;
  /** Plain words for an empty reply; null otherwise. */
  message: string | null;
};
export type PracticeSubmitCommand = {
  type: "practice_submit";
  requestId: string;
  attemptId: string;
  answer: LearnerAnswer;
  timeTakenMs: number | null;
};
export type PracticeHintCommand = { type: "practice_hint"; requestId: string; attemptId: string };

export type AttemptSubmitReply = {
  attempt: LearningAttempt;
  feedback: AnswerFeedback;
  /** The skill's change, when the answer was recorded. */
  skillChange: SkillStateChange | null;
};
export type AttemptHintReply = { attempt: LearningAttempt; hint: ItemHint };

export const reviewRatings = ["again", "hard", "good", "easy"] as const;
/** From the graded outcome: wrong Again, used hints Hard, right Good, right and fast Easy. */
export type ReviewRating = (typeof reviewRatings)[number];

export type ReviewNextCommand = { type: "review_next"; requestId: string };
export type ReviewNextReply = {
  /** null: nothing is due. */
  attempt: LearningAttempt | null;
  dueCount: number;
  nextDueAt: string | null;
};
export type ReviewSubmitCommand = {
  type: "review_submit";
  requestId: string;
  attemptId: string;
  answer: LearnerAnswer;
  timeTakenMs: number | null;
};
export type ReviewHintCommand = { type: "review_hint"; requestId: string; attemptId: string };
export type ReviewSubmitReply = AttemptSubmitReply & {
  /** Set once the attempt is over and the card was rated. */
  rating: ReviewRating | null;
  nextDueAt: string | null;
  /** Still due after this one. */
  dueCount: number;
};

// MARK: - Today (decision 10)

export const todayHeroStates = ["graph-not-ready", "needs-route", "needs-placement", "placement-in-progress", "ready", "all-caught-up"] as const;
export type TodayHeroState = (typeof todayHeroStates)[number];

export type PlanPreviewItem = {
  kind: PlannedSegmentKind;
  skillId: string | null;
  /** "Quick win: Linear equations", "Review: Factorising", "Retrieval: 3 questions". */
  title: string;
  estimatedMinutes: number;
};

/** The "Start today's session" card. Flat: fields that don't apply to the state are null or empty. */
export type TodayHero = {
  state: TodayHeroState;
  /** ready: the plan's estimate. */
  estimatedMinutes: number | null;
  planPreview: PlanPreviewItem[];
  /** placement-in-progress. */
  placementAnsweredCount: number | null;
  placementAboutTotal: number | null;
  /** all-caught-up: the next review's due time. */
  nextReviewAt: string | null;
  /** graph-not-ready: what to say. */
  message: string | null;
};

export type DueReviewSkill = {
  skillId: string;
  name: string;
  gradeLabel: string;
  dueAt: string;
};

export type DueReviews = {
  count: number;
  /** Most overdue first. */
  skills: DueReviewSkill[];
};

export type ActivityDay = {
  /** YYYY-MM-DD, local. */
  date: string;
  minutes: number;
  active: boolean;
};

export type StreakSummary = {
  current: number;
  longest: number;
  activeToday: boolean;
  /** The last 84 days (12 weeks), oldest first, today last: the heat map. */
  days: ActivityDay[];
};

export type FixedGap = {
  skillId: string;
  name: string;
  /** "Class 8": "you fixed a class-8 gap". */
  fromGradeLabel: string;
  fixedAt: string;
};

export type GapsFixed = {
  count: number;
  skills: FixedGap[];
};

export type StrandProgress = {
  strandId: string;
  name: string;
  /** Skills of the strand in the student's scope. */
  skillCount: number;
  masteredCount: number;
  knownCount: number;
  /** (mastered + known) / skillCount. */
  share: number;
};

export type WeeklyMinutes = {
  /** The week's Monday, YYYY-MM-DD. */
  weekStart: string;
  minutes: number;
};

export type ActiveMisconception = {
  misconceptionId: string;
  text: string;
  skillId: string;
  skillName: string;
  lastSeenAt: string;
  /** Different questions it has shown on since it was last put right. */
  evidenceCount: number;
  /** On two or more: a pattern, not a one-off. */
  isRecurring: boolean;
};

export type PlacementComparison = {
  knownShareAtPlacement: number;
  knownShareNow: number;
};

export type ProgressSummary = {
  strands: StrandProgress[];
  /** The last 8 weeks, oldest first. */
  weeklyMinutes: WeeklyMinutes[];
  activeMisconceptions: ActiveMisconception[];
  placementComparison: PlacementComparison | null;
};

export type TodaySummary = {
  graph: LearningGraphStatus;
  generatedAt: string;
  hero: TodayHero;
  dueReviews: DueReviews;
  streak: StreakSummary;
  gapsFixedThisWeek: GapsFixed;
  exam: ExamCountdown | null;
  progress: ProgressSummary;
};

export type TodayGetCommand = {
  type: "today_get";
  requestId: string;
  /** Plan the hero's session at this length (the one the student uses on Learn); left out, the tutor's default (30). */
  sessionMinutes?: number | null;
};
export type TodayGetReply = { today: TodaySummary };

/** null date clears it. Stored by the bridge with the student. */
export type SetExamDateCommand = { type: "set_exam_date"; requestId: string; date: string | null; label?: string | null };
export type SetExamDateReply = { exam: ExamCountdown | null };

// MARK: - Skill forecast (knowledge tracing)

export const skillForecastGaps = ["no-model", "not-covered", "too-few-answers"] as const;
/** Why there's no forecast: no model file, a skill it wasn't trained on, or too little history to say anything. */
export type SkillForecastGap = (typeof skillForecastGaps)[number];

/**
 * The knowledge tracing model's second opinion on a skill (knowledgeTracing/).
 * It's shown beside the learner model's view and never changes it.
 */
export type SkillForecast = {
  skillId: string;
  /** P(the student gets a question on this skill right now), averaged over its questions. */
  probability: number;
  /** false: among the fifth of predictions the model is least certain of, so the app says it isn't sure. */
  isConfident: boolean;
  answersUsed: number;
  /** "simulated students": always shown with the forecast. */
  trainedOn: string;
};

export type SkillForecastGetCommand = { type: "skill_forecast_get"; requestId: string; skillId: string };
export type SkillForecastGetReply = { forecast: SkillForecast | null; gap: SkillForecastGap | null };

// MARK: - The student's data (decision 11)

export type LearnerExportCommand = { type: "learner_export"; requestId: string; folderPath: string };
export type LearnerExportReply = {
  folderPath: string;
  /** Absolute paths of every file written (JSON, the CSVs, evidence.jsonl in the evaluation format). */
  files: string[];
  exportedAt: string;
};

/** Deletes the local student's learning data. The app asks first; confirm must be true. */
export type LearnerEraseCommand = { type: "learner_erase"; requestId: string; confirm: boolean };
export type LearnerEraseReply = {
  erased: boolean;
  evidenceRowsRemoved: number;
};

// MARK: - Tutor sessions (decision 9; bridge-tutor)

export const tutorHelpKinds = ["hint", "example", "answer"] as const;
export type TutorHelpKind = (typeof tutorHelpKinds)[number];

export const tutorRemediationStatuses = ["none", "within", "wrap-up", "move-on"] as const;
export type TutorRemediationStatus = (typeof tutorRemediationStatuses)[number];

export type TutorSegmentState = "done" | "current" | "upcoming";

export type TutorSegmentView = {
  index: number;
  kind: PlannedSegmentKind;
  skillIds: string[];
  /** "Quick win: Linear equations". */
  title: string;
  estimatedMinutes: number;
  state: TutorSegmentState;
  result: SegmentOutcome["result"] | null;
};

/** A practice card in a tutor session ([[practice:item-id]] puts it on screen). */
export type TutorPracticeCard = {
  itemId: string;
  skillId: string;
  skillName: string;
  /** "2 of 5", "Question 1 of 3". */
  detail: string | null;
  item: PresentedItem;
  purpose: ItemPurpose;
  /** Hint and example buttons (off for probes, the no-help check and retrieval). */
  offersHelp: boolean;
  /** A faded worked example's shown steps; empty for an ordinary problem. */
  shownStepsMarkdown: string[];
};

export type TutorRetrievalProgress = { questionNumber: number; questionCount: number };

export type TutorStateView = {
  /** The chat the session runs in (an ordinary chat sessionId). */
  chatSessionId: string;
  /** The learner store's session (evidence rows carry it). */
  tutorSessionId: string;
  status: "not-started" | "running" | "finished";
  language: ExplanationLanguage;
  startedAt: string;
  updatedAt: string;
  sessionMinutes: number;
  estimatedMinutes: number;
  segments: TutorSegmentView[];
  segmentNumber: number;
  segmentCount: number;
  step: TutorStep | null;
  skillId: string | null;
  skillName: string | null;
  /** In a probe or prerequisite lesson: the skill it goes back to. */
  returnsToSkillName: string | null;
  /** The open problem, if any. */
  card: TutorPracticeCard | null;
  allowedHintLevel: HintLevel | null;
  maximumHintLevel: HintLevel | null;
  mayRevealAnswer: boolean;
  remediation: TutorRemediationStatus;
  retrieval: TutorRetrievalProgress | null;
};

export type TutorSegmentSummary = {
  kind: PlannedSegmentKind;
  skillId: string;
  skillName: string;
  result: SegmentOutcome["result"];
};

export type TutorSessionSummaryView = {
  chatSessionId: string;
  tutorSessionId: string;
  endedEarly: boolean;
  minutes: number;
  segments: TutorSegmentSummary[];
  masteredSkillIds: string[];
  deferredSkillIds: string[];
  resumeSkillId: string | null;
};

/** Creates a chat (in the subject when projectId is given), plans the session and starts it. */
export type StartTutorSessionCommand = {
  type: "start_tutor_session";
  requestId: string;
  projectId?: string | null;
  sessionMinutes?: number | null;
  /** Left out, the student's saved language profile (learner_set_language). */
  language?: ExplanationLanguage | null;
  /** Start the session on this skill ("Learn this" on the Map): the planner's resumeSkillId. */
  focusSkillId?: string | null;
};
export type StartTutorSessionReply = {
  chat: ChatSummary;
  tutor: TutorStateView;
  /** An unfinished session from earlier today was picked up instead of a new one. */
  resumed: boolean;
};

/**
 * What every tutor command that makes Claude reply carries: the same turn
 * fields as send_message, so voice, canvas, pointing and guides work as in
 * any chat. The app names the turn (turnId) and shows `displayText` as the
 * student's message ("My answer: $x = 3$", "Can I have a hint?"); the bridge
 * saves that same text as the user message, so a reload matches.
 */
export type TutorTurnFields = {
  requestId: string;
  /** The chat. */
  sessionId: string;
  turnId: string;
  inputMode: TurnInputMode;
  displayText: string;
  canvasState?: AppCanvasStateRecord;
  interruptedReplyHeardText?: string;
  /** "board" while "Teach on the Board" is showing, as on send_message (protocol.ts). */
  presentation?: MessagePresentation;
};

export type SubmitAnswerCommand = TutorTurnFields & {
  type: "submit_answer";
  itemId: string;
  answer: LearnerAnswer;
  timeTakenMs: number | null;
};
export type TutorDontKnowCommand = TutorTurnFields & { type: "tutor_dont_know"; itemId: string };
export type TutorHelpCommand = TutorTurnFields & { type: "tutor_help"; kind: TutorHelpKind };
/** "Got it, carry on."; also the session's first turn, sent right after the chat opens (its displayText is then "Let's start."). */
export type TutorContinueCommand = TutorTurnFields & { type: "tutor_continue" };
export type EndTutorSessionCommand = { type: "end_tutor_session"; requestId: string; sessionId: string };
/** The chat's tutor session, for a chat opened later or after a restart. */
export type TutorGetCommand = { type: "tutor_get"; requestId: string; sessionId: string };

export type TutorActionReply = {
  turnId: string;
  tutor: TutorStateView;
  /** submit_answer and tutor_dont_know: the grade (also sent as answer_graded). */
  feedback: AnswerFeedback | null;
};
export type EndTutorSessionReply = { tutor: TutorStateView | null; summary: TutorSessionSummaryView | null };
export type TutorGetReply = { tutor: TutorStateView | null };

// MARK: - Command unions

/** Every learning command except the tutor's: learningCommands.ts dispatches them to bridge-learning's files. */
export type LearningCommand =
  | GraphGetCommand
  | LearnerGetCommand
  | RoutesListCommand
  | LearnerEnrolCommand
  | LearnerChangeRouteCommand
  | PlacementStartCommand
  | PlacementResumeCommand
  | PlacementAnswerCommand
  | PlacementPauseCommand
  | PlacementAbandonCommand
  | PlacementResultCommand
  | PracticeNextCommand
  | PracticeSubmitCommand
  | PracticeHintCommand
  | ReviewNextCommand
  | ReviewSubmitCommand
  | ReviewHintCommand
  | TodayGetCommand
  | SkillForecastGetCommand
  | SetExamDateCommand
  | LearnerExportCommand
  | LearnerEraseCommand
  | LearnerSetLanguageCommand;

/** The tutor's commands: main.ts hands them to tutorCommands.ts (bridge-tutor). */
export type TutorCommand =
  | StartTutorSessionCommand
  | SubmitAnswerCommand
  | TutorDontKnowCommand
  | TutorHelpCommand
  | TutorContinueCommand
  | EndTutorSessionCommand
  | TutorGetCommand;

/** Each learning command's reply data. */
export type LearningReplyByCommand = {
  graph_get: GraphGetReply;
  learner_get: LearnerStateReply;
  routes_list: RoutesListReply;
  learner_enrol: LearnerEnrolReply;
  learner_change_route: LearnerEnrolReply;
  placement_start: PlacementStateReply;
  placement_resume: PlacementStateReply;
  placement_answer: PlacementAnswerReply;
  placement_pause: PlacementStateReply;
  placement_abandon: PlacementStateReply;
  placement_result: PlacementResultReply;
  practice_next: PracticeNextReply;
  practice_submit: AttemptSubmitReply;
  practice_hint: AttemptHintReply;
  review_next: ReviewNextReply;
  review_submit: ReviewSubmitReply;
  review_hint: AttemptHintReply;
  today_get: TodayGetReply;
  skill_forecast_get: SkillForecastGetReply;
  set_exam_date: SetExamDateReply;
  learner_export: LearnerExportReply;
  learner_erase: LearnerEraseReply;
  learner_set_language: LearnerSetLanguageReply;
};

export type TutorReplyByCommand = {
  start_tutor_session: StartTutorSessionReply;
  submit_answer: TutorActionReply;
  tutor_dont_know: TutorActionReply;
  tutor_help: TutorActionReply;
  tutor_continue: TutorActionReply;
  end_tutor_session: EndTutorSessionReply;
  tutor_get: TutorGetReply;
};

export type LearningCommandType = LearningCommand["type"];
export type TutorCommandType = TutorCommand["type"];

/** Kept in step with the unions by the compiler (see the `satisfies` checks below). */
export const learningCommandTypes = [
  "graph_get",
  "learner_get",
  "routes_list",
  "learner_enrol",
  "learner_change_route",
  "placement_start",
  "placement_resume",
  "placement_answer",
  "placement_pause",
  "placement_abandon",
  "placement_result",
  "practice_next",
  "practice_submit",
  "practice_hint",
  "review_next",
  "review_submit",
  "review_hint",
  "today_get",
  "skill_forecast_get",
  "set_exam_date",
  "learner_export",
  "learner_erase",
  "learner_set_language",
] as const satisfies readonly LearningCommandType[];

export const tutorCommandTypes = [
  "start_tutor_session",
  "submit_answer",
  "tutor_dont_know",
  "tutor_help",
  "tutor_continue",
  "end_tutor_session",
  "tutor_get",
] as const satisfies readonly TutorCommandType[];

// Both lists name every command of their union (a missing one fails to compile here).
type ListsEvery<Union extends string, Listed extends string> = [Exclude<Union, Listed>] extends [never] ? true : never;
const everyLearningCommandIsListed: ListsEvery<LearningCommandType, (typeof learningCommandTypes)[number]> = true;
const everyTutorCommandIsListed: ListsEvery<TutorCommandType, (typeof tutorCommandTypes)[number]> = true;
void everyLearningCommandIsListed;
void everyTutorCommandIsListed;

const learningCommandTypeSet: ReadonlySet<string> = new Set(learningCommandTypes);
const tutorCommandTypeSet: ReadonlySet<string> = new Set(tutorCommandTypes);

export function isLearningCommand(command: { type: string }): command is LearningCommand {
  return learningCommandTypeSet.has(command.type);
}

export function isTutorCommand(command: { type: string }): command is TutorCommand {
  return tutorCommandTypeSet.has(command.type);
}

// MARK: - Events (bridge → app)

export const learnerUpdateReasons = ["enrolled", "route-changed", "placement", "practice", "review", "tutor", "exam-date", "erased", "rebuilt", "language"] as const;
export type LearnerUpdateReason = (typeof learnerUpdateReasons)[number];

export type LearningBridgeEvent =
  /** The student's state changed: the app refetches learner_get and today_get. */
  | { type: "event"; event: "learner_updated"; reason: LearnerUpdateReason; changedSkillIds: string[] }
  /** graph.json changed on disk (noticed when a learning command arrived): the app refetches graph_get. */
  | { type: "event"; event: "graph_updated"; graph: LearningGraphStatus }
  /** A tutor card goes on screen at this place in the reply (timed to the voice, like point_at). */
  | { type: "event"; event: "practice_item"; sessionId: string; turnId: string | null; card: TutorPracticeCard }
  /** A tutor answer was graded (the submit_answer reply carries the same). */
  | { type: "event"; event: "answer_graded"; sessionId: string; turnId: string | null; feedback: AnswerFeedback }
  /** The tutor session moved on. */
  | { type: "event"; event: "tutor_state"; sessionId: string; tutor: TutorStateView }
  /**
   * The session ended. `englishStageSuggestion`: the next English stage to
   * offer (languages/languageTypes.ts nextStageSuggestion), or null; the app
   * offers it and never applies it silently (learner_set_language on accept).
   */
  | { type: "event"; event: "tutor_session_finished"; sessionId: string; summary: TutorSessionSummaryView; englishStageSuggestion?: EnglishStage | null };

export type LearningEventName = LearningBridgeEvent["event"];
