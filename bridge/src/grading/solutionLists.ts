// Reading a list of solutions the way students and our items write them:
//   "x = 2, x = 3"   "x = 2 \text{ or } x = 3"   "x = \pm 3"   "2, 3"   "x \in \{2, 3\}"
//   "x = 1, y = 2" (one solution of a system)   "(1, 2), (2, 1)" (tuples in verify.variables order)
//   "x = n\pi + \frac{\pi}{4}, n \in \mathbb{Z}" (a general solution with an integer parameter)
//   "\text{no solution}", "\emptyset"
//
// The rule that tells "x = 2, x = 3" (two solutions) from "x = 1, y = 2" (one solution of a
// system): within a group, assignments to the SAME variable are separate solutions, and
// assignments to DIFFERENT variables together make one solution. Groups are separated by
// "or", ";" or \quad, and always give separate solutions.

import {
  expandPlusMinus,
  splitTopLevel,
  strongListSeparators,
  textWords,
  weakListSeparators,
  cleanLatex,
} from "./latexNotation.js";
import { freeVariables, operandsOf, readLatex, symbolNameOf, type Expression } from "./mathEngine.js";

/** One solution: a value for each variable. */
export type SolutionAssignment = Record<string, Expression>;

export interface SolutionList {
  solutions: SolutionAssignment[];
  /** Symbols declared integers ("n \in \mathbb{Z}"): parameters of a general solution. */
  integerParameters: string[];
}

export type SolutionListReading = { ok: true; list: SolutionList } | { ok: false; error: string };

const noSolutionWords = new Set(["no solution", "no solutions", "no real solution", "no real solutions", "none", "no real roots", "no roots"]);

/**
 * Reads a solution list. `variables` are the unknowns the question is about (from the
 * verify block); they decide what a bare value or a tuple means.
 */
export function readSolutionList(latex: string, variables: readonly string[]): SolutionListReading {
  const words = textWords(latex);
  if (words !== undefined) {
    if (noSolutionWords.has(words)) return { ok: true, list: { solutions: [], integerParameters: [] } };
    return { ok: false, error: `“${words}” isn't a list of solutions (write \\text{no solution} when there is none)` };
  }
  const cleaned = cleanLatex(latex);
  if (/^\\(?:emptyset|varnothing)$|^\\\{\s*\\\}$/.test(cleaned)) return { ok: true, list: { solutions: [], integerParameters: [] } };

  const integerParameters: string[] = [];
  const solutions: SolutionAssignment[] = [];
  for (const group of splitTopLevel(cleaned, strongListSeparators)) {
    const groupReading = readGroup(group, variables, integerParameters);
    if (!groupReading.ok) return groupReading;
    solutions.push(...groupReading.solutions);
  }
  return { ok: true, list: { solutions, integerParameters } };
}

type Entry =
  | { kind: "values"; variable: string | undefined; alternatives: Expression[] }
  | { kind: "tuple"; alternatives: SolutionAssignment[] };

function readGroup(
  group: string,
  variables: readonly string[],
  integerParameters: string[],
): { ok: true; solutions: SolutionAssignment[] } | { ok: false; error: string } {
  const entries: Entry[] = [];
  let lastNamedVariable: string | undefined;
  for (const rawPart of splitTopLevel(group, weakListSeparators)) {
    const part = rawPart.replace(/^\\text\{\s*(?:where|for|with)\s*\}\s*/, "");
    const parameter = /^([a-zA-Z])\s*\\in\s*(?:\\mathbb\{Z\}|\\Z|Z|\\mathbb\{I\})$/.exec(part);
    if (parameter) {
      integerParameters.push(parameter[1]);
      continue;
    }
    const entry = readPart(part, variables);
    if (!entry.ok) return entry;
    if (entry.entry.kind === "values") {
      if (entry.entry.variable === undefined) entry.entry.variable = lastNamedVariable;
      else lastNamedVariable = entry.entry.variable;
    }
    entries.push(entry.entry);
  }
  if (entries.length === 0) return { ok: true, solutions: [] };

  const tuples = entries.filter((entry): entry is Extract<Entry, { kind: "tuple" }> => entry.kind === "tuple");
  const valueEntries = entries.filter((entry): entry is Extract<Entry, { kind: "values" }> => entry.kind === "values");
  if (tuples.length > 0 && valueEntries.length > 0) {
    return { ok: false, error: "mixes tuples like (1, 2) with single values; write every solution the same way" };
  }
  if (tuples.length > 0) return { ok: true, solutions: tuples.flatMap((tuple) => tuple.alternatives) };

  const defaultVariable = variables.length === 1 ? variables[0] : undefined;
  for (const entry of valueEntries) {
    entry.variable ??= defaultVariable;
    if (entry.variable === undefined) {
      return {
        ok: false,
        error:
          variables.length === 0
            ? "has a bare value, so it needs verify.variable to say which unknown it is"
            : `has a bare value but the question has ${variables.length} unknowns (${variables.join(", ")}); write x = … or a tuple`,
      };
    }
  }
  const namedVariables = valueEntries.map((entry) => entry.variable!);
  const distinctVariables = new Set(namedVariables);
  if (distinctVariables.size === 1) {
    const variable = namedVariables[0];
    return { ok: true, solutions: valueEntries.flatMap((entry) => entry.alternatives.map((value) => ({ [variable]: value }))) };
  }
  if (distinctVariables.size === namedVariables.length) {
    // One solution of a system; ± in a part gives one solution per sign.
    let combined: SolutionAssignment[] = [{}];
    for (const entry of valueEntries) {
      combined = combined.flatMap((partial) => entry.alternatives.map((value) => ({ ...partial, [entry.variable!]: value })));
    }
    return { ok: true, solutions: combined };
  }
  return {
    ok: false,
    error:
      "repeats a variable inside one solution of a system; separate the solutions with \\text{ or } (x = 1, y = 2 \\text{ or } x = 2, y = 1) or write tuples (1, 2), (2, 1)",
  };
}

