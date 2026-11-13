// Offline checks of which glossary terms a tutor step uses (termsForStep) and
// of the word-answer forms the answer guard holds back (forbiddenAnswerForms,
// answerFormMatcher), on the real glossary.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGlossary } from "../src/languages/glossary.js";
import { answerFormMatcher, findTermsInEnglishText, forbiddenAnswerForms, termsForStep } from "../src/languages/glossaryTerms.js";
import { findIndicForm } from "../src/languages/indicScript.js";

const glossary = loadGlossary();
const ids = (terms: readonly { id: string }[]) => terms.map((term) => term.id);

test("a step's terms: the skill's key terms first, then the ones its English uses, in reading order", () => {
  const terms = termsForStep(
    { keyTerms: ["TERM.ALG.PARTIAL_FRACTIONS"] },
    "Multiply both sides by the LCM of the denominators, then compare the numerators.",
    glossary,
  );
  assert.deepEqual(ids(terms), ["TERM.ALG.PARTIAL_FRACTIONS", "TERM.NUM.LCM", "TERM.NUM.DENOMINATOR", "TERM.NUM.NUMERATOR"]);
  assert.deepEqual(ids(termsForStep({ keyTerms: ["TERM.NOT.A_TERM"] }, "", glossary)), [], "an unknown id is skipped");
});

test("matching: whole words, plurals and irregular plurals, either spelling, longest term first", () => {
  assert.deepEqual(ids(findTermsInEnglishText("Find the common difference of the AP.", glossary)), ["TERM.ALG.COMMON_DIFFERENCE", "TERM.ALG.AP"]);
  assert.deepEqual(ids(findTermsInEnglishText("Two matrices of the same order are added entry by entry.", glossary)).slice(0, 1), ["TERM.MAT.MATRIX"]);
  assert.ok(ids(findTermsInEnglishText("Use prime factorization.", glossary)).includes("TERM.NUM.PRIME_FACTORISATION"));
  assert.ok(ids(findTermsInEnglishText("Mark the centers of both circles.", glossary)).includes("TERM.GEO.CENTRE"));
  assert.deepEqual(ids(findTermsInEnglishText("A denominatorless word, and lap or snap.", glossary)), [], "no term inside a longer word; AP only in capitals");
  assert.ok(ids(findTermsInEnglishText("Plot it on the x-axis and read the y coordinate.", glossary)).includes("TERM.COORD.ORDINATE"));
});

test("LaTeX and everyday phrases aren't terms: $\\frac{a}{b}$, \"in order to\", \"this means\"", () => {
  assert.deepEqual(ids(findTermsInEnglishText("Write $\\frac{a}{b}$ in order to see what this means.", glossary)), []);
  assert.deepEqual(ids(findTermsInEnglishText("Subtract 3 from both sides; the left side is now x.", glossary)), [], "sides of an equation, not of a triangle");
  assert.deepEqual(ids(findTermsInEnglishText("Each side of the triangle is 5 cm.", glossary)), ["TERM.GEO.SIDE", "TERM.GEO.TRIANGLE"], "…but a triangle's side is the term");
  assert.deepEqual(ids(findTermsInEnglishText("Add 2 to each side of the equation.", glossary)), ["TERM.ALG.EQUATION"]);
  assert.deepEqual(ids(findTermsInEnglishText("Find the mean of the data.", glossary)), ["TERM.STAT.MEAN", "TERM.STAT.DATA"]);
});

test("a word that names several terms is settled by key terms, then by the step's other terms, else left out", () => {
  const geometry = findTermsInEnglishText("Draw the median from the vertex of the triangle.", glossary);
  assert.ok(ids(geometry).includes("TERM.GEO.MEDIAN"), "triangle and vertex vote for geometry");
  assert.ok(!ids(geometry).includes("TERM.STAT.MEDIAN"));
  const statistics = findTermsInEnglishText("Find the median from the cumulative frequency.", glossary);
  assert.ok(ids(statistics).includes("TERM.STAT.MEDIAN"));
  assert.deepEqual(ids(findTermsInEnglishText("What is the median?", glossary)), [], "nothing settles it: no gloss beats a wrong one");
  assert.deepEqual(ids(termsForStep({ keyTerms: ["TERM.STAT.MEDIAN"] }, "What is the median?", glossary)), ["TERM.STAT.MEDIAN"]);
  assert.deepEqual(ids(findTermsInEnglishText("Find the degree of the polynomial.", glossary)), ["TERM.ALG.DEGREE", "TERM.ALG.POLYNOMIAL"], "the bracket read as a phrase settles which degree");
  assert.deepEqual(ids(findTermsInEnglishText("The order of a differential equation.", glossary)), ["TERM.DE.ORDER", "TERM.DE.DIFFERENTIAL_EQUATION"]);
});

