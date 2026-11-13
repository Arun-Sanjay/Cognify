// Numeric calculus used to check answers independently of Compute Engine's symbolic rules:
// adaptive Simpson quadrature, one-sided limits, finite-difference derivatives and a real
// root scan. Every function takes a plain (x) => number that returns NaN off its domain.

export type UnivariateFunction = (x: number) => number;

export interface QuadratureResult {
  value: number;
  /** False when some panel didn't settle within the depth limit or the integrand was undefined inside. */
  converged: boolean;
  /** A point inside the interval where the integrand was undefined, if any. */
  undefinedAt?: number;
}

/**
 * ∫_lower^upper f(x) dx by adaptive Simpson. Infinite limits are mapped onto a finite
 * interval (x = a + t/(1−t)); an integrand undefined exactly at a finite endpoint is
 * evaluated just inside it, so integrable endpoint behaviour like sin x / x at 0 works.
 */
export function integrateAdaptiveSimpson(
  integrand: UnivariateFunction,
  lower: number,
  upper: number,
  absoluteTolerance = 1e-11,
): QuadratureResult {
  if (lower === upper) return { value: 0, converged: true };
  if (lower > upper) {
    const flipped = integrateAdaptiveSimpson(integrand, upper, lower, absoluteTolerance);
    return { ...flipped, value: -flipped.value };
  }
  if (lower === -Infinity && upper === Infinity) {
    const left = integrateAdaptiveSimpson(integrand, -Infinity, 0, absoluteTolerance / 2);
    const right = integrateAdaptiveSimpson(integrand, 0, Infinity, absoluteTolerance / 2);
    return {
      value: left.value + right.value,
      converged: left.converged && right.converged,
      undefinedAt: left.undefinedAt ?? right.undefinedAt,
    };
  }
  if (upper === Infinity) {
    const mapped = (t: number) => integrand(lower + t / (1 - t)) / ((1 - t) * (1 - t));
    return mapQuadrature(integrateFinite(mapped, 0, 1, absoluteTolerance), (t) => lower + t / (1 - t));
  }
  if (lower === -Infinity) {
    const mapped = (t: number) => integrand(upper - t / (1 - t)) / ((1 - t) * (1 - t));
    return mapQuadrature(integrateFinite(mapped, 0, 1, absoluteTolerance), (t) => upper - t / (1 - t));
  }
  return integrateFinite(integrand, lower, upper, absoluteTolerance);
}

function mapQuadrature(result: QuadratureResult, toOriginal: (t: number) => number): QuadratureResult {
  return result.undefinedAt === undefined ? result : { ...result, undefinedAt: toOriginal(result.undefinedAt) };
}

const initialPanels = 16; // oscillating integrands (e^{−st} sin 5t) need a start finer than one panel
const maximumDepth = 32;
// A smooth integrand needs a few thousand evaluations; one that never settles (sin x / x
// out to ∞) would otherwise take seconds before giving up.
const evaluationBudget = 200_000;

class QuadratureBudgetExceeded extends Error {}

function integrateFinite(integrand: UnivariateFunction, lower: number, upper: number, absoluteTolerance: number): QuadratureResult {
  const width = upper - lower;
  const nudge = width * 1e-10;
  let undefinedAt: number | undefined;
  let evaluations = 0;
  const evaluate = (x: number): number => {
    evaluations += 1;
    if (evaluations > evaluationBudget) throw new QuadratureBudgetExceeded();
    let value = integrand(x);
    if (!Number.isFinite(value) && (x === lower || x === upper)) value = integrand(x === lower ? x + nudge : x - nudge);
    if (!Number.isFinite(value)) {
      undefinedAt ??= x;
      return 0;
    }
    return value;
  };
  let total = 0;
  let converged = true;
  try {
    for (let panel = 0; panel < initialPanels; panel += 1) {
      const a = lower + (width * panel) / initialPanels;
      const b = panel === initialPanels - 1 ? upper : lower + (width * (panel + 1)) / initialPanels;
      const fa = evaluate(a);
      const fb = evaluate(b);
      const middle = (a + b) / 2;
      const fm = evaluate(middle);
      const whole = ((b - a) / 6) * (fa + 4 * fm + fb);
      const result = simpsonStep(evaluate, a, b, fa, fm, fb, whole, absoluteTolerance / initialPanels, maximumDepth);
      total += result.value;
      converged &&= result.converged;
    }
  } catch (error) {
    if (!(error instanceof QuadratureBudgetExceeded)) throw error;
    return { value: Number.NaN, converged: false, undefinedAt };
  }
  if (undefinedAt !== undefined) return { value: Number.NaN, converged: false, undefinedAt };
  return { value: total, converged };
}

