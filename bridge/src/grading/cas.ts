// The CAS core: is this answer the same maths as that one? Phase 3's grading builds on it,
// and graph:check uses it (through verifyChecks.ts) to prove every item's answer right.
//
// Two expressions are compared in two steps (plan §6.3):
// 1. Compute Engine's identity check (`isIdenticallyEqual`): random sampling plus an
//    expand-and-simplify proof. It answers true, or "don't know"; it never proves a
//    difference for expressions with variables.
// 2. Our own numeric sampling at seeded points, at least 8 where both sides are real
//    numbers, avoiding singular points. A disagreement is re-checked at 21 digits so float
//    cancellation never fails a right answer. A Compute Engine "true" is still spot-checked
//    at 4 points, so a bug in either side shows up as a failure, never as a pass.
//
// Numbers are compared exactly (fractions, surds, π at 21 digits) unless the answer is a
// rounded decimal, which needs a stated tolerance or number of decimal places.

import { cleanLatex, textWords } from "./latexNotation.js";
import {
  boxMathJson,
  compileRealFunction,
  containsOperator,
  equationResidual,
  freeVariables,
  numericValue,
  preciseValueAt,
  readLatex,
  type ComplexValue,
  type Expression,
  type MathJsonExpression,
  type MathReading,
  type RealFunction,
} from "./mathEngine.js";
import {
  complexValuesMatch,
  defaultSampleRanges,
  exactTolerance,
  formatComplex,
  formatNumber,
  formatPoint,
  numbersMatch,
  numericCalculusTolerance,
  sampleValue,
  samplingTolerance,
  seededRandom,
  type NumericTolerance,
  type SampleRange,
} from "./numericSampling.js";
import type { RealSet } from "./intervalAnswers.js";

export { readLatex, cleanLatex, textWords };
export type { Expression, MathReading };

/** passed: proven right; failed: proven wrong; invalid: couldn't be checked (bad LaTeX or verify block); manual: not checked by code. */
export type CheckStatus = "passed" | "failed" | "invalid" | "manual";

export interface CheckResult {
  status: CheckStatus;
  message: string;
}

export const passed = (message: string): CheckResult => ({ status: "passed", message });
export const failed = (message: string): CheckResult => ({ status: "failed", message });
export const invalid = (message: string): CheckResult => ({ status: "invalid", message });

export interface SamplingOptions {
  /** Seeds the sample points, so the same check always gives the same verdict. */
  seed: string;
  /** Where each variable may be sampled (from verify.domain). */
  domains?: Readonly<Record<string, RealSet>>;
  tolerance?: NumericTolerance;
}

const requiredAgreements = 8;
const spotChecksAfterProof = 4;
const maximumAttempts = 90;

/** Labels an answer may start with, dropped before checking: "y =", "f(x) =", "\frac{dy}{dx} =", "A^{-1} =", "F(s) =". */
const answerLabelPattern = new RegExp(
  "^\\s*(?:" +
    [
      "[A-Za-z](?:_\\{?[A-Za-z0-9]+\\}?)?(?:'+|\\^\\{\\\\prime+\\})?(?:\\^\\{?-1\\}?|\\^\\{?T\\}?)?(?:\\s*\\(\\s*[a-z](?:\\s*,\\s*[a-z])*\\s*\\))?",
      "\\\\(?:alpha|beta|gamma|theta|lambda|mu|phi|omega)(?:_\\{?[A-Za-z0-9]+\\}?)?",
      "\\\\frac\\{\\s*(?:d|\\\\partial)(?:\\^\\{?\\d\\}?)?\\s*[a-zA-Z]?\\s*\\}\\{\\s*(?:d|\\\\partial)\\s*[a-z](?:\\^\\{?\\d\\}?)?(?:\\s*(?:d|\\\\partial)\\s*[a-z])*\\s*\\}",
      "\\\\mathcal\\{L\\}(?:\\^\\{?-1\\}?)?\\s*\\\\(?:left\\\\)?\\{[^=]*?\\\\(?:right\\\\)?\\}",
      "\\\\det\\s*\\(?[A-Z]\\)?",
      "\\|\\s*[A-Z]\\s*\\|",
      "\\\\(?:operatorname|text|mathrm)\\{(?:adj|rank|tr)\\}\\s*\\(?[A-Z]\\)?",
    ].join("|") +
    ")\\s*=(?!=)",
);

