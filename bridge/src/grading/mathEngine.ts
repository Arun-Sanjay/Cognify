// The one Compute Engine instance the bridge uses, and the small things everything else
// needs from it: reading LaTeX with a precise error, evaluating to a number, compiling to a
// fast real-valued function, and derivatives.
//
// Why one shared engine: creating one costs ~40 ms, and the variable declarations below
// change how LaTeX is read, so every caller must see the same ones.
//
// What one reading declares must not change the next. Compute Engine declares every unknown
// name it meets, with the type of its first use, in the current scope: after f(x² − y²) (a PDE
// family's arbitrary function) f is a function for good, and 6 + 11 + f + 9 + 7 = 50 (a class
// frequency f) no longer reads; after 6 + f, f(x + 1) reads as f × (x + 1). So readLatex and
// every check (verifyChecks.ts checkAnswer) run in a scope of their own that is thrown away
// afterwards (withIsolatedScope); the declarations below live in the global scope, seen by all.
//
// @cortex-js/compute-engine is pinned to 0.173.0: it's the last release that runs on
// Node 24 (0.174 and later declare Node ≥ 26.13). Check `npm view @cortex-js/compute-engine
// engines` before upgrading, and rerun the CAS tests (bridge/test/cas.test.ts).

import { ComputeEngine, compile, isFunction, isSymbol } from "@cortex-js/compute-engine";
import type { Expression, MathJsonExpression } from "@cortex-js/compute-engine";
import { bracketImplicitArguments, cleanLatex } from "./latexNotation.js";
import { compileWithQuadrature, hasIntegral, valueWithQuadrature } from "./numericIntegrals.js";

export type { Expression, MathJsonExpression };

let sharedEngine: InstanceType<typeof ComputeEngine> | undefined;

// Single letters and common Greek letters are declared real variables. Without this,
// Compute Engine reads `a(b+c)` as a function a applied to b+c; with it, a times (b+c),
// which is what a student means. e and i stay Euler's number and the imaginary unit;
// f and g stay function names.
const declaredVariableNames = [
  ..."abcdhjklmnopqrstuvwxyz".split(""),
  ..."ABCDFGHIJKLMNOPQRSTUVWXYZ".split(""),
  "alpha", "beta", "gamma", "delta", "theta", "lambda", "mu", "phi", "psi", "omega", "sigma", "tau", "rho",
];

export function computeEngine(): InstanceType<typeof ComputeEngine> {
  if (sharedEngine) return sharedEngine;
  const engine = new ComputeEngine();
  for (const name of declaredVariableNames) {
    try {
      engine.declare(name, "real");
    } catch {
      // Already declared by the engine itself (none today); reading still works.
    }
  }
  sharedEngine = engine;
  return engine;
}

/**
 * Runs `work` in a fresh child scope of the shared engine, and discards the scope and whatever
 * names Compute Engine declared in it, even when `work` throws. Expressions made inside stay
 * usable afterwards. Scopes nest, so a check may read LaTeX inside its own scope.
 */
export function withIsolatedScope<T>(work: () => T): T {
  const engine = computeEngine();
  engine.pushScope();
  try {
    return work();
  } finally {
    engine.popScope();
  }
}

// c_1, C_2, a_{10}, x_1, \theta_1: a letter with a number for subscript is a constant or a
// variable, never a function, so c_1(x + 1) is c₁ times (x + 1), as in every textbook. They're
// declared real in the reading's own scope (Compute Engine would otherwise read c_1(x + 1) as a
// function c_1 applied to x + 1). f and g keep their subscripted forms as functions (f_1(x)).
const subscriptedConstantPattern = /(?<![\\a-zA-Z])(\\?)([a-zA-Z]+)_(?:\{\s*(\d+)\s*\}|(\d))/g;
const greekVariableNames = new Set(declaredVariableNames.filter((name) => name.length > 1));

function declareSubscriptedConstants(latex: string): void {
  const engine = computeEngine();
  for (const match of latex.matchAll(subscriptedConstantPattern)) {
    const [, backslash, letters, braced, single] = match;
    const isLetter = backslash === "" && letters.length === 1 && letters !== "f" && letters !== "g";
    const isGreek = backslash === "\\" && greekVariableNames.has(letters);
    if (!isLetter && !isGreek) continue;
    try {
      engine.declare(`${letters}_${braced ?? single}`, "real");
    } catch {
      // Already declared in this scope (it appears twice): nothing to do.
    }
  }
}

