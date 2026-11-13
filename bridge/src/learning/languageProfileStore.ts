// The student's explanation language and what they've seen of each key term
// (plan §8 item 9, rule 22; docs/languages/explanation-pipeline.md §5 and §8),
// kept as two plain JSON files beside learner.sqlite:
//
//   language-profiles.json   each student's LanguageProfile (languages/languageTypes.ts),
//                            and a choice made before anyone enrolled
//   term-exposure.json       each student's TermExposureLedger (languages/termExposure.ts)
//
// Not in learner.sqlite, for the same reason as learner-profile.json: its
// migration 1 must not change, and learner-core's tests pin schema version 1.
// Both files are in "Download my data" (learner_export) and are deleted with
// the student (learner_erase; LearningRuntime.eraseLocalStudent calls
// `eraseLanguageData`).
//
// Reading never fails: a missing, half-written or hand-edited file reads as
// "nothing chosen yet" (English, the default) and an empty ledger, through
// the languages module's own tolerant parsers. Writes go to a temporary file
// that is then renamed, so a crash mid-write leaves the old file.
//
// A choice made before enrolment (onboarding may ask for the language before
// the route) is kept under `beforeEnrolment`, and the student who enrols next
// takes it (`adoptLanguageChoiceBeforeEnrolment`), at their track's starting
// stage unless a stage was chosen too.

import fs from "node:fs";
import path from "node:path";
import {
  defaultLanguageProfile,
  isEnglishStage,
  isExplanationLanguage,
  parseLanguageProfile,
  type EnglishStage,
  type ExplanationLanguage,
  type LanguageProfile,
  type LearnerTrack as LanguageTrack,
} from "../languages/languageTypes.js";
import { emptyExposureLedger, parseExposureLedger, type TermExposureLedger } from "../languages/termExposure.js";
import { LearningCommandError, type LearningTrack } from "./learningProtocol.js";
// Types only: learningRuntime.ts imports this file to erase a student's language data.
import type { LearningRuntime } from "./learningRuntime.js";

export const languageProfilesFileName = "language-profiles.json";
export const termExposureFileName = "term-exposure.json";

/** A choice made before anyone enrolled. A null stage means "the starting stage for whichever track they pick". */
export type LanguageChoiceBeforeEnrolment = {
  explanationLanguage: ExplanationLanguage;
  englishStage: EnglishStage | null;
  changedAt: string;
};

type LanguageProfilesFile = {
  formatVersion: 1;
  profilesByStudentId: Record<string, LanguageProfile>;
  beforeEnrolment: LanguageChoiceBeforeEnrolment | null;
};

type TermExposureFile = {
  formatVersion: 1;
  ledgersByStudentId: Record<string, TermExposureLedger>;
};

/** Where the two files are: beside learner.sqlite. */
export function languageFilePaths(runtime: Pick<LearningRuntime, "dataDirectoryPath">): { profiles: string; termExposure: string } {
  return {
    profiles: path.join(runtime.dataDirectoryPath, languageProfilesFileName),
    termExposure: path.join(runtime.dataDirectoryPath, termExposureFileName),
  };
}

// MARK: - Language profiles

/**
 * The student's profile. Before they have chosen, English at the default for
 * their track (`defaultLanguageProfile("english", track)`), so every reader
 * gets a usable profile.
 */
export function readLanguageProfile(runtime: LearningRuntime, studentId: string): LanguageProfile {
  return storedLanguageProfile(runtime, studentId) ?? defaultLanguageProfile("english", languageTrackOf(runtime, studentId));
}

/** The profile the student saved, or null when they haven't chosen yet. */
export function storedLanguageProfile(runtime: LearningRuntime, studentId: string): LanguageProfile | null {
  const stored = readProfilesFile(runtime).profilesByStudentId[studentId];
  return stored ? parseLanguageProfile(stored) : null;
}

export function writeLanguageProfile(runtime: LearningRuntime, studentId: string, profile: LanguageProfile): void {
  const checked = parseLanguageProfile(profile);
  updateProfilesFile(runtime, (file) => ({ ...file, profilesByStudentId: { ...file.profilesByStudentId, [studentId]: checked } }));
}

