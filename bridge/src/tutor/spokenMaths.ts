// Spoken maths in a reply, turned back into symbols so the answer guard can
// compare it with the protected answer (answerGuard.ts).
//
// Voice replies are written to be read aloud, so the same answer can come as
// "x = 5", "x equals five", "two point five", "minus three", "three over
// four", "three quarters", "root two", "pi by 2" (Indian classrooms say "by"
// for a fraction) or "five squared". This module tokenises a sentence and
// rewrites those phrases as number and symbol tokens. Everything else is
// left as it was, word for word.
//
// It is deliberately narrow: only phrases that are unambiguously maths are
// rewritten ("times" only between two operands, "by" only as a fraction,
// "a third" only before "of" or the end of a clause), because every rewrite
// of ordinary English ("one more step", "two ways", "the third step") would
// become a false alarm in the guard. Numbers that came from words are marked
// (`fromWords`) so the guard can be stricter with them.

export type SentenceToken =
  /** A number: digits ("2.5", "1000") or rewritten from words. */
  | { kind: "number"; text: string; fromWords: boolean; spaceBefore: boolean }
  /** + - × ÷ / ^ = ≈ ( ) √ ∛ π ° % and the like. */
  | { kind: "symbol"; text: string; spaceBefore: boolean }
  /** A run of letters: a word, a variable, a function name; a Kannada or Hindi word too. */
  | { kind: "word"; text: string; spaceBefore: boolean }
  /** A LaTeX span ($…$, \(…\), \[…\]) kept whole; `index` into the spans list. */
  | { kind: "latex"; latex: string; spaceBefore: boolean }
  /** Sentence punctuation: . , ; : ! ? quotes. */
  | { kind: "punctuation"; text: string; spaceBefore: boolean };

/**
 * One sentence as tokens, with LaTeX spans pulled out first: delimited ones
 * ($…$, $$…$$, \(…\), \[…\]) and bare commands written outside any
 * delimiter ("x = \frac{3}{4}", "2\sqrt{2}"), which a markdown reply may
 * leave undelimited. A display block's rows (aligned, gathered, array, or a
 * bare \\ row break) become separate spans, each its own reading, with the
 * & alignment marks gone. Bold and colour wrappers (\mathbf{5},
 * \textbf{5}, \color{red}{5}) are unwrapped, as \boxed{5} already is by
 * Compute Engine.
 */
export function tokeniseSentence(sentence: string): SentenceToken[] {
  const tokens: SentenceToken[] = [];
  const latexSpanPattern = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
  let cursor = 0;
  for (const match of sentence.matchAll(latexSpanPattern)) {
    tokens.push(...tokenisePlainTextWithBareLatex(sentence.slice(cursor, match.index)));
    const spaceBefore = match.index > 0 && /\s/.test(sentence[match.index - 1]);
    pushLatexRows(tokens, match[1] ?? match[2] ?? match[3] ?? match[4], spaceBefore);
    cursor = match.index + match[0].length;
  }
  tokens.push(...tokenisePlainTextWithBareLatex(sentence.slice(cursor)));
  return tokens;
}

/** A LaTeX span as one token per row, with a ";" between rows so each is read on its own. */
function pushLatexRows(tokens: SentenceToken[], latex: string, spaceBefore: boolean): void {
  const rows = latexRows(unwrapEmphasis(latex));
  rows.forEach((row, index) => {
    if (index > 0) tokens.push({ kind: "punctuation", text: ";", spaceBefore: false });
    tokens.push({ kind: "latex", latex: row, spaceBefore: index === 0 ? spaceBefore : true });
  });
}

const rowEnvironmentPattern = /\\(?:begin|end)\{(?:aligned|align\*?|alignat\*?|gathered|gather\*?|split|array|eqnarray\*?|cases|matrix|[pbvBV]matrix)\}(?:\{[^{}]*\})?/g;

