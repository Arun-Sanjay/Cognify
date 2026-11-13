// The learner model as one object: the store, the graph and the parameters
// together (plan §6.2). This is what the placement test and the tutor engine
// call; the pure modules beside it (placementUpdate, tutoringUpdate,
// mastery, priors, replay) are what it is built from, and stay usable on
// their own for the simulator.
//
// Recording an attempt is one transaction: the evidence row (with the
// prediction made just before it) and the student's refreshed mastery cache
// and violations. The update itself is `LearnerReplayState.apply`, the very
// step a full replay runs, kept in memory per student, so the live cache
// always equals a rebuild from the evidence. If anything fails, the
// in-memory state is dropped and rebuilt from the database on next use.
//
// The cache is rebuilt by itself when it was built from other parameters,
// another graph version, or evidence this process hasn't seen.

import { gradedCorrectnessForOutcome } from "./evidenceStrength.js";
import type { EdgeViolation } from "./edgeViolations.js";
import { placementScopeSkillIds, type LearnerGraphView } from "./graphView.js";
import {
  defaultLearnerModelParameters,
  learnerParametersFingerprint,
  stableJson,
  validateLearnerModelParameters,
  type LearnerModelParameters,
} from "./learnerParameters.js";
import type { LearnerStore, StudentRecord } from "./learnerStore.js";
import {
  attemptOutcomes,
  evidenceGraders,
  evidencePhases,
  itemKinds,
  type AttemptOutcome,
  type EvidenceGrader,
  type EvidencePhase,
  type EvidenceRecord,
  type ItemKind,
  type LearnerSnapshot,
  type LearnerTrack,
  type SkillMasterySnapshot,
} from "./learnerTypes.js";
import {
  checkMasteryRule,
  choosePrerequisiteProbe,
  innerFringeSkillIds,
  needsPrerequisiteProbe,
  outerFringeSkillIds,
  rankNextSkills,
  type DirectAttemptSummary,
  type MasteryRuleCheck,
  type NextSkillCandidate,
  type PrerequisiteProbeTarget,
} from "./mastery.js";
import type { SkillProbabilityChange } from "./placementUpdate.js";
import type { StudentRoutePriors } from "./priors.js";
import { LearnerReplayState, replayEvidence, type AttemptForPrediction, type ReplayResult } from "./replay.js";
import type { SkillProbabilities } from "./skillProbabilities.js";

export type RecordAttemptInput = {
  studentId: string;
  skillId: string;
  itemId: string;
  itemKind: ItemKind;
  phase: EvidencePhase;
  outcome: AttemptOutcome;
  /** c. Defaults from the outcome (correct 1, incorrect 0); "I don't know" is always 0; partial needs it. */
  gradedCorrectness?: number;
  /** "none" exactly when the outcome is "dont-know". */
  gradedBy: EvidenceGrader;
  firstErrorStep?: number | null;
  misconceptionIds?: readonly string[];
  hintsUsed?: number;
  timeTakenMs?: number | null;
  /** Only in tutor, review and probe phases: placement assumes no learning. */
  afterInstruction?: boolean;
  sessionId?: string | null;
  /** The item's own G and S, when it overrides its kind's. */
  guessOverride?: number | null;
  slipOverride?: number | null;
  recordedAt?: Date;
};

export type RecordAttemptResult = {
  evidence: EvidenceRecord;
  pPredBefore: number;
  update: "placement" | "tutoring" | "none";
  /** The answered skill first, then the inferred ones. */
  probabilityChanges: SkillProbabilityChange[];
  /** The answered skill's row after the update. */
  skill: SkillMasterySnapshot;
  /** Every row this attempt changed (probability, status, counts…), by skill ID. */
  changedSkills: SkillMasterySnapshot[];
  newViolations: EdgeViolation[];
};

export type LearnerModelOptions = {
  store: LearnerStore;
  graph: LearnerGraphView;
  parameters?: LearnerModelParameters;
  now?: () => Date;
};

export class LearnerModel {
  readonly store: LearnerStore;
  readonly graph: LearnerGraphView;
  readonly parameters: LearnerModelParameters;
  private readonly now: () => Date;
  private readonly parametersFingerprint: string;
  private readonly stateByStudentId = new Map<string, LearnerReplayState>();