/** Drops a leading label like "y =" or "\frac{dy}{dx} =" from an answer that should be a value or expression. */
export function stripAnswerLabel(latex: string): string {
  const cleaned = cleanLatex(latex);
  const match = answerLabelPattern.exec(cleaned);
  if (!match) return cleaned;
  const rest = cleaned.slice(match[0].length);
  return rest.includes("=") ? cleaned : rest.trim();
}

/** Reads an answer that should be one value or expression (a leading label is allowed). */
export function readAnswerExpression(latex: string): MathReading {
  const reading = readLatex(stripAnswerLabel(latex));
  if (reading.ok && reading.expression.operator === "Equal") {
    return { ok: false, latex, error: "is an equation, but a value or expression was expected" };
  }
  return reading;
}

/** True when the answer is written with a decimal point (a rounded value, unless it's exact like 0.75). */
export function isDecimalAnswer(latex: string): boolean {
  return /(^|[^0-9])\d*\.\d/.test(cleanLatex(latex));
}

export interface NumericAnswerSpec {
  /** |answer − expected| ≤ tolerance. */
  tolerance?: number;
  /** The answer is the expected value rounded to this many decimal places. */
  decimals?: number;
  /** A bare number in the answer means degrees (30 → 30°). */
  angleInDegrees?: boolean;
}

/** An expected number: exact (an expression Compute Engine evaluates to 21 digits) or computed numerically. */
export type ExpectedNumber =
  | { kind: "exact"; value: ComplexValue; description: string }
  | { kind: "approximate"; value: ComplexValue; description: string };

export function exactNumber(expression: Expression): ExpectedNumber | undefined {
  const value = numericValue(expression);
  if (!value) return undefined;
  return { kind: "exact", value, description: formatComplex(value) };
}

/**
 * Compares a numeric answer with an expected number. Exact answers (fractions, surds, π)
 * must match to 13 significant digits; a decimal answer must be exactly right (0.75 for
 * 3/4) or within the stated tolerance / decimal places.
 */
export function compareNumericAnswer(answerLatex: string, expected: ExpectedNumber, spec: NumericAnswerSpec = {}): CheckResult {
  const reading = readAnswerExpression(answerLatex);
  if (!reading.ok) return invalid(`the answer “${answerLatex}” ${reading.error}`);
  const variables = freeVariables(reading.expression);
  if (variables.length > 0) return failed(`the answer still has the variable${variables.length > 1 ? "s" : ""} ${variables.join(", ")}; a number was expected`);
  let answerValue = numericValue(reading.expression);
  if (!answerValue) return failed(`the answer “${answerLatex}” isn't a finite number`);
  if (spec.angleInDegrees && !/\\circ|\\degree/.test(answerLatex)) {
    answerValue = { re: (answerValue.re * Math.PI) / 180, im: (answerValue.im * Math.PI) / 180 };
  }
  const shown = `${formatComplex(answerValue)} (expected ${expected.description})`;
  if (spec.decimals !== undefined) {
    const allowed = 0.5 * 10 ** -spec.decimals + 1e-12 * Math.max(1, Math.abs(expected.value.re));
    if (Math.abs(answerValue.re - expected.value.re) <= allowed && Math.abs(answerValue.im - expected.value.im) <= allowed) {
      return passed(`equals the expected value to ${spec.decimals} decimal places`);
    }
    return failed(`the answer is ${shown}, which isn't the expected value rounded to ${spec.decimals} decimal places`);
  }
  if (spec.tolerance !== undefined) {
    const distance = Math.hypot(answerValue.re - expected.value.re, answerValue.im - expected.value.im);
    if (distance <= spec.tolerance) return passed(`within ${spec.tolerance} of the expected value`);
    return failed(`the answer is ${shown}, more than ${spec.tolerance} away`);
  }
  const tolerance = expected.kind === "exact" ? exactTolerance : numericCalculusTolerance;
  if (complexValuesMatch(answerValue, expected.value, tolerance)) {
    return passed(expected.kind === "exact" ? "equals the expected value exactly" : "matches the numerically computed value");
  }
  if (isDecimalAnswer(answerLatex) && complexValuesMatch(answerValue, expected.value, { absolute: 1e-2, relative: 1e-2 })) {
    return failed(`the answer is ${shown}: a rounded decimal needs verify.decimals or verify.tolerance`);
  }
  return failed(`the answer is ${shown}`);
}

