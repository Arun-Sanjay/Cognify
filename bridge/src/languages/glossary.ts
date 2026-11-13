// Reads graph/glossary/maths-terms.yaml (rule 22's key terms with their
// Kannada and Hindi glosses) and checks it the way docs/languages/glossary-method.md
// says it was built, so a reviewer's hand edit can't quietly break it:
// - ids are TERM.<STRAND>.<NAME>, unique, and each strand keeps one code;
// - English terms are unique;
// - every Kannada field is Kannada script and every Hindi field Devanagari
//   (a lone Latin variable is allowed: "n ನೇ ಪದ", "x-ನಿರ್ದೇಶಾಂಕ"), all NFC;
// - transliterations are Latin (ISO 15919), glosses one line of plain English;
// - confidence is high, medium or low per language; a high cites an official
//   source of that language and a low cites none;
// - needs_review is there, and an entry can't be cleared with no reviewer listed.
//
// Problems have the graph's shape (file, line, id, a stable code), so the same
// tooling can print them.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LineCounter, isMap, isSeq, parseDocument, type Document } from "yaml";
import { containsScript, devanagariLetterClass, kannadaLetterClass } from "./indicScript.js";
import type { GlossaryConfidence, GlossaryTerm, IndicLanguage } from "./languageTypes.js";

export interface GlossaryProblem {
  severity: "error" | "warning";
  /** Stable, for tests and filtering. */
  code: string;
  file: string;
  line?: number;
  /** The term's id, when the problem is about one. */
  id?: string;
  message: string;
}

export interface GlossarySource {
  key: string;
  description: string;
  /** Marked "Supporting evidence only": it can back a medium, never a high. */
  isSupportingOnly: boolean;
  /** The languages it can be cited for, read from its description ("Kannada medium", "Hindi version"). */
  languages: IndicLanguage[];
}

export interface GlossaryReviewer {
  name: string;
  language: IndicLanguage;
  date: string;
}

export interface GlossaryFile {
  terms: GlossaryTerm[];
  sources: GlossarySource[];
  reviewedBy: GlossaryReviewer[];
  compiled?: string;
  problems: GlossaryProblem[];
}

// This file runs from bridge/dist/src/languages/ (tests) or another build folder at the same depth:
// three levels up is bridge/ either way.
const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The repo's glossary (override with COGNIFY_GLOSSARY_PATH). */
export const defaultGlossaryPath = process.env.COGNIFY_GLOSSARY_PATH ?? path.resolve(bridgeDirectory, "..", "graph", "glossary", "maths-terms.yaml");

/** The glossary file's errors, thrown by `loadGlossary`. */
export class GlossaryError extends Error {
  constructor(readonly problems: readonly GlossaryProblem[]) {
    const errors = problems.filter((problem) => problem.severity === "error");
    const listed = errors
      .slice(0, 10)
      .map((problem) => `  ${problem.file}${problem.line ? `:${problem.line}` : ""} ${problem.id ?? ""} ${problem.message} [${problem.code}]`)
      .join("\n");
    super(`The glossary has ${errors.length} error${errors.length === 1 ? "" : "s"}:\n${listed}${errors.length > 10 ? "\n  …" : ""}`);
    this.name = "GlossaryError";
  }
}

/** The checked terms; throws GlossaryError when the file has errors (warnings are ignored). */
export function loadGlossary(filePath: string = defaultGlossaryPath): GlossaryTerm[] {
  const glossary = readGlossary(filePath);
  if (glossary.problems.some((problem) => problem.severity === "error")) throw new GlossaryError(glossary.problems);
  return glossary.terms;
}

/** Everything in the file, with every problem found; never throws for bad content. */
export function readGlossary(filePath: string = defaultGlossaryPath): GlossaryFile {
  const label = glossaryFileLabel(filePath);
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return { terms: [], sources: [], reviewedBy: [], problems: [{ severity: "error", code: "unreadable", file: label, message: `couldn't be read: ${(error as Error).message}` }] };
  }
  return parseGlossary(text, label);
}

