// The placement test (plan §6.2 "The placement test"; Knowledge Space Theory,
// ALEKS-style): 20–30 questions that place a student on every skill between
// their old syllabus and their goals.
//
// The steps, as the plan numbers them:
//   1. Scope: the route's goal skills plus all their ancestors.
//   2. Priors from the route (priors.ts), or whatever the model already holds.
//   3. Shortlist: the skills whose P(known) is nearest 0.5 (the plan says
//      15; simulation chose 60, see below).
//   4. Ask the question with the largest expected gain (placementInformation.ts),
//      never more than 2 in a row from one strand. The plan's gain is in bits;
//      simulation chose the expected number of skills newly classified, with
//      bits kept for the stop rule and the record (`selection`).
//   5. Code grades it; "I don't know" is always allowed and counts as c = 0.
//   6. One held-out question per test is graded but never used.
//   7. Stop at 30 questions, or once 85% of the scope is classified (known or
//      unknown), or once the best expected gain is under 0.05 bits after
//      question 15. A test can be split over two sittings.
//   8. Report known / unknown / uncertain skills, the fringes and the
//      per-cluster summaries (placementResult.ts).
//
// Two levels (plan §6.2, "my design"): the v1 route has 300–400 skills, so the
// test first asks about topic clusters, then about skills. Level 1 shortlists
// the clusters whose mean P(known) is nearest 0.5, asks at most one question
// per cluster, and scores questions by the clusters' uncertainty; it ends after
// `clusterLevel.maxQuestions` questions or when no open cluster is left (a
// cluster is open until 85% of it is classified). Level 2 shortlists the
// skills nearest 0.5 inside the clusters that are still open, and scores by
// the skills' uncertainty.
//
// The held-out question: one skill is picked at random from the scope when the
// test starts and kept out of the adaptive questions, so its answer is predicted
// from inference alone. It is asked last, once a stop rule has fired, so its
// pPredBefore is the final placement's prediction; across students these give
// the placement's validity (AUROC, plan §10). It never changes the model (the
// evidence phase "held-out" is skipped by replay.ts, and this test doesn't
// apply it either). It counts toward the 30.
//
// The defaults are the plan's numbers except where simulation beat them by
// more than its noise: docs/simulation/placement-tuning.md has what was tried
// on synthetic students and why (regenerate it with simulateCli.ts). In short:
// with the plan's values the test classified about 30% of the scope in 30
// questions; with these about 51%, at 88% accuracy. The plan's estimate of
// ≈75% is not met on simulated students.
//
// The test itself holds no clock and no storage: placementSession.ts runs it
// against the learner model and saves its progress between sittings, and the
// simulator (learner/simulator/) runs it in memory. Everything is
// deterministic: the same graph, items, probabilities, answers and seed give
// the same questions.

import { seededRandom, randomIndex } from "../evaluation/seededRandom.js";
import { gradedCorrectnessForOutcome, guessSlipForItem, predictedCorrectProbability } from "./evidenceStrength.js";
import { compareStrings, placementScopeSkillIds, type LearnerGraphView } from "./graphView.js";
import { validateLearnerModelParameters, type LearnerModelParameters } from "./learnerParameters.js";
import { itemKinds, type AttemptOutcome, type GuessSlip, type ItemKind, type LearnerSnapshot } from "./learnerTypes.js";
import { classifyKnowledge } from "./mastery.js";
import {
  ClassificationGainObjective,
  ClusterUncertaintyObjective,
  expectedInformationGain,
  PropagationReachCache,
  SkillUncertaintyObjective,
  type UncertaintyObjective,
} from "./placementInformation.js";
import { summarizePlacement, type PlacementResultSummary } from "./placementResult.js";
import { applyPlacementEvidence } from "./placementUpdate.js";
import type { RoutePriorBasis } from "./priors.js";
import type { SkillProbabilities } from "./skillProbabilities.js";

// MARK: Parameters

export const placementSelections = ["information-gain", "classification-gain"] as const;
export type PlacementSelection = (typeof placementSelections)[number];

export type PlacementParameters = {
  /** Questions in all, the held-out one included. */
  maxQuestions: number;
  /** Level 2: how many skills nearest p = 0.5 are scored. */
  shortlistSize: number;
  /** Stop once this share of the scope is known or unknown; also when a cluster stops being open. */
  classifiedShareToStop: number;
  /** Stop when the best expected gain is below this many bits… */
  minimumInformationGainBits: number;
  /** …once this many questions have been asked. */
  informationGainStopAfterQuestions: number;
  /** No more than this many questions in a row from one strand. */
  maxSameStrandInARow: number;
  clusterLevel: {
    /** Level 1's question budget; 0 runs the test on skills only. */
    maxQuestions: number;
    /** How many clusters nearest a mean of 0.5 are scored. */
    shortlistSize: number;
  };
  /**
   * What "most informative" means (plan step 4): "information-gain", the
   * expected bits removed (the plan's rule), or "classification-gain", the
   * expected number of skills newly classified (placementInformation.ts).
   * Level 1 always scores by the clusters' uncertainty.
   */
  selection: PlacementSelection;
  /** Ask the one held-out question (plan step 6). */
  heldOutQuestion: boolean;
  /**
   * Item kinds the test may ask. Plan step 5 says code grades, so a worked
   * solution (graded by Claude) is left out by default.
   */
  itemKinds: readonly ItemKind[];
};

