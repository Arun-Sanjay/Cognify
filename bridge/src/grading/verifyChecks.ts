// One check per verify type: given an answer (LaTeX) and an item's verify block, is the
// answer right? graph:check runs these on every item's own answer and on every mcq choice;
// Phase 3 will run them on students' answers. Each check computes the truth independently
// of the item's answer (a derivative by Compute Engine, an integral by quadrature, a limit
// numerically, a matrix by mathjs) and says precisely why an answer fails.

import {
  compareEquations,
  compareExpressions,
  compareNumericAnswer,
  failed,
  invalid,
  passed,
  readAnswerExpression,
  readExpressionOrExplain,
  readRealConstant,
  sampleAndCompare,
  samplePoint,
  stripAnswerLabel,
  unionOfVariables,
  type CheckResult,
  type ExpectedNumber,
} from "./cas.js";
import { membershipChanges, nicePointsNear, readCondition, readDomainOf, readRealSet, type RealSet } from "./intervalAnswers.js";
import { cleanLatex, rewriteBareUnitStep, textWords } from "./latexNotation.js";
import {
  boxMathJson,
  compileRealFunction,
  containsOperator,
  equationResidual,
  equationSides,
  freeVariables,
  numericValue,
  operandsOf,
  preciseValueAt,
  readLatex,
  substitute,
  symbolNameOf,
  symbolicDerivative,
  withIsolatedScope,
  type ComplexValue,
  type Expression,
  type MathJsonExpression,
  type RealFunction,
} from "./mathEngine.js";
import {
  adjugate,
  asVector,
  determinant,
  dimensions,
  eigenvalues,
  evaluateMatrix,
  formatMatrix,
  identity,
  isSquare,
  matricesMatch,
  matrixFromExpression,
  matrixProduct,
  matrixVariables,
  rank,
  readMatrix,
  transpose,
  type NumericMatrix,
  type SymbolicMatrix,
} from "./matrixAnswers.js";
import { estimateLimit, findRealRoots, integrateAdaptiveSimpson, numericDerivative, type LimitEstimate } from "./numericCalculus.js";
import {
  complexValuesMatch,
  defaultSampleRanges,
  formatComplex,
  formatNumber,
  formatPoint,
  numbersMatch,
  numericCalculusTolerance,
  sampleValue,
  seededRandom,
  type NumericTolerance,
} from "./numericSampling.js";
import { readSolutionList, unexpectedSymbols, type SolutionAssignment } from "./solutionLists.js";
import { checkComplexForm } from "./complexForms.js";
import { checkPde } from "./pdeChecks.js";
import type {
  AnyAnswerCheckVerify,
  AnyMcqVerify,
  AnyVerifyBlock,
  AntiderivativeVerify,
  ComplexAnswerForm,
  DefiniteIntegralVerify,
  DerivativeVerify,
  EquivalentVerify,
  EvaluateVerify,
  InverseLaplaceVerify,
  LaplaceVerify,
  LimitVerify,
  MatrixVerify,
  OdeVerify,
  SolutionsVerify,
  SubstituteVerify,
  TaylorVerify,
  VariableDomains,
  IntervalVerify,
} from "./verifyTypes.js";

export interface CheckContext {
  /** Seeds every sample point (the item id), so verdicts are reproducible. */
  seed: string;
}

/**
 * Runs `verify` (any type but mcq and manual; pde included) on one answer. Never throws. Runs in a
 * Compute Engine scope of its own (mathEngine.ts withIsolatedScope), so what one check declares,
 * such as f as a PDE's arbitrary function, can't change how the next reads f.
 */
export function checkAnswer(answerLatex: string, verify: AnyAnswerCheckVerify, context: CheckContext): CheckResult {
  return withIsolatedScope(() => checkAnswerInScope(answerLatex, verify, context));
}

function checkAnswerInScope(answerLatex: string, verify: AnyAnswerCheckVerify, context: CheckContext): CheckResult {
  try {
    switch (verify.type) {
      case "evaluate":
        return withForm(checkEvaluate(answerLatex, verify), answerLatex, verify);
      case "equivalent":
        return withForm(checkEquivalent(answerLatex, verify, context), answerLatex, verify);
      case "substitute":
        return checkSubstitute(answerLatex, verify);
      case "solutions":
        return checkSolutions(answerLatex, verify);
      case "derivative":
        return checkDerivative(answerLatex, verify, context);
      case "antiderivative":
        return checkAntiderivative(answerLatex, verify, context);
      case "definite_integral":
        return checkDefiniteIntegral(answerLatex, verify);
      case "limit":
        return checkLimit(answerLatex, verify);
      case "matrix":
        return checkMatrix(answerLatex, verify, context);
      case "interval":
        return checkInterval(answerLatex, verify, context);
      case "ode":
        return checkOde(answerLatex, verify, context);
      case "laplace":
      case "inverse_laplace":
        return checkLaplace(answerLatex, verify, context);
      case "taylor":
        return checkTaylor(answerLatex, verify, context);
      case "pde":
        return checkPde(answerLatex, verify, context);
    }
  } catch (error) {
    return invalid(`the check crashed: ${(error as Error).message}`);
  }
}

// A right value must also be written in the asked-for form (a + ib, polar, exponential).
function withForm(result: CheckResult, answerLatex: string, verify: ComplexAnswerForm): CheckResult {
  if (result.status !== "passed" || verify.form === undefined) return result;
  const form = checkComplexForm(answerLatex, verify.form, verify.argumentRange);
  return form.status === "passed" ? passed(`${result.message}, ${form.message}`) : form;
}

export interface ChoiceToCheck {
  latex: string;
  correct: boolean;
}

export interface MultipleChoiceResult extends CheckResult {
  /** One result per choice, in order. */
  choices: CheckResult[];
}

export const choiceLetter = (index: number): string => String.fromCharCode(65 + index);

/** An mcq passes when its one correct choice passes `check` and every distractor fails it. */
export function checkMultipleChoice(choices: readonly ChoiceToCheck[], verify: AnyMcqVerify, context: CheckContext): MultipleChoiceResult {
  const results = choices.map((choice) => checkAnswer(choice.latex, verify.check, context));
  const correctIndices = choices.flatMap((choice, index) => (choice.correct ? [index] : []));
  if (correctIndices.length !== 1) {
    return { ...invalid(`needs exactly one choice with correct: true (it has ${correctIndices.length})`), choices: results };
  }
  const correctIndex = correctIndices[0];
  const correctResult = results[correctIndex];
  if (correctResult.status !== "passed") {
    const verb = correctResult.status === "invalid" ? "can't be checked" : "fails the check";
    return { status: correctResult.status, message: `the correct choice ${choiceLetter(correctIndex)} “${choices[correctIndex].latex}” ${verb}: ${correctResult.message}`, choices: results };
  }
  for (const [index, result] of results.entries()) {
    if (index === correctIndex) continue;
    if (result.status === "passed") {
      return { ...failed(`distractor ${choiceLetter(index)} “${choices[index].latex}” is also right (${result.message})`), choices: results };
    }
    if (result.status === "invalid") {
      return { ...invalid(`distractor ${choiceLetter(index)} “${choices[index].latex}” can't be checked: ${result.message}`), choices: results };
    }
  }
  return { ...passed(`choice ${choiceLetter(correctIndex)} passes and the ${choices.length - 1} distractors fail`), choices: results };
}

/** Any verify block: manual is not checked, mcq runs on the choices, everything else on the answer. */
export function checkVerifyBlock(
  verify: AnyVerifyBlock,
  answerLatex: string | undefined,
  choices: readonly ChoiceToCheck[] | undefined,
  context: CheckContext,
): CheckResult & { choices?: CheckResult[] } {
  if (verify.type === "manual") return { status: "manual", message: verify.reason ? `checked by a person: ${verify.reason}` : "checked by a person" };
  if (verify.type === "mcq") {
    if (!choices || choices.length === 0) return invalid("verify.type mcq needs choices");
    return checkMultipleChoice(choices, verify, context);
  }
  if (answerLatex === undefined || answerLatex.trim() === "") return invalid("has no answer to check");
  return checkAnswer(answerLatex, verify, context);
}

// ── evaluate ────────────────────────────────────────────────────────────────

function checkEvaluate(answerLatex: string, verify: EvaluateVerify): CheckResult {
  const read = readExpressionOrExplain(verify.expression, "verify.expression");
  if ("problem" in read) return read.problem;
  let expression = read.expression;
  if (verify.at) {
    const values: Record<string, Expression> = {};
    for (const [name, latex] of Object.entries(verify.at)) {
      const value = readExpressionOrExplain(latex, `verify.at.${name}`);
      if ("problem" in value) return value.problem;
      values[name] = value.expression;
    }
    expression = substitute(expression, values);
  }
  const leftover = freeVariables(expression);
  if (leftover.length > 0) return invalid(`verify.expression still has ${leftover.join(", ")}; give ${leftover.length > 1 ? "their values" : "its value"} in verify.at`);
  const value = numericValue(expression);
  if (!value) return invalid("verify.expression doesn't evaluate to a finite number");
  // Integrals, limits and sums are evaluated numerically by Compute Engine, not exactly.
  const numericOnly = ["Integrate", "Limit", "Sum", "Product", "D"].some((operator) => containsOperator(expression.json, operator));
  const expected: ExpectedNumber = numericOnly
    ? { kind: "approximate", value, description: formatComplex(value) }
    : { kind: "exact", value, description: formatComplex(value) };
  return compareNumericAnswer(answerLatex, expected, { tolerance: verify.tolerance, decimals: verify.decimals, angleInDegrees: verify.angle === "degrees" });
}