  constructor(options: LearnerModelOptions) {
    this.store = options.store;
    this.graph = options.graph;
    this.parameters = options.parameters ?? defaultLearnerModelParameters;
    validateLearnerModelParameters(this.parameters);
    this.now = options.now ?? (() => new Date());
    this.parametersFingerprint = learnerParametersFingerprint(this.parameters);
  }

  // MARK: Students

  /** Creates a student and their starting cache (route priors only). */
  enrollStudent(input: { studentId?: string; track: LearnerTrack; routeId?: string | null; createdAt?: Date }): StudentRecord {
    const student = this.store.createStudent(input);
    this.rebuild(student.studentId);
    return student;
  }

  /** A new track or route changes every prior, so the student's model is replayed from their evidence. */
  changeRoute(studentId: string, route: { track: LearnerTrack; routeId: string | null }): StudentRecord {
    const student = this.store.setStudentRoute(studentId, route);
    this.rebuild(studentId);
    return student;
  }

  routePriors(studentId: string): StudentRoutePriors {
    return this.state(studentId).priors;
  }

  /** The route's goal skills (empty without a known route). */
  goalSkillIds(studentId: string): readonly string[] {
    const { routeId } = this.store.requireStudent(studentId);
    return (routeId ? this.graph.route(routeId)?.goalSkillIds : undefined) ?? [];
  }

  /** The goal skills and all their ancestors; every skill without a known route. */
  scopeSkillIds(studentId: string): Set<string> {
    const goalSkillIds = this.goalSkillIds(studentId);
    if (goalSkillIds.length === 0) return new Set(this.graph.skills().map((skill) => skill.skillId));
    return placementScopeSkillIds(this.graph, goalSkillIds);
  }

  // MARK: Evidence

  /** P(correct) for an attempt about to be asked (after the learning step, if it follows instruction). */
  predictCorrect(studentId: string, attempt: AttemptForPrediction): number {
    return this.state(studentId).predictCorrect(attempt);
  }

  /** Validates, appends the evidence with its prediction, and updates the cache, in one transaction. */
  recordAttempt(input: RecordAttemptInput): RecordAttemptResult {
    const draft = this.validatedEvidenceDraft(input);
    const state = this.state(input.studentId);
    const reviewDueSkillIds = this.store.dueReviewSkillIds(input.studentId, this.now());
    const before = state.snapshot(reviewDueSkillIds);
    const pPredBefore = state.predictCorrect(draft);
    try {
      return this.store.transaction(() => {
        const evidence = this.store.appendEvidence({ ...draft, pPredBefore });
        const step = state.apply(evidence);
        const after = state.snapshot(reviewDueSkillIds);
        // Every row is written, not just the changed ones: "due" depends on the
        // clock, so the stored cache can differ from `before` without evidence.
        this.store.writeDerivedChanges(input.studentId, {
          masteryRows: after.values(),
          newViolations: step.violations,
          build: this.buildRecord(evidence.evidenceId),
        });
        const changedSkills = [...after.values()].filter((row) => stableJson(row) !== stableJson(before.get(row.skillId)));
        return {
          evidence,
          pPredBefore,
          update: step.update,
          probabilityChanges: step.changes,
          skill: after.get(evidence.skillId)!,
          changedSkills,
          newViolations: step.violations,
        };
      });
    } catch (error) {
      this.stateByStudentId.delete(input.studentId);
      throw error;
    }
  }

  // MARK: Reading the model

  /** Every skill's current row; statuses use the review cards due at `at`. */
  snapshot(studentId: string, { at }: { at?: Date } = {}): LearnerSnapshot {
    return this.state(studentId).snapshot(this.store.dueReviewSkillIds(studentId, at ?? this.now()));
  }

  skill(studentId: string, skillId: string): SkillMasterySnapshot | undefined {
    return this.snapshot(studentId).get(skillId);
  }

  /** A copy of the probabilities, to try answers on without recording them (placement's information gain). */
  probabilities(studentId: string): SkillProbabilities {
    return this.state(studentId).probabilities.clone();
  }

