// LaTeX as our item authors and MathLive write it, tidied before Compute Engine reads it.
//
// Compute Engine already reads most of what students type (\frac, \sqrt, \cdot, \times,
// implicit multiplication, \left( \right), \sin x, e^{x}, \ln, \log_{b}, \pi, ^\circ,
// pmatrix/bmatrix, intervals). This module handles what it doesn't, or reads differently
// from how an Indian maths class means it:
// - `$…$` wrappers, Unicode symbols typed into YAML (−, ×, π, ≤, °…), spacing commands;
// - unit vectors (\hat{i}): Compute Engine reads i as the imaginary unit;
// - ± and ∓: Compute Engine reads `\pm 3` as a measurement with uncertainty 3, so we
//   expand an answer with ± into its two readings;
// - splitting "x = 2, x = 3" or "x = 2 \text{ or } x = 3" into pieces at the top level only,
//   so the commas inside intervals, tuples and \frac{}{} stay put.

const unicodeReplacements: Array<[RegExp, string]> = [
  [/−/g, "-"], // minus sign
  [/×/g, "\\times "],
  [/·|⋅/g, "\\cdot "],
  [/÷/g, "\\div "],
  [/π/g, "\\pi "],
  [/∞/g, "\\infty "],
  [/≤/g, "\\le "],
  [/≥/g, "\\ge "],
  [/≠/g, "\\ne "],
  [/±/g, "\\pm "],
  [/∓/g, "\\mp "],
  [/°/g, "^\\circ "],
  [/θ/g, "\\theta "],
  [/λ/g, "\\lambda "],
  [/α/g, "\\alpha "],
  [/β/g, "\\beta "],
  [/∈/g, "\\in "],
  [/∪/g, "\\cup "],
  [/∩/g, "\\cap "],
  [/∅/g, "\\emptyset "],
  [/ℝ/g, "\\mathbb{R} "],
];

// \hat{i}, \hat i, \hat{\imath}, \vec{i}, \mathbf{i}: written as named symbols that the vector
// reader picks out by coefficient (see matrixAnswers.ts).
export const unitVectorSymbols = { i: "ihat", j: "jhat", k: "khat" } as const;

const unitVectorPattern =
  /\\(?:hat|vec|mathbf|boldsymbol)\s*(?:\{\s*(?:\\imath|\\jmath|([ijk]))\s*\}|([ijk])(?![a-zA-Z]))/g;

function replaceUnitVectors(latex: string): string {
  return latex.replace(unitVectorPattern, (whole: string, braced?: string, bare?: string) => {
    let letter = braced ?? bare;
    if (!letter) letter = whole.includes("jmath") ? "j" : "i";
    const name = unitVectorSymbols[letter as "i" | "j" | "k"];
    return `\\operatorname{${name}}`;
  });
}

