// Which glossary terms a tutor step is about (explanation-pipeline.md §3, "The
// terms"), and every form of a word answer the answer guard must hold back
// (§6 rule 3).
//
// A step's terms are the skill's `key_terms` (glossary ids on the skill, a
// graph field still to add), plus any term found in the step's English. Found
// means a whole-word match of one of the term's English forms, plurals and
// British/American spellings included, longest first, so "common difference"
// wins over "difference". Some English words name several terms ("median",
// "degree", "tangent"): those are settled by the skill's key terms, then by
// the strands of the other terms in the step, and left out when that doesn't
// decide, because a wrong gloss teaches the wrong word.

import { escapeRegExp, findIndicForm, scriptOfCharacter } from "./indicScript.js";
import type { GlossaryTerm } from "./languageTypes.js";

/** What termsForStep needs of a skill: its key terms, as glossary ids. */
export interface StepSkill {
  keyTerms?: readonly string[];
}

/** The step's terms: the skill's key terms first, in their order, then the others the step's English uses, in reading order. */
export function termsForStep(skill: StepSkill, stepEnglishText: string, glossary: readonly GlossaryTerm[]): GlossaryTerm[] {
  const index = glossaryIndex(glossary);
  const keyTerms = (skill.keyTerms ?? []).map((id) => index.byId.get(id)).filter((term): term is GlossaryTerm => term !== undefined);
  const found = findTermsInEnglishText(stepEnglishText, glossary, { preferredIds: new Set(keyTerms.map((term) => term.id)), strandHints: keyTerms.map((term) => term.strand) });
  const result: GlossaryTerm[] = [];
  for (const term of [...keyTerms, ...found]) if (!result.includes(term)) result.push(term);
  return result;
}

export interface FindTermsOptions {
  /** Ids that win when a word names several terms (the skill's key terms). */
  preferredIds?: ReadonlySet<string>;
  /** Strands that count toward settling an ambiguous word (the key terms' strands). */
  strandHints?: readonly string[];
}