// ── equivalent ──────────────────────────────────────────────────────────────

function checkEquivalent(answerLatex: string, verify: EquivalentVerify, context: CheckContext): CheckResult {
  const expected = readExpressionOrExplain(verify.expected, "verify.expected");
  if ("problem" in expected) return expected.problem;
  const domains = readDomains(verify.domain);
  if ("problem" in domains) return domains.problem;
  const answer = readLatex(answerLatex);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  const options = { seed: context.seed, domains: domains.sets };
  if (expected.expression.operator === "Equal") {
    if (answer.expression.operator !== "Equal") return failed("the answer is an expression, but an equation was expected");
    return compareEquations(answer.expression, expected.expression, options);
  }
  let answerExpression = answer.expression;
  if (answerExpression.operator === "Equal") {
    const unlabelled = readAnswerExpression(answerLatex);
    if (!unlabelled.ok) return failed(`the answer is an equation, but an expression was expected`);
    answerExpression = unlabelled.expression;
  }
  return compareExpressions(answerExpression, expected.expression, options);
}

function readDomains(domains: VariableDomains | undefined): { sets: Record<string, RealSet> } | { problem: CheckResult } {
  const sets: Record<string, RealSet> = {};
  for (const [variable, latex] of Object.entries(domains ?? {})) {
    const reading = readRealSet(latex, variable);
    if (!reading.ok) return { problem: invalid(`verify.domain.${variable} “${latex}” ${reading.error}`) };
    sets[variable] = reading.set;
  }
  return { sets };
}

// ── substitute and solutions ────────────────────────────────────────────────

function readEquations(latexList: readonly string[], field: string): { equations: Expression[] } | { problem: CheckResult } {
  const equations: Expression[] = [];
  for (const [index, latex] of latexList.entries()) {
    const read = readExpressionOrExplain(latex, latexList.length > 1 ? `${field}[${index}]` : field);
    if ("problem" in read) return read;
    if (read.expression.operator !== "Equal") return { problem: invalid(`${field} “${latex}” isn't an equation (it needs an =)`) };
    equations.push(read.expression);
  }
  return { equations };
}

/**
 * Whether an equation holds for the given values (21 digits). `tolerance` widens the test
 * for rounded answers: a single-variable equation must then have a root within ±tolerance.
 */
function equationHolds(
  equation: Expression,
  solution: SolutionAssignment,
  tolerance: number | undefined,
): { holds: true } | { holds: false; detail: string } {
  const sides = equationSides(equation)!;
  const left = numericValue(substitute(sides.left, solution));
  const right = numericValue(substitute(sides.right, solution));
  if (!left || !right) return { holds: false, detail: "it is undefined there" };
  const scale = Math.max(1, residualScale(sides.left, solution), residualScale(sides.right, solution));
  if (complexValuesMatch(left, right, { absolute: 1e-11 * scale, relative: 1e-11 })) return { holds: true };
  if (tolerance !== undefined) {
    const variables = Object.keys(solution);
    if (variables.length === 1) {
      const variable = variables[0];
      const value = numericValue(solution[variable]);
      const residual = equationResidual(equation);
      if (value && residual && Math.abs(value.im) < 1e-12) {
        const f = compileRealFunction(residual);
        const below = f({ [variable]: value.re - tolerance });
        const above = f({ [variable]: value.re + tolerance });
        if (Number.isFinite(below) && Number.isFinite(above) && (below === 0 || above === 0 || Math.sign(below) !== Math.sign(above))) return { holds: true };
      }
    } else if (complexValuesMatch(left, right, { absolute: 10 * tolerance * scale, relative: 0 })) {
      return { holds: true };
    }
  }
  return { holds: false, detail: `the left side is ${formatComplex(left)} and the right side ${formatComplex(right)}` };
}

// The size of the terms of a sum, so 1000 − 999.9999 isn't judged against a tolerance meant for 0.1.
function residualScale(side: Expression, solution: SolutionAssignment): number {
  const terms = side.operator === "Add" ? operandsOf(side) : [side];
  let scale = 0;
  for (const term of terms) {
    const value = numericValue(substitute(term, solution));
    if (value) scale = Math.max(scale, Math.hypot(value.re, value.im));
  }
  return scale;
}

function describeSolution(solution: SolutionAssignment): string {
  return Object.entries(solution)
    .map(([name, value]) => {
      const numeric = numericValue(value);
      return `${name} = ${numeric ? formatComplex(numeric) : value.toString()}`;
    })
    .join(", ");
}

function toleranceOf(verify: { tolerance?: number; decimals?: number }): number | undefined {
  if (verify.tolerance !== undefined) return verify.tolerance;
  if (verify.decimals !== undefined) return 0.5 * 10 ** -verify.decimals + 1e-12;
  return undefined;
}

function checkSubstitute(answerLatex: string, verify: SubstituteVerify): CheckResult {
  const read = readEquations(verify.equations, "verify.equation");
  if ("problem" in read) return read.problem;
  const variables = verify.variables ?? unionOfVariables(read.equations);
  const reading = readSolutionList(answerLatex, variables);
  if (!reading.ok) return invalid(`the answer “${answerLatex}” ${reading.error}`);
  if (reading.list.solutions.length !== 1) return failed(`the answer gives ${reading.list.solutions.length} solutions; one set of values was expected`);
  const solution = reading.list.solutions[0];
  const missing = variables.filter((name) => !(name in solution));
  if (missing.length > 0) return failed(`the answer gives no value for ${missing.join(", ")}`);
  const extra = Object.keys(solution).filter((name) => !variables.includes(name));
  if (extra.length > 0) return failed(`the answer gives a value for ${extra.join(", ")}, which isn't an unknown here`);
  for (const [index, equation] of read.equations.entries()) {
    const outcome = equationHolds(equation, solution, toleranceOf(verify));
    if (!outcome.holds) return failed(`${describeSolution(solution)} doesn't satisfy ${verify.equations[index]}: ${outcome.detail}`);
  }
  return passed(`${describeSolution(solution)} satisfies ${read.equations.length === 1 ? "the equation" : `all ${read.equations.length} equations`}`);
}

function checkSolutions(answerLatex: string, verify: SolutionsVerify): CheckResult {
  const read = readEquations(verify.equations, "verify.equation");
  if ("problem" in read) return read.problem;
  const variables = verify.variables;
  const strangers = unionOfVariables(read.equations).filter((name) => !variables.includes(name));
  if (strangers.length > 0) return invalid(`verify.equation has ${strangers.join(", ")}, which isn't in verify.variable(s) ${variables.join(", ")}`);
  const reading = readSolutionList(answerLatex, variables);
  if (!reading.ok) return invalid(`the answer “${answerLatex}” ${reading.error}`);
  const { solutions, integerParameters } = reading.list;
  let domain: RealSet | undefined;
  if (verify.domain !== undefined) {
    if (variables.length !== 1) return invalid("verify.domain needs a single variable");
    const domainReading = readRealSet(verify.domain, variables[0]);
    if (!domainReading.ok) return invalid(`verify.domain “${verify.domain}” ${domainReading.error}`);
    domain = domainReading.set;
  }
  const tolerance = toleranceOf(verify);
  const parameterValues = [-3, -2, -1, 0, 1, 2, 3];
  for (const solution of solutions) {
    const missing = variables.filter((name) => !(name in solution));
    if (missing.length > 0) return failed(`a solution gives no value for ${missing.join(", ")}`);
    const stray = unexpectedSymbols(solution, integerParameters);
    if (stray.length > 0) return failed(`the solution ${describeSolution(solution)} still has ${stray.join(", ")} (declare an integer parameter as n \\in \\mathbb{Z})`);
    const usesParameter = integerParameters.some((name) => Object.values(solution).some((value) => value.unknowns.includes(name)));
    const instances = usesParameter
      ? parameterValues.map((n) => Object.fromEntries(Object.entries(solution).map(([name, value]) => [name, substitute(value, Object.fromEntries(integerParameters.map((parameter) => [parameter, n])))])))
      : [solution];
    for (const instance of instances) {
      for (const [index, equation] of read.equations.entries()) {
        const outcome = equationHolds(equation, instance, tolerance);
        if (!outcome.holds) return failed(`${describeSolution(instance)} doesn't satisfy ${verify.equations[index]}: ${outcome.detail}`);
      }
      if (domain && !usesParameter) {
        const value = numericValue(instance[variables[0]]);
        if (!value || Math.abs(value.im) > 1e-12 || !domain.contains(value.re)) return failed(`${describeSolution(instance)} is outside ${verify.domain}`);
      }
    }
  }
  for (let first = 0; first < solutions.length; first += 1) {
    for (let second = first + 1; second < solutions.length; second += 1) {
      if (sameSolution(solutions[first], solutions[second], variables)) return failed(`lists ${describeSolution(solutions[first])} twice`);
    }
  }
  if (solutions.length !== verify.expectedCount) {
    return failed(`lists ${solutions.length} solution${solutions.length === 1 ? "" : "s"}, but there should be ${verify.expectedCount}`);
  }
  // Completeness: a real root the list leaves out, found by a scan of one equation in one variable.
  if (variables.length === 1 && read.equations.length === 1) {
    const missing = findMissingRoot(read.equations[0], variables[0], solutions, integerParameters, domain, verify.domain, tolerance);
    if (missing !== undefined) return failed(`${variables[0]} ≈ ${formatNumber(missing)} also solves the equation but isn't listed`);
  }
  if (solutions.length === 0) return passed("there is no solution, and the answer says so");
  return passed(solutions.length === 1 ? "the solution checks out and none is missing" : `all ${solutions.length} solutions check out and none is missing`);
}