/**
 * The rows of a display block ("\begin{aligned} 2x &= 10 \\ x &= 5
 * \end{aligned}" → "2x = 10", "x = 5"), or the span itself when it has no
 * rows. Matrices keep their structure (a row of a matrix isn't a statement).
 */
export function latexRows(latex: string): string[] {
  const trimmed = latex.trim();
  if (/\\begin\{[pbvBV]?matrix\}/.test(trimmed)) return [trimmed];
  const hasEnvironment = /\\begin\{/.test(trimmed);
  if (!hasEnvironment && !/\\\\/.test(trimmed)) return [trimmed];
  const rows = trimmed
    .replace(rowEnvironmentPattern, " ")
    .split(/\\\\(?:\[[^\]]*\])?/)
    .map((row) => row.replace(/(?<!\\)&/g, " ").replace(/\s+/g, " ").trim())
    .filter((row) => row.length > 0);
  return rows.length > 0 ? rows : [trimmed];
}

/** \mathbf{5} → 5, \textbf{x = 5} → x = 5, \color{red}{5} → 5. A single letter stays wrapped (\mathbf{i} is a unit vector). */
function unwrapEmphasis(latex: string): string {
  let previous: string;
  let current = latex;
  do {
    previous = current;
    current = current
      .replace(/\\(?:textcolor|color)\s*\{[^{}]*\}\s*\{([^{}]*)\}/g, "$1")
      .replace(/\\(?:mathbf|textbf|boldsymbol|bm|pmb|mathit|textit|emph|underline|fbox|framebox)\s*\{([^{}]*)\}/g, (whole, inner: string) => (/^\s*[A-Za-z]\s*$/.test(inner) ? whole : inner));
  } while (current !== previous);
  return current;
}

/** LaTeX commands that are maths when written outside any delimiter (a reply's "x = \frac{3}{4}"). */
const bareLatexCommands = new Set([
  "frac", "dfrac", "tfrac", "sqrt", "boxed", "mathbf", "textbf", "boldsymbol", "cdot", "times", "div", "pm", "mp", "pi", "infty",
  "le", "leq", "ge", "geq", "lt", "gt", "neq", "ne", "approx", "circ", "degree", "theta", "alpha", "beta", "sin", "cos", "tan", "sec", "csc", "cot", "log", "ln", "exp",
]);

/** Plain text, with any bare LaTeX command in it ("\frac{3}{4}", "\sqrt{2}") kept whole as a LaTeX span. */
function tokenisePlainTextWithBareLatex(text: string): SentenceToken[] {
  if (!text.includes("\\")) return tokenisePlainText(text);
  const tokens: SentenceToken[] = [];
  let cursor = 0;
  for (const span of bareLatexSpans(text)) {
    tokens.push(...tokenisePlainText(text.slice(cursor, span.start)));
    const spaceBefore = span.start > 0 && /\s/.test(text[span.start - 1]);
    pushLatexRows(tokens, text.slice(span.start, span.end), spaceBefore);
    cursor = span.end;
  }
  tokens.push(...tokenisePlainText(text.slice(cursor)));
  return tokens;
}

/** Where each bare LaTeX expression starts and ends: a known command, its brace (and \sqrt's bracket) groups, and any command right after. */
function bareLatexSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const commandPattern = /\\([a-zA-Z]+)/g;
  let match: RegExpExecArray | null;
  while ((match = commandPattern.exec(text)) !== null) {
    if (!bareLatexCommands.has(match[1])) continue;
    const start = match.index;
    let end = match.index + match[0].length;
    for (;;) {
      // Brace and bracket groups after the command, balanced, then ^ or _ with a group or one character.
      let grew = false;
      while (text[end] === "{" || (text[end] === "[" && /sqrt$/.test(text.slice(start, end)))) {
        const close = matchingBracket(text, end);
        if (close === -1) break;
        end = close + 1;
        grew = true;
      }
      if ((text[end] === "^" || text[end] === "_") && end + 1 < text.length) {
        const close = text[end + 1] === "{" ? matchingBracket(text, end + 1) : end + 1;
        if (close !== -1) {
          end = close + 1;
          grew = true;
        }
      }
      // Another known command right after it (\frac{1}{2}\pi).
      const next = /^\\([a-zA-Z]+)/.exec(text.slice(end));
      if (next && bareLatexCommands.has(next[1])) {
        end += next[0].length;
        grew = true;
      }
      if (!grew) break;
    }
    const previous = spans.at(-1);
    if (previous && previous.end >= start) previous.end = Math.max(previous.end, end);
    else spans.push({ start, end });
    commandPattern.lastIndex = end;
  }
  return spans;
}