test("word answers: every English, Kannada and Hindi form, from \\text{} or with an article", () => {
  assert.deepEqual(forbiddenAnswerForms("\\text{perpendicular}", glossary), ["perpendicular", "ಲಂಬ", "लम्ब", "लम्बवत्"]);
  const medians = forbiddenAnswerForms("the median", glossary);
  for (const form of ["median", "ಮಧ್ಯಾಂಕ", "माध्यिका", "माध्यक", "ಮಧ್ಯರೇಖೆ"]) assert.ok(medians.includes(form), form);
  assert.deepEqual(forbiddenAnswerForms("LCM", glossary).slice(0, 3), ["LCM", "lowest common multiple", "ಲಘುತಮ ಸಾಮಾನ್ಯ ಅಪವರ್ತ್ಯ"]);
  assert.deepEqual(forbiddenAnswerForms("cosmic", glossary), ["cosmic"], "not in the glossary: itself only");
});

test("a word answer that's the start of a term takes the matching first words in both languages", () => {
  assert.deepEqual(forbiddenAnswerForms("Parallel.", glossary), ["Parallel", "ಸಮಾಂತರ", "समांतर"]);
  assert.ok(forbiddenAnswerForms("prime", glossary).includes("अभाज्य"));
});

test("the guard's matcher finds a word answer inflected, in any script, and never inside another word", () => {
  const parallel = answerFormMatcher(forbiddenAnswerForms("parallel", glossary));
  assert.equal(parallel("These two lines are PARALLEL."), "parallel");
  assert.equal(parallel("ಈ ಎರಡು ರೇಖೆಗಳು ಸಮಾಂತರವಾಗಿವೆ."), "ಸಮಾಂತರ", "ಸಮಾಂತರ + ವಾಗಿವೆ (are)");
  assert.equal(parallel("ये दोनों रेखाएँ समांतर हैं।"), "समांतर");
  assert.equal(parallel("Yes, ಇವು parallel lines."), "parallel", "code-mixed");
  assert.equal(parallel("ಎರಡೂ ಸಮಾನವಾಗಿವೆ."), undefined, "ಸಮಾನ (equal) isn't ಸಮಾಂತರ");
  const lines = answerFormMatcher(forbiddenAnswerForms("parallel lines", glossary));
  assert.equal(lines("ಸಮಾಂತರ ರೇಖೆಗಳನ್ನು ಎಳೆಯಿರಿ."), "ಸಮಾಂತರ ರೇಖೆಗಳು", "a plural with its case ending");
  assert.equal(lines("दो समांतर रेखाओं के बीच"), "समांतर रेखाएँ", "the oblique plural");
  const perpendicular = answerFormMatcher(forbiddenAnswerForms("perpendicular", glossary));
  assert.equal(perpendicular("ಇದು ಲಂಬವಾಗಿದೆ."), "ಲಂಬ");
  assert.equal(perpendicular("ಲಂಬಕೋನ ತ್ರಿಭುಜ"), undefined, "ಲಂಬಕೋನ (right angle) is another word");
});

test("findIndicForm: whole words of the script, NFC either way", () => {
  assert.equal(findIndicForm("ಛೇದವನ್ನು ನೋಡಿ", "ಛೇದ"), "ಛೇದವನ್ನು");
  assert.equal(findIndicForm("ಉಚ್ಛೇದ", "ಛೇದ"), undefined);
  assert.equal(findIndicForm("एक हज़ार", "हज़ार"), "हज़ार");
  assert.equal(findIndicForm("ज़रा", "ज़रा".normalize("NFC")), "ज़रा".normalize("NFC"), "a precomposed nukta letter in the text");
  assert.equal(findIndicForm("plain English", "ಛೇದ"), undefined);
});