function sameSolution(first: SolutionAssignment, second: SolutionAssignment, variables: readonly string[]): boolean {
  return variables.every((name) => {
    const a = numericValue(first[name]);
    const b = numericValue(second[name]);
    if (a && b) return complexValuesMatch(a, b, { absolute: 1e-12, relative: 1e-12 });
    return first[name].isSame(second[name]);
  });
}

function findMissingRoot(
  equation: Expression,
  variable: string,
  solutions: SolutionAssignment[],
  integerParameters: readonly string[],
  domain: RealSet | undefined,
  domainLatex: string | undefined,
  tolerance: number | undefined,
): number | undefined {
  const residual = equationResidual(equation)!;
  const residualFunction = compileRealFunction(residual);
  const general = integerParameters.length > 0;
  let low = general ? -10 : -50;
  let high = general ? 10 : 50;
  if (domain && domainLatex) {
    const reading = readRealSet(domainLatex, variable);
    if (reading.ok && reading.set.boundaryPoints.length > 0) {
      const bounds = reading.set.boundaryPoints;
      const finiteLow = Math.min(...bounds);
      const finiteHigh = Math.max(...bounds);
      if (domain.contains(finiteLow - 1) === false) low = finiteLow;
      if (domain.contains(finiteHigh + 1) === false) high = finiteHigh;
    }
  }
  const listed: number[] = [];
  const parameterRange = general ? Array.from({ length: 121 }, (_, index) => index - 60) : [0];
  for (const solution of solutions) {
    for (const n of parameterRange) {
      const value = general
        ? numericValue(substitute(solution[variable], Object.fromEntries(integerParameters.map((parameter) => [parameter, n]))))
        : numericValue(solution[variable]);
      if (value && Math.abs(value.im) < 1e-9) listed.push(value.re);
    }
  }
  const roots = findRealRoots((x) => residualFunction({ [variable]: x }), low, high);
  for (const root of roots) {
    if (domain && !domain.contains(root)) continue;
    const allowed = Math.max(1e-6 * Math.max(1, Math.abs(root)), tolerance ?? 0);
    if (!listed.some((value) => Math.abs(value - root) <= allowed)) return root;
  }
  return undefined;
}

// ── derivatives and antiderivatives ─────────────────────────────────────────

function checkDerivative(answerLatex: string, verify: DerivativeVerify, context: CheckContext): CheckResult {
  const answer = readAnswerExpression(answerLatex);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  const domains = readDomains(verify.domain);
  if ("problem" in domains) return domains.problem;
  const options = { seed: context.seed, domains: domains.sets };

  if (verify.parametric) {
    const { parameter } = verify.parametric;
    const x = readExpressionOrExplain(verify.parametric.x, "verify.parametric.x");
    if ("problem" in x) return x.problem;
    const y = readExpressionOrExplain(verify.parametric.y, "verify.parametric.y");
    if ("problem" in y) return y.problem;
    const dx = symbolicDerivative(x.expression, parameter);
    const dy = symbolicDerivative(y.expression, parameter);
    if (!dx || !dy) return invalid("Compute Engine couldn't differentiate the parametric curve");
    let slope = boxMathJson(["Divide", dy.json, dx.json]);
    if (verify.order === 2) {
      const slopeDerivative = symbolicDerivative(slope, parameter);
      if (!slopeDerivative) return invalid("Compute Engine couldn't differentiate dy/dx again");
      slope = boxMathJson(["Divide", slopeDerivative.json, dx.json]);
    } else if (verify.order !== 1) return invalid("parametric derivatives support order 1 or 2");
    return compareExpressions(answer.expression, slope, options);
  }

  if (verify.implicit !== undefined) {
    const curve = readExpressionOrExplain(verify.implicit, "verify.implicit");
    if ("problem" in curve) return curve.problem;
    const residual = equationResidual(curve.expression);
    if (!residual) return invalid("verify.implicit must be an equation in x and y");
    const yName = verify.function ?? "y";
    const fx = symbolicDerivative(residual, verify.variable);
    const fy = symbolicDerivative(residual, yName);
    if (!fx || !fy) return invalid("Compute Engine couldn't differentiate the implicit curve");
    let slope = boxMathJson(["Negate", ["Divide", fx.json, fy.json]]);
    if (verify.order === 2) {
      const slopeByX = symbolicDerivative(slope, verify.variable);
      const slopeByY = symbolicDerivative(slope, yName);
      if (!slopeByX || !slopeByY) return invalid("Compute Engine couldn't differentiate dy/dx again");
      slope = boxMathJson(["Add", slopeByX.json, ["Multiply", slopeByY.json, slope.json]]);
    } else if (verify.order !== 1) return invalid("implicit derivatives support order 1 or 2");
    return compareOnCurve(answer.expression, slope, residual, verify.variable, yName, options);
  }

  if (verify.of === undefined) return invalid("verify needs of (or parametric, or implicit)");
  const function_ = readExpressionOrExplain(verify.of, "verify.of");
  if ("problem" in function_) return function_.problem;
  const order = verify.variables ? verify.variables.length : verify.order;
  const steps = verify.variables ?? Array.from({ length: order }, () => verify.variable);
  let expected: Expression | undefined = function_.expression;
  for (const step of steps) {
    expected = expected ? symbolicDerivative(expected, step) : undefined;
  }
  if (expected) return compareExpressions(answer.expression, expected, options);
  // Compute Engine couldn't differentiate it: compare with central differences instead.
  if (verify.variables || order > 2) return invalid("Compute Engine couldn't differentiate verify.of, and numeric derivatives go only to order 2");
  const f = compileRealFunction(function_.expression);
  const answerFunction = compileRealFunction(answer.expression);
  const variables = unionOfVariables([function_.expression, answer.expression]);
  const expectedFunction: RealFunction = (point) =>
    numericDerivative((value) => f({ ...point, [verify.variable]: value }), point[verify.variable], order as 1 | 2);
  return verdictFromSampling(sampleAndCompare(answerFunction, expectedFunction, variables, { ...options, tolerance: numericCalculusTolerance }), "numerically differentiated");
}

function verdictFromSampling(outcome: ReturnType<typeof sampleAndCompare>, how: string): CheckResult {
  if (outcome.disagreement) return failed(`they differ at ${outcome.disagreement}`);
  if (outcome.agreements >= 8) return passed(`matches the ${how} value at ${outcome.agreements} sample points`);
  if (outcome.domainWitness) return failed(`they're defined for different values: ${outcome.domainWitness}`);
  return invalid(`could compare at only ${outcome.agreements} sample points; give verify.domain`);
}

// For dy/dx of an implicit curve, compare at points ON the curve (an answer may use the
// curve's equation to simplify); fall back to comparing everywhere when no points are found.
function compareOnCurve(
  answer: Expression,
  expected: Expression,
  residual: Expression,
  xName: string,
  yName: string,
  options: { seed: string; domains: Record<string, RealSet> },
): CheckResult {
  const residualFunction = compileRealFunction(residual);
  const answerFunction = compileRealFunction(answer);
  const expectedFunction = compileRealFunction(expected);
  const random = seededRandom(`${options.seed}|curve`);
  let agreements = 0;
  for (let attempt = 0; attempt < 30 && agreements < 8; attempt += 1) {
    const x = sampleValue(random, defaultSampleRanges[0]);
    const ys = findRealRoots((y) => residualFunction({ [xName]: x, [yName]: y }), -25, 25, 1000);
    for (const y of ys) {
      const point = { [xName]: x, [yName]: y };
      const answerValue = answerFunction(point);
      const expectedValue = expectedFunction(point);
      if (!Number.isFinite(expectedValue) || Math.abs(expectedValue) > 1e8) continue;
      if (!numbersMatch(answerValue, expectedValue, numericCalculusTolerance)) {
        return failed(`on the curve at ${formatPoint(point)} the answer gives ${formatNumber(answerValue)} but dy/dx is ${formatNumber(expectedValue)}`);
      }
      agreements += 1;
    }
  }
  if (agreements >= 4) return passed(`matches dy/dx at ${agreements} points on the curve`);
  return compareExpressions(answer, expected, options);
}

function checkAntiderivative(answerLatex: string, verify: AntiderivativeVerify, context: CheckContext): CheckResult {
  const integrand = readExpressionOrExplain(verify.integrand, "verify.integrand");
  if ("problem" in integrand) return integrand.problem;
  const answer = readAnswerExpression(answerLatex);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  if (containsOperator(answer.expression.json, "Integrate")) return failed("the answer still contains an integral");
  const domains = readDomains(verify.domain);
  if ("problem" in domains) return domains.problem;
  const options = { seed: context.seed, domains: domains.sets };
  const derivative = symbolicDerivative(answer.expression, verify.variable);
  if (derivative) {
    const result = compareExpressions(derivative, integrand.expression, options);
    if (result.status === "failed") return failed(`d/d${verify.variable} of the answer isn't the integrand: ${result.message}`);
    return result.status === "passed" ? passed(`d/d${verify.variable} of the answer is the integrand (${result.message})`) : result;
  }
  const answerFunction = compileRealFunction(answer.expression);
  const integrandFunction = compileRealFunction(integrand.expression);
  const variables = unionOfVariables([answer.expression, integrand.expression]);
  const derivativeFunction: RealFunction = (point) =>
    numericDerivative((value) => answerFunction({ ...point, [verify.variable]: value }), point[verify.variable], 1);
  return verdictFromSampling(sampleAndCompare(derivativeFunction, integrandFunction, variables, { ...options, tolerance: numericCalculusTolerance }), "integrand's");
}

