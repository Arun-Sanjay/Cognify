// Offline checks of the CAS core (grading/): reading LaTeX the way MathLive and our items
// write it, equivalence, exact numbers, and every verify type on right AND wrong answers.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareNumericAnswer, exactNumber, isDecimalAnswer, readLatex, stripAnswerLabel } from "../src/grading/cas.js";
import { readCondition, readRealSet } from "../src/grading/intervalAnswers.js";
import { bracketImplicitArguments, cleanLatex, describeYamlEscapeDamage, expandPlusMinus, splitTopLevel, strongListSeparators, usesBareLog, weakListSeparators } from "../src/grading/latexNotation.js";
import { readMatrix } from "../src/grading/matrixAnswers.js";
import { compileRealFunction, numericValue } from "../src/grading/mathEngine.js";
import { estimateLimit, findRealRoots, integrateAdaptiveSimpson, integrateGaussKronrod } from "../src/grading/numericCalculus.js";
import { readSolutionList } from "../src/grading/solutionLists.js";
import { checkAnswer, checkMultipleChoice, checkVerifyBlock } from "../src/grading/verifyChecks.js";
import type { AnswerCheckVerify, AnyAnswerCheckVerify, PdeVerify } from "../src/grading/verifyTypes.js";

const context = { seed: "cas-test" };

