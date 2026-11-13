// The form a complex-number answer is written in (verify `form:` on evaluate and equivalent):
//
//   cartesian     a + ib: a real number, an imaginary term (a real number times i), or one of each
//   polar         r(cos θ + i sin θ), r > 0, the same real θ in both
//   exponential   r e^{iθ}, r > 0, θ real
//
// The value is checked by the verify type as usual; this only says whether the answer is
// *written* in the asked-for form, so √2(cos π/4 + i sin π/4) isn't accepted as 1 + i when the
// question asks for a + ib, and 1 + i isn't accepted when it asks for polar form. Compute
// Engine's canonical form evaluates as it reads (1/(2 + i) becomes 2/5 − i/5), so the answer
// is read without canonicalisation here, which keeps its shape.

import { failed, passed, stripAnswerLabel, type CheckResult } from "./cas.js";
import { readRealSet } from "./intervalAnswers.js";
import { bracketImplicitArguments, cleanLatex } from "./latexNotation.js";
import { boxMathJson, computeEngine, numericValue, type MathJsonExpression } from "./mathEngine.js";
import { formatNumber } from "./numericSampling.js";

import type { ComplexForm } from "./verifyTypes.js";

export { complexForms, type ComplexForm } from "./verifyTypes.js";

const formNames: Record<ComplexForm, string> = {
  cartesian: "the form a + ib",
  polar: "polar form r(cos θ + i sin θ) with r > 0",
  exponential: "exponential form re^{iθ} with r > 0",
};

/** The real numbers an answer in `form` is made of: θ for polar and exponential. */
export type FormReading = { ok: true; argument?: number } | { ok: false; reason: string };

/**
 * Whether `answerLatex` is written in `form` (and, with `argumentRange` like '(-\pi, \pi]', has
 * its argument there). Passed or failed; the value itself is the verify type's business.
 */
export function checkComplexForm(answerLatex: string, form: ComplexForm, argumentRange?: string): CheckResult {
  const reading = readComplexForm(answerLatex, form);
  if (!reading.ok) return failed(`the value is right, but the answer isn't written in ${formNames[form]}: ${reading.reason}`);
  if (argumentRange !== undefined && reading.argument !== undefined) {
    const range = readRealSet(argumentRange, "theta");
    if (range.ok && !range.set.contains(reading.argument)) {
      return failed(`the value is right, but its argument θ = ${formatNumber(reading.argument)} isn't in ${argumentRange}`);
    }
  }
  return passed(`written in ${formNames[form]}`);
}

/** Reads the answer's shape: is it in `form`, and what is its argument? */
export function readComplexForm(answerLatex: string, form: ComplexForm): FormReading {
  let json: MathJsonExpression;
  try {
    json = computeEngine().parse(bracketImplicitArguments(stripAnswerLabel(cleanLatex(answerLatex))), { form: "raw" }).json;
  } catch (error) {
    return { ok: false, reason: `it can't be read (${(error as Error).message})` };
  }
  const tree = tidy(json);
  switch (form) {
    case "cartesian":
      return isCartesian(tree) ? { ok: true } : { ok: false, reason: "write it as a real number plus a real number times i, with no i left inside a bracket, fraction, root or power" };
    case "polar":
      return readPolar(tree);
    case "exponential":
      return readExponential(tree);
  }
}

// ── the raw tree ────────────────────────────────────────────────────────────

// The non-canonical parse, made regular: juxtaposition and \cdot are products, brackets
// disappear, a − b is a + (−b), and i and e are the imaginary unit and Euler's number.
function tidy(json: MathJsonExpression): MathJsonExpression {
  if (json === "i") return "ImaginaryUnit";
  if (json === "e") return "ExponentialE";
  if (!Array.isArray(json)) return json;
  const [head, ...rest] = json as [string, ...MathJsonExpression[]];
  const operands = rest.map(tidy);
  if (head === "Delimiter" && operands.length === 1) return operands[0];
  if (head === "InvisibleOperator" || head === "Multiply") return ["Multiply", ...operands.flatMap((operand) => (Array.isArray(operand) && operand[0] === "Multiply" ? (operand.slice(1) as MathJsonExpression[]) : [operand]))];
  if (head === "Subtract" && operands.length === 2) return ["Add", operands[0], ["Negate", operands[1]]];
  if (head === "Add") return ["Add", ...operands.flatMap((operand) => (Array.isArray(operand) && operand[0] === "Add" ? (operand.slice(1) as MathJsonExpression[]) : [operand]))];
  return [head, ...operands] as MathJsonExpression;
}

const isImaginaryUnit = (node: MathJsonExpression) =>
  node === "ImaginaryUnit" || (Array.isArray(node) && node[0] === "Complex" && node[1] === 0 && node[2] === 1);

function mentionsImaginary(node: MathJsonExpression): boolean {
  if (isImaginaryUnit(node)) return true;
  if (Array.isArray(node) && node[0] === "Complex") return true;
  return Array.isArray(node) && (node.slice(1) as MathJsonExpression[]).some(mentionsImaginary);
}

/** The value of a real constant written without i (√2, π/4, −3/5, 60°), or undefined. */
function realValue(node: MathJsonExpression): number | undefined {
  if (mentionsImaginary(node)) return undefined;
  let value;
  try {
    value = numericValue(boxMathJson(node));
  } catch {
    return undefined;
  }
  if (!value || Math.abs(value.im) > 1e-12 * Math.max(1, Math.abs(value.re))) return undefined; // √(−49) has no i, but isn't real
  return value.re;
}

