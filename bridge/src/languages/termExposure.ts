// What one student has seen of each key term, so a term is "glossed once and
// only once" per session (plan rule 22; the speaker review asks exactly that,
// explanation-pipeline.md §9) and stops being glossed once it's known (§5).
//
// The ledger is a plain JSON-safe object the tutor saves per student (the
// learner model's `term_exposure` table, still to add). Every function returns
// a new ledger and leaves the old one alone.
//
// A gloss counts once the reply actually gave it, not when the brief asked for
// it: `glossesGivenInReply` looks for the term's Kannada or Hindi word next to
// its English in what Claude wrote. Until then the brief keeps asking.

import { indicFormMatches } from "./indicScript.js";
import { englishFormPattern } from "./glossaryTerms.js";
import type { GlossaryTerm, IndicLanguage } from "./languageTypes.js";

export interface TermExposure {
  /** Replies that glossed it, over all sessions. */
  timesGlossed: number;
  /** Times the student used the English term themselves, typed or spoken. */
  timesUsedByStudent: number;
  /** Questions using the term they answered correctly. */
  timesAnsweredCorrectly: number;
  /** The session it was last glossed in: "this session" for the once-per-session rule. */
  lastGlossedSessionId: string | null;
  /** ISO time it last came up in any way. */
  lastSeenAt: string | null;
}

export interface TermExposureLedger {
  schemaVersion: 1;
  /** By glossary id. */
  terms: Record<string, TermExposure>;
}

/** §5: a term is known once the student used it twice themselves, or answered three questions that use it correctly. */
export const usesBeforeKnown = 2;
export const correctAnswersBeforeKnown = 3;

export function emptyExposureLedger(): TermExposureLedger {
  return { schemaVersion: 1, terms: {} };
}

const unseen: Readonly<TermExposure> = Object.freeze({ timesGlossed: 0, timesUsedByStudent: 0, timesAnsweredCorrectly: 0, lastGlossedSessionId: null, lastSeenAt: null });

export function exposureOf(ledger: TermExposureLedger, termId: string): Readonly<TermExposure> {
  return ledger.terms[termId] ?? unseen;
}

export function isTermKnown(exposure: Readonly<TermExposure>): boolean {
  return exposure.timesUsedByStudent >= usesBeforeKnown || exposure.timesAnsweredCorrectly >= correctAnswersBeforeKnown;
}

export function wasGlossedThisSession(ledger: TermExposureLedger, termId: string, sessionId: string): boolean {
  return exposureOf(ledger, termId).lastGlossedSessionId === sessionId;
}

function updated(ledger: TermExposureLedger, termIds: Iterable<string>, change: (exposure: TermExposure) => TermExposure): TermExposureLedger {
  const terms = { ...ledger.terms };
  for (const termId of new Set(termIds)) terms[termId] = change({ ...exposureOf(ledger, termId) });
  return { schemaVersion: 1, terms };
}

/** The reply glossed these terms in this session. */
export function recordGlosses(ledger: TermExposureLedger, termIds: Iterable<string>, sessionId: string, at: string): TermExposureLedger {
  return updated(ledger, termIds, (exposure) => ({ ...exposure, timesGlossed: exposure.timesGlossed + 1, lastGlossedSessionId: sessionId, lastSeenAt: at }));
}

/**
 * The student's own message (typed, or Scribe's transcript): each glossary
 * term it uses in English counts once. Their use of the Kannada or Hindi word
 * doesn't count, because "known" is about the English the exams use.
 */
export function recordStudentMessage(ledger: TermExposureLedger, studentText: string, terms: readonly GlossaryTerm[], at: string): TermExposureLedger {
  const used = terms.filter((term) => term.englishForms.some((form) => englishFormPattern(form, "").test(studentText))).map((term) => term.id);
  if (used.length === 0) return ledger;
  return updated(ledger, used, (exposure) => ({ ...exposure, timesUsedByStudent: exposure.timesUsedByStudent + 1, lastSeenAt: at }));
}