/** "glossary/maths-terms.yaml" for the repo's file (as graph/ names its files), else the path as given. */
function glossaryFileLabel(filePath: string): string {
  const graphDirectory = path.resolve(bridgeDirectory, "..", "graph");
  const relative = path.relative(graphDirectory, path.resolve(filePath));
  return relative.startsWith("..") ? filePath : relative;
}

// MARK: Parsing

const topLevelFields = ["kind", "schema_version", "compiled", "reviewed_by", "sources", "terms"] as const;
const termFields = [
  "id", "strand", "english", "kannada", "kannada_transliteration", "kannada_alternatives", "hindi", "hindi_transliteration", "hindi_alternatives",
  "gloss", "notation", "confidence", "sources", "note", "always_gloss", "reviewed", "needs_review",
] as const;
const languages: readonly IndicLanguage[] = ["kannada", "hindi"];
const confidences: readonly GlossaryConfidence[] = ["high", "medium", "low"];
const termIdPattern = /^TERM\.([A-Z]+)\.[A-Z0-9_]+$/;
const strandPattern = /^[a-z]+(?:-[a-z]+)*$/;
const glossMaximumCharacters = 140;

/** Reads glossary YAML text. `file` names it in problems. */
export function parseGlossary(text: string, file = "glossary/maths-terms.yaml"): GlossaryFile {
  const problems: GlossaryProblem[] = [];
  const result: GlossaryFile = { terms: [], sources: [], reviewedBy: [], problems };
  const lineCounter = new LineCounter();
  let document: Document.Parsed;
  try {
    document = parseDocument(text, { lineCounter, prettyErrors: true, uniqueKeys: true });
  } catch (error) {
    problems.push({ severity: "error", code: "yaml-syntax", file, message: `couldn't be read as YAML: ${(error as Error).message}` });
    return result;
  }
  if (document.errors.length > 0) {
    for (const error of document.errors) {
      problems.push({ severity: "error", code: "yaml-syntax", file, line: error.linePos?.[0]?.line, message: `YAML syntax error: ${error.message.split("\n")[0]}` });
    }
    return result;
  }
  const data = document.toJS({ maxAliasCount: 100 }) as unknown;
  if (!isRecord(data)) {
    problems.push({ severity: "error", code: "not-a-mapping", file, line: 1, message: "must be a mapping at the top level (kind:, sources:, terms:…)" });
    return result;
  }
  const report = (severity: GlossaryProblem["severity"], code: string, message: string, at: { line?: number; id?: string } = {}) =>
    problems.push({ severity, code, file, line: at.line, id: at.id, message });

  for (const key of Object.keys(data)) {
    if (!(topLevelFields as readonly string[]).includes(key)) report("error", "unknown-field", `unknown top-level field ${key}${suggestion(key, topLevelFields)}`, { line: 1 });
  }
  if (data.kind !== "glossary") report("error", "wrong-kind", `kind must be "glossary" (got ${describe(data.kind)})`, { line: 1 });
  if (data.schema_version !== 1) report("error", "schema-version", `schema_version must be 1 (got ${describe(data.schema_version)})`, { line: 1 });
  if (data.compiled !== undefined) {
    if (typeof data.compiled === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.compiled)) result.compiled = data.compiled;
    else report("error", "wrong-type", `compiled must be a YYYY-MM-DD date in quotes (got ${describe(data.compiled)})`, { line: 1 });
  }

  result.sources = readSources(data.sources, report);
  result.reviewedBy = readReviewers(data.reviewed_by, report);

  if (!Array.isArray(data.terms)) {
    report("error", "missing-field", "terms must be a list of entries", { line: 1 });
    return result;
  }
  const lineOfTerm = (index: number): number | undefined => {
    const root = document.contents;
    if (!isMap(root)) return undefined;
    const list = root.get("terms", true);
    if (!isSeq(list)) return undefined;
    const offset = (list.items[index] as { range?: [number, number, number] } | undefined)?.range?.[0];
    return offset === undefined ? undefined : lineCounter.linePos(offset).line;
  };

  const sourcesByKey = new Map(result.sources.map((source) => [source.key, source]));
  const seenIds = new Map<string, number | undefined>();
  const seenEnglish = new Map<string, string>();
  const codeOfStrand = new Map<string, string>();
  const explicitAlwaysGloss = new Set<string>();
  const strandOfCode = new Map<string, string>();
  data.terms.forEach((raw, index) => {
    const line = lineOfTerm(index);
    const term = readTerm(raw, index, line, sourcesByKey, report);
    if (!term) return;
    if (isRecord(raw) && raw.always_gloss !== undefined && raw.always_gloss !== null) explicitAlwaysGloss.add(term.id);
    const at = { line, id: term.id };
    if (seenIds.has(term.id)) report("error", "duplicate-id", `id ${term.id} is used twice (first at line ${seenIds.get(term.id) ?? "?"})`, at);
    else seenIds.set(term.id, line);
    const englishKey = term.english.toLowerCase();
    if (seenEnglish.has(englishKey)) report("error", "duplicate-english", `English term "${term.english}" is also ${seenEnglish.get(englishKey)}`, at);
    else seenEnglish.set(englishKey, term.id);
    const code = termIdPattern.exec(term.id)?.[1];
    if (code) {
      const knownCode = codeOfStrand.get(term.strand);
      const knownStrand = strandOfCode.get(code);
      if (knownCode !== undefined && knownCode !== code) report("error", "strand-code", `strand ${term.strand} uses TERM.${knownCode}.… elsewhere, not TERM.${code}.…`, at);
      else if (knownStrand !== undefined && knownStrand !== term.strand) report("error", "strand-code", `TERM.${code}.… belongs to strand ${knownStrand}, not ${term.strand}`, at);
      else {
        codeOfStrand.set(term.strand, code);
        strandOfCode.set(code, term.strand);
      }
    }
    result.terms.push(term);
  });

  attachFalseFriends(result.terms);
  markSharedWords(result.terms, explicitAlwaysGloss);
  if (result.reviewedBy.length === 0) {
    for (const term of result.terms) {
      if (!term.needsReview) report("error", "cleared-without-reviewer", "needs_review is false, but reviewed_by lists nobody", { line: term.line, id: term.id });
    }
  }
  return result;
}

