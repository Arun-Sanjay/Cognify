// Rebuilding a student's model from their evidence (plan §6.2 "Mastery: a
// cache rebuilt by replaying the evidence").
//
// The evidence log is the source of truth; probabilities, statuses and edge
// violations are a pure function of (evidence, graph, route priors,
// parameters). So a change of parameters, a corrected graph edge or a new
// route mapping re-derives everything by replaying, and the simulator can
// replay the same evidence under different parameters to compare them.
//
// Replay runs in evidence-ID order (the order rows were appended), not by
// timestamp: that is the order the live model saw them in, so replaying
// with the live parameters reproduces every recorded pPredBefore exactly,
// even if the clock jumped. Recording an attempt live goes through the same
// `LearnerReplayState.apply` (learnerModel.ts), so the cache can't drift
// from a rebuild.
//
// What each phase does:
//   diagnostic           placement update (placementUpdate.ts); no learning
//   tutor, review, probe tutoring update (tutoringUpdate.ts); learning only after instruction
//   held-out             nothing: logged with its prediction, never used

import { guessSlipForItem, predictedCorrectProbability } from "./evidenceStrength.js";
import { EdgeViolationDetector, type EdgeViolation } from "./edgeViolations.js";
import type { LearnerGraphView } from "./graphView.js";
import type { LearnerModelParameters } from "./learnerParameters.js";
import type { EvidencePhase, EvidenceRecord, GuessSlip, LearnerTrack, SkillMasterySnapshot } from "./learnerTypes.js";
import {
  activeMisconceptionIds,
  checkMasteryRule,
  classifyKnowledge,
  essentialPrerequisitesKnown,
  masteryStatus,
  type DirectAttemptSummary,
} from "./mastery.js";
import { applyPlacementEvidence, type SkillProbabilityChange } from "./placementUpdate.js";
import { routePriorsForStudent, type StudentRoutePriors } from "./priors.js";
import { SkillProbabilities } from "./skillProbabilities.js";
import { applyTutoringEvidence, probabilityBeforeTutoringAttempt } from "./tutoringUpdate.js";

export type ReplayStudent = { studentId: string; track: LearnerTrack; routeId: string | null };

/** What an attempt needs for its prediction, before it has an evidence ID. */
export type AttemptForPrediction = {
  skillId: string;
  itemKind: EvidenceRecord["itemKind"];
  guessOverride?: number | null;
  slipOverride?: number | null;
  phase: EvidencePhase;
  afterInstruction?: boolean;
};

export type ReplayStepResult = {
  evidenceId: number;
  pPredBefore: number;
  update: "placement" | "tutoring" | "none";
  /** The answered skill first (absent for held-out rows), then inferred ones. */
  changes: SkillProbabilityChange[];
  violations: EdgeViolation[];
};

type SkillHistory = {
  /** Oldest first; every phase but held-out. */
  directAttempts: DirectAttemptSummary[];
  hasTeachingAttempts: boolean;
  lastEvidenceId: number | null;
  lastUpdatedAt: string | null;
  lastDirectAttemptAt: string | null;
};

const tutoringPhases: ReadonlySet<EvidencePhase> = new Set(["tutor", "review", "probe"]);
const teachingPhases: ReadonlySet<EvidencePhase> = new Set(["tutor", "review"]);

/** One student's model, advanced one evidence row at a time. */
export class LearnerReplayState {
  readonly probabilities: SkillProbabilities;
  readonly priors: StudentRoutePriors;
  private readonly historyBySkillId = new Map<string, SkillHistory>();
  private readonly violationDetector: EdgeViolationDetector;
  private readonly violationLog: EdgeViolation[] = [];
  private readonly skillsMissingFromGraph = new Set<string>();
  private lastAppliedEvidenceId: number | null = null;

  constructor(
    readonly graph: LearnerGraphView,
    readonly parameters: LearnerModelParameters,
    readonly student: ReplayStudent,
  ) {
    this.priors = routePriorsForStudent(graph, student, parameters.routePriors);
    const defaultPrior = parameters.routePriors.otherwise;
    this.probabilities = new SkillProbabilities((skillId) => this.priors.priorBySkillId.get(skillId)?.prior ?? defaultPrior);
    this.violationDetector = new EdgeViolationDetector(graph);
  }

