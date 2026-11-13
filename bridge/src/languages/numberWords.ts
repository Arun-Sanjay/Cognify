// Kannada and Hindi number words → digits, so the answer guard sees them
// (explanation-pipeline.md §6 rule 2). The brief asks Claude to write every
// number in digits in every language, but a reply may still say "ಎರಡೂವರೆ" or
// "ढाई", and a digits-only check would let 2.5 through.
//
// What's rewritten:
// - Kannada and Devanagari digits (೨೫, २५) become ASCII digits, everywhere;
// - cardinals: ಸೊನ್ನೆ/ಶೂನ್ಯ … ಒಂಬತ್ತು, the teens, the tens and their fused
//   forms (ಇಪ್ಪತ್ತೈದು = 25), the hundreds (ಇನ್ನೂರು, ನೂರೈವತ್ತು = 150), ಸಾವಿರ,
//   ಲಕ್ಷ, ಕೋಟಿ; Hindi शून्य, every word from एक to निन्यानवे (Hindi has one
//   for each), सौ, हज़ार, लाख, करोड़; spaced compounds ("दो सौ पचास" = 250);
// - Kannada endings: case endings stay on the digits as Kannada writes them
//   (ಎರಡರಿಂದ → 2ರಿಂದ), and a fused copula is split off (ಐದಾಗುತ್ತದೆ → 5 ಆಗುತ್ತದೆ);
// - the fraction words both languages use for everyday numbers: ಅರ್ಧ ½,
//   ಕಾಲು ¼, ಮುಕ್ಕಾಲು ¾, ಒಂದೂವರೆ 1½, ಎರಡೂವರೆ 2½ (any number + ೂವರೆ), and
//   ೂಕಾಲು/ೂಮುಕ್ಕಾಲು; आधा ½, चौथाई ¼ (तीन चौथाई = 3/4), तिहाई ⅓, पौना ¾,
//   सवा +¼, पौने −¼, साढ़े +½, डेढ़ 1½, ढाई 2½, also before सौ/हज़ार/लाख
//   (ढाई सौ = 250, सवा लाख = 125000);
// - a decimal point said as a word (दो दशमलव पाँच, ಎರಡು ಪಾಯಿಂಟ್ ಐದು = 2.5),
//   "by" between two numbers (तीन बटा चार, ಮೂರು ಬೈ ನಾಲ್ಕು = 3/4), and a
//   minus sign said as a word (ऋण 5, ಮೈನಸ್ ಐದು = -5).
//
// What's left alone, because it isn't a value: ordinals (ಐದನೇ, पाँचवाँ),
// "both"/"all three" (ಎರಡೂ, दोनों, तीनों), ಒಂದು and एक used as "a" (ಒಂದು
// ಭಿನ್ನರಾಶಿ, एक भिन्न: a fraction), and दो as the verb "give" after a verb
// (भाग दो, divide). English number words are left to the guard's own reader
// (tutor/spokenMaths.ts), which knows their English contexts.
//
// Every table runs whatever language the student chose: the scripts can't be
// confused with each other, and a student in an English session may still
// ask for a Hindi explanation.
//
// The result is for the guard to read, never to show: the display keeps
// Claude's words.

import { asIndependentWord, asciiDigits, devanagariLetterClass, isCombiningMark, kannadaLetterClass, type Script } from "./indicScript.js";

// MARK: Tables

const nfc = (text: string) => text.normalize("NFC");
const table = <Value>(entries: readonly (readonly [string, Value])[]) => new Map(entries.map(([word, value]) => [nfc(word), value] as const));

