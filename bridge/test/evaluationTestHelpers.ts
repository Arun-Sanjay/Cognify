// Shared by the evaluation tests (not itself a test file, so importing it
// doesn't run anyone's tests twice).

import assert from "node:assert/strict";

/** Passes when within `relativeTolerance` of the expected value, or within `absoluteTolerance` of it for values near 0. */
export function assertClose(actual: number, expected: number, relativeTolerance: number, absoluteTolerance = 0, label = ""): void {
  const difference = Math.abs(actual - expected);
  assert.ok(
    difference <= absoluteTolerance || difference <= relativeTolerance * Math.abs(expected),
    `${label} expected ${expected}, got ${actual} (difference ${difference})`,
  );
}

/** Unwraps a statistic that should have been computable. */
export function expectOk<Result>(result: { ok: true; result: Result } | { ok: false; reason: string }): Result {
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result.result;
}
