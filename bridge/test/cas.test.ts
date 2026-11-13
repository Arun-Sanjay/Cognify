// Offline checks of the CAS core (grading/): reading LaTeX the way MathLive and our items
// write it, equivalence, exact numbers, and every verify type on right AND wrong answers.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareNumericAnswer, exactNumber, isDecimalAnswer, readLatex, stripAnswerLabel } from "../src/grading/cas.js";
import { readCondition, readRealSet } from "../src/grading/intervalAnswers.js";
import { cleanLatex, describeYamlEscapeDamage, expandPlusMinus, splitTopLevel, strongListSeparators, usesBareLog, weakListSeparators } from "../src/grading/latexNotation.js";
import { readMatrix } from "../src/grading/matrixAnswers.js";
import { estimateLimit, findRealRoots, integrateAdaptiveSimpson } from "../src/grading/numericCalculus.js";
import { readSolutionList } from "../src/grading/solutionLists.js";
import { checkAnswer, checkMultipleChoice, checkVerifyBlock } from "../src/grading/verifyChecks.js";
import type { AnswerCheckVerify } from "../src/grading/verifyTypes.js";

const context = { seed: "cas-test" };

function expectStatus(answer: string, verify: AnswerCheckVerify, status: "passed" | "failed" | "invalid", messagePattern?: RegExp): void {
  const result = checkAnswer(answer, verify, context);
  assert.equal(result.status, status, `“${answer}” against ${JSON.stringify(verify)}: ${result.message}`);
  if (messagePattern) assert.match(result.message, messagePattern);
}

describe("reading LaTeX", () => {
  test("MathLive notation reads as maths", () => {
    for (const latex of [
      "\\frac{x^2-1}{x-1}",
      "\\sqrt{2}",
      "3\\cdot 4",
      "3\\times 4",
      "2x",
      "a(b+c)",
      "\\left(x+1\\right)^2",
      "\\sin x",
      "e^{x}",
      "\\ln x",
      "\\log_{2} x",
      "\\pi r^2",
      "30^\\circ",
      "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}",
      "\\begin{bmatrix}1&2\\\\3&4\\end{bmatrix}",
      "[2, 5)",
      "\\operatorname{cosec} x",
      "\\dfrac{1}{2}",
      "$x^2$",
      "x − 1", // Unicode minus typed into YAML
    ]) {
      const reading = readLatex(latex);
      assert.ok(reading.ok, `${latex}: ${reading.ok ? "" : reading.error}`);
    }
  });

  test("implicit multiplication with any declared letter is a product, not a function", () => {
    const reading = readLatex("a(b+c)");
    assert.ok(reading.ok);
    assert.equal(reading.expression.operator, "Multiply");
  });

  test("broken LaTeX, text and unknown functions are explained", () => {
    const unclosed = readLatex("\\frac{1}{");
    assert.ok(!unclosed.ok && /could not be read/.test(unclosed.error));
    const text = readLatex("\\text{hello} x");
    assert.ok(!text.ok && /\\text/.test(text.error));
    const unknownFunction = readLatex("f(x) + 1");
    assert.ok(!unknownFunction.ok && /function named f/.test(unknownFunction.error));
  });

  test("± expands into its two readings, ∓ takes the opposite sign", () => {
    assert.deepEqual(expandPlusMinus("x = \\pm 3"), ["x = + 3", "x = - 3"]);
    assert.deepEqual(expandPlusMinus("a \\pm b \\mp c"), ["a + b - c", "a - b + c"]);
    assert.deepEqual(expandPlusMinus("x + 1"), ["x + 1"]);
  });

  test("lists split only at the top level, never inside intervals, braces or tuples", () => {
    assert.deepEqual(splitTopLevel("x = 2, x = 3", weakListSeparators), ["x = 2", "x = 3"]);
    assert.deepEqual(splitTopLevel("[2, 5), \\frac{1}{2}, (1, 2)", weakListSeparators), ["[2, 5)", "\\frac{1}{2}", "(1, 2)"]);
    assert.deepEqual(splitTopLevel("x = 2 \\text{ or } x = 3", strongListSeparators), ["x = 2", "x = 3"]);
    assert.deepEqual(splitTopLevel("\\{2, 3\\}", weakListSeparators), ["\\{2, 3\\}"]);
    assert.deepEqual(splitTopLevel("\\left(1, 2\\right), 3", weakListSeparators), ["\\left(1, 2\\right)", "3"]);
  });

  test("tidying: $…$, Unicode, spacing and unit vectors", () => {
    assert.equal(cleanLatex("$x\\,+\\,1$"), "x + 1");
    assert.equal(cleanLatex("2 × π"), "2 \\times  \\pi");
    assert.equal(cleanLatex("2\\hat{i} + \\hat j"), "2\\operatorname{ihat} + \\operatorname{jhat}");
  });

  test("labels are dropped from answers that should be one expression", () => {
    assert.equal(stripAnswerLabel("y = 2x"), "2x");
    assert.equal(stripAnswerLabel("\\frac{dy}{dx} = 3x^2"), "3x^2");
    assert.equal(stripAnswerLabel("f(x) = x + 1"), "x + 1");
    assert.equal(stripAnswerLabel("A^{-1} = \\begin{pmatrix}1\\end{pmatrix}"), "\\begin{pmatrix}1\\end{pmatrix}");
    assert.equal(stripAnswerLabel("x^2 + y^2 = 25"), "x^2 + y^2 = 25");
  });

  test("bare \\log and LaTeX damaged by YAML double quotes are caught", () => {
    assert.equal(usesBareLog("\\log x"), true);
    assert.equal(usesBareLog("\\log_{10} x + \\ln x"), false);
    assert.match(describeYamlEscapeDamage("\frac{1}{2}", false) ?? "", /form feed/);
    assert.match(describeYamlEscapeDamage("\theta", false) ?? "", /tab/);
    assert.equal(describeYamlEscapeDamage("line one\nline two", true), undefined);
  });
});

