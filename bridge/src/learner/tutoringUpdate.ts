// The update during tutoring, reviews and prerequisite probes (plan §6.2
// "Tutoring"): standard BKT on the answered skill, and weaker, capped
// propagation to its neighbours.
//
// The answered skill, with p its current P(known):
//   1. learning, only when the attempt follows instruction on the skill:
//        p ← p + (1 − p)·T                       (T = 0.10)
//   2. the prediction is logged:  pPredBefore = p(1−S) + (1−p)G
//   3. observation (BKT's posterior; the same as odds × LR):
//        p ← p·L1 / (p·L1 + (1−p)·L0),  L1 = c(1−S)+(1−c)S,  L0 = cG+(1−c)(1−G)
//
// Why learning comes before scoring: classic BKT applies T after every
// practice opportunity; here it is gated on instruction, and the log is
// append-only, so the gate goes on the attempt that follows the teaching
// (only then is it known that teaching happened). pPredBefore then includes
// the learning, which is what the student's next answer is predicted from.
//
// Neighbours, in log-odds as in placement but with κ 0.4: success raises
// ancestors, failure lowers descendants. Inference may not push a skill past
// [0.10, 0.90] in its direction (a raise stops at 0.90, a drop at 0.10), and
// never moves a value the other way: a skill directly shown at 0.97 stays
// there when a later success raises it, so the cap can only stop inference,
// never undo direct evidence. Nothing becomes mastered by inference alone.

import { likelihoodIfKnown, likelihoodIfNotKnown, logLikelihoodRatio, predictedCorrectProbability } from "./evidenceStrength.js";
import type { LearnerGraphView } from "./graphView.js";
import type { LearnerModelParameters } from "./learnerParameters.js";
import type { GuessSlip } from "./learnerTypes.js";
import type { EvidenceUpdateResult, SkillProbabilityChange } from "./placementUpdate.js";
import { propagationDirectionForEvidence, propagationReach } from "./propagation.js";
import { clampProbability, logOdds, probabilityFromLogOdds, type SkillProbabilities } from "./skillProbabilities.js";

export type TutoringEvidence = {
  skillId: string;
  gradedCorrectness: number;
  guessSlip: GuessSlip;
  /** Apply BKT's learning step before scoring (see the header). */
  afterInstruction: boolean;
};

export type TutoringUpdateResult = EvidenceUpdateResult & {
  /** P(correct) the model predicted for this attempt, after any learning step. */
  pPredBefore: number;
};

/** BKT's observation step: P(known | this answer). */
export function bktPosterior(probabilityKnown: number, gradedCorrectness: number, guessSlip: GuessSlip): number {
  const ifKnown = probabilityKnown * likelihoodIfKnown(gradedCorrectness, guessSlip);
  const ifNotKnown = (1 - probabilityKnown) * likelihoodIfNotKnown(gradedCorrectness, guessSlip);
  return ifKnown / (ifKnown + ifNotKnown);
}

/** BKT's learning step: p + (1 − p)·T. */
export function bktLearningStep(probabilityKnown: number, learnRate: number): number {
  return probabilityKnown + (1 - probabilityKnown) * learnRate;
}

/** P(known) the attempt is predicted from: the current value, after the learning step if instruction came first. */
export function probabilityBeforeTutoringAttempt(
  currentProbability: number,
  afterInstruction: boolean,
  tutoring: LearnerModelParameters["tutoring"],
): number {
  return afterInstruction ? bktLearningStep(currentProbability, tutoring.learnRateAfterInstruction) : currentProbability;
}

/**
 * Moves `currentProbability` by `logOddsDelta`, without crossing the
 * inference band in the direction of the move, and never against it.
 */
export function cappedInferredProbability(
  currentProbability: number,
  logOddsDelta: number,
  tutoring: LearnerModelParameters["tutoring"],
): number {
  const moved = probabilityFromLogOdds(logOdds(currentProbability) + logOddsDelta);
  if (logOddsDelta > 0) return Math.max(currentProbability, Math.min(moved, tutoring.inferredProbabilityCeiling));
  if (logOddsDelta < 0) return Math.min(currentProbability, Math.max(moved, tutoring.inferredProbabilityFloor));
  return currentProbability;
}

/** Applies one tutoring, review or probe answer to `probabilities` (mutated). */
export function applyTutoringEvidence(
  probabilities: SkillProbabilities,
  graph: LearnerGraphView,
  evidence: TutoringEvidence,
  tutoring: LearnerModelParameters["tutoring"],
): TutoringUpdateResult {
  const before = probabilities.get(evidence.skillId);
  const beforeScoring = probabilityBeforeTutoringAttempt(before, evidence.afterInstruction, tutoring);
  const pPredBefore = predictedCorrectProbability(beforeScoring, evidence.guessSlip);
  const after = clampProbability(bktPosterior(beforeScoring, evidence.gradedCorrectness, evidence.guessSlip));
  probabilities.set(evidence.skillId, after);
  const changes: SkillProbabilityChange[] = [{ skillId: evidence.skillId, hops: 0, before, after }];

  const evidenceLogLikelihoodRatio = logLikelihoodRatio(evidence.gradedCorrectness, evidence.guessSlip);
  const direction = propagationDirectionForEvidence(evidenceLogLikelihoodRatio);
  if (direction) {
    for (const reach of propagationReach(graph, evidence.skillId, direction, tutoring.propagation)) {
      const neighbourBefore = probabilities.get(reach.skillId);
      const neighbourAfter = cappedInferredProbability(neighbourBefore, evidenceLogLikelihoodRatio * reach.factor, tutoring);
      if (neighbourAfter === neighbourBefore) continue;
      probabilities.set(reach.skillId, neighbourAfter);
      changes.push({ skillId: reach.skillId, hops: reach.hops, before: neighbourBefore, after: neighbourAfter });
    }
  }
  return { logLikelihoodRatio: evidenceLogLikelihoodRatio, pPredBefore, changes };
}
