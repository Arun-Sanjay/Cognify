// Offline checks of the placement test's expected information gain
// (learner/placementInformation.ts) on graphs small enough to work by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultGuessSlipByItemKind } from "../src/learner/evidenceStrength.js";
import { createLearnerGraphView } from "../src/learner/graphView.js";
import {
  binaryEntropyBits,
  ClassificationGainObjective,
  ClusterUncertaintyObjective,
  expectedInformationGain,
  probabilitiesAfterPlacementAnswer,
  PropagationReachCache,
  SkillUncertaintyObjective,
} from "../src/learner/placementInformation.js";
import { applyPlacementEvidence } from "../src/learner/placementUpdate.js";
import { SkillProbabilities } from "../src/learner/skillProbabilities.js";
import { assertClose, diamondGraph, requires, skill } from "./learnerTestFixtures.js";

const casTyped = defaultGuessSlipByItemKind.numeric; // G 0.03, S 0.12
const mcq = defaultGuessSlipByItemKind.mcq; // G 0.25, S 0.10
const planPropagation = { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 };
const knowledge = { knownAtOrAbove: 0.8, unknownAtOrBelow: 0.2 };

/** B requires A (essential, conf 1, weight 1). */
function pairGraph() {
  return createLearnerGraphView({ graphVersion: "pair", skills: [skill("A", 7), skill("B", 8)], requires: [requires("B", "A")], routes: [] });
}

/** Two skills with no edges, in one cluster. */
function looseGraph() {
  return createLearnerGraphView({ graphVersion: "loose", skills: [skill("A", 7), skill("B", 7)], requires: [], routes: [] });
}

const even = () => 0.5;

test("binary entropy: 1 bit at 0.5, none at the ends", () => {
  assert.equal(binaryEntropyBits(0.5), 1);
  assert.equal(binaryEntropyBits(0), 0);
  assert.equal(binaryEntropyBits(1), 0);
  assertClose(binaryEntropyBits(0.25), 0.811278124459133, 1e-12);
  assertClose(binaryEntropyBits(0.25), binaryEntropyBits(0.75), 1e-15);
});

test("one skill alone: the expected gain is the mutual information between the answer and the skill", () => {
  const graph = looseGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  for (const [probability, guessSlip] of [[0.5, casTyped], [0.75, casTyped], [0.3, mcq]] as const) {
    const probabilityOf = (skillId: string) => (skillId === "A" ? probability : 0.5);
    const gain = expectedInformationGain({ skillId: "A", guessSlip, probabilityOf, reach, objective: new SkillUncertaintyObjective(new Set(["A", "B"]), probabilityOf) });
    // I(K; R) = H(R) − H(R | K), with P(right) = p(1−S) + (1−p)G.
    const probabilityRight = probability * (1 - guessSlip.slip) + (1 - probability) * guessSlip.guess;
    const mutualInformation = binaryEntropyBits(probabilityRight) - (probability * binaryEntropyBits(guessSlip.slip) + (1 - probability) * binaryEntropyBits(guessSlip.guess));
    assertClose(gain.probabilityRight, probabilityRight, 1e-12);
    assertClose(gain.bits, mutualInformation, 1e-12, `p ${probability}`);
  }
});

test("by hand: asking B in B ← A at even odds", () => {
  const graph = pairGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const gain = expectedInformationGain({ skillId: "B", guessSlip: casTyped, probabilityOf: even, reach, objective: new SkillUncertaintyObjective(new Set(["A", "B"]), even) });
  // P(right) = 0.5·0.88 + 0.5·0.03 = 0.455.
  // Right: B = 0.88/0.91; A's log-odds rise by κ·ln(0.88/0.03) = 0.6 × 3.37866 = 2.02720.
  // Wrong: B = 0.12/1.09; A is B's prerequisite, so a failure says nothing about it.
  const bIfRight = 0.88 / 0.91;
  const bIfWrong = 0.12 / 1.09;
  const aIfRight = 1 / (1 + Math.exp(-0.6 * Math.log(0.88 / 0.03)));
  assertClose(aIfRight, 0.883627, 1e-6);
  const expected = 1 - 0.455 * binaryEntropyBits(bIfRight) - 0.545 * binaryEntropyBits(bIfWrong) + 0.455 * (1 - binaryEntropyBits(aIfRight));
  assertClose(gain.probabilityRight, 0.455, 1e-12);
  assertClose(gain.bits, expected, 1e-12);
  assertClose(gain.bits, 0.8512, 1e-4);
});

