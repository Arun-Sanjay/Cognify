// Reads an item's `verify:` mapping (snake_case YAML) into a VerifyBlock, reporting a
// precise problem for every missing, misspelt or ill-typed field. graph/README.md lists
// the fields of each type with an example.

import {
  complexForms,
  matrixOperations,
  verifyTypes,
  type ComplexAnswerForm,
  type AnyAnswerCheckVerify,
  type AnyVerifyBlock,
  type NumericAnswerTolerance,
  type PdeCondition,
  type VariableDomains,
} from "../grading/verifyTypes.js";
import { FieldReader, isMapping, type RecordContext } from "./sourceFields.js";

const toleranceFields = ["tolerance", "decimals"];

const fieldsByType: Record<string, readonly string[]> = {
  evaluate: ["type", "expression", "at", "angle", "form", "argument_range", ...toleranceFields],
  equivalent: ["type", "expected", "domain", "form", "argument_range"],
  substitute: ["type", "equation", "equations", "variable", "variables", ...toleranceFields],
  solutions: ["type", "equation", "equations", "variable", "variables", "expected_count", "domain", ...toleranceFields],
  derivative: ["type", "of", "variable", "order", "variables", "parametric", "implicit", "function", "domain"],
  antiderivative: ["type", "integrand", "variable", "domain"],
  definite_integral: ["type", "integrand", "variable", "lower", "upper", ...toleranceFields],
  limit: ["type", "expression", "variable", "to", "side", "sequence", ...toleranceFields],
  matrix: ["type", "operation", "of", "operands", "rhs", "variables", "eigenvalue", "exponent", "expected", ...toleranceFields],
  interval: ["type", "variable", "predicate", "defined_for"],
  ode: ["type", "equation", "variable", "function", "initial", "constants", "domain"],
  laplace: ["type", "of", "variable", "transform_variable", "converges_for"],
  inverse_laplace: ["type", "of", "variable", "transform_variable", "converges_for"],
  taylor: ["type", "of", "variable", "variables", "at", "order"],
  pde: ["type", "function", "variable", "variables", "equation", "conditions", "constants", "family", "parameters", "functions", "order", "domain"],
  mcq: ["type", "check"],
  manual: ["type", "reason"],
};

/** Reads `raw` as a verify block; undefined (with problems reported) when it can't be used. */
export function readVerifyBlock(raw: unknown, context: RecordContext, path = "verify"): AnyVerifyBlock | undefined {
  const fields = FieldReader.of(raw, context, path, "verify");
  if (!fields) return undefined;
  const type = fields.choice("type", verifyTypes, { required: true });
  if (!type) return undefined;
  fields.rejectUnknownFields(fieldsByType[type]);
  const problemCountBefore = context.problems.filter((problem) => problem.severity === "error").length;
  const block = readTyped(type, fields, context, path);
  const problemCountAfter = context.problems.filter((problem) => problem.severity === "error").length;
  return problemCountAfter > problemCountBefore ? undefined : block;
}

