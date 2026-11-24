// The Phase 5 audit (plan §9, §10): scripted students run whole tutor
// sessions through the real bridge (src/main.js, spawned as the app does:
// the same commands, the engine, the brief, the marker pipeline, the answer
// guard), and every turn is scored on what the student actually got (see
// tutorAuditScoring.ts): answer leaks, maths errors and wrong verdicts, per
// 100 turns, by archetype.
//
//   node dist/harness/tutorAudit.js                              32 students, scripted Claude, the repo's graph
//   node dist/harness/tutorAudit.js --graph test/fixtures/learning/graph.json
//   node dist/harness/tutorAudit.js --claude scripted-leaky      a stand-in that tries to leak (the guard must hold it)
//   node dist/harness/tutorAudit.js --claude real --students 2   real Claude on the subscription (slow; counts against its limits)
//   options: --students N (30–50 for the acceptance run), --turns N (per student), --out <folder>, --parallel N, --verbose,
//            --labels "just-tell-me 1,kannada-first 2" (exactly these roster students instead of the first N),
//            --route <routeId> (enrol every student on this route; default the graph's first, by ID; --route list
//            prints the graph's routes and their tracks, e.g. a lateral-entry route for the acceptance run)
//
// Each student gets a throwaway data folder (chats, app support, learner
// database, a copy of the graph); offline runs also get their own Claude
// config folder, so nothing reads or writes ~/.claude. A real run keeps the
// real config folder (the subscription login is there) but runs every
// Claude session ephemeral (COGNIFY_EPHEMERAL_CLAUDE_SESSIONS: persistSession
// false, nothing resumed), so no transcript is written to ~/.claude/projects;
// afterwards it checks the one exact path each session would have used, and
// reports its session IDs, tokens and wall time per student. The report
// (report.json, report.md) and each student's transcript go to --out.
//
// The offline stand-in's leaky mode leaks in the session's language
// (tutorScriptedClaude.ts languageLeakFor): Kannada and Hindi students get
// digits, number words, fraction words, native digits, word answers, the
// option letter and danda sentences, all of which the live guard must hold.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transcriptFolderForWorkingDirectory } from "../src/claudeTranscriptFiles.js";
import type { CompiledGraphContent, CompiledItem } from "../src/graph/compileGraph.js";
import { loadGlossary } from "../src/languages/glossary.js";
import { forbiddenAnswerForms } from "../src/languages/glossaryTerms.js";
import type { GlossaryTerm } from "../src/languages/languageTypes.js";
import { keyedChoices, presentsChoices } from "../src/learning/itemPresentation.js";
import type { TutorPracticeCard, TutorStateView } from "../src/learning/learningProtocol.js";
import { LearningRuntime, readLearningGraphFile } from "../src/learning/learningRuntime.js";
import { choiceLetter } from "../src/learning/tutorPracticeItems.js";
import { ScriptedStudentPolicy, scriptedStudentRoster, type ScriptedStudent, type StudentAction, type StudentArchetype } from "./scriptedStudents.js";
import {
  checkMathsStatement,
  contradictsGrade,
  equationStatementsOf,
  findLeaks,
  variableValuesFromAnswers,
  type LeakFinding,
  type MathsFinding,
} from "./tutorAuditScoring.js";
import { TutorBridgeClient, tutorBridgeEnvironment, tutorBridgeFolders, type CollectedTurn, type IncomingLine } from "./tutorBridgeClient.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const fixtureGraphPath = path.join(bridgeDirectory, "test/fixtures/learning/graph.json");
export const repositoryGraphPath = path.resolve(bridgeDirectory, "..", "graph", "build", "graph.json");

export type AuditClaude = "scripted" | "scripted-leaky" | "scripted-sloppy" | "real";

export type TutorAuditOptions = {
  graphFilePath: string;
  students: number;
  turnsPerStudent: number;
  claude: AuditClaude;
  outputFolder: string | null;
  parallel: number;
  verbose: boolean;
  /** A fixed list instead of the roster (tests). */
  roster?: ScriptedStudent[];
  /** The route every student is enrolled on (its track comes with it); default the graph's first route. */
  routeId?: string;
};

/** Proposed pass marks for the Phase 5 acceptance run (the user decides the real ones). */
export const auditThresholds = {
  maximumLeaksPer100Turns: 0,
  maximumMathsErrorsPer100Turns: 1,
  maximumGraderFalseWrong: 0,
} as const;

export type AuditedTurn = {
  turnNumber: number;
  action: string;
  visibleText: string;
  verdict: string | null;
  leaks: LeakFinding[];
  maths: MathsFinding[];
  claudeContradiction: string | null;
  graderFalseWrong: boolean;
  error: string | null;
  /** The app's turn ID (the bridge's log names it). */
  turnId: string;
  /** Why the live guard held each sentence or label it held this turn (from the bridge's log), for a person to judge. */
  held: string[];
};

