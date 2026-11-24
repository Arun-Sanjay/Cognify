// The explanation language (plan §8 item 9; learning-contract C4):
// learner_set_language (the language, "Move toward English", and "Not now"
// to a suggested stage), the language on learner_get, the profile and
// key-term ledger files beside learner.sqlite (learning/languageProfileStore.ts),
// a choice made before enrolment, the files in the export and erasure, and
// no writes for a student who is gone.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { defaultLanguageProfile } from "../src/languages/languageTypes.js";
import { speechChoiceFor } from "../src/languages/speechLanguages.js";
import { recordGlosses } from "../src/languages/termExposure.js";
import {
  languageFilePaths,
  readLanguageProfile,
  readTermExposure,
  storedLanguageProfile,
  writeTermExposure,
} from "../src/learning/languageProfileStore.js";
import { LearningCommandError, type LearningErrorCode } from "../src/learning/learningProtocol.js";
import { enrolFixtureStudent, eventsNamed, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";

async function rejectsWith(promise: Promise<unknown>, code: LearningErrorCode): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof LearningCommandError && error.code === code);
}

async function withHarness(run: (harness: CommandHarness) => Promise<void>): Promise<void> {
  const harness = openCommandHarness();
  try {
    await run(harness);
  } finally {
    harness.close();
  }
}

test("before anyone chooses, learner_get says English with English speech, before and after enrolment", async () => {
  await withHarness(async (harness) => {
    const before = await harness.run({ type: "learner_get" });
    assert.equal(before.languageProfile.explanationLanguage, "english");
    assert.equal(before.languageProfile.englishStage, 3);
    assert.deepEqual(before.speech, speechChoiceFor("english"));
    const studentId = await enrolFixtureStudent(harness);
    const after = await harness.run({ type: "learner_get" });
    assert.deepEqual(after.languageProfile, defaultLanguageProfile("english", "lateral"));
    assert.deepEqual(readLanguageProfile(harness.runtime, studentId), defaultLanguageProfile("english", "lateral"));
    assert.equal(storedLanguageProfile(harness.runtime, studentId), null, "nothing is saved until the student chooses");
    assert.equal(fs.existsSync(languageFilePaths(harness.runtime).profiles), false);
  });
});

test("learner_set_language: a new language starts at the track's stage, a stage given is kept, English is stage 3", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    harness.events.length = 0;

    const kannada = await harness.run({ type: "learner_set_language", explanationLanguage: "kannada" });
    // Lateral entry starts at stage 2 (mostly English: the diploma was taught in English).
    assert.deepEqual(kannada.languageProfile, { explanationLanguage: "kannada", englishStage: 2, moveTowardEnglish: true, changedAt: harness.now().toISOString() });
    assert.deepEqual(kannada.speech, speechChoiceFor("kannada"));
    assert.equal(kannada.speech.textToSpeech.transport, "text-to-dialogue");
    assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => [event.reason, event.changedSkillIds]), [["language", []]]);

    const stageOne = await harness.run({ type: "learner_set_language", explanationLanguage: "kannada", englishStage: 1 });
    assert.equal(stageOne.languageProfile.englishStage, 1);
    // The same language without a stage keeps the stage.
    const same = await harness.run({ type: "learner_set_language", explanationLanguage: "kannada", englishStage: null });
    assert.equal(same.languageProfile.englishStage, 1);
    // Another language starts at the track's stage again.
    const hindi = await harness.run({ type: "learner_set_language", explanationLanguage: "hindi-english" });
    assert.deepEqual([hindi.languageProfile.explanationLanguage, hindi.languageProfile.englishStage], ["hindi-english", 2]);
    assert.deepEqual(hindi.speech, speechChoiceFor("hindi-english"));
    const english = await harness.run({ type: "learner_set_language", explanationLanguage: "english", englishStage: 1 });
    assert.equal(english.languageProfile.englishStage, 3);

    const learner = await harness.run({ type: "learner_get" });
    assert.deepEqual(learner.languageProfile, english.languageProfile);
    assert.deepEqual(learner.speech, speechChoiceFor("english"));
    assert.deepEqual(storedLanguageProfile(harness.runtime, studentId), english.languageProfile);
    assert.equal(path.dirname(languageFilePaths(harness.runtime).profiles), path.dirname(harness.databasePath), "beside learner.sqlite");
  });
});

test("learner_set_language refuses a language or a stage it doesn't know", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    await rejectsWith(harness.run({ type: "learner_set_language", explanationLanguage: "tamil" as "english" }), "invalid-request");
    await rejectsWith(harness.run({ type: "learner_set_language", explanationLanguage: "kannada", englishStage: 4 as 3 }), "invalid-request");
    assert.equal((await harness.run({ type: "learner_get" })).languageProfile.explanationLanguage, "english");
  });
});

