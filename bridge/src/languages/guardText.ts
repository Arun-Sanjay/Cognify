// A Kannada or Hindi sentence as the answer guard (tutor/answerGuard.ts) can
// read it today (explanation-pipeline.md §6).
//
// The guard reads a sentence's maths with English context: "x = 5", "the
// answer is 5", "step 2", "3 steps". Its tokeniser only knows Latin letters,
// so Kannada and Devanagari words vanish, which breaks that context: checked
// against the real guard (2026-11-13), "ಉತ್ತರ 2.5 ಆಗುತ್ತದೆ." reads as "2.5." (a
// list marker, so not a leak) and "x का मान 5 है" as "x 5" (x times 5). And
// both languages put the verb last, so "the value of x is 5" comes out as
// "x का मान 5 है": the cue word sits right before the number, with no "is".
//
// So, after the number words become digits (numberWords.ts):
// - every Kannada or Devanagari word becomes the neutral stand-in "word",
//   keeping words apart for the guard's English rules;
// - a word that states a value (ಉತ್ತರ/उत्तर answer, ಬೆಲೆ/ಮೌಲ್ಯ/मान value,
//   ಪರಿಹಾರ/हल solution) right before a number becomes "answer is", "value
//   is"…, which is what it means there;
// - a word that names a step, question or page right before a number
//   (ಹಂತ 2, चरण 2, प्रश्न 2) becomes "step", and a word that counts what the
//   number counts right after it (ಎರಡು ಸಲ, दो बार, 2 ನಿಮಿಷ, दो तरीकों) becomes
//   "times", so the guard's English rules for references and counts ("step
//   2", "two ways") apply to them too;
// - । and ॥ become full stops.
// English text passes through unchanged. Like normalizeNumberWords, this is
// for the guard to read, never to show.
//
// The same lists answer the guard directly when it reads a sentence as
// written (`isIndicReferenceWord`, `isIndicCountWord`), and
// `isValueStatingVerb` knows the verbs that, after "x 5", make it "x is 5"
// (है, होगा, ಆಗುತ್ತದೆ, ಇದೆ, hai, aagutte): the natural word order in both
// languages, with no value word at all.

import { endingMatches, inflectionOf, indicWordPattern, scriptOfCharacter } from "./indicScript.js";
import { normalizeNumberWords } from "./numberWords.js";

/** Words that state a value when a number follows (SOV order), with the English cue the guard knows. */
const valueCueWords: readonly (readonly [string, string])[] = [
  ["ಉತ್ತರ", "answer"], ["ಬೆಲೆ", "value"], ["ಮೌಲ್ಯ", "value"], ["ಪರಿಹಾರ", "solution"],
  ["उत्तर", "answer"], ["जवाब", "answer"], ["मान", "value"], ["हल", "solution"],
].map(([word, cue]) => [word.normalize("NFC"), cue] as const);

/**
 * Words before a number that, with a stating verb after it, make it the
 * result: "यह 5 है" (it's 5), "तो 5 आता है" (so it comes to 5), "ಇದು 5
 * ಆಗುತ್ತದೆ" (it becomes 5). Like English "it's 5" and "so it comes to 5".
 */
const resultSubjectWords = new Set(
  ["यह", "ये", "वह", "वो", "तो", "इसलिए", "अतः", "ಇದು", "ಅದು", "ಹಾಗಾಗಿ", "ಆದ್ದರಿಂದ", "ಅಂದರೆ", "ಹೀಗೆ", "yeh", "ye", "toh", "isliye", "idu", "adu", "haagaagi", "aadaddarinda"].map((word) =>
    word.normalize("NFC"),
  ),
);

/**
 * Words that make the number right after them a reference, not a value
 * (the guard's English "step 2", "question 3", "page 5"), with their stand-in.
 */
const referenceWordStems: readonly string[] = [
  // Kannada: step (ಹಂತ, ಹೆಜ್ಜೆ), question, page, example, line or row, chapter, class, option, hint, attempt, part, equation.
  "ಹಂತ", "ಹೆಜ್ಜೆ", "ಪ್ರಶ್ನೆ", "ಪುಟ", "ಉದಾಹರಣೆ", "ಸಾಲು", "ಅಧ್ಯಾಯ", "ತರಗತಿ", "ಆಯ್ಕೆ", "ಸುಳಿವು", "ಪ್ರಯತ್ನ", "ಭಾಗ", "ಸಮೀಕರಣ", "ಸಂಖ್ಯೆ",
  // Hindi: step (चरण, स्टेप), question (प्रश्न, सवाल), page, example, line, chapter, class, option, hint, attempt, part, equation, number.
  "चरण", "स्टेप", "प्रश्न", "सवाल", "पेज", "पृष्ठ", "पन्ना", "उदाहरण", "पंक्ति", "लाइन", "अध्याय", "कक्षा", "क्लास", "विकल्प", "संकेत", "हिंट", "प्रयास", "कोशिश", "भाग", "समीकरण", "नंबर", "संख्या",
].map((word) => word.normalize("NFC"));

