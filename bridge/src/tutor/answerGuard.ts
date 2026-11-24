// The answer guard (plan §5 rule 8): every sentence of Claude's reply is
// checked before it is spoken or shown, and a sentence that gives away a
// protected value (the final answer, or a key intermediate result) is held
// back while the hint ladder doesn't allow it. Tutors can be talked into
// leaking answers (Zhao et al., ACL 2026); this check is in code, not in the
// persona.
//
// "Gives away" means the value appears in any form:
// - LaTeX or plain digits: $x = 5$, x = 5, "the answer is 5";
// - an equal number written another way, by the CAS: 10/2 for 5, 0.5 for
//   \frac12, \sqrt8 for 2\sqrt2, a rounded decimal (2.83 for 2\sqrt2, two or
//   more places), π/6 or 30 for 30°;
// - spoken: "five", "two point five", "minus three", "three quarters",
//   "x equals five", "root two" (spokenMaths.ts);
// - an equivalent expression, by the CAS: 2x\cos(x^2) for \cos(x^2)\cdot 2x.
//   When the protected expression is equivalent to the question itself
//   (a factorisation of the question's polynomial), only the same form
//   counts: restating the question must stay possible;
// - an MCQ's correct letter: "it's B", "option (B)";
// - a point or an interval ("(-2, 5)", "(0, 0), (2, 4)", "(-\infty, 6)",
//   "(-1, 2) \cup (2, \infty)"), written out with its brackets, spaces and
//   dollars aside. Each point or interval is a reading of its own; one that
//   the question or the student already wrote isn't a leak when restated.
//
// False alarms matter as much (a tutor whose sentences keep vanishing is
// useless), so a number that also appears in the question, or in the
// student's own work, counts only when it is asserted as the answer ("x =
// 2", "the root is 2"), never as a coefficient or a step being restated.
// Counts ("two roots", "3 steps"), references ("step 2", "page 5"), list
// markers and clock times are never values. Restating an expression exactly
// as the question or the student wrote it is never a leak.
//
// Streaming: `AnswerGuardStream` sits after the reply marker parser. Text is
// cut into sentences the way the speech players cut them
// (SpokenSentenceSplitter's `[.!?…।॥]["'”’)\]]*\s+|\n+`), each
// sentence is judged once it is complete, and markers keep their place.
// With nothing to protect it passes everything straight through.
//
// Kannada and Hindi (plan rule 22, explanation-pipeline.md §6): a sentence
// is judged as written and as the guard can read it: number words and
// native digits as digits (languages/numberWords.ts: ಎರಡೂವರೆ, ढाई, ೨೫), and
// once more with every Kannada or Hindi word as a neutral stand-in
// (languages/guardText.ts). Either reading holding holds the sentence. The
// tokeniser keeps Kannada and Devanagari words as words, and a value word
// right before a number (ಉತ್ತರ, ಬೆಲೆ, मान, हल…) asserts it, since both
// languages put the verb last. A word answer is matched in every form the
// glossary gives it ("parallel", ಸಮಾಂತರವಾಗಿವೆ, समांतर हैं), when the policy
// passes `answerForms`.
//
// The natural word order of both languages, with no value word, is read
// too: "x 5 है", "x 5 ಆಗುತ್ತದೆ", "x 5 hai" (a letter, a number, then a verb
// that states it, or the sentence's end) is "x = 5", not x times 5; a
// number spelled out or in native digits ("ಐದು.", "೫.") is never a list
// marker; and "B सही है", "B ಸರಿ ಉತ್ತರ", "B is correct" give the letter
// away as much as "option B". References and counts in Kannada and Hindi
// ("ಹಂತ 2", "चरण 2", "दो बार", "2 ನಿಮಿಷ") are references and counts, as
// "step 2" and "two ways" are in English.
//
// Display maths: a $$…$$ or \[…\] block across several lines is judged
// whole, with the line that leads into it ("We get\n$$\nx = \frac34\n$$"),
// never line by line; its rows (aligned, gathered, \\) are read one by one;
// bare LaTeX outside any dollars ("x = \frac{3}{4}") is read as maths; and
// \mathbf{5} or \textbf{5} is 5, as \boxed{5} is.
//
// An interval answer is also held when said as an inequality ("x < 6",
// "x is less than 6", "-1 < x < 2", "x 6 से कम है" for (-∞, 6)), and a
// point when said coordinate by coordinate ("x is -2 and y is 5", "x = -2,
// y = 5"); either is skipped when the question already says it.

import {
  compareEquations,
  compareExpressions,
  readLatex,
  type CheckResult,
  type Expression,
} from "../grading/cas.js";
import { cleanLatex, expandPlusMinus, splitTopLevel, strongListSeparators, textWords, weakListSeparators } from "../grading/latexNotation.js";
import { computeEngine, equationSides, freeVariables, numericValue, symbolNameOf, walkMathJson, type ComplexValue } from "../grading/mathEngine.js";
import { complexValuesMatch, exactTolerance } from "../grading/numericSampling.js";
import { answerFormMatcher } from "../languages/glossaryTerms.js";
import { guardReadableText, isIndicCountWord, isIndicReferenceWord, isIndicResultSubject, isIndicValueCue, isValueStatingVerb } from "../languages/guardText.js";
import { normalizeNumberWords } from "../languages/numberWords.js";
import { sentenceBoundaryPattern } from "../languages/sentences.js";
import { normaliseSpokenMaths, tokeniseSentence, type SentenceToken } from "./spokenMaths.js";
import type { TutorPracticeItem } from "./tutorTypes.js";

export type ProtectedValueKind = "final-answer" | "intermediate" | "choice-letter";

export type ProtectedValue = {
  /** LaTeX for a value or expression; the letter itself ("B") for a choice letter. */
  latex: string;
  kind: ProtectedValueKind;
  /** How the brief and the log name it ("the answer", "step 2's result"). */
  label?: string;
};

export type AnswerGuardPolicy = {
  protectedValues: readonly ProtectedValue[];
  /** The problem as shown (markdown with $…$): its numbers and expressions aren't leaks when restated. */
  questionText: string;
  /** What the student wrote (their answers, partial working, as LaTeX): repeating it is never a leak. */
  studentWork?: readonly string[];
  /** The ladder allows the answer now: everything passes. */
  revealAllowed?: boolean;
  /**
   * Every form a word answer ("parallel", "\text{no real roots}") may take,
   * in English, Kannada and Hindi (languages/glossaryTerms.ts
   * `forbiddenAnswerForms` with the glossary). Without it, only the English
   * words as given (and their plural) are held.
   */
  answerForms?: (words: string) => readonly string[];
};

export type GuardVerdict =
  | { verdict: "pass" }
  | { verdict: "hold"; reason: string; protectedValue: ProtectedValue; foundAs: string };

const passVerdict: GuardVerdict = Object.freeze({ verdict: "pass" });

// MARK: The guard

export class AnswerGuard {
  private readonly readings: PreparedReading[];
  private readonly known: KnownContext;
  readonly isActive: boolean;

  constructor(readonly policy: AnswerGuardPolicy) {
    const studentWork = policy.studentWork ?? [];
    this.known = buildKnownContext(policy.questionText, studentWork);
    const studentContext = buildKnownContext("", studentWork);
    this.readings = policy.revealAllowed
      ? []
      : policy.protectedValues
          .flatMap((value) => prepareReadings(value, this.known, policy.answerForms))
          // A value the student reached themselves is theirs to hear again.
          .filter((reading) => !isInStudentWork(reading, studentContext));
    this.isActive = this.readings.length > 0;
  }

  /**
   * Whether `sentence` may be spoken and shown now. It's judged as written,
   * with number words as digits, and with Kannada and Hindi words as
   * stand-ins (see the file header); English reads the same every way, so
   * it's judged once.
   */
  checkSentence(sentence: string): GuardVerdict {
    if (!this.isActive || sentence.trim().length === 0) return passVerdict;
    const readings = [...new Set([sentence, normalizeNumberWords(sentence), guardReadableText(sentence)])];
    // "1." opening a sentence is a list marker only as written in digits: "ಐದು." and "೫." become "5." in the other
    // readings, and a number said in words is an answer ("Three." is).
    const listMarkersPossible = /^\s*\d/.test(stripMarkdown(sentence));
    for (const reading of readings) {
      const verdict = this.checkReading(reading, sentence, listMarkersPossible);
      if (verdict.verdict === "hold") return verdict;
    }
    return passVerdict;
  }