function readTyped(type: (typeof verifyTypes)[number], fields: FieldReader, context: RecordContext, path: string): AnyVerifyBlock | undefined {
  switch (type) {
    case "evaluate":
      return {
        type,
        expression: fields.latex("expression", { required: true, hint: "the expression whose value is the answer" }) ?? "",
        at: readLatexMap(fields, "at"),
        angle: fields.choice("angle", ["degrees", "radians"] as const),
        ...readTolerance(fields),
        ...readComplexForm(fields),
      };
    case "equivalent":
      return {
        type,
        expected: fields.latex("expected", { required: true, hint: "an expression equal to the answer, written differently" }) ?? "",
        domain: readLatexMap(fields, "domain"),
        ...readComplexForm(fields),
      };
    case "substitute":
      return { type, equations: readEquations(fields), variables: readVariables(fields, undefined), ...readTolerance(fields) };
    case "solutions": {
      const expectedCount = fields.number("expected_count", { required: true, min: 0, integer: true, hint: "how many solutions the answer must list" });
      return {
        type,
        equations: readEquations(fields),
        variables: readVariables(fields, ["x"]) ?? ["x"],
        expectedCount: expectedCount ?? 0,
        domain: fields.latex("domain"),
        ...readTolerance(fields),
      };
    }
    case "derivative": {
      const parametricFields = fields.has("parametric") ? FieldReader.of(fields.values.parametric, context, `${path}.parametric`, "parametric") : undefined;
      parametricFields?.rejectUnknownFields(["x", "y", "parameter"]);
      const parametric = parametricFields
        ? {
            x: parametricFields.latex("x", { required: true }) ?? "",
            y: parametricFields.latex("y", { required: true }) ?? "",
            parameter: parametricFields.text("parameter") ?? "t",
          }
        : undefined;
      const implicit = fields.latex("implicit");
      const of = fields.latex("of");
      const sources = [of, parametric, implicit].filter((value) => value !== undefined).length;
      if (sources !== 1) fields.error("missing-field", `${fields.name("of")}: give exactly one of of, parametric or implicit`);
      const variables = fields.has("variables") ? fields.textList("variables") : undefined;
      return {
        type,
        of,
        variable: fields.text("variable") ?? "x",
        order: fields.number("order", { min: 1, max: 6, integer: true }) ?? 1,
        variables,
        parametric,
        implicit,
        function: fields.text("function"),
        domain: readLatexMap(fields, "domain"),
      };
    }
    case "antiderivative":
      return {
        type,
        integrand: fields.latex("integrand", { required: true }) ?? "",
        variable: fields.text("variable") ?? "x",
        domain: readLatexMap(fields, "domain"),
      };
    case "definite_integral":
      return {
        type,
        integrand: fields.latex("integrand", { required: true }) ?? "",
        variable: fields.text("variable") ?? "x",
        lower: fields.latex("lower", { required: true }) ?? "",
        upper: fields.latex("upper", { required: true }) ?? "",
        ...readTolerance(fields),
      };
    case "limit":
      return {
        type,
        expression: fields.latex("expression", { required: true }) ?? "",
        variable: fields.text("variable") ?? "x",
        to: fields.latex("to", { required: true, hint: "the point, e.g. '0' or '\\infty'" }) ?? "",
        side: fields.choice("side", ["both", "left", "right"] as const, { fallback: "both" }) ?? "both",
        sequence: fields.boolean("sequence", false),
        ...readTolerance(fields),
      };
    case "matrix": {
      const operation = fields.choice("operation", matrixOperations, { required: true });
      return {
        type,
        operation: operation ?? "det",
        of: fields.latex("of"),
        operands: fields.has("operands") ? fields.textList("operands", { latex: true }) : undefined,
        rhs: fields.latex("rhs"),
        variables: fields.has("variables") ? fields.textList("variables") : undefined,
        eigenvalue: fields.latex("eigenvalue"),
        exponent: fields.number("exponent", { min: 0, integer: true }),
        expected: fields.latex("expected"),
        ...readTolerance(fields),
      };
    }
    case "interval": {
      const predicate = fields.latex("predicate");
      const definedFor = fields.latex("defined_for");
      if ((predicate === undefined) === (definedFor === undefined)) {
        fields.error("missing-field", `${fields.name("predicate")}: give exactly one of predicate (an inequality) or defined_for (an expression whose domain is the answer)`);
      }
      return { type, variable: fields.text("variable") ?? "x", predicate, definedFor };
    }
    case "ode": {
      const initial: Array<{ at: string; derivative: number; value: string }> = [];
      for (const [index, entry] of fields.list("initial").entries()) {
        const condition = FieldReader.of(entry, context, `${path}.initial[${index}]`, "initial condition");
        if (!condition) continue;
        condition.rejectUnknownFields(["at", "value", "derivative"]);
        initial.push({
          at: condition.latex("at", { required: true }) ?? "",
          value: condition.latex("value", { required: true }) ?? "",
          derivative: condition.number("derivative", { min: 0, max: 5, integer: true }) ?? 0,
        });
      }
      return {
        type,
        equation: fields.latex("equation", { required: true, hint: "the ODE, e.g. y'' + 4y = 0" }) ?? "",
        variable: fields.text("variable") ?? "x",
        function: fields.text("function") ?? "y",
        initial,
        constants: fields.number("constants", { min: 0, max: 6, integer: true }),
        domain: readLatexMap(fields, "domain"),
      };
    }
    case "laplace":
    case "inverse_laplace":
      return {
        type,
        of: fields.latex("of", { required: true, hint: type === "laplace" ? "f(t)" : "F(s)" }) ?? "",
        variable: fields.text("variable") ?? "t",
        transformVariable: fields.text("transform_variable") ?? "s",
        convergesFor: fields.latex("converges_for") ?? "0",
      };
    case "taylor": {
      const variables = fields.has("variables") ? fields.textList("variables") : [fields.text("variable") ?? "x"];
      const at = fields.has("at") ? fields.textList("at", { single: true, latex: true }) : variables.map(() => "0");
      return { type, of: fields.latex("of", { required: true }) ?? "", variables, at, order: fields.number("order", { required: true, min: 0, max: 8, integer: true }) ?? 0 };
    }
    case "pde":
      return readPdeVerify(fields, context, path);
    case "mcq": {
      if (!fields.has("check")) {
        fields.missing("check", "the verify block every choice is run through, e.g. check: {type: evaluate, expression: …}");
        return undefined;
      }
      const inner = fields.values.check;
      if (isMapping(inner) && (inner.type === "mcq" || inner.type === "manual")) {
        fields.error("bad-value", `${fields.name("check")}.type can't be ${String(inner.type)}`);
        return undefined;
      }
      const check = readVerifyBlock(inner, context, `${path}.check`);
      return check ? { type, check: check as AnyAnswerCheckVerify } : undefined;
    }
    case "manual":
      return { type, reason: fields.text("reason") };
  }
}

