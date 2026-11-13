// The verify block of an item: how code proves its answer right (graph/README.md documents
// each type with an example). These are the normalised, camelCase forms; graph/src YAML
// uses snake_case and is read by graph/readVerifyBlock.ts. graph.json stores these forms,
// so Phase 3 grading can run the same checks on a student's answer.

/** Optional answer tolerance for checks whose answer is a number. */
export interface NumericAnswerTolerance {
  /** |answer − expected| ≤ tolerance (for answers that are rounded decimals). */
  tolerance?: number;
  /** The answer is the expected value rounded to this many decimal places. */
  decimals?: number;
}

export const complexForms = ["cartesian", "polar", "exponential"] as const;
export type ComplexForm = (typeof complexForms)[number];

/**
 * How a complex-number answer must be written, on top of having the right value (evaluate and
 * equivalent): cartesian a + ib, polar r(cos θ + i sin θ), exponential re^{iθ} (r > 0 in both).
 */
export interface ComplexAnswerForm {
  form?: ComplexForm;
  /** With polar or exponential form: the interval the argument θ must lie in, e.g. '(-\pi, \pi]'. */
  argumentRange?: string;
}

/** Per-variable sample domains, each a LaTeX set: { x: '(0, \infty)' }. */
export type VariableDomains = Record<string, string>;

/** The answer is the value of `expression` (with `at` substituted). */
export interface EvaluateVerify extends NumericAnswerTolerance, ComplexAnswerForm {
  type: "evaluate";
  expression: string;
  at?: Record<string, string>;
  /** "degrees": a bare number in the answer is in degrees. */
  angle?: "degrees" | "radians";
}

/** The answer is the same expression (or the same equation, up to a constant multiple) as `expected`. */
export interface EquivalentVerify extends ComplexAnswerForm {
  type: "equivalent";
  expected: string;
  domain?: VariableDomains;
}

/** The answer (values for the unknowns) satisfies every equation. A tolerance accepts rounded values. */
export interface SubstituteVerify extends NumericAnswerTolerance {
  type: "substitute";
  equations: string[];
  variables?: string[];
}

/** The answer lists every solution of the equation(s): each satisfies them, none repeats, and there are `expectedCount`. */
export interface SolutionsVerify extends NumericAnswerTolerance {
  type: "solutions";
  equations: string[];
  variables: string[];
  expectedCount: number;
  /** Solutions must lie in this LaTeX set, e.g. '[0, 2\pi)'; a root scan checks none is missing there. */
  domain?: string;
}

/** The answer is a derivative: of `of` (order `order`, or `variables` for mixed partials), a parametric curve, or an implicit curve. */
export interface DerivativeVerify {
  type: "derivative";
  of?: string;
  variable: string;
  order: number;
  /** Mixed partial derivative: differentiate by each in turn, e.g. [x, y] for ∂²f/∂y∂x. */
  variables?: string[];
  /** dy/dx of x(t), y(t), in terms of the parameter. */
  parametric?: { x: string; y: string; parameter: string };
  /** dy/dx of a curve F(x, y) = G(x, y); `function` is y. */
  implicit?: string;
  function?: string;
  domain?: VariableDomains;
}

/** d/dx of the answer is the integrand (a constant of integration is allowed). */
export interface AntiderivativeVerify {
  type: "antiderivative";
  integrand: string;
  variable: string;
  domain?: VariableDomains;
}

/** The answer is ∫_lower^upper integrand, by adaptive Simpson quadrature. */
export interface DefiniteIntegralVerify extends NumericAnswerTolerance {
  type: "definite_integral";
  integrand: string;
  variable: string;
  lower: string;
  upper: string;
}

/** The answer is the limit (a number, \infty, -\infty or \text{DNE}), found numerically from both sides or one. */
export interface LimitVerify extends NumericAnswerTolerance {
  type: "limit";
  expression: string;
  variable: string;
  to: string;
  side: "both" | "left" | "right";
  /** The variable takes whole-number values (a sequence as n → ∞). */
  sequence?: boolean;
}

export const matrixOperations = [
  "det",
  "inverse",
  "transpose",
  "adjoint",
  "product",
  "sum",
  "power",
  "rank",
  "eigenvalues",
  "eigenvector",
  "characteristic_polynomial",
  "solve",
  "value",
  "dot",
  "cross",
] as const;
export type MatrixOperation = (typeof matrixOperations)[number];

/** A matrix or vector computation, checked with mathjs. */
export interface MatrixVerify extends NumericAnswerTolerance {
  type: "matrix";
  operation: MatrixOperation;
  /** The matrix operated on (det, inverse, transpose, adjoint, power, rank, eigen…, solve). */
  of?: string;
  /** The matrices or vectors combined (product, sum, dot, cross), in order. */
  operands?: string[];
  /** b in A x = b (solve). */
  rhs?: string;
  /** The unknowns' names in order (solve, when the answer is written x = …, y = …). */
  variables?: string[];
  /** The eigenvalue an eigenvector belongs to (eigenvector). */
  eigenvalue?: string;
  /** n in Aⁿ (power). */
  exponent?: number;
  /** The expected matrix (value). */
  expected?: string;
}

/** The answer is a set of reals; at sample points, inside the answer ⇔ the predicate holds (or the expression is defined). */
export interface IntervalVerify {
  type: "interval";
  variable: string;
  predicate?: string;
  definedFor?: string;
}

