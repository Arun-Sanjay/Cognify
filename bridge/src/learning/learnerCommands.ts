// The student: learner_get, routes_list, learner_enrol, learner_change_route,
// learner_export and learner_erase (docs/learning-protocol.md "The student").
//
// - learner_get works with no graph and no student: the app shows track
//   setup or the "map isn't ready" state from it.
// - Enrolling creates the one local student the first time and changes
//   their route after that (the runtime does both). A route change sets a
//   placement in progress aside first, because its priors changed and
//   PlacementSession refuses to resume across a route change.
// - learner_enrol and learner_change_route may carry answers to set-up
//   questions that pick no route (medium of instruction, academic year,
//   catch-up goals); they are merged into the student's (learner-profile.json)
//   and come back as student.profileAnswers.
// - learner_set_language saves the explanation language (languageProfileStore.ts).
//   Before anyone has enrolled it is kept for the student who enrols next.
// - The export is "Download my data" (plan §6.6): learner/learnerExport.ts's
//   JSON and CSVs for the local student, their profile (the exam date and
//   set-up answers), their language profile and key-term ledger, and
//   evidence.jsonl in the evaluation format (docs/evaluation/
//   data-and-analysis.md §4), one line per graded answer, which
//   `evaluationCli learner-model` reads as it is.

import fs from "node:fs/promises";
import path from "node:path";
import { writeLearnerDataExport } from "../learner/learnerExport.js";
import type { EvidenceRecord } from "../learner/learnerTypes.js";
import {
  adoptLanguageChoiceBeforeEnrolment,
  checkedLanguageChoice,
  choiceBeforeEnrolmentWith,
  eraseLanguageData,
  languageDataForExport,
  profileWithChoice,
  readLanguageChoiceBeforeEnrolment,
  readLanguageProfile,
  writeLanguageChoiceBeforeEnrolment,
  writeLanguageProfile,
} from "./languageProfileStore.js";
import { learningCommandState, resetLearningCommandState } from "./learningCommandState.js";
import type { LearningCommandContext } from "./learningCommands.js";
import {
  LearningCommandError,
  type LearnerChangeRouteCommand,
  type LearnerEnrolCommand,
  type LearnerEnrolReply,
  type LearnerEraseCommand,
  type LearnerEraseReply,
  type LearnerExportCommand,
  type LearnerExportReply,
  type LearnerGetCommand,
  type LearnerSetLanguageCommand,
  type LearnerSetLanguageReply,
  type LearnerStateReply,
  type ProfileAnswers,
  type RoutesListCommand,
  type RoutesListReply,
} from "./learningProtocol.js";
import { languageView, learnerStateReply } from "./learnerViews.js";
import { checkedProfileAnswers, learnerTrackFor, protocolTrackFor } from "./learningRuntime.js";
import { setAsidePlacementInProgress } from "./placementCommands.js";
import { routesListReply } from "./routeOptions.js";

export const learnerExportExtraFileNames = {
  /** docs/evaluation/data-and-analysis.md §4. */
  evaluationEvidence: "evidence.jsonl",
  /** The exam date and set-up answers. */
  profile: "learner-profile.json",
  /** The explanation language (null when never chosen). */
  languageProfile: "language-profile.json",
  /** What the student has seen of each key term. */
  termExposure: "term-exposure.json",
} as const;

/** One evidence row in the evaluation's format: c is the graded correctness, pPredBefore the model's prediction. */
export function evaluationEvidenceRecord(evidence: EvidenceRecord): {
  studentId: string;
  time: string;
  skillId: string;
  itemId: string;
  phase: EvidenceRecord["phase"];
  c: number;
  pPredBefore: number;
} {
  return {
    studentId: evidence.studentId,
    time: evidence.recordedAt,
    skillId: evidence.skillId,
    itemId: evidence.itemId,
    phase: evidence.phase,
    c: evidence.gradedCorrectness,
    pPredBefore: evidence.pPredBefore,
  };
}

export function handleLearnerGet(command: LearnerGetCommand, context: LearningCommandContext): LearnerStateReply {
  void command;
  return learnerStateReply(context.runtime);
}

export function handleRoutesList(command: RoutesListCommand, context: LearningCommandContext): RoutesListReply {
  void command;
  return routesListReply(context.runtime);
}

/** Creates or moves the local student; `mustExist` is learner_change_route's "enrol first". */
function enrol(
  context: LearningCommandContext,
  input: { track: LearnerEnrolCommand["track"]; routeId: string; answers?: ProfileAnswers | null },
  mustExist: boolean,
): LearnerEnrolReply {
  const { runtime, emitEvent } = context;
  if (typeof input.routeId !== "string" || input.routeId.length === 0) throw new LearningCommandError("invalid-request", "Choose a route first.");
  const answers = checkedProfileAnswers(input.answers);
  const existing = runtime.localStudent();
  if (mustExist && !existing) throw new LearningCommandError("no-student", "Nobody has set up Cognify on this Mac yet.");
  // Checked before anything changes, so a bad request never sets a placement aside.
  const graph = runtime.requireGraph();
  const route = graph.route(input.routeId);
  if (!route) throw new LearningCommandError("unknown-route", `There's no route ${input.routeId} in the maths map.`);
  if (route.track !== input.track) throw new LearningCommandError("invalid-request", `Route ${input.routeId} is on the ${route.track} track, not ${input.track}.`);
  if (existing && existing.routeId === route.id && existing.track === learnerTrackFor(input.track)) {
    // The same route again: only the answers can change (the reply carries them; nothing else moved).
    if (answers) runtime.mergeProfileAnswers(existing.studentId, answers);
    return { learner: learnerStateReply(runtime), created: false, abandonedPlacementId: null };
  }
  const abandonedPlacementId = existing ? setAsidePlacementInProgress(context, existing.studentId) : null;
  const { student, created } = runtime.enrolLocalStudent({ track: input.track, routeId: route.id });
  if (answers) runtime.mergeProfileAnswers(student.studentId, answers);
  // A language chosen before enrolment (onboarding) becomes this student's.
  if (created) adoptLanguageChoiceBeforeEnrolment(runtime, student.studentId);
  // Free practice was steering by the old route's goals.
  learningCommandState(runtime).practice.focus = null;
  emitEvent({ type: "event", event: "learner_updated", reason: created ? "enrolled" : "route-changed", changedSkillIds: [] });
  return { learner: learnerStateReply(runtime), created, abandonedPlacementId };
}