export type MathReading =
  | { ok: true; latex: string; expression: Expression }
  | { ok: false; latex: string; error: string };

export interface ReadLatexOptions {
  /** Allow \text{…} inside the expression (the answer is then usually not maths). */
  allowText?: boolean;
  /** Names that may be applied as unknown functions: the arbitrary f and g of a PDE's solution family. */
  functions?: readonly string[];
}

/**
 * Reads LaTeX into a Compute Engine expression, or says precisely why it can't. A function's
 * implicit argument ends where it conventionally does (bracketImplicitArguments).
 */
export function readLatex(latex: string, options: ReadLatexOptions = {}): MathReading {
  return withIsolatedScope(() => readLatexInScope(latex, options));
}

function readLatexInScope(latex: string, options: ReadLatexOptions): MathReading {
  const cleaned = bracketImplicitArguments(cleanLatex(latex).replace(/\\(?:operatorname|mathrm)\{\s*cosech\s*\}|\\cosech(?![a-zA-Z])/g, "\\operatorname{csch}"));
  if (cleaned.length === 0) return { ok: false, latex, error: "is empty" };
  declareSubscriptedConstants(cleaned);
  let expression: Expression;
  try {
    expression = computeEngine().parse(cleaned);
  } catch (error) {
    return { ok: false, latex, error: `could not be read: ${(error as Error).message}` };
  }
  // Compute Engine reads \cosec as Cosec but evaluates only Csc (cosec is what Indian books write).
  if (containsOperator(expression.json, "Cosec")) expression = computeEngine().box(renameOperator(expression.json, "Cosec", "Csc"));
  const json = expression.json;
  const parseErrors = collectParseErrors(json);
  if (parseErrors.length > 0 || expression.isValid === false) {
    const detail = parseErrors.length > 0 ? parseErrors.join("; ") : "it has a syntax error";
    return { ok: false, latex, error: `could not be read as maths: ${detail}` };
  }
  if (!options.allowText && containsOperator(json, "Text")) {
    return { ok: false, latex, error: "has \\text{…} where maths was expected" };
  }
  const unknownFunction = findUnknownFunctionApplication(json, options.functions ?? []);
  if (unknownFunction) {
    return {
      ok: false,
      latex,
      error: `reads ${unknownFunction}(…) as a function named ${unknownFunction}; write a product with \\cdot or name a known function`,
    };
  }
  return { ok: true, latex, expression };
}

function renameOperator(json: MathJsonExpression, from: string, to: string): MathJsonExpression {
  if (!Array.isArray(json)) return json;
  const [head, ...operands] = json as [MathJsonExpression, ...MathJsonExpression[]];
  return [head === from ? to : head, ...operands.map((operand) => renameOperator(operand, from, to))] as MathJsonExpression;
}

/** Boxes MathJSON with the shared engine. */
export function boxMathJson(json: MathJsonExpression): Expression {
  return computeEngine().box(json);
}

// Compute Engine marks unreadable input with ["Error", "'code'", ["LatexString", "'…'"]] nodes.
function collectParseErrors(json: MathJsonExpression): string[] {
  const errors: string[] = [];
  walkMathJson(json, (node) => {
    if (Array.isArray(node) && node[0] === "Error") {
      const code = stripQuotes(stringOperand(node[1]) ?? "error");
      const near = Array.isArray(node[2]) && node[2][0] === "LatexString" ? stripQuotes(stringOperand(node[2][1]) ?? "") : "";
      errors.push(near ? `${code.replace(/-/g, " ")} near “${near}”` : code.replace(/-/g, " "));
    }
  });
  return errors;
}

function stringOperand(node: MathJsonExpression | undefined): string | undefined {
  if (typeof node === "string") return node;
  if (node && typeof node === "object" && !Array.isArray(node) && "str" in node) return String((node as { str: string }).str);
  return undefined;
}

function stripQuotes(text: string): string {
  return text.replace(/^'|'$/g, "");
}

/** Calls `visit` on every node of a MathJSON tree, depth first. */
export function walkMathJson(json: MathJsonExpression, visit: (node: MathJsonExpression) => void): void {
  visit(json);
  if (Array.isArray(json)) for (const operand of json.slice(1)) walkMathJson(operand as MathJsonExpression, visit);
}