function readPart(part: string, variables: readonly string[]): { ok: true; entry: Entry } | { ok: false; error: string } {
  const readings = expandPlusMinus(part);
  const valueAlternatives: Expression[] = [];
  const tupleAlternatives: SolutionAssignment[] = [];
  let variable: string | undefined;
  for (const reading of readings) {
    const parsed = readLatex(reading);
    if (!parsed.ok) return { ok: false, error: `“${part}” ${parsed.error}` };
    const expression = parsed.expression;
    const json = expression.json;

    const operands = operandsOf(expression);
    // (x, y) = (1, 2)
    if (expression.operator === "Equal" && operands.length === 2 && operands[0].operator === "Tuple") {
      const names = operandsOf(operands[0]).map(symbolNameOf);
      const values = operandsOf(operands[1]);
      if (names.some((name) => name === undefined) || values.length !== names.length) {
        return { ok: false, error: `“${part}” pairs a tuple of names with a different number of values` };
      }
      tupleAlternatives.push(Object.fromEntries(names.map((name, index) => [baseVariableName(name!, variables), values[index]])));
      continue;
    }
    // x = 2
    const assignedName = operands.length === 2 ? symbolNameOf(operands[0]) : undefined;
    if (expression.operator === "Equal" && assignedName !== undefined) {
      const name = baseVariableName(assignedName, variables);
      if (variable !== undefined && variable !== name) return { ok: false, error: `“${part}” names two different variables` };
      variable = name;
      valueAlternatives.push(operands[1]);
      continue;
    }
    if (expression.operator === "Equal") {
      return { ok: false, error: `“${part}” is an equation, not a value (write it as x = value)` };
    }
    // x \in \{2, 3\}
    if (expression.operator === "Element" && assignedName !== undefined) {
      const set = operands[1];
      if (set.operator !== "Set") return { ok: false, error: `“${part}” is a set description, not a list of solutions` };
      variable = baseVariableName(assignedName, variables);
      valueAlternatives.push(...operandsOf(set));
      continue;
    }
    // \{2, 3\}
    if (expression.operator === "Set") {
      valueAlternatives.push(...operands);
      continue;
    }
    // (1, 2): a tuple in the order of verify.variables
    if (expression.operator === "Tuple" && variables.length > 1) {
      if (operands.length !== variables.length) {
        return { ok: false, error: `“${part}” has ${operands.length} values but the unknowns are ${variables.join(", ")}` };
      }
      tupleAlternatives.push(Object.fromEntries(variables.map((name, index) => [name, operands[index]])));
      continue;
    }
    if (Array.isArray(json) && (json[0] === "Interval" || json[0] === "Union")) {
      return { ok: false, error: `“${part}” is an interval, not a list of solutions` };
    }
    valueAlternatives.push(expression);
  }
  if (tupleAlternatives.length > 0) {
    if (valueAlternatives.length > 0) return { ok: false, error: `“${part}” mixes a tuple and a single value` };
    return { ok: true, entry: { kind: "tuple", alternatives: tupleAlternatives } };
  }
  return { ok: true, entry: { kind: "values", variable, alternatives: valueAlternatives } };
}

// "x_1 = 2, x_2 = 3" names the roots of x; "\lambda_1" the eigenvalues λ.
function baseVariableName(name: string, variables: readonly string[]): string {
  if (variables.includes(name)) return name;
  const base = name.replace(/_\{?[0-9a-zA-Z]+\}?$/, "");
  if (base !== name && (variables.includes(base) || variables.length <= 1)) return variables.length === 1 ? variables[0] : base;
  return name;
}

/** The variables a solution's values still contain, other than the allowed ones. */
export function unexpectedSymbols(solution: SolutionAssignment, allowed: readonly string[]): string[] {
  const names = new Set<string>();
  for (const value of Object.values(solution)) for (const name of freeVariables(value)) if (!allowed.includes(name)) names.add(name);
  return [...names].sort();
}
