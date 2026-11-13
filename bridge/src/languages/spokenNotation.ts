// Notation → the English a student hears in an Indian classroom
// (explanation-pipeline.md §7): "x²" → "x squared", "3/4" → "three by four",
// "f′(x)" → "f dash x", "√2" → "root two", "|x|" → "mod x", "(a+b)²" → "a plus
// b whole squared", "3 × 4" → "three into four", "x → 0" → "x tends to zero".
// Notation is English in every language (rule 22), so a Kannada or Hindi
// sentence keeps its own words and carries the maths as an English phrase,
// which is how Karnataka classrooms talk: "ಈಗ x² = 9" → "ಈಗ x squared equals nine".
//
// It reads LaTeX spans ($…$, \(…\), \[…\]) and the notation written in plain
// text: digits, single-letter variables, operators, Unicode symbols,
// superscripts and subscripts. Words are left alone, English or not ("LCM",
// "denominator", "x-axis", "ಛೇದ"), and so is a number joined to Kannada or
// Hindi letters (5ನೇ, 2ರಿಂದ), which is grammar the voice reads in that language.
//
// The answer guard runs before this, on notation, never on the spoken form.

// MARK: Numbers

const onesWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tensWords = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function belowHundred(value: number): string {
  if (value < 20) return onesWords[value];
  return tensWords[Math.floor(value / 10)] + (value % 10 ? `-${onesWords[value % 10]}` : "");
}

function belowThousand(value: number): string {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  if (hundreds === 0) return belowHundred(rest);
  return `${onesWords[hundreds]} hundred${rest ? ` and ${belowHundred(rest)}` : ""}`;
}