/** The glossary terms an English text uses, in order of first use. LaTeX ($…$) is skipped. */
export function findTermsInEnglishText(text: string, glossary: readonly GlossaryTerm[], options: FindTermsOptions = {}): GlossaryTerm[] {
  const index = glossaryIndex(glossary);
  const prose = matchableProse(text);
  type Hit = { start: number; end: number; terms: GlossaryTerm[] };
  const hits: Hit[] = [];
  const taken: Array<[number, number]> = [];
  // Longest forms first, so a longer term claims its words before a shorter one inside it.
  for (const entry of index.forms) {
    for (const match of prose.matchAll(entry.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (taken.some(([takenStart, takenEnd]) => start < takenEnd && end > takenStart)) continue;
      // A bracket read as a phrase ("degree of the polynomial") settles which degree, but its own words
      // ("polynomial") are still a term: it claims only the term's words.
      taken.push([start, entry.claimsOnly === undefined ? end : start + entry.claimsOnly]);
      hits.push({ start, end, terms: entry.terms });
    }
  }
  hits.sort((first, second) => first.start - second.start);

  const strandVotes = new Map<string, number>();
  for (const strand of options.strandHints ?? []) strandVotes.set(strand, (strandVotes.get(strand) ?? 0) + 1);
  for (const hit of hits) if (hit.terms.length === 1) strandVotes.set(hit.terms[0].strand, (strandVotes.get(hit.terms[0].strand) ?? 0) + 1);

  const result: GlossaryTerm[] = [];
  for (const hit of hits) {
    const term = hit.terms.length === 1 ? hit.terms[0] : settleAmbiguousWord(hit.terms, options.preferredIds, strandVotes);
    if (term && !result.includes(term)) result.push(term);
  }
  return result;
}

function settleAmbiguousWord(terms: readonly GlossaryTerm[], preferredIds: ReadonlySet<string> | undefined, strandVotes: ReadonlyMap<string, number>): GlossaryTerm | undefined {
  const preferred = terms.filter((term) => preferredIds?.has(term.id));
  if (preferred.length === 1) return preferred[0];
  const scored = terms.map((term) => ({ term, votes: strandVotes.get(term.strand) ?? 0 })).sort((first, second) => second.votes - first.votes);
  if (scored[0].votes > 0 && scored[0].votes > scored[1].votes) return scored[0].term;
  return undefined;
}

// MARK: The index

interface FormEntry {
  form: string;
  pattern: RegExp;
  terms: GlossaryTerm[];
  /** For "median of a triangle" (the entry's bracket as a phrase): the length of "median", the part it claims. */
  claimsOnly?: number;
}

interface GlossaryIndex {
  byId: Map<string, GlossaryTerm>;
  /** Every English form, longest first. */
  forms: FormEntry[];
}

const indexes = new WeakMap<readonly GlossaryTerm[], GlossaryIndex>();

function glossaryIndex(glossary: readonly GlossaryTerm[]): GlossaryIndex {
  const cached = indexes.get(glossary);
  if (cached) return cached;
  const byId = new Map(glossary.map((term) => [term.id, term]));
  const byForm = new Map<string, FormEntry>();
  for (const term of glossary) {
    for (const form of term.englishForms) {
      const key = isAbbreviation(form) ? form : form.toLowerCase();
      const entry: FormEntry = byForm.get(key) ?? { form, pattern: englishFormPattern(form), terms: [] };
      if (!entry.terms.includes(term)) entry.terms.push(term);
      const base = term.englishForms[0];
      if (form !== base && form.startsWith(`${base} `) && term.english.includes(`(${form.slice(base.length + 1)})`)) entry.claimsOnly = base.length;
      byForm.set(key, entry);
    }
  }
  const forms = [...byForm.values()].sort((first, second) => second.form.length - first.form.length);
  const index = { byId, forms };
  indexes.set(glossary, index);
  return index;
}

/** "LCM", "AP", "HCF": matched in capitals only, so "ap" in a word never counts. */
function isAbbreviation(form: string): boolean {
  return /^[A-Z]{2,5}$/.test(form);
}

/**
 * A whole-word, case-insensitive pattern for an English form: spaces and
 * hyphens interchangeable, the last word in the plural, and -isation/-ization,
 * centre/center either way.
 */
export function englishFormPattern(form: string, flags = "g"): RegExp {
  if (isAbbreviation(form)) return new RegExp(`(?<![A-Za-z])${form}s?(?![A-Za-z])`, flags.replace("i", ""));
  const words = form.split(/[\s-]+/);
  const last = words.pop()!;
  const parts = [...words.map(spellingVariants), pluralVariants(last)];
  return new RegExp(`(?<![A-Za-z])${parts.join("[\\s-]+")}(?![A-Za-z])`, flags.includes("i") ? flags : `${flags}i`);
}

function spellingVariants(word: string): string {
  // "degree of a polynomial" is also "degree of the polynomial".
  if (/^(?:a|an|the)$/i.test(word)) return "(?:a|an|the)";
  return escapeRegExp(word)
    .replace(/is(ation|e|ed|ing)$/i, "i[sz]$1")
    .replace(/tre$/i, "t(?:re|er)")
    .replace(/'/g, "['’]");
}

const irregularPlurals: Readonly<Record<string, string>> = Object.freeze({
  matrix: "matrices", vertex: "vertices", radius: "radii", axis: "axes", locus: "loci", formula: "formulae", index: "indices",
  rhombus: "rhombi", focus: "foci", hyperbola: "hyperbolae", parabola: "parabolae", minimum: "minima", maximum: "maxima",
});

function pluralVariants(word: string): string {
  const base = spellingVariants(word);
  const lower = word.toLowerCase();
  const alternatives = [`${base}s?`];
  if (/(?:s|x|z|ch|sh)$/i.test(word)) alternatives.push(`${base}es`);
  if (/[^aeiou]y$/i.test(word)) alternatives.push(`${escapeRegExp(word.slice(0, -1))}ies`);
  if (irregularPlurals[lower]) alternatives.push(irregularPlurals[lower]);
  return `(?:${alternatives.join("|")})`;
}

/**
 * Everyday English that uses a term's word for something else ("in order
 * to", "this means", "a range of", both sides of an equation): not the
 * term, so not glossed.
 */
const everydayPhrases =
  /\b(?:in order(?: to)?|in terms of|sets? up|a series of|a range of|a similar|means|meaning|at this point|the point is|points? out|to some degree|multiple (?:times|ways|steps|attempts|choices)|(?:both|each|either|one|other|left|right|left-hand|right-hand) sides?(?! of (?:a|an|the|this|that) (?!equations?\b|inequalit|identit)))\b/gi;

function matchableProse(text: string): string {
  // LaTeX and everyday phrases become spaces, so offsets and word boundaries stay as they were.
  const blank = (span: string) => " ".repeat(span.length);
  return text.replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g, blank).replace(everydayPhrases, blank);
}