  get lastEvidenceId(): number | null {
    return this.lastAppliedEvidenceId;
  }

  get violations(): readonly EdgeViolation[] {
    return this.violationLog;
  }

  /** Evidence named skills the graph doesn't have (a skill removed or renamed since). */
  get missingSkillIds(): string[] {
    return [...this.skillsMissingFromGraph].sort();
  }

  guessSlipFor(attempt: Pick<AttemptForPrediction, "itemKind" | "guessOverride" | "slipOverride">): GuessSlip {
    return guessSlipForItem(
      attempt.itemKind,
      { guess: attempt.guessOverride, slip: attempt.slipOverride },
      this.parameters.guessSlipByItemKind,
    );
  }

  /** P(correct) for an attempt about to be made: what is logged as its pPredBefore. */
  predictCorrect(attempt: AttemptForPrediction): number {
    const current = this.probabilities.get(attempt.skillId);
    const beforeScoring = tutoringPhases.has(attempt.phase)
      ? probabilityBeforeTutoringAttempt(current, attempt.afterInstruction ?? false, this.parameters.tutoring)
      : current;
    return predictedCorrectProbability(beforeScoring, this.guessSlipFor(attempt));
  }

  /** The attempts at one skill so far (oldest first, held-out excluded). */
  directAttempts(skillId: string): readonly DirectAttemptSummary[] {
    return this.historyBySkillId.get(skillId)?.directAttempts ?? [];
  }

  /** Applies one evidence row. Rows must come in increasing evidence-ID order. */
  apply(evidence: EvidenceRecord): ReplayStepResult {
    if (evidence.studentId !== this.student.studentId) {
      throw new Error(`evidence ${evidence.evidenceId} belongs to ${evidence.studentId}, not ${this.student.studentId}`);
    }
    if (this.lastAppliedEvidenceId !== null && evidence.evidenceId <= this.lastAppliedEvidenceId) {
      throw new Error(`evidence ${evidence.evidenceId} arrived after ${this.lastAppliedEvidenceId}: replay runs in ID order`);
    }
    if (!this.graph.skill(evidence.skillId)) this.skillsMissingFromGraph.add(evidence.skillId);
    const guessSlip = this.guessSlipFor(evidence);
    const pPredBefore = this.predictCorrect(evidence);

    let update: ReplayStepResult["update"] = "none";
    let changes: SkillProbabilityChange[] = [];
    if (evidence.phase === "diagnostic") {
      update = "placement";
      changes = applyPlacementEvidence(
        this.probabilities,
        this.graph,
        { skillId: evidence.skillId, gradedCorrectness: evidence.gradedCorrectness, guessSlip },
        this.parameters.placementPropagation,
      ).changes;
    } else if (tutoringPhases.has(evidence.phase)) {
      update = "tutoring";
      changes = applyTutoringEvidence(
        this.probabilities,
        this.graph,
        { skillId: evidence.skillId, gradedCorrectness: evidence.gradedCorrectness, guessSlip, afterInstruction: evidence.afterInstruction },
        this.parameters.tutoring,
      ).changes;
    }

    for (const change of changes) {
      const history = this.history(change.skillId);
      history.lastEvidenceId = evidence.evidenceId;
      history.lastUpdatedAt = evidence.recordedAt;
    }
    if (evidence.phase !== "held-out") {
      const history = this.history(evidence.skillId);
      history.directAttempts.push({
        evidenceId: evidence.evidenceId,
        itemId: evidence.itemId,
        outcome: evidence.outcome,
        hintsUsed: evidence.hintsUsed,
        misconceptionIds: evidence.misconceptionIds,
        phase: evidence.phase,
        recordedAt: evidence.recordedAt,
        sessionId: evidence.sessionId,
      });
      history.lastDirectAttemptAt = evidence.recordedAt;
      if (teachingPhases.has(evidence.phase)) history.hasTeachingAttempts = true;
    }

    const violations = this.violationDetector.observe(evidence);
    this.violationLog.push(...violations);
    this.lastAppliedEvidenceId = evidence.evidenceId;
    return { evidenceId: evidence.evidenceId, pPredBefore, update, changes, violations };
  }