/** The factors of a product, with −x read as (−1)·x. */
function factorsOf(node: MathJsonExpression): MathJsonExpression[] {
  if (Array.isArray(node) && node[0] === "Negate" && node.length === 2) return [-1, ...factorsOf(node[1] as MathJsonExpression)];
  if (Array.isArray(node) && node[0] === "Multiply") return (node.slice(1) as MathJsonExpression[]).flatMap(factorsOf);
  return [node];
}

/** b in b·i: i times real numbers, possibly negated or divided by a real number (−\frac{i\pi}{6}). */
function imaginaryCoefficient(node: MathJsonExpression): number | undefined {
  if (isImaginaryUnit(node)) return 1;
  if (!Array.isArray(node)) return undefined;
  if (node[0] === "Negate" && node.length === 2) {
    const inner = imaginaryCoefficient(node[1] as MathJsonExpression);
    return inner === undefined ? undefined : -inner;
  }
  if (node[0] === "Divide" && node.length === 3) {
    const denominator = realValue(node[2] as MathJsonExpression);
    const numerator = imaginaryCoefficient(node[1] as MathJsonExpression);
    return denominator !== undefined && denominator !== 0 && numerator !== undefined ? numerator / denominator : undefined;
  }
  if (node[0] !== "Multiply") return undefined;
  let coefficient = 1;
  let imaginaryFactors = 0;
  for (const factor of node.slice(1) as MathJsonExpression[]) {
    const real = realValue(factor);
    if (real !== undefined) {
      coefficient *= real;
      continue;
    }
    const imaginary = imaginaryCoefficient(factor);
    if (imaginary === undefined) return undefined;
    imaginaryFactors += 1;
    coefficient *= imaginary;
  }
  return imaginaryFactors === 1 ? coefficient : undefined;
}

function isCartesian(node: MathJsonExpression): boolean {
  if (realValue(node) !== undefined) return true;
  if (imaginaryCoefficient(node) !== undefined) return true;
  if (!Array.isArray(node) || node[0] !== "Add" || node.length !== 3) return false;
  const [first, second] = [node[1] as MathJsonExpression, node[2] as MathJsonExpression];
  return (realValue(first) !== undefined && imaginaryCoefficient(second) !== undefined) || (imaginaryCoefficient(first) !== undefined && realValue(second) !== undefined);
}

// r · (cos θ + i sin θ), r > 0 (r may be left out when it's 1).
function readPolar(node: MathJsonExpression): FormReading {
  const factors = factorsOf(node);
  const sumIndex = factors.findIndex((factor) => Array.isArray(factor) && factor[0] === "Add");
  if (sumIndex < 0) return { ok: false, reason: "there is no bracket (cos θ + i sin θ)" };
  const modulus = factors.filter((_, index) => index !== sumIndex).reduce<number | undefined>((product, factor) => {
    const value = realValue(factor);
    return product === undefined || value === undefined ? undefined : product * value;
  }, 1);
  if (modulus === undefined) return { ok: false, reason: "r must be a real number" };
  if (!(modulus > 0)) return { ok: false, reason: `r is ${formatNumber(modulus)}, but the modulus r must be positive` };
  const sum = factors[sumIndex] as unknown as MathJsonExpression[];
  if (sum.length !== 3) return { ok: false, reason: "the bracket must be cos θ + i sin θ" };
  const terms = [sum[1], sum[2]] as MathJsonExpression[];
  const cosine = terms.find((term) => Array.isArray(term) && term[0] === "Cos");
  const sineTerm = terms.find((term) => term !== cosine);
  if (!cosine || !sineTerm) return { ok: false, reason: "the bracket must be cos θ + i sin θ" };
  const sineFactors = factorsOf(sineTerm);
  const sine = sineFactors.find((factor) => Array.isArray(factor) && factor[0] === "Sin");
  if (!sine || sineFactors.length !== 2 || !sineFactors.some(isImaginaryUnit)) return { ok: false, reason: "the bracket must be cos θ + i sin θ (+ i sin θ, not − i sin θ)" };
  const cosineArgument = realValue((cosine as unknown as MathJsonExpression[])[1]);
  const sineArgument = realValue((sine as unknown as MathJsonExpression[])[1]);
  if (cosineArgument === undefined || sineArgument === undefined) return { ok: false, reason: "θ must be a real number" };
  if (Math.abs(cosineArgument - sineArgument) > 1e-9 * Math.max(1, Math.abs(cosineArgument))) return { ok: false, reason: "cos and sin must have the same angle θ" };
  return { ok: true, argument: cosineArgument };
}

// r · e^{iθ}, r > 0 (r may be left out when it's 1); \exp(i\theta) too.
function readExponential(node: MathJsonExpression): FormReading {
  const factors = factorsOf(node);
  const isExponential = (factor: MathJsonExpression) => Array.isArray(factor) && ((factor[0] === "Power" && factor[1] === "ExponentialE") || factor[0] === "Exp");
  const powers = factors.filter(isExponential);
  if (powers.length !== 1) return { ok: false, reason: "there must be one e^{iθ}" };
  const power = powers[0] as unknown as MathJsonExpression[];
  const exponent = power[0] === "Exp" ? power[1] : power[2];
  const argument = imaginaryCoefficient(exponent);
  if (argument === undefined) return { ok: false, reason: "the exponent must be i times a real number θ" };
  const modulus = factors.filter((factor) => !isExponential(factor)).reduce<number | undefined>((product, factor) => {
    const value = realValue(factor);
    return product === undefined || value === undefined ? undefined : product * value;
  }, 1);
  if (modulus === undefined) return { ok: false, reason: "r must be a real number" };
  if (!(modulus > 0)) return { ok: false, reason: `r is ${formatNumber(modulus)}, but the modulus r must be positive` };
  return { ok: true, argument };
}