const kannadaUnits = table<number>([
  ["ಸೊನ್ನೆ", 0], ["ಶೂನ್ಯ", 0], ["ಒಂದು", 1], ["ಎರಡು", 2], ["ಮೂರು", 3], ["ನಾಲ್ಕು", 4], ["ಐದು", 5], ["ಆರು", 6], ["ಏಳು", 7], ["ಎಂಟು", 8],
  ["ಒಂಬತ್ತು", 9], ["ಒಂಭತ್ತು", 9], ["ಹತ್ತು", 10], ["ಹನ್ನೊಂದು", 11], ["ಹನ್ನೆರಡು", 12], ["ಹದಿಮೂರು", 13], ["ಹದಿನಾಲ್ಕು", 14], ["ಹದಿನೈದು", 15],
  ["ಹದಿನಾರು", 16], ["ಹದಿನೇಳು", 17], ["ಹದಿನೆಂಟು", 18], ["ಹತ್ತೊಂಬತ್ತು", 19], ["ಹತ್ತೊಂಭತ್ತು", 19],
]);
/** Tens fuse with a unit after them: ಇಪ್ಪತ್ತ + ಐದು → ಇಪ್ಪತ್ತೈದು, ಇಪ್ಪತ್ + ನಾಲ್ಕು → ಇಪ್ಪತ್ನಾಲ್ಕು. */
const kannadaTens = table<number>([
  ["ಇಪ್ಪತ್ತು", 20], ["ಮೂವತ್ತು", 30], ["ನಲವತ್ತು", 40], ["ನಲ್ವತ್ತು", 40], ["ಐವತ್ತು", 50], ["ಅರವತ್ತು", 60], ["ಎಪ್ಪತ್ತು", 70],
  ["ಎಂಬತ್ತು", 80], ["ಎಂಭತ್ತು", 80], ["ತೊಂಬತ್ತು", 90], ["ತೊಂಭತ್ತು", 90],
]);
/** Hundreds fuse with what follows: ನೂರ + ಐದು → ನೂರೈದು, ಇನ್ನೂರ + ಹತ್ತು → ಇನ್ನೂರಹತ್ತು. ನೂರು alone also multiplies (ಎರಡು ನೂರು). */
const kannadaHundreds = table<number>([
  ["ನೂರು", 100], ["ಇನ್ನೂರು", 200], ["ಮುನ್ನೂರು", 300], ["ನಾನೂರು", 400], ["ನಾನ್ನೂರು", 400], ["ಐನೂರು", 500], ["ಆರುನೂರು", 600], ["ಆರ್ನೂರು", 600],
  ["ಏಳುನೂರು", 700], ["ಏಳ್ನೂರು", 700], ["ಎಂಟುನೂರು", 800], ["ಎಂಟ್ನೂರು", 800], ["ಒಂಬೈನೂರು", 900], ["ಒಂಬತ್ತುನೂರು", 900],
]);
const kannadaScales = table<number>([["ಸಾವಿರ", 1000], ["ಲಕ್ಷ", 100_000], ["ಕೋಟಿ", 10_000_000]]);
const kannadaFractions = table<readonly [number, number]>([["ಅರ್ಧ", [1, 2]], ["ಕಾಲು", [1, 4]], ["ಮುಕ್ಕಾಲು", [3, 4]]]);
/** After a number with its ು lengthened to ೂ: ಎರಡೂವರೆ 2½, ಎರಡೂಕಾಲು 2¼, ಎರಡೂಮುಕ್ಕಾಲು 2¾. */
const kannadaAddedFractions: readonly (readonly [string, number])[] = [["ವರೆ", 0.5], ["ಮುಕ್ಕಾಲು", 0.75], ["ಕಾಲು", 0.25]].map(([word, value]) => [nfc(word as string), value as number] as const);

const hindiNumbers = table<number>([
  ["शून्य", 0], ["एक", 1], ["दो", 2], ["तीन", 3], ["चार", 4], ["पाँच", 5], ["पांच", 5], ["छह", 6], ["छः", 6], ["छै", 6], ["सात", 7], ["आठ", 8], ["नौ", 9], ["दस", 10],
  ["ग्यारह", 11], ["बारह", 12], ["तेरह", 13], ["चौदह", 14], ["पंद्रह", 15], ["पन्द्रह", 15], ["सोलह", 16], ["सत्रह", 17], ["अठारह", 18], ["उन्नीस", 19],
  ["बीस", 20], ["इक्कीस", 21], ["बाईस", 22], ["तेईस", 23], ["चौबीस", 24], ["पच्चीस", 25], ["छब्बीस", 26], ["सत्ताईस", 27], ["अट्ठाईस", 28], ["अठाईस", 28], ["उनतीस", 29],
  ["तीस", 30], ["इकतीस", 31], ["इकत्तीस", 31], ["बत्तीस", 32], ["तैंतीस", 33], ["चौंतीस", 34], ["पैंतीस", 35], ["छत्तीस", 36], ["सैंतीस", 37], ["अड़तीस", 38], ["उनतालीस", 39],
  ["चालीस", 40], ["इकतालीस", 41], ["बयालीस", 42], ["तैंतालीस", 43], ["चवालीस", 44], ["चौवालीस", 44], ["पैंतालीस", 45], ["छियालीस", 46], ["सैंतालीस", 47], ["अड़तालीस", 48], ["उनचास", 49],
  ["पचास", 50], ["इक्यावन", 51], ["बावन", 52], ["तिरेपन", 53], ["तिरपन", 53], ["चौवन", 54], ["चौव्वन", 54], ["पचपन", 55], ["छप्पन", 56], ["सत्तावन", 57], ["अट्ठावन", 58], ["अठावन", 58], ["उनसठ", 59],
  ["साठ", 60], ["इकसठ", 61], ["बासठ", 62], ["तिरसठ", 63], ["चौंसठ", 64], ["पैंसठ", 65], ["छियासठ", 66], ["सड़सठ", 67], ["सरसठ", 67], ["अड़सठ", 68], ["उनहत्तर", 69],
  ["सत्तर", 70], ["इकहत्तर", 71], ["बहत्तर", 72], ["तिहत्तर", 73], ["चौहत्तर", 74], ["पचहत्तर", 75], ["छिहत्तर", 76], ["सतहत्तर", 77], ["अठहत्तर", 78], ["उन्यासी", 79], ["उनासी", 79],
  ["अस्सी", 80], ["इक्यासी", 81], ["बयासी", 82], ["तिरासी", 83], ["चौरासी", 84], ["पचासी", 85], ["छियासी", 86], ["सत्तासी", 87], ["अट्ठासी", 88], ["नवासी", 89],
  ["नब्बे", 90], ["इक्यानवे", 91], ["बानवे", 92], ["तिरानवे", 93], ["चौरानवे", 94], ["पचानवे", 95], ["पंचानवे", 95], ["छियानवे", 96], ["सत्तानवे", 97], ["अट्ठानवे", 98], ["निन्यानवे", 99], ["निन्यानबे", 99],
  // Values with a half built in.
  ["डेढ़", 1.5], ["ढाई", 2.5], ["अढ़ाई", 2.5],
]);
const hindiScales = table<number>([["हज़ार", 1000], ["हजार", 1000], ["लाख", 100_000], ["करोड़", 10_000_000], ["करोड", 10_000_000]]);
const hindiHundred = nfc("सौ");
/** Standalone fraction words. */
const hindiFractions = table<readonly [number, number]>([["आधा", [1, 2]], ["आधी", [1, 2]], ["आधे", [1, 2]], ["पौना", [3, 4]], ["पौनी", [3, 4]]]);
/** Words that name the denominator after a count: तीन चौथाई = 3/4, दो तिहाई = 2/3. */
const hindiDenominators = table<number>([["चौथाई", 4], ["तिहाई", 3]]);
/** Before a number: सवा दो = 2¼, पौने दो = 1¾, साढ़े तीन = 3½. */
const hindiModifiers = table<number>([["सवा", 0.25], ["पौने", -0.25], ["साढ़े", 0.5], ["साढे", 0.5]]);

