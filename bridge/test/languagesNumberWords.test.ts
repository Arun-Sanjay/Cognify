// Offline checks of the Kannada and Hindi number-word normaliser
// (languages/numberWords.ts) and of the text the answer guard reads
// (languages/guardText.ts): every rule, then a guard-like check showing the
// leaks a digits-only reading would miss.

import assert from "node:assert/strict";
import { test } from "node:test";
import { guardReadableText } from "../src/languages/guardText.js";
import { normalizeNumberWords } from "../src/languages/numberWords.js";

const n = normalizeNumberWords;

test("native digits become ASCII digits, everywhere", () => {
  assert.equal(n("೨೫ ಆಗಿದೆ"), "25 ಆಗಿದೆ");
  assert.equal(n("२.५ है"), "2.5 है");
  assert.equal(n("x = ೭"), "x = 7");
});

test("Kannada cardinals: units, teens, tens and their fused forms", () => {
  assert.equal(n("ಸೊನ್ನೆ"), "0");
  assert.equal(n("ಶೂನ್ಯ"), "0");
  assert.equal(n("ಐದು"), "5");
  assert.equal(n("ಹದಿನೈದು"), "15");
  assert.equal(n("ಹತ್ತೊಂಬತ್ತು"), "19");
  assert.equal(n("ಇಪ್ಪತ್ತು"), "20");
  assert.equal(n("ಇಪ್ಪತ್ತೈದು"), "25", "ಇಪ್ಪತ್ತ + ಐದು");
  assert.equal(n("ಮೂವತ್ತೊಂದು"), "31", "ಮೂವತ್ತ + ಒಂದು");
  assert.equal(n("ಇಪ್ಪತ್ತಮೂರು"), "23");
  assert.equal(n("ಇಪ್ಪತ್ನಾಲ್ಕು"), "24", "the short stem ಇಪ್ಪತ್");
  assert.equal(n("ಇಪ್ಪತ್ತನಾಲ್ಕು"), "24");
  assert.equal(n("ತೊಂಬತ್ತೊಂಬತ್ತು"), "99");
});

test("Kannada hundreds, thousands, lakhs, fused and spaced", () => {
  assert.equal(n("ನೂರು"), "100");
  assert.equal(n("ನೂರೈದು"), "105");
  assert.equal(n("ನೂರೈವತ್ತು"), "150");
  assert.equal(n("ನೂರಿಪ್ಪತ್ತೈದು"), "125");
  assert.equal(n("ನೂರಿಪ್ಪತ್ನಾಲ್ಕು"), "124");
  assert.equal(n("ಇನ್ನೂರ ಐವತ್ತು"), "250");
  assert.equal(n("ಮುನ್ನೂರು"), "300");
  assert.equal(n("ಮೂರು ನೂರು"), "300");
  assert.equal(n("ಎರಡು ಸಾವಿರದ ಐನೂರು"), "2500", "ಸಾವಿರದ joins the rest");
  assert.equal(n("ಒಂದು ಲಕ್ಷ ಇಪ್ಪತ್ತೈದು ಸಾವಿರ"), "125000");
  assert.equal(n("ಎರಡು ಕೋಟಿ"), "20000000");
});

test("Kannada endings: case endings stay on the digits, a fused copula is split off", () => {
  assert.equal(n("ಎರಡರಿಂದ ಭಾಗಿಸಿ"), "2ರಿಂದ ಭಾಗಿಸಿ");
  assert.equal(n("ಹದಿನೈದರಿಂದ"), "15ರಿಂದ");
  assert.equal(n("ಐದನ್ನು ಕೂಡಿಸಿ"), "5ನ್ನು ಕೂಡಿಸಿ");
  assert.equal(n("ನೂರರಷ್ಟು"), "100ರಷ್ಟು");
  assert.equal(n("x ನ ಬೆಲೆ ಐದಾಗುತ್ತದೆ"), "x ನ ಬೆಲೆ 5 ಆಗುತ್ತದೆ");
  assert.equal(n("ಅದು ಸೊನ್ನೆಯಾಗುತ್ತದೆ"), "ಅದು 0 ಆಗುತ್ತದೆ");
  assert.equal(n("ಐದಾದರೆ"), "5 ಆದರೆ");
  assert.equal(n("ಐದೇ"), "5", "just five");
});

