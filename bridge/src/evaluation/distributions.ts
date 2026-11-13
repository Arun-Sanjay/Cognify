// The probability distributions the evaluation statistics need: normal,
// Student's t and noncentral t, built on the log-gamma, incomplete gamma and
// incomplete beta functions.
//
// Why hand-written: the bridge takes no statistics dependency for a course
// report's handful of numbers (plan §10), and these are textbook algorithms
// (Lanczos log-gamma; the Numerical Recipes series and continued fractions
// for the incomplete gamma and beta; Lenth's AS 243 series for the
// noncentral t). Every function is checked against scipy 1.13 in
// test/evaluationDistributions.test.ts, to about 1e-10 or better.

const LANCZOS_G = 7;
const LANCZOS_COEFFICIENTS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** ln Γ(x) for x > 0 (Lanczos, g = 7; relative error about 1e-15). */
export function logGamma(x: number): number {
  if (!(x > 0)) throw new RangeError(`logGamma needs x > 0, got ${x}`);
  if (x < 0.5) {
    // Reflection keeps the approximation in the range where it is accurate.
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const shifted = x - 1;
  let series = LANCZOS_COEFFICIENTS[0];
  for (let index = 1; index < LANCZOS_G + 2; index += 1) series += LANCZOS_COEFFICIENTS[index] / (shifted + index);
  const base = shifted + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(base) - base + Math.log(series);
}

const ITERATION_LIMIT = 10_000;
const RELATIVE_TOLERANCE = 1e-15;
const TINY = 1e-300;

/** The regularized lower incomplete gamma P(a, x), a > 0, x ≥ 0. */
export function regularizedLowerGamma(a: number, x: number): number {
  if (x <= 0) return 0;
  return x < a + 1 ? lowerGammaSeries(a, x) : 1 - upperGammaContinuedFraction(a, x);
}

/** The regularized upper incomplete gamma Q(a, x) = 1 − P(a, x), computed without the cancellation. */
export function regularizedUpperGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  return x < a + 1 ? 1 - lowerGammaSeries(a, x) : upperGammaContinuedFraction(a, x);
}

