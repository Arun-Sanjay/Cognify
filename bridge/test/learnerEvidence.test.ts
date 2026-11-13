// Offline checks of evidence strength (plan §6.2) and the parameter set,
// against values worked out by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertValidGuessSlip,
  defaultGuessSlipByItemKind,
  gradedCorrectnessForOutcome,
  guessSlipForItem,
  likelihoodRatio,
  logLikelihoodRatio,
  predictedCorrectProbability,
} from "../src/learner/evidenceStrength.js";
import {
  defaultLearnerModelParameters,
  learnerModelParameters,
  learnerParametersFingerprint,
} from "../src/learner/learnerParameters.js";
import { itemKinds } from "../src/learner/learnerTypes.js";
import { assertClose } from "./learnerTestFixtures.js";

const mcq = defaultGuessSlipByItemKind.mcq;
const casTyped = defaultGuessSlipByItemKind.numeric;
const worked = defaultGuessSlipByItemKind.worked;

test("guess and slip start at the plan's values for each item kind", () => {
  assert.deepEqual(defaultGuessSlipByItemKind, {
    mcq: { guess: 0.25, slip: 0.1 },
    // Every typed answer the CAS checks shares one G and S.
    numeric: { guess: 0.03, slip: 0.12 },
    expression: { guess: 0.03, slip: 0.12 },
    solutions: { guess: 0.03, slip: 0.12 },
    interval: { guess: 0.03, slip: 0.12 },
    matrix: { guess: 0.03, slip: 0.12 },
    worked: { guess: 0.03, slip: 0.18 },
  });
  assert.deepEqual(defaultLearnerModelParameters.guessSlipByItemKind, defaultGuessSlipByItemKind);
  // Tuning one CAS kind leaves the others alone, though they share a default.
  const tuned = learnerModelParameters({ guessSlipByItemKind: { matrix: { slip: 0.2 } } });
  assert.equal(tuned.guessSlipByItemKind.matrix.slip, 0.2);
  assert.equal(tuned.guessSlipByItemKind.numeric.slip, 0.12);
});

test("LR = [c(1−S) + (1−c)S] / [cG + (1−c)(1−G)] for right, wrong and soft answers", () => {
  // MCQ right: 0.9 / 0.25; wrong: 0.1 / 0.75.
  assertClose(likelihoodRatio(1, mcq), 3.6);
  assertClose(likelihoodRatio(0, mcq), 0.1 / 0.75);
  // CAS-typed right: 0.88 / 0.03; wrong: 0.12 / 0.97.
  assertClose(likelihoodRatio(1, casTyped), 0.88 / 0.03);
  assertClose(likelihoodRatio(0, casTyped), 0.12 / 0.97);
  // Claude-graded worked answer, c = 0.7: (0.7·0.82 + 0.3·0.18) / (0.7·0.03 + 0.3·0.97) = 0.628 / 0.312.
  assertClose(likelihoodRatio(0.7, worked), 0.628 / 0.312);
  assertClose(logLikelihoodRatio(1, casTyped), Math.log(0.88 / 0.03));
});

test("an undecided grade (c = 0.5) is no evidence whatever the item kind", () => {
  for (const itemKind of itemKinds) {
    assertClose(likelihoodRatio(0.5, defaultGuessSlipByItemKind[itemKind]), 1, 1e-12, itemKind);
  }
});

test("a typed answer checked by the CAS is stronger evidence than an MCQ, both ways", () => {
  assert.ok(likelihoodRatio(1, casTyped) > likelihoodRatio(1, mcq));
  assert.ok(likelihoodRatio(0, casTyped) < likelihoodRatio(0, mcq));
});

test('"I don\'t know" counts as c = 0, so it is evidence like a wrong answer', () => {
  assert.equal(gradedCorrectnessForOutcome("dont-know"), 0);
  assert.equal(gradedCorrectnessForOutcome("dont-know", 0.9), 0);
  assert.equal(gradedCorrectnessForOutcome("correct"), 1);
  assert.equal(gradedCorrectnessForOutcome("incorrect"), 0);
  assert.equal(gradedCorrectnessForOutcome("partial", 0.6), 0.6);
  assert.equal(gradedCorrectnessForOutcome("correct", 0.85), 0.85);
});

test("contradictory or missing grades are refused", () => {
  assert.throws(() => gradedCorrectnessForOutcome("partial"), /needs its graded correctness/);
  assert.throws(() => gradedCorrectnessForOutcome("correct", 0.3), /above 0.5/);
  assert.throws(() => gradedCorrectnessForOutcome("incorrect", 0.7), /below 0.5/);
  assert.throws(() => gradedCorrectnessForOutcome("partial", 1.2), /between 0 and 1/);
});