/**
 * Words that make the number right before them a count or a quantity (the
 * guard's English "two ways", "3 steps", "2 minutes"): times, ways, minutes,
 * steps, questions, roots, terms, sides… with their inflections.
 */
const countWordStems: readonly string[] = [
  // Kannada: times (ಸಲ, ಬಾರಿ, ಸಾರಿ), way or method, minute, second, hour, day, step, question, term, root, solution, factor,
  // number, side, angle, mark, example, hint, attempt, chance, part, thing, line, point.
  "ಸಲ", "ಬಾರಿ", "ಸಾರಿ", "ರೀತಿ", "ವಿಧಾನ", "ವಿಧ", "ನಿಮಿಷ", "ಸೆಕೆಂಡ್", "ಗಂಟೆ", "ದಿನ", "ವಾರ", "ಹಂತ", "ಹೆಜ್ಜೆ", "ಪ್ರಶ್ನೆ", "ಪದ", "ಮೂಲ", "ಪರಿಹಾರ",
  "ಅಪವರ್ತನ", "ಅಂಶ", "ಸಂಖ್ಯೆ", "ಬದಿ", "ಬಾಹು", "ಕೋನ", "ಅಂಕ", "ಉದಾಹರಣೆ", "ಸುಳಿವು", "ಪ್ರಯತ್ನ", "ಅವಕಾಶ", "ಭಾಗ", "ವಿಷಯ", "ಸಾಲು", "ಬಿಂದು", "ಸಮೀಕರಣ",
  // Hindi: times (बार, दफ़ा), way (तरीका, तरह, प्रकार), minute, second, hour, day, week, step, question, term, root, solution,
  // factor, number, side, angle, mark, example, hint, attempt, chance, part, thing, line, point, equation.
  "बार", "दफ़ा", "दफा", "तरीका", "तरह", "प्रकार", "मिनट", "सेकंड", "घंटा", "घंटे", "दिन", "हफ़्ता", "हफ्ता", "हफ़्ते", "हफ्ते", "स्टेप", "चरण", "प्रश्न", "सवाल",
  "पद", "मूल", "हल", "गुणनखंड", "संख्या", "भुजा", "कोण", "अंक", "नंबर", "उदाहरण", "संकेत", "हिंट", "कोशिश", "प्रयास", "मौका", "भाग", "चीज़", "चीज", "रेखा", "लाइन", "बिंदु", "समीकरण",
].map((word) => word.normalize("NFC"));

/**
 * Verbs that, right after "x 5", state it: "x 5 है" (x is 5), "x 5 होगा",
 * "x 5 ಆಗುತ್ತದೆ", "x 5 ಇದೆ", and their Latin spellings in Hinglish and
 * Kanglish ("x 5 hai", "x 5 aagutte"). Hindi forms are whole words; Kannada
 * ones are stems (ಆಗುತ್ತದೆ, ಆಗುತ್ತೆ, ಆಗ್ತದೆ all start ಆಗ). Matched whole, NFC.
 */
const hindiValueStatingVerbs = new Set(
  ["है", "हैं", "हे", "था", "थी", "थे", "हो", "होगा", "होगी", "होंगे", "होता", "होती", "होते", "आएगा", "आयेगा", "आएगी", "आता", "आती", "आते", "आया", "आई", "आयी",
    "मिलेगा", "मिलता", "मिला", "बनेगा", "बनता", "बना", "निकलेगा", "निकलता", "निकला", "रहेगा", "निकलेगी", "मिलेगी", "बनती"].map((word) => word.normalize("NFC")),
);
// Not "ಆಯ" alone (ಆಯ್ಕೆ is "option") or "ಅಂತ" (ಅಂತರ is "difference").
const kannadaValueStatingVerbStarts = ["ಆಗ", "ಆಯಿತು", "ಆಯ್ತು", "ಇದೆ", "ಇರುತ್ತ", "ಇರ್ತ", "ಬರುತ್ತ", "ಬರ್ತ", "ಬಂತು", "ಬರುವುದು", "ಸಿಗುತ್ತ", "ಸಿಗ್ತ", "ಸಿಕ್ತು", "ಸಿಕ್ಕಿತು"].map((word) =>
  word.normalize("NFC"),
);
const latinValueStatingVerbs = new Set([
  "hai", "hain", "he", "tha", "thi", "hoga", "hogi", "hoge", "hota", "hoti", "aayega", "aaega", "ayega", "aata", "ata", "aaya", "aya", "milega", "banta", "banega", "nikalta", "niklega",
  "aagutte", "agutte", "aaguttade", "aguttade", "aagtade", "aagtide", "aagatte", "aaytu", "aaitu", "ide", "irutte", "barutte", "bartide", "sigutte", "siguttade",
]);