  /** Attempts at one skill, oldest first (held-out excluded); only one session's with `sessionId`. */
  directAttempts(studentId: string, skillId: string, { sessionId }: { sessionId?: string } = {}): DirectAttemptSummary[] {
    const attempts = this.state(studentId).directAttempts(skillId);
    return sessionId ? attempts.filter((attempt) => attempt.sessionId === sessionId) : [...attempts];
  }

  /** The mastery rule for one skill now: met, or what's still missing ("one more unaided problem"). */
  masteryCheck(studentId: string, skillId: string): MasteryRuleCheck {
    const state = this.state(studentId);
    return checkMasteryRule(
      {
        probability: state.probabilities.get(skillId),
        isGateway: this.graph.skill(skillId)?.gateway ?? false,
        directAttempts: state.directAttempts(skillId),
      },
      this.parameters.mastery,
    );
  }

  outerFringe(studentId: string): string[] {
    return outerFringeSkillIds(this.graph, this.snapshot(studentId), this.scopeSkillIds(studentId));
  }

  innerFringe(studentId: string): string[] {
    return innerFringeSkillIds(this.graph, this.snapshot(studentId), this.scopeSkillIds(studentId));
  }

  /** Outer-fringe skills toward the route's goals, best first (mastery.ts `rankNextSkills`). */
  rankNextSkills(studentId: string, { excludedSkillIds }: { excludedSkillIds?: ReadonlySet<string> } = {}): NextSkillCandidate[] {
    return rankNextSkills({ graph: this.graph, snapshot: this.snapshot(studentId), goalSkillIds: this.goalSkillIds(studentId), excludedSkillIds });
  }

  chooseNextSkill(studentId: string, options: { excludedSkillIds?: ReadonlySet<string> } = {}): NextSkillCandidate | undefined {
    return this.rankNextSkills(studentId, options)[0];
  }

  /** Two failed attempts at the skill since its last correct one (in `sessionId` only, when given). */
  needsPrerequisiteProbe(studentId: string, skillId: string, options: { sessionId?: string } = {}): boolean {
    return needsPrerequisiteProbe(this.directAttempts(studentId, skillId, options), this.parameters.prerequisiteProbe);
  }

  choosePrerequisiteProbe(studentId: string, failingSkillId: string, levelsDownSoFar = 0): PrerequisiteProbeTarget | undefined {
    return choosePrerequisiteProbe(
      { graph: this.graph, snapshot: this.snapshot(studentId), failingSkillId, levelsDownSoFar },
      this.parameters.prerequisiteProbe,
    );
  }

  // MARK: Rebuilding

  /** Replays the student's evidence from the database and replaces their cache and violations. */
  rebuild(studentId: string): ReplayResult {
    const student = this.store.requireStudent(studentId);
    const result = replayEvidence({
      student,
      evidence: this.store.listEvidence(studentId),
      graph: this.graph,
      parameters: this.parameters,
      reviewDueSkillIds: this.store.dueReviewSkillIds(studentId, this.now()),
    });
    this.store.replaceDerivedState(studentId, {
      mastery: result.mastery.values(),
      violations: result.violations,
      build: this.buildRecord(result.lastEvidenceId),
    });
    this.stateByStudentId.set(studentId, result.state);
    return result;
  }

  /** Rebuilds every student whose cache was built from other parameters, graph or evidence; returns their IDs. */
  rebuildStaleStudents(): string[] {
    const rebuilt: string[] = [];
    for (const student of this.store.listStudents()) {
      if (this.isCacheCurrent(student.studentId)) continue;
      this.rebuild(student.studentId);
      rebuilt.push(student.studentId);
    }
    return rebuilt;
  }

  // MARK: Internals

  private isCacheCurrent(studentId: string): boolean {
    const build = this.store.getMasteryBuild(studentId);
    return (
      build !== undefined &&
      build.parametersFingerprint === this.parametersFingerprint &&
      build.graphVersion === this.graph.graphVersion &&
      build.throughEvidenceId === this.store.latestEvidenceId(studentId)
    );
  }

