// The learner model's shared vocabulary (plan §6.2): tracks, evidence
// phases, outcomes, graders, item kinds, statuses, and the evidence record
// that is the model's source of truth.
//
// Every list is a const array so the SQLite CHECK constraints
// (learnerSchema.ts), the input validation (learnerModel.ts) and the types
// are written from one place.

export const learnerTracks = ["diploma-to-engineering", "board-switch", "catch-up"] as const;
/** The three student groups of plan §1, in build order. */
export type LearnerTrack = (typeof learnerTracks)[number];

export const evidencePhases = ["diagnostic", "tutor", "review", "probe", "held-out"] as const;
/**
 * Where an attempt happened:
 * - diagnostic: a placement question (placement update, no learning assumed);
 * - tutor: practice inside a tutor session (BKT, learning after instruction);
 * - review: a spaced review (BKT; Phase 6 also rates the FSRS card from it);
 * - probe: the one-question prerequisite probe after two failures (BKT);
 * - held-out: the placement test's one graded-but-unused question. It is
 *   logged with its prediction (for placement validity, plan §10) and never
 *   changes the model.
 */
export type EvidencePhase = (typeof evidencePhases)[number];

export const attemptOutcomes = ["correct", "incorrect", "partial", "dont-know"] as const;
/** "dont-know" is the always-present "I don't know" button: it counts as c = 0. */
export type AttemptOutcome = (typeof attemptOutcomes)[number];

export const evidenceGraders = ["answer-key", "cas", "claude", "none"] as const;
/**
 * Who decided `gradedCorrectness`. "none" is only for "I don't know" (nothing
 * was graded). Code grades; Claude's label is soft evidence (plan §5 rule 4).
 */
export type EvidenceGrader = (typeof evidenceGraders)[number];

export const itemKinds = ["mcq", "numeric", "expression", "solutions", "interval", "matrix", "worked"] as const;
/**
 * The graph's item kinds (bridge/src/graph/types.ts `itemKinds`; plan §6.2
 * Item). Everything but mcq and worked is a typed answer checked by the CAS
 * (a number, an expression, a solution set, an interval, a matrix), so those
 * share one guess and slip.
 */
export type ItemKind = (typeof itemKinds)[number];

export const knowledgeClasses = ["known", "uncertain", "unknown"] as const;
/**
 * What the probability alone says (the placement test's output, §6.2 step 8):
 * known at or above `knowledge.knownAtOrAbove`, unknown at or below
 * `knowledge.unknownAtOrBelow`, uncertain between.
 */
export type KnowledgeClass = (typeof knowledgeClasses)[number];

export const masteryStatuses = ["unknown", "uncertain", "ready", "known", "learning", "mastered", "due"] as const;
/**
 * A skill's status for the planner and the Map screen, decided in this order
 * (mastery.ts `masteryStatus`):
 * - mastered / due: the mastery rule holds (due when its review is due);
 * - learning: it has tutor or review attempts but the rule doesn't hold;
 * - known: the probability says known (placement or inference) without the
 *   direct evidence the mastery rule needs. Not in the plan's list: without
 *   it a skill the placement test showed the student knows would read as
 *   "uncertain";
 * - ready: not known, and every essential prerequisite is known (the outer
 *   fringe);
 * - unknown / uncertain: the knowledge class.
 */
export type MasteryStatus = (typeof masteryStatuses)[number];

/** BKT's guess (G) and slip (S) for one item. */
export type GuessSlip = {
  /** P(correct | the student doesn't know the skill). */
  guess: number;
  /** P(wrong | the student knows the skill). */
  slip: number;
};

/** One row of the append-only evidence log, as stored. */
export type EvidenceRecord = {
  /** Assigned by SQLite, never reused (AUTOINCREMENT). Replay runs in this order. */
  evidenceId: number;
  studentId: string;
  /** ISO 8601, UTC. */
  recordedAt: string;
  skillId: string;
  itemId: string;
  itemKind: ItemKind;
  /** The item's own guess value, when it overrides the item kind's. */
  guessOverride: number | null;
  /** The item's own slip value, when it overrides the item kind's. */
  slipOverride: number | null;
  phase: EvidencePhase;
  outcome: AttemptOutcome;
  /** `c` in the plan: the graded probability that the answer is correct, 0…1. */
  gradedCorrectness: number;
  gradedBy: EvidenceGrader;
  /** 1-based step of a worked answer where the first error is, when graded. */
  firstErrorStep: number | null;
  misconceptionIds: string[];
  hintsUsed: number;
  timeTakenMs: number | null;
  /**
   * The student was taught this skill (a teach unit, a worked example, or
   * feedback on a wrong answer) since their previous attempt at it. BKT's
   * learning step is applied before this attempt is scored. Recorded on the
   * later attempt because only then is it known that instruction happened.
   */
  afterInstruction: boolean;
  /** The model's P(correct) just before this attempt, for AUC and calibration (§10). */
  pPredBefore: number;
  sessionId: string | null;
};

/** One skill's row in the mastery cache (rebuilt from evidence by replay.ts). */
export type SkillMasterySnapshot = {
  skillId: string;
  /** P(the student knows the skill). */
  probability: number;
  status: MasteryStatus;
  knowledge: KnowledgeClass;
  /** Attempts at this skill itself, every phase but held-out. */
  directAttempts: number;
  /** Direct attempts with no hints: only these count toward mastery (§5 rule 12). */
  unaidedAttempts: number;
  /** Different items among the unaided attempts. */
  distinctUnaidedItems: number;
  /** Misconceptions tagged on any of the last few direct attempts (mastery.misconceptionFreeRecentAttempts). */
  activeMisconceptionIds: string[];
  /** The last evidence row that changed this skill's probability, directly or by inference. */
  lastEvidenceId: number | null;
  lastUpdatedAt: string | null;
  lastDirectAttemptAt: string | null;
};

/** Every skill's current snapshot, keyed by skill ID. */
export type LearnerSnapshot = ReadonlyMap<string, SkillMasterySnapshot>;