type Report = (severity: GlossaryProblem["severity"], code: string, message: string, at?: { line?: number; id?: string }) => void;

function readSources(raw: unknown, report: Report): GlossarySource[] {
  if (raw === undefined || raw === null) return [];
  if (!isRecord(raw)) {
    report("error", "wrong-type", "sources must be a mapping of key: description", { line: 1 });
    return [];
  }
  const sources: GlossarySource[] = [];
  for (const [key, description] of Object.entries(raw)) {
    if (typeof description !== "string" || description.trim() === "") {
      report("error", "wrong-type", `sources.${key} must be a one-line description`, { line: 1 });
      continue;
    }
    const sourceLanguages: IndicLanguage[] = [];
    if (/kannada/i.test(description)) sourceLanguages.push("kannada");
    if (/hindi/i.test(description)) sourceLanguages.push("hindi");
    if (sourceLanguages.length === 0) report("warning", "source-language", `sources.${key} doesn't say whether it's Kannada or Hindi, so no entry can cite it`, { line: 1 });
    sources.push({ key, description, isSupportingOnly: /supporting evidence/i.test(description), languages: sourceLanguages });
  }
  return sources;
}

function readReviewers(raw: unknown, report: Report): GlossaryReviewer[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    report("error", "wrong-type", "reviewed_by must be a list of {name, language, date}", { line: 1 });
    return [];
  }
  const reviewers: GlossaryReviewer[] = [];
  raw.forEach((entry, index) => {
    const name = isRecord(entry) && typeof entry.name === "string" ? entry.name.trim() : "";
    const language = isRecord(entry) ? entry.language : undefined;
    const date = isRecord(entry) ? (entry.date instanceof Date ? entry.date.toISOString().slice(0, 10) : entry.date) : undefined;
    if (!name || (language !== "kannada" && language !== "hindi") || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      report("error", "wrong-type", `reviewed_by[${index}] must be {name, language: kannada or hindi, date: 'YYYY-MM-DD'}`, { line: 1 });
      return;
    }
    reviewers.push({ name, language, date });
  });
  return reviewers;
}