/** The index of the bracket closing the one at `open` ({ or [), or -1. */
function matchingBracket(text: string, open: number): number {
  const opening = text[open];
  const closing = opening === "{" ? "}" : "]";
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
      continue;
    }
    if (text[index] === opening) depth += 1;
    else if (text[index] === closing) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * Kannada and Devanagari letter runs (vowel signs, viramas and joiners
 * included; digits and the dandas not) are words like any other. Dropping
 * them, as an English-only tokeniser would, breaks the guard's context
 * rules: "ಉತ್ತರ 2.5 ಆಗುತ್ತದೆ." would read as a "2.5." list marker and "x का
 * मान 5 है" as x times 5. The same letter classes as languages/indicScript.ts.
 */
const indicLetterRun = "[\\u0C80-\\u0CE5\\u0CF0-\\u0CFF\\u200C\\u200D]+|[\\u0900-\\u0963\\u0971-\\u097F\\u200C\\u200D]+";
const plainTokenPattern = new RegExp(
  `(\\d{1,3}(?:,\\d{3})+(?!\\d)(?:\\.\\d+)?|\\d*\\.\\d+|\\d+)|([A-Za-z]+(?:[-'’][A-Za-z]+)*|${indicLetterRun})|([+\\-−–×·*/÷^=≈()\\[\\]{}√∛π°%<>≤≥])|([.,;:!?"“”'‘’…।॥])|(\\s+)|([\\s\\S])`,
  "g",
);

/** Leading whitespace marks the first token as spaced, like any other gap. */
function tokenisePlainText(text: string): SentenceToken[] {
  const tokens: SentenceToken[] = [];
  let spaceBefore = false;
  for (const match of text.matchAll(plainTokenPattern)) {
    const [, number, word, symbol, punctuation, space] = match;
    if (space !== undefined) {
      spaceBefore = true;
      continue;
    }
    if (number !== undefined) tokens.push({ kind: "number", text: number.replace(/,/g, ""), fromWords: false, spaceBefore });
    else if (word !== undefined) tokens.push({ kind: "word", text: word, spaceBefore });
    else if (symbol !== undefined) tokens.push({ kind: "symbol", text: normaliseSymbol(symbol), spaceBefore });
    else if (punctuation !== undefined) tokens.push({ kind: "punctuation", text: punctuation, spaceBefore });
    spaceBefore = false;
  }
  return tokens;
}

function normaliseSymbol(symbol: string): string {
  if (symbol === "−" || symbol === "–") return "-";
  if (symbol === "·") return "×";
  return symbol;
}

// MARK: Number words

const unitWords: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const tensWords: Readonly<Record<string, number>> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const scaleWords: Readonly<Record<string, number>> = { hundred: 100, thousand: 1000, lakh: 100_000, million: 1_000_000 };
/** Denominators: "three quarters", "two thirds", "one half". */
const denominatorWords: Readonly<Record<string, number>> = {
  half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, sixth: 6, sixths: 6,
  seventh: 7, sevenths: 7, eighth: 8, eighths: 8, ninth: 9, ninths: 9, tenth: 10, tenths: 10, hundredth: 100, hundredths: 100,
};
const digitWordValues: Readonly<Record<string, number>> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };

const isWord = (token: SentenceToken | undefined, ...words: string[]): boolean =>
  token?.kind === "word" && words.includes(token.text.toLowerCase());