/**
 * learner_set_language's rule: a stage given is used; without one, the same
 * language keeps its stage and a new language starts at its track's starting
 * stage (catch-up 0, board switch 1, lateral entry 2; English is always 3).
 * "Move toward English" stays as it was.
 */
export function profileWithLanguage(
  current: LanguageProfile,
  input: { explanationLanguage: ExplanationLanguage; englishStage?: EnglishStage | null; track: LearningTrack; changedAt: string },
): LanguageProfile {
  const startingProfile = defaultLanguageProfile(input.explanationLanguage, input.track);
  let englishStage: EnglishStage;
  if (input.explanationLanguage === "english") englishStage = 3;
  else if (input.englishStage !== undefined && input.englishStage !== null) englishStage = input.englishStage;
  else if (input.explanationLanguage === current.explanationLanguage) englishStage = current.englishStage;
  else englishStage = startingProfile.englishStage;
  return { explanationLanguage: input.explanationLanguage, englishStage, moveTowardEnglish: current.moveTowardEnglish, changedAt: input.changedAt };
}

/** Checks learner_set_language's fields (invalid-request, in words fit to show). */
export function checkedLanguageChoice(input: { explanationLanguage: unknown; englishStage?: unknown }): {
  explanationLanguage: ExplanationLanguage;
  englishStage: EnglishStage | null;
} {
  if (!isExplanationLanguage(input.explanationLanguage)) throw new LearningCommandError("invalid-request", "Choose English, Kannada, Hindi, Kanglish or Hinglish.");
  if (input.englishStage === undefined || input.englishStage === null) return { explanationLanguage: input.explanationLanguage, englishStage: null };
  if (!isEnglishStage(input.englishStage)) throw new LearningCommandError("invalid-request", "The English stage is 0, 1, 2 or 3.");
  return { explanationLanguage: input.explanationLanguage, englishStage: input.englishStage };
}

// MARK: - Before enrolment

export function readLanguageChoiceBeforeEnrolment(runtime: LearningRuntime): LanguageChoiceBeforeEnrolment | null {
  return readProfilesFile(runtime).beforeEnrolment;
}

/** null forgets it. */
export function writeLanguageChoiceBeforeEnrolment(runtime: LearningRuntime, choice: LanguageChoiceBeforeEnrolment | null): void {
  updateProfilesFile(runtime, (file) => ({ ...file, beforeEnrolment: choice }));
}

/**
 * What learner_get shows before anyone has enrolled: the choice so far, at
 * the catch-up starting stage (every key term glossed) until a track sets it.
 */
export function languageProfileBeforeEnrolment(runtime: LearningRuntime): LanguageProfile {
  const choice = readLanguageChoiceBeforeEnrolment(runtime);
  if (!choice) return defaultLanguageProfile("english", "catch-up");
  const profile = defaultLanguageProfile(choice.explanationLanguage, "catch-up", choice.changedAt);
  return choice.englishStage === null || choice.explanationLanguage === "english" ? profile : { ...profile, englishStage: choice.englishStage };
}

/**
 * The student who just enrolled takes the choice made before enrolment, at
 * their track's starting stage unless a stage was chosen. Returns their
 * profile, or null when there was no choice (they stay on the default).
 */
export function adoptLanguageChoiceBeforeEnrolment(runtime: LearningRuntime, studentId: string): LanguageProfile | null {
  const choice = readLanguageChoiceBeforeEnrolment(runtime);
  if (!choice) return null;
  const startingProfile = defaultLanguageProfile(choice.explanationLanguage, languageTrackOf(runtime, studentId), choice.changedAt);
  const profile = choice.englishStage === null || choice.explanationLanguage === "english" ? startingProfile : { ...startingProfile, englishStage: choice.englishStage };
  updateProfilesFile(runtime, (file) => ({ ...file, profilesByStudentId: { ...file.profilesByStudentId, [studentId]: profile }, beforeEnrolment: null }));
  return profile;
}

// MARK: - Term exposure

export function readTermExposure(runtime: LearningRuntime, studentId: string): TermExposureLedger {
  const stored = readJsonFile(languageFilePaths(runtime).termExposure) as Partial<TermExposureFile> | null;
  const ledger = stored?.ledgersByStudentId?.[studentId];
  return ledger ? parseExposureLedger(ledger) : emptyExposureLedger();
}