// ── definite integrals and limits ───────────────────────────────────────────

const quadratureTolerance: NumericTolerance = { absolute: 1e-9, relative: 1e-9 };

function checkDefiniteIntegral(answerLatex: string, verify: DefiniteIntegralVerify): CheckResult {
  const integrand = readExpressionOrExplain(verify.integrand, "verify.integrand");
  if ("problem" in integrand) return integrand.problem;
  const others = freeVariables(integrand.expression).filter((name) => name !== verify.variable);
  if (others.length > 0) return invalid(`verify.integrand has ${others.join(", ")} besides ${verify.variable}; a definite integral must be a number`);
  const lower = readRealConstant(verify.lower);
  if ("error" in lower) return invalid(`verify.lower “${verify.lower}” ${lower.error}`);
  const upper = readRealConstant(verify.upper);
  if ("error" in upper) return invalid(`verify.upper “${verify.upper}” ${upper.error}`);
  const f = compileRealFunction(integrand.expression);
  const result = integrateAdaptiveSimpson((x) => f({ [verify.variable]: x }), lower.value, upper.value);
  if (result.undefinedAt !== undefined) {
    return invalid(`the integrand is undefined at ${verify.variable} = ${formatNumber(result.undefinedAt)} inside the interval (split an improper integral, or use manual)`);
  }
  if (!result.converged) return invalid("the quadrature didn't converge (an improper or wildly oscillating integral?)");
  const expected: ExpectedNumber = { kind: "approximate", value: { re: result.value, im: 0 }, description: formatNumber(result.value) };
  return compareNumericWithTolerance(answerLatex, expected, verify, quadratureTolerance);
}

// compareNumericAnswer judges "approximate" values at numericCalculusTolerance; quadrature
// and limits are more accurate than that, so a nearby wrong exact answer still fails.
function compareNumericWithTolerance(
  answerLatex: string,
  expected: ExpectedNumber,
  verify: { tolerance?: number; decimals?: number },
  tolerance: NumericTolerance,
): CheckResult {
  if (verify.tolerance !== undefined || verify.decimals !== undefined) {
    return compareNumericAnswer(answerLatex, expected, { tolerance: verify.tolerance, decimals: verify.decimals });
  }
  const reading = readAnswerExpression(answerLatex);
  if (reading.ok && freeVariables(reading.expression).length === 0) {
    const value = numericValue(reading.expression);
    if (value && complexValuesMatch(value, expected.value, tolerance)) return passed(`matches the numerically computed value ${expected.description}`);
  }
  const result = compareNumericAnswer(answerLatex, expected, {});
  return result.status === "passed" ? failed(`the answer is close to ${expected.description} but not equal to it`) : result;
}

type LimitValue = LimitEstimate | { kind: "does-not-exist"; reason: string };

function checkLimit(answerLatex: string, verify: LimitVerify): CheckResult {
  const expression = readExpressionOrExplain(verify.expression, "verify.expression");
  if ("problem" in expression) return expression.problem;
  const others = freeVariables(expression.expression).filter((name) => name !== verify.variable);
  if (others.length > 0) return invalid(`verify.expression has ${others.join(", ")} besides ${verify.variable}`);
  const point = readRealConstant(verify.to);
  if ("error" in point) return invalid(`verify.to “${verify.to}” ${point.error}`);
  const f = compileRealFunction(expression.expression);
  const g = (x: number) => f({ [verify.variable]: x });
  let limit: LimitValue;
  if (!Number.isFinite(point.value)) limit = estimateLimit(g, point.value, "left", verify.sequence);
  else if (verify.side !== "both") limit = estimateLimit(g, point.value, verify.side, verify.sequence);
  else {
    const left = estimateLimit(g, point.value, "left");
    const right = estimateLimit(g, point.value, "right");
    limit = combineSides(left, right);
    limit = symmetricLimitWhenSidesNearlyAgree(limit, left, right, g, point.value);
  }
  if (limit.kind === "none") limit = { kind: "does-not-exist", reason: limit.reason };

  const words = textWords(answerLatex);
  const claimsNoLimit = words !== undefined && ["dne", "does not exist", "doesn't exist", "not defined", "no limit"].includes(words);
  if (words !== undefined && !claimsNoLimit) return invalid(`the answer “${words}” isn't a limit (write a number, \\infty, -\\infty or \\text{DNE})`);
  if (claimsNoLimit) {
    return limit.kind === "does-not-exist" ? passed(`the limit doesn't exist: ${limit.reason}`) : failed(`the limit exists: it is ${describeLimit(limit)}`);
  }
  const answer = readAnswerExpression(answerLatex);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  const json = answer.expression.json;
  const answerInfinity = json === "PositiveInfinity" ? "positive-infinity" : json === "NegativeInfinity" || (Array.isArray(json) && json[0] === "Negate" && json[1] === "PositiveInfinity") ? "negative-infinity" : undefined;
  if (answerInfinity) return limit.kind === answerInfinity ? passed(`the expression grows to ${describeLimit(limit)}`) : failed(`the limit is ${describeLimit(limit)}, not ${answerInfinity === "positive-infinity" ? "∞" : "−∞"}`);
  if (limit.kind !== "finite") return failed(`the limit is ${describeLimit(limit)}`);
  const expected: ExpectedNumber = { kind: "approximate", value: { re: limit.value, im: 0 }, description: formatNumber(limit.value) };
  return compareNumericWithTolerance(answerLatex, expected, verify, { absolute: 1e-6, relative: 1e-6 });
}

// A 0/0 form that approaches its limit linearly, like (eˣ − 1 − x)/x² = ½ + x/6 + …, settles
// too slowly from either side for the two estimates to agree to 1e-6 before rounding noise
// takes over, so it looked like a limit that doesn't exist. When the sides agree to 1e-4, the
// average of the two sides, g(h) = (f(a + h) + f(a − h))/2, has no odd powers of h, so one
// Richardson step (4g(h/2) − g(h))/3 at a moderate h removes the h² term too. It must give the
// same value at h = 10⁻² and 10⁻³ (scaled), or the sides are left as they were.
const nearlyAgree: NumericTolerance = { absolute: 1e-4, relative: 1e-4 };

function symmetricLimitWhenSidesNearlyAgree(limit: LimitValue, left: LimitEstimate, right: LimitEstimate, f: (x: number) => number, point: number): LimitValue {
  if (limit.kind !== "does-not-exist" || left.kind !== "finite" || right.kind !== "finite" || !numbersMatch(left.value, right.value, nearlyAgree)) return limit;
  const scale = Math.max(1, Math.abs(point));
  const average = (h: number) => (f(point + h) + f(point - h)) / 2;
  const richardson = (h: number) => (4 * average(h / 2) - average(h)) / 3;
  const coarse = richardson(1e-2 * scale);
  const fine = richardson(1e-3 * scale);
  if (!Number.isFinite(coarse) || !Number.isFinite(fine) || !numbersMatch(coarse, fine, { absolute: 1e-6, relative: 1e-6 })) return limit;
  if (!numbersMatch(fine, left.value, nearlyAgree) || !numbersMatch(fine, right.value, nearlyAgree)) return limit;
  // A real jump, however small, settles on each side to a different value; a linear approach
  // doesn't settle, but one Richardson step from each side, 2f(a ± h/2) − f(a ± h), lands on the limit.
  const h = 1e-4 * scale;
  const fromRight = 2 * f(point + h / 2) - f(point + h);
  const fromLeft = 2 * f(point - h / 2) - f(point - h);
  if (!numbersMatch(fromRight, fromLeft, { absolute: 1e-6, relative: 1e-6 })) return limit;
  return { kind: "finite", value: fine };
}

function combineSides(left: LimitEstimate, right: LimitEstimate): LimitValue {
  if (left.kind === "finite" && right.kind === "finite") {
    if (numbersMatch(left.value, right.value, { absolute: 1e-6, relative: 1e-6 })) return { kind: "finite", value: (left.value + right.value) / 2 };
    return { kind: "does-not-exist", reason: `from the left it tends to ${formatNumber(left.value)}, from the right to ${formatNumber(right.value)}` };
  }
  if (left.kind === right.kind && left.kind !== "none") return left;
  return { kind: "does-not-exist", reason: `from the left: ${describeLimit(left)}; from the right: ${describeLimit(right)}` };
}

function describeLimit(limit: LimitValue): string {
  switch (limit.kind) {
    case "finite":
      return formatNumber(limit.value);
    case "positive-infinity":
      return "∞";
    case "negative-infinity":
      return "−∞";
    case "none":
    case "does-not-exist":
      return `not defined (${limit.reason})`;
  }
}

// ── matrices ────────────────────────────────────────────────────────────────