describe("numbers", () => {
  const exact = (latex: string) => {
    const reading = readLatex(latex);
    assert.ok(reading.ok);
    return exactNumber(reading.expression)!;
  };

  test("fractions, surds and π compare exactly", () => {
    assert.equal(compareNumericAnswer("2\\sqrt{2}", exact("\\sqrt{8}")).status, "passed");
    assert.equal(compareNumericAnswer("0.75", exact("\\frac{3}{4}")).status, "passed");
    assert.equal(compareNumericAnswer("\\frac{\\pi}{2}", exact("\\sin^{-1} 1")).status, "passed");
    assert.equal(compareNumericAnswer("3.14159", exact("\\pi")).status, "failed");
  });

  test("a rounded decimal needs a stated tolerance or number of decimal places", () => {
    const result = compareNumericAnswer("0.333", exact("\\frac{1}{3}"));
    assert.equal(result.status, "failed");
    assert.match(result.message, /verify\.decimals or verify\.tolerance/);
    assert.equal(compareNumericAnswer("0.333", exact("\\frac{1}{3}"), { decimals: 3 }).status, "passed");
    assert.equal(compareNumericAnswer("0.334", exact("\\frac{1}{3}"), { decimals: 3 }).status, "failed");
    assert.equal(compareNumericAnswer("3.14", exact("\\pi"), { tolerance: 0.01 }).status, "passed");
    assert.equal(isDecimalAnswer("2.5"), true);
    assert.equal(isDecimalAnswer("\\frac{5}{2}"), false);
  });

  test("complex numbers and degrees", () => {
    assert.equal(compareNumericAnswer("3 + 4i", exact("(2 + i)^2")).status, "passed");
    assert.equal(compareNumericAnswer("3 - 4i", exact("(2 + i)^2")).status, "failed");
    assert.equal(compareNumericAnswer("30^\\circ", exact("\\sin^{-1}\\frac{1}{2}")).status, "passed");
    assert.equal(compareNumericAnswer("30", exact("\\sin^{-1}\\frac{1}{2}"), { angleInDegrees: true }).status, "passed");
    assert.equal(compareNumericAnswer("30", exact("\\sin^{-1}\\frac{1}{2}")).status, "failed");
  });
});