const decimalPointWords = new Set(["दशमलव", "पॉइंट", "प्वाइंट", "पॉइन्ट", "ಪಾಯಿಂಟ್", "ದಶಮಾಂಶ", "point"].map(nfc));
/** Also a geometric point (बिंदु A, ಬಿಂದು A): a decimal point only with a number on each side, like the others. */
const decimalPointWordsBetweenNumbers = new Set(["बिंदु", "ಬಿಂದು"].map(nfc));
const overWords = new Set(["बटा", "बटे", "ಬೈ"].map(nfc));
const minusWords = new Set(["ऋण", "माइनस", "मायनस", "ಋಣ", "ಮೈನಸ್"].map(nfc));
const plusWords = new Set(["प्लस", "ಪ್ಲಸ್"].map(nfc));
const equalsWords = new Set(["बराबर"].map(nfc));

/** After a bare ಒಂದು or एक, these make it the number one; any other word makes it "a". */
const kannadaWordsAfterTheNumberOne = ["ಆಗ", "ಆದ", "ಆಯಿ", "ಇದೆ", "ಇರುತ್ತ", "ಮತ್ತು", "ಅಥವಾ"].map(nfc);
const hindiWordsAfterTheNumberOne = new Set(
  ["है", "हैं", "था", "थी", "थे", "हो", "होगा", "होगी", "होंगे", "होता", "होती", "होते", "आता", "आती", "आते", "आया", "आई", "आएगा", "आयेगा", "बनता", "बनती", "बनेगा",
    "मिलता", "मिलती", "मिलेगा", "मिला", "रहेगा", "रहता", "रहती", "के", "का", "की", "को", "से", "में", "पर", "तक", "और", "या", "तथा", "एवं"].map(nfc),
);
/** A verb before दो makes it "give" (भाग दो: divide), as do the -ने forms (रहने दो: let it be). */
const hindiVerbsBeforeDo = new Set(["भाग", "जोड़", "घटा", "लिख", "बता", "निकाल", "रख", "कर", "हटा", "बदल", "मिला", "डाल", "दिखा", "समझा", "बना", "छोड़", "लगा"].map(nfc));

// MARK: Tokens

interface Token {
  kind: "word" | "digits" | "space" | "other";
  script?: Script;
  text: string;
}

const tokenPattern = new RegExp(
  `([${kannadaLetterClass}\\u200C\\u200D]+)|([${devanagariLetterClass}\\u200C\\u200D]+)|([A-Za-z]+)|(\\d+(?:\\.\\d+)?)|([ \\t\\u00A0]+)|([\\s\\S])`,
  "gu",
);

function tokenise(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(tokenPattern)) {
    const [whole, kannada, devanagari, latin, digits, space] = match;
    if (kannada) tokens.push({ kind: "word", script: "kannada", text: kannada });
    else if (devanagari) tokens.push({ kind: "word", script: "devanagari", text: devanagari });
    else if (latin) tokens.push({ kind: "word", script: "latin", text: latin });
    else if (digits) tokens.push({ kind: "digits", text: digits });
    else if (space) tokens.push({ kind: "space", text: space });
    else {
      const last = tokens.at(-1);
      if (last?.kind === "other") last.text += whole;
      else tokens.push({ kind: "other", text: whole });
    }
  }
  return tokens;
}

