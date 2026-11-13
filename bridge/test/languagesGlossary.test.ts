// Offline checks of the glossary loader (languages/glossary.ts): the real
// graph/glossary/maths-terms.yaml loads clean, its entries come through as
// the method doc describes them, and every validation rule catches a broken
// entry.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { GlossaryError, alwaysGlossFromNote, defaultGlossaryPath, englishFormsOf, loadGlossary, parseGlossary, readGlossary, type GlossaryProblem } from "../src/languages/glossary.js";
import { explanationLanguages as tutorExplanationLanguages } from "../src/tutor/tutorTypes.js";
import { explanationLanguages } from "../src/languages/languageTypes.js";

const realGlossary = readGlossary();
const glossary = loadGlossary();
const term = (id: string) => {
  const found = glossary.find((entry) => entry.id === id);
  assert.ok(found, `${id} is in the glossary`);
  return found;
};

test("the real glossary loads with no problems (311 terms when compiled; reviewers may add more)", () => {
  const listed = realGlossary.problems.map((problem) => `${problem.line ?? "?"} ${problem.id ?? ""} ${problem.message} [${problem.code}]`).join("\n");
  assert.deepEqual(realGlossary.problems, [], listed);
  assert.ok(glossary.length >= 300, `${glossary.length} terms`);
  assert.match(realGlossary.compiled ?? "", /^\d{4}-\d{2}-\d{2}$/);
  // Every entry's line is where its id is written, so a problem points at the right place.
  const lines = fs.readFileSync(defaultGlossaryPath, "utf8").split("\n");
  for (const entry of glossary) assert.ok(lines[entry.line! - 1].includes(`id: ${entry.id}`), entry.id);
});

test("entries come through camelCased, in NFC, with sources and line numbers", () => {
  const denominator = term("TERM.NUM.DENOMINATOR");
  assert.equal(denominator.english, "denominator");
  assert.equal(denominator.kannada, "ಛೇದ");
  assert.equal(denominator.kannadaTransliteration, "chēda");
  assert.equal(denominator.hindi, "हर");
  assert.equal(denominator.hindiTransliteration, "har");
  assert.deepEqual(denominator.confidence, { kannada: "high", hindi: "high" });
  assert.deepEqual(denominator.sources, { kannada: ["alar-dictionary"], hindi: ["cbse-sqp-x-hi-2025-26"] });
  assert.equal(denominator.notation, "b \\text{ in } \\frac{a}{b}");
  for (const entry of glossary) {
    for (const form of [entry.kannada, entry.hindi, ...entry.kannadaAlternatives, ...entry.hindiAlternatives]) assert.equal(form, form.normalize("NFC"), entry.id);
  }
  // The nukta in श्रेढ़ी is stored decomposed, as NFC requires.
  assert.ok(term("TERM.ALG.AP").hindi.includes("़"));
});

test("sources: official ones can back a high, supporting ones can't, each for its own language", () => {
  const byKey = Object.fromEntries(realGlossary.sources.map((source) => [source.key, source]));
  assert.equal(byKey["kseab-81k-2023-24"].isSupportingOnly, false);
  assert.deepEqual(byKey["kseab-81k-2023-24"].languages, ["kannada"]);
  assert.equal(byKey["alar-dictionary"].isSupportingOnly, false);
  assert.equal(byKey["hi-wikipedia-glossary"].isSupportingOnly, true);
  assert.deepEqual(byKey["cbse-sqp-xii-hi-2025-26"].languages, ["hindi"]);
});

test("English forms: the term without its bracket first, then abbreviations, synonyms and the bracket as a phrase", () => {
  assert.deepEqual(englishFormsOf("LCM (lowest common multiple)"), ["LCM", "lowest common multiple"]);
  assert.deepEqual(englishFormsOf("arithmetic progression (AP)"), ["arithmetic progression", "AP"]);
  assert.deepEqual(englishFormsOf("median (of a triangle)"), ["median", "median of a triangle"]);
  assert.deepEqual(englishFormsOf("exponent (power)"), ["exponent", "power"]);
  assert.deepEqual(englishFormsOf("scalar (dot) product"), ["scalar product", "dot product"]);
  assert.deepEqual(englishFormsOf("consistent (system)"), ["consistent", "consistent system"]);
  assert.deepEqual(englishFormsOf("square (shape)"), ["square"]);
  assert.deepEqual(englishFormsOf("basic proportionality theorem (Thales)"), ["basic proportionality theorem"]);
  assert.deepEqual(englishFormsOf("denominator"), ["denominator"]);
  assert.deepEqual(term("TERM.COORD.ORDINATE").englishForms, ["y-coordinate", "ordinate"]);
});