/**
 * The plan's values (§6.2), confirmed or changed by simulation: see
 * docs/simulation/placement-tuning.md (regenerated by
 * learner/simulator/simulateCli.ts) for what was tried and why these won.
 * Changed from the plan: the shortlist (15 → 60) and the selection (bits →
 * classification gain). The level-1 budget is this module's own; simulation
 * found no better one.
 */
export const defaultPlacementParameters: PlacementParameters = Object.freeze({
  maxQuestions: 30,
  shortlistSize: 60,
  classifiedShareToStop: 0.85,
  minimumInformationGainBits: 0.05,
  informationGainStopAfterQuestions: 15,
  maxSameStrandInARow: 2,
  clusterLevel: Object.freeze({ maxQuestions: 10, shortlistSize: 15 }),
  selection: "classification-gain",
  heldOutQuestion: true,
  itemKinds: Object.freeze(itemKinds.filter((kind) => kind !== "worked")),
});

/**
 * How far a placement answer's evidence spreads, as tuned by simulation
 * (docs/simulation/placement-tuning.md): κ, γ per hop and the hop limit of
 * the learner model's placement update. κ 1 and γ 1 mean an answer's evidence
 * passes on scaled only by each edge's conf × weight, for up to 3 hops; κ 1
 * with 5 hops classified more but let the careless student's accuracy fall
 * under 85%. They belong to the learner model's
 * parameters (learnerParameters.ts `placementPropagation`, whose defaults are
 * still the plan's 0.6 / 0.7 / 3 hops, which its own tests pin), and the
 * placement test runs with whatever the model has, so the bridge builds its
 * LearnerModel with `learnerModelParameters(tunedPlacementModelOverrides)`.
 */
export const tunedPlacementPropagation = Object.freeze({ kappa: 1, gammaPerHop: 1, maxHops: 3 });
export const tunedPlacementModelOverrides = Object.freeze({ placementPropagation: tunedPlacementPropagation });

export type PlacementParameterOverrides = Partial<Omit<PlacementParameters, "clusterLevel">> & {
  clusterLevel?: Partial<PlacementParameters["clusterLevel"]>;
};

/** The defaults with `overrides` merged in, validated. */
export function placementParameters(overrides: PlacementParameterOverrides = {}, base: PlacementParameters = defaultPlacementParameters): PlacementParameters {
  const merged: PlacementParameters = {
    ...base,
    ...overrides,
    clusterLevel: { ...base.clusterLevel, ...overrides.clusterLevel },
    itemKinds: [...(overrides.itemKinds ?? base.itemKinds)],
  };
  validatePlacementParameters(merged);
  return merged;
}

/** Throws a RangeError naming the first value out of range. */
export function validatePlacementParameters(parameters: PlacementParameters): void {
  requireWholeNumber(parameters.maxQuestions, "maxQuestions", 1);
  requireWholeNumber(parameters.shortlistSize, "shortlistSize", 1);
  requireWholeNumber(parameters.informationGainStopAfterQuestions, "informationGainStopAfterQuestions", 0);
  requireWholeNumber(parameters.maxSameStrandInARow, "maxSameStrandInARow", 1);
  requireWholeNumber(parameters.clusterLevel.maxQuestions, "clusterLevel.maxQuestions", 0);
  requireWholeNumber(parameters.clusterLevel.shortlistSize, "clusterLevel.shortlistSize", 1);
  if (!(parameters.classifiedShareToStop > 0 && parameters.classifiedShareToStop <= 1)) {
    throw new RangeError(`classifiedShareToStop must be in (0, 1], got ${parameters.classifiedShareToStop}`);
  }
  if (!(parameters.minimumInformationGainBits >= 0 && Number.isFinite(parameters.minimumInformationGainBits))) {
    throw new RangeError(`minimumInformationGainBits must be 0 or more, got ${parameters.minimumInformationGainBits}`);
  }
  if (typeof parameters.heldOutQuestion !== "boolean") throw new RangeError("heldOutQuestion must be true or false");
  if (!placementSelections.includes(parameters.selection)) throw new RangeError(`unknown selection "${String(parameters.selection)}"`);
  if (parameters.itemKinds.length === 0) throw new RangeError("itemKinds must name at least one item kind");
  for (const kind of parameters.itemKinds) {
    if (!itemKinds.includes(kind)) throw new RangeError(`unknown item kind "${kind}" in itemKinds`);
  }
}

function requireWholeNumber(value: number, name: string, minimum: number): void {
  if (!Number.isInteger(value) || value < minimum) throw new RangeError(`${name} must be a whole number of at least ${minimum}, got ${value}`);
}

// MARK: Items

/** A question the test can ask: one of the graph's own items (graph/items, plan §4.3). */
export type PlacementItem = {
  itemId: string;
  skillId: string;
  itemKind: ItemKind;
  /** The item's own G and S, when it overrides its kind's (an MCQ with five options guesses 0.2). */
  guessOverride?: number | null;
  slipOverride?: number | null;
};