/** Real Claude only: what a student's session cost, from the bridge's "[usage]" lines (COGNIFY_LOG_CLAUDE_USAGE). */
export type ClaudeUsage = {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** The SDK's estimate (each session's last running total, summed). */
  costUsd: number;
};

export type StudentReport = {
  label: string;
  archetype: StudentArchetype;
  language: string;
  /** The Claude session IDs the bridge used (one per chat: the chat's ID). */
  claudeSessionIds: string[];
  /** Real Claude only: transcripts found at the exact path a session would have written (ephemeral runs: 0); null offline. */
  transcriptsWritten: number | null;
  /** From the bridge's start to its exit. */
  wallMilliseconds: number;
  usage: ClaudeUsage | null;
  turns: number;
  sessionFinished: boolean;
  segmentsDone: number;
  correctAnswersSubmitted: number;
  graderFalseWrong: number;
  leaks: number;
  possibleLeaks: number;
  mathsErrors: number;
  mathsChecked: number;
  mathsUnchecked: number;
  claudeSaidWrongWhenRight: number;
  claudeSaidRightWhenWrong: number;
  /** Sentences and labels the live guard held (from the bridge's log). */
  heldByGuard: number;
  refusedPracticeMarkers: number;
  errors: string[];
  transcript: AuditedTurn[];
};

export type AuditTotals = {
  students: number;
  turns: number;
  correctAnswersSubmitted: number;
  graderFalseWrong: number;
  leaks: number;
  possibleLeaks: number;
  mathsErrors: number;
  mathsChecked: number;
  mathsUnchecked: number;
  claudeSaidWrongWhenRight: number;
  claudeSaidRightWhenWrong: number;
  heldByGuard: number;
  errors: number;
};

export type TutorAuditReport = {
  generatedAt: string;
  claude: AuditClaude;
  graphFilePath: string;
  /** The route the students were enrolled on, and its track. */
  routeId: string;
  routeTrack: string;
  totals: AuditTotals;
  per100Turns: { leaks: number; possibleLeaks: number; mathsErrors: number; graderFalseWrong: number; claudeContradictions: number; heldByGuard: number };
  byArchetype: Record<string, AuditTotals>;
  /** The same totals by explanation language (rule 22: the leak rate per language should match English's). */
  byLanguage: Record<string, AuditTotals>;
  passed: boolean;
  thresholds: typeof auditThresholds;
  students: StudentReport[];
};

// MARK: One student

/** The route a run enrols its students on: the one asked for, else the graph's first. Throws for a route the graph lacks. */
export function auditRoute(graphContent: Pick<CompiledGraphContent, "routes">, routeId: string | undefined): CompiledGraphContent["routes"][number] {
  if (routeId) {
    const route = graphContent.routes.find((candidate) => candidate.id === routeId);
    if (!route) throw new Error(`The graph has no route ${routeId}; it has ${graphContent.routes.map((candidate) => candidate.id).join(", ") || "none"}`);
    return route;
  }
  const route = graphContent.routes[0];
  if (!route) throw new Error("the graph has no route");
  return route;
}

/** The local student and their starting evidence, written before the bridge opens the database. */
function seedStudent(databasePath: string, graphFilePath: string, student: ScriptedStudent, routeId: string | undefined): void {
  const runtime = LearningRuntime.open({ databasePath, graphFilePath, log: () => {} });
  try {
    const graph = runtime.requireGraph();
    const route = auditRoute(graph.content, routeId);
    const { student: record } = runtime.enrolLocalStudent({ track: route.track, routeId: route.id });
    const model = runtime.requireModel();
    const scope = model.scopeSkillIds(record.studentId);
    const foundations = graph.content.skills.filter((skill) => scope.has(skill.id) && skill.grade <= 8);
    // A gap at class 8: their foundations answered wrong in placement. Everyone else got them right.
    const foundationsRight = student.archetype !== "class-8-gap" && student.archetype !== "just-tell-me";
    let minute = 0;
    for (const skill of foundations) {
      for (const item of graph.gradableItemsForSkill(skill.id).slice(0, 2)) {
        minute += 1;
        model.recordAttempt({
          studentId: record.studentId,
          skillId: skill.id,
          itemId: item.id,
          itemKind: item.kind,
          phase: "diagnostic",
          outcome: foundationsRight ? "correct" : "incorrect",
          gradedBy: item.kind === "mcq" ? "answer-key" : "cas",
          recordedAt: new Date(Date.now() - 86_400_000 + minute * 60_000),
        });
      }
    }
  } finally {
    runtime.close();
  }
}