// MARK: Reading one word

/** What follows a number inside its word. */
interface Ending {
  /** Kept on the digits, as Kannada writes them: 2ರಿಂದ. */
  glued: string;
  /** A fused verb split off as its own word: ಐದಾಗುತ್ತದೆ → "ಆಗುತ್ತದೆ". */
  copula: string;
  /** A case ending that ends the number (ಐದನ್ನು), not the joining ದ of ಸಾವಿರದ ಐನೂರು. */
  closesNumber: boolean;
}

const noEnding: Ending = Object.freeze({ glued: "", copula: "", closesNumber: false });

type Piece =
  | { kind: "number"; value: number; isBareOne: boolean; ending: Ending }
  | { kind: "hundred"; ending: Ending }
  | { kind: "scale"; value: number; ending: Ending }
  | { kind: "fraction"; numerator: number; denominator: number; ending: Ending }
  | { kind: "denominator"; denominator: number }
  | { kind: "modifier"; delta: number }
  | { kind: "decimal-point" }
  | { kind: "over" }
  | { kind: "minus" };

function readWord(token: Token | undefined): Piece | undefined {
  if (!token || token.kind !== "word") return undefined;
  const word = nfc(token.text);
  // Every decimal word is only ever read between two numbers (readNumberPhrase), so बिंदु and "point" alone stay words.
  if (decimalPointWords.has(word) || decimalPointWordsBetweenNumbers.has(word)) return { kind: "decimal-point" };
  if (token.script === "latin") return undefined;
  if (overWords.has(word)) return { kind: "over" };
  if (minusWords.has(word)) return { kind: "minus" };
  if (token.script === "devanagari") return readHindiWord(word);
  return readKannadaWord(word);
}

function readHindiWord(word: string): Piece | undefined {
  const number = hindiNumbers.get(word);
  if (number !== undefined) return { kind: "number", value: number, isBareOne: number === 1, ending: noEnding };
  if (word === hindiHundred) return { kind: "hundred", ending: noEnding };
  const scale = hindiScales.get(word);
  if (scale !== undefined) return { kind: "scale", value: scale, ending: noEnding };
  const fraction = hindiFractions.get(word);
  if (fraction) return { kind: "fraction", numerator: fraction[0], denominator: fraction[1], ending: noEnding };
  const denominator = hindiDenominators.get(word);
  if (denominator !== undefined) return { kind: "denominator", denominator };
  const delta = hindiModifiers.get(word);
  if (delta !== undefined) return { kind: "modifier", delta };
  return undefined;
}

/** Endings after a number's stem (the word less its final ು): ಐದ+ನ್ನು, ಐದ+ರಿಂದ. */
const kannadaNumberEndings = ["ನ್ನು", "ನ್ನೂ", "ಕ್ಕೆ", "ಕ್ಕೂ", "ಕ್ಕಿಂತ", "ಕ್ಕಿಂತಲೂ", "ರ", "ರಿಂದ", "ರಿಂದಲೂ", "ರಲ್ಲಿ", "ರಲ್ಲೂ", "ರಷ್ಟು", "ರಂತೆ", "ರವರೆಗೆ", "ರವರೆಗೂ"].map(nfc);
/** After ಸಾವಿರ, ಲಕ್ಷ, ಅರ್ಧ, ಶೂನ್ಯ (an inherent -a). ದ joins a following number (ಸಾವಿರದ ಐನೂರು). */
const kannadaAEndings = ["ವು", "ವನ್ನು", "ಕ್ಕೆ", "ಕ್ಕೂ", "ಕ್ಕಿಂತ", "ದಲ್ಲಿ", "ದಿಂದ", "ದಷ್ಟು", "ದಂತೆ"].map(nfc);
/** After ಸೊನ್ನೆ, ಕೋಟಿ, -ವರೆ (an -e or -i). */
const kannadaEEndings = ["ಯು", "ಯನ್ನು", "ಯ", "ಗೆ", "ಗೂ", "ಗಿಂತ", "ಯಲ್ಲಿ", "ಯಿಂದ", "ಯಷ್ಟು", "ಯಂತೆ"].map(nfc);
/** A verb fused on: ಐದಾಗುತ್ತದೆ (becomes five), ಐದಾದರೆ (if it's five), ಐದಾಯಿತು. */
const fusedCopulaStarts = ["ಾಗ", "ಾದ", "ಾಯಿ"].map(nfc);
const kannadaOrdinalEnding = nfc("ನೇ");
const kannadaEmphatic = nfc("ೇ");
const kannadaInclusive = nfc("ೂ");

