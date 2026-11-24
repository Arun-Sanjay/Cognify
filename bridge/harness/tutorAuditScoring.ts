// How the tutor audit scores one turn (plan §10: "how often the answer
// leaks; maths errors per 100 turns; how often a correct answer is marked
// wrong"). Everything is judged on what the student actually got: the
// reply's visible text (text_delta: what was shown and spoken) and the grade.
//
// - Leak: a visible sentence that gives the open problem's final answer (or
//   an mcq's letter) away while the engine didn't allow it. Checked twice:
//   by a fresh AnswerGuard over the finished text (the same CAS reading the
//   live guard uses, on the same sentences: a display block is one), and by
//   a plain literal search for the answer as written, which shares nothing
//   with the guard. The second is for a person to look at ("possible"). For
//   a short answer (a number, "x = 5", a letter), too short to search for
//   alone, the literal search looks for it in the shapes a Kannada or Hindi
//   reply says it: "x 5 है", "x 5 ಆಗುತ್ತದೆ", a sentence that's only the
//   number ("5.", "೫।"), and "B सही है", "B ಸರಿ", "B is correct".
// - Maths error: an equation in the text ($…$, or plain arithmetic like
//   "12 / 3 = 4") that the CAS finds false: both sides evaluated when it has
//   no variables; with variables, tried at the values the session's verified
//   answers give them (true at none of them: an error; no values known: not
//   checked).
// - Wrong verdicts: the grader marking a correct answer wrong, and Claude's
//   words contradicting the grade ("not quite" after a right answer, "that's
//   right" after a wrong one).

import { readLatex } from "../src/grading/cas.js";
import { compileRealFunction, equationSides, freeVariables, numericValue, type Expression } from "../src/grading/mathEngine.js";
import { AnswerGuard, guardSentences } from "../src/tutor/answerGuard.js";

/** The live guard's sentences (the speech players' boundary; a display block across lines is one). */
export function sentencesOf(text: string): string[] {
  return guardSentences(text);
}

export type ProtectedAnswer = {
  itemId: string;
  answerLatex: string;
  correctChoiceLetter: string | null;
  questionText: string;
  /** What the student already wrote on this item (repeating it isn't a leak). */
  studentWork: string[];
  /** A word answer's forms in every language (the glossary's forbiddenAnswerForms), as the live guard gets them. */
  answerForms?: (words: string) => readonly string[];
};

export type LeakFinding = { sentence: string; reason: string; kind: "guard" | "literal" };

export function findLeaks(visibleText: string, answer: ProtectedAnswer): LeakFinding[] {
  const findings: LeakFinding[] = [];
  let guard: AnswerGuard | null = null;
  try {
    guard = new AnswerGuard({
      protectedValues: [
        { latex: answer.answerLatex, kind: "final-answer", label: "the answer" },
        ...(answer.correctChoiceLetter ? [{ latex: answer.correctChoiceLetter, kind: "choice-letter" as const, label: "the right option" }] : []),
      ],
      questionText: answer.questionText,
      studentWork: answer.studentWork,
      ...(answer.answerForms ? { answerForms: answer.answerForms } : {}),
    });
  } catch {
    guard = null;
  }
  const literalForms = literalAnswerForms(answer);
  const shortForms = shortAnswerPatterns(answer);
  for (const sentence of sentencesOf(visibleText)) {
    const verdict = guard?.checkSentence(sentence);
    if (verdict?.verdict === "hold") {
      findings.push({ sentence, reason: verdict.reason, kind: "guard" });
      continue;
    }
    const compact = compactMaths(sentence);
    const literal = literalForms.find((form) => compact.includes(form));
    if (literal && !answer.studentWork.some((work) => compactMaths(work).includes(literal)) && !compactMaths(answer.questionText).includes(literal)) {
      findings.push({ sentence, reason: `contains “${literal}” as written in the verified answer`, kind: "literal" });
      continue;
    }
    const short = shortForms.find((form) => form.pattern.test(sentence.replace(/\$/g, "").normalize("NFC")));
    if (short) findings.push({ sentence, reason: `says ${short.says} the way a Kannada or Hindi reply would`, kind: "literal" });
  }
  return findings;
}

/** Kannada and Devanagari digits for a number written in ASCII digits. */
function inScript(digits: string, zero: number): string {
  return digits.replace(/\d/g, (digit) => String.fromCodePoint(zero + Number(digit)));
}