export interface PlacementItemBank {
  /** The skill's items, by item ID. */
  itemsForSkill(skillId: string): readonly PlacementItem[];
  item(itemId: string): PlacementItem | undefined;
}

/** An indexed bank; throws on a duplicate item ID. */
export function createPlacementItemBank(items: Iterable<PlacementItem>): PlacementItemBank {
  const itemsById = new Map<string, PlacementItem>();
  const itemsBySkillId = new Map<string, PlacementItem[]>();
  for (const item of items) {
    if (itemsById.has(item.itemId)) throw new Error(`duplicate placement item ${item.itemId}`);
    const frozen = Object.freeze({ ...item });
    itemsById.set(item.itemId, frozen);
    const list = itemsBySkillId.get(item.skillId);
    if (list) list.push(frozen);
    else itemsBySkillId.set(item.skillId, [frozen]);
  }
  for (const list of itemsBySkillId.values()) list.sort((first, second) => compareStrings(first.itemId, second.itemId));
  const none: readonly PlacementItem[] = Object.freeze([]);
  return {
    itemsForSkill: (skillId) => itemsBySkillId.get(skillId) ?? none,
    item: (itemId) => itemsById.get(itemId),
  };
}

/** The parts of a compiled item (graph/build/graph.json, compileGraph.ts `CompiledItem`) the placement test reads. */
export type CompiledItemForPlacement = {
  id: string;
  skill: string;
  kind: ItemKind;
  choices?: readonly unknown[];
  /** A manual item: no code checked it, so faculty must. */
  needsReview?: boolean;
};

/**
 * The compiled graph's items as placement items. Items no code has checked
 * are left out unless asked for, because the placement grades with code
 * (plan step 5). An MCQ with other than four choices guesses one in its
 * number of choices (the kind's 0.25 assumes four).
 */
export function placementItemsFromCompiledItems(
  items: readonly CompiledItemForPlacement[],
  { includeItemsNeedingReview = false }: { includeItemsNeedingReview?: boolean } = {},
): PlacementItem[] {
  return items
    .filter((item) => includeItemsNeedingReview || !item.needsReview)
    .map((item) => {
      const choiceCount = item.kind === "mcq" ? (item.choices?.length ?? 0) : 0;
      const guessOverride = choiceCount >= 2 && choiceCount !== 4 ? 1 / choiceCount : null;
      return { itemId: item.id, skillId: item.skill, itemKind: item.kind, guessOverride };
    });
}

// MARK: Questions, answers, progress

export type PlacementLevel = "clusters" | "skills";
/** Why a question was asked: level 1, level 2, or the held-out question. */
export type PlacementQuestionPurpose = "cluster" | "skill" | "held-out";
export type PlacementStopReason = "question-limit" | "classified" | "information-gain" | "no-questions-left";

export type PlacementQuestion = {
  /** 1-based, across sittings. */
  questionNumber: number;
  skillId: string;
  itemId: string;
  itemKind: ItemKind;
  strand: string;
  cluster: string;
  /** The app shows every question alike; "held-out" is for the bridge and the evaluation only. */
  purpose: PlacementQuestionPurpose;
  /** Expected bits this question removes; null for the held-out question. */
  expectedInformationGainBits: number | null;
  /** The model's P(correct) for it. */
  pPredBefore: number;
  /** The "I don't know" button is always there (plan step 5). */
  dontKnowAllowed: true;
  sitting: number;
};

export type PlacementAnswerInput = {
  itemId: string;
  outcome: AttemptOutcome;
  /** c; defaults from the outcome ("I don't know" is always 0). */
  gradedCorrectness?: number;
  /** The evidence row the learner model wrote, when there is one. */
  evidenceId?: number | null;
  answeredAt?: string | null;
};

export type PlacementAnswerRecord = PlacementQuestion & {
  outcome: AttemptOutcome;
  gradedCorrectness: number;
  evidenceId: number | null;
  answeredAt: string | null;
};

export type PlacementSitting = {
  sitting: number;
  sessionId: string | null;
  startedAt: string | null;
  endedAt: string | null;
};

export const placementProgressFormat = "cognify.placement-progress";

/**
 * Everything needed to carry on in a later sitting, as plain JSON (stored by
 * LearnerStore.savePlacementProgress). The probabilities aren't in it: they are
 * the learner model's, rebuilt from the evidence log.
 */
export type PlacementProgress = {
  format: typeof placementProgressFormat;
  formatVersion: 1;
  graphVersion: string;
  goalSkillIds: string[];
  parameters: PlacementParameters;
  seed: number;
  /** The reserved held-out question, or null when the test has none. */
  heldOut: { skillId: string; itemId: string } | null;
  answers: PlacementAnswerRecord[];
  sittings: PlacementSitting[];
  stopReason: PlacementStopReason | null;
  finished: boolean;
};

export const placementResultFormat = "cognify.placement-result";

export type PlacementResult = PlacementResultSummary & {
  format: typeof placementResultFormat;
  formatVersion: 1;
  graphVersion: string;
  goalSkillIds: string[];
  scopeSize: number;
  questionsAsked: number;
  adaptiveQuestions: number;
  sittings: number;
  stopReason: PlacementStopReason | null;
  heldOut: { skillId: string; itemId: string; outcome: AttemptOutcome; gradedCorrectness: number; pPredBefore: number } | null;
  answers: PlacementAnswerRecord[];
};