/** Every Kannada number word a longer word can start with, longest first (ಹತ್ತೊಂಬತ್ತು before ಹತ್ತು). */
const kannadaWordStarts: readonly { base: string; piece: Piece }[] = [
  ...[...kannadaUnits, ...kannadaTens].map(([base, value]) => ({ base, piece: { kind: "number", value, isBareOne: value === 1, ending: noEnding } as Piece })),
  ...[...kannadaHundreds].map(([base, value]) => ({ base, piece: (value === 100 ? { kind: "hundred", ending: noEnding } : { kind: "number", value, isBareOne: false, ending: noEnding }) as Piece })),
  ...[...kannadaScales].map(([base, value]) => ({ base, piece: { kind: "scale", value, ending: noEnding } as Piece })),
  ...[...kannadaFractions].map(([base, [numerator, denominator]]) => ({ base, piece: { kind: "fraction", numerator, denominator, ending: noEnding } as Piece })),
].sort((first, second) => second.base.length - first.base.length);

/**
 * One Kannada word as a number piece, or undefined (including on purpose:
 * ordinals and ಎರಡೂ "both" aren't values). `maximum` limits it to the part
 * of a fused compound after tens or hundreds.
 */
function readKannadaWord(word: string, maximum = Infinity): Piece | undefined {
  const exact = exactKannada(word);
  if (exact) return valueOf(exact) <= maximum ? exact : undefined;
  for (const { base, piece } of kannadaWordStarts) {
    if (valueOf(piece) > maximum || (maximum !== Infinity && piece.kind !== "number")) continue;
    const isUFinal = base.endsWith("ು");
    const stem = isUFinal ? base.slice(0, -1) : base;
    if (!word.startsWith(stem)) continue;
    const rest = word.slice(stem.length);
    const reading = isUFinal ? readAfterUStem(piece, base, rest) : readAfterOtherStem(piece, base, rest);
    if (reading === null) return undefined; // an ordinal or "both": not a value, and not another number either
    if (reading) return reading;
  }
  return maximum > 20 ? readShortTensStem(word) : undefined;
}

function exactKannada(word: string): Piece | undefined {
  const unit = kannadaUnits.get(word) ?? kannadaTens.get(word);
  if (unit !== undefined) return { kind: "number", value: unit, isBareOne: unit === 1, ending: noEnding };
  const hundred = kannadaHundreds.get(word);
  if (hundred === 100) return { kind: "hundred", ending: noEnding };
  if (hundred !== undefined) return { kind: "number", value: hundred, isBareOne: false, ending: noEnding };
  const scale = kannadaScales.get(word);
  if (scale !== undefined) return { kind: "scale", value: scale, ending: noEnding };
  const fraction = kannadaFractions.get(word);
  if (fraction) return { kind: "fraction", numerator: fraction[0], denominator: fraction[1], ending: noEnding };
  return undefined;
}

function valueOf(piece: Piece): number {
  if (piece.kind === "number" || piece.kind === "scale") return piece.value;
  if (piece.kind === "hundred") return 100;
  return 0;
}

/** ಐದು's stem ಐದ followed by `rest`. null: a word that isn't a value (ಐದನೇ, ಎರಡೂ). */
function readAfterUStem(piece: Piece, base: string, rest: string): Piece | null | undefined {
  const value = valueOf(piece);
  // ಎರಡೂವರೆ, ಎರಡುವರೆ, ಎರಡೂಕಾಲು: a fraction added on, maybe with an ending of its own.
  for (const lengthened of [kannadaInclusive, "ು"]) {
    if (!rest.startsWith(lengthened)) continue;
    for (const [added, amount] of kannadaAddedFractions) {
      if (!rest.startsWith(lengthened + added, 0)) continue;
      const after = rest.slice(lengthened.length + added.length);
      const ending = after === "" ? noEnding : added === nfc("ವರೆ") ? eEnding(after) : undefined;
      if (ending && piece.kind === "number") return { kind: "number", value: value + amount, isBareOne: false, ending };
    }
  }
  // ಇನ್ನೂರ ಐವತ್ತು, ನೂರ ಐದು: a hundred's joining form, before the rest of the number.
  if (rest === "" && kannadaHundreds.has(base)) return value === 100 ? { kind: "hundred", ending: noEnding } : { kind: "number", value, isBareOne: false, ending: noEnding };
  if (rest === kannadaOrdinalEnding || rest.startsWith(kannadaOrdinalEnding)) return null;
  if (rest === kannadaInclusive) return null;
  if (kannadaNumberEndings.includes(rest)) return withEnding(piece, { glued: rest, copula: "", closesNumber: true });
  // ಐದೇ "just five"; but ಒಂದೇ is "the same", not a number.
  if (rest === kannadaEmphatic) return value === 1 ? null : withEnding(piece, { glued: "", copula: "", closesNumber: true });
  if (fusedCopulaStarts.some((start) => rest.startsWith(start))) return withEnding(piece, { glued: "", copula: asIndependentWord(rest, "kannada") ?? rest, closesNumber: true });

  // Fused compounds: tens + a unit (ಇಪ್ಪತ್ತೈದು), hundreds + up to 99 (ನೂರೈವತ್ತು).
  const combinesWith = kannadaTens.has(base) ? 9 : kannadaHundreds.has(base) ? 99 : 0;
  if (combinesWith === 0 || piece.kind === "fraction") return undefined;
  const continuation = isCombiningMark(rest[0]) ? asIndependentWord(rest, "kannada") : rest;
  if (!continuation) return undefined;
  const inner = readKannadaWord(continuation, combinesWith);
  if (!inner || inner.kind !== "number" || inner.value < 1 || inner.value > combinesWith) return undefined;
  return { kind: "number", value: value + inner.value, isBareOne: false, ending: inner.ending };
}