function simpsonStep(
  evaluate: UnivariateFunction,
  a: number,
  b: number,
  fa: number,
  fm: number,
  fb: number,
  whole: number,
  tolerance: number,
  depthLeft: number,
): { value: number; converged: boolean } {
  const middle = (a + b) / 2;
  const leftMiddle = (a + middle) / 2;
  const rightMiddle = (middle + b) / 2;
  const flm = evaluate(leftMiddle);
  const frm = evaluate(rightMiddle);
  const left = ((middle - a) / 6) * (fa + 4 * flm + fm);
  const right = ((b - middle) / 6) * (fm + 4 * frm + fb);
  const difference = left + right - whole;
  if (Math.abs(difference) <= 15 * tolerance) return { value: left + right + difference / 15, converged: true };
  if (depthLeft <= 0) return { value: left + right + difference / 15, converged: false };
  const leftResult = simpsonStep(evaluate, a, middle, fa, flm, fm, left, tolerance / 2, depthLeft - 1);
  const rightResult = simpsonStep(evaluate, middle, b, fm, frm, fb, right, tolerance / 2, depthLeft - 1);
  return { value: leftResult.value + rightResult.value, converged: leftResult.converged && rightResult.converged };
}

export type LimitEstimate =
  | { kind: "finite"; value: number }
  | { kind: "positive-infinity" }
  | { kind: "negative-infinity" }
  | { kind: "none"; reason: string };

export type LimitSide = "left" | "right";

/**
 * Estimates lim f(x) as x → point from one side (for ±∞, from the only side there is).
 * Evaluates f ever closer (h = 10^−1 … 10^−14, or x = 10^1 … 10^14 towards infinity) and
 * picks the stretch where consecutive values agree best, before rounding error takes over:
 * (1 − cos x)/x² is exact to 8 digits at h = 10⁻⁴ and pure noise at h = 10⁻⁸.
 * Growth with non-shrinking steps (1/x², ln x) is read as ±∞. `integerSteps` evaluates at
 * whole numbers (a sequence a_n as n → ∞).
 */
export function estimateLimit(
  f: UnivariateFunction,
  point: number,
  side: LimitSide,
  integerSteps = false,
): LimitEstimate {
  const values: number[] = [];
  for (let step = 0; step <= 26; step += 1) {
    const exponent = 1 + step / 2;
    let x: number;
    if (point === Infinity) x = 10 ** exponent;
    else if (point === -Infinity) x = -(10 ** exponent);
    else {
      const offset = 10 ** -exponent * Math.max(1, Math.abs(point));
      x = side === "right" ? point + offset : point - offset;
      if (x === point) break;
    }
    if (integerSteps) x = Math.round(x);
    const value = f(x);
    if (Number.isFinite(value)) values.push(value);
    else if (Math.abs(value) === Infinity) values.push(value);
  }
  if (values.length < 4) return { kind: "none", reason: "the expression is undefined near the point" };

  const infinity = detectDivergence(values);
  if (infinity) return infinity;
  const finiteValues = beforeRoundingNoise(values.filter(Number.isFinite));

  let best: { estimate: number; lastStep: number } | undefined;
  for (let index = 2; index < finiteValues.length; index += 1) {
    const [v0, v1, v2] = [finiteValues[index - 2], finiteValues[index - 1], finiteValues[index]];
    const firstStep = v1 - v0;
    const secondStep = v2 - v1;
    const scale = Math.max(1, Math.abs(v2));
    if (Math.abs(secondStep) > 1e-4 * scale || Math.abs(firstStep) > 1e-2 * scale) continue;
    // Aitken's Δ² extrapolation: exact for steps shrinking geometrically (√x → 0 at h^½).
    const curvature = secondStep - firstStep;
    const shrinking = Math.abs(secondStep) < Math.abs(firstStep) && Math.sign(secondStep) === Math.sign(firstStep);
    const estimate = shrinking && Math.abs(curvature) > 1e-300 ? v2 - (secondStep * secondStep) / curvature : v2;
    if (!best || Math.abs(secondStep) < best.lastStep) best = { estimate, lastStep: Math.abs(secondStep) };
  }
  if (!best) return { kind: "none", reason: "the values don't settle (it oscillates or grows without a pattern)" };
  return { kind: "finite", value: best.estimate };
}

// Once the values have started to settle, a step that suddenly grows means rounding error
// has taken over (1 − cos h is computed from two nearly equal numbers); everything from
// there on is noise, including plateaus of repeated values, and is dropped.
function beforeRoundingNoise(values: number[]): number[] {
  let smallestStep = Infinity;
  for (let index = 1; index < values.length; index += 1) {
    const step = Math.abs(values[index] - values[index - 1]);
    const scale = Math.max(1, Math.abs(values[index]));
    if (smallestStep < Infinity && step > 4 * smallestStep + 1e-15 * scale) return values.slice(0, index);
    if (step < 1e-2 * scale) smallestStep = Math.min(smallestStep, step);
  }
  return values;
}

