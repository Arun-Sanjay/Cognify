// The first tutor session after a placement, as far as the learner model is
// concerned: a few more answered items, chosen where the model is least
// sure, applied with the update the app uses for them.
//
// In the app, a probe answer (evidence phase "probe") goes through the
// tutoring update (tutoringUpdate.ts): BKT on the answered skill, and weaker,
// capped spread to its neighbours (tutoring κ 0.4, γ 0.7, 3 hops, inferred
// values kept inside [0.10, 0.90]); a probe follows no instruction, so no
// learning step. The real tutor probes the weakest prerequisite of a skill the
// student has just failed twice (mastery.ts `choosePrerequisiteProbe`); this
// simulation instead lets the model pick each item the way the placement does
// (the largest expected number of scope skills newly classified, from a
// shortlist of the skills nearest p = 0.5), but scored with the tutoring
// update, since that is what will be applied. So it is an optimistic stand-in
// for the first session: the best the model could learn from that many more
// answers, not a simulation of the step machine.
//
// The placement's held-out skill is never probed, so its answer stays a fair
// check of the model after the session too.

import { guessSlipForItem, logLikelihoodRatio, predictedCorrectProbability } from "../evidenceStrength.js";
import { compareStrings, type LearnerGraphView } from "../graphView.js";
import type { LearnerModelParameters } from "../learnerParameters.js";
import type { GuessSlip, ItemKind } from "../learnerTypes.js";
import { ClassificationGainObjective, PropagationReachCache } from "../placementInformation.js";
import type { PlacementItem, PlacementItemBank } from "../placement.js";
import { propagationDirectionForEvidence } from "../propagation.js";
import { clampProbability, type SkillProbabilities } from "../skillProbabilities.js";
import { applyTutoringEvidence, bktPosterior, cappedInferredProbability } from "../tutoringUpdate.js";

export type TutorProbeChoice = {
  skillId: string;
  item: PlacementItem;
  guessSlip: GuessSlip;
  /** Expected scope skills newly classified (under the tutoring update). */
  expectedClassificationGain: number;
  /** The model's P(correct) before the answer. */
  probabilityRight: number;
};

export type TutorProbeContext = {
  graph: LearnerGraphView;
  itemBank: PlacementItemBank;
  modelParameters: LearnerModelParameters;
  scope: ReadonlySet<string>;
  probabilities: SkillProbabilities;
  /** Items already asked (in the placement or earlier probes): never asked again (practiceItemChoice wants an unused item for a probe). */
  usedItemIds: Set<string>;
  /** Never probed: the placement's held-out skill. */
  excludedSkillIds: ReadonlySet<string>;
  itemKinds: ReadonlySet<ItemKind>;
  /** How many skills nearest p = 0.5 are scored (the placement's level-2 shortlist). */
  shortlistSize: number;
  /** The tutoring propagation's reach, worked out once per context. */
  reach: PropagationReachCache;
};

export function createTutorProbeContext(input: Omit<TutorProbeContext, "reach">): TutorProbeContext {
  return { ...input, reach: new PropagationReachCache(input.graph, input.modelParameters.tutoring.propagation) };
}

/**
 * Every reached skill's P(known) after one probe answer with correctness `c`,
 * by the same arithmetic as `applyTutoringEvidence` (afterInstruction false),
 * without touching any state.
 */
export function probabilitiesAfterTutoringAnswer(input: {
  skillId: string;
  gradedCorrectness: number;
  guessSlip: GuessSlip;
  probabilityOf: (skillId: string) => number;
  reach: PropagationReachCache;
  tutoring: LearnerModelParameters["tutoring"];
}): Map<string, number> {
  const after = new Map<string, number>();
  after.set(input.skillId, clampProbability(bktPosterior(input.probabilityOf(input.skillId), input.gradedCorrectness, input.guessSlip)));
  const evidence = logLikelihoodRatio(input.gradedCorrectness, input.guessSlip);
  const direction = propagationDirectionForEvidence(evidence);
  if (direction) {
    for (const reached of input.reach.reach(input.skillId, direction)) {
      after.set(reached.skillId, cappedInferredProbability(input.probabilityOf(reached.skillId), evidence * reached.factor, input.tutoring));
    }
  }
  return after;
}