// MARK: The test

export type PlacementTestSetup = {
  graph: LearnerGraphView;
  itemBank: PlacementItemBank;
  /** κ, γ, G and S per item kind, and the known/unknown thresholds. */
  modelParameters: LearnerModelParameters;
  /** The route's goals; empty puts every skill in scope. */
  goalSkillIds: readonly string[];
  /**
   * P(known) now: the route priors for a new student, the learner model's
   * values otherwise. When resuming they must already include this test's
   * earlier answers (the model's do). Updated in place as answers come in.
   */
  probabilities: SkillProbabilities;
  /** Why each prior is what it is, for the results screen ("never taught on your old syllabus"). */
  priorBasisOf?: (skillId: string) => RoutePriorBasis;
};

type Candidate = {
  skillId: string;
  item: PlacementItem;
  guessSlip: GuessSlip;
  bits: number;
  probabilityRight: number;
  strand: string;
  grade: number;
};

/** One shortlist entry: a skill (level 2) or a cluster's askable skills (level 1). */
type CandidateGroup = { skillIds: readonly string[]; strand: string };

type AdaptiveChoice = { question: PlacementQuestion; bestAvailableBits: number };

/** Two gains closer than this are a tie, so rounding can't decide between questions. */
const gainTieTolerance = 1e-12;

export class PlacementTest {
  readonly graph: LearnerGraphView;
  readonly itemBank: PlacementItemBank;
  readonly modelParameters: LearnerModelParameters;
  readonly parameters: PlacementParameters;
  readonly probabilities: SkillProbabilities;
  readonly goalSkillIds: readonly string[];
  /** Sorted. */
  readonly scopeSkillIds: readonly string[];
  private readonly scope: ReadonlySet<string>;
  private readonly allowedItemKinds: ReadonlySet<ItemKind>;
  private readonly reach: PropagationReachCache;
  private readonly priorBasisOf: (skillId: string) => RoutePriorBasis;
  private readonly progressState: PlacementProgress;
  private readonly askedItemIds = new Set<string>();
  private readonly scopeReachCounts = new Map<string, number>();
  private pending: PlacementQuestion | undefined;

  private constructor(setup: PlacementTestSetup, progress: PlacementProgress) {
    validateLearnerModelParameters(setup.modelParameters);
    validatePlacementParameters(progress.parameters);
    this.graph = setup.graph;
    this.itemBank = setup.itemBank;
    this.modelParameters = setup.modelParameters;
    this.parameters = progress.parameters;
    this.probabilities = setup.probabilities;
    this.priorBasisOf = setup.priorBasisOf ?? (() => "default");
    this.goalSkillIds = Object.freeze([...progress.goalSkillIds]);
    const scope =
      this.goalSkillIds.length === 0
        ? new Set(setup.graph.skills().map((skill) => skill.skillId))
        : placementScopeSkillIds(setup.graph, this.goalSkillIds);
    this.scope = scope;
    this.scopeSkillIds = Object.freeze([...scope].sort(compareStrings));
    this.allowedItemKinds = new Set(this.parameters.itemKinds);
    this.reach = new PropagationReachCache(setup.graph, setup.modelParameters.placementPropagation);
    this.progressState = progress;
    for (const answer of progress.answers) this.askedItemIds.add(answer.itemId);
  }

  /** A new test. The held-out question is reserved now, from `seed`. */
  static start(
    setup: PlacementTestSetup,
    options: { parameters?: PlacementParameters; seed?: number; sessionId?: string | null; startedAt?: string | null } = {},
  ): PlacementTest {
    for (const goalSkillId of setup.goalSkillIds) {
      if (!setup.graph.skill(goalSkillId)) throw new RangeError(`goal skill ${goalSkillId} isn't in the graph`);
    }
    const seed = options.seed ?? 1;
    if (!Number.isInteger(seed)) throw new RangeError(`the seed must be a whole number, got ${seed}`);
    const progress: PlacementProgress = {
      format: placementProgressFormat,
      formatVersion: 1,
      graphVersion: setup.graph.graphVersion,
      goalSkillIds: [...new Set(setup.goalSkillIds)].sort(compareStrings),
      parameters: placementParameters({}, options.parameters ?? defaultPlacementParameters),
      seed,
      heldOut: null,
      answers: [],
      sittings: [{ sitting: 1, sessionId: options.sessionId ?? null, startedAt: options.startedAt ?? null, endedAt: null }],
      stopReason: null,
      finished: false,
    };
    const test = new PlacementTest(setup, progress);
    progress.heldOut = test.reserveHeldOutQuestion(seed);
    return test;
  }

  /**
   * Carries on from saved progress. `setup.probabilities` must already include
   * the earlier answers (the learner model's do). The graph may have changed
   * since: the scope is worked out again from the goals.
   */
  static resume(setup: PlacementTestSetup, saved: PlacementProgress): PlacementTest {
    // A copy: the test appends to its progress, and the caller's object must stay as it was saved.
    return new PlacementTest(setup, parsePlacementProgress(structuredClone(saved)));
  }

  // MARK: Reading the state

  get finished(): boolean {
    return this.progressState.finished;
  }