// The unit step (Heaviside) function. Written with an operator name it's unambiguous;
// a bare u(t − a) is the unit step only in a Laplace question (elsewhere it's u times
// (t − a)), so that form is rewritten by rewriteBareUnitStep, which only the Laplace check calls.
const unitStepPattern = /\\(?:mathcal\{U\}|operatorname\{(?:u|H|Heaviside)\}|mathrm\{(?:u|H)\})\s*(?=\(|\\left\()/g;

/** u(t − a) and u_a(t) → the unit step, for Laplace transforms. */
export function rewriteBareUnitStep(latex: string): string {
  return latex
    .replace(/(?<![\\a-zA-Z])u_\{?([^{}\s()]+)\}?\s*\(\s*t\s*\)/g, "\\operatorname{Heaviside}(t - $1)")
    .replace(/(?<![\\a-zA-Z])u\s*(?=\(|\\left\()/g, "\\operatorname{Heaviside}");
}

/** Tidies one LaTeX string for Compute Engine. Never changes what the maths means. */
export function cleanLatex(latex: string): string {
  let cleaned = latex.trim();
  // $…$, $$…$$, \(…\), \[…\]
  cleaned = cleaned.replace(/^\$\$([\s\S]*)\$\$$/, "$1").replace(/^\$([\s\S]*)\$$/, "$1");
  cleaned = cleaned.replace(/^\\\(([\s\S]*)\\\)$/, "$1").replace(/^\\\[([\s\S]*)\\\]$/, "$1");
  for (const [pattern, replacement] of unicodeReplacements) cleaned = cleaned.replace(pattern, replacement);
  cleaned = cleaned.replace(/\\(?:displaystyle|textstyle|limits)\b/g, "");
  cleaned = cleaned.replace(/\\[dt]frac\b/g, "\\frac");
  // Thin and thick spaces (\, \; \: \! and "\ "), but never the row break \\.
  cleaned = cleaned.replace(/(?<!\\)\\[,;:!]/g, " ").replace(/(?<!\\)\\ /g, " ").replace(/~/g, " ");
  cleaned = replaceUnitVectors(cleaned);
  cleaned = cleaned.replace(unitStepPattern, "\\operatorname{Heaviside}");
  return cleaned.trim();
}

/**
 * The readings of a LaTeX string with ± or ∓: `x = \pm 3` → `x = + 3`, `x = - 3`.
 * Every ± takes the same sign in a reading and ∓ the opposite one, the way
 * `\frac{-b \pm \sqrt{b^2-4ac}}{2a}` is meant.
 */
export function expandPlusMinus(latex: string): string[] {
  if (!/\\(?:pm|mp)(?![a-zA-Z])/.test(latex)) return [latex];
  const withPlus = latex.replace(/\\pm(?![a-zA-Z])/g, "+").replace(/\\mp(?![a-zA-Z])/g, "-");
  const withMinus = latex.replace(/\\pm(?![a-zA-Z])/g, "-").replace(/\\mp(?![a-zA-Z])/g, "+");
  return [withPlus, withMinus];
}

/** Separators between the solutions in a list ("or" groups) and between the parts of one solution. */
export const strongListSeparators = [
  "\\text{ or }",
  "\\text{or}",
  "\\textrm{ or }",
  "\\textrm{or}",
  "\\mathrm{or}",
  "\\lor",
  "\\vee",
  "\\qquad",
  "\\quad",
  ";",
];
export const weakListSeparators = ["\\text{ and }", "\\text{and}", "\\textrm{ and }", "\\textrm{and}", "\\land", "\\wedge", ","];

/**
 * Splits `latex` at any of `separators` that sit outside every bracket, brace,
 * \left…\right pair and \begin…\end environment. Interval brackets may mix: "[2, 5)".
 */
export function splitTopLevel(latex: string, separators: readonly string[]): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let pieceStart = 0;
  let index = 0;
  while (index < latex.length) {
    const rest = latex.slice(index);
    if (rest.startsWith("\\begin{")) {
      depth += 1;
      index = latex.indexOf("}", index) + 1 || latex.length;
      continue;
    }
    if (rest.startsWith("\\end{")) {
      depth = Math.max(0, depth - 1);
      index = latex.indexOf("}", index) + 1 || latex.length;
      continue;
    }
    const leftRight = /^\\(left|right)\s*(\\[a-zA-Z]+|\\[{}|]|[()[\]|.])/.exec(rest);
    if (leftRight) {
      depth = leftRight[1] === "left" ? depth + 1 : Math.max(0, depth - 1);
      index += leftRight[0].length;
      continue;
    }
    if (rest.startsWith("\\{")) {
      depth += 1;
      index += 2;
      continue;
    }
    if (rest.startsWith("\\}")) {
      depth = Math.max(0, depth - 1);
      index += 2;
      continue;
    }
    if (rest.startsWith("\\\\")) {
      index += 2;
      continue;
    }
    const character = latex[index];
    if (character === "{" || character === "(" || character === "[") {
      depth += 1;
      index += 1;
      continue;
    }
    if (character === "}" || character === ")" || character === "]") {
      depth = Math.max(0, depth - 1);
      index += 1;
      continue;
    }
    if (depth === 0) {
      const separator = separators.find((candidate) => rest.startsWith(candidate) && !continuesCommandName(latex, index, candidate));
      if (separator) {
        pieces.push(latex.slice(pieceStart, index));
        index += separator.length;
        pieceStart = index;
        continue;
      }
    }
    // Skip a whole command name so "\quad" is never read as "\qu" + "ad", and \text{…} isn't scanned for commas.
    const command = /^\\[a-zA-Z]+/.exec(rest);
    index += command ? command[0].length : 1;
  }
  pieces.push(latex.slice(pieceStart));
  return pieces.map((piece) => piece.trim()).filter((piece) => piece.length > 0);
}

// "\lor" must not match the start of "\lorem"; separators that end in a letter need a word boundary.
function continuesCommandName(latex: string, index: number, separator: string): boolean {
  if (!/^\\[a-zA-Z]+$/.test(separator)) return false;
  const nextCharacter = latex[index + separator.length];
  return nextCharacter !== undefined && /[a-zA-Z]/.test(nextCharacter);
}

/** True when the LaTeX uses \log with no base: NCERT's class 12 book writes log x for ln x, so it's ambiguous. */
export function usesBareLog(latex: string): boolean {
  return /\\log(?![a-zA-Z_])/.test(latex) || /\\log\s*\^/.test(latex);
}

/** True when the LaTeX names words as text (\text{DNE}, \text{no solution}): the text, lower-cased. */
export function textWords(latex: string): string | undefined {
  const match = /^\s*\\(?:text|textrm|mathrm)\s*\{([^{}]*)\}\s*$/.exec(cleanLatex(latex));
  return match ? match[1].trim().toLowerCase() : undefined;
}

/**
 * Control characters in a field that should hold LaTeX. They appear when LaTeX is written
 * inside YAML double quotes: "\frac" becomes a form feed and "rac", "\theta" a tab and "heta".
 * Returns a description of the first one, or undefined.
 */
export function describeYamlEscapeDamage(text: string, allowNewlines: boolean): string | undefined {
  // Tabs and carriage returns count too: YAML never needs them inside a value.
  const pattern = allowNewlines ? /[\x00-\x09\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  const match = pattern.exec(text);
  if (!match) return undefined;
  const names: Record<string, string> = {
    "\t": "a tab (from \\t: \\theta, \\times, \\tan, \\text, \\to…)",
    "\f": "a form feed (from \\f: \\frac…)",
    "\b": "a backspace (from \\b: \\beta, \\binom, \\bar…)",
    "\r": "a carriage return (from \\r: \\right, \\rho…)",
    "\n": "a line break (from \\n: \\neq, \\nabla, \\nu…, or a multi-line value)",
    "\v": "a vertical tab (from \\v: \\vec, \\varphi…)",
    "\x07": "a bell character (from \\a: \\alpha, \\approx…)",
    "\x1b": "an escape character (from \\e: \\epsilon, \\exp…)",
    "\x00": "a null character (from \\0)",
  };
  const name = names[match[0]] ?? `the control character U+${match[0].charCodeAt(0).toString(16).padStart(4, "0")}`;
  return `${name}. LaTeX inside YAML double quotes loses its backslashes; use single quotes ('\\frac{1}{2}') or a | block`;
}

// ── a function's implicit argument ──────────────────────────────────────────
//
// Written without brackets, a function's argument conventionally ends at ·, ×, ÷, +, −, =
// or another function: \ln 2 \cdot \ln 12 is (ln 2)(ln 12), \cos t \cdot 2 is 2 cos t,
// \sin t \hat{i} is (sin t) î, \sin x \div 2 is (sin x)/2. Compute Engine stops only at
// +, − and = (and some functions), so it reads ln(2 ln 12), cos 2t, sin(t î) and sin(x/2).
// bracketImplicitArguments puts brackets round such an argument where Compute Engine would
// read on, and nowhere else. Juxtaposition stays inside: \sin 2x is sin(2x) and \sin x y
// is sin(xy), as in every textbook.

const functionNames = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "cosec", "sinh", "cosh", "tanh", "coth", "sech", "csch", "cosech",
  "arcsin", "arccos", "arctan", "arccot", "arcsec", "arccsc", "ln", "log", "lg", "exp",
]);
// Where an implicit argument ends and Compute Engine reads on: brackets go in.
const absorbingCommands = new Set(["cdot", "times", "div", "ast"]);
// Where it ends anyway: nothing to do.
const endingCommands = new Set([
  "pm", "mp", "le", "leq", "ge", "geq", "ne", "neq", "lt", "gt", "approx", "equiv", "to", "quad", "qquad", "text", "textrm",
  "in", "cup", "cap", "setminus", "mid", "colon", "right", "end", "begin", "lor", "land", "vee", "wedge", "implies", "iff",
]);
const unitVectorNames: ReadonlySet<string> = new Set(Object.values(unitVectorSymbols));
// Commands followed by brace groups that belong to them.
const groupsAfterCommand: Record<string, number> = { frac: 2, dfrac: 2, tfrac: 2, binom: 2, hat: 1, vec: 1, bar: 1, overline: 1, mathbb: 1, mathrm: 1, mathbf: 1, boldsymbol: 1, operatorname: 1, mathcal: 1 };

function commandNameAt(latex: string, index: number): string | undefined {
  const match = /^\\([a-zA-Z]+)/.exec(latex.slice(index, index + 40));
  return match ? match[1] : undefined;
}

// The index just past a {…} group starting at `index` (which must be "{").
function skipBraceGroup(latex: string, index: number): number {
  let depth = 0;
  for (let position = index; position < latex.length; position += 1) {
    const character = latex[position];
    if (character === "\\") {
      position += 1;
      continue;
    }
    if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return position + 1;
    }
  }
  return latex.length;
}

// The index just past one argument token: a {…} group, a command, or one character.
function skipToken(latex: string, index: number): number {
  let position = index;
  while (latex[position] === " ") position += 1;
  if (latex[position] === "{") return skipBraceGroup(latex, position);
  const name = commandNameAt(latex, position);
  if (name) return position + 1 + name.length;
  return Math.min(latex.length, position + (latex[position] === "\\" ? 2 : 1));
}

// The index just past a bracket that opens at `index` ( "(" or "[" ), matching nested brackets of any kind.
function skipBracket(latex: string, index: number): number {
  let depth = 0;
  for (let position = index; position < latex.length; position += 1) {
    const character = latex[position];
    if (character === "\\") {
      position += 1;
      continue;
    }
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") {
      depth -= 1;
      if (depth === 0) return position + 1;
    }
  }
  return latex.length;
}