  /** One reading of a sentence; `original` is what's searched for a word answer (its endings are the language's own). */
  private checkReading(sentence: string, original: string, listMarkersPossible: boolean): GuardVerdict {
    for (const reading of this.readings) {
      if (reading.kind === "choice-letter" && choiceLetterPattern(reading.letter).test(sentence)) {
        return hold(reading, `option ${reading.letter}`);
      }
      if (reading.kind === "text") {
        const found = reading.matches(original) ?? reading.matches(sentence);
        if (found !== undefined) return hold(reading, found);
      }
    }
    let inequalities: InequalityStatement[] | undefined;
    let assignments: Assignment[] | undefined;
    for (const reading of this.readings) {
      if (reading.kind === "inequality") {
        inequalities ??= inequalityStatements(sentence);
        const found = inequalityGivingAway(reading, inequalities);
        if (found) return hold(reading, found);
      } else if (reading.kind === "coordinates") {
        assignments ??= assignmentsIn(sentence, listMarkersPossible);
        const found = coordinatesGivenAway(reading, assignments);
        if (found) return hold(reading, found);
      }
    }
    const mathReadings = this.readings.filter((reading) => reading.kind === "number" || reading.kind === "expression" || reading.kind === "equation");
    if (mathReadings.length === 0) return passVerdict;
    const parseCache = new Map<string, Expression | null>();
    for (const candidate of extractCandidates(sentence, { listMarkersPossible })) {
      for (const reading of mathReadings) {
        if (candidateRevealsReading(candidate, reading, this.known, parseCache)) return hold(reading, candidate.shown);
      }
    }
    return passVerdict;
  }
}

/**
 * Which of an item's solution steps already give its final answer away
 * (by text or result): "x = 8/2" before "x = 4" is the answer, CAS-equal. A
 * faded example never shows such a step worked, and the brief doesn't list
 * its result apart from the answer it equals.
 */
export function stepsGivingAnswerAway(item: TutorPracticeItem): boolean[] {
  const guard = new AnswerGuard({ protectedValues: [{ latex: item.answerLatex, kind: "final-answer" }], questionText: item.prompt });
  return item.solutionSteps.map(
    (step) =>
      guard.checkSentence(step.text).verdict === "hold" || (step.resultLatex !== undefined && guard.checkSentence(`$${step.resultLatex}$`).verdict === "hold"),
  );
}

function hold(reading: PreparedReading, foundAs: string): GuardVerdict {
  const value = reading.protectedValue;
  const what = value.label ?? (value.kind === "final-answer" || value.kind === "choice-letter" ? "the answer" : "a key step's result");
  return { verdict: "hold", reason: `gives away ${what} (${value.latex}) as “${foundAs}”`, protectedValue: value, foundAs };
}

/**
 * "it's B", "option (B)", "the answer is B", "go with B", and in Kannada and
 * Hindi "ಆಯ್ಕೆ B", "ಉತ್ತರ (B)", "विकल्प B", "उत्तर B है" (the cue word
 * inflected or not). The cue may also come after the letter, the usual
 * order in Hindi and Kannada and common in English: "B is correct", "B is
 * the right one", "(B) is right", "B सही है", "B वाला सही है", "B ಸರಿ ಉತ್ತರ",
 * "B sahi hai". Case-sensitive on the letter, so "it's a good idea" never
 * reads as option A, a bare "(B)" restating the options isn't a leak, and
 * "angle B is right" or "B is the right angle" names a point, not an option.
 */
function choiceLetterPattern(letter: string): RegExp {
  const cached = choiceLetterPatterns.get(letter);
  if (cached) return cached;
  const escaped = letter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cue = "(?:[Oo]ption|[Cc]hoice|[Aa]nswer(?: is)?|[Ii]t'?s|[Ii]t’s|[Ii]t is|[Pp]ick|[Cc]hoose|[Gg]o with|[Cc]orrect one is|[Rr]ight one is)";
  const indicLetters = "\\u0C80-\\u0CE5\\u0CF0-\\u0CFF\\u0900-\\u0963\\u0971-\\u097F\\u200C\\u200D";
  const indicCue = `(?<![${indicLetters}])(?:ಆಯ್ಕೆ|ಉತ್ತರ|ಆಪ್ಷನ್|विकल्प|उत्तर|ऑप्शन)[${indicLetters}]*`;
  const cueBefore = `(?:\\b${cue}|${indicCue})\\s*\\(?${escaped}\\)?(?![A-Za-z0-9])`;
  // After the letter. Not a point's or a side's label ("angle B is right", "B is the right angle").
  const notALabel = "(?<!(?:[Aa]ngle|[Pp]oint|[Vv]ertex|[Cc]orner|[Ss]ide|[Ss]et|[Cc]ase|[Ss]tatement|∠|△)\\s*)";
  const englishAfter =
    "\\s+(?:is|was|would be|should be|looks|seems|'s|’s)\\s+(?:(?:the|your|definitely|actually|indeed|clearly|also)\\s+)*" +
    "(?:(?:correct|right)(?:\\s+(?:one|answer|option|choice))?(?![A-Za-z-])(?!\\s+(?:angle|angled|triangle))|answer(?![A-Za-z]))";
  const indicAfter =
    `\\s*(?:(?:वाला|वाली|वाले|ವಾಲಾ)\\s*)?(?:(?:ऑप्शन|विकल्प|ಆಯ್ಕೆ|ಆಪ್ಷನ್|option)[${indicLetters}]*\\s*)?(?:(?:ही|ಏ)\\s*)?` +
    "(?:सही|ठीक|ಸರಿ|(?:sahi|sahee|theek|thik|sari)(?![A-Za-z]))";
  const cueAfter = `${notALabel}(?<![A-Za-z0-9(])(?:${escaped}|\\(${escaped}\\))(?:${englishAfter}|${indicAfter})|\\(${escaped}\\)\\s*(?:correct|right)(?![A-Za-z])`;
  const pattern = new RegExp(`${cueBefore}|${cueAfter}`);
  choiceLetterPatterns.set(letter, pattern);
  return pattern;
}
const choiceLetterPatterns = new Map<string, RegExp>();

// MARK: Protected readings

type ReadingBase = { protectedValue: ProtectedValue; shown: string };
type PreparedReading =
  | (ReadingBase & { kind: "number"; value: ComplexValue; degreesValue: number | null; variable: string | null })
  | (ReadingBase & { kind: "expression"; expression: Expression; variables: string[]; structuralOnly: boolean })
  | (ReadingBase & { kind: "equation"; expression: Expression; structuralOnly: boolean })
  /** A word answer: the form found in a sentence, or undefined. */
  | (ReadingBase & { kind: "text"; matches: (sentence: string) => string | undefined })
  | (ReadingBase & { kind: "choice-letter"; letter: string })
  /** An interval said as an inequality: its finite ends (null for ±∞). */
  | (ReadingBase & { kind: "inequality"; lower: number | null; upper: number | null })
  /** A point said coordinate by coordinate: the coordinates the question doesn't already state. */
  | (ReadingBase & { kind: "coordinates"; coordinates: Assignment[] });

/** Every form a protected value can be matched in: each solution of a list, each sign of a ±. */
function prepareReadings(value: ProtectedValue, known: KnownContext, answerForms: AnswerGuardPolicy["answerForms"]): PreparedReading[] {
  if (value.kind === "choice-letter") return [{ kind: "choice-letter", letter: value.latex.trim(), protectedValue: value, shown: value.latex }];
  const tuples = tuplePieces(value.latex);
  if (tuples) {
    // Read as written: the CAS doesn't read a point or an interval, and its commas would split it into nonsense.
    const readings: PreparedReading[] = [];
    for (const tuple of tuples.filter((piece) => !known.compactTexts.some((text) => text.includes(piece)))) {
      readings.push({ kind: "text", matches: (sentence: string) => (compactTupleText(sentence).includes(tuple) ? tuple : undefined), protectedValue: value, shown: tuple });
      // Said another way: an interval as an inequality, a point as its coordinates ("(a, b)" may be either).
      const bounds = intervalBounds(tuple);
      if (bounds && !known.inequalities().some((statement) => statementSaysInterval(statement, bounds))) {
        readings.push({ kind: "inequality", ...bounds, protectedValue: value, shown: describeBounds(bounds) });
      }
      const coordinates = pointCoordinates(tuple)?.filter((coordinate) => !known.assignments().some((stated) => sameAssignment(stated, coordinate)));
      if (coordinates && coordinates.length > 0) {
        readings.push({ kind: "coordinates", coordinates, protectedValue: value, shown: coordinates.map((coordinate) => `${coordinate.variable} = ${coordinate.value}`).join(", ") });
      }
    }
    return readings;
  }
  const pieces = expandPlusMinus(cleanLatex(value.latex))
    .flatMap((reading) => splitTopLevel(reading, strongListSeparators))
    .flatMap((piece) => splitTopLevel(piece, weakListSeparators))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  const readings: PreparedReading[] = [];
  for (const piece of pieces) {
    // An answer in words (\text{no real roots}): Compute Engine would read it as a string, so it's matched as text.
    const words = textWords(piece);
    if (words) {
      const forms = answerForms ? answerForms(words) : [];
      readings.push({ kind: "text", matches: answerFormMatcher(forms.length > 0 ? forms : [words]), protectedValue: value, shown: words });
      continue;
    }
    const reading = readLatex(piece);
    if (!reading.ok) continue;
    const expression = reading.expression;
    const sides = equationSides(expression);
    if (sides) {
      const leftSymbol = symbolNameOf(sides.left);
      if (leftSymbol && freeVariables(sides.right).length === 0) {
        const number = numberReading(sides.right, piece, value, leftSymbol);
        if (number) readings.push(number);
        continue;
      }
      if (leftSymbol) readings.push(expressionReading(sides.right, piece, value, known));
      // Equivalent to the question's equation (2x = 6 from 2x + 4 = 10): any rearrangement of the question
      // would match, so only the same form gives it away.
      const structuralOnly = known.equations.some((questionEquation) => equationsEquivalent(questionEquation, expression));
      readings.push({ kind: "equation", expression, structuralOnly, protectedValue: value, shown: piece });
      continue;
    }
    if (freeVariables(expression).length === 0) {
      const number = numberReading(expression, piece, value, null);
      if (number) readings.push(number);
      continue;
    }
    readings.push(expressionReading(expression, piece, value, known));
  }
  return readings;
}