function lowerGammaSeries(a: number, x: number): number {
  let term = 1 / a;
  let sum = term;
  for (let iteration = 1; iteration < ITERATION_LIMIT; iteration += 1) {
    term *= x / (a + iteration);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * RELATIVE_TOLERANCE) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function upperGammaContinuedFraction(a: number, x: number): number {
  // Modified Lentz evaluation of the continued fraction for Q(a, x).
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let fraction = d;
  for (let iteration = 1; iteration < ITERATION_LIMIT; iteration += 1) {
    const an = -iteration * (iteration - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const delta = d * c;
    fraction *= delta;
    if (Math.abs(delta - 1) < RELATIVE_TOLERANCE) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * fraction;
}

/** erfc(x), accurate in the tails (no 1 − erf cancellation). */
export function complementaryErrorFunction(x: number): number {
  return x >= 0 ? regularizedUpperGamma(0.5, x * x) : 1 + regularizedLowerGamma(0.5, x * x);
}

/** Φ(x), the standard normal CDF. */
export function normalCdf(x: number): number {
  return 0.5 * complementaryErrorFunction(-x / Math.SQRT2);
}

/** 1 − Φ(x), accurate for large x. */
export function normalSurvival(x: number): number {
  return 0.5 * complementaryErrorFunction(x / Math.SQRT2);
}

// Acklam's rational approximation (relative error about 1e-9), then two
// Halley steps against the accurate CDF above, which bring it to full
// double precision.
const ACKLAM_A = [-39.69683028665376, 220.9460984245205, -275.928510446969, 138.357751867269, -30.66479806614716, 2.506628277459239];
const ACKLAM_B = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
const ACKLAM_C = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
const ACKLAM_D = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
const ACKLAM_LOWER_REGION = 0.02425;

/** Φ⁻¹(p), the standard normal quantile, for 0 < p < 1. */
export function normalQuantile(probability: number): number {
  if (!(probability > 0 && probability < 1)) {
    if (probability === 0) return -Infinity;
    if (probability === 1) return Infinity;
    throw new RangeError(`normalQuantile needs 0 < p < 1, got ${probability}`);
  }
  let x: number;
  if (probability < ACKLAM_LOWER_REGION) {
    const q = Math.sqrt(-2 * Math.log(probability));
    x = acklamTail(q);
  } else if (probability > 1 - ACKLAM_LOWER_REGION) {
    const q = Math.sqrt(-2 * Math.log(1 - probability));
    x = -acklamTail(q);
  } else {
    const q = probability - 0.5;
    const r = q * q;
    x =
      ((((((ACKLAM_A[0] * r + ACKLAM_A[1]) * r + ACKLAM_A[2]) * r + ACKLAM_A[3]) * r + ACKLAM_A[4]) * r + ACKLAM_A[5]) * q) /
      (((((ACKLAM_B[0] * r + ACKLAM_B[1]) * r + ACKLAM_B[2]) * r + ACKLAM_B[3]) * r + ACKLAM_B[4]) * r + 1);
  }
  for (let step = 0; step < 2; step += 1) {
    // Work in the tail nearer to x, so the residual is never a tiny difference of two numbers near 1.
    const residual = x < 0 ? normalCdf(x) - probability : 1 - probability - normalSurvival(x);
    const u = residual * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
    x -= u / (1 + (x * u) / 2);
  }
  return x;
}

function acklamTail(q: number): number {
  return (
    (((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q + ACKLAM_C[3]) * q + ACKLAM_C[4]) * q + ACKLAM_C[5]) /
    ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) * q + 1)
  );
}

/** The regularized incomplete beta I_x(a, b), a, b > 0, 0 ≤ x ≤ 1. */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const logFront = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x);
  // The continued fraction converges fast only on this side of the mean; use symmetry otherwise.
  if (x < (a + 1) / (a + b + 2)) return (Math.exp(logFront) * betaContinuedFraction(x, a, b)) / a;
  return 1 - (Math.exp(logFront) * betaContinuedFraction(1 - x, b, a)) / b;
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let fraction = d;
  for (let m = 1; m < ITERATION_LIMIT; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    fraction *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const delta = d * c;
    fraction *= delta;
    if (Math.abs(delta - 1) < RELATIVE_TOLERANCE) break;
  }
  return fraction;
}

/** P(T ≤ t) for Student's t with `degreesOfFreedom` > 0. */
export function studentTCdf(t: number, degreesOfFreedom: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  const tailProbability = 0.5 * regularizedIncompleteBeta(degreesOfFreedom / (degreesOfFreedom + t * t), degreesOfFreedom / 2, 0.5);
  return t > 0 ? 1 - tailProbability : tailProbability;
}

/** P(T > t), accurate in the upper tail. */
export function studentTSurvival(t: number, degreesOfFreedom: number): number {
  return studentTCdf(-t, degreesOfFreedom);
}

/** The t quantile: the t with P(T ≤ t) = probability. */
export function studentTQuantile(probability: number, degreesOfFreedom: number): number {
  if (!(probability > 0 && probability < 1)) throw new RangeError(`studentTQuantile needs 0 < p < 1, got ${probability}`);
  if (probability === 0.5) return 0;
  // Solve in the lower tail and mirror, so the target is never 1 − tiny.
  const lowerTailProbability = Math.min(probability, 1 - probability);
  const sign = probability < 0.5 ? 1 : -1;
  const logTarget = Math.log(lowerTailProbability);
  // The t is heavier-tailed than the normal, so the normal quantile is above (closer to 0 than) the answer.
  let upper = Math.min(normalQuantile(lowerTailProbability), -1e-12);
  let lower = upper * 2;
  while (studentTCdf(lower, degreesOfFreedom) > lowerTailProbability) lower *= 2;
  // Bisection on log P keeps relative precision even far out in the tail.
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (lower + upper) / 2;
    if (Math.log(studentTCdf(middle, degreesOfFreedom)) > logTarget) upper = middle;
    else lower = middle;
    if (upper - lower <= 1e-15 * Math.max(1, Math.abs(middle))) break;
  }
  return sign * ((lower + upper) / 2);
}