/** The answer y(x) satisfies the ODE and the initial conditions. */
export interface OdeVerify {
  type: "ode";
  equation: string;
  variable: string;
  function: string;
  initial: Array<{ at: string; derivative: number; value: string }>;
  /** How many arbitrary constants the answer must have (required when there are no initial conditions). */
  constants?: number;
  domain?: VariableDomains;
}

/** The answer F(s) is the Laplace transform of `of` (a function of `variable`, usually t). */
export interface LaplaceVerify {
  type: "laplace";
  of: string;
  variable: string;
  transformVariable: string;
  /** The transform exists for s greater than this (LaTeX). */
  convergesFor: string;
}

/** The answer f(t) has `of` (a function of s) as its Laplace transform. */
export interface InverseLaplaceVerify {
  type: "inverse_laplace";
  of: string;
  variable: string;
  transformVariable: string;
  convergesFor: string;
}

/** The answer is the Taylor polynomial of `of` about `at`, up to and including degree `order`. */
export interface TaylorVerify {
  type: "taylor";
  of: string;
  variables: string[];
  at: string[];
  order: number;
}

/** A condition on a PDE's solution: u (or a partial derivative of it) along a line or curve, e.g. u(0, t) = 0, u_t(x, 0) = 0, z = 0 on y = 2x. */
export interface PdeCondition {
  /** Values for some of the variables, as LaTeX; they may use the others ({y: '2x'} is the line y = 2x). */
  at: Record<string, string>;
  /** The variables to differentiate by first, in order: [t] for u_t(x, 0). Empty for u itself. */
  derivative: string[];
  /** What it equals there, in the remaining variables. */
  value: string;
}

/**
 * A partial differential equation, checked by substitution at sample points. Two directions:
 * - `equation`: the answer is a solution of it (u = …, or for a first-order PDE an implicit
 *   relation like z − x = f(x − y)), and satisfies every condition;
 * - `family`: the answer is the PDE formed by eliminating the family's arbitrary constants
 *   (or functions f, g). Every member of the family must satisfy it, and it must be a real
 *   restriction (not true for every z).
 * With variables [x, y], p, q, r, s, t in a PDE mean z_x, z_y, z_xx, z_xy, z_yy.
 *
 * Not a member of AnswerCheckVerify (or VerifyBlock), so code that switches exhaustively over
 * those keeps compiling; checkAnswer and checkVerifyBlock take it all the same (AnyAnswerCheckVerify).
 */
export interface PdeVerify {
  type: "pde";
  /** The unknown function: u (z when a family is given). */
  function: string;
  /** Its independent variables, in order: [x, t]. */
  variables: string[];
  /** The PDE the answer must solve. */
  equation?: string;
  /** Conditions the answer must meet (with equation). */
  conditions: PdeCondition[];
  /** How many arbitrary constants the answer may have (with equation; 0, a particular solution, by default). */
  constants?: number;
  /** The family whose PDE the answer must be, e.g. 'z = ax + by + ab' or 'z = f(x^2 + y^2)'. */
  family?: string;
  /** The family's arbitrary constants (default: every symbol in it that isn't a variable or the function). */
  parameters?: string[];
  /** Arbitrary functions, f and g: in the family, or allowed in the answer (default: every f(…), g(…) used). */
  functions?: string[];
  /** The order the answer PDE must have (with family). */
  order?: number;
  domain?: VariableDomains;
}

/** Every verify type except mcq and manual: what an mcq's `check` may be. */
export type AnswerCheckVerify =
  | EvaluateVerify
  | EquivalentVerify
  | SubstituteVerify
  | SolutionsVerify
  | DerivativeVerify
  | AntiderivativeVerify
  | DefiniteIntegralVerify
  | LimitVerify
  | MatrixVerify
  | IntervalVerify
  | OdeVerify
  | LaplaceVerify
  | InverseLaplaceVerify
  | TaylorVerify;

/** Multiple choice: `check` is run on every choice. The correct one must pass; every distractor must fail. */
export interface McqVerify {
  type: "mcq";
  check: AnswerCheckVerify;
}

/** Not checked by code (proofs, explanations); counted and flagged for faculty review. */
export interface ManualVerify {
  type: "manual";
  reason?: string;
}

export type VerifyBlock = AnswerCheckVerify | McqVerify | ManualVerify;

/** Every answer check, pde included: what checkAnswer accepts. */
export type AnyAnswerCheckVerify = AnswerCheckVerify | PdeVerify;

/** An mcq whose check may be any answer check, pde included. */
export interface AnyMcqVerify {
  type: "mcq";
  check: AnyAnswerCheckVerify;
}

/** Every verify block, pde included: what graph items hold and checkVerifyBlock accepts. */
export type AnyVerifyBlock = AnyAnswerCheckVerify | AnyMcqVerify | ManualVerify;

export const verifyTypes = [
  "evaluate",
  "equivalent",
  "substitute",
  "solutions",
  "derivative",
  "antiderivative",
  "definite_integral",
  "limit",
  "matrix",
  "interval",
  "ode",
  "laplace",
  "inverse_laplace",
  "taylor",
  "pde",
  "mcq",
  "manual",
] as const;
export type VerifyType = (typeof verifyTypes)[number];
