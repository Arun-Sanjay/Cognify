// How well probabilities predict right/wrong answers (plan §10): AUROC with
// ties and its confidence interval (DeLong, or a seeded bootstrap that can
// resample whole students), log loss, the Brier score, a reliability table
// with the expected calibration error, and the "global average" baseline
// every next-answer model has to beat.
//
// Used for two things: placement validity (the held-out question in each
// placement test, plan §6.2 step 6) and next-answer prediction (the learner
// model's pPredBefore on every graded answer). learnerEvidence.ts reads the
// exported evidence into the plain arrays these functions take.

import { normalCriticalValue, averageRanks, type ConfidenceInterval } from "./stats.js";
import { normalSurvival } from "./distributions.js";
import { randomIndex, seededRandom } from "./seededRandom.js";

// ── AUROC ───────────────────────────────────────────────────────────────────

/**
 * The area under the ROC curve: the chance a random right answer got a
 * higher predicted probability than a random wrong one, ties counting ½
 * (the Mann–Whitney U statistic over m·n). Null when there are no right or
 * no wrong answers, because then nothing can be ranked.
 */
export function areaUnderRocCurve(scores: readonly number[], outcomes: readonly boolean[]): number | null {
  assertSameLength(scores, outcomes);
  const positiveCount = outcomes.filter(Boolean).length;
  const negativeCount = outcomes.length - positiveCount;
  if (positiveCount === 0 || negativeCount === 0) return null;
  const ranks = averageRanks(scores);
  let positiveRankSum = 0;
  for (let index = 0; index < scores.length; index += 1) if (outcomes[index]) positiveRankSum += ranks[index];
  return (positiveRankSum - (positiveCount * (positiveCount + 1)) / 2) / (positiveCount * negativeCount);
}

export interface DeLongAuroc {
  auroc: number;
  standardError: number;
  /** AUROC ± z·SE, clipped to [0, 1] (as pROC reports it). */
  interval: ConfidenceInterval;
  positiveCount: number;
  negativeCount: number;
}

/**
 * AUROC with DeLong, DeLong & Clarke-Pearson's (1988) variance, computed with
 * Sun & Xu's (2014) midrank shortcut. It treats every answer as independent;
 * when one student contributes many answers, prefer the student-level
 * bootstrap (`clusterBootstrapInterval`), which is wider and more honest.
 */
export function deLongAuroc(scores: readonly number[], outcomes: readonly boolean[], confidenceLevel = 0.95): DeLongAuroc | null {
  const components = deLongStructuralComponents([scores], outcomes);
  if (!components) return null;
  const { positiveComponents, negativeComponents } = components;
  const positiveCount = positiveComponents[0].length;
  const negativeCount = negativeComponents[0].length;
  const auroc = meanOf(positiveComponents[0]);
  // A single positive or negative leaves that component with no spread to estimate.
  const variance =
    sampleCovariance(positiveComponents[0], positiveComponents[0]) / positiveCount +
    sampleCovariance(negativeComponents[0], negativeComponents[0]) / negativeCount;
  const standardError = Math.sqrt(Math.max(0, variance));
  const critical = normalCriticalValue(confidenceLevel);
  return {
    auroc,
    standardError,
    interval: {
      lower: Math.max(0, auroc - critical * standardError),
      upper: Math.min(1, auroc + critical * standardError),
      confidenceLevel,
    },
    positiveCount,
    negativeCount,
  };
}

export interface DeLongComparison {
  firstAuroc: number;
  secondAuroc: number;
  /** first − second. */
  difference: number;
  standardError: number;
  z: number;
  /** Two-sided. */
  pValue: number;
  differenceInterval: ConfidenceInterval;
}

/**
 * DeLong's test for two correlated AUROCs on the same answers (the learner
 * model against the baseline): the variance of the difference uses the
 * covariance of the two models' structural components.
 */