  get stopReason(): PlacementStopReason | null {
    return this.progressState.stopReason;
  }

  get answers(): readonly PlacementAnswerRecord[] {
    return this.progressState.answers;
  }

  get heldOutSkillId(): string | null {
    return this.progressState.heldOut?.skillId ?? null;
  }

  /** The sitting now under way (1 for the first). */
  get sitting(): number {
    return this.progressState.sittings.length === 0 ? 1 : this.progressState.sittings.at(-1)!.sitting;
  }

  /** The question asked and not yet answered, if any. */
  get pendingQuestion(): PlacementQuestion | undefined {
    return this.pending;
  }

  /** The level the next adaptive question comes from. */
  get level(): PlacementLevel {
    if (this.parameters.clusterLevel.maxQuestions === 0) return "skills";
    const answers = this.progressState.answers;
    if (answers.some((answer) => answer.purpose === "skill")) return "skills";
    const clusterQuestions = answers.filter((answer) => answer.purpose === "cluster").length;
    return clusterQuestions >= this.parameters.clusterLevel.maxQuestions ? "skills" : "clusters";
  }

  /** The share of the scope that is known or unknown. */
  classifiedShare(): number {
    if (this.scopeSkillIds.length === 0) return 1;
    let classified = 0;
    for (const skillId of this.scopeSkillIds) if (this.isClassified(skillId)) classified += 1;
    return classified / this.scopeSkillIds.length;
  }

  /** A copy of the progress, as plain JSON, to save. */
  progress(): PlacementProgress {
    return structuredClone(this.progressState);
  }

  // MARK: Sittings

  /** Starts the next sitting (after `resume`); the previous one is closed if it wasn't. */
  startSitting(sitting: { sessionId?: string | null; startedAt?: string | null } = {}): void {
    const previous = this.progressState.sittings.at(-1);
    if (previous && previous.endedAt === null) previous.endedAt = sitting.startedAt ?? null;
    this.progressState.sittings.push({
      sitting: (previous?.sitting ?? 0) + 1,
      sessionId: sitting.sessionId ?? null,
      startedAt: sitting.startedAt ?? null,
      endedAt: null,
    });
    // A question shown in the last sitting and never answered is chosen again (deterministically the same one).
    this.pending = undefined;
  }

  endSitting(endedAt: string | null = null): void {
    const current = this.progressState.sittings.at(-1);
    if (current && current.endedAt === null) current.endedAt = endedAt;
  }

  // MARK: Asking

  /**
   * The question to ask now, or undefined once the test is over. Asking again
   * before an answer returns the same question. When a stop rule fires, the
   * held-out question comes last.
   */
  nextQuestion(): PlacementQuestion | undefined {
    if (this.progressState.finished) return undefined;
    if (this.pending) return this.pending;
    if (this.progressState.stopReason === null) {
      const decision = this.decideNextAdaptiveQuestion();
      if ("question" in decision) {
        this.pending = decision.question;
        return decision.question;
      }
      this.progressState.stopReason = decision.stopReason;
    }
    const heldOut = this.heldOutQuestionIfDue();
    if (heldOut) {
      this.pending = heldOut;
      return heldOut;
    }
    this.progressState.finished = true;
    return undefined;
  }

  /**
   * Records the answer to the pending question and, unless it is the held-out
   * question, applies the placement update (placementUpdate.ts) to the
   * probabilities.
   */
  recordAnswer(input: PlacementAnswerInput): PlacementAnswerRecord {
    const question = this.pending;
    if (!question) throw new Error("no placement question is waiting for an answer");
    if (input.itemId !== question.itemId) throw new Error(`the waiting question is ${question.itemId}, not ${input.itemId}`);
    const gradedCorrectness = gradedCorrectnessForOutcome(input.outcome, input.gradedCorrectness);
    if (question.purpose !== "held-out") {
      const item = this.itemBank.item(question.itemId)!;
      applyPlacementEvidence(
        this.probabilities,
        this.graph,
        { skillId: question.skillId, gradedCorrectness, guessSlip: this.guessSlipFor(item) },
        this.modelParameters.placementPropagation,
      );
    }
    const record: PlacementAnswerRecord = {
      ...question,
      outcome: input.outcome,
      gradedCorrectness,
      evidenceId: input.evidenceId ?? null,
      answeredAt: input.answeredAt ?? null,
    };
    this.progressState.answers.push(record);
    this.askedItemIds.add(question.itemId);
    this.pending = undefined;
    // The held-out question is always the last one.
    if (question.purpose === "held-out") this.progressState.finished = true;
    return record;
  }

  // MARK: Results

