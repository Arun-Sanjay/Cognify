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