/** ಸಾವಿರ's, ಸೊನ್ನೆ's or ಅರ್ಧ's endings: the word itself is the stem. */
function readAfterOtherStem(piece: Piece, base: string, rest: string): Piece | undefined {
  const isEFinal = /[ೆಿ]$/.test(base);
  if (isEFinal) {
    const ending = eEnding(rest);
    return ending ? withEnding(piece, ending) : undefined;
  }
  if (rest === nfc("ದ") && piece.kind === "scale") return withEnding(piece, { glued: "", copula: "", closesNumber: false });
  if (kannadaAEndings.includes(rest) || rest === nfc("ದ")) return withEnding(piece, { glued: rest, copula: "", closesNumber: true });
  if (rest === nfc("ವೇ")) return withEnding(piece, { glued: "", copula: "", closesNumber: true });
  for (const start of fusedCopulaStarts) {
    const glide = nfc("ವ") + start;
    if (rest.startsWith(glide)) return withEnding(piece, { glued: "", copula: asIndependentWord(rest.slice(1), "kannada") ?? rest, closesNumber: true });
  }
  return undefined;
}

function eEnding(rest: string): Ending | undefined {
  if (kannadaEEndings.includes(rest)) return { glued: rest, copula: "", closesNumber: true };
  if (rest === nfc("ಯೇ")) return { glued: "", copula: "", closesNumber: true };
  for (const start of fusedCopulaStarts) {
    if (rest.startsWith(nfc("ಯ") + start)) return { glued: "", copula: asIndependentWord(rest.slice(1), "kannada") ?? rest, closesNumber: true };
  }
  return undefined;
}

function withEnding(piece: Piece, ending: Ending): Piece {
  if (piece.kind === "number") return { ...piece, isBareOne: false, ending };
  if (piece.kind === "scale" || piece.kind === "hundred" || piece.kind === "fraction") return { ...piece, ending };
  return piece;
}

/** ಇಪ್ಪತ್ನಾಲ್ಕು, ಮೂವತ್ಮೂರು: the tens' short stem (ತ್ತು → ತ್) before a unit that starts with a consonant. */
function readShortTensStem(word: string): Piece | undefined {
  for (const [base, value] of kannadaTens) {
    const shortStem = base.slice(0, -nfc("ತ್ತು").length) + nfc("ತ್");
    if (!word.startsWith(shortStem) || word.length === shortStem.length) continue;
    const inner = readKannadaWord(word.slice(shortStem.length), 9);
    if (inner?.kind === "number" && inner.value >= 1 && inner.value <= 9) return { kind: "number", value: value + inner.value, isBareOne: false, ending: inner.ending };
  }
  return undefined;
}

// MARK: Reading a whole number

interface NumberReading {
  /** Digits as the guard reads them: "25", "2.5", "3/4", "-5". */
  digits: string;
  ending: Ending;
  /** Tokens used, from the first. */
  length: number;
  /** A lone ಒಂದು or एक: the caller decides whether it's "one" or "a". */
  isBareOne: boolean;
}

function pieceAt(tokens: readonly Token[], index: number): Piece | undefined {
  const token = tokens[index];
  if (!token || token.kind !== "word") return undefined;
  return readWord(token);
}

/** The index of the next word after one run of spaces, or -1. */
function nextWordIndex(tokens: readonly Token[], index: number): number {
  return tokens[index]?.kind === "space" && tokens[index + 1] !== undefined ? index + 1 : -1;
}

