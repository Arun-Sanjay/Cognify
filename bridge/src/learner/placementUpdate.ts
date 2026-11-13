// The placement test's update (plan §6.2 "Placement"): no learning is
// assumed, so each skill's log-odds is just its prior plus the weighted
// log-LRs of the answers that reach it.
//
//   answered skill:        log-odds += log LR
//   ancestors (success):   log-odds += log LR · factor     (propagation.ts)
//   descendants (failure): log-odds += log LR · factor
//
// with κ 0.6, γ 0.7 per hop and at most 3 hops by default. Being a sum, the
// result doesn't depend on the order of the answers. There are no caps here:
// inference may classify a skill as known (that's what makes ~25 questions
// enough for hundreds of skills), but never as mastered, because the mastery
// rule needs direct attempts (mastery.ts).

import { logLikelihoodRatio } from "./evidenceStrength.js";
import type { LearnerGraphView } from "./graphView.js";
import type { PropagationParameters } from "./learnerParameters.js";
import type { GuessSlip } from "./learnerTypes.js";
import { propagationDirectionForEvidence, propagationReach } from "./propagation.js";
import { logOdds, probabilityFromLogOdds, type SkillProbabilities } from "./skillProbabilities.js";

export type PlacementEvidence = {
  skillId: string;
  /** c, 0…1 ("I don't know" is 0). */
  gradedCorrectness: number;
  guessSlip: GuessSlip;
};

export type LogOddsDelta = {
  skillId: string;
  /** 0 for the answered skill itself. */
  hops: number;
  logOddsDelta: number;
};

/** One skill's probability before and after an update. */
export type SkillProbabilityChange = {
  skillId: string;
  hops: number;
  before: number;
  after: number;
};

export type EvidenceUpdateResult = {
  logLikelihoodRatio: number;
  /** The answered skill first, then the inferred ones by skill ID. Unchanged skills are left out. */
  changes: SkillProbabilityChange[];
};

/**
 * The log-odds change one placement answer makes to every skill it reaches,
 * without touching any state: the placement test's expected-information-gain
 * search calls this for "if right" and "if wrong" on each candidate.
 */
export function placementLogOddsDeltas(
  graph: LearnerGraphView,
  evidence: PlacementEvidence,
  propagation: PropagationParameters,
): { logLikelihoodRatio: number; deltas: LogOddsDelta[] } {
  const evidenceLogLikelihoodRatio = logLikelihoodRatio(evidence.gradedCorrectness, evidence.guessSlip);
  const deltas: LogOddsDelta[] = [{ skillId: evidence.skillId, hops: 0, logOddsDelta: evidenceLogLikelihoodRatio }];
  const direction = propagationDirectionForEvidence(evidenceLogLikelihoodRatio);
  if (direction) {
    for (const reach of propagationReach(graph, evidence.skillId, direction, propagation)) {
      deltas.push({ skillId: reach.skillId, hops: reach.hops, logOddsDelta: evidenceLogLikelihoodRatio * reach.factor });
    }
  }
  return { logLikelihoodRatio: evidenceLogLikelihoodRatio, deltas };
}

/** Applies one placement answer to `probabilities` (mutated) and reports what changed. */
export function applyPlacementEvidence(
  probabilities: SkillProbabilities,
  graph: LearnerGraphView,
  evidence: PlacementEvidence,
  propagation: PropagationParameters,
): EvidenceUpdateResult {
  const { logLikelihoodRatio: evidenceLogLikelihoodRatio, deltas } = placementLogOddsDeltas(graph, evidence, propagation);
  const changes: SkillProbabilityChange[] = [];
  for (const delta of deltas) {
    const before = probabilities.get(delta.skillId);
    const after = probabilityFromLogOdds(logOdds(before) + delta.logOddsDelta);
    probabilities.set(delta.skillId, after);
    if (after !== before || delta.hops === 0) changes.push({ skillId: delta.skillId, hops: delta.hops, before, after });
  }
  return { logLikelihoodRatio: evidenceLogLikelihoodRatio, changes };
}
