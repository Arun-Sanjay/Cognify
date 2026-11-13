// Offline checks of the speech settings per explanation language
// (languages/speechLanguages.ts) and of the language profile's stages
// (languages/languageTypes.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGlossary } from "../src/languages/glossary.js";
import {
  defaultLanguageProfile,
  effectiveEnglishStage,
  explanationLanguages,
  indicLanguageOf,
  nextStageSuggestion,
  parseExplanationLanguage,
  parseLanguageProfile,
  withEnglishStage,
  type LanguageProfile,
} from "../src/languages/languageTypes.js";
import { maximumKeyterms, speechChoiceFor, speechKeyterms } from "../src/languages/speechLanguages.js";

const glossary = loadGlossary();

test("each language's speech-to-text and voice (voice-and-speech.md §6)", () => {
  const table = Object.fromEntries(explanationLanguages.map((language) => [language, speechChoiceFor(language)]));
  assert.deepEqual(table.english, {
    speechToText: { model: "scribe_v2_realtime", languageCode: "en", multilingualMode: false, onDeviceLocale: "en-IN" },
    textToSpeech: { model: "eleven_flash_v2_5", transport: "tts-multi-context", languageCode: null },
  });
  assert.deepEqual(table.hindi, {
    speechToText: { model: "scribe_v2_realtime", languageCode: "hi", multilingualMode: false, onDeviceLocale: "hi-IN" },
    textToSpeech: { model: "eleven_flash_v2_5", transport: "tts-multi-context", languageCode: "hi" },
  });
  assert.deepEqual(table.kannada, {
    speechToText: { model: "scribe_v2_realtime", languageCode: "kn", multilingualMode: false, onDeviceLocale: "kn-IN" },
    textToSpeech: { model: "eleven_v4_turbo", transport: "text-to-dialogue", languageCode: "kn" },
  });
  // The mixes transcribe in their language (English words stay Latin) and leave the voice's code unset until measured.
  assert.deepEqual(table["kannada-english"].textToSpeech, { model: "eleven_v4_turbo", transport: "text-to-dialogue", languageCode: null });
  assert.equal(table["kannada-english"].speechToText.languageCode, "kn");
  assert.deepEqual(table["hindi-english"].textToSpeech, { model: "eleven_flash_v2_5", transport: "tts-multi-context", languageCode: null });
});

test("the trials to measure are options: Scribe v3 Live with multilingual mode for mixes, v4 Turbo for Hindi, a forced code", () => {
  const trial = speechChoiceFor("hindi-english", { useScribeV3Live: true, hindiOnV4Turbo: true, forceLanguageCodeForMixes: true });
  assert.deepEqual(trial.speechToText, { model: "scribe_v3_live", languageCode: "hi", multilingualMode: true, onDeviceLocale: "hi-IN" });
  assert.deepEqual(trial.textToSpeech, { model: "eleven_v4_turbo", transport: "text-to-dialogue", languageCode: "hi" });
  assert.equal(speechChoiceFor("hindi", { useScribeV3Live: true }).speechToText.multilingualMode, false, "only the mixes switch language mid-sentence");
  assert.equal(speechChoiceFor("english", { hindiOnV4Turbo: true }).textToSpeech.model, "eleven_flash_v2_5");
});

test("keyterms: the step's English forms, at most 50 of 20 characters, no repeats", () => {
  const terms = ["TERM.NUM.LCM", "TERM.NUM.DENOMINATOR", "TERM.ALG.PAIR_OF_LINEAR_EQUATIONS"].map((id) => glossary.find((term) => term.id === id)!);
  const keyterms = speechKeyterms(terms);
  assert.deepEqual(keyterms, ["LCM", "denominator"], "\"lowest common multiple\" and \"pair of linear equations in two variables\" are over Scribe's 20 characters");
  assert.ok(keyterms.every((keyterm) => keyterm.length <= 20));
  assert.equal(speechKeyterms(glossary).length, maximumKeyterms);
});