/** The next probe, or undefined when no scope skill has an unused item. */
export function chooseTutorProbe(context: TutorProbeContext): TutorProbeChoice | undefined {
  const { graph, probabilities } = context;
  const probabilityOf = (skillId: string) => probabilities.get(skillId);
  const unusedItems = (skillId: string) =>
    context.itemBank.itemsForSkill(skillId).filter((item) => context.itemKinds.has(item.itemKind) && !context.usedItemIds.has(item.itemId));
  const reachCount = (skillId: string) =>
    context.reach.reach(skillId, "ancestors").filter((entry) => context.scope.has(entry.skillId)).length +
    context.reach.reach(skillId, "descendants").filter((entry) => context.scope.has(entry.skillId)).length;
  const shortlist = [...context.scope]
    .filter((skillId) => !context.excludedSkillIds.has(skillId) && unusedItems(skillId).length > 0)
    .map((skillId) => ({ skillId, distanceFromHalf: Math.abs(probabilityOf(skillId) - 0.5), reach: reachCount(skillId) }))
    .sort((first, second) => first.distanceFromHalf - second.distanceFromHalf || second.reach - first.reach || compareStrings(first.skillId, second.skillId))
    .slice(0, context.shortlistSize);
  const objective = new ClassificationGainObjective(context.scope, probabilityOf, context.modelParameters.knowledge);
  let best: (TutorProbeChoice & { grade: number }) | undefined;
  for (const { skillId } of shortlist) {
    const grade = graph.skill(skillId)!.grade;
    for (const item of unusedItems(skillId)) {
      const guessSlip = guessSlipForItem(item.itemKind, { guess: item.guessOverride, slip: item.slipOverride }, context.modelParameters.guessSlipByItemKind);
      const probabilityRight = predictedCorrectProbability(probabilityOf(skillId), guessSlip);
      const common = { skillId, guessSlip, probabilityOf, reach: context.reach, tutoring: context.modelParameters.tutoring };
      const ifRight = probabilitiesAfterTutoringAnswer({ ...common, gradedCorrectness: 1 });
      const ifWrong = probabilitiesAfterTutoringAnswer({ ...common, gradedCorrectness: 0 });
      const gain = objective.expectedReduction(ifRight, ifWrong, probabilityRight);
      const candidate = { skillId, item, guessSlip, expectedClassificationGain: gain, probabilityRight, grade };
      if (!best || isBetterProbe(candidate, best)) best = candidate;
    }
  }
  if (!best) return undefined;
  const { grade: _grade, ...choice } = best;
  return choice;
}

/** Applies a probe answer to the context's probabilities (the app's tutoring update, phase "probe") and marks the item used. */
export function applyTutorProbeAnswer(context: TutorProbeContext, choice: TutorProbeChoice, gradedCorrectness: number): void {
  applyTutoringEvidence(
    context.probabilities,
    context.graph,
    { skillId: choice.skillId, gradedCorrectness, guessSlip: choice.guessSlip, afterInstruction: false },
    context.modelParameters.tutoring,
  );
  context.usedItemIds.add(choice.item.itemId);
}

const gainTieTolerance = 1e-12;

/** The placement's tie rule: more gain, then the lower grade, then skill ID, then item ID. */
function isBetterProbe(candidate: TutorProbeChoice & { grade: number }, incumbent: TutorProbeChoice & { grade: number }): boolean {
  if (candidate.expectedClassificationGain > incumbent.expectedClassificationGain + gainTieTolerance) return true;
  if (candidate.expectedClassificationGain < incumbent.expectedClassificationGain - gainTieTolerance) return false;
  return (
    candidate.grade - incumbent.grade ||
    compareStrings(candidate.skillId, incumbent.skillId) ||
    compareStrings(candidate.item.itemId, incumbent.item.itemId)
  ) < 0;
}