function checkMatrix(answerLatex: string, verify: MatrixVerify, context: CheckContext): CheckResult {
  const inputs: Record<string, SymbolicMatrix> = {};
  const readInput = (latex: string | undefined, field: string): CheckResult | undefined => {
    if (latex === undefined) return invalid(`verify.${field} is missing for operation ${verify.operation}`);
    const reading = readMatrix(latex);
    if (!reading.ok) return invalid(`verify.${field} “${latex}” ${reading.error}`);
    inputs[field] = reading.rows;
    return undefined;
  };
  const usesOf = !["product", "sum", "dot", "cross", "value"].includes(verify.operation);
  if (usesOf) {
    const problem = readInput(verify.of, "of");
    if (problem) return problem;
  }
  if (["product", "sum", "dot", "cross"].includes(verify.operation)) {
    if (!verify.operands || verify.operands.length < 2) return invalid(`verify.operands needs at least two matrices for ${verify.operation}`);
    for (const [index, latex] of verify.operands.entries()) {
      const problem = readInput(latex, `operands[${index}]`);
      if (problem) return problem;
    }
  }
  if (verify.operation === "solve") {
    const problem = readInput(verify.rhs, "rhs");
    if (problem) return problem;
  }
  if (verify.operation === "value") {
    const problem = readInput(verify.expected, "expected");
    if (problem) return problem;
  }

  // The answer's own shape.
  const answerShape = readMatrixAnswer(answerLatex, verify);
  if ("problem" in answerShape) return answerShape.problem;

  const symbolicInputs = Object.values(inputs);
  const variables = [...new Set([...matrixVariables(symbolicInputs), ...answerShape.variables])].sort();
  const random = seededRandom(`${context.seed}|matrix`);
  const pointCount = variables.length === 0 ? 1 : 4;
  let checkedPoints = 0;
  let lastMessage = "";
  for (let attempt = 0; attempt < 40 && checkedPoints < pointCount; attempt += 1) {
    const point: Record<string, number> = {};
    for (const name of variables) point[name] = sampleValue(random, defaultSampleRanges[0]);
    const numeric: Record<string, NumericMatrix> = {};
    let defined = true;
    for (const [field, matrix] of Object.entries(inputs)) {
      const value = evaluateMatrix(matrix, point);
      if (!value) defined = false;
      else numeric[field] = value;
    }
    if (!defined) continue;
    const outcome = checkMatrixAt(verify, numeric, answerShape, point);
    if (outcome === "skip") continue;
    if (outcome.status !== "passed") {
      const where = variables.length > 0 ? ` (at ${formatPoint(point)})` : "";
      return { status: outcome.status, message: `${outcome.message}${where}` };
    }
    lastMessage = outcome.message;
    checkedPoints += 1;
  }
  if (checkedPoints < pointCount) return invalid("couldn't evaluate the matrices at enough sample values");
  return passed(`${lastMessage}${variables.length > 0 ? ` at ${checkedPoints} sample values of ${variables.join(", ")}` : ""}`);
}

type MatrixAnswer =
  | { kind: "matrix"; rows: SymbolicMatrix; variables: string[] }
  | { kind: "scalar"; expression: Expression; variables: string[] }
  | { kind: "values"; values: Expression[]; variables: string[] }
  | { kind: "assignment"; solution: SolutionAssignment; variables: string[] }
  | { kind: "polynomial"; expression: Expression; variable: string; variables: string[] }
  | { kind: "does-not-exist"; variables: string[] };

function readMatrixAnswer(answerLatex: string, verify: MatrixVerify): MatrixAnswer | { problem: CheckResult } {
  const words = textWords(answerLatex);
  if (words !== undefined) {
    if (verify.operation === "inverse" && ["does not exist", "dne", "not invertible", "singular", "no inverse"].includes(words)) {
      return { kind: "does-not-exist", variables: [] };
    }
    return { problem: invalid(`the answer “${words}” isn't a matrix or a number`) };
  }
  switch (verify.operation) {
    case "det":
    case "rank":
    case "dot": {
      const reading = readAnswerExpression(answerLatex);
      if (!reading.ok) return { problem: invalid(`the answer “${answerLatex}” ${reading.error}`) };
      return { kind: "scalar", expression: reading.expression, variables: freeVariables(reading.expression) };
    }
    case "eigenvalues": {
      const variableName = /\\lambda|λ/.test(answerLatex) ? "lambda" : "x";
      const reading = readSolutionList(answerLatex, [variableName]);
      if (!reading.ok) return { problem: invalid(`the answer “${answerLatex}” ${reading.error}`) };
      const values = reading.list.solutions.map((solution) => Object.values(solution)[0]);
      return { kind: "values", values, variables: [] };
    }
    case "characteristic_polynomial": {
      const reading = readAnswerExpression(answerLatex);
      if (!reading.ok) return { problem: invalid(`the answer “${answerLatex}” ${reading.error}`) };
      const unknowns = freeVariables(reading.expression);
      if (unknowns.length !== 1) return { problem: failed(`the characteristic polynomial must be in one variable (it has ${unknowns.join(", ") || "none"})`) };
      return { kind: "polynomial", expression: reading.expression, variable: unknowns[0], variables: [] };
    }
    case "solve": {
      if (verify.variables && /=/.test(answerLatex)) {
        const reading = readSolutionList(answerLatex, verify.variables);
        if (!reading.ok) return { problem: invalid(`the answer “${answerLatex}” ${reading.error}`) };
        if (reading.list.solutions.length !== 1) return { problem: failed(`the answer gives ${reading.list.solutions.length} solutions; one was expected`) };
        return { kind: "assignment", solution: reading.list.solutions[0], variables: [] };
      }
      break;
    }
    default:
      break;
  }
  const reading = readLatex(stripAnswerLabel(answerLatex));
  if (!reading.ok) return { problem: invalid(`the answer “${answerLatex}” ${reading.error}`) };
  const matrix = matrixFromExpression(reading.expression);
  if (!matrix.ok) return { problem: failed(`the answer ${matrix.error}`) };
  return { kind: "matrix", rows: matrix.rows, variables: matrixVariables([matrix.rows]) };
}