// MARK: Word answers (the answer guard, §6 rule 3)

/**
 * Every way a word answer can be said in Cognify's languages: the English as
 * given and the matching terms' English forms, plus their Kannada and Hindi
 * forms and alternatives. "the median", "\text{parallel}" and "Parallel." all
 * read as the same answer. When the answer is only the first words of a term
 * ("parallel" for "parallel lines") and the term's Kannada or Hindi has as
 * many words as its English, the matching first words are used (ಸಮಾಂತರ,
 * समांतर), since both languages put the describing word first. An answer
 * that isn't in the glossary gives back just itself.
 */
export function forbiddenAnswerForms(answer: string, glossary: readonly GlossaryTerm[]): string[] {
  const cleaned = cleanAnswer(answer);
  if (!cleaned) return [];
  const forms: string[] = [];
  const add = (form: string) => {
    const normalised = form.normalize("NFC").trim();
    if (normalised && !forms.some((existing) => existing.toLowerCase() === normalised.toLowerCase())) forms.push(normalised);
  };
  add(cleaned);
  const answerWords = cleaned.toLowerCase().split(/[\s-]+/);
  let foundExact = false;
  for (const term of glossary) {
    if (term.englishForms.some((form) => formMatchesWholeAnswer(form, cleaned))) {
      foundExact = true;
      term.englishForms.forEach(add);
      [term.kannada, ...term.kannadaAlternatives, term.hindi, ...term.hindiAlternatives].forEach(add);
    }
  }
  if (foundExact) return forms;
  for (const term of glossary) {
    for (const form of term.englishForms) {
      const formWords = form.toLowerCase().split(/[\s-]+/);
      if (formWords.length <= answerWords.length || !answerWords.every((word, position) => singular(word) === singular(formWords[position]))) continue;
      for (const native of [term.kannada, ...term.kannadaAlternatives, term.hindi, ...term.hindiAlternatives]) {
        const nativeWords = native.split(/\s+/);
        if (nativeWords.length === formWords.length) add(nativeWords.slice(0, answerWords.length).join(" "));
      }
    }
  }
  return forms;
}

function cleanAnswer(answer: string): string {
  return answer
    .replace(/^\s*\$+|\$+\s*$/g, "")
    .replace(/\\(?:text|textrm|mathrm)\s*\{([^{}]*)\}/g, "$1")
    .replace(/[.!?]+\s*$/, "")
    .replace(/^\s*(?:the|a|an)\s+/i, "")
    .trim();
}

function formMatchesWholeAnswer(form: string, answer: string): boolean {
  const pattern = englishFormPattern(form, "");
  const match = pattern.exec(answer);
  return match !== null && match.index === 0 && match[0].length === answer.length;
}

function singular(word: string): string {
  return word.replace(/(?:es|s)$/, "");
}

/**
 * A matcher for the guard: the first of `forms` found in a sentence, or
 * undefined. English forms match as whole words in any case, plurals too;
 * Kannada and Hindi forms match as whole words with their endings
 * ("ಸಮಾಂತರವಾಗಿವೆ", "रेखाएँ"), never inside another word (ಸಮ in ಸಮಾನ).
 */
export function answerFormMatcher(forms: readonly string[]): (sentence: string) => string | undefined {
  const latin = forms.filter((form) => ![...form].some((character) => scriptOfCharacter(character) === "kannada" || scriptOfCharacter(character) === "devanagari"));
  const indic = forms.filter((form) => !latin.includes(form));
  const latinPatterns = latin.map((form) => ({ form, pattern: englishFormPattern(form, "") }));
  return (sentence) => {
    for (const { form, pattern } of latinPatterns) if (pattern.test(sentence)) return form;
    for (const form of indic) if (findIndicForm(sentence, form) !== undefined) return form;
    return undefined;
  };
}