function expectStatus(answer: string, verify: AnyAnswerCheckVerify, status: "passed" | "failed" | "invalid", messagePattern?: RegExp): void {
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

describe("integrals inside expressions (the bridge's own quadrature, not Compute Engine's)", () => {
  const valueOf = (latex: string): number => {
    const reading = readLatex(latex);
    assert.ok(reading.ok, `${latex}: ${reading.ok ? "" : reading.error}`);
    const value = numericValue(reading.expression);
    assert.ok(value, `${latex} has no value`);
    return value.re;
  };
  const close = (actual: number, expected: number, what: string, tolerance = 1e-10) =>
    assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual}, expected ${expected}`);

  test("a nested integral with a √x limit has its true value (Compute Engine gave 2.2349 for (e − 1)/3)", () => {
    close(valueOf("\\int_0^1 \\int_{\\sqrt{x}}^1 e^{y^3} \\, dy \\, dx"), (Math.E - 1) / 3, "∫∫ e^{y³}");
    expectStatus("\\frac{e - 1}{3}", { type: "evaluate", expression: "\\int_0^1 \\int_{\\sqrt{x}}^1 e^{y^3} \\, dy \\, dx" }, "passed");
    expectStatus("2.2349", { type: "evaluate", expression: "\\int_0^1 \\int_{\\sqrt{x}}^1 e^{y^3} \\, dy \\, dx", decimals: 4 }, "failed");
    // Compute Engine gave no number for these at all.
    close(valueOf("\\int_0^1 \\int_{\\sqrt{x}}^1 \\sqrt{1 + y^3} \\, dy \\, dx"), (2 / 9) * (2 * Math.SQRT2 - 1), "∫∫ √(1 + y³)");
    close(valueOf("\\int_0^1 \\int_{\\sqrt{x}}^{1} \\frac{1}{1 + y^3} \\, dy \\, dx"), Math.log(2) / 3, "∫∫ 1/(1 + y³)");
  });

  test("changing the order of integration gives the same value", () => {
    close(valueOf("\\int_0^1 \\int_{\\sqrt{x}}^1 \\sqrt{1 + y^3} \\, dy \\, dx"), valueOf("\\int_0^1 \\int_0^{y^2} \\sqrt{1 + y^3} \\, dx \\, dy"), "both orders");
    close(valueOf("\\int_0^1 \\int_0^{x} \\sqrt{x^2 + y^2} \\, dy \\, dx"), (Math.SQRT2 + Math.log(1 + Math.SQRT2)) / 6, "polar check");
  });

  test("triple integrals are fast, and infinite limits and integrable singularities work", () => {
    const started = performance.now();
    close(valueOf("\\int_0^{\\ln 3} \\int_0^{\\ln 3} \\int_0^{\\ln 3} e^{x + y + z} \\, dz \\, dy \\, dx"), 8, "∫∫∫ e^{x+y+z}");
    close(valueOf("\\int_{-1}^{1} \\int_{-\\sqrt{1 - x^2}}^{\\sqrt{1 - x^2}} \\int_0^2 z \\, dz \\, dy \\, dx"), 2 * Math.PI, "cylinder");
    assert.ok(performance.now() - started < 1000, "triple integrals take milliseconds, not seconds");
    close(valueOf("\\int_0^{\\infty} \\int_0^{\\infty} (x^2 + y^2) e^{-(x^2 + y^2)} \\, dy \\, dx"), Math.PI / 4, "over the quadrant");
    close(valueOf("\\int_0^{\\infty} \\frac{e^{-t} - e^{-3t}}{t} \\, dt"), Math.log(3), "Frullani");
    close(valueOf("\\int_0^1 \\frac{1}{\\sqrt{x}} \\, dx"), 2, "1/√x", 1e-7);
    close(valueOf("2 + \\int_1^2 \\frac{1}{x^2} \\, dx"), 2.5, "an integral inside a sum");
  });

  test("an integral with a free variable compiles to a function of it", () => {
    const reading = readLatex("\\int_0^{x} \\sqrt{1 + t^3} \\, dt");
    assert.ok(reading.ok);
    const f = compileRealFunction(reading.expression);
    const reference = integrateAdaptiveSimpson((t) => Math.sqrt(1 + t ** 3), 0, 1.5).value;
    close(f({ x: 1.5 }), reference, "F(1.5)");
    expectStatus("\\int_0^{x} \\sqrt{1 + u^3} \\, du", { type: "equivalent", expected: "\\int_0^{x} \\sqrt{1 + t^3} \\, dt" }, "passed");
    expectStatus("\\int_0^{x} \\sqrt{1 + u^2} \\, du", { type: "equivalent", expected: "\\int_0^{x} \\sqrt{1 + t^3} \\, dt" }, "failed");
  });

  test("Gauss–Kronrod quadrature: smooth, infinite, singular, undefined inside, and a budget", () => {
    close(integrateGaussKronrod(Math.sin, 0, Math.PI).value, 2, "∫ sin");
    close(integrateGaussKronrod((x) => Math.exp(-x * x), -Infinity, Infinity).value, Math.sqrt(Math.PI), "Gaussian");
    close(integrateGaussKronrod((x) => Math.exp(-x), 0, Infinity).value, 1, "e^{−x}");
    close(integrateGaussKronrod(Math.cos, Math.PI, 0).value, 0, "reversed limits");
    const hole = integrateGaussKronrod((x) => 1 / (x - 0.3), 0, 1);
    assert.ok(Number.isNaN(hole.value) || hole.undefinedAt !== undefined, "a pole inside is never integrated silently");
    const holeInside = integrateGaussKronrod((x) => (x > 0.4 && x < 0.6 ? Number.NaN : 1), 0, 1);
    assert.ok(holeInside.undefinedAt !== undefined && Number.isNaN(holeInside.value));
    // An integrand that never settles, nested three deep, stops at the shared budget.
    const wild = (x: number) => Math.sin(1 / (x * x * x + 1e-9));
    const nested = integrateGaussKronrod((x) => integrateGaussKronrod((y) => integrateGaussKronrod((z) => wild(x + y + z), 0, 1).value, 0, 1).value, 0, 1);
    assert.ok(Number.isNaN(nested.value) || Number.isFinite(nested.value));
  });
});

describe("pde: a solution substituted into a PDE and its conditions, or a family into the answer's PDE", () => {
  const heat: PdeVerify = {
    type: "pde",
    function: "u",
    variables: ["x", "t"],
    equation: "u_t = 9u_{xx}",
    conditions: [
      { at: { x: "0" }, derivative: [], value: "0" },
      { at: { x: "\\pi" }, derivative: [], value: "0" },
      { at: { t: "0" }, derivative: [], value: "2\\sin 2x" },
    ],
  };

  test("a solution of the heat equation passes; a wrong rate, boundary or start fails", () => {
    expectStatus("u = 2e^{-36t}\\sin 2x", heat, "passed", /satisfies the PDE and all 3 conditions/);
    expectStatus("u(x, t) = 2\\sin(2x)e^{-36t}", heat, "passed");
    expectStatus("2e^{-36t}\\sin 2x", heat, "passed");
    expectStatus("u = 2e^{-18t}\\sin 2x", heat, "failed", /doesn't satisfy the PDE/); // decays, so every value is tiny: judged against its own terms
    expectStatus("u = 2e^{-36t}\\cos 2x", heat, "failed", /u\(0, t\) is/);
    expectStatus("u = 3e^{-36t}\\sin 2x", heat, "failed", /u\(x, 0\) is/);
    expectStatus("u = Ae^{-36t}\\sin 2x", heat, "failed", /1 arbitrary constant \(A\), but 0 were expected/);
    expectStatus("u = \\frac{", heat, "invalid", /the answer/);
  });

  test("∂ notation, a derivative condition, Laplace's equation and the PDE's own constants", () => {
    const wave: PdeVerify = {
      type: "pde",
      function: "u",
      variables: ["x", "t"],
      equation: "\\frac{\\partial^2 u}{\\partial t^2} = 4\\frac{\\partial^2 u}{\\partial x^2}",
      conditions: [
        { at: { t: "0" }, derivative: [], value: "\\sin 3x" },
        { at: { t: "0" }, derivative: ["t"], value: "0" },
      ],
    };
    expectStatus("u = \\sin 3x \\cos 6t", wave, "passed");
    expectStatus("u = \\sin 3x \\cos 6t + \\sin 3x \\sin 6t", wave, "failed", /u_\{t\}\(x, 0\) is/);
    expectStatus("u = \\sin 3x \\cos 3t", wave, "failed", /doesn't satisfy the PDE/);
    const laplace: PdeVerify = { type: "pde", function: "u", variables: ["x", "y"], equation: "u_{xx} + u_{yy} = 0", conditions: [{ at: { y: "0" }, derivative: [], value: "0" }] };
    expectStatus("u = e^{-2x}\\sin 2y", laplace, "passed");
    expectStatus("u = e^{-2x}\\cos 2y", laplace, "failed", /u\(x, 0\)/);
    // c belongs to the PDE, so it may appear in the answer without counting as a constant.
    const withSpeed: PdeVerify = { type: "pde", function: "u", variables: ["x", "t"], equation: "u_{tt} = c^2 u_{xx}", conditions: [] };
    expectStatus("u = \\sin(x - ct)", withSpeed, "passed");
    expectStatus("u = \\sin(x - 2ct)", withSpeed, "failed");
  });

  test("general solutions with arbitrary functions, implicit answers and a condition on a curve", () => {
    const transport: PdeVerify = { type: "pde", function: "u", variables: ["x", "t"], equation: "u_t + 2u_x = 0", conditions: [] };
    expectStatus("u = f(x - 2t)", transport, "passed", /12 points/);
    expectStatus("u = f(x + 2t)", transport, "failed", /with f\(s\) =/);
    expectStatus("u = f(2x - 4t) + g(x - 2t)", transport, "passed");
    // Lagrange's p + q = 1 with z = 1 on the line y = 3x.
    const lagrange: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], equation: "p + q = 1", conditions: [{ at: { y: "3x" }, derivative: [], value: "1" }] };
    expectStatus("z = \\frac{3x - y}{2} + 1", lagrange, "passed");
    expectStatus("2z - 2 = 3x - y", lagrange, "passed"); // implicit
    expectStatus("z = \\frac{3x - y}{2}", lagrange, "failed", /z\(x, 3x\) is 0/);
    expectStatus("z = y - 2x + 1", lagrange, "failed", /doesn't satisfy the PDE/);
    expectStatus("z - x = f(x - y)", { ...lagrange, conditions: [] }, "passed"); // implicit, with an arbitrary function
  });

  test("the PDE of a family: constants or functions eliminated, every member satisfies it, and it's a real PDE", () => {
    const planes: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], family: "z = ax + by + a^2 + b^2", conditions: [] };
    expectStatus("z = px + qy + p^2 + q^2", planes, "passed", /every member of the family/);
    expectStatus("z = z_x x + z_y y + z_x^2 + z_y^2", planes, "passed");
    expectStatus("z = \\frac{\\partial z}{\\partial x} x + \\frac{\\partial z}{\\partial y} y + \\left(\\frac{\\partial z}{\\partial x}\\right)^2 + \\left(\\frac{\\partial z}{\\partial y}\\right)^2", planes, "passed");
    expectStatus("z = px + qy", planes, "failed", /doesn't satisfy it/);
    expectStatus("z = ax + by + a^2 + b^2", planes, "failed", /no derivative of z/);
    expectStatus("p = a", planes, "failed", /still has the constant a/);
    expectStatus("p + q = p + q", planes, "failed", /holds whatever z/);
    const radial: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], family: "z = f(x^2 - y^2)", conditions: [] };
    expectStatus("yp + xq = 0", radial, "passed");
    expectStatus("yp - xq = 0", radial, "failed");
    expectStatus("p = f(x^2 - y^2)", radial, "failed", /still has the arbitrary function f/);
    const waves: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], family: "z = f(x + 2y) + g(x - 2y)", conditions: [], order: 2 };
    expectStatus("t = 4r", waves, "passed");
    expectStatus("z_{yy} = 4z_{xx}", waves, "passed");
    expectStatus("t = -4r", waves, "failed");
    expectStatus("q = 2p", waves, "failed", /order 1, but .* order 2/);
    // An implicit family (spheres of radius 3 centred on the plane z = 0): first order only.
    const spheres: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], family: "(x - a)^2 + (y - b)^2 + z^2 = 9", conditions: [] };
    expectStatus("z^2(p^2 + q^2 + 1) = 9", spheres, "passed");
    expectStatus("z^2(p^2 + q^2) = 9", spheres, "failed");
  });

  test("a verify block with both or neither of equation and family is invalid; pde runs as an mcq check", () => {
    expectStatus("u = 0", { type: "pde", function: "u", variables: ["x", "t"], conditions: [] }, "invalid", /exactly one of equation/);
    expectStatus("u = 0", { type: "pde", function: "u", variables: ["x", "t"], conditions: [], equation: "u = 1" }, "invalid", /no derivative of u/);
    const result = checkMultipleChoice(
      [
        { latex: "xp = yq", correct: true },
        { latex: "yp = xq", correct: false },
      ],
      { type: "mcq", check: { type: "pde", function: "z", variables: ["x", "y"], family: "z = f(xy)", conditions: [] } },
      context,
    );
    assert.equal(result.status, "passed", result.message);
  });
});

describe("answer form for complex numbers (form: cartesian | polar | exponential)", () => {
  const polar: AnswerCheckVerify = { type: "evaluate", expression: "-1 + i", form: "polar", argumentRange: "(-\\pi, \\pi]" };
  const exponential: AnswerCheckVerify = { type: "evaluate", expression: "-1 + i", form: "exponential", argumentRange: "(-\\pi, \\pi]" };
  const cartesian: AnswerCheckVerify = { type: "evaluate", expression: "\\frac{5}{1 - 2i}", form: "cartesian" };

  test("polar: r(cos θ + i sin θ) with r > 0 and θ in the stated range", () => {
    expectStatus("\\sqrt{2}\\left(\\cos\\frac{3\\pi}{4} + i\\sin\\frac{3\\pi}{4}\\right)", polar, "passed", /polar form/);
    expectStatus("z = \\sqrt{2}\\cdot\\left(\\cos\\left(\\frac{3\\pi}{4}\\right) + i\\sin\\left(\\frac{3\\pi}{4}\\right)\\right)", polar, "passed");
    expectStatus("\\sqrt{2}\\left(\\cos 135^\\circ + i\\sin 135^\\circ\\right)", polar, "passed");
    expectStatus("-1 + i", polar, "failed", /value is right, but .* polar form/);
    expectStatus("\\sqrt{2}e^{3i\\pi/4}", polar, "failed", /polar form/);
    expectStatus("-\\sqrt{2}\\left(\\cos\\left(-\\frac{\\pi}{4}\\right) + i\\sin\\left(-\\frac{\\pi}{4}\\right)\\right)", polar, "failed", /r must be positive/);
    expectStatus("\\sqrt{2}\\left(\\cos\\frac{11\\pi}{4} + i\\sin\\frac{11\\pi}{4}\\right)", polar, "failed", /argument θ = 8\.63938 isn't in/);
    expectStatus("\\sqrt{2}\\left(\\cos\\frac{\\pi}{4} + i\\sin\\frac{\\pi}{4}\\right)", polar, "failed", /expected/); // the wrong value fails on value first
  });

  test("exponential: re^{iθ} with r > 0", () => {
    expectStatus("\\sqrt{2}e^{3i\\pi/4}", exponential, "passed");
    expectStatus("\\sqrt{2}e^{i\\frac{3\\pi}{4}}", exponential, "passed");
    expectStatus("\\sqrt{2}\\exp\\left(\\frac{3\\pi i}{4}\\right)", exponential, "passed");
    expectStatus("-1 + i", exponential, "failed", /exponential form/);
    expectStatus("\\sqrt{2}e^{-5i\\pi/4}", exponential, "failed", /isn't in/);
    expectStatus("-\\sqrt{2}e^{-i\\pi/4}", exponential, "failed", /r must be positive/);
  });

  test("cartesian: a + ib with nothing left to work out", () => {
    expectStatus("1 + 2i", cartesian, "passed", /a \+ ib/);
    expectStatus("2i + 1", cartesian, "passed");
    expectStatus("\\frac{5}{5} + \\frac{10}{5}i", cartesian, "passed");
    expectStatus("\\frac{5}{1 - 2i}", cartesian, "failed", /a \+ ib/);
    expectStatus("\\frac{5 + 10i}{5}", cartesian, "failed", /a \+ ib/);
    expectStatus("\\sqrt{5}e^{i\\tan^{-1}2}", cartesian, "failed", /a \+ ib/);
    expectStatus("\\sqrt{-1} \\cdot 2 + 1", cartesian, "failed", /a \+ ib/);
    expectStatus("1 + 3i", cartesian, "failed", /expected/);
    // A form on equivalent, and with no form the value alone decides (as before).
    expectStatus("3 - 4i", { type: "equivalent", expected: "(2 - i)^2", form: "cartesian" }, "passed");
    expectStatus("(2 - i)^2", { type: "equivalent", expected: "(2 - i)^2", form: "cartesian" }, "failed", /a \+ ib/);
    expectStatus("\\frac{5}{1 - 2i}", { type: "evaluate", expression: "\\frac{5}{1 - 2i}" }, "passed");
  });
});

describe("students' answers as MathLive writes them: a function's implicit argument ends at ·, ×, ÷, +, −, = or another function", () => {
  test("brackets go in only where Compute Engine would read on", () => {
    assert.equal(bracketImplicitArguments("\\ln2\\cdot\\ln12"), "\\ln\\left(2\\right)\\cdot\\ln12");
    assert.equal(bracketImplicitArguments("\\cos t \\cdot 2"), "\\cos \\left(t\\right) \\cdot 2");
    assert.equal(bracketImplicitArguments("\\sin^{2}x\\times3"), "\\sin^{2}\\left(x\\right)\\times3");
    assert.equal(bracketImplicitArguments("\\log_{10}2\\cdot\\log_{10}5"), "\\log_{10}\\left(2\\right)\\cdot\\log_{10}5");
    assert.equal(bracketImplicitArguments("e^{x}\\sin x\\div2"), "e^{x}\\sin \\left(x\\right)\\div2");
    // Nothing to do: explicit brackets, juxtaposition, and arguments that already end at +, −, =, &, }.
    for (const unchanged of ["\\sin\\left(x\\right)\\cdot2", "\\sin(x)\\cdot 2", "\\sin 2x", "\\sin x y", "\\sin x + 1", "\\ln x - 1", "\\sin x = \\frac{1}{2}", "\\frac{\\sin x}{2}", "\\begin{pmatrix}\\cos t & -\\sin t\\\\ \\sin t & \\cos t\\end{pmatrix}", "\\sqrt{2}\\cdot3", "\\left|x\\right|\\cdot\\ln x"]) {
      assert.equal(bracketImplicitArguments(unchanged), unchanged, unchanged);
    }
  });

  test("MathLive output is read the conventional way", () => {
    const sameAs = (answer: string, expected: string) => expectStatus(answer, { type: "equivalent", expected }, "passed");
    const value = (answer: string, expression: string) => expectStatus(answer, { type: "evaluate", expression }, "passed");
    value("\\ln2\\cdot\\ln12", "\\ln(2)\\ln(12)"); // Compute Engine alone: ln(2 ln 12)
    value("\\ln 2 \\ln 12", "\\ln(2)\\ln(12)");
    value("\\sin30^{\\circ}\\cdot2", "1"); // Compute Engine alone: sin 60°
    value("\\log_{10}2\\cdot\\log_{10}5", "\\log_{10}(2)\\log_{10}(5)");
    sameAs("\\cos t\\cdot2", "2\\cos(t)"); // Compute Engine alone: cos 2t
    sameAs("\\cos t\\times2", "2\\cos(t)");
    sameAs("\\sin x\\div2", "\\frac{\\sin(x)}{2}"); // Compute Engine alone: sin(x/2)
    sameAs("e^{x}\\sin x\\cdot2", "2e^{x}\\sin(x)");
    sameAs("\\ln x\\cdot y", "y\\ln(x)");
    sameAs("\\sin^{-1}x\\cdot2", "2\\sin^{-1}(x)");
    sameAs("\\cos\\theta\\cdot\\left(1+\\sin\\theta\\right)", "\\cos(\\theta)(1 + \\sin(\\theta))");
    sameAs("\\frac{1}{2}\\sin\\left(2x\\right)", "\\sin(x)\\cos(x)");
    sameAs("\\left(x+1\\right)^{2}", "x^2 + 2x + 1");
    // Juxtaposition stays inside the argument, as in every textbook.
    sameAs("\\sin2x", "\\sin(2x)");
    sameAs("\\sin x y", "\\sin(xy)");
    // A unit vector is never part of an argument.
    expectStatus("\\sin t\\hat{i}+\\cos t\\hat{j}", { type: "matrix", operation: "value", expected: "\\begin{pmatrix}\\sin(t)\\\\ \\cos(t)\\end{pmatrix}" }, "passed");
    // A determinant typed with the keyboard's vmatrix key.
    value("\\begin{vmatrix}1 & 2\\\\ 3 & 4\\end{vmatrix}", "-2");
  });

  test("cosec (the Indian books' name) evaluates, and a scalar times a matrix is a matrix", () => {
    expectStatus("2", { type: "evaluate", expression: "\\cosec 30^\\circ" }, "passed");
    expectStatus("\\operatorname{cosec}30^{\\circ}", { type: "evaluate", expression: "2" }, "passed");
    expectStatus("\\operatorname{cosech}x\\cdot2", { type: "equivalent", expected: "\\frac{2}{\\sinh(x)}" }, "passed");
    const inverse: AnswerCheckVerify = { type: "matrix", operation: "inverse", of: "\\begin{pmatrix} 4 & -2 \\\\ -3 & 4 \\end{pmatrix}" };
    expectStatus("\\frac{1}{10}\\begin{pmatrix}4 & 2\\\\ 3 & 4\\end{pmatrix}", inverse, "passed");
    expectStatus("\\frac{1}{10}\\begin{bmatrix}4 & 2\\\\ 3 & 4\\end{bmatrix}", inverse, "passed");
    expectStatus("\\frac{1}{5}\\begin{pmatrix}4 & 2\\\\ 3 & 4\\end{pmatrix}", inverse, "failed");
    expectStatus("-\\begin{pmatrix}1\\\\ 2\\end{pmatrix}", { type: "matrix", operation: "value", expected: "\\begin{pmatrix}-1\\\\ -2\\end{pmatrix}" }, "passed");
  });

  test("\\frac{d^2}{dt^2} works inside evaluate with at, like the ∂ form", () => {
    expectStatus("12", { type: "evaluate", expression: "\\frac{d^2}{dt^2}\\left(t^3\\right)", at: { t: "2" } }, "passed");
    expectStatus("12", { type: "evaluate", expression: "\\left.\\frac{d^{2}}{dt^{2}}(t^3)\\right|_{t=2}" }, "passed");
    expectStatus("12", { type: "evaluate", expression: "\\frac{\\partial^2}{\\partial t^2}(t^3)", at: { t: "2" } }, "passed");
  });
});

describe("interval answers at double and triple roots", () => {
  const interval = (predicate: string): AnswerCheckVerify => ({ type: "interval", variable: "x", predicate });

  test("a touching root is a boundary: right answers pass, an answer that keeps the root fails", () => {
    expectStatus("(-1, 2) \\cup (2, \\infty)", interval("(x - 2)^2(x + 1) > 0"), "passed");
    expectStatus("(-1, \\infty)", interval("(x - 2)^2(x + 1) > 0"), "failed", /includes x = 2,/);
    expectStatus("(-1, 2)", interval("(x - 2)^2(x + 1) > 0"), "failed");
    expectStatus("[-1, \\infty)", interval("(x - 2)^2(x + 1) \\ge 0"), "passed");
    expectStatus("[-1, 2) \\cup (2, \\infty)", interval("(x - 2)^2(x + 1) \\ge 0"), "failed", /leaves out x = 2,/);
    expectStatus("\\{2\\}", interval("(x - 2)^2 \\le 0"), "passed");
    expectStatus("\\text{no solution}", interval("(x - 2)^2 \\le 0"), "failed");
  });

  test("triple roots and irrational double roots", () => {
    expectStatus("(-\\infty, -1) \\cup (2, \\infty)", interval("(x - 2)^3(x + 1) > 0"), "passed");
    expectStatus("(-1, \\sqrt{2}) \\cup (\\sqrt{2}, \\infty)", interval("(x - \\sqrt{2})^2(x + 1) > 0"), "passed");
    expectStatus("(-1, \\infty)", interval("(x - \\sqrt{2})^2(x + 1) > 0"), "failed", /includes x = 1\.41421/); // passed before: √2 was never tested
    expectStatus("x < -3 \\text{ or } x > -3", interval("(x + 3)^2 > 0"), "passed");
    expectStatus("\\mathbb{R} \\setminus \\{-3\\}", interval("(x + 3)^4 > 0"), "passed");
    expectStatus("\\mathbb{R}", interval("(x + 3)^4 > 0"), "failed");
  });
});

describe("limits of 0/0 forms that approach linearly", () => {
  const limit = (expression: string, to = "0"): AnswerCheckVerify => ({ type: "limit", expression, variable: "x", to, side: "both" });

  test("the two sides agree once the linear term is cancelled", () => {
    expectStatus("\\frac{1}{2}", limit("\\frac{e^{x} - 1 - x}{x^2}"), "passed"); // ½ + x/6 + …: "DNE" before
    expectStatus("\\frac{1}{2}", limit("\\frac{1}{x} - \\frac{1}{e^{x} - 1}"), "passed");
    expectStatus("-\\frac{1}{2}", limit("\\frac{\\ln(1 + x) - x}{x^2}"), "passed");
    expectStatus("-\\frac{1}{2}", limit("\\frac{1}{x - 1} - \\frac{1}{\\ln x}", "1"), "passed");
    expectStatus("\\text{DNE}", limit("\\frac{e^{x} - 1 - x}{x^2}"), "failed", /the limit exists: it is 0\.5/);
    expectStatus("\\frac{1}{3}", limit("\\frac{e^{x} - 1 - x}{x^2}"), "failed");
  });

  test("a real jump is still a limit that doesn't exist, however small", () => {
    expectStatus("\\text{DNE}", limit("1 + 0.00001\\frac{|x|}{x}"), "passed");
    expectStatus("1", limit("1 + 0.00001\\frac{|x|}{x}"), "failed");
    expectStatus("\\text{DNE}", limit("\\frac{|x|}{x}"), "passed");
  });
});

// Compute Engine declares every unknown name it reads, with the type of its first use. On one
// shared engine that made verdicts depend on what was read before: after a PDE family with an
// arbitrary f, the class frequency f of "6 + 11 + f + 9 + 7 = 50" no longer read (and the other
// way round, f(x² − y²) read as f times x² − y²). Every reading and every check now runs in a
// scope of its own (mathEngine.ts withIsolatedScope).
describe("one reading or check can't change how the next reads a name", () => {
  const frequency: AnswerCheckVerify = { type: "solutions", equations: ["6 + 11 + f + 9 + 7 = 50"], variables: ["f"], expectedCount: 1 };
  const radial: PdeVerify = { type: "pde", function: "z", variables: ["x", "y"], family: "z = f(x^2 - y^2)", conditions: [] };

  test("f as a PDE's arbitrary function, then as a number, then as a function again", () => {
    expectStatus("f = 17", frequency, "passed");
    expectStatus("yp + xq = 0", radial, "passed");
    expectStatus("f = 17", frequency, "passed");
    expectStatus("f = 18", frequency, "failed");
    expectStatus("yp + xq = 0", radial, "passed");
    expectStatus("yp - xq = 0", radial, "failed");
  });

  test("reading a student's f(x) or a tutor's g(t) leaves f and g free", () => {
    assert.equal(readLatex("f(x) = x^2").ok, false, "f(x) is still an unknown function in an answer");
    assert.equal(readLatex("g(t) + 1").ok, false);
    expectStatus("f = 17", frequency, "passed");
    const reading = readLatex("6 + 11 + f + 9 + 7");
    assert.ok(reading.ok);
    assert.equal(numericValue(reading.expression.subs({ f: 17 }))?.re, 50);
  });

  test("a letter with a number for subscript is a constant: c_1(x + 1) is a product, read in any order", () => {
    const legendre: AnswerCheckVerify = { type: "ode", equation: "(x + 1)^2 y'' + (x + 1) y' - y = 0", variable: "x", function: "y", initial: [], constants: 2 };
    expectStatus("y = c_1(x + 1) + \\frac{c_2}{x + 1}", legendre, "passed");
    expectStatus("y = c_{1}(x + 1) + c_{2}(x + 1)^{-1}", legendre, "passed");
    expectStatus("y = c_1(x + 1)^2 + \\frac{c_2}{x + 1}", legendre, "failed");
    const product = readLatex("c_1(x + 1)");
    assert.ok(product.ok && product.expression.json !== undefined && JSON.stringify(product.expression.json).startsWith('["Multiply"'), JSON.stringify(product.ok && product.expression.json));
    assert.ok(readLatex("\\theta_1(x + 1)").ok);
    // f and g keep their subscripted forms as functions.
    assert.equal(readLatex("f_1(x)").ok, false);
  });
});