function checkMatrixAt(
  verify: MatrixVerify,
  numeric: Record<string, NumericMatrix>,
  answer: MatrixAnswer,
  point: Record<string, number>,
): CheckResult | "skip" {
  const A = numeric.of;
  const answerMatrix = answer.kind === "matrix" ? evaluateMatrix(answer.rows, point) : undefined;
  if (answer.kind === "matrix" && !answerMatrix) return "skip";
  const scalarAnswer = answer.kind === "scalar" ? (Object.keys(point).length > 0 ? preciseValueAt(answer.expression, point) : numericValue(answer.expression)) : undefined;
  const tolerance = verify.tolerance ?? (verify.decimals !== undefined ? 0.5 * 10 ** -verify.decimals : undefined);
  const scalarMatches = (expected: number, what: string): CheckResult => {
    if (!scalarAnswer) return failed("the answer isn't a number");
    const ok = tolerance !== undefined ? Math.abs(scalarAnswer.re - expected) <= tolerance && Math.abs(scalarAnswer.im) <= tolerance : complexValuesMatch(scalarAnswer, { re: expected, im: 0 }, { absolute: 1e-9, relative: 1e-9 });
    return ok ? passed(`equals the ${what}`) : failed(`the answer is ${formatComplex(scalarAnswer)} but the ${what} is ${formatNumber(expected)}`);
  };
  const matrixMatches = (expected: NumericMatrix, what: string): CheckResult => {
    if (!answerMatrix) return failed(`the answer isn't a matrix; the ${what} is ${formatMatrix(expected)}`);
    const answerVector = asVector(answerMatrix);
    const expectedVector = asVector(expected);
    if (answerVector && expectedVector) {
      // 2\hat{i} + 3\hat{j} and (2, 3, 0) are the same vector: pad the shorter with zeros.
      const length = Math.max(answerVector.length, expectedVector.length);
      const [a, b] = [padWithZeros(answerVector, length), padWithZeros(expectedVector, length)];
      return matricesMatch([a], [b], tolerance ?? 1e-9) ? passed(`equals the ${what}`) : failed(`the answer is ${formatMatrix([a])} but the ${what} is ${formatMatrix([b])}`);
    }
    if (dimensions(answerMatrix) !== dimensions(expected)) return failed(`the answer is ${dimensions(answerMatrix)} but the ${what} is ${dimensions(expected)}`);
    return matricesMatch(answerMatrix, expected, tolerance ?? 1e-9) ? passed(`equals the ${what}`) : failed(`the answer is ${formatMatrix(answerMatrix)} but the ${what} is ${formatMatrix(expected)}`);
  };
  const needSquare = (matrix: NumericMatrix | undefined): CheckResult | undefined =>
    matrix && isSquare(matrix) ? undefined : invalid(`verify.of must be a square matrix for ${verify.operation} (it is ${matrix ? dimensions(matrix) : "missing"})`);

  switch (verify.operation) {
    case "det":
      return needSquare(A) ?? scalarMatches(determinant(A), "determinant");
    case "rank":
      return scalarMatches(rank(A), "rank");
    case "transpose":
      return matrixMatches(transpose(A), "transpose");
    case "adjoint":
      return needSquare(A) ?? matrixMatches(adjugate(A), "adjoint (adjugate)");
    case "inverse": {
      const square = needSquare(A);
      if (square) return square;
      const singular = Math.abs(determinant(A)) <= 1e-12 * Math.max(1, ...A.flat().map(Math.abs));
      if (answer.kind === "does-not-exist") return singular ? passed("the matrix is singular, so it has no inverse") : failed(`the matrix has an inverse (its determinant is ${formatNumber(determinant(A))})`);
      if (singular) return failed("the matrix is singular (determinant 0), so it has no inverse");
      if (!answerMatrix || !isSquare(answerMatrix) || answerMatrix.length !== A.length) return failed(`the answer must be a ${dimensions(A)} matrix`);
      const product = matrixProduct(A, answerMatrix)!;
      return matricesMatch(product, identity(A.length), 1e-9) ? passed("A times the answer is the identity") : failed(`A times the answer is ${formatMatrix(product)}, not the identity`);
    }
    case "power": {
      const square = needSquare(A);
      if (square) return square;
      if (verify.exponent === undefined || !Number.isInteger(verify.exponent) || verify.exponent < 0) return invalid("verify.exponent must be a whole number ≥ 0 for power");
      let result = identity(A.length);
      for (let step = 0; step < verify.exponent; step += 1) result = matrixProduct(result, A)!;
      return matrixMatches(result, `power A^${verify.exponent}`);
    }
    case "product": {
      const operands = (verify.operands ?? []).map((_, index) => numeric[`operands[${index}]`]);
      let result = operands[0];
      for (const next of operands.slice(1)) {
        const product = matrixProduct(result, next);
        if (!product) return invalid(`the operands can't be multiplied: ${dimensions(result)} by ${dimensions(next)}`);
        result = product;
      }
      return matrixMatches(result, "product");
    }
    case "sum": {
      const operands = (verify.operands ?? []).map((_, index) => numeric[`operands[${index}]`]);
      if (operands.some((operand) => dimensions(operand) !== dimensions(operands[0]))) return invalid("the operands have different sizes");
      const result = operands[0].map((row, rowIndex) => row.map((_, columnIndex) => operands.reduce((total, operand) => total + operand[rowIndex][columnIndex], 0)));
      return matrixMatches(result, "sum");
    }
    case "value":
      return matrixMatches(numeric.expected, "expected matrix");
    case "dot":
    case "cross": {
      const vectors = (verify.operands ?? []).map((_, index) => asVector(numeric[`operands[${index}]`]));
      if (vectors.length !== 2 || vectors.some((vector) => !vector)) return invalid(`${verify.operation} needs two vectors`);
      const length = verify.operation === "cross" ? 3 : Math.max(vectors[0]!.length, vectors[1]!.length);
      if (vectors.some((vector) => vector!.length > length)) return invalid("the cross product needs vectors in 3 dimensions");
      const [u, v] = vectors.map((vector) => padWithZeros(vector!, length));
      if (verify.operation === "dot") return scalarMatches(u.reduce((total, value, index) => total + value * v[index], 0), "dot product");
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      return matrixMatches(cross.map((value) => [value]), "cross product");
    }
    case "solve": {
      const square = needSquare(A);
      if (square) return square;
      const b = asVector(numeric.rhs);
      if (!b || b.length !== A.length) return invalid(`verify.rhs must be a vector with ${A.length} entries`);
      let x: number[] | undefined;
      if (answer.kind === "assignment") {
        const names = verify.variables!;
        const values = names.map((name) => (answer.solution[name] ? numericValue(answer.solution[name]) : undefined));
        if (values.some((value) => !value)) return failed(`the answer must give ${names.join(", ")}`);
        x = values.map((value) => value!.re);
      } else if (answerMatrix) x = asVector(answerMatrix);
      if (!x || x.length !== A.length) return failed(`the answer must give ${A.length} values`);
      const product = A.map((row) => row.reduce((total, value, index) => total + value * x![index], 0));
      return matricesMatch([product], [b], tolerance ?? 1e-9) ? passed("A x = b holds for the answer") : failed(`with the answer, A x = ${formatMatrix([product])}, not b = ${formatMatrix([b])}`);
    }
    case "eigenvalues": {
      const square = needSquare(A);
      if (square) return square;
      if (answer.kind !== "values") return failed("the answer must list the eigenvalues");
      const listed = answer.values.map((value) => numericValue(value));
      if (listed.some((value) => !value)) return failed("an eigenvalue in the answer isn't a number");
      const actual = eigenvalues(A);
      const matchesAny = (value: ComplexValue, pool: ComplexValue[]) => pool.some((candidate) => complexValuesMatch(value, candidate, { absolute: 1e-7, relative: 1e-7 }));
      for (const value of listed as ComplexValue[]) if (!matchesAny(value, actual)) return failed(`${formatComplex(value)} isn't an eigenvalue; they are ${actual.map(formatComplex).join(", ")}`);
      for (const value of actual) if (!matchesAny(value, listed as ComplexValue[])) return failed(`the answer leaves out the eigenvalue ${formatComplex(value)}`);
      return passed("lists every eigenvalue (repeated ones may be written once)");
    }
    case "eigenvector": {
      const square = needSquare(A);
      if (square) return square;
      const v = answerMatrix ? asVector(answerMatrix) : undefined;
      if (!v || v.length !== A.length) return failed(`the answer must be a vector with ${A.length} entries`);
      if (v.every((value) => Math.abs(value) < 1e-12)) return failed("the zero vector is never an eigenvector");
      const Av = A.map((row) => row.reduce((total, value, index) => total + value * v[index], 0));
      let lambda: number;
      if (verify.eigenvalue !== undefined) {
        const given = readRealConstant(verify.eigenvalue);
        if ("error" in given) return invalid(`verify.eigenvalue “${verify.eigenvalue}” ${given.error}`);
        lambda = given.value;
      } else {
        lambda = Av.reduce((total, value, index) => total + value * v[index], 0) / v.reduce((total, value) => total + value * value, 0);
      }
      const expected = v.map((value) => lambda * value);
      return matricesMatch([Av], [expected], 1e-9) ? passed(`A v = ${formatNumber(lambda)} v`) : failed(`A v is ${formatMatrix([Av])}, not ${formatNumber(lambda)} times v`);
    }
    case "characteristic_polynomial": {
      const square = needSquare(A);
      if (square) return square;
      if (answer.kind !== "polynomial") return failed("the answer must be a polynomial");
      const polynomial = compileRealFunction(answer.expression);
      // det(λI − A) and det(A − λI) differ by (−1)^n; both conventions are accepted.
      for (const lambda of [-2.37, -0.61, 0.83, 1.91, 3.44]) {
        const shifted = A.map((row, rowIndex) => row.map((value, columnIndex) => (rowIndex === columnIndex ? lambda : 0) - value));
        const expected = determinant(shifted);
        const value = polynomial({ [answer.variable]: lambda });
        const sign = A.length % 2 === 0 ? 1 : -1;
        if (!numbersMatch(value, expected, { absolute: 1e-8, relative: 1e-8 }) && !numbersMatch(value, sign * expected, { absolute: 1e-8, relative: 1e-8 })) {
          return failed(`at ${answer.variable} = ${lambda} the answer gives ${formatNumber(value)} but det(${answer.variable}I − A) is ${formatNumber(expected)}`);
        }
      }
      return passed("equals det(λI − A) (or det(A − λI))");
    }
  }
}

function padWithZeros(vector: number[], length: number): number[] {
  return [...vector, ...Array.from({ length: Math.max(0, length - vector.length) }, () => 0)];
}

// ── intervals ───────────────────────────────────────────────────────────────

