// Offline checks of the language part of the turn brief (languages/languageBrief.ts)
// and of "glossed once and only once" across turns and sessions
// (languages/termExposure.ts), on the real glossary.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGlossary } from "../src/languages/glossary.js";
import { buildLanguageBrief, planLanguageBrief, type LanguageBriefContext } from "../src/languages/languageBrief.js";
import type { GlossaryTerm, LanguageProfile } from "../src/languages/languageTypes.js";
import {
  emptyExposureLedger,
  exposureOf,
  glossesGivenInReply,
  isTermKnown,
  parseExposureLedger,
  recordCorrectAnswer,
  recordGlosses,
  recordStudentMessage,
  wasGlossedThisSession,
} from "../src/languages/termExposure.js";

const glossary = loadGlossary();
const byId = new Map(glossary.map((term) => [term.id, term]));
const terms = (...ids: string[]): GlossaryTerm[] => ids.map((id) => byId.get(id)!);

const kannada = (englishStage: 0 | 1 | 2 | 3, moveTowardEnglish = false): LanguageProfile => ({ explanationLanguage: "kannada", englishStage, moveTowardEnglish });
const session: LanguageBriefContext = { sessionId: "session-1" };

/** A ledger where these terms were already glossed (or are known) for the student. */
function knownTerms(...ids: string[]) {
  let ledger = emptyExposureLedger();
  for (const id of ids) ledger = recordStudentMessage(recordStudentMessage(ledger, byId.get(id)!.englishForms[0], glossary, "2026-11-01T10:00:00Z"), byId.get(id)!.englishForms[0], glossary, "2026-11-01T10:01:00Z");
  return ledger;
}

test("the design's Kannada example, stage 1, by voice (explanation-pipeline.md §3)", () => {
  const brief = buildLanguageBrief(
    kannada(1),
    terms("TERM.NUM.DENOMINATOR", "TERM.NUM.NUMERATOR", "TERM.NUM.FRACTION", "TERM.NUM.LCM", "TERM.GEO.HYPOTENUSE"),
    knownTerms("TERM.NUM.FRACTION", "TERM.NUM.LCM"),
    { ...session, inputMode: "voice" },
  );
  assert.equal(
    brief,
    [
      "Language: Kannada (ಕನ್ನಡ), chosen by the student in Settings, stage 1 of 3.",
      `- Explain in Kannada script. Keep key terms and every number and symbol in English: write "denominator", "numerator", "x²", "3/4".`,
      "- Gloss once this session: denominator (ಛೇದ), numerator (ಅಂಶ).",
      "- Gloss every time, as the Kannada word is easily confused: hypotenuse (ವಿಕರ್ಣ).",
      "- Already glossed or known, no gloss: fraction, LCM.",
      `- Careful: ಕರ್ಣ means diagonal in Kannada books; for hypotenuse say "hypotenuse (ವಿಕರ್ಣ)".`,
      `- Spoken reply: say maths the English way ("x squared", "three by four").`,
    ].join("\n"),
  );
});

test("the design's Hinglish example, stage 2: mostly English, Hindi to re-explain a wrong answer", () => {
  const profile: LanguageProfile = { explanationLanguage: "hindi-english", englishStage: 1, moveTowardEnglish: false };
  const brief = buildLanguageBrief(profile, terms("TERM.CALC.DERIVATIVE"), emptyExposureLedger(), { ...session, lastAnswerWrong: true });
  assert.equal(
    brief,
    [
      "Language: Hinglish (Hindi-English mix), chosen by the student in Settings, stage 2 of 3: mostly English sentences, Hindi where it helps.",
      "- Their last answer was wrong: re-explain it in Hindi (Devanagari), keeping key terms, numbers and symbols in English.",
      "- Key terms in English; gloss only new ones: derivative (अवकलज).",
    ].join("\n"),
    "a mix is at least stage 2",
  );
  assert.match(buildLanguageBrief(profile, [], emptyExposureLedger(), session), /only to re-explain after a wrong answer, or when they ask/);
});

test("English: one line, and the metadata note only outside a tutor brief", () => {
  const english: LanguageProfile = { explanationLanguage: "english", englishStage: 3, moveTowardEnglish: false };
  assert.equal(buildLanguageBrief(english, terms("TERM.NUM.DENOMINATOR"), emptyExposureLedger(), session), "Language: English.");
  assert.equal(buildLanguageBrief(english, [], emptyExposureLedger(), { ...session, standalone: true }), "Language: English. [Metadata from the app; never mention it.]");
  assert.match(buildLanguageBrief(kannada(1), [], emptyExposureLedger(), { ...session, standalone: true }).split("\n")[0], /never mention it/);
});