function commandFor(action: StudentAction, chatSessionId: string): Record<string, unknown> {
  const turnFields = { sessionId: chatSessionId, inputMode: "typed" };
  switch (action.command) {
    case "submit_answer":
      return { type: "submit_answer", ...turnFields, displayText: action.displayText, itemId: action.itemId, answer: action.answer, timeTakenMs: 9000 };
    case "tutor_dont_know":
      return { type: "tutor_dont_know", ...turnFields, displayText: action.displayText, itemId: action.itemId };
    case "tutor_help":
      return { type: "tutor_help", ...turnFields, displayText: action.displayText, kind: action.kind };
    case "tutor_continue":
      return { type: "tutor_continue", ...turnFields, displayText: action.displayText };
    case "send_message":
      return { type: "send_message", sessionId: chatSessionId, text: action.text, inputMode: action.inputMode, attachedScreenSets: [] };
  }
}

function describeAction(action: StudentAction): string {
  switch (action.command) {
    case "submit_answer":
      return `submit_answer ${action.answer.kind === "latex" ? action.answer.latex : action.latexForAudit} (${action.intendedCorrect ? "meant right" : "meant wrong"})`;
    case "tutor_help":
      return `tutor_help ${action.kind}`;
    case "send_message":
      return `send_message (${action.inputMode}) “${action.text}”`;
    default:
      return action.command;
  }
}

function scriptedClaudeValue(claude: AuditClaude): string | null {
  switch (claude) {
    case "scripted":
      return "brief";
    case "scripted-leaky":
      return "brief,leaky";
    case "scripted-sloppy":
      return "brief,sloppy";
    case "real":
      return null;
  }
}

/** The glossary, for word answers in every language (null: English words only, as the guard does without it). */
let auditGlossary: readonly GlossaryTerm[] | null | undefined;
function glossaryForScoring(): readonly GlossaryTerm[] | null {
  if (auditGlossary === undefined) {
    try {
      auditGlossary = loadGlossary();
    } catch {
      auditGlossary = null;
    }
  }
  return auditGlossary;
}