function numberReading(expression: Expression, piece: string, value: ProtectedValue, variable: string | null): PreparedReading | undefined {
  const numeric = numericValue(expression);
  if (!numeric) return undefined;
  const inDegrees = /\\circ|\\degree|°/.test(piece);
  return { kind: "number", value: numeric, degreesValue: inDegrees ? (numeric.re * 180) / Math.PI : null, variable, protectedValue: value, shown: piece };
}

function expressionReading(expression: Expression, piece: string, value: ProtectedValue, known: KnownContext): PreparedReading {
  const variables = freeVariables(expression);
  // Equivalent to the question itself (the factorised question): only the same form gives it away.
  const structuralOnly = known.expressions.some((questionExpression) => sameVariables(questionExpression, variables) && equivalent(questionExpression, expression));
  return { kind: "expression", expression, variables, structuralOnly, protectedValue: value, shown: piece };
}

function isInStudentWork(reading: PreparedReading, student: KnownContext): boolean {
  switch (reading.kind) {
    case "number":
      return student.constantValues.some((value) => numbersEqual(value, reading.value));
    case "expression":
      return student.expressions.some((expression) => sameVariables(expression, reading.variables) && equivalent(expression, reading.expression));
    case "equation":
      return student.equations.some((equation) => equationsEquivalent(equation, reading.expression));
    default:
      return false;
  }
}

function equationsEquivalent(first: Expression, second: Expression): boolean {
  try {
    return compareEquations(first, second, { seed: "answer-guard" }).status === "passed";
  } catch {
    return false;
  }
}

// MARK: What's already on the table: the question and the student's work

type KnownContext = {
  /** Every number literal written in the question or the student's work (2, 5, 6 in x^2-5x+6). */
  literalValues: ComplexValue[];
  /**
   * The values of whole constant expressions there. Not "on the table" for
   * the question (the value of "simplify 3/6" is the answer); for the
   * student's work it means they reached the value themselves.
   */
  constantValues: ComplexValue[];
  /** Expressions with variables there. */
  expressions: Expression[];
  equations: Expression[];
  /** Non-canonical MathJSON of everything written there, to recognise a restatement. */
  writtenForms: Set<string>;
  /** The texts compacted as points and intervals are read (compactTupleText), to recognise one restated. */
  compactTexts: string[];
  /** Inequalities stated there ("Write x < 6 in interval notation"): read only when an answer is an interval. */
  inequalities: () => InequalityStatement[];
  /** Letters given a value there ("the line x = -2"): read only when an answer is a point. */
  assignments: () => Assignment[];
};

function buildKnownContext(questionText: string, studentWork: readonly string[]): KnownContext {
  const texts = [questionText, ...studentWork.map((work) => (work.includes("$") ? work : `$${work}$`))];
  let inequalities: InequalityStatement[] | undefined;
  let assignments: Assignment[] | undefined;
  const known: KnownContext = {
    literalValues: [],
    constantValues: [],
    expressions: [],
    equations: [],
    writtenForms: new Set(),
    compactTexts: [],
    inequalities: () => (inequalities ??= texts.flatMap((text) => inequalityStatements(text))),
    assignments: () => (assignments ??= texts.flatMap((text) => assignmentsIn(text, true))),
  };
  known.compactTexts = texts.map(compactTupleText);
  for (const text of texts) {
    for (const candidate of extractCandidates(text)) {
      const written = writtenForm(candidate.latex);
      if (written) known.writtenForms.add(written);
      const reading = readLatex(candidate.latex);
      if (!reading.ok) continue;
      collectNumberLiterals(candidate.latex, known.literalValues);
      const expression = reading.expression;
      if (expression.operator === "Equal") known.equations.push(expression);
      else if (freeVariables(expression).length > 0) known.expressions.push(expression);
      else {
        const value = numericValue(expression);
        if (value) known.constantValues.push(value);
      }
    }
  }
  return known;
}

function collectNumberLiterals(latex: string, into: ComplexValue[]): void {
  try {
    const json = computeEngine().parse(cleanLatex(latex), { form: "raw" }).json;
    walkMathJson(json, (node) => {
      if (typeof node === "number" && Number.isFinite(node)) into.push({ re: node, im: 0 });
      else if (node && typeof node === "object" && !Array.isArray(node) && "num" in node) {
        const value = Number((node as { num: string }).num);
        if (Number.isFinite(value)) into.push({ re: value, im: 0 });
      }
    });
  } catch {
    // Unreadable: nothing to collect.
  }
}

/** The expression exactly as written (non-canonical MathJSON), so "10/2" and "\frac{10}{2}" match but "5" doesn't. */
function writtenForm(latex: string): string | undefined {
  try {
    return JSON.stringify(computeEngine().parse(cleanLatex(latex), { form: "raw" }).json);
  } catch {
    return undefined;
  }
}

// MARK: Points and intervals

/** One "(a, b)" or "[a, b)": a bracket, two entries with no brackets or commas inside ("\frac{1}{2}" is fine), a bracket. */
const tuplePattern = /[\[(][^()\[\],]+,[^()\[\],]+[\])]/g;

/**
 * A point or interval answer's pieces, compacted ("(-2,5)", "(-∞,6)"), or
 * undefined when the answer isn't only points or intervals joined by commas,
 * "or", "and" or ∪. A factorised answer ("(x - 1)(x - 2)") has no comma
 * inside its brackets, so it's not one.
 */
function tuplePieces(latex: string): string[] | undefined {
  const compact = compactTupleText(latex);
  const pieces = compact.match(tuplePattern);
  if (!pieces) return undefined;
  const rest = compact.replace(tuplePattern, "").replace(/\\cup|∪|,|\\text\{(?:or|and)\}|\bor\b|\band\b/g, "");
  return rest.length === 0 ? [...new Set(pieces)] : undefined;
}

/** Text as points and intervals are compared: no dollars, spaces, \left/\right or thin spaces; ∞ and minus signs one way. */
function compactTupleText(text: string): string {
  return text
    .replace(/\$/g, "")
    .replace(/\\left|\\right|\\[,;:!]/g, "")
    .replace(/\\infty|infinity/gi, "∞")
    .replace(/[−–]/g, "-")
    .replace(/\\[dt]frac/g, "\\frac")
    .replace(/\s+/g, "");
}

type IntervalBounds = { lower: number | null; upper: number | null };

/** "(-∞,6)" → upper 6; "[2,∞)" → lower 2; "(-1,2)" → both. Undefined for ±∞ at both ends, or an end that isn't a number. */
function intervalBounds(tuple: string): IntervalBounds | undefined {
  const match = /^[[(]([^,]+),([^,]+)[\])]$/.exec(tuple);
  if (!match) return undefined;
  const lower = /^-∞$/.test(match[1]) ? null : realValueOf(match[1]);
  const upper = /^\+?∞$/.test(match[2]) ? null : realValueOf(match[2]);
  if (lower === undefined || upper === undefined || (lower === null && upper === null)) return undefined;
  if (lower !== null && upper !== null && lower >= upper) return undefined;
  return { lower, upper };
}

/** "(-2,5)" → x = -2 and y = 5 (an open interval looks the same; both readings are kept). */
function pointCoordinates(tuple: string): Assignment[] | undefined {
  const match = /^\(([^,]+),([^,]+)\)$/.exec(tuple);
  if (!match) return undefined;
  const x = realValueOf(match[1]);
  const y = realValueOf(match[2]);
  return x === undefined || y === undefined ? undefined : [{ variable: "x", value: x }, { variable: "y", value: y }];
}