test("false friends: Kannada ಕರ್ಣ is diagonal, Hindi कर्ण is hypotenuse, found from the transliterations", () => {
  assert.deepEqual(term("TERM.GEO.HYPOTENUSE").falseFriends, [
    { language: "kannada", word: "ಕರ್ಣ", meaning: "diagonal" },
    { language: "hindi", word: "विकर्ण", meaning: "diagonal" },
  ]);
  assert.deepEqual(term("TERM.GEO.DIAGONAL").falseFriends, [
    { language: "kannada", word: "ವಿಕರ್ಣ", meaning: "hypotenuse" },
    { language: "hindi", word: "कर्ण", meaning: "hypotenuse" },
  ]);
  assert.equal(term("TERM.NUM.DENOMINATOR").falseFriends, undefined, "only entries whose note says False friend");
});

test("words glossed every time: the notes' multiple meanings, and one word for differently named terms (कोटि, अंश)", () => {
  assert.deepEqual(alwaysGlossFromNote("False friend: see hypotenuse."), { kannada: true, hindi: true });
  assert.deepEqual(alwaysGlossFromNote("Hindi माध्यिका also names the statistical median."), { kannada: false, hindi: true });
  assert.deepEqual(alwaysGlossFromNote("Kannada ಭಾಗಲಬ್ಧ is also the root of ಭಾಗಲಬ್ಧ ಸಂಖ್ಯೆ (rational number)."), { kannada: true, hindi: false });
  assert.deepEqual(alwaysGlossFromNote("ಘನ / घन also mean the cube of a number (x cubed)."), { kannada: true, hindi: true });
  assert.deepEqual(alwaysGlossFromNote("KSEAB writes the abbreviation ಲ.ಸಾ.ಅ."), { kannada: false, hindi: false });
  // कोटि: ordinate, order of a matrix, order of a differential equation, rank. Only one of them has a note.
  for (const id of ["TERM.COORD.ORDINATE", "TERM.MAT.ORDER", "TERM.DE.ORDER", "TERM.MAT.RANK"]) assert.equal(term(id).alwaysGloss.hindi, true, id);
  assert.equal(term("TERM.NUM.NUMERATOR").alwaysGloss.hindi, true, "अंश is also a degree");
  assert.equal(term("TERM.NUM.DENOMINATOR").alwaysGloss.hindi, false);
  // Both tangents share ಸ್ಪರ್ಶಕ, but they're both "tangent": the English settles it.
  assert.equal(term("TERM.CALC.TANGENT").alwaysGloss.kannada, false);
});

test("the language list is the tutor engine's, so a turn's language passes straight through", () => {
  assert.deepEqual([...explanationLanguages], [...tutorExplanationLanguages]);
});

// MARK: Validation rules

const header = `kind: glossary
schema_version: 1
compiled: '2026-11-13'
reviewed_by: []
sources:
  kseab-81k-2023-24: Karnataka SSLC paper, Kannada medium. Official.
  cbse-sqp-x-hi-2025-26: CBSE Class X paper, Hindi version. Official.
  hi-wikipedia-glossary: Hindi Wikipedia term list. Supporting evidence only.
terms:
`;

const goodEntry = `  - id: TERM.NUM.DENOMINATOR
    strand: number
    english: denominator
    kannada: ಛೇದ
    kannada_transliteration: chēda
    hindi: हर
    hindi_transliteration: har
    gloss: The bottom number of a fraction.
    confidence: {kannada: high, hindi: high}
    sources: {kannada: [kseab-81k-2023-24], hindi: [cbse-sqp-x-hi-2025-26]}
    needs_review: true
`;

function problemsFor(entries: string, top = header): GlossaryProblem[] {
  return parseGlossary(top + entries, "test.yaml").problems;
}

function codes(entries: string, top = header): string[] {
  return problemsFor(entries, top).map((problem) => problem.code);
}

test("a well-formed entry passes", () => {
  assert.deepEqual(problemsFor(goodEntry), []);
});

test("ids: the TERM.<STRAND>.<NAME> shape, unique, one code per strand; English unique", () => {
  assert.deepEqual(codes(goodEntry.replace("TERM.NUM.DENOMINATOR", "TERM.num.denominator")), ["bad-id"]);
  assert.ok(codes(goodEntry + goodEntry).includes("duplicate-id"));
  assert.ok(codes(goodEntry + goodEntry.replace("TERM.NUM.DENOMINATOR", "TERM.NUM.BOTTOM")).includes("duplicate-english"));
  const otherStrand = goodEntry.replace("TERM.NUM.DENOMINATOR", "TERM.ALG.NUMERATOR").replace("english: denominator", "english: numerator");
  assert.deepEqual(codes(goodEntry + otherStrand), ["strand-code"], "TERM.ALG.… under strand number");
  const problem = problemsFor(goodEntry + goodEntry).find((entry) => entry.code === "duplicate-id")!;
  assert.equal(problem.line, 21);
  assert.equal(problem.id, "TERM.NUM.DENOMINATOR");
});

