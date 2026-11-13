// Reading fields out of parsed YAML with precise messages: every problem names the file,
// the line, the record's id and the field path ("verify.expected_count"), says what was
// expected, and suggests the field an unknown one was probably meant to be.

import { describeYamlEscapeDamage } from "../grading/latexNotation.js";
import type { GraphProblem, ProblemSeverity } from "./types.js";

export interface RecordContext {
  file: string;
  line?: number;
  id?: string;
  problems: GraphProblem[];
}

export function report(context: RecordContext, severity: ProblemSeverity, code: string, message: string): void {
  context.problems.push({ severity, code, file: context.file, line: context.line, id: context.id, message });
}

export function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The closest of `candidates` to `word` (edit distance ≤ 2, or a prefix), for "did you mean". */
export function closestMatch(word: string, candidates: Iterable<string>): string | undefined {
  let best: { candidate: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = editDistance(word.toLowerCase(), candidate.toLowerCase());
    if (!best || distance < best.distance) best = { candidate, distance };
  }
  if (!best) return undefined;
  const limit = word.length <= 4 ? 1 : word.length <= 10 ? 2 : 3;
  return best.distance <= limit ? best.candidate : undefined;
}

function editDistance(first: string, second: string): number {
  const previous = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let row = 1; row <= first.length; row += 1) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= second.length; column += 1) {
      const above = previous[column];
      previous[column] = Math.min(previous[column] + 1, previous[column - 1] + 1, diagonal + (first[row - 1] === second[column - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[second.length];
}

export const didYouMean = (suggestion: string | undefined): string => (suggestion ? ` (did you mean ${suggestion}?)` : "");

/** Reads typed fields from one YAML mapping, reporting every problem against `context`. */
export class FieldReader {
  constructor(
    readonly values: Record<string, unknown>,
    readonly context: RecordContext,
    /** Prefix for field names in messages, e.g. "verify." */
    readonly path = "",
  ) {}

  /** A reader for a nested mapping, or undefined (with an error) if it isn't one. */
  static of(raw: unknown, context: RecordContext, path: string, what: string): FieldReader | undefined {
    if (!isMapping(raw)) {
      report(context, "error", "not-a-mapping", `${path || what} must be a mapping of fields (got ${describeValue(raw)})`);
      return undefined;
    }
    return new FieldReader(raw, context, path ? `${path}.` : "");
  }

  name(field: string): string {
    return `${this.path}${field}`;
  }

  has(field: string): boolean {
    return this.values[field] !== undefined && this.values[field] !== null;
  }

  error(code: string, message: string): void {
    report(this.context, "error", code, message);
  }

  warning(code: string, message: string): void {
    report(this.context, "warning", code, message);
  }

  missing(field: string, hint = ""): void {
    this.error("missing-field", `${this.name(field)} is missing${hint ? `: ${hint}` : ""}`);
  }

  /** A required or optional piece of text. Numbers are accepted and turned into text. */
  text(field: string, options: { required?: boolean; hint?: string; allowNewlines?: boolean } = {}): string | undefined {
    const value = this.values[field];
    if (value === undefined || value === null || value === "") {
      if (options.required) this.missing(field, options.hint);
      return undefined;
    }
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value !== "string") {
      this.error("wrong-type", `${this.name(field)} must be text (got ${describeValue(value)})`);
      return undefined;
    }
    const damage = describeYamlEscapeDamage(value, options.allowNewlines ?? true);
    if (damage) {
      this.error("yaml-escape", `${this.name(field)} contains ${damage}`);
      return undefined;
    }
    return value;
  }

  /** LaTeX: like text, but a line break is never allowed (it means a lost \n…). */
  latex(field: string, options: { required?: boolean; hint?: string } = {}): string | undefined {
    const value = this.text(field, { ...options, allowNewlines: false });
    if (value !== undefined && /^\s*\$[\s\S]*\$\s*$/.test(value)) {
      this.warning("latex-dollars", `${this.name(field)} is wrapped in $…$; LaTeX fields take bare LaTeX (only prompts use $…$)`);
    }
    return value;
  }

  number(field: string, options: { required?: boolean; min?: number; max?: number; integer?: boolean; hint?: string } = {}): number | undefined {
    const value = this.values[field];
    if (value === undefined || value === null) {
      if (options.required) this.missing(field, options.hint);
      return undefined;
    }
    const range =
      options.min !== undefined && options.max !== undefined ? ` from ${options.min} to ${options.max}` : options.min !== undefined ? ` ≥ ${options.min}` : "";
    const wanted = `${options.integer ? "a whole number" : "a number"}${range}`;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.error("wrong-type", `${this.name(field)} must be ${wanted} (got ${describeValue(value)})`);
      return undefined;
    }
    if ((options.integer && !Number.isInteger(value)) || (options.min !== undefined && value < options.min) || (options.max !== undefined && value > options.max)) {
      this.error("out-of-range", `${this.name(field)} must be ${wanted} (got ${value})`);
      return undefined;
    }
    return value;
  }

  boolean(field: string, fallback: boolean): boolean {
    const value = this.values[field];
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "boolean") {
      this.error("wrong-type", `${this.name(field)} must be true or false (got ${describeValue(value)})`);
      return fallback;
    }
    return value;
  }

  choice<T extends string>(field: string, allowed: readonly T[], options: { required?: boolean; fallback?: T } = {}): T | undefined {
    const value = this.values[field];
    if (value === undefined || value === null) {
      if (options.required) this.missing(field, `one of ${allowed.join(", ")}`);
      return options.fallback;
    }
    if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
      const suggestion = typeof value === "string" ? closestMatch(value, allowed) : undefined;
      this.error("bad-value", `${this.name(field)} must be one of ${allowed.join(", ")} (got ${describeValue(value)})${didYouMean(suggestion)}`);
      return options.fallback;
    }
    return value as T;
  }

  /** A list; a single value is accepted as a list of one when `single` allows it. */
  list(field: string, options: { required?: boolean; single?: boolean; hint?: string } = {}): unknown[] {
    const value = this.values[field];
    if (value === undefined || value === null) {
      if (options.required) this.missing(field, options.hint);
      return [];
    }
    if (Array.isArray(value)) return value;
    if (options.single) return [value];
    this.error("wrong-type", `${this.name(field)} must be a list (got ${describeValue(value)})`);
    return [];
  }

  /** A list of text values (ids, tags, LaTeX). */
  textList(field: string, options: { required?: boolean; single?: boolean; hint?: string; latex?: boolean } = {}): string[] {
    const result: string[] = [];
    for (const [index, entry] of this.list(field, options).entries()) {
      if (typeof entry === "number") result.push(String(entry));
      else if (typeof entry === "string") {
        const damage = describeYamlEscapeDamage(entry, !options.latex);
        if (damage) this.error("yaml-escape", `${this.name(field)}[${index}] contains ${damage}`);
        else result.push(entry);
      } else this.error("wrong-type", `${this.name(field)}[${index}] must be text (got ${describeValue(entry)})`);
    }
    return result;
  }

  /** Warns about fields this record doesn't have (usually a typo: requries, mastery-check). */
  rejectUnknownFields(known: readonly string[]): void {
    for (const field of Object.keys(this.values)) {
      if (known.includes(field)) continue;
      // In a flow mapping {…}, an unquoted comma ends the value: "rationale: a, b" makes a field "b".
      const commaTrap = this.values[field] === null && /\s|[.,;:]$/.test(field) ? " (a comma inside {…} ends the value: put text with commas in quotes)" : "";
      this.warning("unknown-field", `${this.name(field)} isn't a field here and is ignored${commaTrap || didYouMean(closestMatch(field, known))}`);
    }
  }
}

export function describeValue(value: unknown): string {
  if (value === null || value === undefined) return "nothing";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object") return "a mapping";
  if (typeof value === "string") return `“${value.length > 40 ? `${value.slice(0, 40)}…` : value}”`;
  return String(value);
}