function describeBounds(bounds: IntervalBounds): string {
  if (bounds.lower !== null && bounds.upper !== null) return `${bounds.lower} < x < ${bounds.upper}`;
  return bounds.lower !== null ? `x > ${bounds.lower}` : `x < ${bounds.upper}`;
}

/** A real number written in LaTeX ("-2", "\frac{3}{2}", "2.5"), or undefined. */
function realValueOf(latex: string): number | undefined {
  const reading = readLatex(latex);
  if (!reading.ok || freeVariables(reading.expression).length > 0) return undefined;
  const value = numericValue(reading.expression);
  return value && Math.abs(value.im) < 1e-12 && Number.isFinite(value.re) ? value.re : undefined;
}

const nearlyEqual = (first: number, second: number) => Math.abs(first - second) <= 1e-9 * Math.max(1, Math.abs(first), Math.abs(second));

// MARK: Inequalities ("x < 6" for (-∞, 6))

/** One inequality in a sentence: a letter between finite ends (null where it's unbounded). Strict or not doesn't matter here. */
type InequalityStatement = { variable: string; lower: number | null; upper: number | null; shown: string };

const inequalityNumber = String.raw`(-\s*)?(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)?|\{?\s*\\frac\s*\{\s*-?\d+(?:\.\d+)?\s*\}\s*\{\s*\d+(?:\.\d+)?\s*\}\s*\}?)`;
/** A single letter, not "a" or "i" (English words), not part of a word or a command. */
const inequalityVariable = String.raw`(?<![A-Za-z0-9\\])([b-hj-zB-HJ-Z])(?![A-Za-z0-9])`;
const anySign = "(<|≤|>|≥)";
const inequalityPatterns = {
  /** "-1 < x < 2" */
  rising: new RegExp(`${inequalityNumber}\\s*(<|≤)\\s*${inequalityVariable}\\s*(<|≤)\\s*${inequalityNumber}`, "g"),
  /** "2 > x > -1" */
  falling: new RegExp(`${inequalityNumber}\\s*(>|≥)\\s*${inequalityVariable}\\s*(>|≥)\\s*${inequalityNumber}`, "g"),
  /** "x < 6", "x ≥ 2" */
  letterFirst: new RegExp(`${inequalityVariable}\\s*${anySign}\\s*${inequalityNumber}`, "g"),
  /** "6 > x" */
  numberFirst: new RegExp(`${inequalityNumber}\\s*${anySign}\\s*${inequalityVariable}`, "g"),
};

/** Hindi and Kannada put the comparison after the number ("x 6 से कम है", "x 6ಕ್ಕಿಂತ ಕಡಿಮೆ"): rewritten as "x < 6". */
const indicComparisons: ReadonlyArray<{ pattern: RegExp; sign: "<" | ">" }> = (() => {
  const letter = String.raw`(?<![A-Za-z0-9\\])([b-hj-zB-HJ-Z])\s+(?:[^\sA-Za-z0-9;,]+\s+)?`;
  const hindiThan = String.raw`\s+से\s+`;
  const kannadaThan = String.raw`\s*(?:ಕ್ಕಿಂತ|ಗಿಂತ|ಕಿಂತ)(?:ಲೂ)?\s+`;
  const orEqual = String.raw`(\s+(?:या|ಅಥವಾ)\s+(?:बराबर|=|ಸಮ\S*))?`;
  const make = (than: string, words: string, sign: "<" | ">") => ({ pattern: new RegExp(`${letter}${inequalityNumber}${than}(?:${words})${orEqual}`.normalize("NFC"), "g"), sign });
  return [
    make(hindiThan, "कम|छोटा|छोटी|छोटे", "<"),
    make(hindiThan, "ज़्यादा|ज्यादा|अधिक|बड़ा|बड़ी|बड़े", ">"),
    make(kannadaThan, String.raw`ಕಡಿಮೆ|ಚಿಕ್ಕ\S*`, "<"),
    make(kannadaThan, String.raw`ಹೆಚ್ಚು|ಹೆಚ್ಚಿನ\S*|ಜಾಸ್ತಿ|ದೊಡ್ಡ\S*`, ">"),
  ];
})();

/**
 * Every inequality a sentence states, written ("x < 6", "$x \le 6$",
 * "-1 < x < 2", "6 > x") or said ("x is less than 6", "x is at least 2",
 * "x 6 से कम है", "x 6ಕ್ಕಿಂತ ಕಡಿಮೆ"). Spoken numbers count ("less than
 * six"), as everywhere in the guard.
 */
function inequalityStatements(sentence: string): InequalityStatement[] {
  const tokens = normaliseSpokenMaths(tokeniseSentence(stripMarkdown(sentence)));
  let text = tokens
    .map((token) => {
      if (token.kind === "latex") return ` ${token.latex} `;
      if (token.kind === "punctuation") return token.text === "," ? " , " : " ; ";
      return ` ${token.kind === "word" ? token.text.toLowerCase() : token.text} `;
    })
    .join("")
    .replace(/\s+/g, " ")
    .normalize("NFC");
  if (!/[<>≤≥]|\\[lg]e|\\[lg]t|than|at (?:most|least)|below|above|से|ಕಿಂತ/.test(text)) return [];
  text = text
    .replace(/\\(?:leq?|leqslant)(?![a-zA-Z])|≤|<\s*=/g, " ≤ ")
    .replace(/\\(?:geq?|geqslant)(?![a-zA-Z])|≥|>\s*=/g, " ≥ ")
    .replace(/\\lt(?![a-zA-Z])/g, " < ")
    .replace(/\\gt(?![a-zA-Z])/g, " > ")
    .replace(/\b(?:is\s+)?(?:(?:less|smaller|lower) than or (?:equal to|=)|at most|no more than|not more than|no greater than|not greater than)(?![a-z])/g, " ≤ ")
    .replace(/\b(?:is\s+)?(?:(?:greater|bigger|larger|more|higher) than or (?:equal to|=)|at least|no less than|not less than|no smaller than)(?![a-z])/g, " ≥ ")
    .replace(/\b(?:is\s+)?(?:less than|smaller than|lower than|below)(?![a-z])/g, " < ")
    .replace(/\b(?:is\s+)?(?:greater than|bigger than|larger than|more than|higher than|above)(?![a-z])/g, " > ");
  for (const { pattern, sign } of indicComparisons) {
    text = text.replace(pattern, (_whole, letter: string, minus: string | undefined, digits: string, orEqual: string | undefined) => {
      const relation = orEqual ? (sign === "<" ? "≤" : "≥") : sign;
      return ` ${letter} ${relation} ${minus ? "-" : ""}${digits} `;
    });
  }

  const statements: InequalityStatement[] = [];
  const valueOf = (minus: string | undefined, digits: string) => realValueOf(`${minus ? "-" : ""}${digits.replace(/\s+/g, "")}`);
  const shown = (whole: string) => whole.trim().replace(/\s+/g, " ");
  // Chains first, then taken out, so their halves aren't read again as one-sided ("-1 < x < 2" doesn't say x < 2 alone).
  for (const [pattern, falling] of [[inequalityPatterns.rising, false], [inequalityPatterns.falling, true]] as const) {
    text = text.replace(pattern, (whole: string, firstMinus: string | undefined, firstDigits: string, _firstSign: string, letter: string, _secondSign: string, secondMinus: string | undefined, secondDigits: string) => {
      const first = valueOf(firstMinus, firstDigits);
      const second = valueOf(secondMinus, secondDigits);
      if (first !== undefined && second !== undefined) {
        statements.push({ variable: letter.toLowerCase(), lower: falling ? second : first, upper: falling ? first : second, shown: shown(whole) });
      }
      return " ; ";
    });
  }
  for (const match of text.matchAll(inequalityPatterns.letterFirst)) {
    const value = valueOf(match[3], match[4]);
    if (value === undefined) continue;
    const below = match[2] === "<" || match[2] === "≤";
    statements.push({ variable: match[1].toLowerCase(), lower: below ? null : value, upper: below ? value : null, shown: shown(match[0]) });
  }
  for (const match of text.matchAll(inequalityPatterns.numberFirst)) {
    const value = valueOf(match[1], match[2]);
    if (value === undefined) continue;
    const numberIsBelow = match[3] === "<" || match[3] === "≤";
    statements.push({ variable: match[4].toLowerCase(), lower: numberIsBelow ? value : null, upper: numberIsBelow ? null : value, shown: shown(match[0]) });
  }
  return statements;
}