export function containsOperator(json: MathJsonExpression, operator: string): boolean {
  let found = false;
  walkMathJson(json, (node) => {
    if (Array.isArray(node) && node[0] === operator) found = true;
  });
  return found;
}

// Compute Engine's own operators are PascalCase (Add, Sin, Matrix); a lower-case head is a
// function the LaTeX invented, like f(x) or u(t-2), which can't be evaluated.
function findUnknownFunctionApplication(json: MathJsonExpression, allowed: readonly string[]): string | undefined {
  let name: string | undefined;
  walkMathJson(json, (node) => {
    if (name === undefined && Array.isArray(node) && typeof node[0] === "string" && /^[a-z]/.test(node[0]) && !allowed.includes(node[0])) name = node[0];
  });
  return name;
}

/** The operands of a function expression (Add, Equal, Tuple…); [] for numbers and symbols. */
export function operandsOf(expression: Expression): Expression[] {
  return isFunction(expression) ? [...expression.ops] : [];
}

/** The name of a symbol expression (x, lambda_1), or undefined for anything else. */
export function symbolNameOf(expression: Expression): string | undefined {
  return isSymbol(expression) ? expression.symbol : undefined;
}

/** The free variables of an expression, sorted (π and e are constants, not variables). */
export function freeVariables(expression: Expression): string[] {
  return [...expression.unknowns].sort();
}

export interface ComplexValue {
  re: number;
  im: number;
}

/**
 * The numeric value of an expression with no free variables (Compute Engine's N(), at
 * 21 significant digits), or undefined when it isn't a finite number. Definite integrals
 * in it are worked out by the bridge's adaptive Gauss–Kronrod quadrature (numericIntegrals.ts):
 * Compute Engine's own numeric integration gets nested integrals with variable limits wrong.
 */
export function numericValue(expression: Expression): ComplexValue | undefined {
  if (hasIntegral(expression.json)) {
    const integralValue = valueWithQuadrature(expression.json, compileStrictly);
    if (integralValue !== undefined) return { re: integralValue, im: 0 };
  }
  let value: Expression;
  try {
    value = expression.N();
  } catch {
    return undefined;
  }
  // A numeric integral comes back as a Measurement (value ± error estimate).
  if (value.operator === "Measurement" && operandsOf(value).length > 0) value = operandsOf(value)[0];
  const re = value.re;
  const im = value.im;
  if (typeof re !== "number" || !Number.isFinite(re)) return undefined;
  const imaginary = typeof im === "number" && Number.isFinite(im) ? im : 0;
  return { re, im: imaginary };
}

/** A real-valued function of named variables; NaN wherever the expression isn't a finite real number. */
export type RealFunction = (values: Readonly<Record<string, number>>) => number;

const compiledFunctionCache = new Map<string, RealFunction>();

// Operators Compute Engine 0.173 can't compile to JavaScript, rewritten into ones it can.
function rewriteForCompilation(json: MathJsonExpression): MathJsonExpression {
  if (!Array.isArray(json)) return json;
  const [head, ...operands] = json as [string, ...MathJsonExpression[]];
  const rewritten = operands.map(rewriteForCompilation);
  if (head === "Cosec" || head === "Csc") return ["Divide", 1, ["Sin", ...rewritten]];
  return [head, ...rewritten] as MathJsonExpression;
}

/**
 * Compiles an expression to a fast JavaScript function (compiled once, cached by its
 * MathJSON). Falls back to Compute Engine's interpreter when it can't be compiled.
 * Complex results with a non-zero imaginary part count as "not a real number" (NaN):
 * √x at x = −1 is outside the domain we sample.
 */
export function compileRealFunction(expression: Expression): RealFunction {
  const key = JSON.stringify(expression.json);
  const cached = compiledFunctionCache.get(key);
  if (cached) return cached;
  let realFunction: RealFunction;
  // Definite integrals are done by our own quadrature, around a compiled integrand.
  const withIntegrals = hasIntegral(expression.json) ? compileWithQuadrature(expression.json, compileStrictly) : undefined;
  if (withIntegrals) {
    realFunction = withIntegrals;
    if (compiledFunctionCache.size > 5000) compiledFunctionCache.clear();
    compiledFunctionCache.set(key, realFunction);
    return realFunction;
  }
  try {
    const compilable = boxMathJson(rewriteForCompilation(expression.json));
    const compiled = compile(compilable, { fallback: false });
    const run = compiled.run as unknown as (values: Record<string, number>) => unknown;
    if (!compiled.success || typeof run !== "function") throw new Error("not compiled");
    realFunction = (values) => {
      try {
        return realNumberFrom(run({ ...values }));
      } catch {
        return Number.NaN;
      }
    };
  } catch {
    realFunction = (values) => {
      const value = numericValue(expression.subs(values));
      return value && isEffectivelyReal(value) ? value.re : Number.NaN;
    };
  }
  if (compiledFunctionCache.size > 5000) compiledFunctionCache.clear();
  compiledFunctionCache.set(key, realFunction);
  return realFunction;
}

