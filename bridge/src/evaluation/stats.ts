// Learning-gain and paired-comparison statistics for the pilot (plan §10):
// Hake's normalized gain, Cohen's dz with a 95% confidence interval, the
// paired t test, the Wilcoxon signed-rank test, and the two-sample t test
// the crossover's period and carryover checks use. The prediction metrics
// (AUROC, log loss, calibration) are in predictionMetrics.ts.
//
// Every function takes plain numbers and returns plain objects, so the
// report writer and the tests can use them without any I/O. A statistic that
// isn't defined for the data (too few values, zero spread) comes back as
// null with a reason, never as NaN.

import {
  normalSurvival,
  noncentralTCdf,
  normalQuantile,
  solveMonotone,
  studentTQuantile,
  studentTSurvival,
  logGamma,
} from "./distributions.js";

// ── Descriptive ─────────────────────────────────────────────────────────────

export function mean(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError("mean of no values");
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/** The sample standard deviation (n − 1 denominator). */
export function sampleStandardDeviation(values: readonly number[]): number {
  if (values.length < 2) throw new RangeError("a standard deviation needs at least two values");
  const valuesMean = mean(values);
  let sumOfSquares = 0;
  for (const value of values) sumOfSquares += (value - valuesMean) ** 2;
  return Math.sqrt(sumOfSquares / (values.length - 1));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError("median of no values");
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// ── Normalized gain ─────────────────────────────────────────────────────────

/**
 * Hake's (1998) normalized gain for one student: g = (post − pre) / (max − pre),
 * the share of the room above the pre-test that the student gained.
 * Undefined (null) when the pre-test is already at the maximum: there was no
 * room to gain. Can be below −1 when a high scorer drops a lot (it is bounded
 * above by 1 but not below), one reason Marx & Cummings proposed
 * `normalizedChange` below.
 */
export function hakeNormalizedGain(preScore: number, postScore: number, maximumScore: number): number | null {
  assertScoreInRange(preScore, maximumScore, "pre");
  assertScoreInRange(postScore, maximumScore, "post");
  if (preScore === maximumScore) return null;
  return (postScore - preScore) / (maximumScore - preScore);
}

/**
 * Marx & Cummings's (2007) normalized change c: like Hake's g for a gain,
 * (post − pre)/pre for a loss, 0 for no change; null only when the student
 * was at the floor or the ceiling on both tests. Unlike g it stays within
 * [−1, 1] and is defined when the pre-test is at the maximum (a later drop is
 * then a loss, and staying there is no change).
 */
export function normalizedChange(preScore: number, postScore: number, maximumScore: number): number | null {
  assertScoreInRange(preScore, maximumScore, "pre");
  assertScoreInRange(postScore, maximumScore, "post");
  if (preScore === postScore && (preScore === 0 || preScore === maximumScore)) return null;
  if (postScore > preScore) return (postScore - preScore) / (maximumScore - preScore);
  if (postScore < preScore) return (postScore - preScore) / preScore;
  return 0;
}

export interface ClassNormalizedGain {
  /** Hake's ⟨g⟩ from the class averages: (⟨post⟩ − ⟨pre⟩) / (100 − ⟨pre⟩), on percent scores. */
  classAverageGain: number | null;
  /** The mean of the students' own g, leaving out students who started at the maximum. */
  meanOfStudentGains: number | null;
  studentsIncluded: number;
  /** Students with pre = max: their g is undefined, so the mean of student gains leaves them out. */
  studentsAtCeilingExcluded: number;
}

/**
 * The class's normalized gain both ways it is reported in the literature.
 * Scores are converted to percentages of each student's own maximum first,
 * so topics marked out of different totals can share a class average.
 */
export function classNormalizedGain(
  students: readonly { preScore: number; postScore: number; maximumScore: number }[],
): ClassNormalizedGain {
  if (students.length === 0) {
    return { classAverageGain: null, meanOfStudentGains: null, studentsIncluded: 0, studentsAtCeilingExcluded: 0 };
  }
  const prePercents = students.map((student) => (100 * student.preScore) / student.maximumScore);
  const postPercents = students.map((student) => (100 * student.postScore) / student.maximumScore);
  const meanPre = mean(prePercents);
  const meanPost = mean(postPercents);
  const studentGains = students
    .map((student) => hakeNormalizedGain(student.preScore, student.postScore, student.maximumScore))
    .filter((gain): gain is number => gain !== null);
  return {
    classAverageGain: meanPre === 100 ? null : (meanPost - meanPre) / (100 - meanPre),
    meanOfStudentGains: studentGains.length > 0 ? mean(studentGains) : null,
    studentsIncluded: studentGains.length,
    studentsAtCeilingExcluded: students.length - studentGains.length,
  };
}

function assertScoreInRange(score: number, maximumScore: number, label: string): void {
  if (!(maximumScore > 0)) throw new RangeError(`the maximum score must be positive, got ${maximumScore}`);
  if (!(score >= 0 && score <= maximumScore)) throw new RangeError(`${label} score ${score} is outside 0…${maximumScore}`);
}

// ── Paired comparisons ──────────────────────────────────────────────────────

export interface ConfidenceInterval {
  lower: number;
  upper: number;
  /** 0.95 for a 95% interval. */
  confidenceLevel: number;
}

export interface PairedTTestResult {
  pairs: number;
  meanDifference: number;
  standardDeviationOfDifferences: number;
  standardError: number;
  t: number;
  degreesOfFreedom: number;
  /** Two-sided. */
  pValue: number;
  meanDifferenceInterval: ConfidenceInterval;
}

export type StatisticOrReason<Result> = { ok: true; result: Result } | { ok: false; reason: string };

/** The paired t test on the differences (first − second), two-sided. */
export function pairedTTest(differences: readonly number[], confidenceLevel = 0.95): StatisticOrReason<PairedTTestResult> {
  if (differences.length < 2) return { ok: false, reason: "needs at least 2 pairs" };
  const meanDifference = mean(differences);
  const standardDeviationOfDifferences = sampleStandardDeviation(differences);
  if (standardDeviationOfDifferences === 0) return { ok: false, reason: "every difference is the same, so there is no spread to test against" };
  const degreesOfFreedom = differences.length - 1;
  const standardError = standardDeviationOfDifferences / Math.sqrt(differences.length);
  const t = meanDifference / standardError;
  const criticalT = studentTQuantile(1 - (1 - confidenceLevel) / 2, degreesOfFreedom);
  return {
    ok: true,
    result: {
      pairs: differences.length,
      meanDifference,
      standardDeviationOfDifferences,
      standardError,
      t,
      degreesOfFreedom,
      pValue: Math.min(1, 2 * studentTSurvival(Math.abs(t), degreesOfFreedom)),
      meanDifferenceInterval: {
        lower: meanDifference - criticalT * standardError,
        upper: meanDifference + criticalT * standardError,
        confidenceLevel,
      },
    },
  };
}

export interface PairedEffectSize {
  pairs: number;
  /** Cohen's dz = mean difference / SD of the differences. */
  dz: number;
  /**
   * dz times Hedges's small-sample correction J(ν) = Γ(ν/2) / (√(ν/2) Γ((ν−1)/2)),
   * ν = n − 1: dz overstates the effect a little in small samples (by about 4% at n = 20).
   */
  biasCorrectedDz: number;
  /** Exact under normal differences: inverts the noncentral t (Steiger & Fouladi 1997; Cumming & Finch 2001). */
  interval: ConfidenceInterval;
}

/**
 * Cohen's dz for paired differences, with a confidence interval found by
 * inverting the noncentral t distribution: t = dz·√n follows a noncentral t
 * with n − 1 degrees of freedom and noncentrality δ = dz_true·√n, so the
 * interval is the δs for which the observed t sits at the 2.5th and 97.5th
 * percentiles, divided by √n. This is exact when the differences are normal,
 * and it is the method of the MBESS R package's noncentral-t limits; the
 * common symmetric dz ± 1.96·SE approximation drifts from it at pilot sizes.
 */
export function pairedCohensDz(differences: readonly number[], confidenceLevel = 0.95): StatisticOrReason<PairedEffectSize> {
  if (differences.length < 3) return { ok: false, reason: "needs at least 3 pairs for an interval" };
  const standardDeviationOfDifferences = sampleStandardDeviation(differences);
  if (standardDeviationOfDifferences === 0) return { ok: false, reason: "every difference is the same, so dz is undefined" };
  const pairs = differences.length;
  const degreesOfFreedom = pairs - 1;
  const dz = mean(differences) / standardDeviationOfDifferences;
  const observedT = dz * Math.sqrt(pairs);
  const tailProbability = (1 - confidenceLevel) / 2;
  // F(t_obs; ν, δ) falls as δ rises, so the lower δ puts t_obs at the upper percentile.
  const searchHalfWidth = 10 + 2 * Math.abs(observedT);
  const cdfAtObserved = (noncentrality: number): number => noncentralTCdf(observedT, degreesOfFreedom, noncentrality);
  const lowerNoncentrality = solveMonotone(cdfAtObserved, 1 - tailProbability, observedT - searchHalfWidth, observedT + searchHalfWidth, 1e-10);
  const upperNoncentrality = solveMonotone(cdfAtObserved, tailProbability, observedT - searchHalfWidth, observedT + searchHalfWidth, 1e-10);
  return {
    ok: true,
    result: {
      pairs,
      dz,
      biasCorrectedDz: dz * hedgesCorrectionFactor(degreesOfFreedom),
      interval: {
        lower: lowerNoncentrality / Math.sqrt(pairs),
        upper: upperNoncentrality / Math.sqrt(pairs),
        confidenceLevel,
      },
    },
  };
}

/** J(ν) = Γ(ν/2) / (√(ν/2) Γ((ν−1)/2)), the exact small-sample bias correction for a standardized mean. */
export function hedgesCorrectionFactor(degreesOfFreedom: number): number {
  if (degreesOfFreedom <= 1) throw new RangeError("the correction needs more than 1 degree of freedom");
  return Math.exp(logGamma(degreesOfFreedom / 2) - logGamma((degreesOfFreedom - 1) / 2)) / Math.sqrt(degreesOfFreedom / 2);
}

// ── Wilcoxon signed-rank ────────────────────────────────────────────────────

export interface WilcoxonSignedRankResult {
  /** Pairs with a non-zero difference. Zero differences are dropped (Wilcoxon's method, scipy's default). */
  pairsUsed: number;
  zeroDifferencesDropped: number;
  /** The sum of the ranks of the positive differences, with tied |differences| sharing their mean rank. */
  positiveRankSum: number;
  negativeRankSum: number;
  /** "exact": the permutation distribution of the rank sums, ties included; "normal": the normal approximation. */
  method: "exact" | "normal";
  /** Present for the normal approximation: tie- and continuity-corrected z. */
  z: number | null;
  /** Two-sided. */
  pValue: number;
  /** The matched-pairs rank-biserial correlation (W+ − W−)/(W+ + W−) (Kerby 2014): −1…1. */
  rankBiserialCorrelation: number;
}

/** Up to this many non-zero pairs the p-value is exact (as scipy's "auto" uses up to 50). */
export const WILCOXON_EXACT_MAXIMUM_PAIRS = 50;

/**
 * The Wilcoxon signed-rank test on paired differences, two-sided.
 *
 * Exact for up to 50 non-zero pairs, ties included: under the null each
 * difference's sign is a fair coin, so the distribution of W+ is built by
 * counting sign patterns over the actual (mid)ranks. Doubling the ranks
 * makes them integers, which keeps the count exact. (scipy falls back to the
 * normal approximation whenever there are ties, so with ties its p-value can
 * differ a little from this one; without ties the two agree.)
 *
 * Above 50 pairs: the normal approximation with the tie correction to the
 * variance, [n(n+1)(2n+1) − ½Σ t(t²−1)] / 24, and a continuity correction of ½.
 */
export function wilcoxonSignedRankTest(differences: readonly number[]): StatisticOrReason<WilcoxonSignedRankResult> {
  const nonZeroDifferences = differences.filter((difference) => difference !== 0);
  const zeroDifferencesDropped = differences.length - nonZeroDifferences.length;
  const pairsUsed = nonZeroDifferences.length;
  if (pairsUsed === 0) return { ok: false, reason: "every difference is zero" };

  const ranks = averageRanks(nonZeroDifferences.map(Math.abs));
  let positiveRankSum = 0;
  for (let index = 0; index < pairsUsed; index += 1) if (nonZeroDifferences[index] > 0) positiveRankSum += ranks[index];
  const totalRankSum = (pairsUsed * (pairsUsed + 1)) / 2;
  const negativeRankSum = totalRankSum - positiveRankSum;
  const rankBiserialCorrelation = (positiveRankSum - negativeRankSum) / totalRankSum;

  if (pairsUsed <= WILCOXON_EXACT_MAXIMUM_PAIRS) {
    return {
      ok: true,
      result: {
        pairsUsed,
        zeroDifferencesDropped,
        positiveRankSum,
        negativeRankSum,
        method: "exact",
        z: null,
        pValue: exactSignedRankTwoSidedP(ranks, positiveRankSum),
        rankBiserialCorrelation,
      },
    };
  }

  const expectedRankSum = totalRankSum / 2;
  let tieAdjustment = 0;
  for (const tieGroupSize of tieGroupSizes(nonZeroDifferences.map(Math.abs))) tieAdjustment += tieGroupSize * (tieGroupSize * tieGroupSize - 1);
  const variance = (pairsUsed * (pairsUsed + 1) * (2 * pairsUsed + 1) - tieAdjustment / 2) / 24;
  const deviation = positiveRankSum - expectedRankSum;
  const z = (deviation - 0.5 * Math.sign(deviation)) / Math.sqrt(variance);
  return {
    ok: true,
    result: {
      pairsUsed,
      zeroDifferencesDropped,
      positiveRankSum,
      negativeRankSum,
      method: "normal",
      z,
      pValue: Math.min(1, 2 * normalSurvival(Math.abs(z))),
      rankBiserialCorrelation,
    },
  };
}

/** 1-based ranks, ties sharing the mean of the ranks they span. */
export function averageRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((first, second) => first.value - second.value);
  const ranks = new Array<number>(values.length);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) end += 1;
    const sharedRank = (start + end) / 2 + 1;
    for (let position = start; position <= end; position += 1) ranks[order[position].index] = sharedRank;
    start = end + 1;
  }
  return ranks;
}