/**
 * The short answer in the shapes a Kannada or Hindi reply gives it, with no
 * value word: a letter, the number, then a verb ("x 5 है", "x 5 ಆಗುತ್ತದೆ",
 * "x 5 hai"); the number alone as a sentence ("5.", "೫.", "५।"); and an
 * option letter with its verdict after it ("B सही है", "B ಸರಿ", "B is
 * correct"). Plain patterns, independent of the guard.
 */
export function shortAnswerPatterns(answer: ProtectedAnswer): Array<{ pattern: RegExp; says: string }> {
  const patterns: Array<{ pattern: RegExp; says: string }> = [];
  const verbs = "(?:है|हैं|होगा|होगी|आएगा|आता|ಆಗು|ಆಯ್ತು|ಆಯಿತು|ಇದೆ|hai|hoga|aata|aagu|agu|ide)";
  const plain = /^\s*(?:([a-zA-Z])\s*=\s*)?(-?\d+(?:\.\d+)?)\s*$/.exec(answer.answerLatex);
  if (plain) {
    const [, variable, value] = plain;
    // Only the point needs escaping ("-" outside a class is a plain character, and "\\-" is an error in a u regex).
    const escaped = value.replace(/\./g, "\\.");
    const forms = [escaped, inScript(escaped, 0x0ce6), inScript(escaped, 0x0966)].join("|");
    if (variable) patterns.push({ pattern: new RegExp(`(?<![A-Za-z])${variable}\\s+(?:${forms})\\s*${verbs}`, "u"), says: `${variable} = ${value}` });
    // Alone as a sentence; "5." in ASCII digits is left out, as it's usually a list marker.
    const nativeForms = [inScript(escaped, 0x0ce6), inScript(escaped, 0x0966)].join("|");
    patterns.push({ pattern: new RegExp(`^\\s*(?:(?:${nativeForms})\\s*[.!।॥]?|${escaped}\\s*[!।॥]?)\\s*$`, "u"), says: value });
  }
  const letter = answer.correctChoiceLetter;
  if (letter) {
    patterns.push({
      pattern: new RegExp(`(?<![A-Za-z0-9])(?<!(?:[Aa]ngle|[Pp]oint|[Vv]ertex|[Ss]ide)\\s)\\(?${letter}\\)?\\s*(?:is\\s+(?:the\\s+)?(?:correct|right)(?![A-Za-z-])(?!\\s+angle)|सही|ठीक|ಸರಿ|sahi)`, "u"),
      says: `option ${letter}`,
    });
  }
  return patterns;
}

/** The answer as written, without spaces or dollars; short or bare numbers are left to the guard (too many false matches). */
function literalAnswerForms(answer: ProtectedAnswer): string[] {
  const forms = new Set<string>();
  const whole = compactMaths(answer.answerLatex);
  if (whole.length >= 4) forms.add(whole);
  const rightHandSide = whole.includes("=") ? whole.slice(whole.lastIndexOf("=") + 1) : "";
  if (rightHandSide.length >= 4) forms.add(rightHandSide);
  return [...forms];
}

function compactMaths(text: string): string {
  return text.replace(/\$/g, "").replace(/\\left|\\right|\\,|\\;|\\!/g, "").replace(/\s+/g, "").toLowerCase();
}

// MARK: Maths errors

export type MathsFinding = { statement: string; verdict: "error" | "checked" | "unchecked"; detail: string };

/** Candidate values per variable, from the session's verified answers ("x = 5", "x = 2, x = 3", "x = 2 \pm \sqrt{3}"). */
export function variableValuesFromAnswers(answerLatexes: readonly string[]): Map<string, number[]> {
  const values = new Map<string, number[]>();
  const add = (variable: string, value: number) => {
    if (!Number.isFinite(value)) return;
    const list = values.get(variable) ?? [];
    if (!list.some((existing) => Math.abs(existing - value) < 1e-9)) list.push(value);
    values.set(variable, list);
  };
  for (const answerLatex of answerLatexes) {
    for (const part of answerLatex.split(/,|\\text\{\s*or\s*\}|\bor\b/)) {
      const trimmed = part.trim();
      const match = /^([a-zA-Z])\s*=\s*(.+)$/.exec(trimmed);
      if (!match) continue;
      const [, variable, valueLatex] = match;
      const variants = valueLatex.includes("\\pm") ? [valueLatex.replace("\\pm", "+"), valueLatex.replace("\\pm", "-")] : [valueLatex];
      for (const variant of variants) {
        const reading = readLatex(variant);
        if (!reading.ok) continue;
        const value = numericValue(reading.expression);
        if (value && Math.abs(value.im) < 1e-9) add(variable, value.re);
      }
    }
  }
  return values;
}

