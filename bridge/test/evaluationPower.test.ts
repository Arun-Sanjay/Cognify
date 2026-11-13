// Power of the pilot's paired t test, against scipy 1.13.1: power from
// stats.nct.sf / cdf at t_crit, and the minimum detectable dz solved with
// optimize.brentq. These are the numbers behind plan §10's "Pilot size".

import assert from "node:assert/strict";
import { test } from "node:test";
import { minimumDetectableDz, pairedTTestPower, requiredPairs } from "../src/evaluation/power.js";
import { assertClose } from "./evaluationTestHelpers.js";

test("the minimum detectable dz at α 0.05 two-sided and 80% power matches scipy", () => {
  const reference: [number, number][] = [
    [10, 0.9960013714742161],
    [15, 0.7780225697854274],
    [20, 0.6604416546229582],
    [25, 0.5840266715502889],
    [30, 0.5292356151129529],
    [40, 0.4542569396834397],
    [50, 0.4041830021362314],
  ];
  for (const [pairs, expected] of reference) assertClose(minimumDetectableDz(pairs), expected, 1e-8, 0, `n = ${pairs}`);
});

test("the plan's pilot sizes: n 30 → 0.53 is right; n 20 is 0.66, not the plan's 0.67", () => {
  assert.equal(minimumDetectableDz(30).toFixed(2), "0.53");
  assert.equal(minimumDetectableDz(20).toFixed(2), "0.66");
});

test("power at a given effect matches scipy, and is α when there is no effect", () => {
  assertClose(pairedTTestPower(0.5, 30), 0.7539647157437904, 1e-9);
  assertClose(pairedTTestPower(0.8, 15), 0.8213105387243315, 1e-9);
  assertClose(pairedTTestPower(0, 20), 0.05, 1e-10);
  assertClose(pairedTTestPower(0, 20, { sides: 1 }), 0.05, 1e-10);
  // A one-sided test has more power for an effect in its direction.
  assert.ok(pairedTTestPower(0.5, 20, { sides: 1 }) > pairedTTestPower(0.5, 20));
});

test("the required number of pairs is the first n that reaches the power", () => {
  const pairs = requiredPairs(0.5);
  assert.equal(pairs, 34);
  assert.ok(pairedTTestPower(0.5, pairs) >= 0.8);
  assert.ok(pairedTTestPower(0.5, pairs - 1) < 0.8);
  assert.throws(() => requiredPairs(0));
  assert.throws(() => pairedTTestPower(0.5, 1));
});
