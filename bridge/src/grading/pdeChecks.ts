// The pde verify type (verifyTypes.ts PdeVerify; graph/README.md "pde"): a partial
// differential equation and a solution checked against each other by substitution at
// seeded sample points, never by comparing the answer with a worked copy of it.
//
// Two directions share one core ("does this family of functions satisfy this PDE?"):
// - verify.equation: the student's answer is a solution. Explicit (u = …) or, for a
//   first-order PDE, implicit (z − x = f(x − y)). It may hold arbitrary functions f and g,
//   which are replaced by three different test functions in turn. Its partial derivatives
//   come from Compute Engine (central differences when it can't), and every condition
//   (u(0, t) = 0, u_t(x, 0) = 0, z = 0 on y = 2x) is checked along its line or curve.
// - verify.family: the student's answer is the PDE formed by eliminating the family's
//   arbitrary constants or functions. Every member of the family (constants sampled,
//   f and g replaced by test functions) must satisfy it, it must have a derivative in it
//   and none of the constants, and it must not hold for every z (0 = 0 is no PDE).
//
// Derivatives are written u_x, u_{xx}, u_{xt}, \frac{\partial u}{\partial x},
// \frac{\partial^2 u}{\partial x \partial t}; with variables [x, y] also p, q, r, s, t for
// z_x, z_y, z_xx, z_xy, z_yy (the notation Indian textbooks use).

import { failed, invalid, passed, samplePoint, stripAnswerLabel, type CheckResult } from "./cas.js";
import { readRealSet, type RealSet } from "./intervalAnswers.js";
import {
  boxMathJson,
  compileRealFunction,
  freeVariables,
  operandsOf,
  preciseValueAt,
  readLatex,
  symbolicDerivative,
  type Expression,
  type MathJsonExpression,
  type RealFunction,
} from "./mathEngine.js";
import { findRealRoots, numericDerivative } from "./numericCalculus.js";
import { complexValuesMatch, defaultSampleRanges, formatNumber, formatPoint, numbersMatch, seededRandom } from "./numericSampling.js";
import type { PdeCondition, PdeVerify, VariableDomains } from "./verifyTypes.js";

/** The arbitrary functions allowed in a family or a general solution when the verify block names none. */
export const defaultArbitraryFunctions = ["f", "g"] as const;

// Test functions put in place of an arbitrary function f(s): different shapes, so a PDE that
// holds for one by luck fails for another.
const testFunctions: Array<{ describe: string; json: (s: MathJsonExpression) => MathJsonExpression }> = [
  { describe: "sin s + s²/2", json: (s) => ["Add", ["Sin", s], ["Multiply", ["Rational", 1, 2], ["Power", s, 2]]] },
  { describe: "e^{0.4s}", json: (s) => ["Power", "ExponentialE", ["Multiply", 0.4, s]] },
  { describe: "s³/6 − s + 1", json: (s) => ["Add", ["Divide", ["Power", s, 3], 6], ["Negate", s], 1] },
];

const pqNotation: Record<string, [number, number]> = { p: [1, 0], q: [0, 1], r: [2, 0], s: [1, 1], t: [0, 2] };

const partialSymbol = (counts: readonly number[]) => `cognifyPartial${counts.join("v")}`;
const totalOrder = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);

/** A PDE as a residual (left − right) whose derivatives of the unknown are plain symbols. */
interface PdeResidual {
  residual: Expression;
  /** symbol → how many times it differentiates by each variable. */
  partials: Map<string, number[]>;
  order: number;
  /** Its other free symbols: the PDE's own constants (c in u_t = c²u_xx). */
  parameters: string[];
}

/** A family of candidate functions: explicit (u = expression) or implicit (G = 0 in the variables and u). */
interface SolutionFamily {
  kind: "explicit" | "implicit";
  json: MathJsonExpression;
  /** Arbitrary functions in it, replaced by test functions. */
  functions: string[];
  /** Its free constants, sampled at random. */
  constants: string[];
}

interface PdeContext {
  seed: string;
}