/** A word that is part of a spoken cardinal ("twenty", "five", "hundred"). */
function isCardinalWord(word: string): boolean {
  const lower = word.toLowerCase();
  return lower in unitWords || lower in tensWords || lower in scaleWords;
}

/**
 * Reads a spoken cardinal starting at tokens[index]: "five", "twenty-five",
 * "twenty five", "one hundred and five", "two thousand". Hyphenated words
 * are one token ("twenty-five"). Returns the value and how many tokens it
 * used, or undefined.
 */
function readCardinal(tokens: readonly SentenceToken[], index: number): { value: number; length: number } | undefined {
  let total = 0;
  let current = 0;
  let length = 0;
  let sawNumber = false;
  for (let position = index; position < tokens.length; position += 1) {
    const token = tokens[position];
    if (token.kind !== "word") break;
    const parts = token.text.toLowerCase().split(/[-]/);
    if (!parts.every((part) => isCardinalWord(part))) {
      // "and" inside a number: "one hundred and five".
      const following = tokens[position + 1];
      const numberGoesOn = following?.kind === "word" && isCardinalWord(following.text.split("-")[0]);
      if (token.text.toLowerCase() === "and" && sawNumber && current > 0 && current % 100 === 0 && numberGoesOn) {
        length += 1;
        continue;
      }
      break;
    }
    // "one two" is two numbers, not twelve: a units word after a units word ends the number.
    if (sawNumber && parts[0] in unitWords && current % 10 !== 0) break;
    if (sawNumber && parts[0] in tensWords && current % 100 !== 0) break;
    for (const part of parts) {
      if (part in unitWords) current += unitWords[part];
      else if (part in tensWords) current += tensWords[part];
      else {
        const scale = scaleWords[part];
        if (scale === 100) current = (current || 1) * 100;
        else {
          total += (current || 1) * scale;
          current = 0;
        }
      }
    }
    sawNumber = true;
    length = position - index + 1;
  }
  if (!sawNumber) return undefined;
  // A trailing "and" that wasn't followed by a number isn't part of it.
  while (length > 0 && isWord(tokens[index + length - 1], "and")) length -= 1;
  return { value: total + current, length };
}

// MARK: Rewriting

/** Words that make a following "by" a multiplication or a divisor, not a fraction ("multiply 3 by 4"). */
const verbsBeforeBy = new Set(["multiply", "multiplied", "divide", "divided", "increase", "increased", "decrease", "decreased", "reduce", "reduced", "scale", "scaled", "grow", "grows", "go", "goes", "went", "drop", "drops", "rise", "rises", "add", "subtract"]);

/**
 * Rewrites spoken maths as symbol and number tokens. Words that aren't part
 * of a maths phrase are kept unchanged.
 */