/** The stand-in for any other Kannada or Hindi word: in none of the guard's word lists (references, counts, cues). */
export const indicWordStandIn = "word";
/** What a reference word before a number reads as (it's in the guard's English reference list). */
const referenceStandIn = "step";
/** What a count word after a number reads as (it's in the guard's English count list). */
const countStandIn = "times";

/**
 * Whether a Kannada or Hindi word states a value when a number follows it
 * (ಉತ್ತರ, ಬೆಲೆ, ಮೌಲ್ಯ, ಪರಿಹಾರ, उत्तर, मान, हल, inflected or not). The answer
 * guard (tutor/answerGuard.ts) counts a number right after one as asserted
 * as the answer: both languages put the verb last, so the cue sits just
 * before the number ("x का मान 5 है").
 */
export function isIndicValueCue(word: string): boolean {
  return valueCue(word.normalize("NFC")) !== undefined;
}

/** The cue a Kannada or Hindi word gives when a number follows it ("ಉತ್ತರವು" is still ಉತ್ತರ), or undefined. */
function valueCue(word: string): string | undefined {
  for (const [cueWord, cue] of valueCueWords) {
    const script = scriptOfCharacter(cueWord[0]);
    if (script !== "kannada" && script !== "devanagari") continue;
    const inflection = inflectionOf(cueWord, script);
    if (word.startsWith(inflection.stem) && endingMatches(inflection, word.slice(inflection.stem.length))) return cue;
  }
  return undefined;
}

/** Whether the word (inflected or not) is one of the stems, as indicScript reads inflections. */
function matchesAnyStem(word: string, stems: readonly string[]): boolean {
  const normalised = word.normalize("NFC");
  for (const stem of stems) {
    const script = scriptOfCharacter(stem[0]);
    if (script !== "kannada" && script !== "devanagari") continue;
    const inflection = inflectionOf(stem, script);
    if (normalised.startsWith(inflection.stem) && endingMatches(inflection, normalised.slice(inflection.stem.length))) return true;
  }
  return false;
}

/** A Kannada or Hindi word that makes the number after it a reference: ಹಂತ 2, ಪ್ರಶ್ನೆ 3, चरण 2, प्रश्न 2, पेज 5. */
export function isIndicReferenceWord(word: string): boolean {
  return matchesAnyStem(word, referenceWordStems);
}

/** A Kannada or Hindi word that makes the number before it a count: ಎರಡು ಸಲ, 2 ನಿಮಿಷ, ಎರಡು ರೀತಿಯಲ್ಲಿ, दो बार, दो तरीकों, 2 मिनट. */
export function isIndicCountWord(word: string): boolean {
  return matchesAnyStem(word, countWordStems);
}

/**
 * A verb that, right after "<letter> <number>", says the letter is that
 * number: "x 5 है", "x 5 होगा", "x 5 ಆಗುತ್ತದೆ", "x 5 ಇದೆ", "x 5 hai",
 * "x 5 aagutte" (both languages put the verb last and need no "=").
 */
export function isValueStatingVerb(word: string): boolean {
  const normalised = word.normalize("NFC");
  if (hindiValueStatingVerbs.has(normalised)) return true;
  if (latinValueStatingVerbs.has(normalised.toLowerCase())) return true;
  return scriptOfCharacter(normalised[0] ?? "") === "kannada" && kannadaValueStatingVerbStarts.some((start) => normalised.startsWith(start));
}

/** "यह", "तो", "ಇದು", "ಹಾಗಾಗಿ"… before a number: with a stating verb after it (isValueStatingVerb), the number is the result. */
export function isIndicResultSubject(word: string): boolean {
  return resultSubjectWords.has(word.normalize("NFC").toLowerCase());
}

/** The sentence for `AnswerGuard.checkSentence`: numbers as digits, Indian-language words as stand-ins the guard can see. */
export function guardReadableText(sentence: string): string {
  const normalised = normalizeNumberWords(sentence).replace(/[।॥]/g, ".");
  return normalised.replace(indicWordPattern, (word, offset: number, whole: string) => {
    const before = whole[offset - 1] ?? "";
    const after = whole.slice(offset + word.length);
    const nextIsNumber = /^\s*-?\d/.test(after);
    const previousIsNumber = /\d\s*$/.test(whole.slice(0, offset));
    const replacement =
      (nextIsNumber ? valueCue(word.normalize("NFC"))?.concat(" is") : undefined) ??
      (previousIsNumber && isIndicCountWord(word) ? countStandIn : undefined) ??
      (nextIsNumber && isIndicReferenceWord(word) ? referenceStandIn : undefined) ??
      indicWordStandIn;
    const spaceBefore = /[A-Za-z0-9)\]]/.test(before) ? " " : "";
    const spaceAfter = /^[A-Za-z0-9(]/.test(after) ? " " : "";
    return `${spaceBefore}${replacement}${spaceAfter}`;
  });
}