function tieGroupSizes(values: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.values()].filter((count) => count > 1);
}

function exactSignedRankTwoSidedP(ranks: readonly number[], positiveRankSum: number): number {
  // Midranks are multiples of ½, so doubled ranks are whole numbers and the sums can index an array.
  const doubledRanks = ranks.map((rank) => Math.round(rank * 2));
  const doubledTotal = doubledRanks.reduce((sum, rank) => sum + rank, 0);
  let probabilities = new Float64Array(doubledTotal + 1);
  probabilities[0] = 1;
  let reachable = 0;
  for (const doubledRank of doubledRanks) {
    const next = new Float64Array(doubledTotal + 1);
    for (let sum = 0; sum <= reachable; sum += 1) {
      const probability = probabilities[sum];
      if (probability === 0) continue;
      next[sum] += probability / 2;
      next[sum + doubledRank] += probability / 2;
    }
    reachable += doubledRank;
    probabilities = next;
  }
  const observed = Math.round(positiveRankSum * 2);
  let atMostObserved = 0;
  let atLeastObserved = 0;
  for (let sum = 0; sum <= doubledTotal; sum += 1) {
    if (sum <= observed) atMostObserved += probabilities[sum];
    if (sum >= observed) atLeastObserved += probabilities[sum];
  }
  return Math.min(1, 2 * Math.min(atMostObserved, atLeastObserved));
}