test("language names parse from English, the language itself, and the mixes' everyday names", () => {
  assert.equal(parseExplanationLanguage("Kanglish"), "kannada-english");
  assert.equal(parseExplanationLanguage("hinglish"), "hindi-english");
  assert.equal(parseExplanationLanguage("ಕನ್ನಡ"), "kannada");
  assert.equal(parseExplanationLanguage("हिन्दी"), "hindi");
  assert.equal(parseExplanationLanguage("Hindi English"), "hindi-english");
  assert.equal(parseExplanationLanguage("Tamil"), undefined);
  assert.equal(indicLanguageOf("kannada-english"), "kannada");
  assert.equal(indicLanguageOf("english"), null);
});

test("stages: track defaults, the mix floor, a language diagnosis, and suggesting the next stage only with consent on", () => {
  assert.deepEqual(defaultLanguageProfile("kannada", "catch-up"), { explanationLanguage: "kannada", englishStage: 0, moveTowardEnglish: false });
  assert.deepEqual(defaultLanguageProfile("hindi", "board-switch"), { explanationLanguage: "hindi", englishStage: 1, moveTowardEnglish: true });
  assert.equal(defaultLanguageProfile("kannada", "lateral").englishStage, 2);
  const mix: LanguageProfile = { explanationLanguage: "kannada-english", englishStage: 0, moveTowardEnglish: true };
  assert.equal(effectiveEnglishStage(mix), 2);
  assert.equal(effectiveEnglishStage(mix, { languageDiagnosisThisTopic: true }), 1);
  assert.equal(effectiveEnglishStage({ ...mix, explanationLanguage: "kannada" }, { languageDiagnosisThisTopic: true }), 0, "never below 0");

  const profile: LanguageProfile = { explanationLanguage: "kannada", englishStage: 1, moveTowardEnglish: true };
  const clean = Array.from({ length: 10 }, () => null);
  assert.equal(nextStageSuggestion(profile, { sessionsAtStage: 5, recentItemDiagnoses: clean }), 2);
  assert.equal(nextStageSuggestion(profile, { sessionsAtStage: 4, recentItemDiagnoses: clean }), null, "five sessions first");
  assert.equal(nextStageSuggestion(profile, { sessionsAtStage: 9, recentItemDiagnoses: [...clean.slice(1), "language"] }), null, "a language diagnosis in the last ten items");
  assert.equal(nextStageSuggestion(profile, { sessionsAtStage: 9, recentItemDiagnoses: ["language", ...clean] }), 2, "an older one doesn't count");
  assert.equal(nextStageSuggestion({ ...profile, moveTowardEnglish: false }, { sessionsAtStage: 9, recentItemDiagnoses: clean }), null, "never with the toggle off");
  assert.equal(nextStageSuggestion({ ...profile, englishStage: 3 }, { sessionsAtStage: 9, recentItemDiagnoses: clean }), null);
  assert.deepEqual(withEnglishStage(profile, 2, "2026-11-13T10:00:00Z"), { ...profile, englishStage: 2, changedAt: "2026-11-13T10:00:00Z" });
});

test("a saved profile reads back, and a broken one falls back to English", () => {
  const saved: LanguageProfile = { explanationLanguage: "hindi-english", englishStage: 2, moveTowardEnglish: true, changedAt: "2026-11-13T10:00:00Z" };
  assert.deepEqual(parseLanguageProfile(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(parseLanguageProfile({ explanationLanguage: "kanglish", englishStage: 7 }), { explanationLanguage: "english", englishStage: 3, moveTowardEnglish: false });
  assert.deepEqual(parseLanguageProfile({ explanationLanguage: "kannada", englishStage: "1" }), { explanationLanguage: "kannada", englishStage: 0, moveTowardEnglish: false });
  assert.deepEqual(parseLanguageProfile(undefined), { explanationLanguage: "english", englishStage: 3, moveTowardEnglish: false });
});