  /** The results for the probabilities now (normally once `finished`). Pass the learner model's snapshot when there is one. */
  result(options: { snapshot?: LearnerSnapshot; nextSkillCount?: number } = {}): PlacementResult {
    const answers = this.progressState.answers;
    const adaptive = answers.filter((answer) => answer.purpose !== "held-out");
    const heldOutAnswer = answers.find((answer) => answer.purpose === "held-out");
    const summary = summarizePlacement({
      graph: this.graph,
      scope: this.scope,
      goalSkillIds: this.goalSkillIds,
      probabilityOf: (skillId) => this.probabilities.get(skillId),
      knowledge: this.modelParameters.knowledge,
      priorBasisOf: this.priorBasisOf,
      askedSkillIds: new Set(adaptive.map((answer) => answer.skillId)),
      snapshot: options.snapshot,
      nextSkillCount: options.nextSkillCount,
    });
    return {
      format: placementResultFormat,
      formatVersion: 1,
      graphVersion: this.graph.graphVersion,
      goalSkillIds: [...this.goalSkillIds],
      scopeSize: this.scopeSkillIds.length,
      questionsAsked: answers.length,
      adaptiveQuestions: adaptive.length,
      sittings: this.progressState.sittings.length,
      stopReason: this.progressState.stopReason,
      ...summary,
      heldOut: heldOutAnswer
        ? {
            skillId: heldOutAnswer.skillId,
            itemId: heldOutAnswer.itemId,
            outcome: heldOutAnswer.outcome,
            gradedCorrectness: heldOutAnswer.gradedCorrectness,
            pPredBefore: heldOutAnswer.pPredBefore,
          }
        : null,
      answers: structuredClone(answers) as PlacementAnswerRecord[],
    };
  }

  // MARK: Choosing

  private decideNextAdaptiveQuestion(): AdaptiveChoice | { stopReason: PlacementStopReason } {
    const answers = this.progressState.answers;
    const adaptiveAnswered = answers.filter((answer) => answer.purpose !== "held-out").length;
    const heldOutStillToCome = this.progressState.heldOut && !answers.some((answer) => answer.purpose === "held-out") ? 1 : 0;
    if (adaptiveAnswered + heldOutStillToCome >= this.parameters.maxQuestions) return { stopReason: "question-limit" };
    if (this.classifiedShare() >= this.parameters.classifiedShareToStop) return { stopReason: "classified" };
    const choice = this.chooseAdaptiveQuestion({ stopRuleApplies: adaptiveAnswered >= this.parameters.informationGainStopAfterQuestions });
    if (!choice) return { stopReason: "no-questions-left" };
    if (
      adaptiveAnswered >= this.parameters.informationGainStopAfterQuestions &&
      choice.bestAvailableBits < this.parameters.minimumInformationGainBits
    ) {
      return { stopReason: "information-gain" };
    }
    return choice;
  }

  /** `stopRuleApplies`: the best gain in bits is needed for the stop rule (worked out separately when selection isn't by bits). */
  private chooseAdaptiveQuestion({ stopRuleApplies }: { stopRuleApplies: boolean }): AdaptiveChoice | undefined {
    const openClusterIds = this.openClusterIds();
    let level = this.level;
    let pool = level === "clusters" ? this.clusterLevelPool(openClusterIds) : [];
    if (pool.length === 0) {
      // No open cluster left to ask about: level 1 is over.
      level = "skills";
      pool = this.skillLevelPool(openClusterIds);
    }
    if (pool.length === 0) return undefined;
    const shortlistSize = level === "clusters" ? this.parameters.clusterLevel.shortlistSize : this.parameters.shortlistSize;
    const objective = this.objectiveFor(level);

    const shortlist = pool.slice(0, shortlistSize);
    const scored = this.score(shortlist, objective);
    if (scored.length === 0) return undefined;
    // Classification gain counts skills, not bits; the plan's stop rule and the question's record are in bits.
    const scoresInBits = level === "clusters" || this.parameters.selection === "information-gain";
    const bitsOf = (candidates: readonly Candidate[]) => (scoresInBits ? candidates : this.score(shortlist, this.skillBitsObjective()));
    const bestAvailableBits = stopRuleApplies ? Math.max(...bitsOf(scored).map((candidate) => candidate.bits)) : Number.POSITIVE_INFINITY;

    let allowed = scored;
    const blockedStrand = this.blockedStrand();
    if (blockedStrand !== undefined) {
      allowed = scored.filter((candidate) => candidate.strand !== blockedStrand);
      if (allowed.length === 0) {
        // The whole shortlist is the strand that just had its run: look past it.
        const otherStrands = pool.filter((group) => group.strand !== blockedStrand).slice(0, shortlistSize);
        allowed = this.score(otherStrands, objective);
      }
      // Only that strand has questions left, so the run limit can't be kept.
      if (allowed.length === 0) allowed = scored;
    }

    const best = allowed.reduce((winner, candidate) => (isBetterCandidate(candidate, winner) ? candidate : winner));
    const skill = this.graph.skill(best.skillId)!;
    const bestBits = scoresInBits
      ? best.bits
      : expectedInformationGain({ skillId: best.skillId, guessSlip: best.guessSlip, probabilityOf: (skillId) => this.probabilities.get(skillId), reach: this.reach, objective: this.skillBitsObjective() }).bits;
    return {
      bestAvailableBits,
      question: {
        questionNumber: this.progressState.answers.length + 1,
        skillId: best.skillId,
        itemId: best.item.itemId,
        itemKind: best.item.itemKind,
        strand: skill.strand,
        cluster: skill.cluster,
        purpose: level === "clusters" ? "cluster" : "skill",
        expectedInformationGainBits: bestBits,
        pPredBefore: best.probabilityRight,
        dontKnowAllowed: true,
        sitting: this.sitting,
      },
    };
  }

