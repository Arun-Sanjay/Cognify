// Sets of real numbers, as answers ("(2, 3]", "(-\infty, 1) \cup (2, \infty)", "x \le -2 \text{ or }
// x \ge 2", "\mathbb{R} \setminus \{1\}") and as conditions ("x^2 - 5x + 6 < 0"). Both become a
// membership test x ↦ inside?, so an answer can be checked against a condition by sampling.
//
// Endpoints are compared with a small tolerance, so an answer endpoint like √2 and the
// condition x² − 2 ≤ 0 agree at x = 1.41421356… even though x² − 2 isn't exactly 0 there.

import { cleanLatex, textWords } from "./latexNotation.js";
import {
  boxMathJson,
  compileRealFunction,
  numericValue,
  readLatex,
  type Expression,
  type MathJsonExpression,
} from "./mathEngine.js";

export interface RealSet {
  contains(x: number): boolean;
  /** Finite boundary values mentioned by the set (interval ends, points, relation constants). */
  boundaryPoints: number[];
  /** The expressions a condition or domain is made of, as functions of the variable (to find their poles). */
  parts?: RealFunctionOfOne[];
  /** A condition's relations as left − right: their roots, touching roots included, are its boundaries. */
  boundaries?: RealFunctionOfOne[];
  /**
   * True where some relation's two sides are within the comparison tolerance of each other, so
   * `contains` says "on the boundary" there. Right at a boundary that's the point; just beside a
   * double root ((x − 2)² at 2 + 10⁻⁶ is 10⁻¹²) it isn't, and such a point proves nothing.
   */
  isBorderline?(x: number): boolean;
}

export type RealFunctionOfOne = (x: number) => number;

export type RealSetReading = { ok: true; set: RealSet } | { ok: false; error: string };

const everything: RealSet = { contains: () => true, boundaryPoints: [] };
const nothing: RealSet = { contains: () => false, boundaryPoints: [] };

/** Reads an answer that names a set of real numbers in `variable`. */
export function readRealSet(latex: string, variable: string): RealSetReading {
  const words = textWords(latex);
  if (words !== undefined) {
    if (["no solution", "no real solution", "none", "empty set"].includes(words)) return { ok: true, set: nothing };
    if (["all real numbers", "all real x", "every real number"].includes(words)) return { ok: true, set: everything };
    return { ok: false, error: `“${words}” doesn't describe a set of numbers` };
  }
  const parsed = readLatex(cleanLatex(latex));
  if (!parsed.ok) return parsed;
  return realSetFromMathJson(parsed.expression.json, variable);
}

/**
 * Reads a condition on `variable` (an inequality, an equation, or several joined by
 * \text{ and } / \text{ or }) as a set.
 */
export function readCondition(latex: string, variable: string): RealSetReading {
  const parsed = readLatex(cleanLatex(latex));
  if (!parsed.ok) return parsed;
  const json = parsed.expression.json;
  if (!Array.isArray(json) || !isRelationOrLogic(json[0] as string)) {
    return { ok: false, error: "isn't a condition: write an inequality or equation such as x^2 - 5x + 6 < 0" };
  }
  return realSetFromMathJson(json, variable);
}

/** The set of `variable` values where `latex` is a finite real number (the domain of an expression). */
export function readDomainOf(latex: string, variable: string): RealSetReading {
  const parsed = readLatex(latex);
  if (!parsed.ok) return parsed;
  const realFunction = compileRealFunction(parsed.expression);
  const part = (x: number) => realFunction({ [variable]: x });
  // At the floating-point number nearest an irrational pole (x = √2 for 1/(x² − 2)) the value
  // is merely huge, not infinite; beyond 10¹² it counts as undefined.
  const defined = (x: number) => {
    const value = part(x);
    return Number.isFinite(value) && Math.abs(value) < 1e12;
  };
  return { ok: true, set: { contains: defined, boundaryPoints: [], parts: [part] } };
}

function isRelationOrLogic(operator: string): boolean {
  return ["Less", "LessEqual", "Greater", "GreaterEqual", "Equal", "NotEqual", "And", "Or", "Not", "Element"].includes(operator);
}

type Bound = { value: number; open: boolean };