function checkInterval(answerLatex: string, verify: IntervalVerify, context: CheckContext): CheckResult {
  const answer = readRealSet(answerLatex, verify.variable);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  let truth;
  let truthDescription: string;
  if (verify.predicate !== undefined) {
    truth = readCondition(verify.predicate, verify.variable);
    truthDescription = verify.predicate;
    if (!truth.ok) return invalid(`verify.predicate “${verify.predicate}” ${truth.error}`);
  } else if (verify.definedFor !== undefined) {
    truth = readDomainOf(verify.definedFor, verify.variable);
    truthDescription = `${verify.definedFor} is defined`;
    if (!truth.ok) return invalid(`verify.defined_for “${verify.definedFor}” ${truth.error}`);
  } else return invalid("verify needs predicate or defined_for");

  const answerSet = answer.set;
  const truthSet = truth.set;
  const answerEnds = answerSet.boundaryPoints;
  const reach = Math.max(20, ...answerEnds.map((value) => 3 * Math.abs(value)), ...truthSet.boundaryPoints.map((value) => 3 * Math.abs(value)));
  const truthEnds = membershipChanges(truthSet, -reach, reach);
  // Isolated points the condition leaves out (x = 2 for 1/(x − 2)) never show up as a change
  // on a grid: they're the poles of its parts, found as roots of 1/part.
  const poles = (truthSet.parts ?? []).flatMap((part) => findRealRoots((x) => 1 / part(x), -reach, reach));
  const nudge = (value: number, size = 1e-6) => size * Math.max(1, Math.abs(value));
  // Points on a boundary, compared whatever the values there; and points beside one (or on
  // the grid), compared only where the condition is clear-cut (not within rounding of a boundary).
  const onBoundary = new Set<number>();
  const beside = new Set<number>();
  for (const end of answerEnds) {
    onBoundary.add(end);
    [end - nudge(end), end + nudge(end)].forEach((value) => beside.add(value));
  }
  for (const end of [...truthEnds, ...poles]) {
    [end - nudge(end), end + nudge(end)].forEach((value) => beside.add(value));
    nicePointsNear(end).forEach((value) => onBoundary.add(value));
  }
  // Every root of a relation's left − right, touching roots included ((x − 2)²(x + 1) > 0 leaves
  // out x = 2, where membership doesn't change on either side). A root found numerically is
  // tested at the answer's own endpoint or a simple value when one is that close, and beside it
  // ever further out, so a double or triple root is tested where the condition is clear-cut.
  for (const boundary of truthSet.boundaries ?? []) {
    // Zero along a whole stretch (sin⁻¹(sin y) = y): that's an interval of the set, which the
    // membership scan already finds, not a list of boundary points (and the root scan would crawl).
    let zeros = 0;
    for (let index = 0; index <= 400; index += 1) {
      const x = -reach + (2 * reach * index) / 400 + 1e-3;
      if (Math.abs(boundary(x)) <= 1e-12 * Math.max(1, Math.abs(x))) zeros += 1;
    }
    if (zeros > 20) continue;
    const roots = findRealRoots(boundary, -reach, reach);
    if (roots.length > 40) continue;
    for (const root of roots) {
      const close = (value: number) => Math.abs(value - root) <= 1e-7 * Math.max(1, Math.abs(root));
      const snapped = answerEnds.find(close) ?? nicePointsNear(root)[0] ?? root;
      onBoundary.add(snapped);
      for (const size of [1e-6, 1e-4, 1e-3, 1e-2]) [snapped - nudge(snapped, size), snapped + nudge(snapped, size)].forEach((value) => beside.add(value));
    }
  }
  // A domain's poles are tested where they were found too, so an irrational one (±√2) counts.
  if (verify.definedFor !== undefined) poles.forEach((pole) => onBoundary.add(pole));
  for (let index = 0; index <= 800; index += 1) beside.add(-reach + (2 * reach * index) / 800 + 1e-3);
  const random = seededRandom(`${context.seed}|interval`);
  for (let index = 0; index < 100; index += 1) beside.add(-reach + 2 * reach * random());
  [1e3, -1e3, 1e6, -1e6].forEach((value) => beside.add(value));
  const points = new Set<number>([...onBoundary, ...beside]);
  for (const x of points) {
    if (!onBoundary.has(x) && truthSet.isBorderline?.(x)) continue;
    const inAnswer = answerSet.contains(x);
    const holds = truthSet.contains(x);
    if (inAnswer !== holds) {
      const where = `${verify.variable} = ${formatNumber(x)}`;
      return failed(inAnswer ? `the answer includes ${where}, but there “${truthDescription}” is false` : `the answer leaves out ${where}, where “${truthDescription}” holds`);
    }
  }
  return passed(`agrees with “${truthDescription}” at ${points.size} points, including every endpoint`);
}

// ── ordinary differential equations ─────────────────────────────────────────

const derivativeSymbol = (order: number) => `cognifyDerivative${order}`;

/** Rewrites y, y', y'', dy/dx, d²y/dx² in an ODE as plain symbols, and finds the order. */
function rewriteOde(json: MathJsonExpression, functionName: string, variable: string): { json: MathJsonExpression; order: number } {
  let order = 0;
  const visit = (node: MathJsonExpression): MathJsonExpression => {
    if (node === functionName) return derivativeSymbol(0);
    if (!Array.isArray(node)) return node;
    if (node[0] === "Prime" && node[1] === functionName) {
      const k = typeof node[2] === "number" ? node[2] : 1;
      order = Math.max(order, k);
      return derivativeSymbol(k);
    }
    if (node[0] === "D") {
      let depth = 0;
      let inner: MathJsonExpression = node;
      while (Array.isArray(inner) && inner[0] === "D" && inner[2] === variable) {
        depth += 1;
        inner = inner[1] as MathJsonExpression;
      }
      if (Array.isArray(inner) && inner[0] === "Function" && Array.isArray(inner[1]) && inner[1][0] === "Block" && inner[1][1] === functionName) {
        order = Math.max(order, depth);
        return derivativeSymbol(depth);
      }
    }
    return [node[0], ...(node.slice(1) as MathJsonExpression[]).map(visit)] as MathJsonExpression;
  };
  return { json: visit(json), order };
}

function checkOde(answerLatex: string, verify: OdeVerify, context: CheckContext): CheckResult {
  // Read as written: dy/dx here is the unknown's derivative, never to be worked out symbolically.
  const equation = readLatex(verify.equation);
  if (!equation.ok) return invalid(`verify.equation “${verify.equation}” ${equation.error}`);
  const sides = equationSides(equation.expression);
  const rewritten = rewriteOde(sides ? ["Subtract", sides.left.json, sides.right.json] : equation.expression.json, verify.function, verify.variable);
  if (rewritten.order === 0) return invalid(`verify.equation has no derivative of ${verify.function} (write ${verify.function}', ${verify.function}'' or \\frac{d${verify.function}}{d${verify.variable}})`);
  const residual = boxMathJson(rewritten.json);
  const derivativeNames = Array.from({ length: rewritten.order + 1 }, (_, index) => derivativeSymbol(index));
  const parameters = freeVariables(residual).filter((name) => name !== verify.variable && !derivativeNames.includes(name));
  const residualFunction = compileRealFunction(residual);

  const parsedAnswer = readLatex(answerLatex);
  if (!parsedAnswer.ok) return invalid(`the answer “${answerLatex}” ${parsedAnswer.error}`);
  const answerSides = equationSides(parsedAnswer.expression);
  const explicit = !answerSides || symbolNameOf(answerSides.left) === verify.function;
  const domains = readDomains(verify.domain);
  if ("problem" in domains) return domains.problem;
  const random = seededRandom(`${context.seed}|ode`);

  if (explicit) {
    const candidate = answerSides ? answerSides.right : parsedAnswer.expression;
    if (candidate.unknowns.includes(verify.function)) return failed(`the answer still has ${verify.function} on the right-hand side`);
    const constants = freeVariables(candidate).filter((name) => name !== verify.variable && !parameters.includes(name));
    const constantsProblem = checkConstantCount(constants, verify);
    if (constantsProblem) return constantsProblem;
    const derivatives: RealFunction[] = [compileRealFunction(candidate)];
    let symbolic = true;
    for (let order = 1; order <= rewritten.order; order += 1) {
      const derivative = symbolicDerivative(candidate, verify.variable, order);
      if (derivative) derivatives.push(compileRealFunction(derivative));
      else if (order <= 2) {
        symbolic = false;
        const base = derivatives[0];
        derivatives.push((point) => numericDerivative((value) => base({ ...point, [verify.variable]: value }), point[verify.variable], order as 1 | 2));
      } else return invalid("Compute Engine couldn't differentiate the answer, and numeric derivatives go only to order 2");
    }
    const tolerance = symbolic ? 1e-8 : 1e-5;
    const sampled = sampleOdeResidual(residualFunction, derivativeNames, verify, [...constants, ...parameters], domains.sets, random, tolerance, (point) => derivatives.map((derivative) => derivative(point)));
    if (sampled) return sampled;
    // Initial conditions, at 21 digits.
    for (const condition of verify.initial) {
      const at = readRealConstant(condition.at);
      if ("error" in at) return invalid(`an initial condition's at “${condition.at}” ${at.error}`);
      const target = readExpressionOrExplain(condition.value, "an initial condition's value");
      if ("problem" in target) return target.problem;
      const parameterValues = Object.fromEntries(parameters.map((name) => [name, 1.3]));
      const derivative = condition.derivative === 0 ? candidate : symbolicDerivative(candidate, verify.variable, condition.derivative);
      if (!derivative) return invalid("couldn't differentiate the answer for an initial condition");
      const actual = preciseValueAt(derivative, { ...parameterValues, [verify.variable]: at.value });
      const wanted = preciseValueAt(target.expression, parameterValues);
      const label = `${verify.function}${"'".repeat(condition.derivative)}(${condition.at})`;
      if (!actual || !wanted) return failed(`${label} is undefined for the answer`);
      if (!complexValuesMatch(actual, wanted, { absolute: 1e-10, relative: 1e-10 })) return failed(`${label} is ${formatComplex(actual)} for the answer, but the condition says ${formatComplex(wanted)}`);
    }
    return passed(`satisfies the ODE${verify.initial.length > 0 ? " and its initial conditions" : ""}`);
  }

  // Implicit solution G(x, y) = C of a first-order ODE: y' = −G_x / G_y.
  if (rewritten.order !== 1) return invalid("an implicit answer (an equation in x and y) can be checked only for a first-order ODE");
  const relation = boxMathJson(["Subtract", answerSides!.left.json, answerSides!.right.json]);
  const gx = symbolicDerivative(relation, verify.variable);
  const gy = symbolicDerivative(relation, verify.function);
  if (!gx || !gy) return invalid("Compute Engine couldn't differentiate the implicit answer");
  const slope = compileRealFunction(boxMathJson(["Negate", ["Divide", gx.json, gy.json]]));
  const constants = freeVariables(relation).filter((name) => name !== verify.variable && name !== verify.function && !parameters.includes(name));
  const constantsProblem = checkConstantCount(constants, verify);
  if (constantsProblem) return constantsProblem;
  const sampled = sampleOdeResidual(residualFunction, derivativeNames, verify, [...constants, ...parameters, verify.function], domains.sets, random, 1e-8, (point) => [point[verify.function], slope(point)]);
  if (sampled) return sampled;
  for (const condition of verify.initial) {
    if (condition.derivative !== 0) return invalid("an implicit answer can only be checked against y(a) = b conditions");
    const at = readRealConstant(condition.at);
    const target = readRealConstant(condition.value);
    if ("error" in at || "error" in target) return invalid("an initial condition isn't a number");
    const relationFunction = compileRealFunction(relation);
    const value = relationFunction({ [verify.variable]: at.value, [verify.function]: target.value });
    if (!numbersMatch(value, 0, { absolute: 1e-9, relative: 0 })) return failed(`the answer's curve doesn't pass through ${verify.function}(${condition.at}) = ${condition.value}`);
  }
  return passed("the implicit solution satisfies the ODE");
}