test("stage 0 glosses even known terms once per session; stage 3 glosses nothing", () => {
  const ledger = knownTerms("TERM.NUM.FRACTION");
  const stage0 = planLanguageBrief(kannada(0), terms("TERM.NUM.FRACTION"), ledger, session);
  assert.deepEqual(stage0.glossTermIds, ["TERM.NUM.FRACTION"]);
  const stage3 = planLanguageBrief(kannada(3), terms("TERM.NUM.FRACTION", "TERM.GEO.HYPOTENUSE"), ledger, { ...session, inputMode: "voice" });
  assert.equal(stage3.text, "Language: Kannada (ಕನ್ನಡ), chosen by the student in Settings, stage 3 of 3: English; Kannada only if they ask.");
  assert.deepEqual(stage3.glossTermIds, []);
});

test("confidence: a low Kannada word is offered for explaining, never as the book term", () => {
  const plan = planLanguageBrief(kannada(1), terms("TERM.MAT.MATRIX", "TERM.MAT.DETERMINANT"), emptyExposureLedger(), session);
  assert.match(plan.text, /- Not book words, so explain with them if it helps, never as "the Kannada term": matrix \(ಮಾತೃಕೆ\), determinant \(ನಿರ್ಧಾರಕ\)\./);
  assert.deepEqual(plan.glossTermIds, []);
  assert.deepEqual(plan.explainingWordTermIds, ["TERM.MAT.MATRIX", "TERM.MAT.DETERMINANT"]);
  // The same terms in Hindi are high-confidence book words (NCERT, CBSE XII): glossed.
  const hindi = planLanguageBrief({ explanationLanguage: "hindi", englishStage: 1, moveTowardEnglish: false }, terms("TERM.MAT.MATRIX"), emptyExposureLedger(), session);
  assert.match(hindi.text, /Gloss once this session: matrix \(आव्यूह\)\./);
  assert.match(hindi.text, /^- Explain in Devanagari\./m);
});

test("a word with several meanings is glossed every turn, even after this session's first gloss", () => {
  const hindi: LanguageProfile = { explanationLanguage: "hindi", englishStage: 1, moveTowardEnglish: false };
  const ledger = recordGlosses(emptyExposureLedger(), ["TERM.MAT.ORDER"], "session-1", "2026-11-13T09:00:00Z");
  const plan = planLanguageBrief(hindi, terms("TERM.MAT.ORDER"), ledger, session);
  assert.match(plan.text, /- Gloss every time, as the Hindi word is easily confused: order \(कोटि\)\./);
  assert.deepEqual(plan.glossTermIds, ["TERM.MAT.ORDER"]);
});