export function deLongComparison(
  firstScores: readonly number[],
  secondScores: readonly number[],
  outcomes: readonly boolean[],
  confidenceLevel = 0.95,
): DeLongComparison | null {
  const components = deLongStructuralComponents([firstScores, secondScores], outcomes);
  if (!components) return null;
  const { positiveComponents, negativeComponents } = components;
  const positiveCount = positiveComponents[0].length;
  const negativeCount = negativeComponents[0].length;
  const firstAuroc = meanOf(positiveComponents[0]);
  const secondAuroc = meanOf(positiveComponents[1]);
  const covarianceTerm = (componentsByModel: number[][], count: number): number =>
    (sampleCovariance(componentsByModel[0], componentsByModel[0]) +
      sampleCovariance(componentsByModel[1], componentsByModel[1]) -
      2 * sampleCovariance(componentsByModel[0], componentsByModel[1])) /
    count;
  const variance = covarianceTerm(positiveComponents, positiveCount) + covarianceTerm(negativeComponents, negativeCount);
  const standardError = Math.sqrt(Math.max(0, variance));
  const difference = firstAuroc - secondAuroc;
  const z = standardError > 0 ? difference / standardError : difference === 0 ? 0 : Math.sign(difference) * Infinity;
  const critical = normalCriticalValue(confidenceLevel);
  return {
    firstAuroc,
    secondAuroc,
    difference,
    standardError,
    z,
    pValue: Math.min(1, 2 * normalSurvival(Math.abs(z))),
    differenceInterval: { lower: difference - critical * standardError, upper: difference + critical * standardError, confidenceLevel },
  };
}

/**
 * DeLong's structural components for each model: for each right answer, the
 * share of wrong answers it outranks (V10); for each wrong answer, the share
 * of right answers that outrank it (V01). Ties count ½. From midranks:
 * V10ᵢ = (rank among all − rank among positives) / n, and
 * V01ⱼ = 1 − (rank among all − rank among negatives) / m.
 */
function deLongStructuralComponents(
  scoresByModel: readonly (readonly number[])[],
  outcomes: readonly boolean[],
): { positiveComponents: number[][]; negativeComponents: number[][] } | null {
  for (const scores of scoresByModel) assertSameLength(scores, outcomes);
  const positiveIndexes: number[] = [];
  const negativeIndexes: number[] = [];
  outcomes.forEach((outcome, index) => (outcome ? positiveIndexes : negativeIndexes).push(index));
  const positiveCount = positiveIndexes.length;
  const negativeCount = negativeIndexes.length;
  if (positiveCount === 0 || negativeCount === 0) return null;
  const positiveComponents: number[][] = [];
  const negativeComponents: number[][] = [];
  for (const scores of scoresByModel) {
    const ranksAmongAll = averageRanks(scores);
    const ranksAmongPositives = averageRanks(positiveIndexes.map((index) => scores[index]));
    const ranksAmongNegatives = averageRanks(negativeIndexes.map((index) => scores[index]));
    positiveComponents.push(positiveIndexes.map((index, position) => (ranksAmongAll[index] - ranksAmongPositives[position]) / negativeCount));
    negativeComponents.push(negativeIndexes.map((index, position) => 1 - (ranksAmongAll[index] - ranksAmongNegatives[position]) / positiveCount));
  }
  return { positiveComponents, negativeComponents };
}

function sampleCovariance(first: readonly number[], second: readonly number[]): number {
  if (first.length < 2) return 0;
  const firstMean = meanOf(first);
  const secondMean = meanOf(second);
  let sum = 0;
  for (let index = 0; index < first.length; index += 1) sum += (first[index] - firstMean) * (second[index] - secondMean);
  return sum / (first.length - 1);
}

// ── Bootstrap ───────────────────────────────────────────────────────────────

export interface BootstrapOptions {
  resamples?: number;
  seed?: number;
  confidenceLevel?: number;
}

export interface BootstrapInterval {
  /** The statistic on the original data. */
  estimate: number | null;
  /** Percentile interval; null when too few resamples gave a value. */
  interval: ConfidenceInterval | null;
  resamplesUsed: number;
  /** Resamples where the statistic was undefined (say, no wrong answers drawn); left out of the interval. */
  resamplesSkipped: number;
  seed: number;
}

export const DEFAULT_BOOTSTRAP_RESAMPLES = 2000;
export const DEFAULT_BOOTSTRAP_SEED = 20261113;

/**
 * A percentile bootstrap that resamples whole clusters (students) with
 * replacement, so a student who answered 40 questions counts as one draw,
 * not 40 independent ones. Pass one-item clusters for an ordinary bootstrap.
 * Seeded: the same data and seed always give the same interval.
 */