/** Runs a pde verify block on one answer. */
export function checkPde(answerLatex: string, verify: PdeVerify, context: PdeContext): CheckResult {
  if ((verify.equation === undefined) === (verify.family === undefined)) return invalid("verify needs exactly one of equation (the answer solves it) or family (the answer is its PDE)");
  if (verify.variables.length === 0) return invalid("verify.variables must name the independent variables, e.g. [x, t]");
  const domains = readDomains(verify.domain);
  if ("problem" in domains) return domains.problem;
  return verify.family !== undefined ? checkPdeOfFamily(answerLatex, verify, verify.family, domains.sets, context) : checkPdeSolution(answerLatex, verify, verify.equation!, domains.sets, context);
}

// ── the answer solves verify.equation ───────────────────────────────────────

function checkPdeSolution(answerLatex: string, verify: PdeVerify, equationLatex: string, domains: Record<string, RealSet>, context: PdeContext): CheckResult {
  const fn = verify.function;
  const pde = readPde(equationLatex, fn, verify.variables);
  if ("error" in pde) return invalid(`verify.equation “${equationLatex}” ${pde.error}`);
  const allowed = verify.functions ?? [...defaultArbitraryFunctions];
  const reading = readLatex(stripAnswerLabel(answerLatex), { functions: allowed });
  if (!reading.ok) return invalid(`the answer “${answerLatex}” ${reading.error}`);
  const family = familyFrom(reading.expression.json, fn, verify.variables, allowed);
  if ("error" in family) return failed(`the answer ${family.error}`);
  const constants = family.constants.filter((name) => !pde.parameters.includes(name));
  const expected = verify.constants ?? 0;
  if (constants.length !== expected) {
    return failed(`the answer has ${constants.length} arbitrary constant${constants.length === 1 ? "" : "s"}${constants.length > 0 ? ` (${constants.join(", ")})` : ""}, but ${expected} ${expected === 1 ? "was" : "were"} expected`);
  }
  if (family.kind === "implicit" && pde.order > 1) return invalid("an implicit answer can be checked only against a first-order PDE; write the solution as u = …");
  const sampled = [...new Set([...family.constants, ...pde.parameters])];
  const satisfied = familySatisfiesPde({ ...family, constants: sampled }, pde, fn, verify.variables, domains, `${context.seed}|pde`, (where, detail) => `it doesn't satisfy the PDE at ${where}: ${detail}`);
  if (satisfied.status !== "passed") return satisfied;
  if (verify.conditions.length > 0 && family.functions.length > 0) return failed(`the answer still has the arbitrary function ${family.functions[0]}, but the conditions pick one solution`);
  for (const condition of verify.conditions) {
    const outcome = checkCondition(condition, family, fn, verify.variables, sampled, domains, context);
    if (outcome) return outcome;
  }
  const conditions = verify.conditions.length;
  return passed(`satisfies the PDE${conditions > 0 ? ` and ${conditions === 1 ? "its condition" : `all ${conditions} conditions`}` : ""} (${satisfied.message})`);
}