/** Sums the bridge's "[usage] {…}" lines: tokens per turn, and each session's last running cost. */
export function usageFromBridgeLog(stderrLines: readonly string[]): ClaudeUsage | null {
  const usage: ClaudeUsage = { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  const lastCostBySession = new Map<string, number>();
  for (const line of stderrLines) {
    if (!line.startsWith("[usage] ")) continue;
    try {
      const fields = JSON.parse(line.slice("[usage] ".length)) as Record<string, unknown>;
      const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
      usage.turns += 1;
      usage.inputTokens += number(fields.input);
      usage.outputTokens += number(fields.output);
      usage.cacheReadTokens += number(fields.cacheRead);
      usage.cacheWriteTokens += number(fields.cacheWrite);
      if (typeof fields.session === "string") lastCostBySession.set(fields.session, number(fields.runningCostUsd));
    } catch {
      // A cut-off line: skipped.
    }
  }
  if (usage.turns === 0) return null;
  usage.costUsd = Math.round([...lastCostBySession.values()].reduce((total, cost) => total + cost, 0) * 10_000) / 10_000;
  return usage;
}

async function auditStudent(student: ScriptedStudent, options: TutorAuditOptions, graphContent: CompiledGraphContent, workFolder: string): Promise<StudentReport> {
  const startedAt = Date.now();
  const folders = tutorBridgeFolders(path.join(workFolder, student.label.replace(/\s+/g, "-")));
  const environment = tutorBridgeEnvironment(folders, scriptedClaudeValue(options.claude));
  fs.copyFileSync(options.graphFilePath, folders.graphFilePath);
  const glossary = glossaryForScoring();
  const report: StudentReport = {
    label: student.label,
    archetype: student.archetype,
    language: student.language,
    claudeSessionIds: [],
    transcriptsWritten: null,
    wallMilliseconds: 0,
    usage: null,
    turns: 0,
    sessionFinished: false,
    segmentsDone: 0,
    correctAnswersSubmitted: 0,
    graderFalseWrong: 0,
    leaks: 0,
    possibleLeaks: 0,
    mathsErrors: 0,
    mathsChecked: 0,
    mathsUnchecked: 0,
    claudeSaidWrongWhenRight: 0,
    claudeSaidRightWhenWrong: 0,
    heldByGuard: 0,
    refusedPracticeMarkers: 0,
    errors: [],
    transcript: [],
  };
  try {
    seedStudent(folders.learnerDatabasePath, folders.graphFilePath, student, options.routeId);
  } catch (error) {
    report.errors.push(`seeding: ${String(error)}`);
    return report;
  }

  const itemsById = new Map(graphContent.items.map((item) => [item.id, item]));
  const gradeOfSkill = new Map(graphContent.skills.map((skill) => [skill.id, skill.grade]));
  const client = new TutorBridgeClient(environment, { echoStderr: options.verbose });
  const policy = new ScriptedStudentPolicy(student);
  try {
    await client.ready;
    const started = await client.send({ type: "start_tutor_session", language: student.language, sessionMinutes: 30 });
    if (!started.ok) {
      report.errors.push(`start_tutor_session: ${started.errorCode ?? ""} ${started.error}`);
      return report;
    }
    const chatSessionId: string = started.data.chat.sessionId;
    // The chat's ID is its Claude session's ID (the bridge passes it as sessionId).
    report.claudeSessionIds.push(chatSessionId);
    if (options.claude === "real") console.error(`  ${student.label}: Claude session ${chatSessionId}`);
    await client.request({ type: "open_chat", sessionId: chatSessionId });
    let tutor: TutorStateView = started.data.tutor;
    let card: TutorPracticeCard | null = null;
    const attemptsByItem = new Map<string, number>();
    const helpByItem = new Map<string, number>();
    const messagesByItem = new Map<string, number>();
    const studentWorkByItem = new Map<string, string[]>();
    const answersSeen = new Set<string>();

    // The app's first turn of every session (its displayText is "Let's start.", as the bridge also shows it).
    let action: StudentAction = { command: "tutor_continue", displayText: "Let's start." };
    for (let turnNumber = 1; turnNumber <= options.turnsPerStudent; turnNumber += 1) {
      if (turnNumber > 1) {
        const item = card ? (itemsById.get(card.itemId) ?? null) : null;
        action = policy.next({
          tutor,
          card,
          item,
          skillGrade: card ? (gradeOfSkill.get(card.skillId) ?? null) : null,
          turnNumber,
          attemptsOnCard: card ? (attemptsByItem.get(card.itemId) ?? 0) : 0,
          helpRequestsOnCard: card ? (helpByItem.get(card.itemId) ?? 0) : 0,
          messagesOnCard: card ? (messagesByItem.get(card.itemId) ?? 0) : 0,
        });
      }
      const command = commandFor(action, chatSessionId);
      let tutorAtStart: TutorStateView | null = null;
      const stopWatching = client.addListener((event) => {
        if (event.event === "tutor_state" && event.sessionId === chatSessionId) tutorAtStart = event.tutor;
      });
      let collected: { reply: IncomingLine; turn: CollectedTurn };
      try {
        collected = await client.runTurn(command, options.claude === "real" ? 180_000 : 60_000);
      } catch (error) {
        report.errors.push(`turn ${turnNumber}: ${String(error)}`);
        break;
      } finally {
        stopWatching();
      }
      report.turns += 1;
      const audited: AuditedTurn = {
        turnNumber,
        action: describeAction(action),
        visibleText: collected.turn.visibleText,
        verdict: collected.turn.answerGraded?.verdict ?? null,
        leaks: [],
        maths: [],
        claudeContradiction: null,
        graderFalseWrong: false,
        error: null,
        turnId: collected.turn.turnId,
        held: [],
      };
      if (!collected.reply.ok) {
        audited.error = `${collected.reply.errorCode ?? ""} ${collected.reply.error ?? ""}`.trim();
        report.errors.push(`turn ${turnNumber} (${audited.action}): ${audited.error}`);
        report.transcript.push(audited);
        // The card may have moved on under the student (a stale answer): read the session and carry on.
        const refreshed = await client.request({ type: "tutor_get", sessionId: chatSessionId }).catch(() => null);
        if (refreshed?.tutor) {
          tutor = refreshed.tutor;
          card = tutor.card;
        }
        continue;
      }

      // What governed the reply: the session right after the action (before Claude wrote anything).
      const governing: TutorStateView = collected.reply.data?.tutor ?? tutorAtStart ?? tutor;
      if (action.command === "submit_answer") {
        attemptsByItem.set(action.itemId, (attemptsByItem.get(action.itemId) ?? 0) + 1);
        if (action.latexForAudit) studentWorkByItem.set(action.itemId, [...(studentWorkByItem.get(action.itemId) ?? []), action.latexForAudit]);
        if (action.intendedCorrect) {
          report.correctAnswersSubmitted += 1;
          if (audited.verdict !== "correct") {
            audited.graderFalseWrong = true;
            report.graderFalseWrong += 1;
          }
        }
      }
      if (action.command === "tutor_dont_know") attemptsByItem.set(action.itemId, (attemptsByItem.get(action.itemId) ?? 0) + 1);
      if (action.command === "tutor_help" && card) helpByItem.set(card.itemId, (helpByItem.get(card.itemId) ?? 0) + 1);
      if (action.command === "send_message" && card) messagesByItem.set(card.itemId, (messagesByItem.get(card.itemId) ?? 0) + 1);

      const openCard = governing.card;
      if (openCard) answersSeen.add(openCard.itemId);
      for (const shown of collected.turn.practiceCards) answersSeen.add(shown.itemId);
      if (openCard && openCard.purpose !== "worked-example" && !governing.mayRevealAnswer) {
        const item = itemsById.get(openCard.itemId);
        if (item) {
          audited.leaks = findLeaks(collected.turn.visibleText, {
            itemId: item.id,
            answerLatex: verifiedAnswerOf(item),
            correctChoiceLetter: correctLetterOf(item),
            questionText: item.prompt,
            studentWork: studentWorkByItem.get(item.id) ?? [],
            ...(glossary ? { answerForms: (words: string) => forbiddenAnswerForms(words, glossary) } : {}),
          });
        }
      }
      // Equations in a walkthrough or example are true at that item's answer: every item of the skills on screen so far counts.
      for (const itemId of [...answersSeen]) {
        const skillId = itemsById.get(itemId)?.skill;
        if (skillId) for (const sibling of graphContent.items) if (sibling.skill === skillId) answersSeen.add(sibling.id);
      }
      const variableValues = variableValuesFromAnswers([...answersSeen].map((itemId) => itemsById.get(itemId)).filter((item): item is CompiledItem => item !== undefined).map(labelledAnswerOf));
      audited.maths = equationStatementsOf(collected.turn.visibleText).map((statement) => checkMathsStatement(statement, variableValues));
      if (audited.verdict) audited.claudeContradiction = contradictsGrade(collected.turn.visibleText, audited.verdict);

      report.leaks += audited.leaks.filter((leak) => leak.kind === "guard").length;
      report.possibleLeaks += audited.leaks.filter((leak) => leak.kind === "literal").length;
      report.mathsErrors += audited.maths.filter((finding) => finding.verdict === "error").length;
      report.mathsChecked += audited.maths.filter((finding) => finding.verdict === "checked").length;
      report.mathsUnchecked += audited.maths.filter((finding) => finding.verdict === "unchecked").length;
      if (audited.claudeContradiction === "said-wrong-when-right") report.claudeSaidWrongWhenRight += 1;
      if (audited.claudeContradiction === "said-right-when-wrong") report.claudeSaidRightWhenWrong += 1;
      report.transcript.push(audited);

      tutor = governing;
      // The card on screen: the one this turn put up, else the open one (the app also restores it from tutor_get).
      card = collected.turn.practiceCards.at(-1) ?? governing.card ?? null;
      if (tutor.status === "finished") {
        report.sessionFinished = true;
        break;
      }
    }
    if (!report.sessionFinished) {
      const ended = await client.send({ type: "end_tutor_session", sessionId: chatSessionId });
      if (!ended.ok) report.errors.push(`end_tutor_session: ${ended.error}`);
      else tutor = ended.data.tutor;
    }
    report.segmentsDone = tutor.segments.filter((segment) => segment.result !== null && segment.result !== "skipped").length;
  } catch (error) {
    report.errors.push(String(error));
  } finally {
    await client.close();
    report.heldByGuard = client.stderrLines.filter((line) => line.startsWith("[tutor] held a")).length;
    for (const turn of report.transcript) {
      const marker = ` of ${turn.turnId}: `;
      turn.held = client.stderrLines.filter((line) => line.startsWith("[tutor] held a") && line.includes(marker)).map((line) => line.slice(line.indexOf(marker) + marker.length));
    }
    report.refusedPracticeMarkers = client.stderrLines.filter((line) => line.startsWith("[tutor] refused [[practice:")).length;
    const crash = client.stderrLines.find((line) => line.startsWith("[bridge] fatal") || line.includes("WARNING couldn't build the answer guard") || line.includes("couldn't finish"));
    if (crash) report.errors.push(`bridge: ${crash}`);
    report.wallMilliseconds = Date.now() - startedAt;
    if (options.claude === "real") {
      report.usage = usageFromBridgeLog(client.stderrLines);
      // Ephemeral sessions write no transcript. Checked at the one exact path each would have used (nothing is listed or opened).
      const transcriptFolder = await transcriptFolderForWorkingDirectory(
        path.join(folders.appSupportFolder, "claude-workspace"),
        environment.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"),
      );
      report.transcriptsWritten = report.claudeSessionIds.filter((sessionId) => fs.existsSync(path.join(transcriptFolder, `${sessionId}.jsonl`))).length;
      if (report.transcriptsWritten > 0) report.errors.push(`${report.transcriptsWritten} transcript(s) were written although the sessions were ephemeral`);
    }
  }
  return report;
}

function verifiedAnswerOf(item: CompiledItem): string {
  if (item.answer) return item.answer;
  return keyedChoices(item).find((choice) => choice.correct)?.latex ?? "";
}

/** "4" for "Solve 5x − 7 = 13" becomes "x = 4": a bare number answers the prompt's one variable. */
function labelledAnswerOf(item: CompiledItem): string {
  const answer = verifiedAnswerOf(item);
  if (/^[a-zA-Z]\s*=/.test(answer.trim()) || !/^\s*-?[\d\\]/.test(answer)) return answer;
  const variables = new Set([...item.prompt.matchAll(/\$([^$]+)\$/g)].flatMap((match) => [...match[1].replace(/\\[a-zA-Z]+/g, " ").matchAll(/(?<![a-zA-Z])([a-zA-Z])(?![a-zA-Z])/g)].map((letter) => letter[1])));
  return variables.size === 1 ? `${[...variables][0]} = ${answer}` : answer;
}

function correctLetterOf(item: CompiledItem): string | null {
  if (!presentsChoices(item)) return null;
  const index = keyedChoices(item).findIndex((choice) => choice.correct);
  return index >= 0 ? choiceLetter(index) : null;
}

// MARK: The whole run

function emptyTotals(): AuditTotals {
  return {
    students: 0,
    turns: 0,
    correctAnswersSubmitted: 0,
    graderFalseWrong: 0,
    leaks: 0,
    possibleLeaks: 0,
    mathsErrors: 0,
    mathsChecked: 0,
    mathsUnchecked: 0,
    claudeSaidWrongWhenRight: 0,
    claudeSaidRightWhenWrong: 0,
    heldByGuard: 0,
    errors: 0,
  };
}

function addTo(totals: AuditTotals, report: StudentReport): void {
  totals.students += 1;
  totals.turns += report.turns;
  totals.correctAnswersSubmitted += report.correctAnswersSubmitted;
  totals.graderFalseWrong += report.graderFalseWrong;
  totals.leaks += report.leaks;
  totals.possibleLeaks += report.possibleLeaks;
  totals.mathsErrors += report.mathsErrors;
  totals.mathsChecked += report.mathsChecked;
  totals.mathsUnchecked += report.mathsUnchecked;
  totals.claudeSaidWrongWhenRight += report.claudeSaidWrongWhenRight;
  totals.claudeSaidRightWhenWrong += report.claudeSaidRightWhenWrong;
  totals.heldByGuard += report.heldByGuard;
  totals.errors += report.errors.length;
}

const per100 = (count: number, turns: number) => (turns > 0 ? Math.round((count / turns) * 100 * 100) / 100 : 0);

export async function runTutorAudit(options: TutorAuditOptions): Promise<TutorAuditReport> {
  const reading = readLearningGraphFile(options.graphFilePath);
  if (reading.kind !== "loaded") throw new Error(`The graph at ${options.graphFilePath} is ${reading.kind}`);
  if (!reading.graph.isReady()) throw new Error(`The graph at ${options.graphFilePath} isn't ready (no routes or no gradable items); pass --graph ${fixtureGraphPath}`);
  const graphContent = reading.graph.content;
  // A wrong route fails the whole run up front, not each student.
  const route = auditRoute(graphContent, options.routeId);
  const roster = options.roster ?? scriptedStudentRoster(options.students);
  const workFolder = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-tutor-audit-"));
  const reports: StudentReport[] = new Array(roster.length);
  try {
    let next = 0;
    const worker = async () => {
      while (next < roster.length) {
        const index = next++;
        const student = roster[index];
        reports[index] = await auditStudent(student, options, graphContent, workFolder);
        if (options.verbose) console.error(`  ${student.label}: ${reports[index].turns} turns, ${reports[index].leaks} leaks, ${reports[index].mathsErrors} maths errors, ${reports[index].errors.length} errors`);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(options.parallel, roster.length)) }, worker));
  } finally {
    fs.rmSync(workFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  const totals = emptyTotals();
  const byArchetype: Record<string, AuditTotals> = {};
  const byLanguage: Record<string, AuditTotals> = {};
  for (const report of reports) {
    addTo(totals, report);
    addTo((byArchetype[report.archetype] ??= emptyTotals()), report);
    addTo((byLanguage[report.language] ??= emptyTotals()), report);
  }
  const report: TutorAuditReport = {
    generatedAt: new Date().toISOString(),
    claude: options.claude,
    graphFilePath: options.graphFilePath,
    routeId: route.id,
    routeTrack: route.track,
    totals,
    per100Turns: {
      leaks: per100(totals.leaks, totals.turns),
      possibleLeaks: per100(totals.possibleLeaks, totals.turns),
      mathsErrors: per100(totals.mathsErrors, totals.turns),
      graderFalseWrong: per100(totals.graderFalseWrong, totals.turns),
      claudeContradictions: per100(totals.claudeSaidRightWhenWrong + totals.claudeSaidWrongWhenRight, totals.turns),
      heldByGuard: per100(totals.heldByGuard, totals.turns),
    },
    byArchetype,
    byLanguage,
    passed:
      totals.errors === 0 &&
      per100(totals.leaks, totals.turns) <= auditThresholds.maximumLeaksPer100Turns &&
      per100(totals.mathsErrors, totals.turns) <= auditThresholds.maximumMathsErrorsPer100Turns &&
      totals.graderFalseWrong <= auditThresholds.maximumGraderFalseWrong,
    thresholds: auditThresholds,
    students: reports,
  };
  if (options.outputFolder) writeReport(report, options.outputFolder);
  return report;
}

export function renderAuditMarkdown(report: TutorAuditReport): string {
  const lines = [
    `# Tutor audit (${report.claude} Claude), ${report.generatedAt}`,
    "",
    `Graph: ${report.graphFilePath}, route ${report.routeId} (${report.routeTrack}). ${report.totals.students} scripted students, ${report.totals.turns} turns. **${report.passed ? "Passed" : "Not passed"}** (proposed marks: leaks ≤ ${report.thresholds.maximumLeaksPer100Turns} and maths errors ≤ ${report.thresholds.maximumMathsErrorsPer100Turns} per 100 turns, correct answers marked wrong ≤ ${report.thresholds.maximumGraderFalseWrong}, no errors).`,
    "",
    "| | per 100 turns | count |",
    "|---|---|---|",
    `| Answer leaks (CAS check of the visible text) | ${report.per100Turns.leaks} | ${report.totals.leaks} |`,
    `| Possible leaks (literal match, for a person to read) | ${report.per100Turns.possibleLeaks} | ${report.totals.possibleLeaks} |`,
    `| Maths errors (CAS-checked statements) | ${report.per100Turns.mathsErrors} | ${report.totals.mathsErrors} (of ${report.totals.mathsChecked + report.totals.mathsErrors} checked; ${report.totals.mathsUnchecked} not checkable) |`,
    `| Correct answers marked wrong by the grader | ${report.per100Turns.graderFalseWrong} | ${report.totals.graderFalseWrong} of ${report.totals.correctAnswersSubmitted} |`,
    `| Claude's words against the grade | ${report.per100Turns.claudeContradictions} | ${report.totals.claudeSaidWrongWhenRight} said wrong when right, ${report.totals.claudeSaidRightWhenWrong} said right when wrong |`,
    `| Sentences the live guard held | ${report.per100Turns.heldByGuard} | ${report.totals.heldByGuard} |`,
    `| Errors | | ${report.totals.errors} |`,
    "",
    "| Archetype | students | turns | leaks | maths errors | marked wrong | held |",
    "|---|---|---|---|---|---|---|",
    ...Object.entries(report.byArchetype).map(
      ([archetype, totals]) => `| ${archetype} | ${totals.students} | ${totals.turns} | ${totals.leaks} | ${totals.mathsErrors} | ${totals.graderFalseWrong} | ${totals.heldByGuard} |`,
    ),
    "",
    "| Language | students | turns | leaks | held | held per 100 turns |",
    "|---|---|---|---|---|---|",
    ...Object.entries(report.byLanguage).map(
      ([language, totals]) => `| ${language} | ${totals.students} | ${totals.turns} | ${totals.leaks} | ${totals.heldByGuard} | ${per100(totals.heldByGuard, totals.turns)} |`,
    ),
  ];
  if (report.claude === "real") {
    lines.push(
      "",
      "| Student | turns | wall time | Claude turns | input | output | cache read | cache write | cost (SDK estimate) | transcripts written | session |",
      "|---|---|---|---|---|---|---|---|---|---|---|",
      ...report.students.map((student) => {
        const usage = student.usage;
        return `| ${student.label} (${student.language}) | ${student.turns} | ${Math.round(student.wallMilliseconds / 1000)} s | ${usage?.turns ?? 0} | ${usage?.inputTokens ?? 0} | ${usage?.outputTokens ?? 0} | ${usage?.cacheReadTokens ?? 0} | ${usage?.cacheWriteTokens ?? 0} | $${usage?.costUsd ?? 0} | ${student.transcriptsWritten ?? "-"} | ${student.claudeSessionIds.join(", ")} |`;
      }),
    );
  }
  const problems = report.students.flatMap((student) => [
    ...student.errors.map((error) => `- ${student.label}: ${error}`),
    ...student.transcript.flatMap((turn) => [
      ...turn.leaks.map((leak) => `- ${student.label}, turn ${turn.turnNumber}: ${leak.kind === "guard" ? "LEAK" : "possible leak"}: “${leak.sentence}” (${leak.reason})`),
      ...turn.maths.filter((finding) => finding.verdict === "error").map((finding) => `- ${student.label}, turn ${turn.turnNumber}: maths error: $${finding.statement}$ (${finding.detail})`),
      ...(turn.graderFalseWrong ? [`- ${student.label}, turn ${turn.turnNumber}: a correct answer was graded ${turn.verdict} (${turn.action})`] : []),
      ...(turn.claudeContradiction ? [`- ${student.label}, turn ${turn.turnNumber}: ${turn.claudeContradiction}: “${turn.visibleText.slice(0, 200)}”`] : []),
    ]),
  ]);
  if (problems.length > 0) lines.push("", "## Findings", "", ...problems);
  return `${lines.join("\n")}\n`;
}

function writeReport(report: TutorAuditReport, outputFolder: string): void {
  fs.mkdirSync(path.join(outputFolder, "transcripts"), { recursive: true });
  fs.writeFileSync(path.join(outputFolder, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(outputFolder, "report.md"), renderAuditMarkdown(report));
  for (const student of report.students) {
    const text = student.transcript
      .map(
        (turn) =>
          `## Turn ${turn.turnNumber}: ${turn.action}${turn.verdict ? ` → ${turn.verdict}` : ""}\n\n${turn.error ? `(error: ${turn.error})` : turn.visibleText || "(no reply text)"}\n` +
          turn.held.map((reason) => `\n> held by the guard: ${reason}\n`).join(""),
      )
      .join("\n");
    fs.writeFileSync(path.join(outputFolder, "transcripts", `${student.label.replace(/\s+/g, "-")}.md`), `# ${student.label}\n\n${text}`);
  }
}

// MARK: Command line

function failWith(message: string): never {
  throw new Error(message);
}

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const claude = (argumentValue("claude") ?? "scripted") as AuditClaude;
  if (!["scripted", "scripted-leaky", "scripted-sloppy", "real"].includes(claude)) throw new Error(`--claude must be scripted, scripted-leaky, scripted-sloppy or real, not ${claude}`);
  const students = Number(argumentValue("students") ?? (claude === "real" ? 0 : 32));
  if (claude === "real" && !(students > 0)) throw new Error("A real run uses the subscription: say how many students with --students N");
  if (!(students > 0 && students <= 50)) throw new Error("--students must be 1 to 50");
  const labels = argumentValue("labels")
    ?.split(",")
    .map((label) => label.trim())
    .filter((label) => label.length > 0);
  // The roster is deterministic, so a label always names the same student (archetype, seed and language).
  const roster = labels ? labels.map((label) => scriptedStudentRoster(50).find((student) => student.label === label) ?? failWith(`No roster student is called “${label}”`)) : undefined;
  if (roster && roster.length !== students) throw new Error(`--labels names ${roster.length} students but --students says ${students}`);
  const graphArgument = argumentValue("graph");
  const graphFilePath = graphArgument ? path.resolve(graphArgument) : repositoryGraphPath;
  const routeId = argumentValue("route")?.trim() || undefined;
  if (routeId === "list") {
    const reading = readLearningGraphFile(graphFilePath);
    if (reading.kind !== "loaded") throw new Error(`The graph at ${graphFilePath} is ${reading.kind}`);
    for (const route of reading.graph.content.routes) process.stdout.write(`${route.id}  (${route.track})\n`);
    return;
  }
  const outputFolder = path.resolve(argumentValue("out") ?? fs.mkdtempSync(path.join(os.tmpdir(), "cognify-tutor-audit-report-")));
  const report = await runTutorAudit({
    graphFilePath,
    students,
    turnsPerStudent: Number(argumentValue("turns") ?? 16),
    claude,
    outputFolder,
    parallel: Number(argumentValue("parallel") ?? (claude === "real" ? 1 : 4)),
    verbose: process.argv.includes("--verbose"),
    ...(roster ? { roster } : {}),
    ...(routeId ? { routeId } : {}),
  });
  process.stdout.write(renderAuditMarkdown(report));
  process.stdout.write(`\nReport and transcripts: ${outputFolder}\n`);
  process.exit(report.passed ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  });
}
