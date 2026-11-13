// Learning-gain and paired statistics. Reference values were computed
// independently with scipy 1.13.1: stats.ttest_rel, stats.ttest_ind (pooled
// and Welch) and stats.wilcoxon; the dz interval by inverting stats.nct.cdf
// with optimize.brentq; the exact Wilcoxon p-value with ties by brute-force
// enumeration of every sign pattern (a different method from the code's).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  averageRanks,
  classNormalizedGain,
  hakeNormalizedGain,
  hedgesCorrectionFactor,
  mean,
  median,
  normalizedChange,
  pairedCohensDz,
  pairedTTest,
  sampleStandardDeviation,
  twoSampleTTest,
  wilcoxonSignedRankTest,
} from "../src/evaluation/stats.js";
import { assertClose, expectOk } from "./evaluationTestHelpers.js";

const cognifyPercents = [62.5, 70, 55, 80, 66.7, 45, 90, 72.5, 60, 58, 77, 69];
const usualPercents = [50, 65, 57.5, 70, 60, 47.5, 78, 60, 61, 50, 70, 62];
const pairedDifferences = cognifyPercents.map((value, index) => value - usualPercents[index]);

test("descriptive helpers", () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assertClose(sampleStandardDeviation([2, 4, 4, 4, 5, 5, 7, 9]), 2.138089935299395, 1e-14);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.deepEqual(averageRanks([10, 20, 10, 30, 20, 20]), [1.5, 4, 1.5, 6, 4, 4]);
  assert.throws(() => mean([]));
});

test("Hake's gain is the share of the room above the pre-test, and undefined at a perfect pre-test", () => {
  assert.equal(hakeNormalizedGain(4, 10, 16), 0.5);
  assert.equal(hakeNormalizedGain(10, 10, 16), 0);
  assert.equal(hakeNormalizedGain(12, 8, 16), -1);
  // A high scorer who drops a lot goes below −1: g is not bounded below.
  assert.equal(hakeNormalizedGain(14, 6, 16), -4);
  assert.equal(hakeNormalizedGain(16, 16, 16), null);
  assert.equal(hakeNormalizedGain(16, 12, 16), null);
  assert.throws(() => hakeNormalizedGain(17, 12, 16), /outside/);
  assert.throws(() => hakeNormalizedGain(1, 2, 0), /positive/);
});

test("Marx & Cummings's normalized change handles a perfect pre-test and stays within ±1", () => {
  assert.equal(normalizedChange(4, 10, 16), 0.5);
  assert.equal(normalizedChange(14, 7, 16), -0.5);
  assert.equal(normalizedChange(16, 12, 16), -0.25);
  assert.equal(normalizedChange(6, 6, 16), 0);
  assert.equal(normalizedChange(16, 16, 16), null);
  assert.equal(normalizedChange(0, 0, 16), null);
});

test("the class gain is reported both ways, on percentages, leaving out pre-test ceilings only from the mean of student gains", () => {
  const gain = classNormalizedGain([
    { preScore: 4, postScore: 10, maximumScore: 16 }, // 25% → 62.5%, g 0.5
    { preScore: 10, postScore: 20, maximumScore: 20 }, // 50% → 100%, g 1
    { preScore: 15, postScore: 15, maximumScore: 15 }, // 100% → 100%, g undefined
  ]);
  // ⟨pre⟩ = 58.33%, ⟨post⟩ = 87.5%: (87.5 − 58.33) / (100 − 58.33) = 0.7.
  assertClose(gain.classAverageGain!, 0.7, 1e-12);
  assert.equal(gain.meanOfStudentGains, 0.75);
  assert.equal(gain.studentsIncluded, 2);
  assert.equal(gain.studentsAtCeilingExcluded, 1);
  assert.deepEqual(classNormalizedGain([]), { classAverageGain: null, meanOfStudentGains: null, studentsIncluded: 0, studentsAtCeilingExcluded: 0 });
  assert.equal(classNormalizedGain([{ preScore: 5, postScore: 5, maximumScore: 5 }]).classAverageGain, null);
});

test("the paired t test matches scipy's ttest_rel, interval included", () => {
  const result = expectOk(pairedTTest(pairedDifferences));
  assertClose(result.meanDifference, 6.225, 1e-12);
  assertClose(result.standardDeviationOfDifferences, 5.534047507763357, 1e-12);
  assertClose(result.t, 3.8966113904844044, 1e-12);
  assert.equal(result.degreesOfFreedom, 11);
  assertClose(result.pValue, 0.0024910653377227475, 1e-9);
  assertClose(result.meanDifferenceInterval.lower, 2.708833965333374, 1e-10);
  assertClose(result.meanDifferenceInterval.upper, 9.741166034666627, 1e-10);
  assert.equal(pairedTTest([1]).ok, false);
  assert.equal(pairedTTest([2, 2, 2]).ok, false);
});

test("Cohen's dz has an exact noncentral-t interval that matches an independent scipy inversion", () => {
  const positive = expectOk(pairedCohensDz(pairedDifferences));
  assertClose(positive.dz, 1.1248548176117663, 1e-12);
  assertClose(positive.interval.lower, 0.37799968651548976, 1e-7);
  assertClose(positive.interval.upper, 1.8416815912724245, 1e-7);
  assertClose(positive.biasCorrectedDz, 1.0460697724365786, 1e-12);

  const negative = expectOk(pairedCohensDz([-1.2, 0.4, -0.8, 0.1, -2.0, -0.3, 0.2, -1.5]));
  assertClose(negative.dz, -0.7272580373202148, 1e-12);
  assertClose(negative.interval.lower, -1.4950053266821768, 1e-7);
  assertClose(negative.interval.upper, 0.07947599602477264, 1e-6);
  assertClose(negative.biasCorrectedDz, -0.645952703376193, 1e-12);

  // Unlike dz ± 1.96·SE, the interval isn't symmetric around dz.
  assert.ok(Math.abs(positive.interval.upper - positive.dz - (positive.dz - positive.interval.lower)) > 0.01);
  assert.equal(pairedCohensDz([1, 2]).ok, false);
  assert.equal(pairedCohensDz([3, 3, 3, 3]).ok, false);
});

