// Prediction metrics against scikit-learn 1.6.1 (roc_auc_score, log_loss,
// brier_score_loss, calibration_curve) and scipy 1.13.1 (binomtest's Wilson
// interval). The DeLong references come from a separate O(m·n) Python
// implementation of the structural components straight from DeLong et al.'s
// definition, not from the midrank shortcut the code uses.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areaUnderRocCurve,
  brierScore,
  calibrationTable,
  clusterBootstrapInterval,
  deLongAuroc,
  deLongComparison,
  globalAverageBaseline,
  logLoss,
  quantileOfSorted,
  wilsonInterval,
} from "../src/evaluation/predictionMetrics.js";
import { randomStandardNormal, seededRandom } from "../src/evaluation/seededRandom.js";
import { assertClose } from "./evaluationTestHelpers.js";

const outcomes = [1, 1, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 1, 0, 0, 1, 1, 0].map((value) => value === 1);
// Rounded to one decimal so many scores tie, between and within the outcome groups.
const modelScores = [0.9, 0.8, 0.7, 0.8, 0.3, 0.6, 0.7, 0.5, 0.4, 0.9, 0.5, 0.6, 0.7, 0.2, 0.6, 0.8, 0.5, 0.4, 0.3, 0.7, 0.6, 0.9, 0.5, 0.4, 0.8, 0.6, 0.1, 0.7, 0.3, 0.5];
const otherScores = [
  0.55, 0.6, 0.52, 0.58, 0.5, 0.61, 0.57, 0.49, 0.53, 0.6, 0.56, 0.55, 0.59, 0.47, 0.52, 0.6, 0.51, 0.54, 0.5, 0.56, 0.58, 0.6, 0.53, 0.52, 0.57,
  0.55, 0.48, 0.56, 0.51, 0.54,
];

test("AUROC counts ties as half and matches scikit-learn", () => {
  assertClose(areaUnderRocCurve(modelScores, outcomes)!, 0.8144796380090498, 1e-12);
  assertClose(areaUnderRocCurve(otherScores, outcomes)!, 0.8891402714932126, 1e-12);
  assert.equal(areaUnderRocCurve([0.1, 0.9], [false, true]), 1);
  assert.equal(areaUnderRocCurve([0.5, 0.5], [false, true]), 0.5);
  assert.equal(areaUnderRocCurve([0.2, 0.4], [true, true]), null);
  assert.throws(() => areaUnderRocCurve([0.2], [true, false]));
});

test("DeLong's standard error and paired comparison match a direct O(m·n) implementation", () => {
  const single = deLongAuroc(modelScores, outcomes)!;
  assertClose(single.auroc, 0.8144796380090498, 1e-12);
  assertClose(single.standardError, 0.07598717544171552, 1e-10);
  assertClose(single.interval.lower, 0.8144796380090498 - 1.959963984540054 * 0.07598717544171552, 1e-9);
  assert.equal(single.positiveCount, 17);
  assert.equal(single.negativeCount, 13);

  const comparison = deLongComparison(modelScores, otherScores, outcomes)!;
  assertClose(comparison.difference, 0.8144796380090498 - 0.8891402714932126, 1e-12);
  assertClose(comparison.standardError, 0.05195621434916251, 1e-10);
  assertClose(comparison.pValue, 0.1507204356217048, 1e-8);
  assert.equal(deLongAuroc([0.3, 0.4], [true, true]), null);
});

test("a perfect ranking's DeLong interval is clipped at 1", () => {
  const perfect = deLongAuroc([0.1, 0.2, 0.3, 0.8, 0.9], [false, false, false, true, true])!;
  assert.equal(perfect.auroc, 1);
  assert.equal(perfect.interval.upper, 1);
});

test("log loss and the Brier score match scikit-learn; a confident miss is clipped, not infinite", () => {
  assertClose(logLoss(modelScores, outcomes)!, 0.5233729723041989, 1e-12);
  assertClose(brierScore(modelScores, outcomes)!, 0.17633333333333334, 1e-12);
  assertClose(logLoss([0.5, 0.5], [true, false])!, Math.LN2, 1e-15);
  assert.ok(Number.isFinite(logLoss([0], [true])!));
  assert.equal(logLoss([], []), null);
  assert.throws(() => brierScore([1.2], [true]), /\[0, 1\]/);
});

const calibrationPredictions = [
  0.05, 0.12, 0.18, 0.08, 0.15, 0.25, 0.31, 0.22, 0.37, 0.28, 0.33, 0.45, 0.52, 0.48, 0.57, 0.43, 0.55, 0.59, 0.41, 0.5, 0.62, 0.68, 0.75, 0.71,
  0.66, 0.79, 0.64, 0.73, 0.85, 0.92, 0.88, 0.97, 0.81, 0.95, 0.99, 0.86, 0.9, 0.83, 0.94, 0.61,
];
const calibrationOutcomes = [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0].map(
  (value) => value === 1,
);