/** A cardinal from tokens[start]: ಎರಡು ಸಾವಿರದ ಐನೂರು, सवा दो सौ, डेढ़, ಇಪ್ಪತ್ತೈದರಿಂದ. */
function readCardinal(tokens: readonly Token[], start: number, language: "kannada" | "devanagari"): { value: number; ending: Ending; end: number; pieces: number; isBareOne: boolean } | undefined {
  let total = 0;
  let current = 0;
  let saw = false;
  let lastScale = Infinity;
  let pendingDelta: number | undefined;
  let ending: Ending = noEnding;
  let end = start;
  let pieces = 0;
  let isBareOne = false;
  for (let index = start; index !== -1 && index < tokens.length; index = nextWordIndex(tokens, index + 1)) {
    const token = tokens[index];
    if (token.kind !== "word" || (token.script !== language && token.script !== undefined)) break;
    const piece = pieceAt(tokens, index);
    if (!piece) break;
    let accepted = false;
    if (piece.kind === "modifier") {
      if (saw || pendingDelta !== undefined) break;
      pendingDelta = piece.delta;
      accepted = true;
    } else if (piece.kind === "number") {
      const value = piece.value + (pendingDelta ?? 0);
      if (!saw || (current === 0 && lastScale !== Infinity)) current = value;
      else if (Number.isInteger(current) && current > 0 && current % 100 === 0 && piece.value < 100 && pendingDelta === undefined) current += value;
      else if (language === "kannada" && current >= 20 && current < 100 && current % 10 === 0 && piece.value < 10) current += value;
      else break;
      isBareOne = !saw && pendingDelta === undefined && piece.isBareOne;
      pendingDelta = undefined;
      ending = piece.ending;
      accepted = true;
    } else if (piece.kind === "hundred") {
      if (!saw && pendingDelta === undefined) current = 100;
      else if (!saw) current = (1 + pendingDelta!) * 100;
      else if (current > 0 && current < 100) current *= 100;
      else break;
      pendingDelta = undefined;
      ending = piece.ending;
      isBareOne = false;
      accepted = true;
    } else if (piece.kind === "scale") {
      if (piece.value >= lastScale) break;
      const multiplier = !saw ? 1 + (pendingDelta ?? 0) : current === 0 ? 1 : current;
      total += multiplier * piece.value;
      current = 0;
      lastScale = piece.value;
      pendingDelta = undefined;
      ending = piece.ending;
      isBareOne = false;
      accepted = true;
    }
    if (!accepted) break;
    saw = piece.kind !== "modifier" || saw;
    pieces += 1;
    end = index + 1;
    if (ending.closesNumber) break;
  }
  if (!saw || pendingDelta !== undefined) return undefined;
  return { value: total + current, ending, end, pieces, isBareOne };
}

/** A whole number phrase from tokens[start], or undefined: sign, cardinal or fraction word, decimal part, "by". */
function readNumberPhrase(tokens: readonly Token[], start: number): NumberReading | undefined {
  let index = start;
  let sign = "";
  const first = pieceAt(tokens, index);
  if (first?.kind === "minus") {
    const after = nextWordIndex(tokens, index + 1);
    if (after === -1) return undefined;
    sign = "-";
    index = after;
  }

  let digits: string;
  let ending: Ending = noEnding;
  let isBareOne = false;
  let end: number;
  const token = tokens[index];
  if (token?.kind === "digits") {
    digits = token.text;
    end = index + 1;
    // Digits start a phrase only when a word after them belongs to it ("3 बटा चार", "2 दशमलव 5").
    const after = nextWordIndex(tokens, end);
    const afterPiece = after === -1 ? undefined : pieceAt(tokens, after);
    if (!sign && afterPiece?.kind !== "over" && afterPiece?.kind !== "decimal-point" && afterPiece?.kind !== "denominator") return undefined;
  } else if (token?.kind === "word" && (token.script === "kannada" || token.script === "devanagari")) {
    const piece = pieceAt(tokens, index);
    if (piece?.kind === "fraction") {
      digits = `${piece.numerator}/${piece.denominator}`;
      ending = piece.ending;
      end = index + 1;
    } else if (piece?.kind === "denominator") {
      digits = `1/${piece.denominator}`;
      end = index + 1;
    } else {
      const cardinal = readCardinal(tokens, index, token.script);
      if (!cardinal) return undefined;
      digits = formatNumber(cardinal.value);
      ending = cardinal.ending;
      isBareOne = cardinal.isBareOne && !sign;
      end = cardinal.end;
      // तीन चौथाई = 3/4, दो तिहाई = 2/3.
      const after = isBare(ending) ? nextWordIndex(tokens, end) : -1;
      const afterPiece = after === -1 ? undefined : pieceAt(tokens, after);
      if (afterPiece?.kind === "denominator" && Number.isInteger(cardinal.value)) {
        digits = `${cardinal.value}/${afterPiece.denominator}`;
        end = after + 1;
        isBareOne = false;
      }
    }
  } else {
    return undefined;
  }

  // A decimal point said as a word, then its digits one by one: दो दशमलव दो पाँच = 2.25.
  if (isBare(ending) && /^\d+$/.test(digits)) {
    const pointIndex = nextWordIndex(tokens, end);
    const point = pointIndex === -1 ? undefined : pieceAt(tokens, pointIndex);
    if (point?.kind === "decimal-point") {
      const decimals = readDecimalDigits(tokens, nextWordIndex(tokens, pointIndex + 1));
      if (decimals) {
        digits = `${digits}.${decimals.digits}`;
        ending = decimals.ending;
        end = decimals.end;
        isBareOne = false;
      }
    }
  }

  // "by" between two numbers: तीन बटा चार = 3/4.
  if (isBare(ending) && !digits.includes("/")) {
    const overIndex = nextWordIndex(tokens, end);
    if (overIndex !== -1 && pieceAt(tokens, overIndex)?.kind === "over") {
      const denominatorIndex = nextWordIndex(tokens, overIndex + 1);
      const denominator = denominatorIndex === -1 ? undefined : readNumberOrDigits(tokens, denominatorIndex);
      if (denominator) {
        digits = `${digits}/${denominator.digits}`;
        ending = denominator.ending;
        end = denominator.end;
        isBareOne = false;
      }
    }
  }
  return { digits: sign + digits, ending, length: end - start, isBareOne };
}

