// Offline checks of propagation, the placement update and the tutoring (BKT)
// update (plan §6.2), against values worked out by hand on tiny graphs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultGuessSlipByItemKind } from "../src/learner/evidenceStrength.js";
import { createLearnerGraphView } from "../src/learner/graphView.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";
import { applyPlacementEvidence, placementLogOddsDeltas } from "../src/learner/placementUpdate.js";
import { propagationDirectionForEvidence, propagationReach } from "../src/learner/propagation.js";
import { logOdds, probabilityFromLogOdds, SkillProbabilities } from "../src/learner/skillProbabilities.js";
import {
  applyTutoringEvidence,
  bktLearningStep,
  bktPosterior,
  cappedInferredProbability,
} from "../src/learner/tutoringUpdate.js";
import { assertClose, chainGraph, diamondGraph, lateralEntryGraph, requires, skill } from "./learnerTestFixtures.js";

const casTyped = defaultGuessSlipByItemKind.numeric;
const mcq = defaultGuessSlipByItemKind.mcq;
const placementPropagation = defaultLearnerModelParameters.placementPropagation;
const tutoring = defaultLearnerModelParameters.tutoring;
/** ln LR of a right CAS-typed answer, ln(0.88 / 0.03) ≈ 3.3787. */
const rightCasLogLR = Math.log(0.88 / 0.03);
/** ln LR of a wrong CAS-typed answer, ln(0.12 / 0.97) ≈ −2.0898. */
const wrongCasLogLR = Math.log(0.12 / 0.97);

function evenOdds(): SkillProbabilities {
  return new SkillProbabilities(() => 0.5);
}

test("reach decays by γ per hop and stops after 3 hops", () => {
  const reach = propagationReach(chainGraph(), "E", "ancestors", placementPropagation);
  assert.deepEqual(
    reach.map(({ skillId, hops }) => [skillId, hops]),
    [["B", 3], ["C", 2], ["D", 1]],
  );
  // κ = 0.6 for the direct prerequisite, then × 0.7 per hop; A is 4 hops away.
  assertClose(reach.find((entry) => entry.skillId === "D")!.factor, 0.6);
  assertClose(reach.find((entry) => entry.skillId === "C")!.factor, 0.42);
  assertClose(reach.find((entry) => entry.skillId === "B")!.factor, 0.294);
  assert.deepEqual(propagationReach(chainGraph(), "E", "ancestors", { ...placementPropagation, maxHops: 0 }), []);
  assert.deepEqual(
    propagationReach(chainGraph(), "B", "descendants", placementPropagation).map((entry) => entry.skillId),
    ["C", "D", "E"],
  );
});

test("reach is scaled by each edge's conf and weight", () => {
  const graph = createLearnerGraphView({
    graphVersion: "scaled",
    skills: [skill("Y", 7), skill("X", 8), skill("W", 9)],
    requires: [requires("X", "Y", { conf: 0.5, weight: 0.8 }), requires("W", "X", { conf: 0.9, weight: 1 })],
    routes: [],
  });
  const reach = propagationReach(graph, "W", "ancestors", placementPropagation);
  assertClose(reach.find((entry) => entry.skillId === "X")!.factor, 0.6 * 0.9);
  assertClose(reach.find((entry) => entry.skillId === "Y")!.factor, 0.6 * 0.7 * 0.9 * 0.5 * 0.8);
});

test("a skill reached by two paths counts the strongest once, never their sum", () => {
  const reach = propagationReach(diamondGraph(), "TOP", "ancestors", placementPropagation);
  assert.deepEqual(
    reach.map(({ skillId, hops, factor }) => [skillId, hops, Number(factor.toFixed(12))]),
    [["BASE", 2, 0.42], ["LEFT", 1, 0.6], ["RIGHT", 1, 0.6]],
  );
});

test("success reaches ancestors, failure descendants, no evidence nothing", () => {
  assert.equal(propagationDirectionForEvidence(1.2), "ancestors");
  assert.equal(propagationDirectionForEvidence(-0.4), "descendants");
  assert.equal(propagationDirectionForEvidence(0), undefined);
});

test("placement: the answered skill moves by log LR, its ancestors by κγ^(h−1)·log LR", () => {
  const probabilities = evenOdds();
  applyPlacementEvidence(probabilities, chainGraph(), { skillId: "E", gradedCorrectness: 1, guessSlip: casTyped }, placementPropagation);
  // From even odds (log-odds 0): E = ln(29.33), D = 0.6×, C = 0.42×, B = 0.294×; A is 4 hops away.
  assertClose(probabilities.get("E"), 0.88 / (0.88 + 0.03));
  assertClose(logOdds(probabilities.get("D")), 0.6 * rightCasLogLR);
  assertClose(logOdds(probabilities.get("C")), 0.42 * rightCasLogLR);
  assertClose(logOdds(probabilities.get("B")), 0.294 * rightCasLogLR);
  assert.equal(probabilities.get("A"), 0.5);
  assert.equal(probabilities.hasBeenUpdated("A"), false);
});