/** Indian numbering: 1,50,000 is "one lakh fifty thousand"; a crore is 1,00,00,000. */
function integerWords(value: number): string {
  if (value === 0) return "zero";
  const parts: string[] = [];
  const crores = Math.floor(value / 10_000_000);
  const lakhs = Math.floor((value % 10_000_000) / 100_000);
  const thousands = Math.floor((value % 100_000) / 1000);
  const rest = value % 1000;
  if (crores) parts.push(`${integerWords(crores)} crore`);
  if (lakhs) parts.push(`${belowHundred(lakhs)} lakh`);
  if (thousands) parts.push(`${belowHundred(thousands)} thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
}

/**
 * Digits as spoken: "25" → "twenty-five", "2.5" → "two point five", "0.25"
 * → "zero point two five", "1,00,000" → "one lakh". A long digit string or
 * one with a leading zero (a code, "007") is read digit by digit.
 */
export function spokenNumber(digits: string): string {
  const cleaned = digits.replace(/,/g, "");
  const match = /^(\d*)(?:\.(\d+))?$/.exec(cleaned);
  if (!match || cleaned === "" || cleaned === ".") return digits;
  const [, whole, decimals] = match;
  const digitByDigit = (text: string) => [...text].map((digit) => onesWords[Number(digit)]).join(" ");
  let words: string;
  if (whole === "") words = "zero";
  else if (whole.length > 9 || (whole.length > 1 && whole.startsWith("0"))) words = digitByDigit(whole);
  else words = integerWords(Number(whole));
  return decimals ? `${words} point ${digitByDigit(decimals)}` : words;
}

/** "first", "second", "twenty-first", "hundredth". */
export function spokenOrdinal(value: number): string {
  const cardinal = integerWords(value);
  const irregular: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
  return cardinal.replace(/([a-z]+)$/, (last) => irregular[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

// MARK: LaTeX tokens

type LatexToken =
  | { kind: "command"; name: string }
  | { kind: "open-brace" }
  | { kind: "close-brace" }
  | { kind: "number"; text: string }
  | { kind: "letter"; text: string }
  | { kind: "char"; text: string };

/** Unicode maths written inside LaTeX or plain text, as LaTeX. */
const unicodeCommands: Readonly<Record<string, string>> = Object.freeze({
  "×": "times", "·": "cdot", "⋅": "cdot", "÷": "div", "±": "pm", "∓": "mp", "≤": "le", "⩽": "le", "≥": "ge", "⩾": "ge", "≠": "ne", "≈": "approx", "≡": "equiv",
  "∝": "propto", "→": "to", "⟶": "to", "⇒": "Rightarrow", "⟹": "Rightarrow", "⇔": "iff", "⟺": "iff", "↔": "leftrightarrow", "∞": "infty", "∈": "in", "∉": "notin",
  "⊂": "subset", "⊆": "subseteq", "⊃": "supset", "⊇": "supseteq", "∪": "cup", "∩": "cap", "∅": "emptyset", "∠": "angle", "△": "triangle", "∆": "triangle",
  "⊥": "perp", "∥": "parallel", "≅": "cong", "∼": "sim", "∴": "therefore", "∵": "because", "∀": "forall", "∃": "exists", "∫": "int", "∬": "iint", "∮": "oint",
  "∑": "sum", "∏": "prod", "∂": "partial", "∇": "nabla", "∘": "circ", "…": "dots", "⋯": "cdots",
  "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "epsilon", "ϵ": "epsilon", "ζ": "zeta", "η": "eta", "θ": "theta", "ϑ": "theta", "ι": "iota", "κ": "kappa",
  "λ": "lambda", "μ": "mu", "ν": "nu", "ξ": "xi", "π": "pi", "ρ": "rho", "σ": "sigma", "τ": "tau", "υ": "upsilon", "φ": "phi", "ϕ": "phi", "χ": "chi", "ψ": "psi", "ω": "omega",
  "Γ": "Gamma", "Δ": "Delta", "Θ": "Theta", "Λ": "Lambda", "Ξ": "Xi", "Π": "Pi", "Σ": "sum", "Φ": "Phi", "Ψ": "Psi", "Ω": "Omega",
});
const unicodeCharacters: Readonly<Record<string, string>> = Object.freeze({ "−": "-", "′": "'", "″": "''", "‴": "'''", "∣": "|" });

function tokeniseLatex(latex: string): LatexToken[] {
  const tokens: LatexToken[] = [];
  let index = 0;
  while (index < latex.length) {
    const character = latex[index];
    if (character === "\\") {
      const letters = /^[A-Za-z]+/.exec(latex.slice(index + 1));
      if (letters) {
        tokens.push({ kind: "command", name: letters[0] });
        index += 1 + letters[0].length;
      } else {
        tokens.push({ kind: "command", name: latex[index + 1] ?? "" });
        index += 2;
      }
      continue;
    }
    if (character === "{") tokens.push({ kind: "open-brace" });
    else if (character === "}") tokens.push({ kind: "close-brace" });
    else if (/\d/.test(character) || (character === "." && /\d/.test(latex[index + 1] ?? ""))) {
      const number = /^\d*(?:\.\d+)?/.exec(latex.slice(index))![0];
      tokens.push({ kind: "number", text: number });
      index += number.length;
      continue;
    } else if (/[A-Za-z]/.test(character)) tokens.push({ kind: "letter", text: character });
    else if (/\s/.test(character)) {
      // Spaces don't matter in LaTeX.
    } else if (unicodeCommands[character]) tokens.push({ kind: "command", name: unicodeCommands[character] });
    else if (unicodeCharacters[character]) for (const part of unicodeCharacters[character]) tokens.push({ kind: "char", text: part });
    else if (character === "°") tokens.push({ kind: "char", text: "^" }, { kind: "command", name: "circ" });
    else tokens.push({ kind: "char", text: character });
    index += 1;
  }
  return tokens;
}

// MARK: The tree

type MathNode = Atom | { kind: "operator"; op: string };

interface Atom {
  kind: "atom";
  base: Base;
  sup?: MathNode[];
  sub?: MathNode[];
  primes: number;
  postfix: ("factorial" | "percent")[];
}

type Base =
  | { kind: "number"; text: string }
  | { kind: "letter"; text: string; spoken: string }
  | { kind: "function"; name: string }
  | { kind: "big-operator"; name: "int" | "sum" | "prod" | "lim" }
  | { kind: "group"; delimiter: "paren" | "bracket" | "brace" | "set" | "abs"; body: MathNode[] }
  | { kind: "fraction"; numerator: MathNode[]; denominator: MathNode[] }
  | { kind: "root"; index?: MathNode[]; body: MathNode[] }
  | { kind: "accent"; accent: string; body: MathNode[] }
  | { kind: "binomial"; top: MathNode[]; bottom: MathNode[] }
  | { kind: "matrix"; rows: MathNode[][][]; isDeterminant: boolean }
  | { kind: "words"; text: string }
  | { kind: "prefix"; text: string };

const greekNames = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi", "pi", "varpi", "rho", "varrho",
  "sigma", "varsigma", "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega",
]);
/** How a function is said: "sin" is "sine" in an Indian classroom (and to a voice, "sin" is a different word). */
const functionNames: Readonly<Record<string, string>> = Object.freeze({
  sin: "sine", cos: "cos", tan: "tan", cot: "cot", sec: "sec", csc: "cosec", cosec: "cosec", arcsin: "sine inverse", arccos: "cos inverse", arctan: "tan inverse",
  sinh: "sine h", cosh: "cosh", tanh: "tanh", log: "log", ln: "l n", lg: "log", exp: "exponential", det: "determinant", max: "maximum", min: "minimum",
  gcd: "GCD", lcm: "LCM", hcf: "HCF", adj: "adjoint", rank: "rank", tr: "trace", sgn: "signum", arg: "argument",
});
/** Abbreviations said as letters when they're used as functions: LCM(4, 6) → "LCM of four, six". */
const operatorAbbreviations = new Set(["LCM", "HCF", "GCD", "gcd", "lcm", "hcf"]);

const operatorCommands: Readonly<Record<string, string>> = Object.freeze({
  times: "times", cdot: "cdot", ast: "times", star: "times", div: "div", pm: "pm", mp: "mp", le: "le", leq: "le", leqslant: "le", ge: "ge", geq: "ge", geqslant: "ge",
  ne: "ne", neq: "ne", lt: "<", gt: ">", approx: "approx", simeq: "approx", equiv: "equiv", sim: "sim", cong: "cong", propto: "propto", to: "to", rightarrow: "to",
  longrightarrow: "to", Rightarrow: "implies", implies: "implies", Longrightarrow: "implies", iff: "iff", Leftrightarrow: "iff", leftrightarrow: "iff", mapsto: "mapsto",
  in: "in", notin: "notin", ni: "contains", subset: "subset", subseteq: "subset", subsetneq: "subset", supset: "supset", supseteq: "supset", cup: "cup", cap: "cap",
  setminus: "setminus", perp: "perp", parallel: "parallel", mid: "given", circ: "circ", therefore: "therefore", because: "because", forall: "forall", exists: "exists",
  ll: "ll", gg: "gg", colon: ":", land: "and", lor: "or", wedge: "and", vee: "or", neg: "not", lnot: "not",
  // An en dash between numbers in plain text ("3–4"): a range.
  range: "range",
});
const operatorWords: Readonly<Record<string, string>> = Object.freeze({
  "+": "plus", "-": "minus", times: "into", cdot: "into", "*": "into", div: "divided by", "/": "by", "=": "equals", ne: "is not equal to", "<": "is less than",
  ">": "is greater than", le: "is less than or equal to", ge: "is greater than or equal to", approx: "is approximately", equiv: "is identical to", sim: "is similar to",
  cong: "is congruent to", propto: "is proportional to", to: "tends to", implies: "implies", iff: "if and only if", mapsto: "maps to", in: "belongs to",
  notin: "does not belong to", contains: "contains", subset: "is a subset of", supset: "is a superset of", cup: "union", cap: "intersection", setminus: "minus",
  perp: "is perpendicular to", parallel: "is parallel to", given: "given", circ: "o", pm: "plus or minus", mp: "minus or plus", therefore: "therefore",
  because: "because", forall: "for all", exists: "there exists", ll: "is much less than", gg: "is much greater than", ":": "is to", and: "and", or: "or", not: "not",
  ",": ",", ";": ";", range: "to",
});

const skippedCommands = new Set([
  "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "middle", "displaystyle", "textstyle", "scriptstyle", "limits", "nolimits",
  ",", ";", ":", "!", " ", "quad", "qquad", "enspace", "thinspace", "medspace", "thickspace", "nonumber", "notag",
]);
const textCommands = new Set(["text", "textrm", "textit", "textbf", "textsf", "mbox", "mathrm", "operatorname", "mathit", "mathsf", "texttt"]);
const fontCommands = new Set(["mathbb", "mathbf", "boldsymbol", "bm", "mathcal", "mathfrak", "mathscr"]);
const accentCommands: Readonly<Record<string, string>> = Object.freeze({
  vec: "vector", overrightarrow: "vector", hat: "cap", widehat: "cap", bar: "bar", overline: "bar", dot: "dot", ddot: "double dot", tilde: "tilde", widetilde: "tilde", underline: "",
});

class LatexParser {
  private position = 0;
  constructor(private readonly tokens: readonly LatexToken[]) {}

  parse(): MathNode[] {
    return this.sequence(() => false);
  }

  private peek(offset = 0): LatexToken | undefined {
    return this.tokens[this.position + offset];
  }

  private isChar(token: LatexToken | undefined, ...texts: string[]): boolean {
    return token?.kind === "char" && texts.includes(token.text);
  }

  private isCommand(token: LatexToken | undefined, ...names: string[]): boolean {
    return token?.kind === "command" && names.includes(token.name);
  }

  /** Nodes until `stops` says the current token ends this sequence (the stop token isn't consumed). */
  private sequence(stops: (token: LatexToken) => boolean): MathNode[] {
    const nodes: MathNode[] = [];
    const lastAtom = (): Atom | undefined => {
      const last = nodes.at(-1);
      return last?.kind === "atom" ? last : undefined;
    };
    while (this.position < this.tokens.length) {
      const token = this.peek()!;
      if (stops(token)) break;
      this.position += 1;
      switch (token.kind) {
        case "number":
          nodes.push(atom({ kind: "number", text: token.text }));
          break;
        case "letter":
          nodes.push(atom({ kind: "letter", text: token.text, spoken: token.text }));
          break;
        case "open-brace":
          nodes.push(atom({ kind: "group", delimiter: "brace", body: this.untilCloseBrace() }));
          break;
        case "close-brace":
          break;
        case "char":
          this.character(token.text, nodes, lastAtom);
          break;
        case "command":
          this.command(token.name, nodes, lastAtom);
          break;
      }
    }
    return nodes;
  }

  private untilCloseBrace(): MathNode[] {
    const body = this.sequence((token) => token.kind === "close-brace");
    if (this.peek()?.kind === "close-brace") this.position += 1;
    return body;
  }

  private character(text: string, nodes: MathNode[], lastAtom: () => Atom | undefined): void {
    if (text === "^" || text === "_") {
      const target = lastAtom() ?? pushEmpty(nodes);
      const script = this.scriptArgument();
      if (text === "^") target.sup = script;
      else target.sub = script;
      return;
    }
    if (text === "'") {
      const target = lastAtom();
      if (target) target.primes += 1;
      return;
    }
    if (text === "!") {
      if (this.isChar(this.peek(), "=")) {
        this.position += 1;
        nodes.push({ kind: "operator", op: "ne" });
        return;
      }
      lastAtom()?.postfix.push("factorial");
      return;
    }
    if (text === "%") {
      lastAtom()?.postfix.push("percent");
      return;
    }
    if (text === "(" || text === "[") {
      const closers = text === "(" ? [")", "]"] : ["]", ")"];
      const body = this.sequence((token) => this.isChar(token, ...closers));
      if (this.isChar(this.peek(), ...closers)) this.position += 1;
      nodes.push(atom({ kind: "group", delimiter: text === "(" ? "paren" : "bracket", body }));
      return;
    }
    if (text === ")" || text === "]") return;
    if (text === "|") {
      // An absolute value runs to the next bar; a bar with no partner is "given" (P(A|B)).
      const closing = this.tokens.findIndex((token, index) => index >= this.position && (this.isChar(token, "|") || this.isCommand(token, "rvert")));
      if (closing === -1) {
        nodes.push({ kind: "operator", op: "given" });
        return;
      }
      const body = this.sequence((token) => this.isChar(token, "|") || this.isCommand(token, "rvert"));
      this.position += 1;
      nodes.push(atom({ kind: "group", delimiter: "abs", body }));
      return;
    }
    if (text === "&") {
      nodes.push({ kind: "operator", op: "," });
      return;
    }
    if (text === "<" && this.isChar(this.peek(), "=")) {
      this.position += 1;
      nodes.push({ kind: "operator", op: "le" });
      return;
    }
    if (text === ">" && this.isChar(this.peek(), "=")) {
      this.position += 1;
      nodes.push({ kind: "operator", op: "ge" });
      return;
    }
    if (text === "-" && this.isChar(this.peek(), ">")) {
      this.position += 1;
      nodes.push({ kind: "operator", op: "to" });
      return;
    }
    if (text === "~" || text === "." || text === "\"") return;
    nodes.push({ kind: "operator", op: text });
  }

  private command(name: string, nodes: MathNode[], lastAtom: () => Atom | undefined): void {
    if (skippedCommands.has(name)) {
      // \left. and \right. are invisible delimiters.
      if ((name === "left" || name === "right") && this.isChar(this.peek(), ".")) this.position += 1;
      return;
    }
    if (greekNames.has(name)) {
      nodes.push(atom({ kind: "letter", text: name, spoken: name.replace(/^var/, "").toLowerCase() }));
      return;
    }
    if (functionNames[name] !== undefined) {
      nodes.push(atom({ kind: "function", name }));
      return;
    }
    if (name === "int" || name === "iint" || name === "oint" || name === "sum" || name === "prod" || name === "lim") {
      nodes.push(atom({ kind: "big-operator", name: name === "iint" || name === "oint" ? "int" : name }));
      return;
    }
    if (textCommands.has(name)) {
      const text = this.rawArgument().trim();
      if (name === "operatorname" || name === "mathrm") {
        const lowered = text.toLowerCase();
        if (functionNames[text] !== undefined || functionNames[lowered] !== undefined) {
          nodes.push(atom({ kind: "function", name: functionNames[text] !== undefined ? text : lowered }));
          return;
        }
        if (/^[A-Za-z]$/.test(text)) {
          nodes.push(atom({ kind: "letter", text, spoken: text }));
          return;
        }
      }
      if (text) nodes.push(atom({ kind: "words", text }));
      return;
    }
    if (fontCommands.has(name)) {
      nodes.push(atom({ kind: "group", delimiter: "brace", body: this.argument() }));
      return;
    }
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
      const numerator = this.argument();
      const denominator = this.argument();
      nodes.push(atom({ kind: "fraction", numerator, denominator }));
      return;
    }
    if (name === "binom" || name === "dbinom" || name === "tbinom") {
      const top = this.argument();
      const bottom = this.argument();
      nodes.push(atom({ kind: "binomial", top, bottom }));
      return;
    }
    if (name === "sqrt") {
      let index: MathNode[] | undefined;
      if (this.isChar(this.peek(), "[")) {
        this.position += 1;
        index = this.sequence((token) => this.isChar(token, "]"));
        this.position += 1;
      }
      nodes.push(atom({ kind: "root", index, body: this.argument() }));
      return;
    }
    if (accentCommands[name] !== undefined) {
      nodes.push(atom({ kind: "accent", accent: name, body: this.argument() }));
      return;
    }
    if (name === "begin") {
      nodes.push(this.environment());
      return;
    }
    if (name === "end") {
      this.rawArgument();
      return;
    }
    if (name === "{" || name === "lbrace") {
      const body = this.sequence((token) => this.isCommand(token, "}", "rbrace"));
      this.position += 1;
      nodes.push(atom({ kind: "group", delimiter: "set", body }));
      return;
    }
    if (name === "}" || name === "rbrace" || name === "rvert" || name === "rangle" || name === "rceil" || name === "rfloor") return;
    if (name === "lvert" || name === "|" || name === "lVert" || name === "Vert") {
      const body = this.sequence((token) => this.isCommand(token, "rvert", "|", "rVert", "Vert") || this.isChar(token, "|"));
      this.position += 1;
      nodes.push(atom({ kind: "group", delimiter: "abs", body }));
      return;
    }
    if (name === "langle" || name === "lceil" || name === "lfloor") {
      const body = this.sequence((token) => this.isCommand(token, "rangle", "rceil", "rfloor"));
      this.position += 1;
      nodes.push(atom({ kind: "group", delimiter: "paren", body }));
      return;
    }
    if (name === "not") {
      const next = this.peek();
      if (this.isChar(next, "=")) {
        this.position += 1;
        nodes.push({ kind: "operator", op: "ne" });
      } else if (this.isCommand(next, "in")) {
        this.position += 1;
        nodes.push({ kind: "operator", op: "notin" });
      } else nodes.push({ kind: "operator", op: "not" });
      return;
    }
    if (name === "%") {
      lastAtom()?.postfix.push("percent");
      return;
    }
    if (name === "prime") {
      const target = lastAtom();
      if (target) target.primes += 1;
      return;
    }
    if (name === "infty") return void nodes.push(atom({ kind: "words", text: "infinity" }));
    if (name === "emptyset" || name === "varnothing") return void nodes.push(atom({ kind: "words", text: "phi" }));
    if (name === "partial") return void nodes.push(atom({ kind: "letter", text: "∂", spoken: "del" }));
    if (name === "nabla") return void nodes.push(atom({ kind: "words", text: "nabla" }));
    if (name === "dots" || name === "ldots" || name === "cdots" || name === "vdots" || name === "ddots") return void nodes.push(atom({ kind: "words", text: "…" }));
    if (name === "angle" || name === "measuredangle") return void nodes.push(atom({ kind: "prefix", text: "angle" }));
    if (name === "triangle") return void nodes.push(atom({ kind: "prefix", text: "triangle" }));
    if (name === "top" || name === "intercal" || name === "T") return void nodes.push(atom({ kind: "letter", text: "T", spoken: "T" }));
    if (name === "\\" || name === "cr") return void nodes.push({ kind: "operator", op: "," });
    if (operatorCommands[name] !== undefined) return void nodes.push({ kind: "operator", op: operatorCommands[name] });
    if (name === "color" || name === "textcolor") {
      this.rawArgument();
      return;
    }
    if (/^[A-Za-z]+$/.test(name)) nodes.push(atom({ kind: "words", text: name }));
  }

  /** A command's argument: a braced group, or the single next token. */
  private argument(): MathNode[] {
    const token = this.peek();
    if (!token) return [];
    if (token.kind === "open-brace") {
      this.position += 1;
      return this.untilCloseBrace();
    }
    this.position += 1;
    // A command that takes arguments of its own (\sqrt\frac12) reads them from here.
    if (token.kind === "command" && (token.name === "frac" || token.name === "sqrt" || accentCommands[token.name] !== undefined || fontCommands.has(token.name))) {
      const nodes: MathNode[] = [];
      this.command(token.name, nodes, () => undefined);
      return nodes;
    }
    return new LatexParser([token]).parse();
  }

  /** A superscript or subscript: a braced group, one token, or "-1"-style text written without braces. */
  private scriptArgument(): MathNode[] {
    const sign = this.peek();
    const value = this.peek(1);
    if (this.isChar(sign, "-", "+") && (value?.kind === "number" || value?.kind === "letter")) {
      this.position += 2;
      const operand = value.kind === "number" ? atom({ kind: "number", text: value.text }) : atom({ kind: "letter", text: value.text, spoken: value.text });
      return [{ kind: "operator", op: (sign as { text: string }).text }, operand];
    }
    if (this.isChar(sign, "'") || this.isCommand(sign, "prime")) {
      this.position += 1;
      return [atom({ kind: "words", text: "'" })];
    }
    return this.argument();
  }

  /** A braced argument as plain text (\text{cm}, \operatorname{LCM}, \begin{pmatrix}). */
  private rawArgument(): string {
    if (this.peek()?.kind !== "open-brace") return "";
    this.position += 1;
    let depth = 1;
    let text = "";
    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position];
      this.position += 1;
      if (token.kind === "open-brace") depth += 1;
      if (token.kind === "close-brace") {
        depth -= 1;
        if (depth === 0) break;
      }
      text += token.kind === "command" ? `\\${token.name}` : token.kind === "open-brace" ? "{" : token.kind === "close-brace" ? "}" : ` ${token.text}`.replace(/^ (?=[A-Za-z])/, "");
    }
    return text.replace(/\s+/g, " ");
  }

  private environment(): MathNode {
    const name = this.rawArgument().replace(/\s+/g, "");
    if (name === "array" && this.peek()?.kind === "open-brace") this.rawArgument();
    const rows: MathNode[][][] = [[[]]];
    while (this.position < this.tokens.length && !this.isCommand(this.peek(), "end")) {
      const cell = this.sequence((token) => this.isChar(token, "&") || this.isCommand(token, "\\", "end", "cr"));
      rows.at(-1)!.at(-1)!.push(...cell);
      const separator = this.peek();
      if (this.isChar(separator, "&")) {
        this.position += 1;
        rows.at(-1)!.push([]);
      } else if (this.isCommand(separator, "\\", "cr")) {
        this.position += 1;
        rows.push([[]]);
      }
    }
    if (this.isCommand(this.peek(), "end")) {
      this.position += 1;
      this.rawArgument();
    }
    const filled = rows.filter((row) => row.some((cell) => cell.length > 0));
    return atom({ kind: "matrix", rows: filled, isDeterminant: name === "vmatrix" || name === "Vmatrix" });
  }
}

function atom(base: Base): Atom {
  return { kind: "atom", base, primes: 0, postfix: [] };
}

function pushEmpty(nodes: MathNode[]): Atom {
  const empty = atom({ kind: "group", delimiter: "brace", body: [] });
  nodes.push(empty);
  return empty;
}

// MARK: Speaking the tree

/** Function letters: f(x) is "f of x", P(A) is "P of A"; a(b + c) is "a into b plus c". */
const functionLetters = new Set(["f", "g", "h", "p", "q", "F", "G", "H", "P", "Q"]);

function isGroup(node: MathNode | undefined, ...delimiters: string[]): node is Atom & { base: Extract<Base, { kind: "group" }> } {
  return node?.kind === "atom" && node.base.kind === "group" && (delimiters.length === 0 || delimiters.includes(node.base.delimiter));
}

/** A node list with an operator at its top level: "x + 1" is compound, "2x" and "x²" aren't. */
function isCompound(nodes: readonly MathNode[]): boolean {
  if (nodes.some((node) => node.kind === "operator")) return true;
  if (nodes.length === 1 && isGroup(nodes[0], "brace", "paren", "bracket")) return isCompound(nodes[0].base.body);
  return nodes.length === 1 && nodes[0].kind === "atom" && nodes[0].base.kind === "fraction";
}

function isSimpleOperand(nodes: readonly MathNode[]): boolean {
  if (nodes.length !== 1 || nodes[0].kind !== "atom") return false;
  const only = nodes[0];
  if (only.sup || only.sub || only.primes || only.postfix.length) return false;
  if (only.base.kind === "group" && only.base.delimiter === "brace") return isSimpleOperand(only.base.body);
  return only.base.kind === "number" || only.base.kind === "letter";
}

/** The single letter or number a node list is, or undefined. */
function plainValue(nodes: readonly MathNode[] | undefined): string | undefined {
  if (!nodes) return undefined;
  if (nodes.length === 2 && nodes[0].kind === "operator" && nodes[0].op === "-") {
    const rest = plainValue(nodes.slice(1));
    return rest === undefined ? undefined : `-${rest}`;
  }
  if (nodes.length !== 1 || nodes[0].kind !== "atom" || nodes[0].sup || nodes[0].sub || nodes[0].primes) return undefined;
  const base = nodes[0].base;
  if (base.kind === "number") return base.text;
  if (base.kind === "letter") return base.text;
  if (base.kind === "group" && base.delimiter === "brace") return plainValue(base.body);
  if (base.kind === "words") return base.text;
  return undefined;
}

class Speaker {
  speak(nodes: readonly MathNode[], context: { inSet?: boolean } = {}): string {
    const words: string[] = [];
    const isMapping = nodes.length >= 4 && nodes[1]?.kind === "operator" && nodes[1].op === ":" && nodes[0].kind === "atom" && nodes[0].base.kind === "letter" && nodes.some((node) => node.kind === "operator" && node.op === "to");
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      const previous = nodes[index - 1];
      if (node.kind === "operator") {
        words.push(this.operator(node.op, previous, nodes[index + 1], context, isMapping));
        continue;
      }
      // Two operands side by side: a product. Said "into" before a bracket ("2(x + 3)", "(x + 1)(x - 1)"), else just run on ("2x").
      if (previous?.kind === "atom" && isGroup(node, "paren", "bracket") && !this.appliesFunction(previous)) words.push("into");
      // And after a bracket with an operator in it: (n − 1)d is "n minus one into d".
      else if (isGroup(previous, "paren", "bracket") && isCompound(previous.base.body) && previous.sup === undefined) words.push("into");

      const base = node.base;
      if (base.kind === "function") {
        index = this.functionCall(node, nodes, index, words);
        continue;
      }
      if (base.kind === "big-operator") {
        words.push(this.bigOperator(node));
        continue;
      }
      if (base.kind === "letter" && functionLetters.has(base.text) && isGroup(nodes[index + 1], "paren")) {
        // f(x) is "f of x", f⁻¹(x) "f inverse of x"; f′(x) is "f dash x".
        const argument = (nodes[index + 1] as Atom & { base: Extract<Base, { kind: "group" }> }).base.body;
        const name = this.atom(node);
        words.push(node.primes > 0 ? `${name} ${this.speak(argument)}` : `${name} of ${this.speak(argument)}`);
        index += 1;
        continue;
      }
      if (isOperatorAbbreviation(node) && isGroup(nodes[index + 1], "paren")) {
        words.push(`${this.atom(node)} of ${this.speak((nodes[index + 1] as Atom & { base: Extract<Base, { kind: "group" }> }).base.body)}`);
        index += 1;
        continue;
      }
      if (base.kind === "fraction" && isDerivativeOperator(base) && nodes[index + 1]?.kind === "atom") {
        words.push(`${this.atom(node)} of`);
        continue;
      }
      if (base.kind === "words" && base.text === "…") {
        words.push(previous === undefined || (previous.kind === "operator" && previous.op === ",") ? "and so on" : "dot dot dot");
        continue;
      }
      words.push(this.atom(node, context));
    }
    return tidy(words.join(" "));
  }

  /** No "into" after these: sin(x), the integral of (…), d/dx (x²). */
  private appliesFunction(previous: Atom): boolean {
    return previous.base.kind === "function" || previous.base.kind === "big-operator" || (previous.base.kind === "fraction" && isDerivativeOperator(previous.base));
  }

  private operator(op: string, previous: MathNode | undefined, next: MathNode | undefined, context: { inSet?: boolean }, isMapping: boolean): string {
    if (op === ":") {
      if (isMapping) return "from";
      if (context.inSet) return "such that";
    }
    if (op === "to" && isMapping) return "to";
    // Between two vectors, a dot or cross product.
    const isVector = (node: MathNode | undefined) => node?.kind === "atom" && node.base.kind === "accent" && accentCommands[node.base.accent] === "vector";
    if ((op === "cdot" || op === "times") && isVector(previous) && isVector(next)) return op === "cdot" ? "dot" : "cross";
    if (op === "-" && previous === undefined && next === undefined) return "minus";
    return operatorWords[op] ?? op;
  }

  /** sin x, sin²x, sin⁻¹x, log₂ 8, lim_{x→0}: the function's name and powers, then its argument. Returns the last index used. */
  private functionCall(node: Atom, nodes: readonly MathNode[], index: number, words: string[]): number {
    const name = (node.base as Extract<Base, { kind: "function" }>).name;
    let spoken = functionNames[name] ?? name;
    const power = plainValue(node.sup);
    if (power === "-1") spoken += " inverse";
    else if (power === "2") spoken += " squared";
    else if (power === "3") spoken += " cubed";
    else if (node.sup) spoken += ` to the power ${this.speak(node.sup)}`;
    if (node.primes) spoken += ` ${dashes(node.primes)}`;
    const next = nodes[index + 1];
    let argument = "";
    let used = index;
    if (isGroup(next, "paren", "bracket")) {
      const body = next.base.body;
      argument = isCompound(body) ? `of ${this.speak(body)}` : this.speak(body);
      used = index + 1;
    } else if (node.sub && (name === "log" || name === "lg") && next?.kind === "atom") {
      argument = this.atom(next);
      used = index + 1;
    }
    if (node.sub && (name === "log" || name === "lg")) {
      words.push(`${spoken}${argument ? ` ${argument}` : ""} to the base ${this.speak(node.sub)}`);
      return used;
    }
    words.push(argument ? `${spoken} ${argument}` : spoken);
    return used;
  }

  private bigOperator(node: Atom): string {
    const name = (node.base as Extract<Base, { kind: "big-operator" }>).name;
    if (name === "lim") return node.sub ? `limit ${this.speak(node.sub)}` : "limit";
    const said = name === "int" ? "integral" : name === "sum" ? "summation" : "product";
    if (node.sub && node.sup) return `${said} from ${this.speak(node.sub)} to ${this.speak(node.sup)} of`;
    if (node.sub) return `${said} over ${this.speak(node.sub)} of`;
    return `${said} of`;
  }

  /** One atom with its scripts, primes and postfix. */
  atom(node: Atom, context: { inSet?: boolean } = {}): string {
    let spoken = this.base(node.base, context);
    const baseIsCompound = (node.base.kind === "group" && node.base.delimiter !== "abs" && isCompound(node.base.body)) || node.base.kind === "fraction";
    if (node.base.kind === "group" && node.base.body.length === 0 && node.sup) {
      // A superscript before a letter, as in ⁿCᵣ: just the superscript.
      return this.speak(node.sup);
    }
    if (node.primes) spoken += ` ${dashes(node.primes)}`;
    if (node.sub) spoken += ` ${this.speak(node.sub)}`;
    if (node.sup) spoken += this.power(node, baseIsCompound);
    for (const postfix of node.postfix) spoken += postfix === "factorial" ? " factorial" : " percent";
    return spoken;
  }

  private power(node: Atom, baseIsCompound: boolean): string {
    const exponent = plainValue(node.sup);
    const supNodes = node.sup!;
    const whole = baseIsCompound ? " whole" : "";
    // x^\circ: degrees.
    if (supNodes.length === 1 && supNodes[0].kind === "operator" && supNodes[0].op === "circ") return plainValue([atom(node.base)]) === "1" ? " degree" : " degrees";
    if (exponent === "'") return " dash";
    const baseLetter = node.base.kind === "letter" ? node.base.text : undefined;
    const isMatrixLike = (baseLetter !== undefined && /^[A-Z]$/.test(baseLetter)) || node.base.kind === "matrix";
    if (exponent === "T" && isMatrixLike) return " transpose";
    if (exponent === "-1" && (isMatrixLike || (baseLetter !== undefined && functionLetters.has(baseLetter)))) return " inverse";
    if (exponent === "2") return `${whole} squared`;
    if (exponent === "3") return `${whole} cubed`;
    return `${whole} to the power ${this.speak(supNodes)}`;
  }

  private base(base: Base, context: { inSet?: boolean }): string {
    switch (base.kind) {
      case "number":
        return spokenNumber(base.text);
      case "letter":
        return base.spoken;
      case "function":
        return functionNames[base.name] ?? base.name;
      case "big-operator":
        return base.name === "int" ? "integral" : base.name === "sum" ? "summation" : base.name === "prod" ? "product" : "limit";
      case "group": {
        if (base.delimiter === "abs") return isCompound(base.body) ? `mod of ${this.speak(base.body)}` : `mod ${this.speak(base.body)}`;
        return this.speak(base.body, { inSet: base.delimiter === "set" || context.inSet });
      }
      case "fraction":
        return `${this.speak(base.numerator)} by ${this.speak(base.denominator)}`;
      case "root": {
        const index = plainValue(base.index);
        const body = this.speak(base.body);
        if (index === undefined || index === "2") return isSimpleOperand(base.body) ? `root ${body}` : `root of ${body}`;
        if (index === "3") return `cube root of ${body}`;
        return `${/^\d+$/.test(index) ? spokenOrdinal(Number(index)) : `${index}-th`} root of ${body}`;
      }
      case "accent": {
        const body = this.speak(base.body);
        const said = accentCommands[base.accent];
        if (said === "vector") return `vector ${body}`;
        if (base.accent === "overline" && !isSimpleOperand(base.body)) return body;
        return said ? `${body} ${said}` : body;
      }
      case "binomial":
        return `${this.speak(base.top)} C ${this.speak(base.bottom)}`;
      case "matrix": {
        const rows = base.rows.map((row) => row.map((cell) => this.speak(cell)).join(", ")).join("; ");
        return `the ${base.isDeterminant ? "determinant" : "matrix"} with rows ${rows}`;
      }
      case "words":
        return base.text === "'" ? "dash" : spaceCapitals(base.text);
      case "prefix":
        return base.text;
    }
  }
}

function isOperatorAbbreviation(node: Atom): boolean {
  return node.base.kind === "words" && operatorAbbreviations.has(node.base.text);
}

/** d/dx: a fraction whose top is just d. */
function isDerivativeOperator(base: Extract<Base, { kind: "fraction" }>): boolean {
  const top = base.numerator;
  return top.length === 1 && top[0].kind === "atom" && top[0].base.kind === "letter" && top[0].base.text === "d";
}

function dashes(count: number): string {
  return count === 1 ? "dash" : count === 2 ? "double dash" : count === 3 ? "triple dash" : `${spokenNumber(String(count))} dashes`;
}

/** "ABC" → "A B C", so a voice says the letters, not a word. Ordinary words are kept. */
function spaceCapitals(text: string): string {
  return /^[A-Z]{2,4}$/.test(text) && !operatorAbbreviations.has(text) ? [...text].join(" ") : text;
}

function tidy(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\s+([,;])/g, "$1")
    .replace(/([,;])(?=\S)/g, "$1 ")
    .trim();
}

/** A LaTeX expression as spoken English ("\frac{3}{4}" → "three by four"). */
export function spokenLatex(latex: string): string {
  return new Speaker().speak(new LatexParser(tokeniseLatex(latex)).parse());
}

// MARK: Plain-text notation

const superscripts: Readonly<Record<string, string>> = Object.freeze({
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "-", "⁼": "=", "⁽": "(", "⁾": ")",
  "ⁿ": "n", "ⁱ": "i", "ˣ": "x", "ʸ": "y", "ᵀ": "T", "ᵃ": "a", "ᵇ": "b", "ᵐ": "m", "ᵏ": "k",
});
const subscripts: Readonly<Record<string, string>> = Object.freeze({
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "₊": "+", "₋": "-", "₌": "=", "₍": "(", "₎": ")",
  "ₐ": "a", "ₑ": "e", "ₒ": "o", "ₓ": "x", "ₙ": "n", "ᵢ": "i", "ⱼ": "j", "ₖ": "k", "ₘ": "m", "ᵣ": "r", "ₜ": "t",
});
const plainFunctionWords = new Set(["sin", "cos", "tan", "cot", "sec", "cosec", "csc", "log", "ln", "exp", "lim", "det", "max", "min", "sinh", "cosh", "tanh"]);
/** Units written after a number ("5cm", "10 kg"): words, not variables. */
const unitWords = new Set(["cm", "mm", "km", "m", "kg", "g", "mg", "l", "ml", "s", "h", "hr", "hrs", "min", "sec", "kmph", "cm²", "rs"]);
const ordinalSuffixes = new Set(["st", "nd", "rd", "th"]);

type PlainRole = "operand" | "variable" | "function" | "differential" | "symbol" | "bracket" | "comma" | "space" | "text";

interface PlainToken {
  text: string;
  kind: "latin" | "number" | "maths" | "superscript" | "subscript" | "space" | "indic" | "ordinal" | "time" | "rupee" | "other";
  role: PlainRole;
}

const plainTokenPattern = new RegExp(
  [
    "(₹\\s?\\d+(?:,\\d+)*(?:\\.\\d+)?)", // a rupee amount
    "(\\b(?:[01]?\\d|2[0-3]):[0-5]\\d\\b(?!:))", // a clock time, 10:30
    "(\\d+(?:st|nd|rd|th)\\b)", // an ordinal, 2nd
    "(\\d{1,3}(?:,\\d{2})*,\\d{3}(?![\\d,])|\\d{1,3}(?:,\\d{3})+(?![\\d,])|\\d*\\.\\d+|\\d+)", // a number, grouped Indian or Western style
    "([A-Za-z]+)",
    `([${Object.keys(superscripts).join("")}]+)`,
    `([${Object.keys(subscripts).join("")}]+)`,
    `([${Object.keys(unicodeCommands).join("")}${Object.keys(unicodeCharacters).join("")}°√∛∜+\\-=<>/*^_!%|'()\\[\\]:–])`,
    "([ \\t\\u00A0]+)",
    "([\\u0C80-\\u0CFF\\u0900-\\u097F\\u200C\\u200D]+)",
    "([\\s\\S])",
  ].join("|"),
  "gu",
);

function tokenisePlain(text: string): PlainToken[] {
  const tokens: PlainToken[] = [];
  for (const match of text.matchAll(plainTokenPattern)) {
    const [whole, rupee, time, ordinal, number, latin, superscript, subscript, maths, space, indic] = match;
    const push = (kind: PlainToken["kind"], role: PlainRole) => tokens.push({ text: whole, kind, role });
    if (rupee) push("rupee", "text");
    else if (time) push("time", "text");
    else if (ordinal) push("ordinal", "text");
    else if (number) push("number", "operand");
    else if (latin) push("latin", "text");
    else if (superscript) push("superscript", "symbol");
    else if (subscript) push("subscript", "symbol");
    else if (maths) push("maths", "symbol");
    else if (space) push("space", "space");
    else if (indic) push("indic", "text");
    else push("other", "text");
  }
  return tokens;
}

/** Decides each token's part in the notation, now that its neighbours are known. */
function assignRoles(tokens: PlainToken[]): void {
  const isLetterish = (token: PlainToken | undefined) => token?.kind === "latin" || token?.kind === "indic";
  const nonSpace = (index: number, step: 1 | -1) => {
    let position = index + step;
    while (tokens[position]?.kind === "space") position += step;
    return tokens[position];
  };
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    if (token.kind === "number") {
      // 5ನೇ, 2ರಿಂದ, 5वाँ: grammar, read by the voice in that language. A list marker ("1. ") is the app's to drop.
      if (next?.kind === "indic") token.role = "text";
      if (next?.text === "." && /^\s/.test(tokens[index + 2]?.text ?? "") && (index === 0 || /\n\s*$/.test(previous?.text ?? ""))) token.role = "text";
      return;
    }
    if (token.kind === "latin") {
      const word = token.text;
      // Letters run together after a number or before a power are variables multiplied: 2ab, xy². Not next to an operator: "and/or".
      const gluedToMaths = previous?.kind === "number" || next?.kind === "superscript" || next?.kind === "subscript";
      if (word.length === 1) token.role = "variable";
      else if (plainFunctionWords.has(word)) token.role = "function";
      else if (operatorAbbreviations.has(word) && next?.text === "(") token.role = "function";
      else if (/^d[a-z]$/.test(word) && (next?.text === "/" || previous?.text === "/")) token.role = "differential";
      else if (unitWords.has(word.toLowerCase())) token.role = "text";
      else if (word.length <= 3 && /^[a-z]+$/.test(word) && gluedToMaths && previous?.kind !== "latin") token.role = "variable";
      return;
    }
    if (token.kind === "maths") {
      const text = token.text;
      if ((text === "-" || text === "–" || text === "'") && isLetterish(previous) && isLetterish(next) && !(previous?.text.length === 1 && next?.text.length === 1 && previous.kind === "latin" && next.kind === "latin")) {
        token.role = "text"; // x-axis, self-check, x-ನಿರ್ದೇಶಾಂಕ
      } else if (text === "(" || text === ")" || text === "[" || text === "]") token.role = "bracket";
      else if (text === ":") token.role = isOperandToken(nonSpace(index, -1)) && isOperandToken(nonSpace(index, 1)) ? "symbol" : "text";
      else if (text === "/" && (previous?.kind === "latin" && previous.text.length > 1 && previous.role === "text") && next?.kind === "latin") token.role = "text"; // and/or
      else if (text === "*" && !(isOperandToken(nonSpace(index, -1)) && isOperandToken(nonSpace(index, 1)))) token.role = "text"; // markdown emphasis
      else if (text === "!" && !(previous?.role === "operand" || previous?.role === "variable" || previous?.text === ")")) token.role = "text";
      else if (text === "_" && !(previous?.kind === "latin" && previous.text.length === 1)) token.role = "text";
      else if (text === "'" && !(previous?.kind === "latin" && previous.text.length === 1) && previous?.text !== ")") token.role = "text";
      return;
    }
    if (token.kind === "other" && token.text === "," && /\d/.test(previous?.text ?? "")) token.role = "comma";
  });
}

function isOperandToken(token: PlainToken | undefined): boolean {
  return token !== undefined && (token.role === "operand" || token.role === "variable" || token.text === ")" || token.kind === "superscript");
}

/** Whether a run of tokens is notation worth saying: a number, a symbol, or a function applied to something. */
function isNotation(run: readonly PlainToken[]): boolean {
  if (run.some((token) => token.role === "operand" || token.role === "symbol")) return true;
  return run.some((token) => token.role === "function") && run.some((token) => token.role === "variable" || token.role === "bracket");
}

/** The notation in plain text, said aloud; everything else as it was. */
function verbalizePlain(text: string): string {
  const tokens = tokenisePlain(text);
  assignRoles(tokens);
  let output = "";
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.kind === "ordinal") {
      output += spokenOrdinal(Number(token.text.replace(/\D/g, "")));
      index += 1;
      continue;
    }
    if (token.kind === "time") {
      const [hours, minutes] = token.text.split(":");
      output += minutes === "00" ? `${spokenNumber(hours)} o'clock` : `${spokenNumber(hours)} ${Number(minutes) < 10 ? `oh ${spokenNumber(String(Number(minutes)))}` : spokenNumber(minutes)}`;
      index += 1;
      continue;
    }
    if (token.kind === "rupee") {
      const amount = token.text.replace(/[₹\s]/g, "");
      output += `${spokenNumber(amount)} ${amount === "1" ? "rupee" : "rupees"}`;
      index += 1;
      continue;
    }
    if (token.role === "text" || token.role === "space" || token.role === "comma") {
      output += token.text;
      index += 1;
      continue;
    }
    // The longest run of notation from here: notation tokens, with single spaces and bracketed commas between them.
    let end = index;
    let depth = 0;
    let lastNotation = index;
    while (end < tokens.length) {
      const current = tokens[end];
      if (current.role === "space") {
        end += 1;
        continue;
      }
      if (current.role === "comma" && depth === 0) break;
      if (current.role === "text" || current.kind === "ordinal" || current.kind === "time" || current.kind === "rupee") break;
      if (current.text === "(" || current.text === "[") depth += 1;
      if (current.text === ")" || current.text === "]") {
        if (depth === 0) break;
        depth -= 1;
      }
      lastNotation = end;
      end += 1;
    }
    let run = tokens.slice(index, lastNotation + 1);
    run = trimUnbalancedBrackets(run);
    if (run.length === 0) {
      output += token.text;
      index += 1;
      continue;
    }
    const runStart = tokens.indexOf(run[0], index);
    for (let position = index; position < runStart; position += 1) output += tokens[position].text;
    if (isNotation(run)) output = joinSpoken(output, spokenLatex(plainRunToLatex(run)));
    else output += run.map((part) => part.text).join("");
    const following = tokens[runStart + run.length];
    if (isNotation(run) && (following?.kind === "latin" || following?.kind === "indic")) output += " ";
    index = runStart + run.length;
  }
  return output;
}

