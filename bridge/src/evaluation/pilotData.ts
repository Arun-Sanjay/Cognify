// Reads the pilot's marks sheet: one row per participant per topic, as
// described in docs/evaluation/data-and-analysis.md.
//
//   participant_id,track,topic,condition,period,pre,post,delayed,max_score
//   P01,lateral-entry,partial-fractions,cognify,1,4,11,10,15
//   P01,lateral-entry,integration-by-parts,usual,2,5,9,,15
//
// The crossover (plan §10) gives every participant two rows: one topic with
// Cognify and the other "the usual way", in periods 1 and 2. This module only
// reads and checks the sheet; analyzePilot.ts does the statistics.
//
// Problems are collected, not thrown, so the person entering marks sees every
// mistake in one go, each with its line number. An error stops the analysis;
// a warning is printed with the results.

import { normalizeHeaderName, parseCsv } from "./csvTable.js";

export type PilotCondition = "cognify" | "usual";
export const PILOT_CONDITIONS: readonly PilotCondition[] = ["cognify", "usual"];

export interface PilotScoreRow {
  lineNumber: number;
  /** Pseudonymous code (P01…), never a name: the sheet must not identify anyone. */
  participantId: string;
  track: string;
  topic: string;
  condition: PilotCondition;
  /** 1 for the first block of lessons, 2 for the second. */
  period: 1 | 2;
  preScore: number;
  postScore: number;
  /** The delayed post-test 1–2 weeks later; null when the participant missed it. */
  delayedScore: number | null;
  /** The marks available on this topic's test (parallel forms share one maximum). */
  maximumScore: number;
}

export interface PilotDataProblem {
  /** Null for a problem that spans rows (say, a participant with three rows). */
  lineNumber: number | null;
  message: string;
}

export interface PilotSheet {
  rows: PilotScoreRow[];
  errors: PilotDataProblem[];
  warnings: PilotDataProblem[];
}

const REQUIRED_COLUMNS = ["participant_id", "track", "topic", "condition", "period", "pre", "post", "delayed", "max_score"] as const;
type PilotColumn = (typeof REQUIRED_COLUMNS)[number];

/** Other names people type for a column; matched after `normalizeHeaderName`. */
const COLUMN_ALIASES: Record<string, PilotColumn> = {
  id: "participant_id",
  participant: "participant_id",
  pseudonym: "participant_id",
  student_id: "participant_id",
  pre_test: "pre",
  pre_score: "pre",
  post_test: "post",
  post_score: "post",
  delayed_post: "delayed",
  delayed_score: "delayed",
  max: "max_score",
  maximum: "max_score",
  maximum_score: "max_score",
  out_of: "max_score",
};