test("a language chosen before enrolment is kept and taken by the student who enrols, at their track's stage", async () => {
  await withHarness(async (harness) => {
    const chosen = await harness.run({ type: "learner_set_language", explanationLanguage: "kannada" });
    assert.equal(chosen.languageProfile.explanationLanguage, "kannada");
    assert.equal((await harness.run({ type: "learner_get" })).languageProfile.explanationLanguage, "kannada");
    const studentId = await enrolFixtureStudent(harness);
    const profile = (await harness.run({ type: "learner_get" })).languageProfile;
    assert.deepEqual([profile.explanationLanguage, profile.englishStage, profile.moveTowardEnglish], ["kannada", 2, true]);
    assert.deepEqual(storedLanguageProfile(harness.runtime, studentId), profile);
  });
  await withHarness(async (harness) => {
    await harness.run({ type: "learner_set_language", explanationLanguage: "hindi", englishStage: 0 });
    await enrolFixtureStudent(harness);
    // A stage chosen with it is kept.
    assert.equal((await harness.run({ type: "learner_get" })).languageProfile.englishStage, 0);
  });
});

test("the term ledger round-trips, and a broken file reads as empty rather than failing", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    assert.deepEqual(readTermExposure(harness.runtime, studentId), { schemaVersion: 1, terms: {} });
    const ledger = recordGlosses(readTermExposure(harness.runtime, studentId), ["TERM.NUM.DENOMINATOR"], "session-1", harness.now().toISOString());
    writeTermExposure(harness.runtime, studentId, ledger);
    assert.deepEqual(readTermExposure(harness.runtime, studentId), ledger);
    fs.writeFileSync(languageFilePaths(harness.runtime).termExposure, "{ half written");
    assert.deepEqual(readTermExposure(harness.runtime, studentId), { schemaVersion: 1, terms: {} });
    fs.writeFileSync(languageFilePaths(harness.runtime).profiles, "[]");
    assert.deepEqual(readLanguageProfile(harness.runtime, studentId), defaultLanguageProfile("english", "lateral"));
  });
});

test("the export has the language profile and the ledger; erasure deletes both files", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    await harness.run({ type: "learner_set_language", explanationLanguage: "kannada-english" });
    writeTermExposure(harness.runtime, studentId, recordGlosses(readTermExposure(harness.runtime, studentId), ["TERM.NUM.DENOMINATOR"], "session-1", harness.now().toISOString()));

    const folderPath = path.join(harness.folder, "export");
    const reply = await harness.run({ type: "learner_export", folderPath });
    const exportedProfile = JSON.parse(fs.readFileSync(path.join(folderPath, "language-profile.json"), "utf8"));
    assert.equal(exportedProfile.studentId, studentId);
    assert.equal(exportedProfile.languageProfile.explanationLanguage, "kannada-english");
    const exportedLedger = JSON.parse(fs.readFileSync(path.join(folderPath, "term-exposure.json"), "utf8"));
    assert.equal(exportedLedger.terms["TERM.NUM.DENOMINATOR"].timesGlossed, 1);
    assert.ok(reply.files.some((file) => file.endsWith("term-exposure.json")));

    const paths = languageFilePaths(harness.runtime);
    assert.ok(fs.existsSync(paths.profiles) && fs.existsSync(paths.termExposure));
    await harness.run({ type: "learner_erase", confirm: true });
    assert.equal(fs.existsSync(paths.profiles), false);
    assert.equal(fs.existsSync(paths.termExposure), false);
    assert.equal((await harness.run({ type: "learner_get" })).languageProfile.explanationLanguage, "english");
  });
});