test("Kannada fraction words: ಅರ್ಧ, ಕಾಲು, ಮುಕ್ಕಾಲು, and any number + ೂವರೆ / ೂಕಾಲು / ೂಮುಕ್ಕಾಲು", () => {
  assert.equal(n("ಅರ್ಧ"), "1/2");
  assert.equal(n("ಅರ್ಧವಾಗುತ್ತದೆ"), "1/2 ಆಗುತ್ತದೆ");
  assert.equal(n("ಕಾಲು ಭಾಗ"), "1/4 ಭಾಗ");
  assert.equal(n("ಮುಕ್ಕಾಲು ಭಾಗ"), "3/4 ಭಾಗ");
  assert.equal(n("ಒಂದೂವರೆ"), "1.5");
  assert.equal(n("ಎರಡೂವರೆ"), "2.5");
  assert.equal(n("ಎರಡುವರೆ"), "2.5", "written with a short u");
  assert.equal(n("ಹತ್ತೂವರೆ"), "10.5");
  assert.equal(n("ಎರಡೂಕಾಲು"), "2.25");
  assert.equal(n("ಎರಡೂಮುಕ್ಕಾಲು"), "2.75");
  assert.equal(n("ಒಂದೂವರೆ ಸಾವಿರ"), "1500");
});

test("Hindi cardinals: every word from एक to निन्यानवे, spelling variants, hundreds and scales", () => {
  assert.equal(n("शून्य"), "0");
  assert.equal(n("पाँच"), "5");
  assert.equal(n("पांच"), "5", "anusvara for chandrabindu");
  assert.equal(n("छः"), "6");
  assert.equal(n("छह"), "6");
  assert.equal(n("उन्नीस"), "19");
  assert.equal(n("सैंतीस"), "37");
  assert.equal(n("अड़सठ"), "68");
  assert.equal(n("निन्यानवे"), "99");
  assert.equal(n("सौ"), "100");
  assert.equal(n("दो सौ पचास"), "250");
  assert.equal(n("पच्चीस सौ"), "2500");
  assert.equal(n("तीन हज़ार चार सौ"), "3400");
  assert.equal(n("तीन हजार"), "3000", "हजार without the nukta");
  assert.equal(n("तीन हज़ार"), "3000", "हज़ार with a decomposed nukta");
  assert.equal(n("एक लाख पचास हज़ार"), "150000");
  assert.equal(n("दो करोड़"), "20000000");
});

test("Hindi fraction words: आधा, चौथाई, तिहाई, पौना, सवा, पौने, साढ़े, डेढ़, ढाई, also before सौ/हज़ार/लाख", () => {
  assert.equal(n("आधा"), "1/2");
  assert.equal(n("आधे"), "1/2");
  assert.equal(n("चौथाई"), "1/4");
  assert.equal(n("तीन चौथाई"), "3/4");
  assert.equal(n("दो तिहाई"), "2/3");
  assert.equal(n("पौना"), "3/4");
  assert.equal(n("सवा दो"), "2.25");
  assert.equal(n("पौने दो"), "1.75");
  assert.equal(n("साढ़े तीन"), "3.5");
  assert.equal(n("डेढ़"), "1.5");
  assert.equal(n("ढाई"), "2.5");
  assert.equal(n("डेढ़ सौ"), "150");
  assert.equal(n("ढाई सौ"), "250");
  assert.equal(n("सवा सौ"), "125");
  assert.equal(n("साढ़े तीन सौ"), "350");
  assert.equal(n("पौने दो सौ"), "175");
  assert.equal(n("सवा लाख"), "125000");
});