export function clusterBootstrapInterval<Item>(
  clusters: readonly (readonly Item[])[],
  statistic: (items: readonly Item[]) => number | null,
  options: BootstrapOptions = {},
): BootstrapInterval {
  const resamples = options.resamples ?? DEFAULT_BOOTSTRAP_RESAMPLES;
  const seed = options.seed ?? DEFAULT_BOOTSTRAP_SEED;
  const confidenceLevel = options.confidenceLevel ?? 0.95;
  const random = seededRandom(seed);
  const estimate = statistic(clusters.flat());
  const values: number[] = [];
  let resamplesSkipped = 0;
  for (let resample = 0; resample < resamples; resample += 1) {
    const items: Item[] = [];
    for (let draw = 0; draw < clusters.length; draw += 1) items.push(...clusters[randomIndex(random, clusters.length)]);
    const value = statistic(items);
    if (value === null || !Number.isFinite(value)) resamplesSkipped += 1;
    else values.push(value);
  }
  // Fewer than half the resamples usable means the interval would describe a different population.
  if (values.length < Math.max(2, resamples / 2)) return { estimate, interval: null, resamplesUsed: values.length, resamplesSkipped, seed };
  values.sort((first, second) => first - second);
  const tail = (1 - confidenceLevel) / 2;
  return {
    estimate,
    interval: { lower: quantileOfSorted(values, tail), upper: quantileOfSorted(values, 1 - tail), confidenceLevel },
    resamplesUsed: values.length,
    resamplesSkipped,
    seed,
  };
}

/** The p-quantile of sorted values with linear interpolation (numpy's default, "type 7"). */
export function quantileOfSorted(sortedValues: readonly number[], probability: number): number {
  const position = probability * (sortedValues.length - 1);
  const below = Math.floor(position);
  const above = Math.min(sortedValues.length - 1, below + 1);
  return sortedValues[below] + (position - below) * (sortedValues[above] - sortedValues[below]);
}

// ── Probability scores ──────────────────────────────────────────────────────

/** Predictions are clipped this far from 0 and 1 so one confident miss can't make the loss infinite (scikit-learn's default). */
export const LOG_LOSS_CLIP = 1e-15;

/** Mean binary cross-entropy in nats: −mean[y·ln p + (1 − y)·ln(1 − p)]. Lower is better; 0.693 is a coin flip. */
export function logLoss(predictions: readonly number[], outcomes: readonly boolean[]): number | null {
  assertSameLength(predictions, outcomes);
  assertProbabilities(predictions);
  if (predictions.length === 0) return null;
  let sum = 0;
  for (let index = 0; index < predictions.length; index += 1) {
    const clipped = Math.min(1 - LOG_LOSS_CLIP, Math.max(LOG_LOSS_CLIP, predictions[index]));
    sum -= outcomes[index] ? Math.log(clipped) : Math.log1p(-clipped);
  }
  return sum / predictions.length;
}

/** Mean squared error of the probabilities: mean[(p − y)²]. Lower is better; 0.25 is always saying 0.5. */
export function brierScore(predictions: readonly number[], outcomes: readonly boolean[]): number | null {
  assertSameLength(predictions, outcomes);
  assertProbabilities(predictions);
  if (predictions.length === 0) return null;
  let sum = 0;
  for (let index = 0; index < predictions.length; index += 1) sum += (predictions[index] - (outcomes[index] ? 1 : 0)) ** 2;
  return sum / predictions.length;
}

// ── Calibration ─────────────────────────────────────────────────────────────

export interface CalibrationBin {
  /** Inclusive lower edge. */
  lowerEdge: number;
  /** Exclusive upper edge (inclusive for the last bin, so p = 1 has a home). */
  upperEdge: number;
  answers: number;
  meanPrediction: number;
  observedCorrectRate: number;
  /** Wilson score interval for the observed rate: honest for small bins and rates near 0 or 1. */
  observedRateInterval: ConfidenceInterval;
}

export interface CalibrationTable {
  strategy: "uniform" | "quantile";
  /** Non-empty bins only, lowest first. */
  bins: CalibrationBin[];
  /** Σ (bin answers / all answers) · |observed − predicted|: the average miscalibration, weighted by use. */
  expectedCalibrationError: number;
  /** The largest |observed − predicted| over the non-empty bins. */
  maximumCalibrationError: number;
  answers: number;
}

/**
 * A reliability table: answers grouped by predicted probability, each bin's
 * mean prediction set against how often those answers were actually right.
 * "uniform" bins are equal-width ([0, 0.1), [0.1, 0.2), …); "quantile" bins
 * hold about the same number of answers each, which keeps every row
 * readable when predictions bunch up.
 */