function checkCondition(
  condition: PdeCondition,
  family: SolutionFamily,
  fn: string,
  variables: readonly string[],
  sampled: readonly string[],
  domains: Record<string, RealSet>,
  context: PdeContext,
): CheckResult | undefined {
  const label = conditionLabel(condition, fn, variables);
  const fixed: Record<string, Expression> = {};
  for (const [name, latex] of Object.entries(condition.at)) {
    if (!variables.includes(name)) return invalid(`a condition's at names ${name}, which isn't one of verify.variables (${variables.join(", ")})`);
    const reading = readLatex(latex);
    if (!reading.ok) return invalid(`a condition's at.${name} “${latex}” ${reading.error}`);
    fixed[name] = reading.expression;
  }
  const valueReading = readLatex(condition.value);
  if (!valueReading.ok) return invalid(`the condition ${label}'s value “${condition.value}” ${valueReading.error}`);
  const free = variables.filter((name) => !(name in fixed));
  const random = seededRandom(`${context.seed}|condition|${label}`);
  const target = compileRealFunction(valueReading.expression);
  let actual: (point: Record<string, number>) => number;
  let precise: ((point: Record<string, number>) => number | undefined) | undefined;
  if (family.kind === "explicit") {
    let expression: Expression | undefined = boxMathJson(family.json);
    for (const name of condition.derivative) expression = expression ? symbolicDerivative(expression, name) : undefined;
    if (!expression) return invalid(`couldn't differentiate the answer for the condition ${label}`);
    const along = expression.subs(fixed);
    const compiled = compileRealFunction(along);
    actual = (point) => compiled(point);
    precise = (point) => {
      const value = preciseValueAt(along, point);
      return value && Math.abs(value.im) < 1e-12 ? value.re : undefined;
    };
  } else {
    if (condition.derivative.length > 0) return invalid(`the condition ${label} needs an explicit answer (u = …)`);
    // The relation G = 0 must hold with u set to the condition's value along the curve.
    const relation = boxMathJson(family.json).subs(fixed);
    const compiled = compileRealFunction(relation);
    actual = (point) => {
      const value = target(point);
      return Number.isFinite(value) ? compiled({ ...point, [fn]: value }) : Number.NaN;
    };
  }
  const isImplicit = family.kind === "implicit";
  let agreements = 0;
  const needed = free.length === 0 ? 1 : 6;
  for (let attempt = 0; attempt < 60 && agreements < needed; attempt += 1) {
    const point = samplePoint(random, [...free, ...sampled], defaultSampleRanges[0], { domains }) ?? {};
    const left = actual(point);
    const right = isImplicit ? 0 : target(point);
    if (!Number.isFinite(left) || !Number.isFinite(right)) continue;
    if (numbersMatch(left, right, { absolute: 1e-9, relative: 1e-9 })) {
      agreements += 1;
      continue;
    }
    const recheck = precise?.(point);
    const preciseTarget = preciseValueAt(valueReading.expression, point);
    if (recheck !== undefined && preciseTarget && complexValuesMatch({ re: recheck, im: 0 }, preciseTarget, { absolute: 1e-9, relative: 1e-9 })) {
      agreements += 1;
      continue;
    }
    const where = Object.keys(point).length > 0 ? ` at ${formatPoint(point)}` : "";
    return isImplicit
      ? failed(`the answer's surface doesn't meet the condition ${label} = ${condition.value}${where}`)
      : failed(`for the answer, ${label} is ${formatNumber(left)}${where}, but the condition says ${formatNumber(right)}`);
  }
  if (agreements < needed) return invalid(`could check the condition ${label} at only ${agreements} points; give verify.domain`);
  return undefined;
}

function conditionLabel(condition: PdeCondition, fn: string, variables: readonly string[]): string {
  const name = condition.derivative.length > 0 ? `${fn}_{${condition.derivative.join("")}}` : fn;
  return `${name}(${variables.map((variable) => condition.at[variable] ?? variable).join(", ")})`;
}

// ── the answer is the PDE of verify.family ──────────────────────────────────