test("by hand: asking A in B ← A at even odds moves B only on a failure", () => {
  const graph = pairGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const gain = expectedInformationGain({ skillId: "A", guessSlip: casTyped, probabilityOf: even, reach, objective: new SkillUncertaintyObjective(new Set(["A", "B"]), even) });
  const bIfWrong = 1 / (1 + Math.exp(-0.6 * Math.log(0.12 / 0.97)));
  const expected =
    1 - 0.455 * binaryEntropyBits(0.88 / 0.91) - 0.545 * binaryEntropyBits(0.12 / 1.09) + 0.545 * (1 - binaryEntropyBits(bIfWrong));
  assertClose(gain.bits, expected, 1e-12);
  assertClose(gain.bits, 0.7610, 1e-4);
  // A wrong answer's evidence (|ln 0.124| = 2.09) is weaker than a right one's (ln 29.3 = 3.38), so asking B, whose
  // right answer spreads, is worth more than asking A, whose wrong answer does.
  assert.ok(gain.bits < 0.8512);
});

test("skills outside the scope don't count", () => {
  const graph = pairGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const onlyB = expectedInformationGain({ skillId: "B", guessSlip: casTyped, probabilityOf: even, reach, objective: new SkillUncertaintyObjective(new Set(["B"]), even) });
  assertClose(onlyB.bits, 1 - 0.455 * binaryEntropyBits(0.88 / 0.91) - 0.545 * binaryEntropyBits(0.12 / 1.09), 1e-12);
});

test("the gain's 'if right' and 'if wrong' are exactly what the placement update does", () => {
  const graph = diamondGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const priors = new Map([["BASE", 0.7], ["LEFT", 0.4], ["RIGHT", 0.55], ["TOP", 0.3]]);
  for (const skillId of ["BASE", "TOP", "LEFT"]) {
    for (const gradedCorrectness of [0, 1]) {
      const updated = new SkillProbabilities((id) => priors.get(id)!);
      applyPlacementEvidence(updated, graph, { skillId, gradedCorrectness, guessSlip: mcq }, planPropagation);
      const predicted = probabilitiesAfterPlacementAnswer({ skillId, gradedCorrectness, guessSlip: mcq, probabilityOf: (id) => priors.get(id)!, reach });
      for (const other of ["BASE", "LEFT", "RIGHT", "TOP"]) {
        assert.equal(predicted.get(other) ?? priors.get(other), updated.get(other), `${skillId} c=${gradedCorrectness}: ${other}`);
      }
    }
  }
});

test("level 1 scores by the clusters' mean, weighted by their size", () => {
  const graph = looseGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const scope = new Set(["A", "B"]);
  const objective = new ClusterUncertaintyObjective(scope, (skillId) => graph.skill(skillId)!.cluster, even);
  assert.equal(objective.meanProbability("algebra.basics"), 0.5);
  const gain = expectedInformationGain({ skillId: "A", guessSlip: casTyped, probabilityOf: even, reach, objective });
  // The cluster {A, B}: right makes its mean (0.88/0.91 + 0.5)/2, wrong (0.12/1.09 + 0.5)/2; two skills, so × 2.
  const expected = 2 * (1 - 0.455 * binaryEntropyBits((0.88 / 0.91 + 0.5) / 2) - 0.545 * binaryEntropyBits((0.12 / 1.09 + 0.5) / 2));
  assertClose(gain.bits, expected, 1e-12);
});

test("classification gain counts the skills an answer is expected to classify", () => {
  const graph = looseGraph();
  const reach = new PropagationReachCache(graph, planPropagation);
  const objective = new ClassificationGainObjective(new Set(["A", "B"]), even, knowledge);
  // A typed answer at 0.5 classifies A either way (0.967 known, 0.110 unknown).
  assertClose(expectedInformationGain({ skillId: "A", guessSlip: casTyped, probabilityOf: even, reach, objective }).bits, 1, 1e-12);
  // An MCQ: right only reaches 0.45/0.575 = 0.783 (not known), wrong 0.1/0.85 = 0.118 (unknown), so P(wrong) = 0.425.
  assertClose(expectedInformationGain({ skillId: "A", guessSlip: mcq, probabilityOf: even, reach, objective }).bits, 0.425, 1e-12);
});