test("decimal points, \"by\" and minus said as words", () => {
  assert.equal(n("दो दशमलव पाँच"), "2.5");
  assert.equal(n("दो दशमलव दो पाँच"), "2.25", "decimals are read digit by digit");
  assert.equal(n("दो पॉइंट पाँच"), "2.5");
  assert.equal(n("ಎರಡು ಪಾಯಿಂಟ್ ಐದು"), "2.5");
  assert.equal(n("ಎರಡು point ಐದು"), "2.5", "code-mixed");
  assert.equal(n("2 point 5"), "2.5");
  assert.equal(n("x का मान तीन बटा चार है"), "x का मान 3/4 है");
  assert.equal(n("3 बटा चार"), "3/4");
  assert.equal(n("ಮೂರು ಬೈ ನಾಲ್ಕು"), "3/4");
  assert.equal(n("ऋण पाँच"), "-5");
  assert.equal(n("ಮೈನಸ್ ಐದು"), "-5");
  assert.equal(n("x बराबर पाँच"), "x = 5");
  assert.equal(n("x प्लस तीन"), "x + 3");
  assert.equal(n("बिंदु A"), "बिंदु A", "a geometric point stays a word");
});

test("words that aren't values are left alone: ordinals, \"both\", \"a\", \"same\", the verb दो", () => {
  assert.equal(n("ಐದನೇ ಹಂತ"), "ಐದನೇ ಹಂತ");
  assert.equal(n("ಇಪ್ಪತ್ತೈದನೇ"), "ಇಪ್ಪತ್ತೈದನೇ");
  assert.equal(n("पाँचवाँ पद"), "पाँचवाँ पद");
  assert.equal(n("ಎರಡೂ ಬದಿಗಳು"), "ಎರಡೂ ಬದಿಗಳು");
  assert.equal(n("दोनों पक्ष"), "दोनों पक्ष");
  assert.equal(n("तीनों कोण"), "तीनों कोण");
  assert.equal(n("ಒಂದು ಭಿನ್ನರಾಶಿ ತೆಗೆದುಕೊಳ್ಳಿ"), "ಒಂದು ಭಿನ್ನರಾಶಿ ತೆಗೆದುಕೊಳ್ಳಿ", "ಒಂದು as \"a\"");
  assert.equal(n("ಒಂದು denominator ನೋಡಿ"), "ಒಂದು denominator ನೋಡಿ", "\"a\" before an English key term");
  assert.equal(n("एक भिन्न लो"), "एक भिन्न लो");
  assert.equal(n("ಎರಡೂ ಒಂದೇ"), "ಎರಡೂ ಒಂದೇ", "ಒಂದೇ is \"the same\"");
  assert.equal(n("इसे भाग दो"), "इसे भाग दो", "दो as \"give\": divide");
  assert.equal(n("रहने दो"), "रहने दो");
  assert.equal(n("हर बार"), "हर बार");
  // …but the same words as numbers.
  assert.equal(n("ಉತ್ತರ ಒಂದು."), "ಉತ್ತರ 1.");
  assert.equal(n("ಒಂದು ಆಗುತ್ತದೆ"), "1 ಆಗುತ್ತದೆ");
  assert.equal(n("उत्तर एक है"), "उत्तर 1 है");
  assert.equal(n("एक से भाग दो"), "1 से भाग दो");
  assert.equal(n("इसे दो से भाग दो"), "इसे 2 से भाग दो");
  assert.equal(n("ಸೊನ್ನೆ ಐದು"), "0 5", "two numbers, not one");
});

test("lookalike words aren't numbers: ಹತ್ತಿರ (near), ಆರಂಭ (start), ಲಕ್ಷಣ (feature), ಅರ್ಧವೃತ್ತ (semicircle), विचार", () => {
  for (const word of ["ಹತ್ತಿರ", "ಆರಂಭದಲ್ಲಿ", "ಲಕ್ಷಣ", "ಅರ್ಧವೃತ್ತ", "ಆರಿಸಿ", "विचार", "नौका", "दसवीं"]) assert.equal(n(word), word);
});

