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
// - । and ॥ become full stops.
// English text passes through unchanged. Like normalizeNumberWords, this is
// for the guard to read, never to show.

import { endingMatches, inflectionOf, indicWordPattern, scriptOfCharacter } from "./indicScript.js";
import { normalizeNumberWords } from "./numberWords.js";

/** Words that state a value when a number follows (SOV order), with the English cue the guard knows. */
const valueCueWords: readonly (readonly [string, string])[] = [
  ["ಉತ್ತರ", "answer"], ["ಬೆಲೆ", "value"], ["ಮೌಲ್ಯ", "value"], ["ಪರಿಹಾರ", "solution"],
  ["उत्तर", "answer"], ["मान", "value"], ["हल", "solution"],
].map(([word, cue]) => [word.normalize("NFC"), cue] as const);

/** The stand-in for any other Kannada or Hindi word: in none of the guard's word lists (references, counts, cues). */
export const indicWordStandIn = "word";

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

/** The sentence for `AnswerGuard.checkSentence`: numbers as digits, Indian-language words as stand-ins the guard can see. */
export function guardReadableText(sentence: string): string {
  const normalised = normalizeNumberWords(sentence).replace(/[।॥]/g, ".");
  return normalised.replace(indicWordPattern, (word, offset: number, whole: string) => {
    const before = whole[offset - 1] ?? "";
    const after = whole.slice(offset + word.length);
    const nextIsNumber = /^\s*-?\d/.test(after);
    const replacement = (nextIsNumber ? valueCue(word.normalize("NFC")) : undefined)?.concat(" is") ?? indicWordStandIn;
    const spaceBefore = /[A-Za-z0-9)\]]/.test(before) ? " " : "";
    const spaceAfter = /^[A-Za-z0-9(]/.test(after) ? " " : "";
    return `${spaceBefore}${replacement}${spaceAfter}`;
  });
}
