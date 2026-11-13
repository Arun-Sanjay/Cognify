// Small facts about the Kannada and Devanagari scripts that the language code
// needs: which characters make a word, the native digits, how a vowel joins
// the word before it, and the endings a Kannada or Hindi word takes, so a
// term is still found when it's inflected ("ಸಮಾಂತರವಾಗಿವೆ", "रेखाएँ").
//
// Text is compared in NFC everywhere. NFC matters for Hindi in particular: it
// splits the precomposed nukta letters (ज़ U+095B becomes ज + ़), so "हज़ार"
// typed either way compares equal once both are normalised.

import type { IndicLanguage } from "./languageTypes.js";

export type Script = "kannada" | "devanagari" | "latin";

const zeroWidthJoiners = "‌‍";

/** A letter, vowel sign, virama or other mark of the Kannada block (digits excluded). */
export const kannadaLetterClass = `\\u0C80-\\u0CE5\\u0CF0-\\u0CFF`;
/** The same for Devanagari: the dandas (। ॥), digits and the abbreviation sign aren't letters. */
export const devanagariLetterClass = `\\u0900-\\u0963\\u0971-\\u097F`;

const kannadaLetterPattern = new RegExp(`[${kannadaLetterClass}]`);
const devanagariLetterPattern = new RegExp(`[${devanagariLetterClass}]`);

export function scriptOfCharacter(character: string): Script | null {
  if (kannadaLetterPattern.test(character)) return "kannada";
  if (devanagariLetterPattern.test(character)) return "devanagari";
  if (/[A-Za-z]/.test(character)) return "latin";
  return null;
}

/** Whether the text has at least one letter of the script. */
export function containsScript(text: string, script: Exclude<Script, "latin">): boolean {
  return (script === "kannada" ? kannadaLetterPattern : devanagariLetterPattern).test(text);
}

/** A whole word of one script, joiners included (ಯುಕ್ಲಿಡ್‌ನ keeps its ZWNJ). */
export const indicWordPattern = new RegExp(`[${kannadaLetterClass}${zeroWidthJoiners}]+|[${devanagariLetterClass}${zeroWidthJoiners}]+`, "g");

// MARK: Digits

const kannadaZero = 0x0ce6;
const devanagariZero = 0x0966;

/** ೨೫ → 25, २.५ → 2.5: Kannada and Devanagari digits as ASCII digits. */
export function asciiDigits(text: string): string {
  return text.replace(/[೦-೯०-९]/g, (digit) => {
    const code = digit.codePointAt(0)!;
    return String(code - (code >= kannadaZero ? kannadaZero : devanagariZero));
  });
}

// MARK: Vowels

/** Independent vowel → the sign it becomes after a consonant (ಅ/अ has none: the inherent vowel). */
const kannadaVowelSigns: Readonly<Record<string, string>> = Object.freeze({
  "ಅ": "", "ಆ": "ಾ", "ಇ": "ಿ", "ಈ": "ೀ", "ಉ": "ು", "ಊ": "ೂ", "ಋ": "ೃ",
  "ಎ": "ೆ", "ಏ": "ೇ", "ಐ": "ೈ", "ಒ": "ೊ", "ಓ": "ೋ", "ಔ": "ೌ",
});
const devanagariVowelSigns: Readonly<Record<string, string>> = Object.freeze({
  "अ": "", "आ": "ा", "इ": "ि", "ई": "ी", "उ": "ु", "ऊ": "ू", "ऋ": "ृ",
  "ए": "े", "ऐ": "ै", "ओ": "ो", "औ": "ौ",
});

const kannadaIndependentVowels: Readonly<Record<string, string>> = invert(kannadaVowelSigns);
const devanagariIndependentVowels: Readonly<Record<string, string>> = invert(devanagariVowelSigns);

function invert(map: Readonly<Record<string, string>>): Record<string, string> {
  const inverted: Record<string, string> = {};
  for (const [vowel, sign] of Object.entries(map)) if (sign) inverted[sign.normalize("NFC")] = vowel.normalize("NFC");
  return inverted;
}

/**
 * "ೈದು" → "ಐದು": a word fused onto the one before it (ಇಪ್ಪತ್ತ + ಐದು = ಇಪ್ಪತ್ತೈದು)
 * read back as its own word, or undefined when the text doesn't start with a vowel sign.
 */
