// "Download my data" (plan §6.6): everything learner.sqlite holds about one
// student, or every student for the course report, as one JSON file and one
// CSV per table.
//
// The JSON is the complete record (nested values stay nested); the CSVs are
// for spreadsheets and the statistics, one row per record, lists joined with
// "; " and nested values as JSON text. Exports hold pseudonymous IDs only,
// because the database never has names.

import fs from "node:fs/promises";
import path from "node:path";
import type { LearnerStore, StudentRecord } from "./learnerStore.js";

export const learnerExportFormatVersion = 1;

export type LearnerDataExport = {
  formatVersion: typeof learnerExportFormatVersion;
  exportedAt: string;
  schemaVersion: number;
  students: {
    student: StudentRecord;
    placements: ReturnType<LearnerStore["listPlacements"]>;
    sessions: ReturnType<LearnerStore["listSessions"]>;
    evidence: ReturnType<LearnerStore["listEvidence"]>;
    mastery: ReturnType<LearnerStore["listMastery"]>;
    edgeViolations: ReturnType<LearnerStore["listEdgeViolations"]>;
    fsrsCards: ReturnType<LearnerStore["listFsrsCards"]>;
  }[];
};

/** The export as one object. `studentIds` defaults to every student. */
export function buildLearnerDataExport(
  store: LearnerStore,
  { studentIds, exportedAt = new Date() }: { studentIds?: readonly string[]; exportedAt?: Date } = {},
): LearnerDataExport {
  const students = studentIds ? studentIds.map((studentId) => store.requireStudent(studentId)) : store.listStudents();
  return {
    formatVersion: learnerExportFormatVersion,
    exportedAt: exportedAt.toISOString(),
    schemaVersion: store.schemaVersion,
    students: students.map((student) => ({
      student,
      placements: store.listPlacements(student.studentId),
      sessions: store.listSessions(student.studentId),
      evidence: store.listEvidence(student.studentId),
      mastery: store.listMastery(student.studentId),
      edgeViolations: store.listEdgeViolations({ studentId: student.studentId }),
      fsrsCards: store.listFsrsCards(student.studentId),
    })),
  };
}

export const learnerExportFileNames = {
  json: "cognify-learner-data.json",
  students: "students.csv",
  placements: "placements.csv",
  sessions: "sessions.csv",
  evidence: "evidence.csv",
  mastery: "mastery.csv",
  edgeViolations: "edge-violations.csv",
  fsrsCards: "fsrs-cards.csv",
} as const;

/**
 * Writes the JSON and the CSVs into `folderPath` (created if needed) and
 * returns the paths written. Existing files of the same names are replaced.
 */
export async function writeLearnerDataExport(
  store: LearnerStore,
  folderPath: string,
  options: { studentIds?: readonly string[]; exportedAt?: Date } = {},
): Promise<string[]> {
  const dataExport = buildLearnerDataExport(store, options);
  await fs.mkdir(folderPath, { recursive: true });
  const perStudent = <Row extends object>(rows: (entry: LearnerDataExport["students"][number]) => Row[]) =>
    dataExport.students.flatMap((entry) => rows(entry).map((row) => ({ studentId: entry.student.studentId, ...row })));
  const files: [string, string][] = [
    [learnerExportFileNames.json, `${JSON.stringify(dataExport, null, 2)}\n`],
    [learnerExportFileNames.students, recordsToCsv(dataExport.students.map((entry) => entry.student))],
    [learnerExportFileNames.placements, recordsToCsv(perStudent((entry) => entry.placements))],
    [learnerExportFileNames.sessions, recordsToCsv(perStudent((entry) => entry.sessions))],
    [learnerExportFileNames.evidence, recordsToCsv(perStudent((entry) => entry.evidence))],
    [learnerExportFileNames.mastery, recordsToCsv(perStudent((entry) => entry.mastery))],
    [learnerExportFileNames.edgeViolations, recordsToCsv(perStudent((entry) => entry.edgeViolations))],
    [learnerExportFileNames.fsrsCards, recordsToCsv(perStudent((entry) => entry.fsrsCards))],
  ];
  const writtenPaths: string[] = [];
  for (const [fileName, contents] of files) {
    const filePath = path.join(folderPath, fileName);
    // Written beside and renamed, so a half-written export never replaces a whole one.
    const temporaryPath = `${filePath}.partial`;
    await fs.writeFile(temporaryPath, contents, "utf8");
    await fs.rename(temporaryPath, filePath);
    writtenPaths.push(filePath);
  }
  return writtenPaths;
}

/**
 * RFC 4180 CSV with a header row; columns are the union of the records' keys
 * in first-seen order. Empty input gives an empty file.
 */
export function recordsToCsv(records: readonly object[]): string {
  const columns: string[] = [];
  for (const record of records) {
    for (const key of Object.keys(record)) if (!columns.includes(key)) columns.push(key);
  }
  if (columns.length === 0) return "";
  const lines = [columns.map(csvField).join(",")];
  for (const record of records) {
    const values = record as Record<string, unknown>;
    lines.push(columns.map((column) => csvField(csvValue(values[column]))).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

function csvValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value) && value.every((element) => typeof element === "string")) return value.join("; ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