/** They answered a question that uses these terms correctly. */
export function recordCorrectAnswer(ledger: TermExposureLedger, termIds: Iterable<string>, at: string): TermExposureLedger {
  return updated(ledger, termIds, (exposure) => ({ ...exposure, timesAnsweredCorrectly: exposure.timesAnsweredCorrectly + 1, lastSeenAt: at }));
}

/**
 * What may stand between a term and its gloss: brackets, punctuation and at
 * most one joining word, in either order. "denominator (ಛೇದ)", "ಛೇದವನ್ನು
 * (denominator)", "denominator, यानी हर", "ಛೇದ ಅಂದರೆ denominator", "denominator,
 * i.e. हर".
 */
const glossJoiner = new RegExp(
  `^[\\s,:;=/(\\-–—]*(?:(?:${["यानी", "यानि", "अर्थात्", "अर्थात", "या", "मतलब", "ಅಂದರೆ", "ಎಂದರೆ", "ಅಥವಾ", "ಅರ್ಥಾತ್", "i\\.e\\.", "or", "means", "is", "called"].map((word) => word.normalize("NFC")).join("|")})[\\s,:;(\\-–—]*)?$`,
  "u",
);

/**
 * Which of `terms` the reply glossed in `language`: the term's English and its
 * Kannada or Hindi word (or an alternative) side by side, with only brackets,
 * punctuation or one joining word between them. Being merely nearby isn't
 * enough: Hindi हर (denominator) is also "every", as in "हर बार denominator…".
 */
export function glossesGivenInReply(reply: string, terms: readonly GlossaryTerm[], language: IndicLanguage): string[] {
  const text = reply.normalize("NFC");
  const glossed: string[] = [];
  for (const term of terms) {
    const nativeForms = language === "kannada" ? [term.kannada, ...term.kannadaAlternatives] : [term.hindi, ...term.hindiAlternatives];
    const english = term.englishForms.flatMap((form) => [...text.matchAll(englishFormPattern(form))].map((match) => ({ start: match.index, end: match.index + match[0].length })));
    const native = nativeForms.flatMap((form) => indicFormMatches(text, form).map((match) => ({ start: match.index, end: match.index + match.text.length })));
    const isGlossed = english.some((englishSpan) =>
      native.some((nativeSpan) => {
        const gap = englishSpan.end <= nativeSpan.start ? text.slice(englishSpan.end, nativeSpan.start) : nativeSpan.end <= englishSpan.start ? text.slice(nativeSpan.end, englishSpan.start) : null;
        return gap !== null && glossJoiner.test(gap);
      }),
    );
    if (isGlossed) glossed.push(term.id);
  }
  return glossed;
}

/**
 * Reads a saved ledger back. Anything malformed (an old shape, a hand edit)
 * is dropped entry by entry rather than failing: at worst a term is glossed
 * once more than needed.
 */
export function parseExposureLedger(value: unknown): TermExposureLedger {
  const ledger = emptyExposureLedger();
  if (typeof value !== "object" || value === null) return ledger;
  const terms = (value as { terms?: unknown }).terms;
  if (typeof terms !== "object" || terms === null) return ledger;
  const count = (raw: unknown) => (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : 0);
  const textOrNull = (raw: unknown) => (typeof raw === "string" && raw.length > 0 ? raw : null);
  for (const [termId, raw] of Object.entries(terms as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    ledger.terms[termId] = {
      timesGlossed: count(entry.timesGlossed),
      timesUsedByStudent: count(entry.timesUsedByStudent),
      timesAnsweredCorrectly: count(entry.timesAnsweredCorrectly),
      lastGlossedSessionId: textOrNull(entry.lastGlossedSessionId),
      lastSeenAt: textOrNull(entry.lastSeenAt),
    };
  }
  return ledger;
}
