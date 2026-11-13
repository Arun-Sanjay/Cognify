// Seeds for the simulator, built from names rather than from one shared
// stream, so a simulated student is the same student under every parameter
// set being compared ("common random numbers"): their true knowledge, their
// prior noise and their answer to any given item depend only on the run's
// seed, the world, the profile, the student's number and the item. A
// difference between two tunings is then the tuning, not luck of the draw.
//
// The generator itself is the evaluation's mulberry32 (seededRandom.ts).

import { seededRandom, type RandomSource } from "../../evaluation/seededRandom.js";

export type { RandomSource } from "../../evaluation/seededRandom.js";

/** A 32-bit seed from any mix of numbers and names (FNV-1a over their text). */
export function mixSeeds(...parts: readonly (number | string)[]): number {
  let hash = 0x811c9dc5;
  for (const character of parts.join("\u001f")) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** A generator for one named purpose. */
export function namedRandom(...parts: readonly (number | string)[]): RandomSource {
  return seededRandom(mixSeeds(...parts));
}

/** An index drawn with the given (non-negative, not all zero) weights. */
export function weightedIndex(random: RandomSource, weights: readonly number[]): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) throw new RangeError("weights must include a positive one");
  let remaining = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    remaining -= weights[index];
    if (remaining < 0) return index;
  }
  return weights.length - 1;
}

/** A Fisher–Yates shuffled copy. */
export function shuffled<Value>(random: RandomSource, values: readonly Value[]): Value[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(random() * (index + 1));
    [copy[index], copy[swapWith]] = [copy[swapWith], copy[index]];
  }
  return copy;
}
