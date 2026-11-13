// Power of the pilot's paired t test, and the smallest effect it can be
// expected to detect (plan §10, "Pilot size").
//
// Exact for normal differences: under an effect dz the test statistic follows
// a noncentral t with n − 1 degrees of freedom and noncentrality dz·√n, so
// power = P(T' > t_crit) + P(T' < −t_crit). This is G*Power's "t tests –
// Means: Difference between two dependent means (matched pairs)" calculation.
// Checked against scipy: n = 20 gives dz 0.660 and n = 30 gives 0.529 at
// α = 0.05 two-sided and 80% power. (The plan's §10 says 0.67 for n = 20;
// the exact figure is 0.66. Its 0.53 for n = 30 is right.)

import { noncentralTCdf, normalQuantile, solveMonotone, studentTQuantile } from "./distributions.js";

export interface PairedPowerSettings {
  /** The significance level, 0.05 by default (split between the two tails when two-sided). */
  alpha?: number;
  /** 2 for a two-sided test (the pilot's), 1 for one-sided. */
  sides?: 1 | 2;
}

/** The chance the paired t test finds an effect of size `dz` with `pairs` students. */
export function pairedTTestPower(dz: number, pairs: number, settings: PairedPowerSettings = {}): number {
  const alpha = settings.alpha ?? 0.05;
  const sides = settings.sides ?? 2;
  if (!(Number.isInteger(pairs) && pairs >= 2)) throw new RangeError(`pairs must be a whole number ≥ 2, got ${pairs}`);
  const degreesOfFreedom = pairs - 1;
  const criticalT = studentTQuantile(1 - alpha / sides, degreesOfFreedom);
  const noncentrality = dz * Math.sqrt(pairs);
  const upperTail = 1 - noncentralTCdf(criticalT, degreesOfFreedom, noncentrality);
  if (sides === 1) return upperTail;
  return upperTail + noncentralTCdf(-criticalT, degreesOfFreedom, noncentrality);
}

/** The smallest dz the paired t test detects with the given power (0.8 by default). */
export function minimumDetectableDz(pairs: number, power = 0.8, settings: PairedPowerSettings = {}): number {
  if (!(power > 0 && power < 1)) throw new RangeError(`power must be between 0 and 1, got ${power}`);
  return solveMonotone((dz) => pairedTTestPower(dz, pairs, settings), power, 0, 10, 1e-10);
}

/** The number of students (pairs) needed to detect `dz` with the given power. */
export function requiredPairs(dz: number, power = 0.8, settings: PairedPowerSettings = {}): number {
  if (!(dz > 0)) throw new RangeError(`dz must be positive, got ${dz}`);
  // The normal approximation is a lower bound; step up from there.
  const alpha = settings.alpha ?? 0.05;
  const sides = settings.sides ?? 2;
  let pairs = Math.max(2, Math.floor(((normalQuantile(1 - alpha / sides) + normalQuantile(power)) / dz) ** 2));
  while (pairedTTestPower(dz, pairs, settings) < power) pairs += 1;
  return pairs;
}