/** Drops brackets at the ends of a run that have no partner inside it: "(ಅಂದರೆ x = 2)" keeps only "x = 2". */
function trimUnbalancedBrackets(run: PlainToken[]): PlainToken[] {
  let trimmed = run;
  for (let pass = 0; pass < 4; pass += 1) {
    const opens = trimmed.filter((token) => token.text === "(" || token.text === "[").length;
    const closes = trimmed.filter((token) => token.text === ")" || token.text === "]").length;
    if (opens > closes && (trimmed[0]?.text === "(" || trimmed[0]?.text === "[")) trimmed = trimmed.slice(1);
    else if (closes > opens && (trimmed.at(-1)?.text === ")" || trimmed.at(-1)?.text === "]")) trimmed = trimmed.slice(0, -1);
    else break;
    while (trimmed[0]?.role === "space") trimmed = trimmed.slice(1);
    while (trimmed.at(-1)?.role === "space") trimmed = trimmed.slice(0, -1);
  }
  while (trimmed.at(-1)?.role === "space") trimmed = trimmed.slice(0, -1);
  return trimmed;
}

/** A run of plain notation rewritten as LaTeX for the one reader: x² → x^{2}, √(x+1) → \sqrt{(x+1)}, sin → \sin. */
function plainRunToLatex(run: readonly PlainToken[]): string {
  let latex = "";
  for (let index = 0; index < run.length; index += 1) {
    const token = run[index];
    const text = token.text;
    switch (token.kind) {
      case "number":
        latex += ` ${text.replace(/,/g, "")} `;
        break;
      case "superscript":
        latex += `^{${[...text].map((character) => superscripts[character]).join("")}}`;
        break;
      case "subscript":
        latex += `_{${[...text].map((character) => subscripts[character]).join("")}}`;
        break;
      case "latin":
        if (token.role === "function") latex += plainFunctionWords.has(text) ? ` \\${text} ` : ` \\operatorname{${text}} `;
        else if (token.role === "differential" || (token.role === "variable" && text.length > 1)) latex += ` ${[...text].join(" ")} `;
        else latex += ` ${text} `;
        break;
      case "maths": {
        if (text === "√" || text === "∛" || text === "∜") {
          const { operand, length } = rootOperand(run, index + 1);
          latex += `\\sqrt${text === "∛" ? "[3]" : text === "∜" ? "[4]" : ""}{${operand}}`;
          index += length;
        } else if (text === "–") latex += " \\range ";
        else if (unicodeCommands[text]) latex += ` \\${unicodeCommands[text]} `;
        else if (unicodeCharacters[text]) latex += unicodeCharacters[text];
        else if (text === "°") latex += "^{\\circ}";
        else if (text === "%") latex += "\\%";
        else latex += text;
        break;
      }
      default:
        latex += text;
    }
  }
  return latex;
}