function checkPdeOfFamily(answerLatex: string, verify: PdeVerify, familyLatex: string, domains: Record<string, RealSet>, context: PdeContext): CheckResult {
  const fn = verify.function;
  const allowed = verify.functions ?? [...defaultArbitraryFunctions];
  const familyReading = readLatex(familyLatex, { functions: allowed });
  if (!familyReading.ok) return invalid(`verify.family “${familyLatex}” ${familyReading.error}`);
  const family = familyFrom(familyReading.expression.json, fn, verify.variables, allowed);
  if ("error" in family) return invalid(`verify.family ${family.error}`);
  const parameters = verify.parameters ?? family.constants;

  const answerReading = readLatex(answerLatex, { functions: allowed });
  if (!answerReading.ok) return invalid(`the answer “${answerLatex}” ${answerReading.error}`);
  const leftInAnswer = functionsUsed(answerReading.expression.json, allowed);
  if (leftInAnswer.length > 0) return failed(`the answer still has the arbitrary function ${leftInAnswer[0]}; eliminate it`);
  const pde = pdeFromJson(answerReading.expression.json, fn, verify.variables);
  if (pde.order === 0) {
    const notation = verify.variables.length === 2 && verify.variables[0] === "x" && verify.variables[1] === "y" ? "p and q, or z_x and z_y" : `${fn}_${verify.variables[0]} and so on`;
    return failed(`the answer has no derivative of ${fn}, so it isn't a PDE (write ${notation})`);
  }
  const keptConstants = pde.parameters.filter((name) => parameters.includes(name));
  if (keptConstants.length > 0) return failed(`the answer still has the constant${keptConstants.length > 1 ? "s" : ""} ${keptConstants.join(", ")}; eliminate the family's arbitrary constants`);
  if (pde.parameters.length > 0) return failed(`the answer has ${pde.parameters.join(", ")}, which ${pde.parameters.length > 1 ? "aren't variables or derivatives" : "isn't a variable or a derivative"} of ${fn}`);
  if (verify.order !== undefined && pde.order !== verify.order) return failed(`the answer is a PDE of order ${pde.order}, but eliminating the family's constants gives one of order ${verify.order}`);
  if (family.kind === "implicit" && pde.order > 1) return invalid("an implicit verify.family can be checked only against a first-order PDE; write the family as z = …");

  // 0 = 0, or z = z, holds for every surface: not a PDE of this family.
  const trivial = holdsForEverything(pde, verify.variables, `${context.seed}|pde-trivial`);
  if (trivial) return failed("the answer holds whatever z and its derivatives are, so it says nothing about the family");

  const satisfied = familySatisfiesPde({ ...family, constants: parameters }, pde, fn, verify.variables, domains, `${context.seed}|pde-family`, (where, detail) => `a member of the family doesn't satisfy it at ${where}: ${detail}`);
  if (satisfied.status !== "passed") return satisfied;
  return passed(`every member of the family satisfies it (${satisfied.message})`);
}

function holdsForEverything(pde: PdeResidual, variables: readonly string[], seed: string): boolean {
  const residual = compileRealFunction(pde.residual);
  const random = seededRandom(seed);
  const names = [...variables, ...pde.partials.keys()];
  let checked = 0;
  for (let attempt = 0; attempt < 40 && checked < 12; attempt += 1) {
    const point = samplePoint(random, names, defaultSampleRanges[0], {});
    if (!point) continue;
    const value = residual(point);
    if (!Number.isFinite(value)) continue;
    const scale = Math.max(1, ...Object.values(point).map(Math.abs));
    if (Math.abs(value) > 1e-7 * scale) return false;
    checked += 1;
  }
  return checked > 0;
}

// ── the shared core: does every member of a family satisfy a PDE? ───────────