/**
 * P(T' ≤ t) for the noncentral t with `degreesOfFreedom` and noncentrality
 * δ. Lenth's (1989, AS 243) series: for t ≥ 0,
 *   F = Φ(−δ) + ½ Σⱼ [pⱼ I_x(j + ½, ν/2) + qⱼ I_x(j + 1, ν/2)],  x = t²/(t² + ν),
 * with Poisson weights pⱼ = e^(−δ²/2)(δ²/2)ʲ/j! and qⱼ = δ e^(−δ²/2)(δ²/2)ʲ/(√2 Γ(j + 3/2)),
 * kept in log space so large δ never underflows. For t < 0, F(t; ν, δ) = 1 − F(−t; ν, −δ).
 */
export function noncentralTCdf(t: number, degreesOfFreedom: number, noncentrality: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  if (noncentrality === 0) return studentTCdf(t, degreesOfFreedom);
  if (t < 0) return 1 - noncentralTCdfForNonNegativeT(-t, degreesOfFreedom, -noncentrality);
  return noncentralTCdfForNonNegativeT(t, degreesOfFreedom, noncentrality);
}

function noncentralTCdfForNonNegativeT(t: number, degreesOfFreedom: number, noncentrality: number): number {
  const base = normalCdf(-noncentrality);
  if (t === 0) return base;
  const x = (t * t) / (t * t + degreesOfFreedom);
  const halfDeltaSquared = (noncentrality * noncentrality) / 2;
  const logHalfDeltaSquared = Math.log(halfDeltaSquared);
  const deltaSign = Math.sign(noncentrality);
  const logAbsDelta = Math.log(Math.abs(noncentrality));
  // Every term is a "p part" and a "q part", each ≥ 0 (the q part's sign is δ's).
  const termParts = (j: number): { pPart: number; qPart: number } => {
    const logPoissonWeight = -halfDeltaSquared + j * logHalfDeltaSquared - logGamma(j + 1);
    const logQWeight = logAbsDelta - halfDeltaSquared + j * logHalfDeltaSquared - 0.5 * Math.LN2 - logGamma(j + 1.5);
    return {
      pPart: Math.exp(logPoissonWeight) * regularizedIncompleteBeta(x, j + 0.5, degreesOfFreedom / 2),
      qPart: Math.exp(logQWeight) * regularizedIncompleteBeta(x, j + 1, degreesOfFreedom / 2),
    };
  };
  // Below the Poisson mode the terms can grow as j falls (when x is small), so sum all of them;
  // there are only about δ²/2. Above the mode both the weights and I_x fall with j, so the first
  // negligible term means every later one is too.
  const mode = Math.floor(halfDeltaSquared);
  let sum = 0;
  for (let j = 0; j < mode + ITERATION_LIMIT; j += 1) {
    const { pPart, qPart } = termParts(j);
    sum += pPart + deltaSign * qPart;
    if (j > mode && pPart + qPart < 1e-17) break;
  }
  return Math.min(1, Math.max(0, base + sum / 2));
}

/** Finds x in [lower, upper] with f(x) = target for a monotone f, by bisection (f may increase or decrease). */
export function solveMonotone(
  monotoneFunction: (x: number) => number,
  target: number,
  lower: number,
  upper: number,
  tolerance = 1e-12,
): number {
  let low = lower;
  let high = upper;
  const increasing = monotoneFunction(high) > monotoneFunction(low);
  for (let iteration = 0; iteration < 300 && high - low > tolerance; iteration += 1) {
    const middle = (low + high) / 2;
    const value = monotoneFunction(middle);
    if (value < target === increasing) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}
