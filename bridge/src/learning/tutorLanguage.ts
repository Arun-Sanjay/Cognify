// The explanation language inside tutor sessions (plan rule 22;
// docs/languages/explanation-pipeline.md §3, §5 and §8): the language part of
// each turn brief, the per-student ledger of what they've seen of each key
// term ("glossed once and only once" per session), and the offer to move one
// stage toward English when a session ends.
//
// The student's profile and ledger live beside learner.sqlite
// (learning/languageProfileStore.ts). The glossary is loaded once by main.ts;
// without it (a broken or missing file) the brief still names the language
// and stage, there are just no terms to gloss, and nothing is recorded.
//
// Recording follows the design: a gloss counts only when Claude's reply
// actually wrote it (glossesGivenInReply), a term the student writes in
// English counts as a use, and a right answer counts for the terms of that
// problem. A term is known after two uses or three right answers; known terms
// stop being glossed from stage 1.

import { termsForStep } from "../languages/glossaryTerms.js";
import { planLanguageBrief, type LanguageBriefPlan } from "../languages/languageBrief.js";
import {
  defaultLanguageProfile,
  indicLanguageOf,
  nextStageSuggestion,
  stageSuggestionCountsFrom,
  type EnglishStage,
  type ExplanationLanguage,
  type GlossaryTerm,
  type LanguageProfile,
} from "../languages/languageTypes.js";
import { glossesGivenInReply, recordCorrectAnswer, recordGlosses, recordStudentMessage, type TermExposureLedger } from "../languages/termExposure.js";
import type { TutorTurn } from "../tutor/stepMachine.js";
import type { TutorPracticeItem } from "../tutor/tutorTypes.js";
import { readLanguageProfile, readTermExposure, writeTermExposure } from "./languageProfileStore.js";
import { protocolTrackFor, type LearningGraph, type LearningRuntime } from "./learningRuntime.js";

export type TutorGlossary = readonly GlossaryTerm[];

/**
 * The profile a session explains in: the saved one when the session is in
 * its language (its stage, "move toward English"), otherwise that language's
 * starting profile for the student's track (an explicit `language` on
 * start_tutor_session that differs from Settings).
 */
export function sessionLanguageProfile(runtime: LearningRuntime, studentId: string, sessionLanguage: ExplanationLanguage): LanguageProfile {
  const saved = readLanguageProfile(runtime, studentId);
  if (saved.explanationLanguage === sessionLanguage) return saved;
  const student = runtime.store.getStudent(studentId);
  return defaultLanguageProfile(sessionLanguage, student ? protocolTrackFor(student.track) : "catch-up");
}

/** The English a step is taught in: the skill's name and description, and the open problem with its worked solution. */
function stepEnglishText(turn: TutorTurn, graph: LearningGraph): string {
  const parts: string[] = [];
  const skillId = turn.frame?.skillId ?? turn.item?.item.skillId;
  if (skillId) {
    const skill = graph.skill(skillId);
    parts.push(turn.frame?.skillName ?? skill?.name ?? "", skill?.description ?? "");
  }
  if (turn.item) parts.push(...problemEnglish(turn.item.item));
  const exchange = turn.lastExchange;
  for (const shown of [exchange?.walkthroughItem, exchange?.exampleItem]) if (shown) parts.push(...problemEnglish(shown));
  return parts.filter((part) => part.length > 0).join("\n");
}

function problemEnglish(item: TutorPracticeItem): string[] {
  return [item.prompt, ...item.solutionSteps.map((step) => step.text)];
}

/** A skill's key terms (glossary ids), once the graph has the field (`key_terms`, still to add). */
function keyTermsOf(graph: LearningGraph, skillId: string | undefined): string[] | undefined {
  if (!skillId) return undefined;
  const keyTerms = (graph.skill(skillId) as { keyTerms?: unknown } | undefined)?.keyTerms;
  return Array.isArray(keyTerms) ? keyTerms.filter((id): id is string => typeof id === "string") : undefined;
}

/** The glossary terms this turn's step is about (the skill's key terms first). */
export function termsInPlayForTurn(turn: TutorTurn, graph: LearningGraph, glossary: TutorGlossary | null): GlossaryTerm[] {
  if (!glossary || glossary.length === 0 || turn.status !== "running") return [];
  const skillId = turn.frame?.skillId ?? turn.item?.item.skillId;
  const keyTerms = keyTermsOf(graph, skillId);
  return termsForStep(keyTerms ? { keyTerms } : {}, stepEnglishText(turn, graph), glossary);
}

/** The terms of one problem (its skill's key terms, name and description, its prompt and solution): a right answer counts for these. */
export function termsOfProblem(item: TutorPracticeItem, graph: LearningGraph, glossary: TutorGlossary | null): GlossaryTerm[] {
  if (!glossary || glossary.length === 0) return [];
  const keyTerms = keyTermsOf(graph, item.skillId);
  const skill = graph.skill(item.skillId);
  const english = [skill?.name ?? "", skill?.description ?? "", ...problemEnglish(item)].filter((part) => part.length > 0).join("\n");
  return termsForStep(keyTerms ? { keyTerms } : {}, english, glossary);
}