export function asIndependentWord(continuation: string, script: Exclude<Script, "latin">): string | undefined {
  const vowels = script === "kannada" ? kannadaIndependentVowels : devanagariIndependentVowels;
  const first = continuation[0];
  if (first === undefined || !(first in vowels)) return undefined;
  return (vowels[first] + continuation.slice(1)).normalize("NFC");
}

/** Whether the character is a dependent vowel sign, virama or other combining mark (not a consonant or independent vowel). */
export function isCombiningMark(character: string | undefined): boolean {
  return character !== undefined && /\p{M}/u.test(character);
}

// MARK: Inflection

/**
 * Endings a Kannada noun or adjective takes, by how it ends: the case endings
 * and the copula fused on ("ವಾಗಿದೆ" is, "ವಾಗುತ್ತದೆ" becomes). Closed endings
 * must make up the rest of the word; open ones may be followed by anything
 * (they start a verb: ವಾಗಿ…, ವಾದ…). Kept to what a maths explanation uses, so
 * a different word that merely starts the same way (ಸಮ in ಸಮಾನ, ಸಮಗ್ರ) isn't
 * taken for the term.
 */
const kannadaEndings = {
  /** After an inherent -a (ಸಮಾಂತರ, ಲಂಬ, ಅರ್ಧ, ಸಾವಿರ). */
  a: {
    closed: ["ವು", "ವನ್ನು", "ವೇ", "ವೂ", "ದ", "ಕ್ಕೆ", "ಕ್ಕೂ", "ಕ್ಕಿಂತ", "ದಲ್ಲಿ", "ದಲ್ಲೂ", "ದಿಂದ", "ದಷ್ಟು", "ದಂತೆ", "ಗಳು", "ಗಳ", "ಗಳನ್ನು", "ಗಳಿಗೆ", "ಗಳಲ್ಲಿ", "ಗಳಿಂದ", "ಗಳೇ", "ಗಳೂ"],
    open: ["ವಾಗ", "ವಾದ", "ವಾಯಿ"],
  },
  /** After -e or -i (ರೇಖೆ, ಸಂಖ್ಯೆ, ಕೋಟಿ, ಸೊನ್ನೆ). */
  e: {
    closed: ["ಯು", "ಯನ್ನು", "ಯೇ", "ಯೂ", "ಯ", "ಗೆ", "ಗೂ", "ಗಿಂತ", "ಯಲ್ಲಿ", "ಯಲ್ಲೂ", "ಯಿಂದ", "ಯಷ್ಟು", "ಯಂತೆ", "ಗಳು", "ಗಳ", "ಗಳನ್ನು", "ಗಳಿಗೆ", "ಗಳಲ್ಲಿ", "ಗಳಿಂದ", "ಗಳೇ", "ಗಳೂ"],
    open: ["ಯಾಗ", "ಯಾದ", "ಯಾಯಿ"],
  },
  /** After -u (ಬಿಂದು): the ending replaces nothing; ವ joins it. Plurals in -ಗಳು are handled apart (`inflectionOf`). */
  u: {
    closed: ["ವು", "ವನ್ನು", "ವೇ", "ವೂ", "ವಿನ", "ವಿಗೆ", "ವಿನಲ್ಲಿ", "ವಿನಿಂದ", "ಗಳು", "ಗಳ", "ಗಳನ್ನು", "ಗಳಿಗೆ", "ಗಳಲ್ಲಿ"],
    open: ["ವಾಗ", "ವಾದ"],
  },
} as const;

/** A word's stem and the endings that may follow it, so "ರೇಖೆಗಳನ್ನು" is found for ರೇಖೆಗಳು and "आधे" for आधा. */
export interface Inflection {
  /** What the text must contain: the word, or the word less a final vowel that endings replace. */
  stem: string;
  /** Endings that make up the rest of the word ("" is the bare stem). */
  closed: readonly string[];
  /** Endings that may be followed by more letters (a fused verb: ವಾಗಿ…, ವಾದ…). */
  open: readonly string[];
}

