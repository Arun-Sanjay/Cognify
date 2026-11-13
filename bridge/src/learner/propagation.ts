// Which skills one answer's evidence reaches, and how strongly (plan §6.2).
//
// A success says the student probably knows what the skill stands on, so it
// raises the skill's ancestors; a failure says they probably don't know what
// stands on it, so it lowers its descendants. Never the other way round: a
// right answer says nothing about harder skills, and a wrong one says nothing
// about easier ones.
//
// A skill h hops away gets the evidence's log-LR times
//
//   factor = κ · γ^(h−1) · Π (conf × weight) over the edges of the path
//
// so a direct prerequisite gets κ of it, scaled by how sure we are of the
// edge and how much of the prerequisite is used, and each further hop loses
// another γ. Where several paths of at most `maxHops` reach a skill, the
// strongest one counts (summing them would count one answer twice through a
// diamond A ← B ← D, A ← C ← D).

import type { LearnerGraphView } from "./graphView.js";
import { compareStrings } from "./graphView.js";
import type { PropagationParameters } from "./learnerParameters.js";

export type PropagationDirection = "ancestors" | "descendants";

export type PropagationReach = {
  skillId: string;
  /** Hops along the strongest path. */
  hops: number;
  /** κ · γ^(hops−1) · Π(conf × weight) along that path. */
  factor: number;
};

/** Success (log-LR > 0) reaches ancestors, failure (< 0) descendants, and no evidence nothing. */
export function propagationDirectionForEvidence(logLikelihoodRatioValue: number): PropagationDirection | undefined {
  if (logLikelihoodRatioValue > 0) return "ancestors";
  if (logLikelihoodRatioValue < 0) return "descendants";
  return undefined;
}

/**
 * Every skill within `maxHops` of `sourceSkillId` in `direction`, with its
 * strongest factor, sorted by skill ID. The source itself is never included.
 */
export function propagationReach(
  graph: LearnerGraphView,
  sourceSkillId: string,
  direction: PropagationDirection,
  parameters: PropagationParameters,
): PropagationReach[] {
  // A closure, not a detached method: a class-based view needs its `this`.
  const neighbours = (skillId: string) =>
    direction === "ancestors" ? graph.prerequisites(skillId) : graph.dependents(skillId);
  const best = new Map<string, PropagationReach>();
  // The best edge product reaching each skill in exactly `hops` hops: the
  // strongest h-hop path extends a strongest (h−1)-hop path, since every
  // edge product is positive and at most 1.
  let frontier = new Map<string, number>([[sourceSkillId, 1]]);
  for (let hops = 1; hops <= parameters.maxHops && frontier.size > 0; hops += 1) {
    const next = new Map<string, number>();
    for (const [skillId, pathProduct] of frontier) {
      for (const edge of neighbours(skillId)) {
        const product = pathProduct * edge.conf * edge.weight;
        if (product > (next.get(edge.skillId) ?? 0)) next.set(edge.skillId, product);
      }
    }
    const hopFactor = parameters.kappa * parameters.gammaPerHop ** (hops - 1);
    for (const [skillId, pathProduct] of next) {
      if (skillId === sourceSkillId) continue;
      const factor = hopFactor * pathProduct;
      // Strictly greater: on a tie the shorter path (found first) is kept.
      if (factor > (best.get(skillId)?.factor ?? 0)) best.set(skillId, { skillId, hops, factor });
    }
    frontier = next;
  }
  return [...best.values()].sort((first, second) => compareStrings(first.skillId, second.skillId));
}