function realSetFromMathJson(json: MathJsonExpression, variable: string): RealSetReading {
  try {
    return { ok: true, set: buildSet(json, variable) };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

function buildSet(json: MathJsonExpression, variable: string): RealSet {
  if (typeof json === "string") {
    if (json === "RealNumbers" || json === "ExtendedRealNumbers") return everything;
    if (json === "EmptySet") return nothing;
    if (json === "PositiveNumbers") return interval({ value: 0, open: true }, { value: Infinity, open: true });
    if (json === "NonNegativeNumbers") return interval({ value: 0, open: false }, { value: Infinity, open: true });
    if (json === "NegativeNumbers") return interval({ value: -Infinity, open: true }, { value: 0, open: true });
    if (json === "NonPositiveNumbers") return interval({ value: -Infinity, open: true }, { value: 0, open: false });
    throw new Error(`“${json}” isn't a set of real numbers`);
  }
  if (!Array.isArray(json)) throw new Error("a single number isn't a set; write it as \\{3\\} or x = 3");
  const [operator, ...operands] = json as [string, ...MathJsonExpression[]];
  switch (operator) {
    case "Interval":
      return interval(readBound(operands[0]), readBound(operands[1]));
    case "Tuple": // (2, 5) reads as a tuple: an open interval in this context
      if (operands.length !== 2) throw new Error("a tuple with more than two numbers isn't an interval");
      return interval({ value: endpointValue(operands[0]), open: true }, { value: endpointValue(operands[1]), open: true });
    case "List": // [2, 5] reads as a list: a closed interval here
      if (operands.length !== 2) throw new Error("a list with more than two numbers isn't an interval");
      return interval({ value: endpointValue(operands[0]), open: false }, { value: endpointValue(operands[1]), open: false });
    case "Set": {
      if (operands.length === 2 && Array.isArray(operands[1]) && operands[1][0] === "Condition") {
        // Set-builder {x : condition}
        return buildSet(operands[1][1] as MathJsonExpression, variable);
      }
      const points = operands.map(endpointValue);
      return { contains: (x) => points.some((point) => closeTo(x, point)), boundaryPoints: points };
    }
    case "Union": {
      const parts = operands.map((operand) => buildSet(operand, variable));
      return { contains: (x) => parts.some((part) => part.contains(x)), ...combined(parts) };
    }
    case "Intersection": {
      const parts = operands.map((operand) => buildSet(operand, variable));
      return { contains: (x) => parts.every((part) => part.contains(x)), ...combined(parts) };
    }
    case "SetMinus": {
      const [kept, removed] = operands.map((operand) => buildSet(operand, variable));
      return { contains: (x) => kept.contains(x) && !removed.contains(x), boundaryPoints: [...kept.boundaryPoints, ...removed.boundaryPoints] };
    }
    case "Add": {
      // \mathbb{R} - \{1\} reads as RealNumbers + Negate(Set(1))
      if (operands.length === 2 && Array.isArray(operands[1]) && operands[1][0] === "Negate") {
        const kept = buildSet(operands[0], variable);
        const removed = buildSet(operands[1][1] as MathJsonExpression, variable);
        return { contains: (x) => kept.contains(x) && !removed.contains(x), boundaryPoints: [...kept.boundaryPoints, ...removed.boundaryPoints] };
      }
      throw new Error("isn't a set or a condition");
    }
    case "Element": {
      if (operands[0] !== variable) throw new Error(`says where ${String(operands[0])} lies, but the variable is ${variable}`);
      return buildSet(operands[1], variable);
    }
    case "And": {
      const parts = operands.map((operand) => buildSet(operand, variable));
      return { contains: (x) => parts.every((part) => part.contains(x)), ...combined(parts) };
    }
    case "Or": {
      const parts = operands.map((operand) => buildSet(operand, variable));
      return { contains: (x) => parts.some((part) => part.contains(x)), ...combined(parts) };
    }
    case "Not": {
      const inner = buildSet(operands[0], variable);
      return { contains: (x) => !inner.contains(x), ...combined([inner]) };
    }
    case "Less":
    case "LessEqual":
    case "Greater":
    case "GreaterEqual":
    case "Equal":
    case "NotEqual":
      return relationSet(operator, operands, variable);
    default:
      throw new Error(`can't be read as a set of numbers (it reads as ${operator})`);
  }
}

// The boundary information of several sets combined (union, intersection, and, or, not).
function combined(parts: readonly RealSet[]): Pick<RealSet, "boundaryPoints" | "parts" | "boundaries" | "isBorderline"> {
  const borderline = parts.filter((part) => part.isBorderline);
  return {
    boundaryPoints: parts.flatMap((part) => part.boundaryPoints),
    parts: parts.flatMap((part) => part.parts ?? []),
    boundaries: parts.flatMap((part) => part.boundaries ?? []),
    ...(borderline.length > 0 ? { isBorderline: (x: number) => borderline.some((part) => part.isBorderline!(x)) } : {}),
  };
}

function interval(lower: Bound, upper: Bound): RealSet {
  return {
    contains: (x) => {
      const aboveLower = lower.value === -Infinity || (lower.open ? x > lower.value + slack(lower.value) : x >= lower.value - slack(lower.value));
      const belowUpper = upper.value === Infinity || (upper.open ? x < upper.value - slack(upper.value) : x <= upper.value + slack(upper.value));
      return aboveLower && belowUpper;
    },
    boundaryPoints: [lower.value, upper.value].filter(Number.isFinite),
  };
}

function slack(value: number): number {
  return 1e-11 * Math.max(1, Math.abs(value));
}

function closeTo(x: number, point: number): boolean {
  return Math.abs(x - point) <= slack(point);
}

function readBound(json: MathJsonExpression): Bound {
  if (Array.isArray(json) && json[0] === "Open") return { value: endpointValue(json[1] as MathJsonExpression), open: true };
  return { value: endpointValue(json), open: false };
}

function endpointValue(json: MathJsonExpression): number {
  if (json === "PositiveInfinity") return Infinity;
  if (json === "NegativeInfinity") return -Infinity;
  if (Array.isArray(json) && json[0] === "Negate" && json[1] === "PositiveInfinity") return -Infinity;
  const value = numericValue(boxMathJson(json));
  if (!value || Math.abs(value.im) > 1e-12) throw new Error(`the endpoint ${JSON.stringify(json)} isn't a real number`);
  return value.re;
}

// A chain like a < x ≤ b holds when every consecutive pair holds. Each side may be any
// expression in the variable; it's compiled and compared with a tolerance.
function relationSet(operator: string, operands: MathJsonExpression[], variable: string): RealSet {
  const sides = operands.map((operand) => {
    const expression: Expression = boxMathJson(operand);
    return { evaluate: compileRealFunction(expression), constant: expression.unknowns.length === 0 ? numericValue(expression)?.re : undefined };
  });
  const boundaryPoints = sides.map((side) => side.constant).filter((value): value is number => value !== undefined && Number.isFinite(value));
  const valuesAt = (x: number) => sides.map((side) => side.evaluate({ [variable]: x }));
  return {
    parts: sides.filter((side) => side.constant === undefined).map((side) => (x: number) => side.evaluate({ [variable]: x })),
    boundaries: sides.slice(1).map((side, index) => (x: number) => sides[index].evaluate({ [variable]: x }) - side.evaluate({ [variable]: x })),
    isBorderline: (x) => {
      const values = valuesAt(x);
      if (values.some((value) => !Number.isFinite(value))) return false;
      for (let index = 1; index < values.length; index += 1) {
        if (Math.abs(values[index - 1] - values[index]) <= relationTolerance(values[index - 1], values[index])) return true;
      }
      return false;
    },
    contains: (x) => {
      const values = sides.map((side) => side.evaluate({ [variable]: x }));
      if (values.some((value) => !Number.isFinite(value))) return false;
      for (let index = 1; index < values.length; index += 1) {
        if (!relationHolds(operator, values[index - 1], values[index])) return false;
      }
      return true;
    },
    boundaryPoints,
  };
}

function relationTolerance(left: number, right: number): number {
  return 1e-9 * Math.max(1, Math.abs(left), Math.abs(right));
}

function relationHolds(operator: string, left: number, right: number): boolean {
  const difference = left - right;
  const tolerance = relationTolerance(left, right);
  switch (operator) {
    case "Less":
      return difference < -tolerance;
    case "LessEqual":
      return difference <= tolerance;
    case "Greater":
      return difference > tolerance;
    case "GreaterEqual":
      return difference >= -tolerance;
    case "Equal":
      return Math.abs(difference) <= tolerance;
    case "NotEqual":
      return Math.abs(difference) > tolerance;
    default:
      return false;
  }
}

/**
 * Exact values a numerically found point is probably meant to be: p/q (q ≤ 12) or pπ/q
 * within 1e-7. A pole found by bisection at 2.0000000000003 is tested at 2 itself, where
 * 1/(x − 2) really is undefined.
 */
export function nicePointsNear(x: number): number[] {
  const points = new Set<number>();
  for (let denominator = 1; denominator <= 12; denominator += 1) {
    for (const unit of [1, Math.PI]) {
      const candidate = (Math.round((x / unit) * denominator) / denominator) * unit;
      if (Math.abs(candidate - x) <= 1e-7 * Math.max(1, Math.abs(x))) points.add(candidate);
    }
  }
  return [...points];
}

/**
 * Where membership in `set` changes inside [low, high]: a grid scan refined by bisection.
 * Used to find a condition's own boundaries (the roots of x² − 5x + 6) so samples land
 * on both sides of them.
 */
export function membershipChanges(set: RealSet, low: number, high: number, gridSteps = 2000): number[] {
  const changes: number[] = [];
  const step = (high - low) / gridSteps;
  let previousX = low;
  let previousInside = set.contains(low);
  for (let index = 1; index <= gridSteps; index += 1) {
    const x = low + index * step;
    const inside = set.contains(x);
    if (inside !== previousInside) {
      let a = previousX;
      let b = x;
      for (let iteration = 0; iteration < 60; iteration += 1) {
        const middle = (a + b) / 2;
        if (set.contains(middle) === previousInside) a = middle;
        else b = middle;
      }
      changes.push((a + b) / 2);
    }
    previousX = x;
    previousInside = inside;
  }
  return changes;
}