test("placement: a right MCQ from even odds gives 3.6 : 1", () => {
  const probabilities = evenOdds();
  applyPlacementEvidence(probabilities, chainGraph(), { skillId: "A", gradedCorrectness: 1, guessSlip: mcq }, placementPropagation);
  assertClose(probabilities.get("A"), 3.6 / 4.6);
});

test("placement: failure lowers descendants and never ancestors; success never raises descendants", () => {
  const afterFailure = evenOdds();
  applyPlacementEvidence(afterFailure, chainGraph(), { skillId: "C", gradedCorrectness: 0, guessSlip: casTyped }, placementPropagation);
  assertClose(logOdds(afterFailure.get("C")), wrongCasLogLR);
  assertClose(logOdds(afterFailure.get("D")), 0.6 * wrongCasLogLR);
  assertClose(logOdds(afterFailure.get("E")), 0.42 * wrongCasLogLR);
  assert.equal(afterFailure.get("B"), 0.5);
  assert.equal(afterFailure.get("A"), 0.5);

  const afterSuccess = evenOdds();
  applyPlacementEvidence(afterSuccess, chainGraph(), { skillId: "C", gradedCorrectness: 1, guessSlip: casTyped }, placementPropagation);
  assert.ok(afterSuccess.get("B") > 0.5 && afterSuccess.get("A") > 0.5);
  assert.equal(afterSuccess.get("D"), 0.5);
  assert.equal(afterSuccess.get("E"), 0.5);
});

test("placement: an undecided answer (c = 0.5) moves nothing and reaches no one", () => {
  const { deltas } = placementLogOddsDeltas(chainGraph(), { skillId: "C", gradedCorrectness: 0.5, guessSlip: casTyped }, placementPropagation);
  assert.equal(deltas.length, 1);
  assertClose(deltas[0].logOddsDelta, 0, 1e-12);
});

test("placement: the result is a sum, so answer order doesn't matter", () => {
  const graph = lateralEntryGraph();
  const answers = [
    { skillId: "FUNC.BASICS", gradedCorrectness: 0, guessSlip: casTyped },
    { skillId: "ALG.LINEAR", gradedCorrectness: 1, guessSlip: mcq },
    { skillId: "CALC.LIMIT", gradedCorrectness: 0, guessSlip: mcq },
    { skillId: "BE.PARTIAL", gradedCorrectness: 0.7, guessSlip: defaultGuessSlipByItemKind.worked },
  ];
  const forwards = new SkillProbabilities(() => 0.3);
  const backwards = new SkillProbabilities(() => 0.3);
  for (const answer of answers) applyPlacementEvidence(forwards, graph, answer, placementPropagation);
  for (const answer of [...answers].reverse()) applyPlacementEvidence(backwards, graph, answer, placementPropagation);
  for (const { skillId } of graph.skills()) assertClose(forwards.get(skillId), backwards.get(skillId), 1e-12, skillId);
});

test("placement deltas can be tried without touching any state (information gain)", () => {
  const probabilities = evenOdds();
  const before = probabilities.clone();
  const { deltas } = placementLogOddsDeltas(chainGraph(), { skillId: "D", gradedCorrectness: 1, guessSlip: casTyped }, placementPropagation);
  assert.deepEqual(
    deltas.map((delta) => [delta.skillId, delta.hops]),
    [["D", 0], ["A", 3], ["B", 2], ["C", 1]],
  );
  assert.equal(probabilities.get("D"), before.get("D"));
});

test("BKT: the posterior and the learning step, by hand", () => {
  // p = 0.3, right CAS answer: 0.3·0.88 / (0.3·0.88 + 0.7·0.03) = 0.264 / 0.285.
  assertClose(bktPosterior(0.3, 1, casTyped), 0.264 / 0.285);
  // Wrong: 0.3·0.12 / (0.3·0.12 + 0.7·0.97) = 0.036 / 0.715.
  assertClose(bktPosterior(0.3, 0, casTyped), 0.036 / 0.715);
  assertClose(bktLearningStep(0.3, 0.1), 0.37);
  // BKT's posterior is the same as multiplying the odds by LR.
  assertClose(bktPosterior(0.3, 0.7, mcq), probabilityFromLogOdds(logOdds(0.3) + Math.log((0.7 * 0.9 + 0.3 * 0.1) / (0.7 * 0.25 + 0.3 * 0.75))));
});

test("tutoring: learning (T = 0.10) only after instruction, before the attempt is scored", () => {
  const graph = chainGraph();
  const withoutInstruction = new SkillProbabilities(() => 0.3);
  const plain = applyTutoringEvidence(withoutInstruction, graph, { skillId: "A", gradedCorrectness: 1, guessSlip: casTyped, afterInstruction: false }, tutoring);
  assertClose(plain.pPredBefore, 0.285);
  assertClose(withoutInstruction.get("A"), 0.264 / 0.285);

  const withInstruction = new SkillProbabilities(() => 0.3);
  const taught = applyTutoringEvidence(withInstruction, graph, { skillId: "A", gradedCorrectness: 1, guessSlip: casTyped, afterInstruction: true }, tutoring);
  // 0.3 → 0.37 by learning; P(correct) = 0.37·0.88 + 0.63·0.03 = 0.3445; posterior 0.3256 / 0.3445.
  assertClose(taught.pPredBefore, 0.3445);
  assertClose(withInstruction.get("A"), 0.3256 / 0.3445);
  assert.equal(taught.changes[0].before, 0.3, "the change reports the value before the learning step");
});