export function normaliseSpokenMaths(tokens: readonly SentenceToken[]): SentenceToken[] {
  const output: SentenceToken[] = [];
  // Single letters are variables, except "a" and "I", which are far more often English ("three times a week").
  const isVariableLetter = (text: string) => /^[a-zA-Z]$/.test(text) && text !== "a" && text !== "A" && text !== "I";
  const isOperand = (token: SentenceToken | undefined): boolean =>
    token !== undefined &&
    (token.kind === "number" ||
      token.kind === "latex" ||
      (token.kind === "symbol" && (token.text === ")" || token.text === "π" || token.text === "°")) ||
      (token.kind === "word" && isVariableLetter(token.text)));
  const startsOperand = (position: number): boolean => {
    const token = tokens[position];
    if (!token) return false;
    if (token.kind === "number" || token.kind === "latex") return true;
    if (token.kind === "symbol") return token.text === "(" || token.text === "√" || token.text === "π" || token.text === "-";
    if (token.kind !== "word") return false;
    const lower = token.text.toLowerCase();
    return isVariableLetter(token.text) || isCardinalWord(lower.split("-")[0]) || lower === "pi" || lower === "point" || lower === "minus" || lower === "negative" || lower === "root";
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== "word") {
      output.push(token);
      continue;
    }
    const lower = token.text.toLowerCase();
    const next = tokens[index + 1];
    const spaceBefore = token.spaceBefore;

    // "point five" (no whole part): 0.5.
    if (lower === "point" && next?.kind === "word" && next.text.toLowerCase() in digitWordValues && !isOperand(output.at(-1))) {
      const decimals = readDecimalDigits(tokens, index + 1);
      output.push({ kind: "number", text: `0.${decimals.digits}`, fromWords: true, spaceBefore });
      index += decimals.length;
      continue;
    }

    // A cardinal, with its decimal part, fraction or "and a half".
    const cardinal = isCardinalWord(lower.split("-")[0]) ? readCardinal(tokens, index) : undefined;
    if (cardinal) {
      let position = index + cardinal.length;
      let text = String(cardinal.value);
      if (isWord(tokens[position], "point") && tokens[position + 1]?.kind === "word" && (tokens[position + 1] as { text: string }).text.toLowerCase() in digitWordValues) {
        const decimals = readDecimalDigits(tokens, position + 1);
        text = `${cardinal.value}.${decimals.digits}`;
        position += 1 + decimals.length;
      } else if (isWord(tokens[position], "and") && isWord(tokens[position + 1], "a") && isWord(tokens[position + 2], "half", "quarter")) {
        text = String(cardinal.value + (isWord(tokens[position + 2], "half") ? 0.5 : 0.25));
        position += 3;
      } else {
        const denominator = tokens[position]?.kind === "word" ? denominatorWords[(tokens[position] as { text: string }).text.toLowerCase()] : undefined;
        if (denominator !== undefined && cardinal.value > 0 && fractionWordEndsHere(tokens, position + 1)) {
          output.push({ kind: "number", text, fromWords: true, spaceBefore });
          output.push({ kind: "symbol", text: "/", spaceBefore: false });
          output.push({ kind: "number", text: String(denominator), fromWords: true, spaceBefore: false });
          index = position;
          continue;
        }
      }
      output.push({ kind: "number", text, fromWords: true, spaceBefore });
      index = position - 1;
      continue;
    }

    // "a half", "a third of…", "a quarter": 1/d, only where it can't be an ordinal ("a third step").
    if (lower === "a" && next?.kind === "word" && next.text.toLowerCase() in denominatorWords && fractionWordEndsHere(tokens, index + 2)) {
      output.push({ kind: "number", text: "1", fromWords: true, spaceBefore });
      output.push({ kind: "symbol", text: "/", spaceBefore: false });
      output.push({ kind: "number", text: String(denominatorWords[next.text.toLowerCase()]), fromWords: true, spaceBefore: false });
      index += 1;
      continue;
    }

    if (lower === "pi") {
      output.push({ kind: "symbol", text: "π", spaceBefore });
      continue;
    }
    if (lower === "minus" || lower === "negative") {
      output.push({ kind: "symbol", text: "-", spaceBefore });
      continue;
    }
    if (lower === "plus") {
      output.push({ kind: "symbol", text: "+", spaceBefore });
      continue;
    }
    if (lower === "equals" || (lower === "equal" && isWord(tokens[index + 1], "to") && !isWord(output.at(-1), "not"))) {
      output.push({ kind: "symbol", text: "=", spaceBefore });
      if (lower === "equal") index += 1;
      continue;
    }
    if (lower === "is" && isWord(next, "equal") && isWord(tokens[index + 2], "to")) {
      output.push({ kind: "symbol", text: "=", spaceBefore });
      index += 2;
      continue;
    }
    if (lower === "times" && isOperand(output.at(-1)) && startsOperand(index + 1)) {
      output.push({ kind: "symbol", text: "×", spaceBefore });
      continue;
    }
    if ((lower === "multiplied" || lower === "divided") && isWord(next, "by") && isOperand(output.at(-1)) && startsOperand(index + 2)) {
      output.push({ kind: "symbol", text: lower === "multiplied" ? "×" : "/", spaceBefore });
      index += 1;
      continue;
    }
    if (lower === "over" && isOperand(output.at(-1)) && startsOperand(index + 1)) {
      output.push({ kind: "symbol", text: "/", spaceBefore });
      continue;
    }
    if (lower === "by" && isOperand(output.at(-1)) && startsOperand(index + 1) && !verbsBeforeBy.has(wordBeforeOperand(output))) {
      output.push({ kind: "symbol", text: "/", spaceBefore });
      continue;
    }
    if ((lower === "squared" || lower === "cubed") && isOperand(output.at(-1))) {
      output.push({ kind: "symbol", text: "^", spaceBefore: false });
      output.push({ kind: "number", text: lower === "squared" ? "2" : "3", fromWords: true, spaceBefore: false });
      continue;
    }
    // "to the power of 3", "to the power 3", "raised to 3".
    if ((lower === "to" && isWord(next, "the") && isWord(tokens[index + 2], "power")) || (lower === "raised" && isWord(next, "to"))) {
      if (isOperand(output.at(-1))) {
        let position = lower === "to" ? index + 3 : index + 2;
        if (isWord(tokens[position], "the") && isWord(tokens[position + 1], "power")) position += 2;
        if (isWord(tokens[position], "of")) position += 1;
        output.push({ kind: "symbol", text: "^", spaceBefore: false });
        index = position - 1;
        continue;
      }
    }
    // "square root of 2", "the square root of x", "root 2", "cube root of 8".
    if ((lower === "square" || lower === "cube") && isWord(next, "root")) {
      output.push({ kind: "symbol", text: lower === "square" ? "√" : "∛", spaceBefore });
      index += isWord(tokens[index + 2], "of") ? 2 : 1;
      continue;
    }
    if (lower === "root" && (startsOperand(index + 1) || isWord(next, "of"))) {
      output.push({ kind: "symbol", text: "√", spaceBefore });
      if (isWord(next, "of")) index += 1;
      continue;
    }
    if ((lower === "degrees" || lower === "degree") && isOperand(output.at(-1))) {
      output.push({ kind: "symbol", text: "°", spaceBefore: false });
      continue;
    }
    if (lower === "percent" && isOperand(output.at(-1))) {
      output.push({ kind: "symbol", text: "%", spaceBefore: false });
      continue;
    }
    output.push(token);
  }
  return output;
}