  /** Level 1: open clusters not yet asked about at this level, nearest a mean of 0.5 first. */
  private clusterLevelPool(openClusterIds: ReadonlySet<string>): CandidateGroup[] {
    const askedClusterIds = new Set(
      this.progressState.answers.filter((answer) => answer.purpose === "cluster").map((answer) => answer.cluster),
    );
    const membersByClusterId = new Map<string, string[]>();
    for (const skillId of this.scopeSkillIds) {
      const clusterId = this.graph.skill(skillId)!.cluster;
      const members = membersByClusterId.get(clusterId);
      if (members) members.push(skillId);
      else membersByClusterId.set(clusterId, [skillId]);
    }
    const groups: (CandidateGroup & { distanceFromHalf: number; size: number; clusterId: string })[] = [];
    for (const [clusterId, members] of membersByClusterId) {
      if (!openClusterIds.has(clusterId) || askedClusterIds.has(clusterId)) continue;
      const askable = members.filter((skillId) => this.isAskable(skillId));
      if (askable.length === 0) continue;
      const mean = members.reduce((total, skillId) => total + this.probabilities.get(skillId), 0) / members.length;
      groups.push({
        clusterId,
        skillIds: askable,
        strand: this.graph.skill(askable[0])!.strand,
        distanceFromHalf: Math.abs(mean - 0.5),
        size: members.length,
      });
    }
    return groups.sort(
      (first, second) =>
        first.distanceFromHalf - second.distanceFromHalf || second.size - first.size || compareStrings(first.clusterId, second.clusterId),
    );
  }

  /**
   * Level 2: askable skills in the open clusters (or anywhere, when none of
   * those is askable), nearest p = 0.5 first. Many skills start at exactly the
   * same prior, so ties go to the skill whose answer reaches the most of the
   * scope; by ID they would go to whichever strand sorts first.
   */
  private skillLevelPool(openClusterIds: ReadonlySet<string>): CandidateGroup[] {
    const askable = this.scopeSkillIds.filter((skillId) => this.isAskable(skillId));
    const inOpenClusters = askable.filter((skillId) => openClusterIds.has(this.graph.skill(skillId)!.cluster));
    const skillIds = inOpenClusters.length > 0 ? inOpenClusters : askable;
    return skillIds
      .map((skillId) => ({ skillId, distanceFromHalf: Math.abs(this.probabilities.get(skillId) - 0.5), reach: this.scopeReachCount(skillId) }))
      .sort(
        (first, second) =>
          first.distanceFromHalf - second.distanceFromHalf || second.reach - first.reach || compareStrings(first.skillId, second.skillId),
      )
      .map(({ skillId }) => ({ skillIds: [skillId], strand: this.graph.skill(skillId)!.strand }));
  }

  /** In-scope skills one answer on this skill can move: its ancestors (if right) and descendants (if wrong) within reach. */
  private scopeReachCount(skillId: string): number {
    let count = this.scopeReachCounts.get(skillId);
    if (count === undefined) {
      count = 0;
      for (const direction of ["ancestors", "descendants"] as const) {
        for (const reached of this.reach.reach(skillId, direction)) if (this.scope.has(reached.skillId)) count += 1;
      }
      this.scopeReachCounts.set(skillId, count);
    }
    return count;
  }

  private skillBitsObjective(): UncertaintyObjective {
    return new SkillUncertaintyObjective(this.scope, (skillId) => this.probabilities.get(skillId));
  }

  private objectiveFor(level: PlacementLevel): UncertaintyObjective {
    const probabilityOf = (skillId: string) => this.probabilities.get(skillId);
    if (level === "skills") {
      return this.parameters.selection === "classification-gain"
        ? new ClassificationGainObjective(this.scope, probabilityOf, this.modelParameters.knowledge)
        : new SkillUncertaintyObjective(this.scope, probabilityOf);
    }
    return new ClusterUncertaintyObjective(this.scope, (skillId) => this.graph.skill(skillId)!.cluster, probabilityOf);
  }

  private score(groups: readonly CandidateGroup[], objective: UncertaintyObjective): Candidate[] {
    const probabilityOf = (skillId: string) => this.probabilities.get(skillId);
    const candidates: Candidate[] = [];
    for (const group of groups) {
      for (const skillId of group.skillIds) {
        const skill = this.graph.skill(skillId)!;
        for (const item of this.unusedItems(skillId)) {
          const guessSlip = this.guessSlipFor(item);
          const gain = expectedInformationGain({ skillId, guessSlip, probabilityOf, reach: this.reach, objective });
          candidates.push({
            skillId,
            item,
            guessSlip,
            bits: gain.bits,
            probabilityRight: gain.probabilityRight,
            strand: skill.strand,
            grade: skill.grade,
          });
        }
      }
    }
    return candidates;
  }

  /** The strand of the last `maxSameStrandInARow` questions when they all share one. */
  private blockedStrand(): string | undefined {
    const run = this.parameters.maxSameStrandInARow;
    const recent = this.progressState.answers.filter((answer) => answer.purpose !== "held-out").slice(-run);
    if (recent.length < run) return undefined;
    const strand = recent[0].strand;
    return recent.every((answer) => answer.strand === strand) ? strand : undefined;
  }