function familySatisfiesPde(
  family: SolutionFamily,
  pde: PdeResidual,
  fn: string,
  variables: readonly string[],
  domains: Record<string, RealSet>,
  seed: string,
  describeFailure: (where: string, detail: string) => string,
): CheckResult {
  const residual = compileRealFunction(pde.residual);
  // The size of the PDE's own terms at a point: a decaying solution (e^{−36t}) is tiny where
  // it's sampled, so the residual is judged against its terms, never against 1.
  const terms = (pde.residual.operator === "Add" ? operandsOf(pde.residual) : [pde.residual]).map(compileRealFunction);
  const combinations = family.functions.length === 0 ? [0] : [0, 1, 2];
  const perCombination = family.functions.length === 0 ? 8 : 4;
  let agreements = 0;
  let numeric = false;
  for (const combination of combinations) {
    const json = withTestFunctions(family.json, family.functions, combination);
    if ("error" in json) return invalid(json.error);
    const random = seededRandom(`${seed}|${combination}`);
    const evaluate = family.kind === "explicit" ? explicitPartials(boxMathJson(json.json), pde, variables) : implicitPartials(boxMathJson(json.json), pde, fn, variables);
    if ("problem" in evaluate) return evaluate.problem;
    numeric ||= evaluate.numeric;
    const tolerance = evaluate.numeric ? 1e-5 : 1e-8;
    const functionsNote = family.functions.length > 0 ? ` (with ${family.functions.map((name, index) => `${name}(s) = ${testFunctions[(combination + index) % testFunctions.length].describe}`).join(", ")})` : "";
    let found = 0;
    for (let attempt = 0; attempt < 80 && found < perCombination; attempt += 1) {
      const point = samplePoint(random, [...variables, ...family.constants], defaultSampleRanges[0], { domains });
      if (!point) continue;
      for (const partialValues of evaluate.at(point)) {
        const values = Object.values(partialValues);
        if (values.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e30)) continue;
        const at = { ...point, ...partialValues };
        const value = residual(at);
        if (!Number.isFinite(value)) continue;
        const scale = Math.max(...terms.map((term) => Math.abs(term(at))).filter(Number.isFinite), ...values.map(Math.abs));
        if (!(scale > 1e-100)) continue; // everything vanishes here: nothing to compare
        if (Math.abs(value) > 10 * tolerance * scale) {
          const shown = describePartials(partialValues, pde, fn, variables);
          return failed(describeFailure(`${formatPoint(point)}${functionsNote}`, `with ${shown}, the two sides differ by ${formatNumber(value)}`));
        }
        found += 1;
        agreements += 1;
      }
    }
    if (found < Math.min(perCombination, 3)) return invalid(`could check the PDE at only ${found} points${functionsNote}; give verify.domain`);
  }
  return passed(`checked at ${agreements} points${numeric ? ", with numerical derivatives" : ""}`);
}

type PartialEvaluator = { at: (point: Record<string, number>) => Array<Record<string, number>>; numeric: boolean } | { problem: CheckResult };

// u given explicitly: each partial derivative the PDE uses, by Compute Engine (central
// differences for order ≤ 2 when it can't).
function explicitPartials(solution: Expression, pde: PdeResidual, variables: readonly string[]): PartialEvaluator {
  const base = compileRealFunction(solution);
  const evaluators: Array<[string, RealFunction]> = [];
  let numeric = false;
  for (const [name, counts] of pde.partials) {
    let current: Expression | undefined = solution;
    counts.forEach((count, index) => {
      for (let step = 0; step < count && current; step += 1) current = symbolicDerivative(current, variables[index]);
    });
    if (current) {
      evaluators.push([name, compileRealFunction(current)]);
      continue;
    }
    if (totalOrder(counts) > 2) return { problem: invalid("Compute Engine couldn't differentiate the solution, and numerical partial derivatives go only to order 2") };
    numeric = true;
    evaluators.push([name, numericPartial(base, counts, variables)]);
  }
  return { numeric, at: (point) => [Object.fromEntries(evaluators.map(([name, evaluate]) => [name, evaluate(point)]))] };
}

function numericPartial(base: RealFunction, counts: readonly number[], variables: readonly string[]): RealFunction {
  const steps = counts.flatMap((count, index) => Array.from({ length: count }, () => variables[index]));
  if (steps.length === 0) return base;
  if (steps.length === 2 && steps[0] === steps[1]) {
    const variable = steps[0];
    return (point) => numericDerivative((value) => base({ ...point, [variable]: value }), point[variable], 2);
  }
  const first = (point: Record<string, number>) => numericDerivative((value) => base({ ...point, [steps[0]]: value }), point[steps[0]], 1);
  if (steps.length === 1) return first;
  return (point) => numericDerivative((value) => first({ ...point, [steps[1]]: value }), point[steps[1]], 1);
}