test("the reliability table matches scikit-learn's calibration_curve, with ECE and Wilson intervals", () => {
  const table = calibrationTable(calibrationPredictions, calibrationOutcomes, 5)!;
  assert.deepEqual(table.bins.map((bin) => bin.answers), [5, 6, 9, 9, 11]);
  const expectedObserved = [0.2, 0.3333333333333333, 0.5555555555555556, 0.6666666666666666, 0.9090909090909091];
  const expectedMeanPrediction = [0.116, 0.29333333333333333, 0.5, 0.6877777777777778, 0.9];
  table.bins.forEach((bin, index) => {
    assertClose(bin.observedCorrectRate, expectedObserved[index], 1e-12);
    assertClose(bin.meanPrediction, expectedMeanPrediction[index], 1e-12);
  });
  assertClose(table.expectedCalibrationError, 0.03625, 1e-12);
  assertClose(table.maximumCalibrationError, 0.084, 1e-12);
  const expectedWilson: [number, number][] = [
    [0.036224108632430196, 0.6244653702374747],
    [0.09677141110578047, 0.700006684861608],
    [0.2666512934954931, 0.8112214789023354],
    [0.3542021355803963, 0.879416181613089],
    [0.6226415635484043, 0.9837678271141151],
  ];
  table.bins.forEach((bin, index) => {
    assertClose(bin.observedRateInterval.lower, expectedWilson[index][0], 1e-9);
    assertClose(bin.observedRateInterval.upper, expectedWilson[index][1], 1e-9);
  });
});

test("p = 1 lands in the last uniform bin, empty bins are left out, and quantile bins share the answers out evenly", () => {
  const edges = calibrationTable([0, 1, 1, 0.95], [false, true, true, true], 10)!;
  assert.deepEqual(edges.bins.map((bin) => [bin.lowerEdge, bin.answers]), [
    [0, 1],
    [0.9, 3],
  ]);
  const quantile = calibrationTable(calibrationPredictions, calibrationOutcomes, 4, "quantile")!;
  assert.deepEqual(quantile.bins.map((bin) => bin.answers), [10, 10, 10, 10]);
  assert.ok(quantile.bins.every((bin, index) => index === 0 || bin.lowerEdge >= quantile.bins[index - 1].upperEdge));
  assert.equal(calibrationTable([], []), null);
});

test("Wilson's interval matches scipy, including Newcombe's 81 of 263", () => {
  const reference: [number, number, number, number][] = [
    [81, 263, 0.2552885198782742, 0.36620957698280004],
    [0, 10, 0, 0.27753279986288926],
    [9, 10, 0.5958499732047615, 0.9821237869049271],
    [15, 148, 0.06238639953073629, 0.16048724172330803],
  ];
  for (const [successes, trials, lower, upper] of reference) {
    const interval = wilsonInterval(successes, trials, 1.959963984540054);
    assertClose(interval.lower, lower, 1e-9, 1e-15);
    assertClose(interval.upper, upper, 1e-9);
  }
});

test("the global-average baseline only uses earlier answers", () => {
  assert.deepEqual(globalAverageBaseline([true, true, false, true]), [1 / 2, 2 / 3, 3 / 4, 3 / 5]);
  assert.deepEqual(globalAverageBaseline([false, false], 0, 1), [0, 0]);
  assert.throws(() => globalAverageBaseline([true], 3, 2));
});

test("the bootstrap is reproducible from its seed and resamples whole clusters", () => {
  const random = seededRandom(5);
  // 40 students with 5 answers each, the model a little better than chance.
  const clusters = Array.from({ length: 40 }, (_, student) =>
    Array.from({ length: 5 }, () => {
      const ability = randomStandardNormal(random);
      const correct = random() < 1 / (1 + Math.exp(-ability));
      return { student, correct, score: 1 / (1 + Math.exp(-(ability + randomStandardNormal(random)))) };
    }),
  );
  const auroc = (items: readonly { correct: boolean; score: number }[]) => areaUnderRocCurve(items.map((item) => item.score), items.map((item) => item.correct));
  const first = clusterBootstrapInterval(clusters, auroc, { resamples: 500, seed: 42 });
  const second = clusterBootstrapInterval(clusters, auroc, { resamples: 500, seed: 42 });
  const otherSeed = clusterBootstrapInterval(clusters, auroc, { resamples: 500, seed: 43 });
  assert.deepEqual(first, second);
  assert.notDeepEqual(first.interval, otherSeed.interval);
  assert.ok(first.interval!.lower < first.estimate! && first.estimate! < first.interval!.upper);
  assert.equal(first.resamplesUsed + first.resamplesSkipped, 500);

  // With one answer per cluster it is an ordinary bootstrap, and roughly agrees with DeLong.
  const flat = clusters.flat();
  const ordinary = clusterBootstrapInterval(flat.map((item) => [item]), auroc, { resamples: 2000, seed: 1 });
  const deLong = deLongAuroc(flat.map((item) => item.score), flat.map((item) => item.correct))!;
  assertClose(ordinary.interval!.upper - ordinary.interval!.lower, deLong.interval.upper - deLong.interval.lower, 0.15);
});

test("a bootstrap with too few usable resamples gives no interval rather than a misleading one", () => {
  const clusters = [[{ correct: true, score: 0.9 }], [{ correct: true, score: 0.8 }], [{ correct: false, score: 0.2 }]];
  const result = clusterBootstrapInterval(clusters, (items) => (items.length > 0 && items.every((item) => item.correct) ? 1 : null), { resamples: 200 });
  assert.equal(result.interval, null);
  assert.ok(result.resamplesSkipped > 100);
});

test("quantiles interpolate linearly, as numpy's default does", () => {
  assert.equal(quantileOfSorted([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantileOfSorted([1, 2, 3, 4], 0), 1);
  assertClose(quantileOfSorted([10, 20, 30], 0.975), 29.5, 1e-12);
});