// ── Two independent groups (the crossover's period and carryover checks) ────

export interface TwoSampleTTestResult {
  firstGroupSize: number;
  secondGroupSize: number;
  firstGroupMean: number;
  secondGroupMean: number;
  /** first − second. */
  meanDifference: number;
  standardError: number;
  t: number;
  degreesOfFreedom: number;
  /** Two-sided. */
  pValue: number;
  meanDifferenceInterval: ConfidenceInterval;
  /** "pooled": Student's t with a pooled variance (the textbook crossover analysis); "welch": unequal variances. */
  varianceAssumption: "pooled" | "welch";
}

/** Student's (pooled) or Welch's two-sample t test, two-sided. */
export function twoSampleTTest(
  firstGroup: readonly number[],
  secondGroup: readonly number[],
  varianceAssumption: "pooled" | "welch",
  confidenceLevel = 0.95,
): StatisticOrReason<TwoSampleTTestResult> {
  if (firstGroup.length < 2 || secondGroup.length < 2) return { ok: false, reason: "needs at least 2 values in each group" };
  const firstGroupMean = mean(firstGroup);
  const secondGroupMean = mean(secondGroup);
  const firstVariance = sampleStandardDeviation(firstGroup) ** 2;
  const secondVariance = sampleStandardDeviation(secondGroup) ** 2;
  let standardError: number;
  let degreesOfFreedom: number;
  if (varianceAssumption === "pooled") {
    degreesOfFreedom = firstGroup.length + secondGroup.length - 2;
    const pooledVariance = ((firstGroup.length - 1) * firstVariance + (secondGroup.length - 1) * secondVariance) / degreesOfFreedom;
    standardError = Math.sqrt(pooledVariance * (1 / firstGroup.length + 1 / secondGroup.length));
  } else {
    const firstShare = firstVariance / firstGroup.length;
    const secondShare = secondVariance / secondGroup.length;
    standardError = Math.sqrt(firstShare + secondShare);
    degreesOfFreedom =
      (firstShare + secondShare) ** 2 /
      (firstShare ** 2 / (firstGroup.length - 1) + secondShare ** 2 / (secondGroup.length - 1));
  }
  if (standardError === 0) return { ok: false, reason: "neither group has any spread" };
  const meanDifference = firstGroupMean - secondGroupMean;
  const t = meanDifference / standardError;
  const criticalT = studentTQuantile(1 - (1 - confidenceLevel) / 2, degreesOfFreedom);
  return {
    ok: true,
    result: {
      firstGroupSize: firstGroup.length,
      secondGroupSize: secondGroup.length,
      firstGroupMean,
      secondGroupMean,
      meanDifference,
      standardError,
      t,
      degreesOfFreedom,
      pValue: Math.min(1, 2 * studentTSurvival(Math.abs(t), degreesOfFreedom)),
      meanDifferenceInterval: {
        lower: meanDifference - criticalT * standardError,
        upper: meanDifference + criticalT * standardError,
        confidenceLevel,
      },
      varianceAssumption,
    },
  };
}

/** The two-sided normal critical value for a confidence level (1.959964 for 0.95). */
export function normalCriticalValue(confidenceLevel: number): number {
  return normalQuantile(1 - (1 - confidenceLevel) / 2);
}