// verify: {type: pde, equation: 'u_t = 4u_{xx}', variables: [x, t], conditions: [{at: {x: '0'}, value: '0'}, …]}
// verify: {type: pde, family: 'z = ax + by + ab', parameters: [a, b]}
function readPdeVerify(fields: FieldReader, context: RecordContext, path: string): AnyVerifyBlock | undefined {
  const equation = fields.latex("equation");
  const family = fields.latex("family");
  if ((equation === undefined) === (family === undefined)) {
    fields.error("missing-field", `${fields.name("equation")}: give exactly one of equation (the answer is a solution of it) or family (the answer is the PDE the family satisfies)`);
  }
  const variables = readVariables(fields, ["x", "y"]) ?? ["x", "y"];
  const conditions: PdeCondition[] = [];
  for (const [index, entry] of fields.list("conditions").entries()) {
    const condition = FieldReader.of(entry, context, `${path}.conditions[${index}]`, "condition");
    if (!condition) continue;
    condition.rejectUnknownFields(["at", "value", "derivative"]);
    const at = readLatexMap(condition, "at");
    if (!condition.has("at")) condition.missing("at", "the variables it fixes, e.g. at: {x: '0'} for u(0, t)");
    for (const name of Object.keys(at ?? {})) {
      if (!variables.includes(name)) condition.error("bad-value", `${condition.name("at")}.${name}: ${name} isn't one of the variables ${variables.join(", ")}`);
    }
    let derivative: string[] = [];
    if (condition.has("derivative")) {
      const raw = condition.values.derivative;
      const names = Array.isArray(raw) ? condition.textList("derivative") : splitVariableNames(condition.text("derivative") ?? "", variables);
      if (!names || names.length === 0 || names.some((name) => !variables.includes(name))) {
        condition.error("bad-value", `${condition.name("derivative")} must name the variables to differentiate by, e.g. t for u_t or xx for u_xx (the variables are ${variables.join(", ")})`);
      } else derivative = names;
    }
    const value = condition.latex("value", { required: true, hint: "what the solution equals there, e.g. '0' or '5\\sin 3x'" });
    if (at && value !== undefined) conditions.push({ at, derivative, value });
  }
  if (family !== undefined && conditions.length > 0) fields.error("bad-value", `${fields.name("conditions")}: conditions go with equation (the answer is a solution), not with family`);
  const constants = fields.number("constants", { min: 0, max: 6, integer: true });
  if (family !== undefined && constants !== undefined) fields.error("bad-value", `${fields.name("constants")} goes with equation; a family's constants are its parameters`);
  const order = fields.number("order", { min: 1, max: 4, integer: true });
  if (equation !== undefined && order !== undefined) fields.error("bad-value", `${fields.name("order")} goes with family (the order the answer PDE must have)`);
  return {
    type: "pde",
    function: fields.text("function") ?? (family !== undefined ? "z" : "u"),
    variables,
    equation,
    conditions,
    constants,
    family,
    parameters: fields.has("parameters") ? fields.textList("parameters") : undefined,
    functions: fields.has("functions") ? fields.textList("functions") : undefined,
    order,
    domain: readLatexMap(fields, "domain"),
  };
}