function readTerm(raw: unknown, index: number, line: number | undefined, sources: ReadonlyMap<string, GlossarySource>, report: Report): GlossaryTerm | undefined {
  if (!isRecord(raw)) {
    report("error", "not-a-mapping", `terms[${index}] must be a mapping of fields`, { line });
    return undefined;
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : undefined;
  const at = { line, id };
  if (!id) {
    report("error", "missing-id", `terms[${index}] has no id`, at);
    return undefined;
  }
  if (!termIdPattern.test(id)) report("error", "bad-id", `id ${id} must look like TERM.<STRAND>.<NAME> in capitals: TERM.NUM.DENOMINATOR`, at);
  for (const key of Object.keys(raw)) {
    if (!(termFields as readonly string[]).includes(key)) report("error", "unknown-field", `unknown field ${key}${suggestion(key, termFields)}`, at);
  }

  const text = (field: string, required: boolean): string | undefined => {
    const value = raw[field];
    if (value === undefined || value === null || value === "") {
      if (required) report("error", "missing-field", `${field} is missing`, at);
      return undefined;
    }
    if (typeof value !== "string") {
      report("error", "wrong-type", `${field} must be text (got ${describe(value)})`, at);
      return undefined;
    }
    if (/[\r\n\t]/.test(value)) report("error", "multi-line", `${field} must be one line`, at);
    if (value !== value.normalize("NFC")) report("error", "not-nfc", `${field} isn't in Unicode NFC (save it normalised; compare "${value.normalize("NFC")}")`, at);
    return value.trim();
  };
  const list = (field: string): string[] => {
    const value = raw[field];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      report("error", "wrong-type", `${field} must be a list of text`, at);
      return [];
    }
    for (const item of value as string[]) if (item !== item.normalize("NFC")) report("error", "not-nfc", `${field} entry "${item}" isn't in Unicode NFC`, at);
    return (value as string[]).map((item) => item.trim());
  };

  const strand = text("strand", true);
  if (strand && !strandPattern.test(strand)) report("error", "bad-strand", `strand ${strand} must be lowercase words joined by hyphens (coordinate-geometry)`, at);
  const english = text("english", true);
  if (english && !/^[\x20-\x7e]+$/.test(english)) report("error", "wrong-script", `english "${english}" must be plain ASCII English`, at);

  const kannada = text("kannada", true);
  const hindi = text("hindi", true);
  const kannadaAlternatives = list("kannada_alternatives");
  const hindiAlternatives = list("hindi_alternatives");
  for (const form of [kannada, ...kannadaAlternatives]) if (form !== undefined) checkScript(form, "kannada", at, report);
  for (const form of [hindi, ...hindiAlternatives]) if (form !== undefined) checkScript(form, "hindi", at, report);

  const kannadaTransliteration = text("kannada_transliteration", true);
  const hindiTransliteration = text("hindi_transliteration", true);
  for (const [field, value] of [["kannada_transliteration", kannadaTransliteration], ["hindi_transliteration", hindiTransliteration]] as const) {
    if (value !== undefined && !/^[\p{Script=Latin}\p{M}\s'.\-]+$/u.test(value)) report("error", "wrong-script", `${field} "${value}" must be Latin letters (ISO 15919)`, at);
  }

  const gloss = text("gloss", true);
  if (gloss !== undefined) {
    if (!/^[\x20-\x7e]+$/.test(gloss)) report("error", "gloss-not-plain", "gloss must be plain ASCII English (notation goes in notation)", at);
    if (gloss.length > glossMaximumCharacters) report("error", "gloss-too-long", `gloss is ${gloss.length} characters; keep it under ${glossMaximumCharacters}`, at);
    if (!/[.]$/.test(gloss)) report("warning", "gloss-sentence", "gloss should be one sentence ending in a full stop", at);
  }
  const notation = text("notation", false);
  const note = text("note", false);

  const confidence = readConfidence(raw.confidence, at, report);
  const citedSources = readCitedSources(raw.sources, sources, at, report);
  if (confidence) {
    for (const language of languages) {
      const cited = citedSources[language];
      const isOfficialFor = (key: string) => {
        const source = sources.get(key);
        return source !== undefined && !source.isSupportingOnly && source.languages.includes(language);
      };
      if (confidence[language] === "high" && !cited.some(isOfficialFor)) {
        report("error", "high-without-official-source", `${language} confidence is high but no official ${language} source is cited (glossary-method.md, "What confidence means")`, at);
      }
      if (confidence[language] === "low" && cited.length > 0) report("error", "low-with-source", `${language} confidence is low but it cites ${cited.join(", ")}: raise it to medium or drop the source`, at);
    }
  }

  const alwaysGloss = readAlwaysGloss(raw.always_gloss, note, at, report);
  const reviewed = readReviewed(raw.reviewed, at, report);
  let needsReview = true;
  if (typeof raw.needs_review === "boolean") needsReview = raw.needs_review;
  else report("error", raw.needs_review === undefined ? "missing-field" : "wrong-type", "needs_review must be true or false (true until a speaker of both languages has checked it)", at);
  if (!needsReview && (!reviewed.kannada || !reviewed.hindi)) {
    report("warning", "cleared-partly-reviewed", "needs_review is false, but reviewed doesn't name a reviewer for both languages", at);
  }

  if (!strand || !english || !kannada || !hindi || !kannadaTransliteration || !hindiTransliteration || !gloss || !confidence) return undefined;
  const term: GlossaryTerm = {
    id,
    strand,
    english,
    englishForms: englishFormsOf(english),
    kannada,
    kannadaTransliteration,
    kannadaAlternatives,
    hindi,
    hindiTransliteration,
    hindiAlternatives,
    gloss,
    confidence,
    sources: citedSources,
    alwaysGloss,
    reviewed,
    needsReview,
  };
  if (notation !== undefined) term.notation = notation;
  if (note !== undefined) term.note = note;
  if (line !== undefined) term.line = line;
  return term;
}

/**
 * Script rules (glossary-method.md): the language's own letters, spaces, a
 * hyphen, full stops (ಲ.ಸಾ.ಅ.), brackets and apostrophes, zero-width joiners,
 * and a lone Latin letter as a variable ("n ನೇ ಪದ", "x-ನಿರ್ದೇಶಾಂಕ").
 */
function checkScript(form: string, language: IndicLanguage, at: { line?: number; id?: string }, report: Report): void {
  const script = language === "kannada" ? "kannada" : "devanagari";
  const letters = language === "kannada" ? kannadaLetterClass : devanagariLetterClass;
  if (!containsScript(form, script)) {
    report("error", "wrong-script", `${language} "${form}" has no ${language === "kannada" ? "Kannada" : "Devanagari"} letters`, at);
    return;
  }
  const withoutVariables = form.replace(/(?<![A-Za-z])[A-Za-z](?![A-Za-z])/g, "");
  const allowed = new RegExp(`^[${letters}\\u200C\\u200D\\s.()'\\-]+$`);
  if (!allowed.test(withoutVariables)) {
    const stray = [...withoutVariables].find((character) => !allowed.test(character)) ?? "";
    report("error", "wrong-script", `${language} "${form}" mixes in another script ("${stray}", U+${stray.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")})`, at);
  }
}

function readConfidence(raw: unknown, at: { line?: number; id?: string }, report: Report): Record<IndicLanguage, GlossaryConfidence> | undefined {
  if (!isRecord(raw)) {
    report("error", raw === undefined ? "missing-field" : "wrong-type", "confidence must be {kannada: high|medium|low, hindi: high|medium|low}", at);
    return undefined;
  }
  const result: Partial<Record<IndicLanguage, GlossaryConfidence>> = {};
  for (const language of languages) {
    const value = raw[language];
    if (typeof value === "string" && (confidences as readonly string[]).includes(value)) result[language] = value as GlossaryConfidence;
    else report("error", "bad-confidence", `confidence.${language} must be high, medium or low (got ${describe(value)})`, at);
  }
  for (const key of Object.keys(raw)) if (!(languages as readonly string[]).includes(key)) report("error", "unknown-field", `unknown field confidence.${key}`, at);
  return result.kannada && result.hindi ? (result as Record<IndicLanguage, GlossaryConfidence>) : undefined;
}

function readCitedSources(raw: unknown, sources: ReadonlyMap<string, GlossarySource>, at: { line?: number; id?: string }, report: Report): Record<IndicLanguage, string[]> {
  const cited: Record<IndicLanguage, string[]> = { kannada: [], hindi: [] };
  if (raw === undefined || raw === null) return cited;
  if (!isRecord(raw)) {
    report("error", "wrong-type", "sources must be {kannada: [keys], hindi: [keys]}", at);
    return cited;
  }
  for (const key of Object.keys(raw)) if (!(languages as readonly string[]).includes(key)) report("error", "unknown-field", `unknown field sources.${key}`, at);
  for (const language of languages) {
    const value = raw[language];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      report("error", "wrong-type", `sources.${language} must be a list of source keys`, at);
      continue;
    }
    for (const key of value as string[]) {
      const source = sources.get(key);
      if (!source) report("error", "unknown-source", `sources.${language} cites ${key}, which isn't in the file's sources map${suggestion(key, [...sources.keys()])}`, at);
      else if (!source.languages.includes(language)) report("error", "source-language", `sources.${language} cites ${key}, which isn't a ${language} source`, at);
      cited[language].push(key);
    }
  }
  return cited;
}

/**
 * Which languages gloss this term every time. An explicit `always_gloss:
 * [hindi]` wins; otherwise the note decides, as glossary-method.md writes
 * them: "False friend: …" is both languages; "Hindi कोटि also means …" is
 * that language; "ಘನ / घन also mean …" is every language whose script is
 * named before "also".
 */
function readAlwaysGloss(raw: unknown, note: string | undefined, at: { line?: number; id?: string }, report: Report): Record<IndicLanguage, boolean> {
  if (raw !== undefined && raw !== null) {
    if (!Array.isArray(raw) || raw.some((item) => item !== "kannada" && item !== "hindi")) {
      report("error", "wrong-type", "always_gloss must be a list of kannada and/or hindi", at);
    } else {
      return { kannada: raw.includes("kannada"), hindi: raw.includes("hindi") };
    }
  }
  return alwaysGlossFromNote(note);
}

export function alwaysGlossFromNote(note: string | undefined): Record<IndicLanguage, boolean> {
  const result = { kannada: false, hindi: false };
  if (!note) return result;
  if (/^\s*false friend/i.test(note)) return { kannada: true, hindi: true };
  const also = /\b(?:is |are )?also (?:means?|names?|appears?|the root of|used)\b/i.exec(note);
  if (!also) return result;
  const before = note.slice(0, also.index);
  if (/\bHindi\b/.test(before) || containsScript(before, "devanagari")) result.hindi = true;
  if (/\bKannada\b/.test(before) || containsScript(before, "kannada")) result.kannada = true;
  return result;
}

function readReviewed(raw: unknown, at: { line?: number; id?: string }, report: Report): Partial<Record<IndicLanguage, string>> {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw) || Object.entries(raw).some(([key, value]) => !(languages as readonly string[]).includes(key) || typeof value !== "string")) {
    report("error", "wrong-type", "reviewed must be {kannada: <name>, hindi: <name>}", at);
    return {};
  }
  return raw as Partial<Record<IndicLanguage, string>>;
}