function detectDivergence(values: number[]): LimitEstimate | undefined {
  const tail = values.slice(-8);
  if (tail.some((value) => value === Infinity) && tail.every((value) => value > 0)) return { kind: "positive-infinity" };
  if (tail.some((value) => value === -Infinity) && tail.every((value) => value < 0)) return { kind: "negative-infinity" };
  const finiteTail = tail.filter(Number.isFinite);
  if (finiteTail.length < 6) return undefined;
  const sign = Math.sign(finiteTail[finiteTail.length - 1]);
  if (sign === 0 || !finiteTail.every((value) => Math.sign(value) === sign)) return undefined;
  for (let index = 1; index < finiteTail.length; index += 1) {
    if (Math.abs(finiteTail[index]) <= Math.abs(finiteTail[index - 1])) return undefined;
  }
  // Growing in size at every step; it diverges unless the steps shrink like a convergent series.
  const steps = finiteTail.slice(1).map((value, index) => Math.abs(value - finiteTail[index]));
  const stepsShrinkFast = steps.slice(1).every((step, index) => step < 0.5 * steps[index]);
  if (stepsShrinkFast && Math.abs(finiteTail[finiteTail.length - 1]) < 1e12) return undefined;
  if (Math.abs(finiteTail[finiteTail.length - 1]) < 10) return undefined;
  return sign > 0 ? { kind: "positive-infinity" } : { kind: "negative-infinity" };
}

/** f′(x) or f″(x) by central differences with one Richardson step (error ~ h⁴). */
export function numericDerivative(f: UnivariateFunction, x: number, order: 1 | 2): number {
  const h = 1e-3 * Math.max(1, Math.abs(x));
  if (order === 1) {
    const central = (step: number) => (f(x + step) - f(x - step)) / (2 * step);
    return (4 * central(h / 2) - central(h)) / 3;
  }
  const second = (step: number) => (f(x + step) - 2 * f(x) + f(x - step)) / (step * step);
  return (4 * second(h / 2) - second(h)) / 3;
}

/**
 * The real roots of f in [low, high]: sign changes refined by bisection (a jump across a
 * pole, like 1/x at 0, is not a root), plus touching roots found as minima of |f| that
 * reach zero ((x − 2)² at 2). Close roots in one grid cell can be missed: the scan is used
 * only to find roots an answer left out, never to reject one it lists.
 */
export function findRealRoots(f: UnivariateFunction, low: number, high: number, gridSteps = 4000): number[] {
  const roots: number[] = [];
  const step = (high - low) / gridSteps;
  const xs: number[] = [];
  const fs: number[] = [];
  for (let index = 0; index <= gridSteps; index += 1) {
    const x = low + index * step;
    xs.push(x);
    fs.push(f(x));
  }
  const typicalMagnitude = Math.max(1, median(fs.filter(Number.isFinite).map(Math.abs)));
  const addRoot = (root: number) => {
    if (!roots.some((existing) => Math.abs(existing - root) <= 1e-7 * Math.max(1, Math.abs(root)))) roots.push(root);
  };
  for (let index = 0; index < xs.length; index += 1) {
    const value = fs[index];
    if (value === 0) addRoot(xs[index]);
    if (index === 0) continue;
    const previous = fs[index - 1];
    if (!Number.isFinite(value) || !Number.isFinite(previous)) continue;
    if (previous !== 0 && value !== 0 && Math.sign(previous) !== Math.sign(value)) {
      const root = bisect(f, xs[index - 1], xs[index], previous);
      const residual = Math.abs(f(root));
      if (Number.isFinite(residual) && residual <= 1e-6 * typicalMagnitude) addRoot(root);
    }
  }
  for (let index = 1; index < xs.length - 1; index += 1) {
    const [before, here, after] = [fs[index - 1], fs[index], fs[index + 1]];
    if (![before, here, after].every(Number.isFinite)) continue;
    if (Math.sign(before) !== Math.sign(here) || Math.sign(here) !== Math.sign(after)) continue;
    if (!(Math.abs(here) <= Math.abs(before) && Math.abs(here) <= Math.abs(after))) continue;
    const minimum = minimiseAbsolute(f, xs[index - 1], xs[index + 1]);
    if (Math.abs(f(minimum)) <= 1e-10 * typicalMagnitude) addRoot(minimum);
  }
  return roots.sort((first, second) => first - second);
}

function bisect(f: UnivariateFunction, low: number, high: number, valueAtLow: number): number {
  let a = low;
  let b = high;
  let fa = valueAtLow;
  for (let iteration = 0; iteration < 80; iteration += 1) {
    const middle = (a + b) / 2;
    const fm = f(middle);
    if (fm === 0 || !Number.isFinite(fm)) return middle;
    if (Math.sign(fm) === Math.sign(fa)) {
      a = middle;
      fa = fm;
    } else {
      b = middle;
    }
  }
  return (a + b) / 2;
}

function minimiseAbsolute(f: UnivariateFunction, low: number, high: number): number {
  let a = low;
  let b = high;
  const ratio = (Math.sqrt(5) - 1) / 2;
  for (let iteration = 0; iteration < 120; iteration += 1) {
    const c = b - ratio * (b - a);
    const d = a + ratio * (b - a);
    if (Math.abs(f(c)) < Math.abs(f(d))) b = d;
    else a = c;
  }
  return (a + b) / 2;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
}