export function handleLearnerEnrol(command: LearnerEnrolCommand, context: LearningCommandContext): LearnerEnrolReply {
  return enrol(context, command, false);
}

export function handleLearnerChangeRoute(command: LearnerChangeRouteCommand, context: LearningCommandContext): LearnerEnrolReply {
  return enrol(context, command, true);
}

export async function handleLearnerExport(command: LearnerExportCommand, context: LearningCommandContext): Promise<LearnerExportReply> {
  const { runtime } = context;
  const folderPath = typeof command.folderPath === "string" ? command.folderPath.trim() : "";
  if (folderPath.length === 0 || !path.isAbsolute(folderPath)) throw new LearningCommandError("invalid-request", "Choose a folder to save your data in.");
  const student = runtime.requireStudent();
  const exportedAt = runtime.now();
  // Read before the first await, so an answer recorded meanwhile can't split the export.
  const evidenceLines = runtime.store.listEvidence(student.studentId).map((evidence) => JSON.stringify(evaluationEvidenceRecord(evidence)));
  const profile = {
    formatVersion: 1,
    studentId: student.studentId,
    exam: runtime.exam(student.studentId),
    profileAnswers: runtime.profileAnswers(student.studentId),
    exportedAt: exportedAt.toISOString(),
  };
  const language = languageDataForExport(runtime, student.studentId);
  try {
    const files = await writeLearnerDataExport(runtime.store, folderPath, { studentIds: [student.studentId], exportedAt });
    for (const [fileName, contents] of [
      [learnerExportExtraFileNames.evaluationEvidence, evidenceLines.length > 0 ? `${evidenceLines.join("\n")}\n` : ""],
      [learnerExportExtraFileNames.profile, `${JSON.stringify(profile, null, 2)}\n`],
      [learnerExportExtraFileNames.languageProfile, `${JSON.stringify({ formatVersion: 1, studentId: student.studentId, languageProfile: language.languageProfile }, null, 2)}\n`],
      [learnerExportExtraFileNames.termExposure, `${JSON.stringify({ formatVersion: 1, studentId: student.studentId, ...language.termExposure }, null, 2)}\n`],
    ] as const) {
      const filePath = path.join(folderPath, fileName);
      const temporaryPath = `${filePath}.partial`;
      await fs.writeFile(temporaryPath, contents, "utf8");
      await fs.rename(temporaryPath, filePath);
      files.push(filePath);
    }
    return { folderPath, files, exportedAt: exportedAt.toISOString() };
  } catch (error) {
    throw new LearningCommandError("invalid-request", `Cognify couldn't save your data in that folder: ${(error as Error).message}`);
  }
}

export function handleLearnerErase(command: LearnerEraseCommand, context: LearningCommandContext): LearnerEraseReply {
  const { runtime, emitEvent } = context;
  if (command.confirm !== true) throw new LearningCommandError("not-confirmed", "Erasing needs your confirmation.");
  const erased = runtime.eraseLocalStudent();
  // With nobody enrolled, a language chosen for whoever enrols next goes too.
  if (!erased.erased) eraseLanguageData(runtime, null);
  if (erased.erased) {
    // Open attempts and sessions were the erased student's.
    resetLearningCommandState(runtime);
    emitEvent({ type: "event", event: "learner_updated", reason: "erased", changedSkillIds: [] });
  }
  return erased;
}

/**
 * Saves the explanation language (and, optionally, the English stage), "Move
 * toward English", or a "Not now" to the English stage a session offered
 * (`declineStageSuggestion`; the tutor then counts its sessions from it).
 * With no student yet, the language and the switch are kept for the student
 * who enrols next.
 */
export function handleLearnerSetLanguage(command: LearnerSetLanguageCommand, context: LearningCommandContext): LearnerSetLanguageReply {
  const { runtime, emitEvent } = context;
  const choice = checkedLanguageChoice(command);
  const changedAt = runtime.now().toISOString();
  const student = runtime.localStudent();
  if (student) {
    const profile = profileWithChoice(readLanguageProfile(runtime, student.studentId), choice, { track: protocolTrackFor(student.track), changedAt });
    writeLanguageProfile(runtime, student.studentId, profile);
  } else {
    const current = readLanguageChoiceBeforeEnrolment(runtime);
    const next = choiceBeforeEnrolmentWith(current, choice, changedAt);
    if (next !== current) writeLanguageChoiceBeforeEnrolment(runtime, next);
  }
  emitEvent({ type: "event", event: "learner_updated", reason: "language", changedSkillIds: [] });
  return languageView(runtime, student);
}
