// Definite integrals inside an expression, worked out by the bridge's own adaptive
// Gauss–Kronrod quadrature (numericCalculus.ts) instead of Compute Engine's numeric integration.
//
// Why: Compute Engine 0.173 compiles a nested integral's variable limit through its complex
// square root, so ∫₀¹∫_{√x}^1 e^{y³} dy dx comes out as 2.2349 (the true value is
// (e − 1)/3 ≈ 0.5728), and ∫₀¹∫_{√x}^1 √(1 + y³) dy dx as no number at all. Here every
// Integrate node becomes a closure: its limits are evaluated at the current values of the
// outer variables, its integrand (which may hold further integrals) is compiled to a real
// function, and the integral is computed by adaptive Gauss–Kronrod (15 evaluations a level
// for a smooth integrand, so a triple integral costs thousands, not millions). Everything else in the
// expression is still compiled by Compute Engine, with each integral as an input.
//
// Infinite limits work (they're mapped onto a finite interval). An
// integrand undefined inside the interval, or a part Compute Engine can't compile, gives
// undefined, and the caller falls back to Compute Engine.

import type { MathJsonExpression } from "@cortex-js/compute-engine";
import { integrateGaussKronrod, type QuadratureTolerance } from "./numericCalculus.js";

/** A real function of named variables; NaN where it isn't a finite real number. */
export type NamedRealFunction = (values: Readonly<Record<string, number>>) => number;

/** Compiles integral-free MathJSON to a real function, or undefined when it can't. */
export type LeafCompiler = (json: MathJsonExpression) => NamedRealFunction | undefined;

/** Each integral's tolerance, inner integrals of a nested one included. Answers are judged at 1e-6, so 1e-11 leaves room. */
export const integralTolerance: QuadratureTolerance = { absolute: 1e-13, relative: 1e-11 };


/** True when the MathJSON has an Integrate node anywhere. */
export function hasIntegral(json: MathJsonExpression): boolean {
  if (!Array.isArray(json)) return false;
  if (json[0] === "Integrate") return true;
  return (json.slice(1) as MathJsonExpression[]).some((operand) => hasIntegral(operand));
}

/**
 * Compiles MathJSON that may contain definite integrals (nested or not) to a real function,
 * the integrals done by adaptive Gauss–Kronrod. Undefined when an integral is indefinite, its
 * shape isn't understood, or `compileLeaf` can't compile a part.
 */
export function compileWithQuadrature(json: MathJsonExpression, compileLeaf: LeafCompiler): NamedRealFunction | undefined {
  const integrals: Array<{ name: string; evaluate: NamedRealFunction }> = [];
  let unsupported = false;
  const replace = (node: MathJsonExpression): MathJsonExpression => {
    if (unsupported || !Array.isArray(node)) return node;
    if (node[0] === "Integrate") {
      const evaluate = compileIntegral(node, compileLeaf);
      if (!evaluate) {
        unsupported = true;
        return node;
      }
      // Named by position, so the same expression always compiles to the same (cached) function.
      const name = `cognifyIntegral${integrals.length + 1}`;
      integrals.push({ name, evaluate });
      return name;
    }
    return [node[0], ...(node.slice(1) as MathJsonExpression[]).map(replace)] as MathJsonExpression;
  };
  const replaced = replace(json);
  if (unsupported) return undefined;
  const infinite = infinityOf(replaced);
  if (infinite !== undefined) return () => infinite;
  const outer = compileLeaf(replaced);
  if (!outer) return undefined;
  if (integrals.length === 0) return outer;
  return (values) => {
    const extended: Record<string, number> = { ...values };
    for (const integral of integrals) {
      const value = integral.evaluate(values);
      if (!Number.isFinite(value)) return Number.NaN;
      extended[integral.name] = value;
    }
    return outer(extended);
  };
}

/** The value of integral-holding MathJSON with no free variables, or undefined. */
export function valueWithQuadrature(json: MathJsonExpression, compileLeaf: LeafCompiler): number | undefined {
  const evaluate = compileWithQuadrature(json, compileLeaf);
  if (!evaluate) return undefined;
  const value = evaluate({});
  return Number.isFinite(value) ? value : undefined;
}

interface IntegralLimit {
  variable: string;
  lower: MathJsonExpression;
  upper: MathJsonExpression;
}

// ["Integrate", ["Function", ["Block", body], x, …], ["Limits", x, a, b], …]: the first
// Limits is the innermost integral.
function compileIntegral(node: MathJsonExpression[], compileLeaf: LeafCompiler): NamedRealFunction | undefined {
  const [, integrand, ...limitNodes] = node;
  if (integrand === undefined || limitNodes.length === 0) return undefined; // indefinite
  const limits: IntegralLimit[] = [];
  for (const limit of limitNodes) {
    if (!Array.isArray(limit) || !["Limits", "Tuple", "Triple"].includes(limit[0] as string) || limit.length !== 4) return undefined;
    const variable = symbolOf(limit[1] as MathJsonExpression);
    if (!variable) return undefined;
    limits.push({ variable, lower: limit[2] as MathJsonExpression, upper: limit[3] as MathJsonExpression });
  }
  const body = functionBody(integrand);
  if (body === undefined) return undefined;
  let current = compileWithQuadrature(body, compileLeaf);
  if (!current) return undefined;
  for (const limit of limits) {
    const lower = compileLimit(limit.lower, compileLeaf);
    const upper = compileLimit(limit.upper, compileLeaf);
    if (!lower || !upper) return undefined;
    current = integrateOver(current, limit.variable, lower, upper);
  }
  return current;
}

function integrateOver(integrand: NamedRealFunction, variable: string, lower: NamedRealFunction, upper: NamedRealFunction): NamedRealFunction {
  return (values) => {
    const a = lower(values);
    const b = upper(values);
    if (Number.isNaN(a) || Number.isNaN(b)) return Number.NaN;
    const point: Record<string, number> = { ...values };
    const result = integrateGaussKronrod(
      (t) => {
        point[variable] = t;
        return integrand(point);
      },
      a,
      b,
      integralTolerance,
    );
    // A panel that hit the bisection limit still has a good estimate (an endpoint like 1/√x
    // at 0); an integrand undefined inside, or past the evaluation budget, has none.
    if (result.undefinedAt !== undefined || !Number.isFinite(result.value)) return Number.NaN;
    return result.value;
  };
}

function compileLimit(json: MathJsonExpression, compileLeaf: LeafCompiler): NamedRealFunction | undefined {
  const infinite = infinityOf(json);
  if (infinite !== undefined) return () => infinite;
  return compileWithQuadrature(json, compileLeaf);
}

function infinityOf(json: MathJsonExpression): number | undefined {
  if (json === "PositiveInfinity") return Infinity;
  if (json === "NegativeInfinity") return -Infinity;
  if (Array.isArray(json) && json[0] === "Negate" && json[1] === "PositiveInfinity") return -Infinity;
  return undefined;
}

function symbolOf(json: MathJsonExpression): string | undefined {
  if (typeof json === "string") return json;
  if (json && typeof json === "object" && !Array.isArray(json) && "sym" in json) return String((json as { sym: string }).sym);
  return undefined;
}

// ["Function", ["Block", body], x] → body; a bare body is used as it is.
function functionBody(json: MathJsonExpression): MathJsonExpression | undefined {
  let body = json;
  if (Array.isArray(body) && body[0] === "Function") body = body[1] as MathJsonExpression;
  if (Array.isArray(body) && body[0] === "Block") {
    if (body.length !== 2) return undefined;
    body = body[1] as MathJsonExpression;
  }
  return body;
}