/** Expressions with no variables are compared as numbers; otherwise by identity, then sampling. */
export function compareExpressions(answer: Expression, expected: Expression, options: SamplingOptions): CheckResult {
  const variables = unionOfVariables([answer, expected]);
  if (variables.length === 0) {
    const answerValue = numericValue(answer);
    const expectedValue = numericValue(expected);
    if (!expectedValue) return invalid("the expected value isn't a finite number");
    if (!answerValue) return failed("the answer isn't a finite number");
    if (complexValuesMatch(answerValue, expectedValue, options.tolerance ?? exactTolerance)) return passed("equal values");
    return failed(`the answer is ${formatComplex(answerValue)} but the expected value is ${formatComplex(expectedValue)}`);
  }

  const proven = provenIdentical(answer, expected);
  const answerFunction = compileRealFunction(answer);
  const expectedFunction = compileRealFunction(expected);
  const sampling = sampleAndCompare(answerFunction, expectedFunction, variables, options, proven ? spotChecksAfterProof : requiredAgreements, (point) => ({
    answer: preciseValueAt(answer, point),
    expected: preciseValueAt(expected, point),
  }));
  if (sampling.disagreement) {
    const prefix = proven ? "Compute Engine called them identical, but they differ" : "they differ";
    return failed(`${prefix} at ${sampling.disagreement}`);
  }
  if (proven) return passed("Compute Engine proved them identical (spot-checked numerically)");
  if (sampling.agreements >= requiredAgreements) {
    if (sampling.domainMismatches > 0.2 * (sampling.agreements + sampling.domainMismatches)) {
      return failed(`they're defined for different values: ${sampling.domainWitness} (restrict verify.domain if that's intended)`);
    }
    return passed(`equal at ${sampling.agreements} sample points`);
  }
  if (sampling.domainMismatches > 0) return failed(`they're defined for different values: ${sampling.domainWitness}`);
  return invalid(
    `could compare them at only ${sampling.agreements} sample points: both are undefined almost everywhere tried; give verify.domain`,
  );
}

function provenIdentical(answer: Expression, expected: Expression): boolean {
  // Large expressions can make the symbolic proof slow; sampling alone decides those.
  if (JSON.stringify(answer.json).length + JSON.stringify(expected.json).length > 3000) return false;
  // With an integral, Compute Engine's proof samples through its own numeric integration:
  // seconds per call, and wrong for nested integrals. Our sampling (quadrature) decides.
  if (containsOperator(answer.json, "Integrate") || containsOperator(expected.json, "Integrate")) return false;
  try {
    return answer.isIdenticallyEqual(expected) === true;
  } catch {
    return false;
  }
}

export function unionOfVariables(expressions: readonly Expression[]): string[] {
  const names = new Set<string>();
  for (const expression of expressions) for (const name of freeVariables(expression)) names.add(name);
  return [...names].sort();
}

interface SamplingOutcome {
  agreements: number;
  domainMismatches: number;
  disagreement?: string;
  domainWitness?: string;
}