  /** The student's in-memory state, replayed from the database when missing or behind it. */
  private state(studentId: string): LearnerReplayState {
    const cached = this.stateByStudentId.get(studentId);
    const latestEvidenceId = this.store.latestEvidenceId(studentId);
    if (cached && cached.lastEvidenceId === latestEvidenceId) return cached;
    if (this.isCacheCurrent(studentId)) {
      // The stored cache is right; only the in-memory state needs rebuilding.
      const student = this.store.requireStudent(studentId);
      const { state } = replayEvidence({ student, evidence: this.store.listEvidence(studentId), graph: this.graph, parameters: this.parameters });
      this.stateByStudentId.set(studentId, state);
      return state;
    }
    return this.rebuild(studentId).state;
  }

  private buildRecord(throughEvidenceId: number | null) {
    return { parametersFingerprint: this.parametersFingerprint, graphVersion: this.graph.graphVersion, throughEvidenceId };
  }

  private validatedEvidenceDraft(input: RecordAttemptInput): Omit<EvidenceRecord, "evidenceId" | "pPredBefore"> {
    this.store.requireStudent(input.studentId);
    requireNonEmptyString(input.skillId, "skillId");
    // Replay keeps evidence for skills the graph later drops; recording one it doesn't have now is a caller's mistake.
    if (!this.graph.skill(input.skillId)) throw new RangeError(`the graph has no skill ${input.skillId}`);
    requireNonEmptyString(input.itemId, "itemId");
    requireOneOf(input.itemKind, itemKinds, "itemKind");
    requireOneOf(input.phase, evidencePhases, "phase");
    requireOneOf(input.outcome, attemptOutcomes, "outcome");
    requireOneOf(input.gradedBy, evidenceGraders, "gradedBy");
    if ((input.outcome === "dont-know") !== (input.gradedBy === "none")) {
      throw new RangeError('gradedBy is "none" exactly when the student pressed "I don\'t know"');
    }
    const afterInstruction = input.afterInstruction ?? false;
    if (afterInstruction && (input.phase === "diagnostic" || input.phase === "held-out")) {
      throw new RangeError(`a ${input.phase} attempt can't follow instruction: placement assumes no learning`);
    }
    const hintsUsed = input.hintsUsed ?? 0;
    if (!Number.isInteger(hintsUsed) || hintsUsed < 0) throw new RangeError(`hintsUsed must be a whole number, got ${hintsUsed}`);
    const firstErrorStep = input.firstErrorStep ?? null;
    if (firstErrorStep !== null && !(Number.isInteger(firstErrorStep) && firstErrorStep >= 1)) {
      throw new RangeError(`firstErrorStep is 1-based, got ${firstErrorStep}`);
    }
    const timeTakenMs = input.timeTakenMs ?? null;
    if (timeTakenMs !== null && !(Number.isFinite(timeTakenMs) && timeTakenMs >= 0)) {
      throw new RangeError(`timeTakenMs must be 0 or more, got ${timeTakenMs}`);
    }
    const misconceptionIds = [...new Set(input.misconceptionIds ?? [])];
    for (const misconceptionId of misconceptionIds) requireNonEmptyString(misconceptionId, "misconceptionIds[]");
    const draft = {
      studentId: input.studentId,
      recordedAt: (input.recordedAt ?? this.now()).toISOString(),
      skillId: input.skillId,
      itemId: input.itemId,
      itemKind: input.itemKind,
      guessOverride: input.guessOverride ?? null,
      slipOverride: input.slipOverride ?? null,
      phase: input.phase,
      outcome: input.outcome,
      gradedCorrectness: gradedCorrectnessForOutcome(input.outcome, input.gradedCorrectness),
      gradedBy: input.gradedBy,
      firstErrorStep,
      misconceptionIds,
      hintsUsed,
      timeTakenMs: timeTakenMs === null ? null : Math.round(timeTakenMs),
      afterInstruction,
      sessionId: input.sessionId ?? null,
    };
    // Throws on an override out of range, before anything is written.
    this.state(input.studentId).guessSlipFor(draft);
    return draft;
  }
}

function requireNonEmptyString(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) throw new RangeError(`${name} must be a non-empty string`);
}

function requireOneOf<Value extends string>(value: unknown, allowed: readonly Value[], name: string): void {
  if (!allowed.includes(value as Value)) throw new RangeError(`${name} must be one of ${allowed.join(", ")}; got ${String(value)}`);
}
