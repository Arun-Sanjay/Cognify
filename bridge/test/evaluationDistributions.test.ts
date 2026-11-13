// The evaluation's probability distributions against reference values
// computed independently with scipy 1.13.1 (math.lgamma, scipy.special.betainc
// and gammainc, scipy.stats.norm, t and nct) in a scratch virtualenv.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  complementaryErrorFunction,
  logGamma,
  noncentralTCdf,
  normalCdf,
  normalQuantile,
  normalSurvival,
  regularizedIncompleteBeta,
  regularizedLowerGamma,
  regularizedUpperGamma,
  solveMonotone,
  studentTCdf,
  studentTQuantile,
} from "../src/evaluation/distributions.js";
import { assertClose } from "./evaluationTestHelpers.js";

test("log-gamma matches math.lgamma, including the reflection region below ½", () => {
  const reference: [number, number][] = [
    [0.1, 2.2527126517342055],
    [0.5, 0.5723649429247004],
    [1, 0],
    [1.5, -0.12078223763524543],
    [2.5, 0.2846828704729196],
    [7.3, 7.147892523022248],
    [30, 71.257038967168],
    [171.5, 709.1431630309282],
  ];
  for (const [x, expected] of reference) assertClose(logGamma(x), expected, 1e-13, 1e-14, `lnΓ(${x})`);
  assert.throws(() => logGamma(0));
});

test("the normal CDF matches scipy, deep in both tails", () => {
  const reference: [number, number][] = [
    [-8, 6.22096057427174e-16],
    [-3.2, 0.0006871379379158472],
    [-1.96, 0.024997895148220435],
    [-0.5, 0.3085375387259869],
    [0, 0.5],
    [0.7, 0.758036347776927],
    [2.33, 0.9900969244408357],
    [6, 0.9999999990134123],
  ];
  for (const [x, expected] of reference) assertClose(normalCdf(x), expected, 1e-12, 0, `Φ(${x})`);
  // The survival function keeps its precision where 1 − Φ would round to 0.
  assertClose(normalSurvival(8), 6.22096057427174e-16, 1e-12);
  assertClose(complementaryErrorFunction(0), 1, 1e-15);
});

test("the normal quantile matches scipy to full precision", () => {
  const reference: [number, number][] = [
    [1e-10, -6.361340902404056],
    [0.001, -3.090232306167813],
    [0.02, -2.053748910631823],
    [0.025, -1.9599639845400545],
    [0.3, -0.5244005127080409],
    [0.5, 0],
    [0.8, 0.8416212335729143],
    [0.975, 1.959963984540054],
    [0.999999, 4.753424308817087],
  ];
  for (const [probability, expected] of reference) assertClose(normalQuantile(probability), expected, 1e-12, 1e-15, `Φ⁻¹(${probability})`);
  assert.equal(normalQuantile(0), -Infinity);
  assert.throws(() => normalQuantile(1.5));
});

test("the incomplete beta and gamma functions match scipy.special", () => {
  const betaReference: [number, number, number, number][] = [
    [0.3, 2, 5, 0.5798250000000003],
    [0.9, 0.5, 9.5, 0.9999999999400956],
    [0.01, 12.5, 9.5, 2.3134708197465754e-20],
    [0.5, 50, 10, 2.6324160511126404e-8],
    [0.999, 3, 0.5, 0.9407468104840536],
    [0.2, 100, 120, 1.0494049064088345e-17],
  ];
  for (const [x, a, b, expected] of betaReference) assertClose(regularizedIncompleteBeta(x, a, b), expected, 1e-10, 0, `I_${x}(${a}, ${b})`);
  const gammaReference: [number, number, number][] = [
    [0.5, 0.1, 0.34527915398142317],
    [0.5, 4, 0.9953222650189527],
    [3, 2.5, 0.4561868841166703],
    [10, 15, 0.9301463393005901],
    [25, 20, 0.1567726218262377],
  ];
  for (const [a, x, expected] of gammaReference) {
    assertClose(regularizedLowerGamma(a, x), expected, 1e-12, 0, `P(${a}, ${x})`);
    assertClose(regularizedUpperGamma(a, x), 1 - expected, 1e-11, 1e-15, `Q(${a}, ${x})`);
  }
});

test("Student's t CDF and quantile match scipy.stats.t", () => {
  const cdfReference: [number, number, number][] = [
    [-4, 3, 0.014004228005073078],
    [-1.2, 9, 0.13038659869523078],
    [0, 5, 0.5],
    [2.093, 19, 0.974998810528586],
    [3.5, 29, 0.9992377768426727],
    [10, 2, 0.9950737714883371],
    [1.1, 250, 0.8638048991675127],
  ];
  for (const [t, degreesOfFreedom, expected] of cdfReference) assertClose(studentTCdf(t, degreesOfFreedom), expected, 1e-11, 0, `T(${t}; ${degreesOfFreedom})`);
  const quantileReference: [number, number, number][] = [
    [0.975, 1, 12.706204736432095],
    [0.975, 4, 2.7764451051977987],
    [0.975, 19, 2.093024054408263],
    [0.975, 29, 2.0452296421327034],
    [0.025, 9, -2.2621571628540997],
    [0.995, 12, 3.0545395893929017],
    [1e-6, 7, -14.241469651981443],
    [0.6, 40, 0.2550386863458141],
  ];
  for (const [probability, degreesOfFreedom, expected] of quantileReference) {
    assertClose(studentTQuantile(probability, degreesOfFreedom), expected, 1e-10, 0, `t⁻¹(${probability}; ${degreesOfFreedom})`);
  }
});

test("the noncentral t CDF matches scipy.stats.nct, for either sign of t and δ", () => {
  const reference: [number, number, number, number][] = [
    [2.1, 19, 3, 0.1897765917340118],
    [-1.5, 9, -2.5, 0.8372260970342982],
    [1.0, 5, 0.5, 0.6665357026872718],
    [-2.0, 14, 1.0, 0.002668436536065601],
    [0.3, 19, 4.0, 0.00010798663658362375],
    [5.0, 29, 4.5, 0.6478211001358918],
    [12.0, 49, 10.0, 0.8924819053199088],
    [2.0, 9, -1.0, 0.9964365049110528],
    [-0.5, 24, -3.0, 0.9937675559063056],
    // Small t with a large δ: the series terms grow as j falls below the Poisson mode.
    [0.05, 19, 5.0, 3.7012993513454697e-7],
  ];
  for (const [t, degreesOfFreedom, noncentrality, expected] of reference) {
    assertClose(noncentralTCdf(t, degreesOfFreedom, noncentrality), expected, 1e-8, 1e-13, `T'(${t}; ${degreesOfFreedom}, ${noncentrality})`);
  }
  // δ = 0 is the central t.
  assertClose(noncentralTCdf(1.3, 11, 0), studentTCdf(1.3, 11), 1e-14);
});

test("the monotone solver finds a root of an increasing or a decreasing function", () => {
  assertClose(solveMonotone((x) => x * x, 2, 0, 2), Math.SQRT2, 1e-11);
  assertClose(solveMonotone((x) => -x * x * x, -8, 0, 5), 2, 1e-11);
});