function checkConstantCount(constants: string[], verify: OdeVerify): CheckResult | undefined {
  if (verify.initial.length === 0 && verify.constants === undefined) {
    return invalid("with no initial conditions, verify.constants must say how many arbitrary constants the answer has (0 for one particular solution)");
  }
  const expected = verify.constants ?? 0;
  if (constants.length !== expected) {
    return failed(`the answer has ${constants.length} arbitrary constant${constants.length === 1 ? "" : "s"}${constants.length > 0 ? ` (${constants.join(", ")})` : ""}, but ${expected} ${expected === 1 ? "was" : "were"} expected`);
  }
  return undefined;
}

function sampleOdeResidual(
  residualFunction: RealFunction,
  derivativeNames: string[],
  verify: OdeVerify,
  freeNames: string[],
  domains: Record<string, RealSet>,
  random: () => number,
  tolerance: number,
  derivativesAt: (point: Record<string, number>) => number[],
): CheckResult | undefined {
  let agreements = 0;
  for (let attempt = 0; attempt < 80 && agreements < 8; attempt += 1) {
    const point = samplePoint(random, [verify.variable, ...freeNames], defaultSampleRanges[0], { domains });
    if (!point) continue;
    const values = derivativesAt(point);
    if (values.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e8)) continue;
    const residualPoint: Record<string, number> = { ...point };
    derivativeNames.forEach((name, index) => (residualPoint[name] = values[index]));
    const residual = residualFunction(residualPoint);
    if (!Number.isFinite(residual)) continue;
    const scale = Math.max(1, ...values.map(Math.abs), Math.abs(point[verify.variable]) ** 2);
    if (Math.abs(residual) > tolerance * scale * 10) {
      return failed(`it doesn't satisfy the ODE at ${formatPoint(point)}: the two sides differ by ${formatNumber(residual)}`);
    }
    agreements += 1;
  }
  if (agreements < 8) return invalid(`could check the ODE at only ${agreements} sample points; give verify.domain`);
  return undefined;
}

// ── Laplace transforms ──────────────────────────────────────────────────────

function checkLaplace(answerLatex: string, verify: LaplaceVerify | InverseLaplaceVerify, context: CheckContext): CheckResult {
  // In a Laplace question u(t − a) and u_a(t) are the unit step.
  const given = readExpressionOrExplain(rewriteBareUnitStep(verify.of), "verify.of");
  if ("problem" in given) return given.problem;
  const answerLatexWithoutLabel = stripAnswerLabel(rewriteBareUnitStep(answerLatex));
  const answer = readAnswerExpression(answerLatexWithoutLabel);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);
  const timeFunction = verify.type === "laplace" ? given.expression : answer.expression;
  const transform = verify.type === "laplace" ? answer.expression : given.expression;
  const t = verify.variable;
  const s = verify.transformVariable;
  if (verify.type === "laplace" && transform.unknowns.includes(t)) return failed(`the transform still has ${t}; it should be a function of ${s}`);
  if (verify.type === "inverse_laplace" && timeFunction.unknowns.includes(s)) return failed(`the answer still has ${s}; it should be a function of ${t}`);
  const abscissa = readExpressionOrExplain(verify.convergesFor, "verify.converges_for");
  if ("problem" in abscissa) return abscissa.problem;
  const parameters = unionOfVariables([timeFunction, transform, abscissa.expression]).filter((name) => name !== t && name !== s);
  const f = compileRealFunction(timeFunction);
  const F = compileRealFunction(transform);
  const sigma = compileRealFunction(abscissa.expression);
  const random = seededRandom(`${context.seed}|laplace`);
  const rounds = parameters.length === 0 ? 1 : 3;
  for (let round = 0; round < rounds; round += 1) {
    const parameterValues = Object.fromEntries(parameters.map((name) => [name, 0.5 + 2 * random()]));
    const convergence = sigma(parameterValues);
    if (!Number.isFinite(convergence)) return invalid("verify.converges_for isn't a number");
    for (const offset of [1.3, 2.2, 3.7]) {
      const sValue = convergence + offset;
      const horizon = Math.max(8, 64 / offset);
      const integral = integrateAdaptiveSimpson((tValue) => Math.exp(-sValue * tValue) * f({ ...parameterValues, [t]: tValue }), 0, horizon, 1e-12);
      if (integral.undefinedAt !== undefined) return invalid(`f(${t}) is undefined at ${t} = ${formatNumber(integral.undefinedAt)}`);
      const expected = F({ ...parameterValues, [s]: sValue });
      const point = formatPoint({ ...parameterValues, [s]: sValue });
      if (!Number.isFinite(expected)) return failed(`the transform is undefined at ${point}`);
      if (!numbersMatch(integral.value, expected, { absolute: 1e-8, relative: 1e-7 })) {
        const hint = verify.convergesFor === "0" ? " (if the transform exists only for s > a, set verify.converges_for)" : "";
        return failed(`at ${point}, ∫₀^∞ e^{−${s}${t}} f(${t}) d${t} ≈ ${formatNumber(integral.value)} but the transform gives ${formatNumber(expected)}${hint}`);
      }
    }
  }
  return passed(`∫₀^∞ e^{−${s}${t}} f(${t}) d${t} matches the transform at ${3 * rounds} values of ${s}`);
}

// ── Taylor polynomials ──────────────────────────────────────────────────────

function checkTaylor(answerLatex: string, verify: TaylorVerify, context: CheckContext): CheckResult {
  const function_ = readExpressionOrExplain(verify.of, "verify.of");
  if ("problem" in function_) return function_.problem;
  if (verify.variables.length !== verify.at.length) return invalid("verify.at needs one value per variable");
  const centre: Record<string, number> = {};
  for (const [index, name] of verify.variables.entries()) {
    const value = readRealConstant(verify.at[index]);
    if ("error" in value) return invalid(`verify.at “${verify.at[index]}” ${value.error}`);
    centre[name] = value.value;
  }
  const withoutTail = cleanLatex(answerLatex).replace(/\s*\+\s*(?:\\cdots|\\ldots|\\dots|\.\.\.|O\s*\\?\(.*\\?\)|O\(.*\))\s*$/, "");
  const answer = readAnswerExpression(withoutTail);
  if (!answer.ok) return invalid(`the answer “${answerLatex}” ${answer.error}`);

  // Σ over multi-indices α with |α| ≤ order of ∂^α f(a) / α! · Π (x_i − a_i)^α_i
  const terms: Array<{ coefficient: number; powers: number[] }> = [];
  const derivativeCache = new Map<string, Expression | undefined>();
  const derivativeFor = (powers: number[]): Expression | undefined => {
    const key = powers.join(",");
    if (derivativeCache.has(key)) return derivativeCache.get(key);
    let current: Expression | undefined = function_.expression;
    powers.forEach((power, index) => {
      for (let step = 0; step < power && current; step += 1) current = symbolicDerivative(current, verify.variables[index]);
    });
    derivativeCache.set(key, current);
    return current;
  };
  for (const powers of multiIndices(verify.variables.length, verify.order)) {
    const derivative = derivativeFor(powers);
    if (!derivative) return invalid("Compute Engine couldn't differentiate verify.of far enough");
    const value = preciseValueAt(derivative, centre);
    if (!value || Math.abs(value.im) > 1e-12) return invalid(`a derivative of verify.of isn't defined at the centre ${formatPoint(centre)}`);
    const factorial = powers.reduce((product, power) => product * factorialOf(power), 1);
    terms.push({ coefficient: value.re / factorial, powers });
  }
  const polynomial: RealFunction = (point) =>
    terms.reduce((total, term) => total + term.coefficient * term.powers.reduce((product, power, index) => product * (point[verify.variables[index]] - centre[verify.variables[index]]) ** power, 1), 0);
  const answerFunction = compileRealFunction(answer.expression);
  const strangers = freeVariables(answer.expression).filter((name) => !verify.variables.includes(name));
  if (strangers.length > 0) return failed(`the answer has ${strangers.join(", ")}, which isn't a variable of the series`);
  return verdictFromSampling(sampleAndCompare(answerFunction, polynomial, verify.variables, { seed: context.seed }), "Taylor polynomial's");
}

function multiIndices(variableCount: number, maximumDegree: number): number[][] {
  const result: number[][] = [];
  const build = (prefix: number[], remaining: number) => {
    if (prefix.length === variableCount) {
      result.push(prefix);
      return;
    }
    for (let power = 0; power <= remaining; power += 1) build([...prefix, power], remaining - power);
  };
  build([], maximumDegree);
  return result;
}

function factorialOf(value: number): number {
  let product = 1;
  for (let factor = 2; factor <= value; factor += 1) product *= factor;
  return product;
}
