// Expected information gain for the placement test (plan §6.2 "The placement
// test", step 4): how many bits of uncertainty about the student one question
// is expected to remove, so the test can ask the most informative one next.
//
// The model's belief is one P(known) per skill, and its uncertainty is the sum
// of their binary entropies,
//
//   H = Σ_k h(p_k),   h(p) = −p·log2 p − (1−p)·log2(1−p)    (bits)
//
// over the skills the test is about (its scope). A question on skill s with
// guess G and slip S is answered right with
//
//   P(right) = p_s(1−S) + (1−p_s)G
//
// and either answer moves p_s and, through propagation, its ancestors (right)
// or its descendants (wrong or "I don't know", both c = 0), exactly as the
// placement update will (placementUpdate.ts). The expected information gain is
//
//   EIG = H − [P(right)·H_if_right + P(wrong)·H_if_wrong]
//
// Only the skills an answer reaches change, so only they are summed. For a
// single skill with no neighbours this is the mutual information between the
// answer and the skill, I(K; R) = h(P(right)) − [p·h(S) + (1−p)·h(G)]; the
// tests check the two agree. With propagation it is a heuristic: inference
// here is the plan's decayed log-odds rule, not exact Bayes, and it can move a
// skill toward 0.5 (a negative contribution) as well as away from it.
//
// The first level of the two-level test (plan §6.2: "first on the ≈120 topic
// clusters") scores questions by the clusters' uncertainty instead: a cluster's
// belief is the mean P(known) of its skills in scope (the share of the cluster
// the student is expected to know), weighted by its size,
//
//   H_clusters = Σ_C n_C · h(mean_{k∈C} p_k)
//
// so a question that settles a whole topic beats one that settles one skill
// precisely. Both objectives are in bits and comparable.
//
// A third, `ClassificationGainObjective`, counts the skills an answer is
// expected to push over the known or unknown line instead of bits; the
// simulator compares it with the plan's bits (placement `selection`).

import { logLikelihoodRatio, predictedCorrectProbability } from "./evidenceStrength.js";
import type { LearnerGraphView } from "./graphView.js";
import type { PropagationParameters } from "./learnerParameters.js";
import type { GuessSlip } from "./learnerTypes.js";
import { propagationDirectionForEvidence, propagationReach, type PropagationDirection, type PropagationReach } from "./propagation.js";
import { logOdds, probabilityFromLogOdds } from "./skillProbabilities.js";

/** h(p) in bits; 0 at 0 and 1, 1 at 0.5. */
export function binaryEntropyBits(probability: number): number {
  if (!(probability > 0 && probability < 1)) return 0;
  return -(probability * Math.log2(probability) + (1 - probability) * Math.log2(1 - probability));
}

/**
 * Propagation reach per skill and direction, worked out once: within one
 * placement test the graph and κ, γ never change, and the EIG search asks for
 * the same reaches hundreds of times per question.
 */
export class PropagationReachCache {
  private readonly reachByKey = new Map<string, readonly PropagationReach[]>();

  constructor(
    readonly graph: LearnerGraphView,
    readonly propagation: PropagationParameters,
  ) {}

  reach(skillId: string, direction: PropagationDirection): readonly PropagationReach[] {
    const key = `${direction}\u0000${skillId}`;
    let reach = this.reachByKey.get(key);
    if (!reach) {
      reach = Object.freeze(propagationReach(this.graph, skillId, direction, this.propagation));
      this.reachByKey.set(key, reach);
    }
    return reach;
  }
}

/**
 * Every skill's P(known) after one placement answer with correctness `c`,
 * for the skills it reaches only (the answered skill included). The same
 * arithmetic as `applyPlacementEvidence` (logit(before) + log LR · factor),
 * without touching any state.
 */