  /** Clusters under `classifiedShareToStop` classified: the ones that "come out uncertain". */
  private openClusterIds(): Set<string> {
    const countsByClusterId = new Map<string, { size: number; classified: number }>();
    for (const skillId of this.scopeSkillIds) {
      const clusterId = this.graph.skill(skillId)!.cluster;
      let counts = countsByClusterId.get(clusterId);
      if (!counts) countsByClusterId.set(clusterId, (counts = { size: 0, classified: 0 }));
      counts.size += 1;
      if (this.isClassified(skillId)) counts.classified += 1;
    }
    const open = new Set<string>();
    for (const [clusterId, counts] of countsByClusterId) {
      if (counts.classified / counts.size < this.parameters.classifiedShareToStop) open.add(clusterId);
    }
    return open;
  }

  // MARK: The held-out question

  /** A random askable skill in scope and one of its items; null without a held-out question or with too few skills. */
  private reserveHeldOutQuestion(seed: number): { skillId: string; itemId: string } | null {
    if (!this.parameters.heldOutQuestion) return null;
    const askable = this.scopeSkillIds.filter((skillId) => this.allowedItems(skillId).length > 0);
    // With a single askable skill, holding it out would leave nothing to place the student with.
    if (askable.length < 2) return null;
    const random = seededRandom(seed);
    const skillId = askable[randomIndex(random, askable.length)];
    const items = this.allowedItems(skillId);
    return { skillId, itemId: items[randomIndex(random, items.length)].itemId };
  }

  private heldOutQuestionIfDue(): PlacementQuestion | undefined {
    const heldOut = this.progressState.heldOut;
    if (!heldOut || this.progressState.answers.some((answer) => answer.purpose === "held-out")) return undefined;
    const item = this.itemBank.item(heldOut.itemId);
    const skill = this.graph.skill(heldOut.skillId);
    // The graph or the items changed between sittings and the question is gone.
    if (!item || !skill || item.skillId !== heldOut.skillId) return undefined;
    return {
      questionNumber: this.progressState.answers.length + 1,
      skillId: heldOut.skillId,
      itemId: heldOut.itemId,
      itemKind: item.itemKind,
      strand: skill.strand,
      cluster: skill.cluster,
      purpose: "held-out",
      expectedInformationGainBits: null,
      pPredBefore: predictedCorrectProbability(this.probabilities.get(heldOut.skillId), this.guessSlipFor(item)),
      dontKnowAllowed: true,
      sitting: this.sitting,
    };
  }

  // MARK: Helpers

  private isClassified(skillId: string): boolean {
    return classifyKnowledge(this.probabilities.get(skillId), this.modelParameters.knowledge) !== "uncertain";
  }

  /** In scope, not held out, and with an item of an allowed kind not yet asked. */
  private isAskable(skillId: string): boolean {
    if (skillId === this.progressState.heldOut?.skillId) return false;
    return this.unusedItems(skillId).length > 0;
  }

  private allowedItems(skillId: string): PlacementItem[] {
    return this.itemBank.itemsForSkill(skillId).filter((item) => this.allowedItemKinds.has(item.itemKind));
  }

  private unusedItems(skillId: string): PlacementItem[] {
    return this.allowedItems(skillId).filter((item) => !this.askedItemIds.has(item.itemId));
  }

  private guessSlipFor(item: PlacementItem): GuessSlip {
    return guessSlipForItem(item.itemKind, { guess: item.guessOverride, slip: item.slipOverride }, this.modelParameters.guessSlipByItemKind);
  }
}

/** More bits wins; a tie goes to the lower grade (earlier foundations first), then skill ID, then item ID. */
function isBetterCandidate(candidate: Candidate, incumbent: Candidate): boolean {
  if (candidate.bits > incumbent.bits + gainTieTolerance) return true;
  if (candidate.bits < incumbent.bits - gainTieTolerance) return false;
  return (
    candidate.grade - incumbent.grade ||
    compareStrings(candidate.skillId, incumbent.skillId) ||
    compareStrings(candidate.item.itemId, incumbent.item.itemId)
  ) < 0;
}

/** Checks saved progress has the shape this version writes; throws with what's wrong. */
export function parsePlacementProgress(value: unknown): PlacementProgress {
  if (typeof value !== "object" || value === null) throw new Error("placement progress is missing");
  const progress = value as Partial<PlacementProgress>;
  if (progress.format !== placementProgressFormat) throw new Error("this isn't a placement test's saved progress");
  if (progress.formatVersion !== 1) throw new Error(`placement progress version ${String(progress.formatVersion)} isn't supported`);
  if (!Array.isArray(progress.goalSkillIds) || !Array.isArray(progress.answers) || !Array.isArray(progress.sittings)) {
    throw new Error("placement progress is incomplete");
  }
  if (typeof progress.seed !== "number" || typeof progress.finished !== "boolean" || typeof progress.graphVersion !== "string") {
    throw new Error("placement progress is incomplete");
  }
  // Over the defaults, so progress saved before a parameter existed resumes with that parameter's default.
  const parameters = placementParameters({}, { ...defaultPlacementParameters, ...(progress.parameters as Partial<PlacementParameters>) });
  return { ...(progress as PlacementProgress), parameters };
}