// u given implicitly by G = 0 (first order only): at each sampled point the values of u on the
// surface are G's roots, and u_v = −G_v / G_u.
function implicitPartials(relation: Expression, pde: PdeResidual, fn: string, variables: readonly string[]): PartialEvaluator {
  const g = compileRealFunction(relation);
  const gu = symbolicDerivative(relation, fn);
  const gv = variables.map((variable) => symbolicDerivative(relation, variable));
  if (!gu || gv.some((derivative) => !derivative)) return { problem: invalid("Compute Engine couldn't differentiate the implicit relation") };
  const guFunction = compileRealFunction(gu);
  const gvFunctions = gv.map((derivative) => compileRealFunction(derivative!));
  return {
    numeric: false,
    at: (point) => {
      const roots = findRealRoots((value) => g({ ...point, [fn]: value }), -30, 30, 1500).slice(0, 2);
      const results: Array<Record<string, number>> = [];
      for (const root of roots) {
        const onSurface = { ...point, [fn]: root };
        const slope = guFunction(onSurface);
        if (!Number.isFinite(slope) || Math.abs(slope) < 1e-8) continue;
        const values: Record<string, number> = {};
        for (const [name, counts] of pde.partials) {
          const order = totalOrder(counts);
          if (order === 0) values[name] = root;
          else values[name] = -gvFunctions[counts.indexOf(1)](onSurface) / slope;
        }
        results.push(values);
      }
      return results;
    },
  };
}

function describePartials(values: Record<string, number>, pde: PdeResidual, fn: string, variables: readonly string[]): string {
  return [...pde.partials.entries()]
    .map(([name, counts]) => {
      const steps = counts.flatMap((count, index) => Array.from({ length: count }, () => variables[index])).join("");
      return `${steps ? `${fn}_${steps}` : fn} = ${formatNumber(values[name])}`;
    })
    .join(", ");
}

// ── reading PDEs and families ───────────────────────────────────────────────

function readPde(latex: string, fn: string, variables: readonly string[]): PdeResidual | { error: string } {
  const reading = readLatex(latex);
  if (!reading.ok) return { error: reading.error };
  const pde = pdeFromJson(reading.expression.json, fn, variables);
  if (pde.order === 0) return { error: `has no derivative of ${fn} (write ${fn}_${variables[0]}, ${fn}_{${variables[0]}${variables[0]}} or \\frac{\\partial ${fn}}{\\partial ${variables[0]}})` };
  return pde;
}

/** An equation (or an expression meaning "= 0") as a residual with its derivatives of `fn` as symbols. */
function pdeFromJson(json: MathJsonExpression, fn: string, variables: readonly string[]): PdeResidual {
  const residualJson: MathJsonExpression = Array.isArray(json) && json[0] === "Equal" && json.length === 3 ? ["Subtract", json[1] as MathJsonExpression, json[2] as MathJsonExpression] : json;
  const partials = new Map<string, number[]>();
  const usePq = variables.length === 2 && variables[0] === "x" && variables[1] === "y";
  const record = (counts: number[]): string => {
    const name = partialSymbol(counts);
    partials.set(name, counts);
    return name;
  };
  const visit = (node: MathJsonExpression): MathJsonExpression => {
    if (typeof node === "string") {
      if (node === fn) return record(variables.map(() => 0));
      if (usePq && node in pqNotation) return record([...pqNotation[node]]);
      const subscript = subscriptCounts(node, fn, variables);
      return subscript ? record(subscript) : node;
    }
    if (!Array.isArray(node)) return node;
    if (node[0] === "D") {
      const counts = derivativeCounts(node, fn, variables);
      if (counts) return record(counts);
    }
    return [node[0], ...(node.slice(1) as MathJsonExpression[]).map(visit)] as MathJsonExpression;
  };
  const rewritten = visit(residualJson);
  const residual = boxMathJson(rewritten);
  const order = Math.max(0, ...[...partials.values()].map(totalOrder));
  const parameters = freeVariables(residual).filter((name) => !partials.has(name) && !variables.includes(name));
  return { residual, partials, order, parameters };
}

// "u_xx" → [2, 0] for variables [x, t]; the subscript must be made only of variable names.
function subscriptCounts(symbol: string, fn: string, variables: readonly string[]): number[] | undefined {
  if (!symbol.startsWith(`${fn}_`)) return undefined;
  let rest = symbol.slice(fn.length + 1).replace(/[{}]/g, "");
  const counts = variables.map(() => 0);
  const byLength = [...variables].map((name, index) => ({ name, index })).sort((first, second) => second.name.length - first.name.length);
  while (rest.length > 0) {
    const match = byLength.find(({ name }) => rest.startsWith(name));
    if (!match) return undefined;
    counts[match.index] += 1;
    rest = rest.slice(match.name.length);
  }
  return totalOrder(counts) > 0 ? counts : undefined;
}

