// Seeded sample points and tolerant number comparison, shared by every numeric check.
//
// Why seeded: graph:check must give the same verdict on every run and every machine, so
// an item never flips between passing and failing. Each check seeds from its own inputs.

import type { ComplexValue } from "./mathEngine.js";

/** A deterministic random number generator in [0, 1) (mulberry32), seeded from text. */
export function seededRandom(seedText: string): () => number {
  let state = hashText(seedText);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit FNV-1a hash of a string. */
export function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A closed or open range that sample values are drawn from. */
export interface SampleRange {
  low: number;
  high: number;
}

// Sample values avoid integers and simple fractions (where removable singularities and
// domain edges usually sit, x = 1 in (x²−1)/(x−1)) and tiny magnitudes (cancellation).
function isAwkwardSampleValue(value: number): boolean {
  if (Math.abs(value) < 0.05) return true;
  const scaled = value * 12;
  return Math.abs(scaled - Math.round(scaled)) < 0.03;
}

/**
 * Random values in `range`, avoiding awkward values. Ranges are widened in stages by the
 * caller when too few values are in an expression's domain.
 */
export function sampleValue(random: () => number, range: SampleRange): number {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const value = range.low + (range.high - range.low) * random();
    if (!isAwkwardSampleValue(value)) return value;
  }
  return range.low + (range.high - range.low) * random();
}

/** The default sample ranges, tried in order: most school expressions live in the first. */
export const defaultSampleRanges: readonly SampleRange[] = [
  { low: -3.5, high: 3.5 },
  { low: -12, high: 12 },
  { low: -60, high: 60 },
];

export interface NumericTolerance {
  /** Two values match when |a − b| ≤ absolute + relative·max(|a|, |b|). */
  absolute: number;
  relative: number;
}

/** For values computed exactly in floating point from the same expression family. */
export const samplingTolerance: NumericTolerance = { absolute: 1e-9, relative: 1e-8 };
/** For values from numeric calculus (quadrature, limits, finite differences). */
export const numericCalculusTolerance: NumericTolerance = { absolute: 1e-7, relative: 1e-6 };
/** For exact answers compared at Compute Engine's 21 digits. */
export const exactTolerance: NumericTolerance = { absolute: 1e-14, relative: 1e-13 };

export function numbersMatch(first: number, second: number, tolerance: NumericTolerance): boolean {
  if (!Number.isFinite(first) || !Number.isFinite(second)) return false;
  const allowed = tolerance.absolute + tolerance.relative * Math.max(Math.abs(first), Math.abs(second));
  return Math.abs(first - second) <= allowed;
}

export function complexValuesMatch(first: ComplexValue, second: ComplexValue, tolerance: NumericTolerance): boolean {
  const scale = Math.max(Math.hypot(first.re, first.im), Math.hypot(second.re, second.im));
  const allowed = tolerance.absolute + tolerance.relative * scale;
  return Math.hypot(first.re - second.re, first.im - second.im) <= allowed;
}

/** A number for messages: up to 6 significant digits, no exponent noise for ordinary values. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return value > 0 ? "∞" : value < 0 ? "−∞" : "undefined";
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  if (magnitude >= 1e-4 && magnitude < 1e7) return String(Number(value.toPrecision(6)));
  return value.toExponential(4);
}

export function formatComplex(value: ComplexValue): string {
  if (Math.abs(value.im) <= 1e-12 * Math.max(1, Math.abs(value.re))) return formatNumber(value.re);
  const sign = value.im < 0 ? "−" : "+";
  return `${formatNumber(value.re)} ${sign} ${formatNumber(Math.abs(value.im))}i`;
}

export function formatPoint(values: Readonly<Record<string, number>>): string {
  const entries = Object.entries(values);
  if (entries.length === 0) return "";
  return entries.map(([name, value]) => `${name} = ${formatNumber(value)}`).join(", ");
}