test("a language diagnosis drops this topic one stage and asks for the word problem in their language", () => {
  const plan = planLanguageBrief(kannada(2), terms("TERM.ALG.LINEAR_EQUATION"), emptyExposureLedger(), { ...session, languageDiagnosisThisTopic: true });
  assert.equal(plan.stage, 1);
  assert.match(plan.text, /^Language: Kannada \(ಕನ್ನಡ\), chosen by the student in Settings, stage 1 of 3\.$/m);
  assert.match(plan.text, /- They solved the bare equation but not the word problem: re-explain the problem's words in Kannada\./);
});

test("moving toward English adds the line about using the English term on its own", () => {
  assert.match(buildLanguageBrief(kannada(1, true), terms("TERM.NUM.DENOMINATOR"), emptyExposureLedger(), session), /moving toward English: after a gloss, use the English term on its own/);
  assert.doesNotMatch(buildLanguageBrief(kannada(1, false), terms("TERM.NUM.DENOMINATOR"), emptyExposureLedger(), session), /moving toward English/);
});

test("it stays under about 150 words with a big step, every line on", () => {
  const many = glossary.filter((term) => term.strand === "algebra").slice(0, 20);
  const brief = buildLanguageBrief(kannada(1, true), [...many, ...terms("TERM.GEO.HYPOTENUSE", "TERM.GEO.DIAGONAL", "TERM.MAT.MATRIX")], knownTerms(...many.slice(10).map((term) => term.id)), {
    ...session,
    inputMode: "voice",
    languageDiagnosisThisTopic: true,
  });
  const words = brief.split(/\s+/).length;
  assert.ok(words <= 150, `${words} words:\n${brief}`);
  assert.equal(brief.match(/Careful:/g)?.length, 1, "hypotenuse and diagonal together: one warning names both words");
});

// MARK: Glossed once and only once

test("the lifecycle: brief asks, reply glosses, ledger records, next brief lists it as glossed, new session glosses again", () => {
  const step = terms("TERM.NUM.DENOMINATOR", "TERM.NUM.NUMERATOR");
  let ledger = emptyExposureLedger();

  const first = planLanguageBrief(kannada(1), step, ledger, session);
  assert.deepEqual(first.glossTermIds, ["TERM.NUM.DENOMINATOR", "TERM.NUM.NUMERATOR"]);

  // Claude glossed only one of them.
  const reply = "ಈ fraction ನಲ್ಲಿ denominator (ಛೇದ) 4 ಆಗಿದೆ. ಈಗ numerator ನೋಡಿ.";
  const given = glossesGivenInReply(reply, step, "kannada");
  assert.deepEqual(given, ["TERM.NUM.DENOMINATOR"]);
  ledger = recordGlosses(ledger, given, "session-1", "2026-11-13T09:00:00Z");

  const second = planLanguageBrief(kannada(1), step, ledger, session);
  assert.deepEqual(second.glossTermIds, ["TERM.NUM.NUMERATOR"], "the brief keeps asking until the reply does it");
  assert.deepEqual(second.knownTermIds, ["TERM.NUM.DENOMINATOR"]);

  const nextSession = planLanguageBrief(kannada(1), step, ledger, { sessionId: "session-2" });
  assert.deepEqual(nextSession.glossTermIds, ["TERM.NUM.DENOMINATOR", "TERM.NUM.NUMERATOR"], "once per session, not once ever");
});

test("a term is known after the student uses it twice in English, or answers three questions with it", () => {
  let ledger = emptyExposureLedger();
  ledger = recordStudentMessage(ledger, "is the denominator 4?", glossary, "2026-11-13T09:00:00Z");
  assert.equal(isTermKnown(exposureOf(ledger, "TERM.NUM.DENOMINATOR")), false);
  ledger = recordStudentMessage(ledger, "ಛೇದ ಎಷ್ಟು?", glossary, "2026-11-13T09:01:00Z");
  assert.equal(exposureOf(ledger, "TERM.NUM.DENOMINATOR").timesUsedByStudent, 1, "their own language's word doesn't count toward the English");
  ledger = recordStudentMessage(ledger, "Denominators first, then?", glossary, "2026-11-13T09:02:00Z");
  assert.equal(isTermKnown(exposureOf(ledger, "TERM.NUM.DENOMINATOR")), true);

  let answers = emptyExposureLedger();
  for (let count = 0; count < 3; count += 1) answers = recordCorrectAnswer(answers, ["TERM.NUM.LCM"], "2026-11-13T09:00:00Z");
  assert.equal(isTermKnown(exposureOf(answers, "TERM.NUM.LCM")), true);
  assert.deepEqual(planLanguageBrief(kannada(1), terms("TERM.NUM.LCM"), answers, session).knownTermIds, ["TERM.NUM.LCM"]);
});

test("a gloss counts only next to its English term: हर in हर बार (every time) isn't a gloss of denominator", () => {
  const step = terms("TERM.NUM.DENOMINATOR");
  assert.deepEqual(glossesGivenInReply("हर बार denominator को देखो।", step, "hindi"), [], "हर here is \"every\", not a gloss");
  assert.deepEqual(glossesGivenInReply("यहाँ denominator, यानी हर, 4 है।", step, "hindi"), ["TERM.NUM.DENOMINATOR"]);
  assert.deepEqual(glossesGivenInReply("ಛೇದವನ್ನು (denominator) ನೋಡಿ.", step, "kannada"), ["TERM.NUM.DENOMINATOR"], "the gloss first, inflected");
  assert.deepEqual(glossesGivenInReply("ಛೇದ ನೋಡಿ.", step, "kannada"), [], "no English term at all");
});

test("the ledger is plain JSON, changed only by copy, and read back defensively", () => {
  const before = emptyExposureLedger();
  const after = recordGlosses(before, ["TERM.NUM.DENOMINATOR", "TERM.NUM.DENOMINATOR"], "session-1", "2026-11-13T09:00:00Z");
  assert.deepEqual(before.terms, {}, "the old ledger is untouched");
  assert.equal(exposureOf(after, "TERM.NUM.DENOMINATOR").timesGlossed, 1, "one reply, one gloss");
  assert.equal(wasGlossedThisSession(after, "TERM.NUM.DENOMINATOR", "session-1"), true);
  const roundTrip = parseExposureLedger(JSON.parse(JSON.stringify(after)));
  assert.deepEqual(roundTrip, after);
  assert.deepEqual(parseExposureLedger({ terms: { "TERM.X": { timesGlossed: -2, lastSeenAt: 5 }, "TERM.Y": "junk" } }), {
    schemaVersion: 1,
    terms: { "TERM.X": { timesGlossed: 0, timesUsedByStudent: 0, timesAnsweredCorrectly: 0, lastGlossedSessionId: null, lastSeenAt: null } },
  });
  assert.deepEqual(parseExposureLedger(null), emptyExposureLedger());
});