// The index just past \left<d> … \right<d>, nested pairs included.
function skipLeftRight(latex: string, index: number): number {
  let depth = 0;
  let position = index;
  while (position < latex.length) {
    const name = commandNameAt(latex, position);
    if (name === "left" || name === "right") {
      depth += name === "left" ? 1 : -1;
      position += 1 + name.length;
      while (latex[position] === " ") position += 1;
      position = latex[position] === "\\" ? position + 1 + (commandNameAt(latex, position)?.length ?? 1) : position + 1;
      if (depth === 0) return position;
      continue;
    }
    position += latex[position] === "\\" ? 2 : 1;
  }
  return latex.length;
}

/** The index just past a function name (\sin, \operatorname{cosec}) and its ^ and _ scripts, or undefined. */
function functionAt(latex: string, index: number): number | undefined {
  if (latex[index] !== "\\") return undefined;
  const name = commandNameAt(latex, index);
  if (!name) return undefined;
  let position: number;
  if (functionNames.has(name)) position = index + 1 + name.length;
  else if (name === "operatorname" || name === "mathrm") {
    const braced = /^\{\s*([a-zA-Z]+)\s*\}/.exec(latex.slice(index + 1 + name.length));
    if (!braced || !functionNames.has(braced[1])) return undefined;
    position = index + 1 + name.length + braced[0].length;
  } else return undefined;
  for (let scripts = 0; scripts < 2; scripts += 1) {
    let next = position;
    while (latex[next] === " ") next += 1;
    if (latex[next] !== "^" && latex[next] !== "_") break;
    position = skipToken(latex, next + 1);
  }
  return position;
}