export function probabilitiesAfterPlacementAnswer(input: {
  skillId: string;
  gradedCorrectness: number;
  guessSlip: GuessSlip;
  probabilityOf: (skillId: string) => number;
  reach: PropagationReachCache;
}): Map<string, number> {
  const evidenceLogLikelihoodRatio = logLikelihoodRatio(input.gradedCorrectness, input.guessSlip);
  const after = new Map<string, number>();
  after.set(input.skillId, probabilityFromLogOdds(logOdds(input.probabilityOf(input.skillId)) + evidenceLogLikelihoodRatio));
  const direction = propagationDirectionForEvidence(evidenceLogLikelihoodRatio);
  if (direction) {
    for (const reached of input.reach.reach(input.skillId, direction)) {
      const before = input.probabilityOf(reached.skillId);
      after.set(reached.skillId, probabilityFromLogOdds(logOdds(before) + evidenceLogLikelihoodRatio * reached.factor));
    }
  }
  return after;
}

/** What uncertainty is measured over: the scope's skills, or its clusters (level 1). */
export interface UncertaintyObjective {
  /** Bits removed in expectation, given the changed probabilities after each answer. */
  expectedReduction(ifRight: ReadonlyMap<string, number>, ifWrong: ReadonlyMap<string, number>, probabilityRight: number): number;
}

/** Σ h(p_k) over the scope's skills (level 2). */
export class SkillUncertaintyObjective implements UncertaintyObjective {
  constructor(
    private readonly scope: ReadonlySet<string>,
    private readonly probabilityOf: (skillId: string) => number,
  ) {}

  expectedReduction(ifRight: ReadonlyMap<string, number>, ifWrong: ReadonlyMap<string, number>, probabilityRight: number): number {
    let reduction = 0;
    for (const skillId of unionOfKeys(ifRight, ifWrong)) {
      if (!this.scope.has(skillId)) continue;
      const before = this.probabilityOf(skillId);
      const entropyBefore = binaryEntropyBits(before);
      const entropyIfRight = binaryEntropyBits(ifRight.get(skillId) ?? before);
      const entropyIfWrong = binaryEntropyBits(ifWrong.get(skillId) ?? before);
      reduction += entropyBefore - probabilityRight * entropyIfRight - (1 - probabilityRight) * entropyIfWrong;
    }
    return reduction;
  }
}

/** Σ n_C · h(mean p over C) over the scope's clusters (level 1). Built per question, from the current probabilities. */
export class ClusterUncertaintyObjective implements UncertaintyObjective {
  private readonly probabilitySumByClusterId = new Map<string, number>();
  private readonly sizeByClusterId = new Map<string, number>();

  constructor(
    private readonly scope: ReadonlySet<string>,
    private readonly clusterOf: (skillId: string) => string,
    private readonly probabilityOf: (skillId: string) => number,
  ) {
    // Summed in a fixed order, so equal inputs give bit-identical sums.
    for (const skillId of [...scope].sort()) {
      const clusterId = clusterOf(skillId);
      this.probabilitySumByClusterId.set(clusterId, (this.probabilitySumByClusterId.get(clusterId) ?? 0) + probabilityOf(skillId));
      this.sizeByClusterId.set(clusterId, (this.sizeByClusterId.get(clusterId) ?? 0) + 1);
    }
  }

  /** The cluster's mean P(known) over its in-scope skills (undefined for a cluster with none). */
  meanProbability(clusterId: string): number | undefined {
    const size = this.sizeByClusterId.get(clusterId);
    return size ? this.probabilitySumByClusterId.get(clusterId)! / size : undefined;
  }