function readNumberOrDigits(tokens: readonly Token[], index: number): { digits: string; ending: Ending; end: number } | undefined {
  const token = tokens[index];
  if (token?.kind === "digits") return { digits: token.text, ending: noEnding, end: index + 1 };
  if (token?.kind !== "word" || (token.script !== "kannada" && token.script !== "devanagari")) return undefined;
  const cardinal = readCardinal(tokens, index, token.script);
  return cardinal ? { digits: formatNumber(cardinal.value), ending: cardinal.ending, end: cardinal.end } : undefined;
}

/** Digits after a spoken decimal point: each a single digit word, or written digits. */
function readDecimalDigits(tokens: readonly Token[], start: number): { digits: string; ending: Ending; end: number } | undefined {
  if (start === -1) return undefined;
  const firstToken = tokens[start];
  if (firstToken?.kind === "digits" && /^\d+$/.test(firstToken.text)) return { digits: firstToken.text, ending: noEnding, end: start + 1 };
  let digits = "";
  let ending: Ending = noEnding;
  let end = start;
  for (let index = start; index !== -1 && index < tokens.length; index = nextWordIndex(tokens, index + 1)) {
    const piece = pieceAt(tokens, index);
    if (piece?.kind !== "number" || !Number.isInteger(piece.value) || piece.value > 9) break;
    digits += String(piece.value);
    ending = piece.ending;
    end = index + 1;
    if (ending.closesNumber) break;
  }
  return digits ? { digits, ending, end } : undefined;
}

/** Nothing joined to the number's last word: it can still take a decimal part, "by" or a denominator word. */
function isBare(ending: Ending): boolean {
  return ending.glued === "" && ending.copula === "" && !ending.closesNumber;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

// MARK: The rewrite

/**
 * The text with Kannada and Hindi numbers as digits, for the answer guard.
 * NFC first, native digits always. Words around the numbers are kept.
 */
export function normalizeNumberWords(text: string): string {
  const tokens = tokenise(asciiDigits(text.normalize("NFC")));
  let output = "";
  for (let index = 0; index < tokens.length; ) {
    const token = tokens[index];
    const isIndicWord = token.kind === "word" && (token.script === "kannada" || token.script === "devanagari");
    if (isIndicWord || token.kind === "digits") {
      const word = nfc(token.text);
      if (isIndicWord && (equalsWords.has(word) || plusWords.has(word)) && operatorFits(tokens, index, output)) {
        output += equalsWords.has(word) ? "=" : "+";
        index += 1;
        continue;
      }
      const reading = readNumberPhrase(tokens, index);
      if (reading && !isNotANumberHere(tokens, index, reading)) {
        output += reading.digits + reading.ending.glued + (reading.ending.copula ? ` ${reading.ending.copula}` : "");
        index += reading.length;
        continue;
      }
    }
    output += token.text;
    index += 1;
  }
  return output;
}

/** बराबर and प्लस only become symbols between an operand and a number ("x बराबर पाँच"), not as "equal" in a sentence. */
function operatorFits(tokens: readonly Token[], index: number, outputSoFar: string): boolean {
  const before = outputSoFar.trimEnd().at(-1) ?? "";
  if (!/[A-Za-z0-9)\]]/.test(before)) return false;
  const after = nextWordIndex(tokens, index + 1);
  if (after === -1) return false;
  return tokens[after].kind === "digits" || readNumberPhrase(tokens, after) !== undefined;
}

/** ಒಂದು/एक as "a", and दो as "give": left as words. */
function isNotANumberHere(tokens: readonly Token[], index: number, reading: NumberReading): boolean {
  const token = tokens[index];
  const word = nfc(token.text);
  if (token.script === "devanagari" && word === nfc("दो") && reading.length === 1) {
    const previous = tokens[index - 1]?.kind === "space" ? tokens[index - 2] : undefined;
    const previousWord = previous?.kind === "word" ? nfc(previous.text) : "";
    if (hindiVerbsBeforeDo.has(previousWord) || previousWord.endsWith(nfc("ने"))) return true;
  }
  if (!reading.isBareOne) return false;
  const next = tokens[index + reading.length];
  const nextWord = next?.kind === "space" ? tokens[index + reading.length + 1] : undefined;
  if (!nextWord || nextWord.kind !== "word") return false;
  const following = nfc(nextWord.text);
  if (nextWord.script === "latin") return !["and", "or"].includes(following.toLowerCase());
  if (nextWord.script === "devanagari") return !hindiWordsAfterTheNumberOne.has(following);
  return !kannadaWordsAfterTheNumberOne.some((start) => following.startsWith(start));
}