// MARK: Words with several meanings

/**
 * One Kannada or Hindi word used for terms with different English names
 * (Hindi कोटि: ordinate, order, rank; अंश: numerator, degree) is glossed every
 * time in that language: on its own it doesn't say which one is meant
 * (glossary-method.md, "One word, several meanings"). Terms with the same
 * English (both tangents, both medians) don't count, since the English
 * settles it. An explicit `always_gloss` on an entry wins.
 */
function markSharedWords(terms: readonly GlossaryTerm[], explicit: ReadonlySet<string>): void {
  for (const language of languages) {
    const termsByWord = new Map<string, GlossaryTerm[]>();
    for (const term of terms) {
      const words = language === "kannada" ? [term.kannada, ...term.kannadaAlternatives] : [term.hindi, ...term.hindiAlternatives];
      for (const word of words) termsByWord.set(word, [...(termsByWord.get(word) ?? []), term]);
    }
    for (const sharing of termsByWord.values()) {
      if (new Set(sharing.map((term) => term.englishForms[0].toLowerCase())).size < 2) continue;
      for (const term of sharing) if (!explicit.has(term.id)) term.alwaysGloss[language] = true;
    }
  }
}

// MARK: False friends

/**
 * For each entry whose note says "False friend", the other entries whose word
 * in one language is spelled like this entry's word in the other. Compared by
 * transliteration, without the final inherent vowel Hindi drops (karṇa and
 * karṇ are the same word): Kannada ಕರ್ಣ (diagonal) for Hindi कर्ण (hypotenuse).
 */