  expectedReduction(ifRight: ReadonlyMap<string, number>, ifWrong: ReadonlyMap<string, number>, probabilityRight: number): number {
    const shiftIfRight = new Map<string, number>();
    const shiftIfWrong = new Map<string, number>();
    for (const skillId of [...unionOfKeys(ifRight, ifWrong)].sort()) {
      if (!this.scope.has(skillId)) continue;
      const clusterId = this.clusterOf(skillId);
      const before = this.probabilityOf(skillId);
      shiftIfRight.set(clusterId, (shiftIfRight.get(clusterId) ?? 0) + (ifRight.get(skillId) ?? before) - before);
      shiftIfWrong.set(clusterId, (shiftIfWrong.get(clusterId) ?? 0) + (ifWrong.get(skillId) ?? before) - before);
    }
    let reduction = 0;
    for (const clusterId of shiftIfRight.keys()) {
      const size = this.sizeByClusterId.get(clusterId)!;
      const sum = this.probabilitySumByClusterId.get(clusterId)!;
      const entropyBefore = binaryEntropyBits(sum / size);
      const entropyIfRight = binaryEntropyBits((sum + shiftIfRight.get(clusterId)!) / size);
      const entropyIfWrong = binaryEntropyBits((sum + shiftIfWrong.get(clusterId)!) / size);
      reduction += size * (entropyBefore - probabilityRight * entropyIfRight - (1 - probabilityRight) * entropyIfWrong);
    }
    return reduction;
  }
}

/**
 * The expected change in how many scope skills are classified (known at or
 * above `knownAtOrAbove`, unknown at or below `unknownAtOrBelow`): a
 * threshold-aware alternative to entropy, offered as the placement's
 * `selection: "classification-gain"` and compared by simulation
 * (docs/simulation/placement-tuning.md). Entropy values moving a skill from
 * 0.75 to 0.85 at 0.2 bits whether or not it crosses the "known" line; this
 * counts only the crossing. Counted in skills, not bits.
 */
export class ClassificationGainObjective implements UncertaintyObjective {
  constructor(
    private readonly scope: ReadonlySet<string>,
    private readonly probabilityOf: (skillId: string) => number,
    private readonly knowledge: { knownAtOrAbove: number; unknownAtOrBelow: number },
  ) {}

  private isClassified(probability: number): boolean {
    return probability >= this.knowledge.knownAtOrAbove || probability <= this.knowledge.unknownAtOrBelow;
  }

  expectedReduction(ifRight: ReadonlyMap<string, number>, ifWrong: ReadonlyMap<string, number>, probabilityRight: number): number {
    let gain = 0;
    for (const skillId of unionOfKeys(ifRight, ifWrong)) {
      if (!this.scope.has(skillId)) continue;
      const before = this.probabilityOf(skillId);
      const classifiedBefore = this.isClassified(before) ? 1 : 0;
      const classifiedIfRight = this.isClassified(ifRight.get(skillId) ?? before) ? 1 : 0;
      const classifiedIfWrong = this.isClassified(ifWrong.get(skillId) ?? before) ? 1 : 0;
      gain += probabilityRight * classifiedIfRight + (1 - probabilityRight) * classifiedIfWrong - classifiedBefore;
    }
    return gain;
  }
}

export type InformationGain = {
  /** Expected bits removed. */
  bits: number;
  /** P(right) the model predicts: the question's pPredBefore. */
  probabilityRight: number;
};

/**
 * The expected information gain of one question: a right answer (c = 1)
 * against a wrong one or "I don't know" (both c = 0, the only other way a
 * code-graded placement question can go).
 */
export function expectedInformationGain(input: {
  skillId: string;
  guessSlip: GuessSlip;
  probabilityOf: (skillId: string) => number;
  reach: PropagationReachCache;
  objective: UncertaintyObjective;
}): InformationGain {
  const probabilityRight = predictedCorrectProbability(input.probabilityOf(input.skillId), input.guessSlip);
  const ifRight = probabilitiesAfterPlacementAnswer({ ...input, gradedCorrectness: 1 });
  const ifWrong = probabilitiesAfterPlacementAnswer({ ...input, gradedCorrectness: 0 });
  return { bits: input.objective.expectedReduction(ifRight, ifWrong, probabilityRight), probabilityRight };
}

function unionOfKeys(first: ReadonlyMap<string, number>, second: ReadonlyMap<string, number>): Set<string> {
  return new Set([...first.keys(), ...second.keys()]);
}