test("an item may override its kind's guess or slip", () => {
  // A five-option MCQ guesses 1 in 5: a right answer is LR 0.9 / 0.2 = 4.5.
  const fiveOptionMcq = guessSlipForItem("mcq", { guess: 0.2 });
  assert.deepEqual(fiveOptionMcq, { guess: 0.2, slip: 0.1 });
  assertClose(likelihoodRatio(1, fiveOptionMcq), 4.5);
  assert.deepEqual(guessSlipForItem("worked", { slip: 0.25, guess: null }), { guess: 0.03, slip: 0.25 });
  assert.deepEqual(guessSlipForItem("expression", undefined), { guess: 0.03, slip: 0.12 });
});

test("guess and slip that would make one answer certain proof are refused", () => {
  assert.throws(() => assertValidGuessSlip({ guess: 0, slip: 0.1 }), /guess/);
  assert.throws(() => assertValidGuessSlip({ guess: 0.2, slip: 1 }), /slip/);
  assert.throws(() => assertValidGuessSlip({ guess: 0.6, slip: 0.4 }), /guess \+ slip/);
  assert.throws(() => guessSlipForItem("mcq", { guess: 0.95 }), /guess \+ slip/);
});

test("the prediction is p(1−S) + (1−p)G", () => {
  assertClose(predictedCorrectProbability(0.3, casTyped), 0.3 * 0.88 + 0.7 * 0.03);
  assertClose(predictedCorrectProbability(0, mcq), 0.25);
  assertClose(predictedCorrectProbability(1, mcq), 0.9);
});

test("parameters start at the plan's values and take validated overrides", () => {
  const defaults = defaultLearnerModelParameters;
  assert.deepEqual(defaults.placementPropagation, { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 });
  assert.equal(defaults.tutoring.learnRateAfterInstruction, 0.1);
  assert.deepEqual(defaults.tutoring.propagation, { kappa: 0.4, gammaPerHop: 0.7, maxHops: 3 });
  assert.equal(defaults.tutoring.inferredProbabilityFloor, 0.1);
  assert.equal(defaults.tutoring.inferredProbabilityCeiling, 0.9);
  assert.equal(defaults.mastery.probabilityThreshold, 0.95);
  assert.equal(defaults.mastery.gatewayProbabilityThreshold, 0.98);
  assert.deepEqual(defaults.routePriors, { taughtByOrigin: 0.75, taughtByOriginOnCatchUp: 0.6, routeGap: 0.3, otherwise: 0.5 });
  assert.ok(Object.isFrozen(defaults.tutoring));

  const tuned = learnerModelParameters({ placementPropagation: { kappa: 0.5 }, guessSlipByItemKind: { mcq: { guess: 0.2 } } });
  assert.deepEqual(tuned.placementPropagation, { kappa: 0.5, gammaPerHop: 0.7, maxHops: 3 });
  assert.deepEqual(tuned.guessSlipByItemKind.mcq, { guess: 0.2, slip: 0.1 });
  assert.equal(defaults.placementPropagation.kappa, 0.6, "the defaults are untouched");

  assert.throws(() => learnerModelParameters({ tutoring: { inferredProbabilityCeiling: 0.05 } }), /Floor must be below inferredProbabilityCeiling/);
  assert.throws(() => learnerModelParameters({ knowledge: { knownAtOrAbove: 1.2 } }), /between 0 and 1/);
  assert.throws(() => learnerModelParameters({ mastery: { minimumUnaidedAttempts: 0 } }), /at least 1/);
  assert.throws(() => learnerModelParameters({ guessSlipByItemKind: { mcq: { guess: 0.95 } } }), /guess \+ slip/);
  assert.throws(() => learnerModelParameters({ tutoring: { learnRate: 0.2 } } as never), /unknown learner model parameter "learnRate"/);
});

test("the parameter fingerprint ignores key order and changes with any value", () => {
  const reordered = learnerModelParameters({ knowledge: { unknownAtOrBelow: 0.2, knownAtOrAbove: 0.8 } });
  assert.equal(learnerParametersFingerprint(reordered), learnerParametersFingerprint(defaultLearnerModelParameters));
  const tuned = learnerModelParameters({ tutoring: { learnRateAfterInstruction: 0.12 } });
  assert.notEqual(learnerParametersFingerprint(tuned), learnerParametersFingerprint(defaultLearnerModelParameters));
});