/**
 * Evaluates two real functions at seeded points until `needed` points agree, a point
 * disagrees, or the attempts run out. `precise` re-evaluates a disagreeing point at 21
 * digits, so floating-point cancellation is never mistaken for a wrong answer.
 */
export function sampleAndCompare(
  answerFunction: RealFunction,
  expectedFunction: RealFunction,
  variables: readonly string[],
  options: SamplingOptions,
  needed = requiredAgreements,
  precise?: (point: Record<string, number>) => { answer?: ComplexValue; expected?: ComplexValue },
): SamplingOutcome {
  const random = seededRandom(`${options.seed}|${variables.join(",")}`);
  const tolerance = options.tolerance ?? samplingTolerance;
  const outcome: SamplingOutcome = { agreements: 0, domainMismatches: 0 };
  for (let attempt = 0; attempt < maximumAttempts && outcome.agreements < needed; attempt += 1) {
    const stage = attempt < 40 ? 0 : attempt < 70 ? 1 : 2;
    const point = samplePoint(random, variables, defaultSampleRanges[stage], options);
    if (!point) continue;
    const answerValue = answerFunction(point);
    const expectedValue = expectedFunction(point);
    const answerDefined = Number.isFinite(answerValue);
    const expectedDefined = Number.isFinite(expectedValue);
    if (answerDefined && expectedDefined) {
      if (Math.max(Math.abs(answerValue), Math.abs(expectedValue)) > 1e10) continue; // too near a pole to compare
      if (numbersMatch(answerValue, expectedValue, tolerance)) {
        outcome.agreements += 1;
        continue;
      }
      const recheck = precise?.(point);
      if (recheck?.answer && recheck.expected && complexValuesMatch(recheck.answer, recheck.expected, tolerance)) {
        outcome.agreements += 1;
        continue;
      }
      outcome.disagreement = `${formatPoint(point)}: the answer gives ${formatNumber(answerValue)} but the expected value is ${formatNumber(expectedValue)}`;
      return outcome;
    }
    if (answerDefined !== expectedDefined) {
      outcome.domainMismatches += 1;
      outcome.domainWitness ??= answerDefined
        ? `at ${formatPoint(point)} the answer is ${formatNumber(answerValue)} but the expected expression is undefined`
        : `at ${formatPoint(point)} the answer is undefined but the expected value is ${formatNumber(expectedValue)}`;
    }
  }
  return outcome;
}

/** A sample point for `variables`, inside their verify.domain sets when given. */
export function samplePoint(
  random: () => number,
  variables: readonly string[],
  range: SampleRange,
  options: Pick<SamplingOptions, "domains">,
): Record<string, number> | undefined {
  const point: Record<string, number> = {};
  for (const variable of variables) {
    const domain = options.domains?.[variable];
    let value: number | undefined;
    for (let attempt = 0; attempt < 40 && value === undefined; attempt += 1) {
      const candidate = sampleValue(random, range);
      if (!domain || domain.contains(candidate)) value = candidate;
    }
    if (value === undefined) return undefined;
    point[variable] = value;
  }
  return point;
}

/**
 * Two equations are the same when one is a non-zero constant multiple of the other
 * (y = 2x + 3 and 2x − y + 3 = 0): the ratio of their residuals is the same everywhere.
 */