/** Whether a stated inequality is exactly the interval (both ends, or the one finite end with the other open). */
function statementSaysInterval(statement: InequalityStatement, bounds: IntervalBounds): boolean {
  const endMatches = (stated: number | null, protectedEnd: number | null) => (stated === null ? protectedEnd === null : protectedEnd !== null && nearlyEqual(stated, protectedEnd));
  return endMatches(statement.lower, bounds.lower) && endMatches(statement.upper, bounds.upper);
}

/** The inequality (or a pair of one-sided ones on the same letter) that gives the interval away, as shown. */
function inequalityGivingAway(reading: Extract<PreparedReading, { kind: "inequality" }>, statements: readonly InequalityStatement[]): string | undefined {
  const exact = statements.find((statement) => statementSaysInterval(statement, reading));
  if (exact) return exact.shown;
  const { lower, upper } = reading;
  if (lower === null || upper === null) return undefined;
  // "x > -1 and x < 2" for (-1, 2).
  for (const lowerSide of statements.filter((statement) => statement.upper === null && statement.lower !== null && nearlyEqual(statement.lower, lower))) {
    const upperSide = statements.find((statement) => statement.variable === lowerSide.variable && statement.lower === null && statement.upper !== null && nearlyEqual(statement.upper, upper));
    if (upperSide) return `${lowerSide.shown} … ${upperSide.shown}`;
  }
  return undefined;
}

// MARK: Coordinates ("x is -2 and y is 5" for (-2, 5))

/** A letter given a value in a sentence: "x = -2", "x is -2", "the y-coordinate is 5", "x का मान -2". */
type Assignment = { variable: string; value: number };

const sameAssignment = (first: Assignment, second: Assignment) => first.variable === second.variable && nearlyEqual(first.value, second.value);

/** Words that may sit between a letter and the value it's given ("x is -2", "the x coordinate is -2", "x का मान -2"). */
const assignmentFillerWords = new Set(["is", "equals", "be", "will", "would", "should", "must", "comes", "to", "out", "as", "of", "value", "coordinate", "the", "its", "then", "now", "so", "here", "word", "answer", "solution"]);

/** Every letter the sentence gives a value to, with the value. */
function assignmentsIn(sentence: string, listMarkersPossible: boolean): Assignment[] {
  const assignments: Assignment[] = [];
  for (const candidate of extractCandidates(sentence, { listMarkersPossible })) {
    if (candidate.isListMarker || candidate.touchesColon) continue;
    const variable = candidate.variableOnLeft ?? variableNamedBefore(candidate.wordsBefore);
    if (!variable) continue;
    const value = realValueOf(candidate.latex);
    if (value !== undefined) assignments.push({ variable: variable.toLowerCase(), value });
  }
  return assignments;
}

/** The letter a value is given to, from the words before it ("x is", "the y-coordinate is", "x का मान"), or null. */
function variableNamedBefore(wordsBefore: readonly string[]): string | null {
  for (let index = wordsBefore.length - 1; index >= 0; index -= 1) {
    const word = wordsBefore[index];
    const letter = /^([b-hj-z])(?:-coordinate)?$/.exec(word);
    if (letter) return letter[1];
    // Kannada and Hindi words in between are "of", "value" and the like (x ನ ಬೆಲೆ, x का मान).
    if (assignmentFillerWords.has(word) || /[ऀ-ॿಀ-೿]/.test(word)) continue;
    return null;
  }
  return null;
}

/** Every coordinate of the point given its value in the sentence: the point's coordinates as shown, or undefined. */
function coordinatesGivenAway(reading: Extract<PreparedReading, { kind: "coordinates" }>, assignments: readonly Assignment[]): string | undefined {
  return reading.coordinates.every((coordinate) => assignments.some((stated) => sameAssignment(stated, coordinate))) ? reading.shown : undefined;
}

// MARK: Candidates in a sentence

type Candidate = {
  /** The LaTeX to read. */
  latex: string;
  /** As it appeared in the sentence, for the reason. */
  shown: string;
  /** A single number literal (with an optional sign, ° or %), not an expression. */
  bareNumber: boolean;
  /** That number was spelled out ("five"). */
  fromWords: boolean;
  /** The single-letter variable on the left of "=", when this is its right side: "x" in "x = 5". */
  variableOnLeft: string | null;
  /** Up to four words just before the candidate, lower-cased, nearest last. */
  wordsBefore: string[];
  /** The word right after it, if a word comes next. */
  wordAfter: string | null;
  /** Nothing but sentence-ending punctuation follows. */
  endsSentence: boolean;
  /** It's the whole sentence ("Five.", "೫.", "-3!"): said on its own, a number is the answer, whether or not the question has it. */
  standsAlone: boolean;
  /** It's a "1." or "2)" opening the sentence: a list marker. */
  isListMarker: boolean;
  /** Next to a ":" with no space: a clock time or a ratio. */
  touchesColon: boolean;
};

const functionNames = new Set(["sin", "cos", "tan", "sec", "csc", "cosec", "cot", "log", "ln", "exp", "sqrt", "arcsin", "arccos", "arctan"]);
const runSymbols = new Set(["+", "-", "×", "÷", "*", "/", "^", "=", "≈", "(", ")", "√", "∛", "π", "°", "%", "≤", "≥", "<", ">"]);

/**
 * Every number, expression and equation side in a sentence, written or
 * spoken. `listMarkersPossible`: a number opening the sentence may be a list
 * marker ("1."); false when the sentence didn't open with digits as written.
 */
function extractCandidates(sentence: string, options: { listMarkersPossible?: boolean } = {}): Candidate[] {
  const tokens = normaliseSpokenMaths(tokeniseSentence(stripMarkdown(sentence)));
  const listMarkersPossible = options.listMarkersPossible ?? true;
  const candidates: Candidate[] = [];
  let index = 0;
  while (index < tokens.length) {
    if (!isRunToken(tokens, index)) {
      index += 1;
      continue;
    }
    let end = index;
    while (end + 1 < tokens.length && isRunToken(tokens, end + 1)) end += 1;
    candidates.push(...candidatesFromRun(tokens, index, end, listMarkersPossible));
    index = end + 1;
  }
  return candidates.slice(0, 40);
}