export function inflectionOf(word: string, script: Exclude<Script, "latin">): Inflection {
  const normalised = word.normalize("NFC");
  const last = normalised.at(-1) ?? "";
  if (script === "devanagari") {
    // Postpositions are separate words in Hindi; only plurals and the oblique case join the word.
    // A plural as stored (रेखाएँ, बातें, श्रेढ़ियाँ) declines to its oblique (रेखाओं, बातों, श्रेढ़ियों).
    for (const [plural, endings] of [["एँ", ["एँ", "एं", "ओं"]], ["एं", ["एँ", "एं", "ओं"]], ["ियाँ", ["ियाँ", "ियां", "ियों"]], ["ें", ["ें", "ों"]]] as const) {
      const ending = plural.normalize("NFC");
      if (normalised.endsWith(ending) && normalised.length > ending.length) return nfcInflection(normalised.slice(0, -ending.length), endings, []);
    }
    if (last === "ा") return nfcInflection(normalised.slice(0, -1), ["ा", "े", "ी", "ाएँ", "ाएं", "ाओं", "ों"], []);
    if (last === "ी") return nfcInflection(normalised.slice(0, -1), ["ी", "ियाँ", "ियां", "ियों"], []);
    if (isCombiningMark(last) && last !== "\u094D") return nfcInflection(normalised, ["", "एँ", "एं", "ओं"], []);
    return nfcInflection(normalised, ["", "ों", "ें", "एँ", "एं", "ओं"], []);
  }
  // A plural -ಗಳು: the case endings replace its ು (ರೇಖೆಗಳು → ರೇಖೆಗಳನ್ನು).
  if (normalised.endsWith("ಗಳು")) return nfcInflection(normalised.slice(0, -1), ["ು", "ನ್ನು", "ಿಗೆ", "ಲ್ಲಿ", "ಿಂದ", "ೇ", "ೂ"], ["ಾಗ", "ಾದ"]);
  if (last === "\u0CCD") return nfcInflection(normalised, ["", "\u200Cನ", "\u200Cಗೆ", "\u200Cಗಳು", "\u200Cಗಳ"], []);
  const endingClass: keyof typeof kannadaEndings = last === "ು" ? "u" : last === "ೆ" || last === "ೇ" || last === "ಿ" || last === "ೀ" ? "e" : "a";
  const { closed, open } = kannadaEndings[endingClass];
  return nfcInflection(normalised, ["", ...closed], open);
}

function nfcInflection(stem: string, closed: readonly string[], open: readonly string[]): Inflection {
  return { stem: stem.normalize("NFC"), closed: closed.map((ending) => ending.normalize("NFC")), open: open.map((ending) => ending.normalize("NFC")) };
}

/** Whether `rest` (the letters after the stem in one word) is one of the inflection's endings. */
export function endingMatches(inflection: Inflection, rest: string): boolean {
  return inflection.closed.includes(rest) || inflection.open.some((start) => rest.startsWith(start));
}

/**
 * Every place `form` appears in `text` as a whole word of its script,
 * inflected or not, with its offset in the NFC text. A multi-word form
 * ("ಸಮಾಂತರ ರೇಖೆಗಳು") may have any run of spaces between its words, and only
 * its last word is inflected.
 */
export function indicFormMatches(text: string, form: string): Array<{ index: number; text: string }> {
  const normalisedText = text.normalize("NFC");
  const normalisedForm = form.normalize("NFC").trim();
  const script = [...normalisedForm].map(scriptOfCharacter).find((value): value is "kannada" | "devanagari" => value === "kannada" || value === "devanagari");
  if (!script) return [];
  const letters = `${script === "kannada" ? kannadaLetterClass : devanagariLetterClass}${zeroWidthJoiners}`;
  const words = normalisedForm.split(/\s+/);
  const inflection = inflectionOf(words.at(-1)!, script);
  const leading = words.slice(0, -1).map(escapeRegExp).join("\\s+");
  const pattern = new RegExp(`(?<![${letters}])${leading ? `${leading}\\s+` : ""}${escapeRegExp(inflection.stem)}([${letters}]*)`, "gu");
  const matches: Array<{ index: number; text: string }> = [];
  for (const match of normalisedText.matchAll(pattern)) {
    if (endingMatches(inflection, match[1] ?? "")) matches.push({ index: match.index, text: match[0] });
  }
  return matches;
}

/** The first place `form` appears in `text` as a whole word (see indicFormMatches), or undefined. */
export function findIndicForm(text: string, form: string): string | undefined {
  return indicFormMatches(text, form)[0]?.text;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