test("tutoring: neighbours move with κ = 0.4, decaying γ per hop", () => {
  const probabilities = evenOdds();
  applyTutoringEvidence(probabilities, chainGraph(), { skillId: "E", gradedCorrectness: 1, guessSlip: casTyped, afterInstruction: false }, tutoring);
  assertClose(logOdds(probabilities.get("D")), 0.4 * rightCasLogLR);
  assertClose(logOdds(probabilities.get("C")), 0.28 * rightCasLogLR);
  assertClose(logOdds(probabilities.get("B")), 0.196 * rightCasLogLR);
  assert.equal(probabilities.get("A"), 0.5);
});

test("tutoring: inference stops at 0.90 and 0.10, so nothing is mastered by inference", () => {
  const graph = chainGraph();
  const raised = evenOdds();
  for (let answer = 0; answer < 8; answer += 1) {
    applyTutoringEvidence(raised, graph, { skillId: "E", gradedCorrectness: 1, guessSlip: casTyped, afterInstruction: false }, tutoring);
  }
  assert.equal(raised.get("D"), 0.9);
  assert.equal(raised.get("C"), 0.9);
  assert.equal(raised.get("B"), 0.9);
  assert.ok(raised.get("E") > 0.999, "the answered skill itself isn't capped");

  const lowered = evenOdds();
  for (let answer = 0; answer < 8; answer += 1) {
    applyTutoringEvidence(lowered, graph, { skillId: "A", gradedCorrectness: 0, guessSlip: casTyped, afterInstruction: false }, tutoring);
  }
  assert.equal(lowered.get("B"), 0.1);
  assert.equal(lowered.get("D"), 0.1);
  assert.equal(lowered.get("E"), 0.5, "4 hops away");
});

test("tutoring: the cap never undoes direct evidence or pushes a value the wrong way", () => {
  const graph = chainGraph();
  const probabilities = evenOdds();
  probabilities.set("D", 0.97);
  probabilities.set("B", 0.05);
  applyTutoringEvidence(probabilities, graph, { skillId: "E", gradedCorrectness: 1, guessSlip: casTyped, afterInstruction: false }, tutoring);
  assert.equal(probabilities.get("D"), 0.97, "a success above the ceiling leaves it where it was");
  assert.ok(probabilities.get("B") > 0.05 && probabilities.get("B") <= 0.9);

  probabilities.set("D", 0.05);
  applyTutoringEvidence(probabilities, graph, { skillId: "C", gradedCorrectness: 0, guessSlip: casTyped, afterInstruction: false }, tutoring);
  assert.equal(probabilities.get("D"), 0.05, "a failure below the floor isn't raised to it");

  assert.equal(cappedInferredProbability(0.85, 2, tutoring), 0.9);
  assert.equal(cappedInferredProbability(0.95, 2, tutoring), 0.95);
  assertClose(cappedInferredProbability(0.95, -0.1, tutoring), probabilityFromLogOdds(logOdds(0.95) - 0.1), 1e-12, "a drop from above the ceiling is allowed");
  assert.equal(cappedInferredProbability(0.15, -3, tutoring), 0.1);
  assert.equal(cappedInferredProbability(0.05, -1, tutoring), 0.05);
});

test("tutoring: failure lowers descendants only; success raises ancestors only", () => {
  const graph = chainGraph();
  const probabilities = evenOdds();
  applyTutoringEvidence(probabilities, graph, { skillId: "C", gradedCorrectness: 0, guessSlip: casTyped, afterInstruction: false }, tutoring);
  assert.ok(probabilities.get("D") < 0.5 && probabilities.get("E") < 0.5);
  assert.equal(probabilities.get("B"), 0.5);
  assert.equal(probabilities.get("A"), 0.5);
});

test("probabilities never reach exactly 0 or 1, however much evidence piles up", () => {
  const probabilities = evenOdds();
  for (let answer = 0; answer < 60; answer += 1) {
    applyPlacementEvidence(probabilities, chainGraph(), { skillId: "E", gradedCorrectness: 1, guessSlip: casTyped }, placementPropagation);
  }
  assert.ok(probabilities.get("E") < 1 && Number.isFinite(logOdds(probabilities.get("E"))));
  applyPlacementEvidence(probabilities, chainGraph(), { skillId: "E", gradedCorrectness: 0, guessSlip: casTyped }, placementPropagation);
  assert.ok(probabilities.get("E") < 1 - 1e-6 + 1e-12 && probabilities.get("E") > 0.99);
});