  /**
   * Every skill's mastery row: all graph skills, plus any skill only the
   * evidence names. `reviewDueSkillIds` (from the FSRS cards, Phase 6) turns
   * mastered skills into "due".
   */
  snapshot(reviewDueSkillIds: ReadonlySet<string> = new Set()): Map<string, SkillMasterySnapshot> {
    const isKnown = (skillId: string) =>
      classifyKnowledge(this.probabilities.get(skillId), this.parameters.knowledge) === "known";
    const skillIds = [...this.graph.skills().map((skill) => skill.skillId), ...this.missingSkillIds];
    const snapshot = new Map<string, SkillMasterySnapshot>();
    for (const skillId of skillIds) {
      const probability = this.probabilities.get(skillId);
      const history = this.historyBySkillId.get(skillId);
      const directAttempts = history?.directAttempts ?? [];
      const knowledge = classifyKnowledge(probability, this.parameters.knowledge);
      const rule = checkMasteryRule(
        { probability, isGateway: this.graph.skill(skillId)?.gateway ?? false, directAttempts },
        this.parameters.mastery,
      );
      snapshot.set(skillId, {
        skillId,
        probability,
        status: masteryStatus({
          masteryRuleMet: rule.met,
          reviewDue: reviewDueSkillIds.has(skillId),
          hasTeachingAttempts: history?.hasTeachingAttempts ?? false,
          knowledge,
          essentialPrerequisitesKnown: essentialPrerequisitesKnown(this.graph, skillId, isKnown),
        }),
        knowledge,
        directAttempts: directAttempts.length,
        unaidedAttempts: rule.unaidedAttempts,
        distinctUnaidedItems: rule.distinctUnaidedItems,
        activeMisconceptionIds: activeMisconceptionIds(directAttempts, this.parameters.mastery.misconceptionFreeRecentAttempts),
        lastEvidenceId: history?.lastEvidenceId ?? null,
        lastUpdatedAt: history?.lastUpdatedAt ?? null,
        lastDirectAttemptAt: history?.lastDirectAttemptAt ?? null,
      });
    }
    return snapshot;
  }

  private history(skillId: string): SkillHistory {
    let history = this.historyBySkillId.get(skillId);
    if (!history) {
      history = { directAttempts: [], hasTeachingAttempts: false, lastEvidenceId: null, lastUpdatedAt: null, lastDirectAttemptAt: null };
      this.historyBySkillId.set(skillId, history);
    }
    return history;
  }
}

export type ReplayInput = {
  student: ReplayStudent;
  /** Any order; replayed by evidence ID. */
  evidence: readonly EvidenceRecord[];
  graph: LearnerGraphView;
  parameters: LearnerModelParameters;
  reviewDueSkillIds?: ReadonlySet<string>;
};

export type ReplayResult = {
  /** The state after the last row, to continue from (learnerModel.ts does). */
  state: LearnerReplayState;
  mastery: Map<string, SkillMasterySnapshot>;
  /** This replay's prediction for every row, in replay order; equal to the stored pPredBefore under the live parameters. */
  predictions: { evidenceId: number; pPredBefore: number; recordedPPredBefore: number }[];
  violations: EdgeViolation[];
  skillsMissingFromGraph: string[];
  lastEvidenceId: number | null;
};

/** Replays one student's whole evidence log. Deterministic: the same input gives the same output. */
export function replayEvidence(input: ReplayInput): ReplayResult {
  const state = new LearnerReplayState(input.graph, input.parameters, input.student);
  const ordered = [...input.evidence].sort((first, second) => first.evidenceId - second.evidenceId);
  const predictions = ordered.map((evidence) => {
    const step = state.apply(evidence);
    return { evidenceId: evidence.evidenceId, pPredBefore: step.pPredBefore, recordedPPredBefore: evidence.pPredBefore };
  });
  return {
    state,
    mastery: state.snapshot(input.reviewDueSkillIds),
    predictions,
    violations: [...state.violations],
    skillsMissingFromGraph: state.missingSkillIds,
    lastEvidenceId: state.lastEvidenceId,
  };
}