test("Hedges's correction factor matches the usual approximation 1 − 3/(4ν − 1)", () => {
  assertClose(hedgesCorrectionFactor(19), 1 - 3 / (4 * 19 - 1), 2e-4);
  assertClose(hedgesCorrectionFactor(100), 1 - 3 / (4 * 100 - 1), 1e-5);
});

test("Wilcoxon: exact p without ties matches scipy's exact method", () => {
  const differences = [0.952, -0.147, 1.022, 0.43, 0.62, 0.59, 0.49, -0.08, 0.01];
  const result = expectOk(wilcoxonSignedRankTest(differences));
  assert.equal(result.method, "exact");
  assert.equal(result.negativeRankSum, 5);
  assert.equal(result.positiveRankSum, 40);
  assertClose(result.pValue, 0.0390625, 1e-12);
  assertClose(result.rankBiserialCorrelation, (40 - 5) / 45, 1e-12);
});

test("Wilcoxon: exact p with tied ranks and a zero matches brute-force enumeration of every sign pattern", () => {
  const withTies = expectOk(wilcoxonSignedRankTest([2, -1, 2, 3, 0, -2, 4, 1, 1, 3, -1, 2.5, 5]));
  assert.equal(withTies.method, "exact");
  assert.equal(withTies.zeroDifferencesDropped, 1);
  assert.equal(withTies.pairsUsed, 12);
  assert.equal(withTies.positiveRankSum, 67);
  assertClose(withTies.pValue, 0.02783203125, 1e-12);

  const pilotLike = expectOk(wilcoxonSignedRankTest(pairedDifferences));
  assert.equal(pilotLike.positiveRankSum, 72);
  assertClose(pilotLike.pValue, 0.005859375, 1e-12);
});

test("Wilcoxon: above 50 pairs, the tie- and continuity-corrected normal approximation matches scipy", () => {
  const differences = [
    0.5, 1, -0, -1, -0.5, -1, 0.5, 2.5, -0.5, -0.5, 1, 1, 0.5, -1, 0.5, 1.5, -1.5, -0.5, -2.5, -1.5, -2.5, 0, -1.5, 1, 0.5, 0, -3.5, -0.5,
    0.5, 0.5, -2, -0.5, -1, -1, 2, -1, 0.5, 1.5, -0.5, 0, 0.5, 0.5, -1.5, 0.5, 2.5, -2, 1.5, 0.5, -0.5, 3.5, 1.5, -1.5, 0.5, 1.5, 0, 1.5,
    0.5, 1.5, 2.5, -0.5, 0.5, -0.5, 0.5, -1.5, -0.5, 0, 1.5, 2, -1.5, -1,
  ];
  // Generated in scipy (numpy default_rng(7), normal(0.4, 1.5) rounded to halves) and checked there.
  const result = expectOk(wilcoxonSignedRankTest(differences));
  assert.equal(result.method, "normal");
  assert.equal(result.zeroDifferencesDropped, 6);
  assert.equal(result.positiveRankSum, 1078.5);
  assert.equal(result.negativeRankSum, 1001.5);
  // scipy reports z = −0.257 because it uses min(W+, W−); here z follows W+, so the sign says which way the effect went.
  assertClose(result.z!, 0.25707898228085496, 1e-9);
  assertClose(result.pValue, 0.7971178021216098, 1e-9);
  assert.equal(wilcoxonSignedRankTest([0, 0]).ok, false);
});

test("the two-sample t test matches scipy's ttest_ind, pooled and Welch", () => {
  const firstGroup = [5, 12.5, -3, 8, 10, 2.5, 7];
  const secondGroup = [1, -4, 6.5, 0, 3, -2.5];
  const pooled = expectOk(twoSampleTTest(firstGroup, secondGroup, "pooled"));
  assertClose(pooled.t, 2.09949308133389, 1e-12);
  assert.equal(pooled.degreesOfFreedom, 11);
  assertClose(pooled.pValue, 0.0596526485281177, 1e-9);
  assertClose(pooled.meanDifferenceInterval.lower, -0.25781989541863304, 1e-9);
  assertClose(pooled.meanDifferenceInterval.upper, 10.9244865620853, 1e-10);
  const welch = expectOk(twoSampleTTest(firstGroup, secondGroup, "welch"));
  assertClose(welch.t, 2.1515795955244217, 1e-12);
  assertClose(welch.degreesOfFreedom, 10.81651114115609, 1e-12);
  assertClose(welch.pValue, 0.054905801535895166, 1e-9);
  assertClose(welch.meanDifferenceInterval.lower, -0.1337795305147127, 1e-8);
  assertClose(welch.meanDifferenceInterval.upper, 10.80044619718138, 1e-10);
  assert.equal(twoSampleTTest([1], [2, 3], "pooled").ok, false);
  assert.equal(twoSampleTTest([1, 1], [2, 2], "welch").ok, false);
});