describe("verify types", () => {
  test("evaluate", () => {
    expectStatus("10", { type: "evaluate", expression: "\\binom{5}{2}" }, "passed");
    expectStatus("12", { type: "evaluate", expression: "\\binom{5}{2}" }, "failed", /expected 10/);
    expectStatus("x = 7", { type: "evaluate", expression: "2x + 1", at: { x: "3" } }, "passed");
    expectStatus("7", { type: "evaluate", expression: "2x + 1" }, "invalid", /verify\.at/);
    expectStatus("x + 1", { type: "evaluate", expression: "2" }, "failed", /still has the variable x/);
  });

  test("equivalent: equivalent forms pass, different expressions fail", () => {
    expectStatus("x^2 + 2x + 1", { type: "equivalent", expected: "(x + 1)^2" }, "passed");
    expectStatus("\\sin x + \\cos x", { type: "equivalent", expected: "\\frac{\\sin^4 x - \\cos^4 x}{\\sin x - \\cos x}" }, "passed");
    expectStatus("2\\sin x\\cos x", { type: "equivalent", expected: "\\sin(2x)" }, "passed");
    expectStatus("x^2 + 1", { type: "equivalent", expected: "(x + 1)^2" }, "failed", /differ at/);
    expectStatus("1 - \\sin^2 x", { type: "equivalent", expected: "\\cos 2x" }, "failed");
  });

  test("equivalent: a removable singular point doesn't matter, a different domain does", () => {
    expectStatus("x + 1", { type: "equivalent", expected: "\\frac{x^2 - 1}{x - 1}" }, "passed");
    expectStatus("2\\ln x", { type: "equivalent", expected: "\\ln(x^2)" }, "failed", /defined for different values/);
    expectStatus("2\\ln x", { type: "equivalent", expected: "\\ln(x^2)", domain: { x: "(0, \\infty)" } }, "passed");
    expectStatus("\\tan^{-1} x + \\tan^{-1}\\frac{1}{x}", { type: "equivalent", expected: "\\frac{\\pi}{2}", domain: { x: "(0, \\infty)" } }, "passed");
    expectStatus("\\tan^{-1} x + \\tan^{-1}\\frac{1}{x}", { type: "equivalent", expected: "\\frac{\\pi}{2}" }, "failed");
  });

  test("equivalent: equations match up to a constant multiple", () => {
    expectStatus("2x - y + 3 = 0", { type: "equivalent", expected: "y = 2x + 3" }, "passed");
    expectStatus("2x - y - 3 = 0", { type: "equivalent", expected: "y = 2x + 3" }, "failed");
    expectStatus("2x + 3", { type: "equivalent", expected: "y = 2x + 3" }, "failed", /equation was expected/);
  });

  test("substitute", () => {
    const system: AnswerCheckVerify = { type: "substitute", equations: ["2x + 3y = 12", "x - y = 1"] };
    expectStatus("x = 3, y = 2", system, "passed");
    expectStatus("(x, y) = (3, 2)", system, "passed");
    expectStatus("x = 2, y = 3", system, "failed", /doesn't satisfy 2x \+ 3y = 12/);
    expectStatus("x = 3", system, "failed", /no value for y/);
  });

  test("solutions: every root, no repeats, the right count", () => {
    const quadratic: AnswerCheckVerify = { type: "solutions", equations: ["x^2 - 5x + 6 = 0"], variables: ["x"], expectedCount: 2 };
    expectStatus("x = 2, x = 3", quadratic, "passed");
    expectStatus("x = 2 \\text{ or } x = 3", quadratic, "passed");
    expectStatus("2, 3", quadratic, "passed");
    expectStatus("x \\in \\{2, 3\\}", quadratic, "passed");
    expectStatus("x = -2, x = -3", quadratic, "failed", /doesn't satisfy/);
    expectStatus("x = 2, x = 2", quadratic, "failed", /twice/);
    expectStatus("x = 2", { ...quadratic, expectedCount: 1 }, "failed", /3 also solves/);
    expectStatus("x = \\frac{5 \\pm \\sqrt{13}}{2}", { type: "solutions", equations: ["x^2 - 5x + 3 = 0"], variables: ["x"], expectedCount: 2 }, "passed");
    expectStatus("x = \\pm i", { type: "solutions", equations: ["x^2 + 1 = 0"], variables: ["x"], expectedCount: 2 }, "passed");
    expectStatus("\\text{no solution}", { type: "solutions", equations: ["x^2 + 1 = 0"], variables: ["x"], expectedCount: 0 }, "passed");
  });

  test("solutions: domains, general solutions and rounded roots", () => {
    const sine: AnswerCheckVerify = { type: "solutions", equations: ["\\sin x = \\frac{1}{2}"], variables: ["x"], expectedCount: 2, domain: "[0, 2\\pi)" };
    expectStatus("x = \\frac{\\pi}{6}, x = \\frac{5\\pi}{6}", sine, "passed");
    expectStatus("x = 30^\\circ, x = 150^\\circ", sine, "passed");
    expectStatus("x = \\frac{\\pi}{6}, x = \\frac{13\\pi}{6}", sine, "failed", /outside/);
    expectStatus("x = \\frac{\\pi}{6}", { ...sine, expectedCount: 1 }, "failed", /also solves/);
    const general: AnswerCheckVerify = { type: "solutions", equations: ["\\sin x = \\frac{1}{2}"], variables: ["x"], expectedCount: 2 };
    expectStatus("x = 2n\\pi + \\frac{\\pi}{6}, x = 2n\\pi + \\frac{5\\pi}{6}, n \\in \\mathbb{Z}", general, "passed");
    expectStatus("x = 2n\\pi + \\frac{\\pi}{6}, n \\in \\mathbb{Z}", { ...general, expectedCount: 1 }, "failed", /also solves/);
    const newton: AnswerCheckVerify = { type: "solutions", equations: ["x^3 - x - 1 = 0"], variables: ["x"], expectedCount: 1, decimals: 4 };
    expectStatus("x = 1.3247", newton, "passed");
    expectStatus("x = 1.3200", newton, "failed");
  });

  test("solutions of a system with several solutions", () => {
    const system: AnswerCheckVerify = { type: "solutions", equations: ["x + y = 3", "xy = 2"], variables: ["x", "y"], expectedCount: 2 };
    expectStatus("(1, 2), (2, 1)", system, "passed");
    expectStatus("x = 1, y = 2 \\text{ or } x = 2, y = 1", system, "passed");
    expectStatus("(1, 2)", system, "failed", /there should be 2/);
  });

  test("derivative: ordinary, labelled, higher order, partial, parametric, implicit", () => {
    expectStatus("2x\\sin x + x^2\\cos x", { type: "derivative", of: "x^2 \\sin x", variable: "x", order: 1 }, "passed");
    expectStatus("\\frac{dy}{dx} = 2x\\sin x + x^2\\cos x", { type: "derivative", of: "x^2 \\sin x", variable: "x", order: 1 }, "passed");
    expectStatus("2x\\cos x", { type: "derivative", of: "x^2 \\sin x", variable: "x", order: 1 }, "failed");
    expectStatus("-\\sin x", { type: "derivative", of: "\\sin x", variable: "x", order: 2 }, "passed");
    expectStatus("6xy^2", { type: "derivative", of: "x^2 y^3", variable: "x", order: 2, variables: ["x", "y"] }, "passed");
    expectStatus("-\\cot t", { type: "derivative", parametric: { x: "\\cos t", y: "\\sin t", parameter: "t" }, variable: "t", order: 1 }, "passed");
    expectStatus("-\\frac{x}{y}", { type: "derivative", implicit: "x^2 + y^2 = 25", variable: "x", order: 1 }, "passed");
    expectStatus("\\frac{x}{y}", { type: "derivative", implicit: "x^2 + y^2 = 25", variable: "x", order: 1 }, "failed", /on the curve/);
  });

  test("antiderivative: any constant, and a wrong sign fails", () => {
    expectStatus("x\\sin x + \\cos x + C", { type: "antiderivative", integrand: "x\\cos x", variable: "x" }, "passed");
    expectStatus("x\\sin x + \\cos x", { type: "antiderivative", integrand: "x\\cos x", variable: "x" }, "passed");
    expectStatus("x\\sin x - \\cos x + C", { type: "antiderivative", integrand: "x\\cos x", variable: "x" }, "failed");
    expectStatus("\\ln|x| + C", { type: "antiderivative", integrand: "\\frac{1}{x}", variable: "x" }, "passed");
  });

  test("definite_integral: finite and infinite limits", () => {
    expectStatus("\\frac{1}{3}", { type: "definite_integral", integrand: "x^2", variable: "x", lower: "0", upper: "1" }, "passed");
    expectStatus("\\frac{1}{2}", { type: "definite_integral", integrand: "x^2", variable: "x", lower: "0", upper: "1" }, "failed");
    expectStatus("\\frac{\\sqrt{\\pi}}{2}", { type: "definite_integral", integrand: "e^{-x^2}", variable: "x", lower: "0", upper: "\\infty" }, "passed");
    expectStatus("2", { type: "definite_integral", integrand: "\\sin x", variable: "x", lower: "0", upper: "\\pi" }, "passed");
    expectStatus("0.7468", { type: "definite_integral", integrand: "e^{-x^2}", variable: "x", lower: "0", upper: "1", decimals: 4 }, "passed");
    expectStatus("1", { type: "definite_integral", integrand: "\\frac{1}{x}", variable: "x", lower: "-1", upper: "1" }, "invalid", /undefined at/);
  });

  test("limit: finite, ±∞, one-sided, at infinity, and does-not-exist", () => {
    expectStatus("1", { type: "limit", expression: "\\frac{\\sin x}{x}", variable: "x", to: "0", side: "both" }, "passed");
    expectStatus("0", { type: "limit", expression: "\\frac{\\sin x}{x}", variable: "x", to: "0", side: "both" }, "failed");
    expectStatus("\\frac{1}{2}", { type: "limit", expression: "\\frac{1 - \\cos x}{x^2}", variable: "x", to: "0", side: "both" }, "passed");
    expectStatus("\\infty", { type: "limit", expression: "\\frac{1}{x^2}", variable: "x", to: "0", side: "both" }, "passed");
    expectStatus("-\\infty", { type: "limit", expression: "\\ln x", variable: "x", to: "0", side: "right" }, "passed");
    expectStatus("\\text{DNE}", { type: "limit", expression: "\\frac{1}{x}", variable: "x", to: "0", side: "both" }, "passed");
    expectStatus("\\infty", { type: "limit", expression: "\\frac{1}{x}", variable: "x", to: "0", side: "both" }, "failed");
    expectStatus("\\infty", { type: "limit", expression: "\\frac{1}{x}", variable: "x", to: "0", side: "right" }, "passed");
    expectStatus("e", { type: "limit", expression: "\\left(1 + \\frac{1}{x}\\right)^x", variable: "x", to: "\\infty", side: "both" }, "passed");
    expectStatus("\\frac{3}{2}", { type: "limit", expression: "\\frac{3x^2 + 1}{2x^2 - x}", variable: "x", to: "\\infty", side: "both" }, "passed");
    expectStatus("\\text{DNE}", { type: "limit", expression: "\\sin\\frac{1}{x}", variable: "x", to: "0", side: "both" }, "passed");
    expectStatus("1", { type: "limit", expression: "\\frac{|x|}{x}", variable: "x", to: "0", side: "both" }, "failed", /doesn't exist|not defined/);
  });

  test("matrix: det, inverse, product, rank, eigen, solve, cross, characteristic polynomial", () => {
    const A = "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}";
    expectStatus("-2", { type: "matrix", operation: "det", of: A }, "passed");
    expectStatus("2", { type: "matrix", operation: "det", of: A }, "failed", /determinant is -2/);
    expectStatus("\\begin{pmatrix}-2&1\\\\\\frac{3}{2}&-\\frac{1}{2}\\end{pmatrix}", { type: "matrix", operation: "inverse", of: A }, "passed");
    expectStatus("\\begin{pmatrix}4&-2\\\\-3&1\\end{pmatrix}", { type: "matrix", operation: "inverse", of: A }, "failed", /not the identity/);
    expectStatus("\\text{does not exist}", { type: "matrix", operation: "inverse", of: "\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}" }, "passed");
    expectStatus("\\begin{bmatrix}2&1\\\\4&3\\end{bmatrix}", { type: "matrix", operation: "product", operands: [A, "\\begin{pmatrix}0&1\\\\1&0\\end{pmatrix}"] }, "passed");
    expectStatus("1", { type: "matrix", operation: "rank", of: "\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}" }, "passed");
    expectStatus("\\lambda = 1, 3", { type: "matrix", operation: "eigenvalues", of: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}" }, "passed");
    expectStatus("\\lambda = 1, 2", { type: "matrix", operation: "eigenvalues", of: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}" }, "failed");
    expectStatus("x = 3, y = 2", { type: "matrix", operation: "solve", of: "\\begin{pmatrix}1&1\\\\1&-1\\end{pmatrix}", rhs: "\\begin{pmatrix}5\\\\1\\end{pmatrix}", variables: ["x", "y"] }, "passed");
    expectStatus("x^2 - 4", { type: "matrix", operation: "det", of: "\\begin{pmatrix}x&2\\\\2&x\\end{pmatrix}" }, "passed");
    expectStatus("-3\\hat{i} + 6\\hat{j} - 3\\hat{k}", { type: "matrix", operation: "cross", operands: ["(1, 2, 3)", "(4, 5, 6)"] }, "passed");
    expectStatus("\\hat{k}", { type: "matrix", operation: "cross", operands: ["\\hat i", "\\hat j"] }, "passed");
    expectStatus("\\lambda^2 - 4\\lambda + 3", { type: "matrix", operation: "characteristic_polynomial", of: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}" }, "passed");
    expectStatus("\\begin{pmatrix}1\\\\1\\end{pmatrix}", { type: "matrix", operation: "eigenvector", of: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}", eigenvalue: "3" }, "passed");
    expectStatus("\\begin{pmatrix}1\\\\-1\\end{pmatrix}", { type: "matrix", operation: "eigenvector", of: "\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}", eigenvalue: "3" }, "failed");
  });

  test("interval: open and closed ends, unions, inequality form, domains", () => {
    const between: AnswerCheckVerify = { type: "interval", variable: "x", predicate: "x^2 - 5x + 6 < 0" };
    expectStatus("(2, 3)", between, "passed");
    expectStatus("2 < x < 3", between, "passed");
    expectStatus("[2, 3]", between, "failed", /includes x = 2/);
    expectStatus("(2, 4)", between, "failed");
    const outside: AnswerCheckVerify = { type: "interval", variable: "x", predicate: "x^2 - 5x + 6 \\ge 0" };
    expectStatus("(-\\infty, 2] \\cup [3, \\infty)", outside, "passed");
    expectStatus("x \\le 2 \\text{ or } x \\ge 3", outside, "passed");
    expectStatus("[-1, 2)", { type: "interval", variable: "x", predicate: "\\frac{x + 1}{x - 2} \\le 0" }, "passed");
    expectStatus("[-1, 2]", { type: "interval", variable: "x", predicate: "\\frac{x + 1}{x - 2} \\le 0" }, "failed");
    expectStatus("[-\\sqrt{2}, \\sqrt{2}]", { type: "interval", variable: "x", predicate: "x^2 \\le 2" }, "passed");
    expectStatus("[1, \\infty)", { type: "interval", variable: "x", definedFor: "\\sqrt{x - 1}" }, "passed");
    expectStatus("\\mathbb{R} \\setminus \\{2\\}", { type: "interval", variable: "x", definedFor: "\\frac{1}{x - 2}" }, "passed");
    expectStatus("\\mathbb{R}", { type: "interval", variable: "x", definedFor: "\\frac{1}{x - 2}" }, "failed", /includes x = 2/);
    expectStatus("\\mathbb{R} \\setminus \\{-\\sqrt{2}, \\sqrt{2}\\}", { type: "interval", variable: "x", definedFor: "\\frac{1}{x^2 - 2}" }, "passed");
    expectStatus("\\mathbb{R}", { type: "interval", variable: "x", definedFor: "\\frac{1}{x^2 - 2}" }, "failed", /includes x = -?1\.41421/);
  });

  test("ode: particular, general and implicit solutions; initial conditions", () => {
    const oscillator: AnswerCheckVerify = {
      type: "ode",
      equation: "y'' + y = 0",
      variable: "x",
      function: "y",
      initial: [
        { at: "0", derivative: 0, value: "1" },
        { at: "0", derivative: 1, value: "2" },
      ],
    };
    expectStatus("y = \\cos x + 2\\sin x", oscillator, "passed");
    expectStatus("y = \\cos x + \\sin x", oscillator, "failed", /y'\(0\) is 1/);
    expectStatus("y = e^{x}", oscillator, "failed", /doesn't satisfy the ODE/);
    const general: AnswerCheckVerify = { type: "ode", equation: "\\frac{d^2y}{dx^2} - \\frac{dy}{dx} - 2y = 0", variable: "x", function: "y", initial: [], constants: 2 };
    expectStatus("y = C_1 e^{2x} + C_2 e^{-x}", general, "passed");
    expectStatus("y = C_1 e^{2x} + C_2 e^{x}", general, "failed");
    expectStatus("y = C_1 e^{2x}", general, "failed", /1 arbitrary constant/);
    expectStatus("x^2 + y^2 = C", { type: "ode", equation: "y' = -\\frac{x}{y}", variable: "x", function: "y", initial: [], constants: 1 }, "passed");
    expectStatus("y = e^{2x}", { type: "ode", equation: "y' = 2y", variable: "x", function: "y", initial: [] }, "invalid", /verify\.constants/);
  });

  test("laplace and inverse_laplace", () => {
    expectStatus("\\frac{2}{s^3}", { type: "laplace", of: "t^2", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
    expectStatus("\\frac{1}{s^3}", { type: "laplace", of: "t^2", variable: "t", transformVariable: "s", convergesFor: "0" }, "failed");
    expectStatus("\\frac{1}{s - a}", { type: "laplace", of: "e^{at}", variable: "t", transformVariable: "s", convergesFor: "a" }, "passed");
    expectStatus("\\frac{3}{s^2 + 9}", { type: "laplace", of: "\\sin 3t", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
    expectStatus("\\sin t", { type: "inverse_laplace", of: "\\frac{1}{s^2 + 1}", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
    expectStatus("\\cos t", { type: "inverse_laplace", of: "\\frac{1}{s^2 + 1}", variable: "t", transformVariable: "s", convergesFor: "0" }, "failed");
  });

  test("laplace with the unit step: u(t − a), u_a(t) and \\mathcal{U}", () => {
    expectStatus("\\frac{e^{-2s}}{s}", { type: "laplace", of: "u(t - 2)", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
    expectStatus("\\frac{e^{2s}}{s}", { type: "laplace", of: "u(t - 2)", variable: "t", transformVariable: "s", convergesFor: "0" }, "failed");
    expectStatus("\\frac{e^{-s}}{s^2}", { type: "laplace", of: "(t - 1)\\mathcal{U}(t - 1)", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
    expectStatus("u_{3}(t)", { type: "inverse_laplace", of: "\\frac{e^{-3s}}{s}", variable: "t", transformVariable: "s", convergesFor: "0" }, "passed");
  });

  test("derivative operators inside an expected expression (a Jacobian) are worked out first", () => {
    const jacobian = "\\det\\begin{pmatrix}\\frac{\\partial}{\\partial r}(r\\cos\\theta) & \\frac{\\partial}{\\partial \\theta}(r\\cos\\theta)\\\\ \\frac{\\partial}{\\partial r}(r\\sin\\theta) & \\frac{\\partial}{\\partial \\theta}(r\\sin\\theta)\\end{pmatrix}";
    expectStatus("r", { type: "equivalent", expected: jacobian }, "passed");
    expectStatus("r^2", { type: "equivalent", expected: jacobian }, "failed");
  });

  test("taylor: one and two variables", () => {
    expectStatus("1 + x + \\frac{x^2}{2} + \\frac{x^3}{6}", { type: "taylor", of: "e^x", variables: ["x"], at: ["0"], order: 3 }, "passed");
    expectStatus("1 + x + \\frac{x^2}{2} + \\frac{x^3}{6} + \\cdots", { type: "taylor", of: "e^x", variables: ["x"], at: ["0"], order: 3 }, "passed");
    expectStatus("1 + x + x^2 + x^3", { type: "taylor", of: "e^x", variables: ["x"], at: ["0"], order: 3 }, "failed");
    expectStatus("1 + x + \\frac{x^2}{2} - \\frac{y^2}{2}", { type: "taylor", of: "e^x \\cos y", variables: ["x", "y"], at: ["0", "0"], order: 2 }, "passed");
    expectStatus("1 + x + xy", { type: "taylor", of: "e^x \\cos y", variables: ["x", "y"], at: ["0", "0"], order: 2 }, "failed");
  });

  test("mcq: the correct choice passes and every distractor fails", () => {
    const check: AnswerCheckVerify = { type: "solutions", equations: ["x^2 - 5x + 6 = 0"], variables: ["x"], expectedCount: 2 };
    const good = checkMultipleChoice(
      [
        { latex: "x = 2, x = 3", correct: true },
        { latex: "x = -2, x = -3", correct: false },
        { latex: "x = 1, x = 6", correct: false },
      ],
      { type: "mcq", check },
      context,
    );
    assert.equal(good.status, "passed", good.message);
    assert.deepEqual(good.choices.map((choice) => choice.status), ["passed", "failed", "failed"]);

    const distractorAlsoRight = checkMultipleChoice(
      [
        { latex: "\\frac{1}{2}", correct: true },
        { latex: "0.5", correct: false },
      ],
      { type: "mcq", check: { type: "evaluate", expression: "\\sin\\frac{\\pi}{6}" } },
      context,
    );
    assert.equal(distractorAlsoRight.status, "failed");
    assert.match(distractorAlsoRight.message, /distractor B “0.5” is also right/);

    const wrongKey = checkMultipleChoice(
      [
        { latex: "x = -2, x = -3", correct: true },
        { latex: "x = 2, x = 3", correct: false },
      ],
      { type: "mcq", check },
      context,
    );
    assert.equal(wrongKey.status, "failed");
    assert.match(wrongKey.message, /correct choice A/);

    const twoCorrect = checkMultipleChoice(
      [
        { latex: "1", correct: true },
        { latex: "2", correct: true },
      ],
      { type: "mcq", check: { type: "evaluate", expression: "1" } },
      context,
    );
    assert.equal(twoCorrect.status, "invalid");
  });

  test("manual is not checked", () => {
    assert.equal(checkVerifyBlock({ type: "manual", reason: "proof" }, undefined, undefined, context).status, "manual");
  });

  test("verdicts are the same on every run (seeded sampling)", () => {
    const verify: AnswerCheckVerify = { type: "equivalent", expected: "(x + 1)^2" };
    const first = checkAnswer("x^2 + 1", verify, context);
    const second = checkAnswer("x^2 + 1", verify, context);
    assert.deepEqual(first, second);
  });
});

describe("helpers", () => {
  test("solution lists", () => {
    const reading = readSolutionList("x = 2, 3", ["x"]);
    assert.ok(reading.ok);
    assert.equal(reading.list.solutions.length, 2);
    const repeated = readSolutionList("x = 1, y = 2, x = 3", ["x", "y"]);
    assert.ok(!repeated.ok && /repeats a variable/.test(repeated.error));
    const bare = readSolutionList("2, 3", ["x", "y"]);
    assert.ok(!bare.ok);
  });

  test("sets and conditions", () => {
    const set = readRealSet("(2, 5]", "x");
    assert.ok(set.ok);
    assert.equal(set.set.contains(2), false);
    assert.equal(set.set.contains(5), true);
    assert.deepEqual(set.set.boundaryPoints, [2, 5]);
    const condition = readCondition("x^2 \\le 4", "x");
    assert.ok(condition.ok);
    assert.equal(condition.set.contains(2), true);
    assert.equal(condition.set.contains(2.1), false);
    assert.ok(!readCondition("x^2", "x").ok);
  });

  test("matrices and vectors", () => {
    const matrix = readMatrix("\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}");
    assert.ok(matrix.ok);
    assert.equal(matrix.rows.length, 2);
    const vector = readMatrix("2\\hat{i} + 3\\hat{j} - \\hat{k}");
    assert.ok(vector.ok);
    assert.equal(vector.rows.length, 3);
    assert.ok(!readMatrix("\\begin{vmatrix}1&2\\\\3&4\\end{vmatrix}").ok);
  });

  test("quadrature, limits and roots", () => {
    assert.ok(Math.abs(integrateAdaptiveSimpson(Math.sin, 0, Math.PI).value - 2) < 1e-10);
    assert.ok(Math.abs(integrateAdaptiveSimpson((x) => 1 / (x * x), 1, Infinity).value - 1) < 1e-8);
    const oscillating = integrateAdaptiveSimpson((x) => Math.sin(x) / x, 0, Infinity);
    assert.equal(oscillating.converged, false); // gives up within its budget instead of hanging
    const limit = estimateLimit((x) => (1 - Math.cos(x)) / (x * x), 0, "right");
    assert.ok(limit.kind === "finite" && Math.abs(limit.value - 0.5) < 1e-6);
    assert.deepEqual(estimateLimit((x) => 1 / x, 0, "left"), { kind: "negative-infinity" });
    const roots = findRealRoots((x) => (x - 2) * (x - 2) * (x + 1), -5, 5);
    assert.equal(roots.length, 2);
    assert.ok(Math.abs(roots[0] + 1) < 1e-9 && Math.abs(roots[1] - 2) < 1e-6);
    assert.deepEqual(findRealRoots((x) => 1 / x, -1, 1), []); // a pole is not a root
  });
});