export function writeTermExposure(runtime: LearningRuntime, studentId: string, ledger: TermExposureLedger): void {
  const filePath = languageFilePaths(runtime).termExposure;
  const stored = readJsonFile(filePath) as Partial<TermExposureFile> | null;
  const ledgersByStudentId = { ...(isRecord(stored?.ledgersByStudentId) ? stored.ledgersByStudentId : {}), [studentId]: parseExposureLedger(ledger) };
  writeJsonFile(filePath, { formatVersion: 1, ledgersByStudentId } satisfies TermExposureFile);
}

// MARK: - Export and erasure

/** What "Download my data" writes for the language: the saved profile (null when never chosen) and the ledger. */
export function languageDataForExport(runtime: LearningRuntime, studentId: string): { languageProfile: LanguageProfile | null; termExposure: TermExposureLedger } {
  return { languageProfile: storedLanguageProfile(runtime, studentId), termExposure: readTermExposure(runtime, studentId) };
}

/**
 * Forgets the student's profile and ledger, and any choice made before
 * enrolment. A file left with nothing in it is deleted.
 */
export function eraseLanguageData(runtime: LearningRuntime, studentId: string | null): void {
  const paths = languageFilePaths(runtime);
  const profiles = readProfilesFile(runtime);
  const profilesByStudentId = { ...profiles.profilesByStudentId };
  if (studentId) delete profilesByStudentId[studentId];
  if (Object.keys(profilesByStudentId).length === 0) removeFile(paths.profiles);
  else writeJsonFile(paths.profiles, { ...profiles, profilesByStudentId, beforeEnrolment: null } satisfies LanguageProfilesFile);

  const exposure = readJsonFile(paths.termExposure) as Partial<TermExposureFile> | null;
  const ledgersByStudentId = { ...(isRecord(exposure?.ledgersByStudentId) ? exposure.ledgersByStudentId : {}) };
  if (studentId) delete ledgersByStudentId[studentId];
  if (Object.keys(ledgersByStudentId).length === 0) removeFile(paths.termExposure);
  else writeJsonFile(paths.termExposure, { formatVersion: 1, ledgersByStudentId } satisfies TermExposureFile);
}

// MARK: - Files

function languageTrackOf(runtime: LearningRuntime, studentId: string): LanguageTrack {
  const student = runtime.store.getStudent(studentId);
  if (!student) return "catch-up";
  // The learner model calls lateral entry "diploma-to-engineering" (learningRuntime.ts protocolTrackFor).
  return student.track === "diploma-to-engineering" ? "lateral" : student.track;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readProfilesFile(runtime: LearningRuntime): LanguageProfilesFile {
  const stored = readJsonFile(languageFilePaths(runtime).profiles) as Partial<LanguageProfilesFile> | null;
  const profilesByStudentId: Record<string, LanguageProfile> = {};
  if (isRecord(stored?.profilesByStudentId)) {
    for (const [studentId, profile] of Object.entries(stored.profilesByStudentId)) profilesByStudentId[studentId] = parseLanguageProfile(profile);
  }
  return { formatVersion: 1, profilesByStudentId, beforeEnrolment: parsedChoiceBeforeEnrolment(stored?.beforeEnrolment) };
}

function parsedChoiceBeforeEnrolment(value: unknown): LanguageChoiceBeforeEnrolment | null {
  if (!isRecord(value) || !isExplanationLanguage(value.explanationLanguage)) return null;
  return {
    explanationLanguage: value.explanationLanguage,
    englishStage: isEnglishStage(value.englishStage) ? value.englishStage : null,
    changedAt: typeof value.changedAt === "string" ? value.changedAt : "",
  };
}

function updateProfilesFile(runtime: LearningRuntime, change: (file: LanguageProfilesFile) => LanguageProfilesFile): void {
  writeJsonFile(languageFilePaths(runtime).profiles, change(readProfilesFile(runtime)));
}

function readJsonFile(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function writeJsonFile(filePath: string, contents: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.writing`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(contents, null, 2)}\n`);
  fs.renameSync(temporaryPath, filePath);
}

function removeFile(filePath: string): void {
  fs.rmSync(filePath, { force: true });
}