function isUnitVectorAt(latex: string, index: number): boolean {
  const name = commandNameAt(latex, index);
  if (name !== "operatorname" && name !== "mathrm") return false;
  const braced = /^\{\s*([a-zA-Z]+)\s*\}/.exec(latex.slice(index + 1 + name.length));
  return braced !== null && unitVectorNames.has(braced[1]);
}

/**
 * Where an implicit argument starting at `start` ends, and whether Compute Engine would read
 * on past that point ("absorbing": brackets needed).
 */
function implicitArgumentEnd(latex: string, start: number): { end: number; absorbing: boolean } {
  let position = start;
  let end = start;
  const stop = (absorbing: boolean) => ({ end, absorbing });
  while (position < latex.length) {
    const character = latex[position];
    if (character === " ") {
      position += 1;
      continue;
    }
    if ("+-=<>,;&)]}|".includes(character)) return stop(false);
    if (character === "*") return stop(true);
    if (character === "\\") {
      if (latex[position + 1] === "\\") return stop(false); // a matrix row break
      const name = commandNameAt(latex, position);
      if (!name) {
        position += 2;
        end = position;
        continue;
      }
      if (absorbingCommands.has(name)) return stop(true);
      if (endingCommands.has(name)) return stop(false);
      if (functionAt(latex, position) !== undefined || isUnitVectorAt(latex, position)) return stop(true);
      if (name === "left") {
        position = skipLeftRight(latex, position);
        end = position;
        continue;
      }
      position += 1 + name.length;
      if (name === "sqrt") {
        while (latex[position] === " ") position += 1;
        if (latex[position] === "[") position = skipBracket(latex, position);
        position = skipToken(latex, position);
      } else {
        for (let group = 0; group < (groupsAfterCommand[name] ?? 0); group += 1) position = skipToken(latex, position);
      }
      end = position;
      continue;
    }
    if (character === "{") position = skipBraceGroup(latex, position);
    else if (character === "(" || character === "[") position = skipBracket(latex, position);
    else if (character === "^" || character === "_") position = skipToken(latex, position + 1);
    else position += 1;
    end = position;
  }
  return stop(false);
}

/**
 * Brackets a function's implicit argument where Compute Engine would otherwise read past
 * its conventional end: `\ln 2 \cdot \ln 12` → `\ln\left(2\right) \cdot \ln\left(12\right)`.
 * Only adds brackets; leaves every other character as it was.
 */
export function bracketImplicitArguments(latex: string): string {
  let result = latex;
  let index = 0;
  while (index < result.length) {
    const afterName = result[index] === "\\" ? functionAt(result, index) : undefined;
    if (afterName === undefined) {
      index += result[index] === "\\" ? 1 + (commandNameAt(result, index)?.length ?? 1) : 1;
      continue;
    }
    let start = afterName;
    while (result[start] === " ") start += 1;
    const explicit = start >= result.length || "([{|".includes(result[start]) || commandNameAt(result, start) === "left";
    if (!explicit) {
      const { end, absorbing } = implicitArgumentEnd(result, start);
      if (absorbing && end > start) {
        result = `${result.slice(0, start)}\\left(${result.slice(start, end)}\\right)${result.slice(end)}`;
      }
    }
    index = afterName;
  }
  return result;
}