// ["D", ["Function", ["Block", "u"], "x", "x"], "x", "x"] (from \frac{\partial^2 u}{\partial x^2}) → [2, 0].
function derivativeCounts(node: MathJsonExpression[], fn: string, variables: readonly string[]): number[] | undefined {
  let target = node[1];
  if (Array.isArray(target) && target[0] === "Function") target = target[1] as MathJsonExpression;
  if (Array.isArray(target) && target[0] === "Block" && target.length === 2) target = target[1] as MathJsonExpression;
  if (target !== fn) return undefined;
  const counts = variables.map(() => 0);
  for (const variable of node.slice(2)) {
    const index = typeof variable === "string" ? variables.indexOf(variable) : -1;
    if (index < 0) return undefined;
    counts[index] += 1;
  }
  return totalOrder(counts) > 0 ? counts : undefined;
}

/** A solution or family as written: u = expression (explicit), an expression, or a relation in u (implicit). */
function familyFrom(json: MathJsonExpression, fn: string, variables: readonly string[], allowed: readonly string[]): SolutionFamily | { error: string } {
  const functions = functionsUsed(json, allowed);
  const symbolsOf = (expression: MathJsonExpression) => freeVariables(boxMathJson(expression)).filter((name) => name !== fn && !variables.includes(name) && !allowed.includes(name));
  if (Array.isArray(json) && json[0] === "Equal" && json.length === 3) {
    const [left, right] = [json[1] as MathJsonExpression, json[2] as MathJsonExpression];
    if (left === fn && !mentions(right, fn)) return { kind: "explicit", json: right, functions, constants: symbolsOf(right) };
    if (right === fn && !mentions(left, fn)) return { kind: "explicit", json: left, functions, constants: symbolsOf(left) };
    const relation: MathJsonExpression = ["Subtract", left, right];
    if (!mentions(relation, fn)) return { error: `is an equation without ${fn}` };
    return { kind: "implicit", json: relation, functions, constants: symbolsOf(relation) };
  }
  if (mentions(json, fn)) return { error: `still has ${fn} in it; write ${fn} = …` };
  return { kind: "explicit", json, functions, constants: symbolsOf(json) };
}

function mentions(json: MathJsonExpression, symbol: string): boolean {
  if (json === symbol) return true;
  return Array.isArray(json) && (json.slice(1) as MathJsonExpression[]).some((operand) => mentions(operand, symbol));
}

function functionsUsed(json: MathJsonExpression, allowed: readonly string[]): string[] {
  const used = new Set<string>();
  const visit = (node: MathJsonExpression) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === "string" && allowed.includes(node[0])) used.add(node[0]);
    for (const operand of node.slice(1) as MathJsonExpression[]) visit(operand);
  };
  visit(json);
  return [...used].sort();
}

// f(…) and g(…) replaced by test functions; the `combination`th set of them.
function withTestFunctions(json: MathJsonExpression, functions: readonly string[], combination: number): { json: MathJsonExpression } | { error: string } {
  let problem: string | undefined;
  const visit = (node: MathJsonExpression): MathJsonExpression => {
    if (!Array.isArray(node)) return node;
    const operands = (node.slice(1) as MathJsonExpression[]).map(visit);
    const index = typeof node[0] === "string" ? functions.indexOf(node[0]) : -1;
    if (index < 0) return [node[0], ...operands] as MathJsonExpression;
    if (operands.length !== 1) {
      problem ??= `the arbitrary function ${node[0]} must take one argument here (it has ${operands.length})`;
      return node;
    }
    return testFunctions[(combination + index) % testFunctions.length].json(operands[0]);
  };
  const result = visit(json);
  return problem ? { error: problem } : { json: result };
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