const strictlyCompiledCache = new Map<string, RealFunction | null>();

/**
 * Compiles integral-free MathJSON to JavaScript, or undefined when Compute Engine can't:
 * no fallback to its interpreter, which is far too slow inside a quadrature.
 */
function compileStrictly(json: MathJsonExpression): RealFunction | undefined {
  const key = JSON.stringify(json);
  const cached = strictlyCompiledCache.get(key);
  if (cached !== undefined) return cached ?? undefined;
  let realFunction: RealFunction | null = null;
  try {
    const compiled = compile(boxMathJson(rewriteForCompilation(json)), { fallback: false });
    const run = compiled.run as unknown as (values: Record<string, number>) => unknown;
    if (compiled.success && typeof run === "function") {
      realFunction = (values) => {
        try {
          return realNumberFrom(run({ ...values }));
        } catch {
          return Number.NaN;
        }
      };
    }
  } catch {
    realFunction = null;
  }
  if (strictlyCompiledCache.size > 5000) strictlyCompiledCache.clear();
  strictlyCompiledCache.set(key, realFunction);
  return realFunction ?? undefined;
}

function realNumberFrom(result: unknown): number {
  if (typeof result === "number") return Number.isFinite(result) ? result : Number.NaN;
  if (result && typeof result === "object" && "re" in result && "im" in result) {
    const value = result as ComplexValue;
    return Number.isFinite(value.re) && isEffectivelyReal(value) ? value.re : Number.NaN;
  }
  return Number.NaN;
}

export function isEffectivelyReal(value: ComplexValue): boolean {
  return Math.abs(value.im) <= 1e-12 * Math.max(1, Math.abs(value.re));
}

/** The value at a point, evaluated by Compute Engine at 21 digits (slow; used to double-check). */
export function preciseValueAt(expression: Expression, values: Readonly<Record<string, number>>): ComplexValue | undefined {
  const engine = computeEngine();
  const substitutions: Record<string, Expression> = {};
  for (const [name, value] of Object.entries(values)) substitutions[name] = engine.number(value);
  return numericValue(expression.subs(substitutions));
}

/**
 * The derivative of `expression` with respect to `variable`, `order` times, by Compute
 * Engine. Undefined when it can't differentiate symbolically (the result still holds a D).
 */
export function symbolicDerivative(expression: Expression, variable: string, order = 1): Expression | undefined {
  let current = expression;
  for (let step = 0; step < order; step += 1) {
    try {
      current = boxMathJson(["D", current.json, variable]).evaluate();
    } catch {
      return undefined;
    }
    if (containsOperator(current.json, "D") || containsOperator(current.json, "Derivative")) return undefined;
  }
  return current;
}

/** Substitutes expressions (or numbers) for symbols. */
export function substitute(expression: Expression, replacements: Readonly<Record<string, Expression | number>>): Expression {
  return expression.subs(replacements as Record<string, Expression>);
}

/** Lhs and rhs of an equation `a = b`, or undefined when the expression isn't one. */
export function equationSides(expression: Expression): { left: Expression; right: Expression } | undefined {
  const operands = operandsOf(expression);
  if (expression.operator !== "Equal" || operands.length !== 2) return undefined;
  return { left: operands[0], right: operands[1] };
}

/** `left − right` of an equation, as one expression that is zero where the equation holds. */
export function equationResidual(expression: Expression): Expression | undefined {
  const sides = equationSides(expression);
  if (!sides) return undefined;
  return boxMathJson(["Subtract", sides.left.json, sides.right.json]);
}

/** The expression's MathJSON as short readable text for messages. */
export function describeExpression(expression: Expression): string {
  try {
    return expression.toString();
  } catch {
    return JSON.stringify(expression.json);
  }
}