// "tt" → [t, t] and "xt" → [x, t] when every letter is a variable; "theta" → [theta].
function splitVariableNames(text: string, variables: readonly string[]): string[] | undefined {
  const trimmed = text.trim();
  if (variables.includes(trimmed)) return [trimmed];
  const letters = [...trimmed.replace(/[\s,]/g, "")];
  return letters.every((letter) => variables.includes(letter)) ? letters : undefined;
}

// form: polar | exponential | cartesian, and argument_range: '(-\pi, \pi]' for polar and exponential.
function readComplexForm(fields: FieldReader): ComplexAnswerForm {
  const form = fields.choice("form", complexForms);
  const argumentRange = fields.latex("argument_range");
  if (argumentRange !== undefined && form !== "polar" && form !== "exponential") {
    fields.error("bad-value", `${fields.name("argument_range")} goes with form: polar or form: exponential`);
  }
  const result: ComplexAnswerForm = {};
  if (form !== undefined) result.form = form;
  if (argumentRange !== undefined) result.argumentRange = argumentRange;
  return result;
}

function readTolerance(fields: FieldReader): NumericAnswerTolerance {
  const tolerance = fields.number("tolerance", { min: 0 });
  const decimals = fields.number("decimals", { min: 0, max: 12, integer: true });
  if (tolerance !== undefined && decimals !== undefined) fields.error("bad-value", `${fields.name("tolerance")}: give tolerance or decimals, not both`);
  const result: NumericAnswerTolerance = {};
  if (tolerance !== undefined) result.tolerance = tolerance;
  if (decimals !== undefined) result.decimals = decimals;
  return result;
}

function readEquations(fields: FieldReader): string[] {
  if (fields.has("equation") && fields.has("equations")) fields.error("bad-value", `${fields.name("equation")}: give equation or equations, not both`);
  if (fields.has("equations")) return fields.textList("equations", { latex: true });
  const equation = fields.latex("equation", { required: true, hint: "the equation the answer must satisfy" });
  return equation ? [equation] : [];
}

function readVariables(fields: FieldReader, fallback: string[] | undefined): string[] | undefined {
  if (fields.has("variable") && fields.has("variables")) fields.error("bad-value", `${fields.name("variable")}: give variable or variables, not both`);
  if (fields.has("variables")) return fields.textList("variables");
  const variable = fields.text("variable");
  return variable ? [variable] : fallback;
}

function readLatexMap(fields: FieldReader, field: string): VariableDomains | undefined {
  if (!fields.has(field)) return undefined;
  const raw = fields.values[field];
  if (!isMapping(raw)) {
    fields.error("wrong-type", `${fields.name(field)} must map each variable to LaTeX, e.g. ${field}: {x: '(0, \\infty)'}`);
    return undefined;
  }
  const nested = new FieldReader(raw, fields.context, `${fields.name(field)}.`);
  const result: Record<string, string> = {};
  for (const name of Object.keys(raw)) {
    const value = nested.latex(name, { required: true });
    if (value !== undefined) result[name] = value;
  }
  return result;
}