test("code-mixed sentences keep their English and their own words", () => {
  assert.equal(n("So the denominator ಎರಡೂವರೆ ಆಗುತ್ತದೆ, right?"), "So the denominator 2.5 ಆಗುತ್ತದೆ, right?");
  assert.equal(n("LCM निकालो: उत्तर बारह है।"), "LCM निकालो: उत्तर 12 है।");
  assert.equal(n("The answer is five."), "The answer is five.", "English number words are the guard's own reader's (spokenMaths.ts)");
});

// MARK: The guard

/**
 * A guard-like check: does the sentence state `value`? Reads digits,
 * decimals, fractions and a minus sign, as a digits-only guard would.
 */
function statesValue(sentence: string, value: number): boolean {
  for (const match of sentence.matchAll(/(-?)(\d+(?:\.\d+)?)(?:\/(\d+))?/g)) {
    const [, sign, number, denominator] = match;
    const read = (sign ? -1 : 1) * (Number(number) / (denominator ? Number(denominator) : 1));
    if (Math.abs(read - value) < 1e-9) return true;
  }
  return false;
}

test("guard-like check: the leaks a digits-only reading misses, caught once normalised", () => {
  const leaks: Array<[string, number]> = [
    ["उत्तर ढाई है।", 2.5],
    ["ಉತ್ತರ ಎರಡೂವರೆ ಆಗುತ್ತದೆ.", 2.5],
    ["x का मान तीन बटा चार है।", 0.75],
    ["x ನ ಬೆಲೆ ಮುಕ್ಕಾಲು.", 0.75],
    ["x ನ ಬೆಲೆ ಐದಾಗುತ್ತದೆ.", 5],
    ["कुल डेढ़ सौ रुपये।", 150],
    ["ಉತ್ತರ ಮೈನಸ್ ಮೂರು.", -3],
    ["उत्तर ೨೫ नहीं, पच्चीस है।", 25],
  ];
  for (const [sentence, value] of leaks) {
    assert.equal(statesValue(sentence, value), false, `a digits-only check misses "${sentence}"`);
    assert.equal(statesValue(n(sentence), value), true, `normalised: "${n(sentence)}"`);
  }
  const notLeaks: Array<[string, number]> = [
    ["ಒಂದು ಭಿನ್ನರಾಶಿ ತೆಗೆದುಕೊಳ್ಳಿ.", 1],
    ["ಎರಡೂ ಬದಿಗಳಿಗೆ ಸೇರಿಸಿ.", 2],
    ["दोनों पक्षों को देखो।", 2],
    ["पाँचवाँ पद देखो।", 5],
    ["इसे भाग दो।", 2],
  ];
  for (const [sentence, value] of notLeaks) assert.equal(statesValue(n(sentence), value), false, `"${sentence}" doesn't state ${value}`);
});

test("guardReadableText: Indian-language words become stand-ins the guard sees, and a value cue before a number says \"is\"", () => {
  assert.equal(guardReadableText("ಉತ್ತರ ಎರಡೂವರೆ ಆಗುತ್ತದೆ."), "answer is 2.5 word.");
  assert.equal(guardReadableText("ಉತ್ತರವು ಎರಡೂವರೆ."), "answer is 2.5.", "ಉತ್ತರ with its ending");
  assert.equal(guardReadableText("x का मान पाँच है।"), "x word value is 5 word.");
  assert.equal(guardReadableText("x ನ ಬೆಲೆ 5 ಆಗುತ್ತದೆ."), "x word value is 5 word.");
  assert.equal(guardReadableText("ಎರಡರಿಂದ ಭಾಗಿಸಿ."), "2 word word.", "a case ending glued to digits is split off");
  assert.equal(guardReadableText("उत्तर की जाँच करो।"), "word word word word.", "a cue with no number after it is just a word");
  assert.equal(guardReadableText("The answer is 2.5."), "The answer is 2.5.", "English passes through");
  assert.equal(guardReadableText("So the denominator ಎರಡೂವರೆ ಆಗುತ್ತದೆ."), "So the denominator 2.5 word.");
});