export type TurnLanguageInput = {
  profile: LanguageProfile;
  terms: readonly GlossaryTerm[];
  ledger: TermExposureLedger;
  /** The tutor session (a term is glossed once per session). */
  sessionId: string;
  inputMode?: "voice" | "typed";
  turn: TutorTurn;
  /** A "language" diagnosis on this turn's skill earlier in the session (rule 6). */
  languageDiagnosisThisTopic: boolean;
};

/** The language section of this turn's brief, and what it asked for. */
export function planTurnLanguage(input: TurnLanguageInput): LanguageBriefPlan {
  const answer = input.turn.lastExchange?.answer;
  return planLanguageBrief(input.profile, input.terms, input.ledger, {
    sessionId: input.sessionId,
    ...(input.inputMode ? { inputMode: input.inputMode } : {}),
    lastAnswerWrong: answer !== undefined && answer.outcome !== "correct",
    languageDiagnosisThisTopic: input.languageDiagnosisThisTopic,
  });
}

// MARK: The ledger

/**
 * What the student did this turn, for the ledger: the English terms in their
 * own message (typed, or the voice transcript), and a right answer's terms.
 * Saved only when something changed.
 */
export function recordStudentTurn(
  runtime: LearningRuntime,
  studentId: string,
  input: { messageText: string | null; termsBefore: readonly GlossaryTerm[]; correctAnswerTerms: readonly GlossaryTerm[]; at: string },
): void {
  const before = readTermExposure(runtime, studentId);
  let ledger = before;
  if (input.messageText && input.termsBefore.length > 0) ledger = recordStudentMessage(ledger, input.messageText, input.termsBefore, input.at);
  if (input.correctAnswerTerms.length > 0) ledger = recordCorrectAnswer(ledger, input.correctAnswerTerms.map((term) => term.id), input.at);
  if (ledger !== before) writeTermExposure(runtime, studentId, ledger);
}

/**
 * Claude's reply has ended: the terms it glossed (the English and its
 * Kannada or Hindi side by side) count for this session. A held sentence was
 * never in the reply, so it never counts. Returns the ids recorded.
 */
export function recordReplyGlosses(
  runtime: LearningRuntime,
  studentId: string,
  input: { replyText: string; terms: readonly GlossaryTerm[]; language: ExplanationLanguage; sessionId: string; at: string },
): string[] {
  const indic = indicLanguageOf(input.language);
  if (!indic || input.terms.length === 0 || input.replyText.trim().length === 0) return [];
  const glossed = glossesGivenInReply(input.replyText, input.terms, indic);
  if (glossed.length === 0) return [];
  writeTermExposure(runtime, studentId, recordGlosses(readTermExposure(runtime, studentId), glossed, input.sessionId, input.at));
  return glossed;
}

// MARK: Moving toward English

/**
 * The next English stage to offer as a session ends (nextStageSuggestion:
 * "move toward English" on, five sessions at this stage, no "language"
 * diagnosis in the last ten problems), or null. The app offers it; nothing
 * moves until the student accepts (learner_set_language).
 *
 * Sessions at the stage are the student's finished tutor sessions since the
 * profile last changed or the student last declined an offer
 * (`stageOfferDeclinedAt`), whichever is later, so "Not now" waits another
 * five sessions. The diagnoses are each graded answer's, newest last, from
 * those sessions' summaries (`itemDiagnoses`, saved by tutorSessions.ts).
 * The stage offered is one past the stage they're taught at (a mix is at
 * least 2: nextStageSuggestion).
 */
export function englishStageSuggestionFor(runtime: LearningRuntime, studentId: string): EnglishStage | null {
  const profile = readLanguageProfile(runtime, studentId);
  if (profile.explanationLanguage === "english") return null;
  const since = stageSuggestionCountsFrom(profile);
  const sessions = runtime.store
    .listSessions(studentId)
    .filter((session) => session.kind === "tutor" && session.endedAt !== null && Date.parse(session.endedAt) >= since);
  const recentItemDiagnoses = sessions.flatMap((session) => itemDiagnosesOf(session.summary));
  return nextStageSuggestion(profile, { sessionsAtStage: sessions.length, recentItemDiagnoses });
}

/** A stored tutor summary's `itemDiagnoses` (well-formed entries only). */
function itemDiagnosesOf(summary: unknown): (string | null)[] {
  if (!summary || typeof summary !== "object") return [];
  const diagnoses = (summary as { itemDiagnoses?: unknown }).itemDiagnoses;
  return Array.isArray(diagnoses) ? diagnoses.filter((entry): entry is string | null => entry === null || typeof entry === "string") : [];
}