/** What a √ applies to in plain text: digits, a letter (with its superscript), or a bracket. */
function rootOperand(run: readonly PlainToken[], start: number): { operand: string; length: number } {
  const first = run[start];
  if (!first) return { operand: "", length: 0 };
  if (first.text === "(") {
    let depth = 0;
    for (let index = start; index < run.length; index += 1) {
      if (run[index].text === "(") depth += 1;
      if (run[index].text === ")") depth -= 1;
      if (depth === 0) return { operand: plainRunToLatex(run.slice(start, index + 1)), length: index - start + 1 };
    }
  }
  const length = run[start + 1]?.kind === "superscript" ? 2 : 1;
  return { operand: plainRunToLatex(run.slice(start, start + length)), length };
}

// MARK: The entry point

const latexSpanPattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;

/**
 * The text as a voice should say it: LaTeX spans and plain notation become
 * Indian classroom English; every other word, in any language, is kept.
 */
export function verbalizeNotationForSpeech(text: string): string {
  const normalised = text.normalize("NFC");
  let output = "";
  let cursor = 0;
  for (const match of normalised.matchAll(latexSpanPattern)) {
    output = joinSpoken(output, verbalizePlain(normalised.slice(cursor, match.index)));
    output = joinSpoken(output, spokenLatex(match[1] ?? match[2] ?? match[3] ?? match[4]));
    cursor = match.index + match[0].length;
  }
  return joinSpoken(output, verbalizePlain(normalised.slice(cursor)));
}

/** Appends spoken words, with a space where they'd otherwise run into a word ("5cm" → "five cm"). */
function joinSpoken(before: string, after: string): string {
  if (!before || !after) return before + after;
  const letter = /[\p{L}\p{M}\d]/u;
  return letter.test(before.at(-1)!) && letter.test(after[0]) ? `${before} ${after}` : before + after;
}