test("scripts: Kannada fields in Kannada, Hindi in Devanagari, a lone Latin variable allowed", () => {
  assert.deepEqual(codes(goodEntry.replace("kannada: ಛೇದ", "kannada: हर")), ["wrong-script"]);
  assert.deepEqual(codes(goodEntry.replace("hindi: हर", "hindi: har")), ["wrong-script"]);
  assert.deepEqual(codes(goodEntry.replace("kannada: ಛೇದ", "kannada: ಛೇದ denominator")), ["wrong-script"]);
  assert.deepEqual(codes(goodEntry.replace("kannada: ಛೇದ", "kannada: n ನೇ ಪದ")), []);
  assert.deepEqual(codes(goodEntry.replace("kannada: ಛೇದ", "kannada: x-ನಿರ್ದೇಶಾಂಕ")), []);
  assert.deepEqual(codes(goodEntry.replace("hindi: हर", "hindi: हर\n    hindi_alternatives: [ಛೇದ]")), ["wrong-script"]);
  assert.deepEqual(codes(goodEntry.replace("kannada_transliteration: chēda", "kannada_transliteration: ಛೇದ")), ["wrong-script"]);
});

test("NFC: a decomposed or precomposed-nukta field is caught", () => {
  // ज़ as the single precomposed letter U+095B, which NFC splits into ज + ़.
  assert.deepEqual(codes(goodEntry.replace("hindi: हर", "hindi: ज़र")), ["not-nfc"]);
  // ೀ written as ಿ + ೕ (U+0CBF U+0CD5), which NFC joins.
  assert.deepEqual(codes(goodEntry.replace("kannada: ಛೇದ", "kannada: ಜೀ")), ["not-nfc"]);
});

test("confidence: high needs an official source of that language; low cites none; values checked", () => {
  assert.deepEqual(codes(goodEntry.replace("hindi: [cbse-sqp-x-hi-2025-26]", "hindi: []")), ["high-without-official-source"]);
  assert.deepEqual(codes(goodEntry.replace("hindi: [cbse-sqp-x-hi-2025-26]", "hindi: [hi-wikipedia-glossary]")), ["high-without-official-source"], "supporting evidence can't make a high");
  assert.deepEqual(codes(goodEntry.replace("{kannada: high, hindi: high}", "{kannada: low, hindi: high}")), ["low-with-source"]);
  assert.deepEqual(codes(goodEntry.replace("{kannada: high, hindi: high}", "{kannada: certain, hindi: high}")), ["bad-confidence"]);
  assert.deepEqual(codes(goodEntry.replace("hindi: [cbse-sqp-x-hi-2025-26]", "hindi: [kseab-81k-2023-24]")), ["source-language", "high-without-official-source"]);
  assert.deepEqual(codes(goodEntry.replace("hindi: [cbse-sqp-x-hi-2025-26]", "hindi: [ncert-site]")), ["unknown-source", "high-without-official-source"]);
});

test("fields: unknown ones suggest the right name, required ones are reported, glosses are one plain line", () => {
  const misspelt = problemsFor(goodEntry.replace("needs_review: true", "needs_review: true\n    hindi_alternative: [भाजक]"));
  assert.equal(misspelt[0].code, "unknown-field");
  assert.match(misspelt[0].message, /did you mean hindi_alternatives/);
  assert.deepEqual(codes(goodEntry.replace("    needs_review: true\n", "")), ["missing-field"]);
  assert.deepEqual(codes(goodEntry.replace("    english: denominator\n", "")), ["missing-field"]);
  assert.deepEqual(codes(goodEntry.replace("The bottom number of a fraction.", "The bottom number, as in ¾.")), ["gloss-not-plain"]);
  assert.deepEqual(codes(goodEntry.replace("The bottom number of a fraction.", `${"Long ".repeat(30)}words.`)), ["gloss-too-long"]);
});

test("review: an entry can't be cleared while nobody is listed as a reviewer", () => {
  assert.deepEqual(codes(goodEntry.replace("needs_review: true", "needs_review: false")), ["cleared-partly-reviewed", "cleared-without-reviewer"]);
  const reviewed = header.replace("reviewed_by: []", "reviewed_by:\n  - {name: A. Teacher, language: kannada, date: '2027-01-10'}\n  - {name: B. Teacher, language: hindi, date: '2027-01-11'}");
  const cleared = goodEntry.replace("needs_review: true", "reviewed: {kannada: A. Teacher, hindi: B. Teacher}\n    needs_review: false");
  assert.deepEqual(codes(cleared, reviewed), []);
});

test("the file itself: kind, schema version, YAML syntax; loadGlossary throws with every error listed", () => {
  assert.deepEqual(codes(goodEntry, header.replace("kind: glossary", "kind: skills")), ["wrong-kind"]);
  assert.deepEqual(codes(goodEntry, header.replace("schema_version: 1", "schema_version: 2")), ["schema-version"]);
  assert.deepEqual(codes("  - id: [unclosed\n"), ["yaml-syntax"]);
  assert.throws(() => loadGlossary("/nonexistent/maths-terms.yaml"), (error: unknown) => error instanceof GlossaryError && error.problems[0].code === "unreadable");
});

test("an explicit always_gloss list wins over the note", () => {
  const withList = parseGlossary(header + goodEntry.replace("needs_review: true", "always_gloss: [hindi]\n    needs_review: true"), "test.yaml");
  assert.deepEqual(withList.problems, []);
  assert.deepEqual(withList.terms[0].alwaysGloss, { kannada: false, hindi: true });
});