export function calibrationTable(
  predictions: readonly number[],
  outcomes: readonly boolean[],
  binCount = 10,
  strategy: "uniform" | "quantile" = "uniform",
  confidenceLevel = 0.95,
): CalibrationTable | null {
  assertSameLength(predictions, outcomes);
  assertProbabilities(predictions);
  if (predictions.length === 0) return null;
  if (!(Number.isInteger(binCount) && binCount >= 1)) throw new RangeError(`binCount must be a whole number ≥ 1, got ${binCount}`);

  const groups: { lowerEdge: number; upperEdge: number; indexes: number[] }[] = [];
  if (strategy === "uniform") {
    for (let bin = 0; bin < binCount; bin += 1) groups.push({ lowerEdge: bin / binCount, upperEdge: (bin + 1) / binCount, indexes: [] });
    predictions.forEach((prediction, index) => groups[Math.min(binCount - 1, Math.floor(prediction * binCount))].indexes.push(index));
  } else {
    const order = predictions.map((_, index) => index).sort((first, second) => predictions[first] - predictions[second]);
    for (let bin = 0; bin < binCount; bin += 1) {
      const indexes = order.slice(Math.round((bin * order.length) / binCount), Math.round(((bin + 1) * order.length) / binCount));
      if (indexes.length === 0) continue;
      groups.push({ lowerEdge: predictions[indexes[0]], upperEdge: predictions[indexes[indexes.length - 1]], indexes });
    }
  }

  const critical = normalCriticalValue(confidenceLevel);
  const bins: CalibrationBin[] = [];
  let expectedCalibrationError = 0;
  let maximumCalibrationError = 0;
  for (const group of groups) {
    if (group.indexes.length === 0) continue;
    const meanPrediction = meanOf(group.indexes.map((index) => predictions[index]));
    const correctCount = group.indexes.filter((index) => outcomes[index]).length;
    const observedCorrectRate = correctCount / group.indexes.length;
    const gap = Math.abs(observedCorrectRate - meanPrediction);
    expectedCalibrationError += (group.indexes.length / predictions.length) * gap;
    maximumCalibrationError = Math.max(maximumCalibrationError, gap);
    bins.push({
      lowerEdge: group.lowerEdge,
      upperEdge: group.upperEdge,
      answers: group.indexes.length,
      meanPrediction,
      observedCorrectRate,
      observedRateInterval: { ...wilsonInterval(correctCount, group.indexes.length, critical), confidenceLevel },
    });
  }
  return { strategy, bins, expectedCalibrationError, maximumCalibrationError, answers: predictions.length };
}

/** Wilson's score interval for a proportion. */
export function wilsonInterval(successes: number, trials: number, criticalValue: number): { lower: number; upper: number } {
  if (trials === 0) return { lower: 0, upper: 1 };
  const proportion = successes / trials;
  const criticalSquared = criticalValue * criticalValue;
  const denominator = 1 + criticalSquared / trials;
  const centre = (proportion + criticalSquared / (2 * trials)) / denominator;
  const halfWidth = (criticalValue * Math.sqrt((proportion * (1 - proportion)) / trials + criticalSquared / (4 * trials * trials))) / denominator;
  return { lower: Math.max(0, centre - halfWidth), upper: Math.min(1, centre + halfWidth) };
}

// ── Baseline ────────────────────────────────────────────────────────────────

/**
 * The "global average" baseline for next-answer prediction: before each
 * answer, predict the share of all earlier answers (by anyone) that were
 * right, smoothed towards ½ (Laplace's rule with one imagined right and one
 * imagined wrong answer). It only ever uses the past, as the learner model's
 * pPredBefore does, so the comparison is fair. Answers must be in time order.
 */
export function globalAverageBaseline(outcomesInTimeOrder: readonly boolean[], priorCorrect = 1, priorAnswers = 2): number[] {
  if (!(priorAnswers > 0 && priorCorrect >= 0 && priorCorrect <= priorAnswers)) {
    throw new RangeError("the prior needs priorAnswers > 0 and 0 ≤ priorCorrect ≤ priorAnswers");
  }
  const predictions: number[] = [];
  let correctSoFar = 0;
  outcomesInTimeOrder.forEach((outcome, index) => {
    predictions.push((priorCorrect + correctSoFar) / (priorAnswers + index));
    if (outcome) correctSoFar += 1;
  });
  return predictions;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function meanOf(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function assertSameLength(first: readonly unknown[], second: readonly unknown[]): void {
  if (first.length !== second.length) throw new RangeError(`expected the same number of predictions and outcomes, got ${first.length} and ${second.length}`);
}

function assertProbabilities(predictions: readonly number[]): void {
  for (const prediction of predictions) {
    if (!(prediction >= 0 && prediction <= 1)) throw new RangeError(`a predicted probability must be in [0, 1], got ${prediction}`);
  }
}