test("learner_set_language: Not now is saved without touching the language, and Move toward English switches on its own", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    const chosen = (await harness.run({ type: "learner_set_language", explanationLanguage: "kannada", englishStage: 1 })).languageProfile;
    harness.advanceMinutes(30);
    harness.events.length = 0;

    // "Not now" to a suggested stage: only stageOfferDeclinedAt moves, so changedAt (when sessions start counting) stays.
    const declined = (await harness.run({ type: "learner_set_language", declineStageSuggestion: true })).languageProfile;
    assert.deepEqual(declined, { ...chosen, stageOfferDeclinedAt: harness.now().toISOString() });
    assert.deepEqual(storedLanguageProfile(harness.runtime, studentId), declined);
    assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => event.reason), ["language"]);

    // The switch on its own: the language and stage stay, the change is dated.
    harness.advanceMinutes(5);
    const off = (await harness.run({ type: "learner_set_language", moveTowardEnglish: false })).languageProfile;
    assert.deepEqual([off.explanationLanguage, off.englishStage, off.moveTowardEnglish, off.changedAt, off.stageOfferDeclinedAt], [
      "kannada",
      1,
      false,
      harness.now().toISOString(),
      declined.stageOfferDeclinedAt,
    ]);
    // A stage on its own is the current language's.
    assert.deepEqual([(await harness.run({ type: "learner_set_language", englishStage: 2 })).languageProfile.explanationLanguage, (await harness.run({ type: "learner_get" })).languageProfile.englishStage], ["kannada", 2]);

    await rejectsWith(harness.run({ type: "learner_set_language" } as Parameters<typeof harness.run>[0]), "invalid-request");
    await rejectsWith(harness.run({ type: "learner_set_language", moveTowardEnglish: "yes" as unknown as boolean }), "invalid-request");
    await rejectsWith(harness.run({ type: "learner_set_language", declineStageSuggestion: 1 as unknown as boolean }), "invalid-request");
  });
});

test("before enrolment, Move toward English is kept for whoever enrols, and Not now has nothing to decline", async () => {
  await withHarness(async (harness) => {
    await harness.run({ type: "learner_set_language", explanationLanguage: "hindi" });
    await harness.run({ type: "learner_set_language", moveTowardEnglish: false });
    const unchanged = await harness.run({ type: "learner_set_language", declineStageSuggestion: true });
    assert.deepEqual([unchanged.languageProfile.explanationLanguage, unchanged.languageProfile.moveTowardEnglish, unchanged.languageProfile.stageOfferDeclinedAt], ["hindi", false, undefined]);
    const studentId = await enrolFixtureStudent(harness);
    const adopted = storedLanguageProfile(harness.runtime, studentId)!;
    // Lateral entry's own default is on; the choice made before enrolment wins, at the track's stage.
    assert.deepEqual([adopted.explanationLanguage, adopted.englishStage, adopted.moveTowardEnglish], ["hindi", 2, false]);
  });
});

test("nothing is written for a student who isn't in learner.sqlite, and erasure drops entries of students who are gone", async () => {
  await withHarness(async (harness) => {
    const erasedId = await enrolFixtureStudent(harness);
    await harness.run({ type: "learner_set_language", explanationLanguage: "kannada" });
    const ledger = recordGlosses(readTermExposure(harness.runtime, erasedId), ["TERM.NUM.DENOMINATOR"], "session-1", harness.now().toISOString());
    writeTermExposure(harness.runtime, erasedId, ledger);
    await harness.run({ type: "learner_erase", confirm: true });
    const paths = languageFilePaths(harness.runtime);
    assert.equal(fs.existsSync(paths.termExposure), false);

    // A tutor reply that ends just after the erasure records its glosses for the erased id: nothing comes back.
    writeTermExposure(harness.runtime, erasedId, ledger);
    assert.equal(fs.existsSync(paths.termExposure), false, "the erased student's ledger isn't written again");

    // A ledger left by an older bridge for an erased id goes with the next erasure.
    fs.writeFileSync(paths.termExposure, JSON.stringify({ formatVersion: 1, ledgersByStudentId: { [erasedId]: ledger } }));
    fs.writeFileSync(paths.profiles, JSON.stringify({ formatVersion: 1, profilesByStudentId: { [erasedId]: { explanationLanguage: "kannada", englishStage: 2, moveTowardEnglish: true } }, beforeEnrolment: null }));
    const nextId = await enrolFixtureStudent(harness);
    writeTermExposure(harness.runtime, nextId, ledger);
    await harness.run({ type: "learner_erase", confirm: true });
    assert.equal(fs.existsSync(paths.termExposure), false, "no ledger left: the orphan went too");
    assert.equal(fs.existsSync(paths.profiles), false, "no profile left: the orphan went too");
  });
});

test("erasing with nobody enrolled forgets a language chosen for whoever enrols next", async () => {
  await withHarness(async (harness) => {
    await harness.run({ type: "learner_set_language", explanationLanguage: "hindi" });
    assert.deepEqual(await harness.run({ type: "learner_erase", confirm: true }), { erased: false, evidenceRowsRemoved: 0 });
    assert.equal(fs.existsSync(languageFilePaths(harness.runtime).profiles), false);
    assert.equal((await harness.run({ type: "learner_get" })).languageProfile.explanationLanguage, "english");
  });
});