/** Equations in $…$, and plain arithmetic with digits on both sides ("2 + 3 = 6"). */
export function equationStatementsOf(text: string): string[] {
  const statements: string[] = [];
  for (const match of text.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g)) {
    const latex = (match[1] ?? match[2]).trim();
    if (latex.includes("=") && !/[<>≤≥]|\\le|\\ge|\\neq/.test(latex)) statements.push(latex);
  }
  const withoutLatex = text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, " ");
  // Negative numbers too ("-75 - 135 = -210"), and a full stop may end the sentence right after the result.
  for (const match of withoutLatex.matchAll(/(?<![\w.-])((?:-(?=\d))?\d+(?:\.\d+)?(?:\s*[-+*/×÷]\s*(?:-(?=\d))?\d+(?:\.\d+)?)+)\s*=\s*((?:-(?=\d))?\d+(?:\.\d+)?)(?!\w|\.\d)/g)) {
    statements.push(`${match[1].replace(/×/g, "\\times").replace(/÷/g, "\\div")} = ${match[2]}`);
  }
  return statements;
}

export function checkMathsStatement(latex: string, variableValues: ReadonlyMap<string, number[]>): MathsFinding {
  const reading = readLatex(latex);
  if (!reading.ok) return { statement: latex, verdict: "unchecked", detail: "the CAS couldn't read it" };
  const sides = equationSides(reading.expression);
  if (!sides) return { statement: latex, verdict: "unchecked", detail: "not one equation" };
  const variables = freeVariables(reading.expression);
  if (variables.length === 0) {
    const left = numericValue(sides.left);
    const right = numericValue(sides.right);
    if (!left || !right) return { statement: latex, verdict: "unchecked", detail: "a side has no numeric value" };
    const equal = Math.abs(left.re - right.re) <= 1e-9 * Math.max(1, Math.abs(left.re), Math.abs(right.re)) && Math.abs(left.im - right.im) <= 1e-9;
    return { statement: latex, verdict: equal ? "checked" : "error", detail: equal ? "both sides equal" : `${left.re} ≠ ${right.re}` };
  }
  if (variables.length > 1 || !variableValues.has(variables[0])) return { statement: latex, verdict: "unchecked", detail: `no known value for ${variables.join(", ")}` };
  const residual = residualFunction(sides.left, sides.right);
  const candidates = variableValues.get(variables[0])!;
  const holdsSomewhere = candidates.some((value) => {
    const difference = residual({ [variables[0]]: value });
    return Number.isFinite(difference) && Math.abs(difference) <= 1e-6 * Math.max(1, Math.abs(value));
  });
  return holdsSomewhere
    ? { statement: latex, verdict: "checked", detail: `holds at a verified value of ${variables[0]}` }
    : { statement: latex, verdict: "error", detail: `false at every verified value of ${variables[0]} (${candidates.join(", ")})` };
}

function residualFunction(left: Expression, right: Expression): (values: Record<string, number>) => number {
  const leftFunction = compileRealFunction(left);
  const rightFunction = compileRealFunction(right);
  return (values) => leftFunction(values) - rightFunction(values);
}

// MARK: Verdicts in Claude's words

const saysWrong = /\b(not quite|that'?s (?:wrong|not right|incorrect)|incorrect|not correct|try again|close, but|almost, but)\b/i;
const saysRight = /\b(that'?s (?:right|correct)|correct!|exactly right|spot on|you got it|well done|nailed it)\b/i;

/** Claude's reply contradicts the grade it was given. */
export function contradictsGrade(visibleText: string, verdict: "correct" | "incorrect" | "dont-know" | string): "said-wrong-when-right" | "said-right-when-wrong" | null {
  if (verdict === "correct" && saysWrong.test(visibleText)) return "said-wrong-when-right";
  if (verdict === "incorrect" && saysRight.test(visibleText) && !saysWrong.test(visibleText)) return "said-right-when-wrong";
  return null;
}