export function parsePilotSheet(csvText: string): PilotSheet {
  const table = parseCsv(csvText);
  const errors: PilotDataProblem[] = [];
  const warnings: PilotDataProblem[] = [];

  const columnIndexes = new Map<PilotColumn, number>();
  table.header.forEach((name, index) => {
    const normalized = normalizeHeaderName(name);
    const column = (REQUIRED_COLUMNS as readonly string[]).includes(normalized) ? (normalized as PilotColumn) : COLUMN_ALIASES[normalized];
    if (column && !columnIndexes.has(column)) columnIndexes.set(column, index);
  });
  const missingColumns = REQUIRED_COLUMNS.filter((column) => !columnIndexes.has(column));
  if (missingColumns.length > 0) {
    errors.push({
      lineNumber: 1,
      message: `the header is missing ${missingColumns.join(", ")} (it needs ${REQUIRED_COLUMNS.join(",")}; delayed may be left empty in the rows, but the column must be there)`,
    });
    return { rows: [], errors, warnings };
  }

  const rows: PilotScoreRow[] = [];
  for (const record of table.records) {
    const value = (column: PilotColumn): string => (record.fields[columnIndexes.get(column)!] ?? "").trim();
    const rowErrors: string[] = [];

    const participantId = value("participant_id");
    if (participantId === "") rowErrors.push("participant_id is empty");
    else if (/\s|@/.test(participantId)) {
      rowErrors.push(`participant_id "${participantId}" looks like a name or an email address; use the pseudonymous code (P01, P02…) from the key sheet`);
    }
    const track = value("track");
    if (track === "") rowErrors.push("track is empty");
    const topic = value("topic");
    if (topic === "") rowErrors.push("topic is empty");

    const conditionText = value("condition").toLowerCase();
    const condition = (PILOT_CONDITIONS as readonly string[]).includes(conditionText) ? (conditionText as PilotCondition) : null;
    if (!condition) rowErrors.push(`condition must be "cognify" or "usual", got "${value("condition")}"`);

    const periodText = value("period");
    const period = periodText === "1" ? 1 : periodText === "2" ? 2 : null;
    if (period === null) rowErrors.push(`period must be 1 or 2, got "${periodText}"`);

    const maximumScore = parseMark(value("max_score"));
    if (maximumScore === null || maximumScore <= 0) rowErrors.push(`max_score must be a positive number, got "${value("max_score")}"`);
    const readScore = (column: "pre" | "post" | "delayed", optional: boolean): number | null => {
      const text = value(column);
      if (text === "") {
        if (!optional) rowErrors.push(`${column} is empty`);
        return null;
      }
      const score = parseMark(text);
      if (score === null) {
        rowErrors.push(`${column} must be a number, got "${text}"`);
        return null;
      }
      if (maximumScore !== null && maximumScore > 0 && (score < 0 || score > maximumScore)) {
        rowErrors.push(`${column} ${score} is outside 0…${maximumScore}`);
        return null;
      }
      return score;
    };
    const preScore = readScore("pre", false);
    const postScore = readScore("post", false);
    const delayedScore = readScore("delayed", true);

    if (rowErrors.length > 0) {
      for (const message of rowErrors) errors.push({ lineNumber: record.lineNumber, message });
      continue;
    }
    rows.push({
      lineNumber: record.lineNumber,
      participantId,
      track,
      topic,
      condition: condition!,
      period: period as 1 | 2,
      preScore: preScore!,
      postScore: postScore!,
      delayedScore,
      maximumScore: maximumScore!,
    });
  }
  if (table.records.length === 0) errors.push({ lineNumber: null, message: "the sheet has a header but no rows" });

  checkParticipants(rows, errors, warnings);
  checkTracksAndTopics(rows, warnings);
  return { rows, errors, warnings };
}

/** Marks may be half marks; a decimal comma ("7,5") is accepted, as semicolon-separated sheets write them. */
function parseMark(text: string): number | null {
  const normalized = text.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

function checkParticipants(rows: readonly PilotScoreRow[], errors: PilotDataProblem[], warnings: PilotDataProblem[]): void {
  for (const [participantId, participantRows] of groupBy(rows, (row) => row.participantId)) {
    const lines = participantRows.map((row) => row.lineNumber).join(", ");
    if (participantRows.length > 2) {
      errors.push({ lineNumber: null, message: `${participantId} has ${participantRows.length} rows (lines ${lines}); the crossover has exactly two, one per condition` });
      continue;
    }
    if (participantRows.length === 1) {
      const [onlyRow] = participantRows;
      warnings.push({
        lineNumber: onlyRow.lineNumber,
        message: `${participantId} has only a ${onlyRow.condition} row, so they count in the per-condition summary but not in the paired comparison`,
      });
      continue;
    }
    const [first, second] = participantRows;
    if (first.condition === second.condition) errors.push({ lineNumber: null, message: `${participantId} has two ${first.condition} rows (lines ${lines}); one must be cognify and one usual` });
    if (first.topic === second.topic) errors.push({ lineNumber: null, message: `${participantId} has the same topic twice (lines ${lines}); each condition is a different topic` });
    if (first.period === second.period) errors.push({ lineNumber: null, message: `${participantId} has period ${first.period} twice (lines ${lines}); one row is period 1 and the other period 2` });
    if (first.track !== second.track) errors.push({ lineNumber: null, message: `${participantId} is in two tracks (lines ${lines}): "${first.track}" and "${second.track}"` });
  }
}

function checkTracksAndTopics(rows: readonly PilotScoreRow[], warnings: PilotDataProblem[]): void {
  for (const [track, trackRows] of groupBy(rows, (row) => row.track)) {
    const topics = [...new Set(trackRows.map((row) => row.topic))];
    if (topics.length > 2) {
      warnings.push({ lineNumber: null, message: `track "${track}" has ${topics.length} topics (${topics.join(", ")}); the design pairs two matched topics per track, so check for a typo` });
    }
  }
  for (const [topic, topicRows] of groupBy(rows, (row) => row.topic)) {
    const maximums = [...new Set(topicRows.map((row) => row.maximumScore))];
    if (maximums.length > 1) {
      warnings.push({ lineNumber: null, message: `topic "${topic}" is marked out of different totals (${maximums.join(", ")}); parallel forms should share one maximum` });
    }
  }
}

export function groupBy<Item, Key>(items: readonly Item[], keyOf: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