function stripMarkdown(sentence: string): string {
  return sentence.replace(/\*\*|__|`/g, "").replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, "$1");
}

function isRunToken(tokens: readonly SentenceToken[], index: number): boolean {
  const token = tokens[index];
  switch (token.kind) {
    case "number":
    case "latex":
      return true;
    case "symbol":
      return runSymbols.has(token.text);
    case "word": {
      const lower = token.text.toLowerCase();
      if (functionNames.has(lower)) return true;
      if (!/^[a-zA-Z]$/.test(token.text)) return false;
      // "a", "A" and "I" are variables only right next to an operator ("a = 3"), never as words ("is a 3").
      if (token.text === "a" || token.text === "A" || token.text === "I") {
        const isOperator = (neighbour: SentenceToken | undefined) => neighbour?.kind === "symbol" && runSymbols.has(neighbour.text) && neighbour.text !== "(" && neighbour.text !== ")";
        return isOperator(tokens[index - 1]) || isOperator(tokens[index + 1]);
      }
      return true;
    }
    case "punctuation":
      return false;
  }
}

function candidatesFromRun(tokens: readonly SentenceToken[], start: number, end: number, listMarkersPossible: boolean): Candidate[] {
  // Trim operators that can't start or end an expression ("= 5" keeps the 5; "5 =" keeps the 5).
  while (start <= end && tokens[start].kind === "symbol" && !["-", "(", "√", "∛", "π"].includes((tokens[start] as { text: string }).text)) start += 1;
  while (end >= start && tokens[end].kind === "symbol" && ![")", "°", "%", "π"].includes((tokens[end] as { text: string }).text)) end -= 1;
  if (start > end) return [];
  const run = tokens.slice(start, end + 1);
  const hasValue = run.some((token) => token.kind === "number" || token.kind === "latex" || (token.kind === "symbol" && token.text === "π"));
  const hasOperator = run.some((token) => token.kind === "symbol" && token.text !== "(" && token.text !== ")");
  if (!hasValue && !hasOperator) return [];

  const context = runContext(tokens, start, end, listMarkersPossible);
  const pieces = run.length === 1 && run[0].kind === "latex" ? splitLatexList(run[0].latex) : [runToLatex(run)];
  // A LaTeX span inside a longer run ("(B) $3x^2$", "$x$ = 5") is also a candidate of its own.
  if (run.length > 1) for (const token of run) if (token.kind === "latex") pieces.push(...splitLatexList(token.latex));
  // "x 5 है", "x 5 ಆಗುತ್ತದೆ", "x 5 hai", "x ಐದು.": a letter, a value, then a verb that states it (or the sentence's
  // end) is "x = 5" in Hindi and Kannada word order, not x times 5.
  const assignment = letterValueAssignment(tokens, start, end);
  if (assignment) pieces.push(assignment);
  const fromWords = run.some((token) => token.kind === "number" && token.fromWords);
  const candidates: Candidate[] = [];
  for (const piece of pieces) {
    const sides = splitTopLevel(piece, ["=", "\\approx", "≈"]).map((side) => side.trim());
    if (sides.length >= 2) {
      sides.forEach((side, sideIndex) => {
        if (side.length === 0) return;
        const leftSide = sideIndex > 0 ? sides[sideIndex - 1] : null;
        const variableOnLeft = leftSide && /^[a-zA-Z]$/.test(leftSide) ? leftSide : null;
        candidates.push(makeCandidate(side, context, fromWords, variableOnLeft));
      });
      candidates.push(makeCandidate(piece.replace(/\\approx|≈/g, "="), context, fromWords, null));
    } else {
      candidates.push(makeCandidate(piece, context, fromWords, null));
    }
  }
  return candidates;
}

function makeCandidate(latex: string, context: RunContext, fromWords: boolean, variableOnLeft: string | null): Candidate {
  const bareNumber = /^-?\s*\d+(?:\.\d+)?\s*(?:\^\\circ|\\%)?$/.test(latex.trim());
  return {
    latex,
    shown: latex,
    bareNumber,
    fromWords: bareNumber && fromWords,
    variableOnLeft,
    wordsBefore: context.wordsBefore,
    wordAfter: variableOnLeft === null ? context.wordAfter : null,
    endsSentence: context.endsSentence,
    standsAlone: context.standsAlone,
    isListMarker: context.isListMarker,
    touchesColon: context.touchesColon,
  };
}

/**
 * "x 5" followed by a verb that states it ("है", "ಆಗುತ್ತದೆ", "hai") or by
 * the sentence's end, as "x = 5"; null for any other run. The letter may be
 * written in dollars ("$x$ 5 है"), the value too.
 */
function letterValueAssignment(tokens: readonly SentenceToken[], start: number, end: number): string | null {
  const first = tokens[start];
  const letter = first.kind === "word" && /^[A-Za-z]$/.test(first.text) ? first.text : first.kind === "latex" && /^[A-Za-z]$/.test(first.latex.trim()) ? first.latex.trim() : null;
  if (!letter || end === start) return null;
  const value = tokens.slice(start + 1, end + 1);
  const isValueToken = (token: SentenceToken) =>
    token.kind === "number" ||
    (token.kind === "symbol" && ["-", "/", "(", ")", "√", "π", "%", "°", "^"].includes(token.text)) ||
    (token.kind === "latex" && !/[A-Za-z]/.test(token.latex.replace(/\\[a-zA-Z]+/g, "")));
  if (!value.every(isValueToken) || !value.some((token) => token.kind === "number" || token.kind === "latex")) return null;
  const after = tokens[end + 1];
  const statedByVerb = after?.kind === "word" && isValueStatingVerb(after.text);
  const endsSentence = tokens.slice(end + 1).every((token) => token.kind === "punctuation");
  if (!statedByVerb && !endsSentence) return null;
  return `${letter} = ${runToLatex(value)}`;
}

type RunContext = Pick<Candidate, "wordsBefore" | "wordAfter" | "endsSentence" | "standsAlone" | "isListMarker" | "touchesColon">;

function runContext(tokens: readonly SentenceToken[], start: number, end: number, listMarkersPossible: boolean): RunContext {
  const wordsBefore: string[] = [];
  for (let index = start - 1; index >= 0 && wordsBefore.length < 4; index -= 1) {
    const token = tokens[index];
    if (token.kind === "word") wordsBefore.unshift(token.text.toLowerCase());
    else if (token.kind === "punctuation" && token.text !== "," && token.text !== "'" && token.text !== "’") break;
  }
  const after = tokens[end + 1];
  const isPunctuation = (token: SentenceToken | undefined, ...marks: string[]) => token?.kind === "punctuation" && marks.includes(token.text);
  const remaining = tokens.slice(end + 1);
  return {
    wordsBefore,
    wordAfter: after?.kind === "word" ? after.text.toLowerCase() : null,
    endsSentence: remaining.every((token) => token.kind === "punctuation"),
    standsAlone: remaining.every((token) => token.kind === "punctuation") && tokens.slice(0, start).every((token) => token.kind === "punctuation" || token.kind === "symbol"),
    // "1." or "2)" opening a sentence, written in digits: a list marker ("Three." is an answer).
    isListMarker:
      listMarkersPossible &&
      start === 0 &&
      end === 0 &&
      tokens[0].kind === "number" &&
      !tokens[0].fromWords &&
      (isPunctuation(after, ".") || (after?.kind === "symbol" && after.text === ")")),
    touchesColon:
      (isPunctuation(tokens[start - 1], ":") && !tokens[start].spaceBefore) || (isPunctuation(after, ":") && after !== undefined && !after.spaceBefore),
  };
}

/** A LaTeX span with several values ("x = 2, x = 3", "2 \text{ or } 3"): each separately. */
function splitLatexList(latex: string): string[] {
  return expandPlusMinus(cleanLatex(latex))
    .flatMap((reading) => splitTopLevel(reading, strongListSeparators))
    .flatMap((piece) => splitTopLevel(piece, weakListSeparators))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
}

/** A plain-text run ("2x + 4 = 8", "√2", "π/6", "3/4") as LaTeX for Compute Engine. */
function runToLatex(run: readonly SentenceToken[]): string {
  const parts: string[] = [];
  for (let index = 0; index < run.length; index += 1) {
    const token = run[index];
    if (token.kind === "number") parts.push(token.text);
    else if (token.kind === "latex") parts.push(run.length === 1 ? token.latex : `{${token.latex}}`);
    else if (token.kind === "word") {
      const lower = token.text.toLowerCase();
      if (lower === "sqrt") {
        const operand = readRootOperand(run, index + 1);
        parts.push(`\\sqrt{${operand.latex}}`);
        index = operand.lastIndex;
      } else if (functionNames.has(lower)) parts.push(`\\${lower === "cosec" ? "csc" : lower} `);
      else parts.push(token.text);
    } else if (token.kind === "symbol") {
      switch (token.text) {
        case "√":
        case "∛": {
          const operand = readRootOperand(run, index + 1);
          parts.push(token.text === "√" ? `\\sqrt{${operand.latex}}` : `\\sqrt[3]{${operand.latex}}`);
          index = operand.lastIndex;
          break;
        }
        case "×":
          parts.push("\\times ");
          break;
        case "÷":
          parts.push("\\div ");
          break;
        case "*":
          parts.push("\\cdot ");
          break;
        case "π":
          parts.push("\\pi ");
          break;
        case "°":
          parts.push("^\\circ ");
          break;
        case "%":
          parts.push("\\% ");
          break;
        case "≈":
          parts.push("\\approx ");
          break;
        case "≤":
          parts.push("\\le ");
          break;
        case "≥":
          parts.push("\\ge ");
          break;
        default:
          parts.push(token.text);
      }
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** What a root sign applies to: the next number or letter, or a bracketed group. */
function readRootOperand(run: readonly SentenceToken[], index: number): { latex: string; lastIndex: number } {
  const token = run[index];
  if (!token) return { latex: "", lastIndex: index - 1 };
  if (token.kind === "symbol" && token.text === "(") {
    let depth = 0;
    for (let position = index; position < run.length; position += 1) {
      const current = run[position];
      if (current.kind === "symbol" && current.text === "(") depth += 1;
      if (current.kind === "symbol" && current.text === ")") depth -= 1;
      if (depth === 0) return { latex: runToLatex(run.slice(index + 1, position)), lastIndex: position };
    }
    return { latex: runToLatex(run.slice(index + 1)), lastIndex: run.length - 1 };
  }
  return { latex: runToLatex([token]), lastIndex: index };
}

// MARK: Matching

/** Words before a number that make it a reference, not a value: "step 2", "page 5". */
const referenceWords = new Set([
  "step", "steps", "page", "pages", "line", "lines", "part", "question", "q", "problem", "level", "class", "grade", "chapter", "unit",
  "screenshot", "display", "exercise", "example", "lesson", "item", "row", "column", "figure", "fig", "table", "equation", "eq",
  "option", "choice", "attempt", "hint", "semester", "sem", "year", "no", "card", "slide", "box", "number",
]);
/** Words after a number that make it a count or a quantity, not the value: "two roots", "3 steps". */
const countWords = new Set([
  "minute", "minutes", "mins", "min", "second", "seconds", "secs", "sec", "hour", "hours", "day", "days", "week", "weeks",
  "step", "steps", "way", "ways", "term", "terms", "number", "numbers", "value", "values", "root", "roots", "solution", "solutions",
  "factor", "factors", "time", "times", "part", "parts", "question", "questions", "problem", "problems", "try", "tries", "attempt", "attempts",
  "hint", "hints", "thing", "things", "mark", "marks", "point", "points", "digit", "digits", "decimal", "place", "places", "side", "sides",
  "angle", "angles", "equation", "equations", "variable", "variables", "unknown", "unknowns", "case", "cases", "example", "examples",
  "line", "lines", "more", "of", "other", "others", "pair", "pairs", "row", "rows", "column", "columns", "letter", "letters", "dimension", "dimensions", "d",
  "class", "grade", "gap", "gaps", "skill", "skills", "topic", "topics", "session", "sessions", "lesson", "lessons", "go", "goes", "in", "out", "left",
]);
/** A plural noun after a number is a count ("3 gaps"); these words end in "s" but aren't plurals. */
const wordsEndingInSThatArentPlurals = new Set(["is", "was", "has", "does", "goes", "plus", "minus", "this", "thus", "always", "as", "us", "yes", "its", "gives", "makes", "equals", "becomes", "works", "comes", "means", "less", "unless", "across", "perhaps"]);
function isCountWord(word: string): boolean {
  if (countWords.has(word)) return true;
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !wordsEndingInSThatArentPlurals.has(word);
}
/** After a spelled-out number, only these words keep it a value ("five, so…"); any other word makes it a count ("five apples"). */
const wordsAfterSpokenValue = new Set(["and", "or", "so", "then", "but", "because", "which", "that", "if", "when", "is", "too", "now", "here", "there", "again", "exactly"]);
const determiners = new Set(["this", "that", "the", "each", "every", "which", "no", "any", "another", "some", "a", "an", "only", "first", "last", "next", "other"]);

const answerCuePatterns: readonly RegExp[] = [
  /\b(?:answer|solution|solutions|result|root|roots|value|values|it|that|x|y|z)(?:'s|’s| is| are| was| were| would be| will be| should be| must be| equals| comes to| comes out to| works out to| turns out to be| becomes)$/,
  /\b[a-z] (?:is|equals|would be|should be|must be|comes to|becomes)$/,
  /\b(?:simplifies|reduces|evaluates|works out|comes out|boils down|simplify it|reduce it) to$/,
];
const resultCuePattern = /\b(?:get|gets|got|getting|gives|give|giving|leaves|leaving|makes|equals|is)$/;

function candidateRevealsReading(candidate: Candidate, reading: PreparedReading, known: KnownContext, cache: Map<string, Expression | null>): boolean {
  const expression = parseCached(candidate.latex, cache);
  if (!expression) return false;
  const isEquation = expression.operator === "Equal";
  const variables = isEquation ? [] : freeVariables(expression);
  const restatesWhatIsKnown = () => {
    const written = writtenForm(candidate.latex);
    return written !== undefined && known.writtenForms.has(written);
  };

  switch (reading.kind) {
    case "number": {
      if (isEquation || variables.length > 0) return false;
      const value = numericValue(expression);
      if (!value) return false;
      const matches =
        numbersEqual(value, reading.value) ||
        roundedDecimalMatches(candidate.latex, value, reading.value) ||
        (reading.degreesValue !== null && candidate.bareNumber && Math.abs(value.im) < 1e-12 && Math.abs(value.re - reading.degreesValue) < 1e-9);
      if (!matches) return false;
      // Written exactly as in the question or their work (an MCQ's options, "simplify 10/2"): only stating it as the answer counts.
      if (!candidate.bareNumber) return restatesWhatIsKnown() ? isAssertedAsAnswer(candidate) : true;
      return bareNumberIsAsserted(candidate, reading, known);
    }
    case "expression": {
      if (isEquation || variables.length === 0) return false;
      if (!sameVariables(expression, reading.variables)) return false;
      const matches = reading.structuralOnly ? expression.isSame(reading.expression) : equivalent(expression, reading.expression);
      return matches && (!restatesWhatIsKnown() || isAssertedAsAnswer(candidate));
    }
    case "equation": {
      if (!isEquation) return false;
      const matches = reading.structuralOnly ? expression.isSame(reading.expression) : equationsEquivalent(expression, reading.expression);
      return matches && (!restatesWhatIsKnown() || isAssertedAsAnswer(candidate));
    }
    default:
      return false;
  }
}

/**
 * A lone number that equals the protected value: a leak unless the context
 * says it's something else. A number already in the question or the
 * student's work counts only when asserted as the answer.
 */
function bareNumberIsAsserted(candidate: Candidate, reading: Extract<PreparedReading, { kind: "number" }>, known: KnownContext): boolean {
  if (candidate.isListMarker || candidate.touchesColon) return false;
  const wordBefore = candidate.wordsBefore.at(-1);
  if (candidate.variableOnLeft === null) {
    // "step 2", "ಹಂತ 2", "चरण 2"; "two ways", "ಎರಡು ಸಲ", "दो बार", "2 ನಿಮಿಷ".
    if (wordBefore !== undefined && (referenceWords.has(wordBefore) || isIndicReferenceWord(wordBefore))) return false;
    if (candidate.wordAfter !== null && (isCountWord(candidate.wordAfter) || isIndicCountWord(candidate.wordAfter))) return false;
  }
  const asserted = isAssertedAsAnswer(candidate);
  if (candidate.fromWords) {
    if (wordBefore !== undefined && determiners.has(wordBefore)) return false;
    if (candidate.wordAfter !== null && !wordsAfterSpokenValue.has(candidate.wordAfter)) return false;
    // "one" is English far more often than it's a value ("let's do one"): only as a stated answer.
    if (Math.abs(reading.value.re - 1) < 1e-12 && !asserted) return false;
  }
  const alreadyOnTheTable = known.literalValues.some((value) => numbersEqual(value, reading.value));
  if (alreadyOnTheTable) return asserted;
  return true;
}

function isAssertedAsAnswer(candidate: Candidate): boolean {
  if (candidate.variableOnLeft !== null) return true;
  if (candidate.standsAlone && candidate.bareNumber && !candidate.isListMarker) return true;
  // Kannada and Hindi put the verb last: "ಉತ್ತರ 5 ಆಗುತ್ತದೆ", "x का मान 5 है".
  const wordBefore = candidate.wordsBefore.at(-1);
  if (wordBefore !== undefined && isIndicValueCue(wordBefore)) return true;
  // "यह 5 है", "तो 5 आता है", "ಇದು 5 ಆಗುತ್ತದೆ": "it's 5", with the verb after the number.
  if (wordBefore !== undefined && candidate.wordAfter !== null && isIndicResultSubject(wordBefore) && isValueStatingVerb(candidate.wordAfter)) return true;
  const before = candidate.wordsBefore.join(" ");
  if (answerCuePatterns.some((pattern) => pattern.test(before))) return true;
  return candidate.endsSentence && resultCuePattern.test(before);
}

/** "2.83" for 2√2: a decimal with two or more places, equal once rounded to its own places. */
function roundedDecimalMatches(latex: string, value: ComplexValue, protectedValue: ComplexValue): boolean {
  const decimals = /(\d+)\.(\d+)/.exec(latex);
  if (!decimals || decimals[2].length < 2) return false;
  if (Math.abs(value.im) > 1e-12 || Math.abs(protectedValue.im) > 1e-12) return false;
  const places = decimals[2].length;
  return Math.abs(value.re - protectedValue.re) <= 0.5 * 10 ** -places + 1e-12;
}

function numbersEqual(first: ComplexValue, second: ComplexValue): boolean {
  return complexValuesMatch(first, second, exactTolerance);
}

function sameVariables(expression: Expression, variables: readonly string[]): boolean {
  const own = freeVariables(expression);
  return own.length === variables.length && own.every((name, index) => name === variables[index]);
}

function equivalent(first: Expression, second: Expression): boolean {
  let result: CheckResult;
  try {
    result = compareExpressions(first, second, { seed: "answer-guard" });
  } catch {
    return false;
  }
  return result.status === "passed";
}

function parseCached(latex: string, cache: Map<string, Expression | null>): Expression | null {
  if (cache.has(latex)) return cache.get(latex)!;
  const reading = readLatex(latex);
  const expression = reading.ok ? reading.expression : null;
  cache.set(latex, expression);
  return expression;
}

// MARK: Streaming

/** A display block left open this long is taken for something else, so the reply isn't held to its end. */
const longestOpenDisplayBlock = 600;

/**
 * Where the guard's sentences end in `text`: the speech players' boundaries
 * (languages/sentences.ts), except that a display block ($$…$$ or \[…\]) is
 * never cut, even across lines, and a line that runs straight into one
 * ("We get\n$$…$$", no full stop before it) is one sentence with it. While
 * text is still coming (`isEnd` false), a line break at the very end isn't
 * an end yet, as what follows may open a block; at the end of the reply the
 * rest is the last sentence.
 */
export function guardSentenceEnds(text: string, isEnd: boolean): number[] {
  const blocks = displayMathBlocks(text).filter((block) => block.end !== null || isEnd || text.length - block.start <= longestOpenDisplayBlock);
  const insideBlock = (offset: number) => blocks.some((block) => offset > block.start && (block.end === null || offset < block.end));
  const ends: number[] = [];
  for (const match of text.matchAll(sentenceBoundaryPattern)) {
    const end = match.index + match[0].length;
    if (insideBlock(match.index)) continue;
    if (/^\n+$/.test(match[0])) {
      const rest = text.slice(end);
      if (/^\s*(?:\$\$|\\\[)/.test(rest)) continue;
      if (!isEnd && /^\s*(?:\$|\\)?$/.test(rest)) break;
    }
    ends.push(end);
  }
  if (isEnd && text.length > (ends.at(-1) ?? 0)) ends.push(text.length);
  return ends;
}

/** The guard's sentences of a finished text, as the live stream judges them (the tutor audit reads replies this way). */
export function guardSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  for (const end of guardSentenceEnds(text, true)) {
    const sentence = text.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = end;
  }
  return sentences;
}

/** Each $$…$$ and \[…\] in the text, from its opening to just after its closing (null while still open). Inline $…$ is skipped. */
function displayMathBlocks(text: string): Array<{ start: number; end: number | null }> {
  const blocks: Array<{ start: number; end: number | null }> = [];
  let open: { start: number; closer: string } | null = null;
  let index = 0;
  while (index < text.length) {
    if (open) {
      if (text.startsWith(open.closer, index)) {
        blocks.push({ start: open.start, end: index + open.closer.length });
        index += open.closer.length;
        open = null;
      } else index += 1;
      continue;
    }
    if (text.startsWith("$$", index)) {
      open = { start: index, closer: "$$" };
      index += 2;
    } else if (text.startsWith("\\[", index)) {
      open = { start: index, closer: "\\]" };
      index += 2;
    } else if (text[index] === "\\") {
      // An escaped character (\$, \\): not a delimiter.
      index += 2;
    } else if (text[index] === "$") {
      // Inline maths: skip to its closing dollar on the same line.
      const closing = text.indexOf("$", index + 1);
      const lineEnd = text.indexOf("\n", index + 1);
      index = closing !== -1 && (lineEnd === -1 || closing < lineEnd) ? closing + 1 : index + 1;
    } else index += 1;
  }
  if (open) blocks.push({ start: open.start, end: null });
  return blocks;
}

export type GuardedPiece<Marker> =
  | { kind: "text"; text: string }
  | { kind: "marker"; marker: Marker }
  /** A sentence held back: never spoken, shown or saved. */
  | { kind: "held"; text: string; verdict: Extract<GuardVerdict, { verdict: "hold" }> }
  /** A marker whose visible text (a drawn label, a guide step) gave the answer away. */
  | { kind: "held-marker"; marker: Marker; verdict: Extract<GuardVerdict, { verdict: "hold" }> };

type PendingPiece<Marker> = { kind: "text"; text: string } | { kind: "marker"; marker: Marker; visibleText?: string };

/**
 * The guard on a streamed reply. Feed it what the marker parser produces, in
 * order; it gives back what may go on to the app. Without an active guard
 * everything passes at once; with one, text is released a sentence at a time
 * and a marker comes out right after the sentence it followed.
 */
export class AnswerGuardStream<Marker> {
  private pending: PendingPiece<Marker>[] = [];

  constructor(private readonly guard: AnswerGuard | null) {}

  get isGuarding(): boolean {
    return this.guard?.isActive ?? false;
  }

  feedText(text: string): GuardedPiece<Marker>[] {
    if (!this.isGuarding) return text.length > 0 ? [{ kind: "text", text }] : [];
    const last = this.pending.at(-1);
    if (last?.kind === "text") last.text += text;
    else this.pending.push({ kind: "text", text });
    return this.release(false);
  }

  /** A marker at this point of the reply; `visibleText` is what it would put on screen (a label), checked too. */
  feedMarker(marker: Marker, visibleText?: string): GuardedPiece<Marker>[] {
    if (!this.isGuarding) return this.judgeMarker(marker, visibleText);
    this.pending.push({ kind: "marker", marker, visibleText });
    return this.release(false);
  }

  /** The reply ended: judge what's left as the last sentence. */
  finish(): GuardedPiece<Marker>[] {
    return this.isGuarding ? this.release(true) : [];
  }

  private judgeMarker(marker: Marker, visibleText: string | undefined): GuardedPiece<Marker>[] {
    const verdict = visibleText && this.guard ? this.guard.checkSentence(visibleText) : passVerdict;
    return verdict.verdict === "hold" ? [{ kind: "held-marker", marker, verdict }] : [{ kind: "marker", marker }];
  }

  /**
   * Releases every complete sentence (all of it at the end of the reply),
   * each with the markers written inside it or right after it, and keeps the
   * unfinished rest. A marker at a sentence's end goes with that sentence:
   * Claude writes a point marker after the sentence it belongs to, and the
   * speech player ties it to the start of the last sentence sent.
   */
  private release(isEnd: boolean): GuardedPiece<Marker>[] {
    const output: GuardedPiece<Marker>[] = [];
    // Markers with no pending text before them follow text already released: they go out now, not with the next sentence.
    while (this.pending[0]?.kind === "marker") {
      const leading = this.pending.shift() as Extract<PendingPiece<Marker>, { kind: "marker" }>;
      output.push(...this.judgeMarker(leading.marker, leading.visibleText));
    }
    const fullText = this.pending.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
    // The speech players' boundary (languages/sentences.ts, the same as SpokenSentenceSplitter), । and ॥ included,
    // so a Hindi reply is released and judged a sentence at a time, like the voice speaks it; a display block is one.
    const sentenceEnds = guardSentenceEnds(fullText, isEnd);
    const releaseUpTo = sentenceEnds.at(-1) ?? 0;

    const markers: { marker: Marker; visibleText?: string; offset: number }[] = [];
    let offset = 0;
    for (const piece of this.pending) {
      if (piece.kind === "text") offset += piece.text.length;
      else markers.push({ marker: piece.marker, visibleText: piece.visibleText, offset });
    }

    let sentenceStart = 0;
    let markerIndex = 0;
    for (const sentenceEnd of sentenceEnds) {
      const sentence = fullText.slice(sentenceStart, sentenceEnd);
      const own: typeof markers = [];
      while (markerIndex < markers.length && markers[markerIndex].offset <= sentenceEnd) own.push(markers[markerIndex++]);
      output.push(...this.judgeSentence(sentence, own.map((marker) => ({ ...marker, offset: marker.offset - sentenceStart }))));
      sentenceStart = sentenceEnd;
    }
    const unreleasedMarkers = markers.slice(markerIndex);
    if (isEnd) {
      // Markers after the last text (or a reply with no text): each judged on its own label.
      for (const marker of unreleasedMarkers) output.push(...this.judgeMarker(marker.marker, marker.visibleText));
      this.pending = [];
      return output;
    }

    // Keep the unfinished sentence and the markers in it, in their order.
    const remaining: PendingPiece<Marker>[] = [];
    let position = 0;
    const restText = fullText.slice(releaseUpTo);
    for (const marker of unreleasedMarkers) {
      const markerAt = marker.offset - releaseUpTo;
      if (markerAt > position) remaining.push({ kind: "text", text: restText.slice(position, markerAt) });
      remaining.push({ kind: "marker", marker: marker.marker, visibleText: marker.visibleText });
      position = Math.max(position, markerAt);
    }
    if (position < restText.length) remaining.push({ kind: "text", text: restText.slice(position) });
    this.pending = remaining;
    return output;
  }

  /** One sentence and its markers: as written when it passes; held (markers judged on their own) when not. */
  private judgeSentence(sentence: string, markers: readonly { marker: Marker; visibleText?: string; offset: number }[]): GuardedPiece<Marker>[] {
    const verdict = this.guard!.checkSentence(sentence);
    const output: GuardedPiece<Marker>[] = [];
    if (verdict.verdict === "hold") {
      output.push({ kind: "held", text: sentence, verdict });
      for (const marker of markers) output.push(...this.judgeMarker(marker.marker, marker.visibleText));
      return output;
    }
    let written = 0;
    for (const marker of markers) {
      if (marker.offset > written) output.push({ kind: "text", text: sentence.slice(written, marker.offset) });
      written = Math.max(written, marker.offset);
      output.push(...this.judgeMarker(marker.marker, marker.visibleText));
    }
    if (written < sentence.length) output.push({ kind: "text", text: sentence.slice(written) });
    return output;
  }
}