function attachFalseFriends(terms: GlossaryTerm[]): void {
  const root = (transliteration: string) => transliteration.normalize("NFC").toLowerCase().replace(/a(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  for (const term of terms) {
    if (!term.note || !/^\s*false friend/i.test(term.note)) continue;
    const friends: NonNullable<GlossaryTerm["falseFriends"]> = [];
    for (const other of terms) {
      if (other === term) continue;
      // Explaining `term` in Kannada: does a Kannada book word look like its Hindi word?
      if (root(other.kannadaTransliteration) === root(term.hindiTransliteration) && other.kannada !== term.kannada) {
        friends.push({ language: "kannada", word: other.kannada, meaning: other.englishForms[0] });
      }
      if (root(other.hindiTransliteration) === root(term.kannadaTransliteration) && other.hindi !== term.hindi) {
        friends.push({ language: "hindi", word: other.hindi, meaning: other.englishForms[0] });
      }
    }
    if (friends.length > 0) term.falseFriends = friends;
  }
}

// MARK: English forms

/** A bracket that narrows the meaning and reads naturally after the term ("consistent system", "tangent ratio"). */
const qualifiersToAppend = new Set(["system", "figures", "ratio", "branch"]);
/** A bracket that only explains, and isn't said with the term. */
const qualifiersToDrop = new Set(["shape", "angle measure", "thales", "definition of the derivative"]);

/**
 * How an English term appears in a sentence (GlossaryTerm.englishForms):
 * "LCM (lowest common multiple)" → LCM, lowest common multiple;
 * "median (of a triangle)" → median, median of a triangle;
 * "exponent (power)" → exponent, power;
 * "scalar (dot) product" → scalar product, dot product;
 * "consistent (system)" → consistent, consistent system.
 */
export function englishFormsOf(english: string): string[] {
  const forms: string[] = [];
  const add = (form: string) => {
    const cleaned = form.replace(/\s+/g, " ").trim();
    if (cleaned && !forms.some((existing) => existing.toLowerCase() === cleaned.toLowerCase())) forms.push(cleaned);
  };
  const bracket = /^(.*?)\s*\(([^()]+)\)\s*(.*)$/.exec(english);
  if (!bracket) {
    add(english);
    return forms;
  }
  const [, before, inside, after] = bracket;
  if (after) {
    // A bracket in the middle names another word for the one before it.
    add(`${before} ${after}`);
    add(`${before.split(" ").slice(0, -1).concat(inside).join(" ")} ${after}`);
    return forms;
  }
  add(before);
  const insideLower = inside.toLowerCase();
  if (/^(?:of|to|in|for|on)\b/.test(insideLower)) add(`${before} ${inside}`);
  else if (qualifiersToAppend.has(insideLower)) add(`${before} ${inside}`);
  else if (!qualifiersToDrop.has(insideLower)) add(inside);
  return forms;
}

// MARK: Helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function describe(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (typeof value === "string") return `"${value}"`;
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object") return "a mapping";
  return String(value);
}

/** " (did you mean X?)" for a near miss of a known field name, else "". */
function suggestion(word: string, candidates: Iterable<string>): string {
  let best: { candidate: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = editDistance(word.toLowerCase(), candidate.toLowerCase());
    if (!best || distance < best.distance) best = { candidate, distance };
  }
  return best && best.distance <= Math.max(1, Math.floor(word.length / 4)) ? ` (did you mean ${best.candidate}?)` : "";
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