export function compareEquations(answer: Expression, expected: Expression, options: SamplingOptions): CheckResult {
  const answerResidual = equationResidual(answer);
  const expectedResidual = equationResidual(expected);
  if (!answerResidual || !expectedResidual) return invalid("both sides must be equations");
  const variables = unionOfVariables([answerResidual, expectedResidual]);
  if (variables.length === 0) return invalid("the equations have no variables");
  const answerFunction = compileRealFunction(answerResidual);
  const expectedFunction = compileRealFunction(expectedResidual);
  const random = seededRandom(`${options.seed}|equation`);
  let ratio: number | undefined;
  let agreements = 0;
  for (let attempt = 0; attempt < maximumAttempts && agreements < requiredAgreements; attempt += 1) {
    const point = samplePoint(random, variables, defaultSampleRanges[attempt < 60 ? 0 : 1], options);
    if (!point) continue;
    const answerValue = answerFunction(point);
    const expectedValue = expectedFunction(point);
    if (!Number.isFinite(answerValue) || !Number.isFinite(expectedValue)) continue;
    if (Math.abs(expectedValue) < 1e-9) {
      if (Math.abs(answerValue) < 1e-7) continue;
      return failed(`at ${formatPoint(point)} the expected equation holds but the answer's doesn't`);
    }
    const pointRatio = answerValue / expectedValue;
    if (Math.abs(pointRatio) < 1e-12) return failed(`at ${formatPoint(point)} the answer's equation holds but the expected one doesn't`);
    if (ratio === undefined) ratio = pointRatio;
    else if (!numbersMatch(pointRatio, ratio, samplingTolerance)) {
      return failed(`they describe different sets of points (checked at ${formatPoint(point)})`);
    }
    agreements += 1;
  }
  if (agreements < requiredAgreements) return invalid(`could compare the equations at only ${agreements} points`);
  return passed("the same equation, up to a constant multiple");
}

/**
 * Reads `latex` (a verify block's expression) or fails with a message naming `what`.
 * Derivative operators in it (\frac{\partial}{\partial r}(r\cos\theta) inside a Jacobian) are
 * worked out symbolically first, so the result compiles to a fast function.
 */
export function readExpressionOrExplain(latex: string, what: string): { expression: Expression } | { problem: CheckResult } {
  const reading = readLatex(latex);
  if (!reading.ok) return { problem: invalid(`${what} “${latex}” ${reading.error}`) };
  let expression = reading.expression;
  if (containsOperator(expression.json, "D")) {
    // \frac{d^2}{dt^2}(f) reads as D(D(f, t), t), which Compute Engine can't evaluate;
    // \frac{\partial^2}{\partial t^2}(f) reads as D(f, t, t), which it can. Make them one form.
    const flattened = flattenNestedDerivatives(expression.json);
    if (flattened !== expression.json) expression = boxMathJson(flattened);
    try {
      expression = expression.evaluate();
    } catch {
      // Left as it is: Compute Engine's interpreter still differentiates before substituting.
    }
  }
  return { expression };
}

/** D(D(f, x), y) → D(f, x, y), the form Compute Engine evaluates; the same object when there's nothing to flatten. */
export function flattenNestedDerivatives(json: MathJsonExpression): MathJsonExpression {
  if (!Array.isArray(json)) return json;
  const operands = (json.slice(1) as MathJsonExpression[]).map(flattenNestedDerivatives);
  const changed = operands.some((operand, index) => operand !== json[index + 1]);
  if (json[0] === "D" && Array.isArray(operands[0]) && operands[0][0] === "D") {
    const inner = operands[0] as MathJsonExpression[];
    if (!(Array.isArray(inner[1]) && inner[1][0] === "Function")) return ["D", ...(inner.slice(1) as MathJsonExpression[]), ...operands.slice(1)] as MathJsonExpression;
  }
  return changed ? ([json[0], ...operands] as MathJsonExpression) : json;
}

/** A constant's real value, for limits and bounds written in LaTeX (\infty and -\infty included). */
export function readRealConstant(latex: string): { value: number } | { error: string } {
  const reading = readLatex(latex);
  if (!reading.ok) return { error: reading.error };
  const json = reading.expression.json;
  if (json === "PositiveInfinity") return { value: Infinity };
  if (json === "NegativeInfinity" || (Array.isArray(json) && json[0] === "Negate" && json[1] === "PositiveInfinity")) return { value: -Infinity };
  if (reading.expression.unknowns.length > 0) return { error: `has the variable ${reading.expression.unknowns.join(", ")}; a number was expected` };
  const value = numericValue(reading.expression);
  if (!value || Math.abs(value.im) > 1e-12) return { error: "isn't a real number" };
  return { value: value.re };
}