/** "point two five": the digits after "point". */
function readDecimalDigits(tokens: readonly SentenceToken[], index: number): { digits: string; length: number } {
  let digits = "";
  let length = 0;
  while (tokens[index + length]?.kind === "word") {
    const value = digitWordValues[(tokens[index + length] as { text: string }).text.toLowerCase()];
    if (value === undefined) break;
    digits += String(value);
    length += 1;
  }
  return { digits, length };
}

/**
 * Whether a fraction word ("third", "half") ends a fraction here: at the end,
 * before punctuation, a symbol, a number, or "of" ("a third of 9"). Before
 * another word it's more likely an ordinal ("the third step") or a count.
 */
function fractionWordEndsHere(tokens: readonly SentenceToken[], position: number): boolean {
  const after = tokens[position];
  if (!after) return true;
  if (after.kind === "punctuation" || after.kind === "symbol" || after.kind === "number" || after.kind === "latex") return true;
  return ["of", "and", "or", "is", "so", "then", "but", "which", "that"].includes(after.text.toLowerCase());
}

/** The word before the operand just written ("multiply" in "multiply 3 by"). */
function wordBeforeOperand(output: readonly SentenceToken[]): string {
  for (let index = output.length - 2; index >= 0 && index >= output.length - 3; index -= 1) {
    const token = output[index];
    if (token.kind === "word") return token.text.toLowerCase();
  }
  return "";
}
