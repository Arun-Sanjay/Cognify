// Offline checks of learner.sqlite: migrations on a fresh and an existing
// file, the append-only evidence log, reads while writing (WAL), erasure,
// and "Download my data". Temp files only.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { buildLearnerDataExport, learnerExportFileNames, recordsToCsv, writeLearnerDataExport } from "../src/learner/learnerExport.js";
import { LearnerModel } from "../src/learner/learnerModel.js";
import {
  LearnerDatabaseTooNewError,
  learnerSchemaMigrations,
  migrateLearnerDatabase,
  type LearnerSchemaMigration,
} from "../src/learner/learnerSchema.js";
import { LearnerStore, makePseudonymousStudentId, type NewEvidenceRecord } from "../src/learner/learnerStore.js";
import { lateralEntryGraph, lateralEntryRouteId, steppingClock, temporaryDatabasePath } from "./learnerTestFixtures.js";

function newEvidence(studentId: string, extra: Partial<NewEvidenceRecord> = {}): NewEvidenceRecord {
  return {
    studentId,
    recordedAt: "2026-11-13T09:00:00.000Z",
    skillId: "ALG.EXPR",
    itemId: "ALG.EXPR.q1",
    itemKind: "numeric",
    guessOverride: null,
    slipOverride: null,
    phase: "diagnostic",
    outcome: "correct",
    gradedCorrectness: 1,
    gradedBy: "cas",
    firstErrorStep: null,
    misconceptionIds: [],
    hintsUsed: 0,
    timeTakenMs: 12_000,
    afterInstruction: false,
    pPredBefore: 0.5,
    sessionId: null,
    ...extra,
  };
}

const tableNames = (databasePath: string) => {
  const raw = new DatabaseSync(databasePath, { readOnly: true });
  const names = (raw.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
  raw.close();
  return names;
};

test("a fresh file gets the whole schema, in WAL mode, at version 1", () => {
  const databasePath = temporaryDatabasePath();
  const store = new LearnerStore(databasePath, { now: steppingClock() });
  assert.deepEqual(store.migrationReport, { fromVersion: 0, toVersion: 1, appliedVersions: [1] });
  assert.equal(store.schemaVersion, 1);
  assert.equal(store.journalMode, "wal");
  store.close();
  assert.deepEqual(
    tableNames(databasePath).filter((name) => name !== "sqlite_sequence"),
    ["edge_violations", "evidence", "evidence_erasures", "fsrs_cards", "mastery", "mastery_builds", "placements", "schema_migrations", "sessions", "students"],
  );
});

test("the database's folder is created if it doesn't exist yet", () => {
  const databasePath = path.join(path.dirname(temporaryDatabasePath()), "Application Support", "Cognify", "learner.sqlite");
  new LearnerStore(databasePath).close();
  assert.ok(fs.existsSync(databasePath));
});

test("reopening an existing file applies nothing and keeps its data", () => {
  const databasePath = temporaryDatabasePath();
  const first = new LearnerStore(databasePath, { now: steppingClock() });
  const student = first.createStudent({ studentId: "RV-07", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  first.appendEvidence(newEvidence(student.studentId));
  first.close();
  const reopened = new LearnerStore(databasePath);
  assert.deepEqual(reopened.migrationReport, { fromVersion: 1, toVersion: 1, appliedVersions: [] });
  assert.deepEqual(reopened.getStudent("RV-07"), student);
  assert.equal(reopened.listEvidence("RV-07").length, 1);
  reopened.close();
});

test("a later migration runs once on an existing file, keeping the data", () => {
  const databasePath = temporaryDatabasePath();
  const first = new LearnerStore(databasePath);
  first.createStudent({ studentId: "RV-08", track: "board-switch" });
  first.close();

  const withVersionTwo: LearnerSchemaMigration[] = [
    ...learnerSchemaMigrations,
    { version: 2, name: "students get a language", apply: (database) => database.exec("ALTER TABLE students ADD COLUMN language TEXT NOT NULL DEFAULT 'en'") },
  ];
  const upgraded = new LearnerStore(databasePath, { migrations: withVersionTwo });
  assert.deepEqual(upgraded.migrationReport, { fromVersion: 1, toVersion: 2, appliedVersions: [2] });
  assert.equal(upgraded.getStudent("RV-08")?.track, "board-switch");
  upgraded.close();
  const raw = new DatabaseSync(databasePath);
  assert.deepEqual({ ...(raw.prepare("SELECT language FROM students WHERE student_id = 'RV-08'").get() as object) }, { language: "en" });
  assert.deepEqual(
    (raw.prepare("SELECT version, name FROM schema_migrations ORDER BY version").all() as { version: number }[]).map((row) => row.version),
    [1, 2],
  );
  raw.close();
  assert.deepEqual(new LearnerStore(databasePath, { migrations: withVersionTwo }).migrationReport.appliedVersions, []);
});

test("a migration that fails leaves the file exactly as it was", () => {
  const databasePath = temporaryDatabasePath();
  new LearnerStore(databasePath).close();
  const failing: LearnerSchemaMigration[] = [
    ...learnerSchemaMigrations,
    {
      version: 2,
      name: "half-done",
      apply: (database) => {
        database.exec("CREATE TABLE half_done (id INTEGER)");
        throw new Error("disk on fire");
      },
    },
  ];
  assert.throws(() => new LearnerStore(databasePath, { migrations: failing }), /disk on fire/);
  const reopened = new LearnerStore(databasePath);
  assert.equal(reopened.schemaVersion, 1);
  reopened.close();
  assert.ok(!tableNames(databasePath).includes("half_done"));
});

test("a file newer than this code is refused, not written", () => {
  const databasePath = temporaryDatabasePath();
  const withVersionTwo: LearnerSchemaMigration[] = [...learnerSchemaMigrations, { version: 2, name: "future", apply: () => {} }];
  new LearnerStore(databasePath, { migrations: withVersionTwo }).close();
  assert.throws(() => new LearnerStore(databasePath), (error: unknown) => error instanceof LearnerDatabaseTooNewError && error.fileVersion === 2);
  assert.throws(
    () => migrateLearnerDatabase(new DatabaseSync(":memory:"), [{ version: 2, name: "gap", apply: () => {} }]),
    /migration 1 is numbered 2/,
  );
});

test("evidence is append-only: no update, and no delete except erasing the whole student", () => {
  const databasePath = temporaryDatabasePath();
  const store = new LearnerStore(databasePath);
  store.createStudent({ studentId: "RV-09", track: "catch-up" });
  const evidence = store.appendEvidence(newEvidence("RV-09"));
  const raw = new DatabaseSync(databasePath, { timeout: 2000 });
  assert.throws(() => raw.prepare("UPDATE evidence SET outcome = 'incorrect' WHERE evidence_id = ?").run(evidence.evidenceId), /append-only/);
  assert.throws(() => raw.prepare("DELETE FROM evidence WHERE evidence_id = ?").run(evidence.evidenceId), /append-only/);
  raw.close();
  assert.deepEqual(store.getEvidence(evidence.evidenceId), evidence);
  store.close();
});

test("the schema refuses values the types don't allow", () => {
  const store = new LearnerStore(temporaryDatabasePath());
  store.createStudent({ studentId: "RV-10", track: "board-switch" });
  assert.throws(() => store.appendEvidence(newEvidence("RV-10", { phase: "practice" as never })), /CHECK constraint failed/);
  assert.throws(() => store.appendEvidence(newEvidence("RV-10", { gradedCorrectness: 1.5 })), /CHECK constraint failed/);
  assert.throws(() => store.appendEvidence(newEvidence("RV-10", { outcome: "dont-know", gradedCorrectness: 0.4 })), /CHECK constraint failed/);
  assert.throws(() => store.appendEvidence(newEvidence("NOBODY")), /FOREIGN KEY constraint failed/);
  assert.throws(() => store.createStudent({ studentId: "RV-11", track: "undergrad" as never }), /CHECK constraint failed/);
  assert.throws(() => store.createStudent({ studentId: "Asha Rao", track: "catch-up" }), /student IDs are/);
  store.close();
});

test("evidence round-trips every field", () => {
  const store = new LearnerStore(temporaryDatabasePath());
  store.createStudent({ studentId: "RV-12", track: "diploma-to-engineering" });
  const session = store.startSession({ studentId: "RV-12", kind: "tutor", startedAt: new Date("2026-11-13T09:00:00Z") });
  const written = store.appendEvidence(
    newEvidence("RV-12", {
      itemKind: "worked",
      guessOverride: 0.05,
      slipOverride: 0.2,
      phase: "tutor",
      outcome: "partial",
      gradedCorrectness: 0.6,
      gradedBy: "claude",
      firstErrorStep: 3,
      misconceptionIds: ["M.SIGN", "M.ORDER"],
      hintsUsed: 2,
      timeTakenMs: 95_000,
      afterInstruction: true,
      pPredBefore: 0.41,
      sessionId: session.sessionId,
    }),
  );
  assert.deepEqual(store.listEvidence("RV-12"), [written]);
  assert.deepEqual(store.listEvidence("RV-12", { afterEvidenceId: written.evidenceId }), []);
  assert.equal(store.latestEvidenceId("RV-12"), written.evidenceId);
  store.close();
});

test("the app can read while the bridge writes (WAL): it sees only committed rows", () => {
  const databasePath = temporaryDatabasePath();
  const store = new LearnerStore(databasePath);
  store.createStudent({ studentId: "RV-13", track: "board-switch" });
  const appReader = new DatabaseSync(databasePath, { readOnly: true });
  const countEvidence = () => Number((appReader.prepare("SELECT COUNT(*) AS rows FROM evidence").get() as { rows: number }).rows);
  store.transaction(() => {
    store.appendEvidence(newEvidence("RV-13"));
    assert.equal(countEvidence(), 0, "the reader isn't blocked, and doesn't see the open transaction");
  });
  assert.equal(countEvidence(), 1);
  assert.throws(() => store.transaction(() => {
    store.appendEvidence(newEvidence("RV-13"));
    throw new Error("rolled back");
  }), /rolled back/);
  assert.equal(countEvidence(), 1);
  appReader.close();
  store.close();
});

test("transactions nest: an inner failure undoes only the inner part", () => {
  const store = new LearnerStore(temporaryDatabasePath());
  store.createStudent({ studentId: "RV-14", track: "catch-up" });
  store.transaction(() => {
    store.appendEvidence(newEvidence("RV-14"));
    assert.throws(() => store.transaction(() => {
      store.appendEvidence(newEvidence("RV-14"));
      throw new Error("inner");
    }));
  });
  assert.equal(store.listEvidence("RV-14").length, 1);
  store.close();
});

test("sessions and placements: two sittings of one placement, then its result", () => {
  const store = new LearnerStore(temporaryDatabasePath(), { now: steppingClock() });
  store.createStudent({ studentId: "RV-15", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  store.createStudent({ studentId: "RV-16", track: "board-switch" });
  const placement = store.startPlacement({ studentId: "RV-15" });
  assert.equal(placement.routeId, lateralEntryRouteId);
  assert.equal(placement.status, "in-progress");
  const firstSitting = store.startSession({ studentId: "RV-15", kind: "placement", placementId: placement.placementId });
  store.endSession(firstSitting.sessionId, { summary: { questionsAsked: 14 } });
  store.savePlacementProgress(placement.placementId, { asked: ["ALG.EXPR"] });
  store.startSession({ studentId: "RV-15", kind: "placement", placementId: placement.placementId });
  assert.throws(() => store.startSession({ studentId: "RV-16", kind: "placement", placementId: placement.placementId }), /isn't RV-16's/);
  const finished = store.finishPlacement(placement.placementId, { status: "finished", result: { known: ["ALG.EXPR"], unknown: ["FUNC.BASICS"] } });
  assert.equal(finished.status, "finished");
  assert.deepEqual(finished.result, { known: ["ALG.EXPR"], unknown: ["FUNC.BASICS"] });
  assert.throws(() => store.finishPlacement(placement.placementId, { status: "abandoned" }), /already finished/);
  assert.deepEqual(store.listSessions("RV-15").map((session) => [session.kind, session.placementId, session.summary]), [
    ["placement", placement.placementId, { questionsAsked: 14 }],
    ["placement", placement.placementId, null],
  ]);
  assert.equal(store.listPlacements("RV-15").length, 1);
  store.close();
});

test("generated student IDs are pseudonymous and easy to read aloud", () => {
  const studentId = makePseudonymousStudentId();
  assert.match(studentId, /^stu-[0-9A-HJKMNP-TV-Z]{10}$/);
  assert.notEqual(makePseudonymousStudentId(), studentId);
});

test("erasing a student removes all of theirs, and nobody else's", () => {
  const databasePath = temporaryDatabasePath();
  const now = steppingClock();
  const store = new LearnerStore(databasePath, { now });
  const model = new LearnerModel({ store, graph: lateralEntryGraph(), now });
  const leaving = model.enrollStudent({ studentId: "RV-17", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const staying = model.enrollStudent({ studentId: "RV-18", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  for (const { studentId } of [leaving, staying]) {
    const session = store.startSession({ studentId, kind: "placement", placementId: store.startPlacement({ studentId }).placementId });
    model.recordAttempt({ studentId, skillId: "ALG.EXPR", itemId: "q1", itemKind: "numeric", phase: "diagnostic", outcome: "correct", gradedBy: "cas", sessionId: session.sessionId });
  }
  const lastIdBeforeErasure = store.latestEvidenceId("RV-18")!;
  assert.deepEqual(store.eraseStudent("RV-17"), { evidenceRowsRemoved: 1 });
  assert.equal(store.getStudent("RV-17"), undefined);
  assert.deepEqual(store.listMastery("RV-17"), []);
  assert.deepEqual(store.listSessions("RV-17"), []);
  assert.equal(store.getMasteryBuild("RV-17"), undefined);
  assert.equal(store.listEvidence("RV-18").length, 1);
  assert.equal(store.listMastery("RV-18").length, lateralEntryGraph().skills().length);
  // The erasure mark is gone again, so the append-only guard is back for everyone.
  const raw = new DatabaseSync(databasePath, { timeout: 2000 });
  assert.equal(Number((raw.prepare("SELECT COUNT(*) AS rows FROM evidence_erasures").get() as { rows: number }).rows), 0);
  assert.throws(() => raw.prepare("DELETE FROM evidence").run(), /append-only/);
  raw.close();
  // Evidence IDs are never reused.
  const next = model.recordAttempt({ studentId: "RV-18", skillId: "ALG.EXPR", itemId: "q2", itemKind: "numeric", phase: "tutor", outcome: "correct", gradedBy: "cas" });
  assert.ok(next.evidence.evidenceId > lastIdBeforeErasure);
  assert.throws(() => store.eraseStudent("RV-17"), /no student/);
  store.close();
});

test("CSV quotes what needs quoting and joins lists", () => {
  assert.equal(
    recordsToCsv([
      { id: "a", note: 'says "hi", twice', tags: ["x", "y"], nested: { depth: 1 }, empty: null },
      { id: "b", note: "line\nbreak", extra: 3 },
    ]),
    'id,note,tags,nested,empty,extra\r\na,"says ""hi"", twice",x; y,"{""depth"":1}",,\r\nb,"line\nbreak",,,,3\r\n',
  );
  assert.equal(recordsToCsv([]), "");
});

test("Download my data: one JSON with everything and one CSV per table", async () => {
  const databasePath = temporaryDatabasePath();
  const now = steppingClock();
  const store = new LearnerStore(databasePath, { now });
  const model = new LearnerModel({ store, graph: lateralEntryGraph(), now });
  const { studentId } = model.enrollStudent({ studentId: "RV-19", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  model.enrollStudent({ studentId: "RV-20", track: "catch-up" });
  const session = store.startSession({ studentId, kind: "placement" });
  model.recordAttempt({ studentId, skillId: "ALG.LINEAR", itemId: "q1", itemKind: "mcq", phase: "diagnostic", outcome: "incorrect", gradedBy: "answer-key", sessionId: session.sessionId });
  model.recordAttempt({
    studentId,
    skillId: "ALG.QUAD",
    itemId: "q2",
    itemKind: "expression",
    phase: "diagnostic",
    outcome: "correct",
    gradedBy: "cas",
    sessionId: session.sessionId,
    misconceptionIds: ["M.SIGN, \"flipped\""],
  });

  const exportedAt = new Date("2026-11-13T12:00:00Z");
  const justOne = buildLearnerDataExport(store, { studentIds: [studentId], exportedAt });
  assert.equal(justOne.formatVersion, 1);
  assert.equal(justOne.schemaVersion, 1);
  assert.equal(justOne.exportedAt, "2026-11-13T12:00:00.000Z");
  assert.deepEqual(justOne.students.map((entry) => entry.student.studentId), ["RV-19"]);
  assert.equal(justOne.students[0].evidence.length, 2);
  assert.equal(justOne.students[0].mastery.length, lateralEntryGraph().skills().length);
  assert.equal(justOne.students[0].edgeViolations.length, 1);
  assert.deepEqual(justOne.students[0].sessions.map((entry) => entry.sessionId), [session.sessionId]);

  const folderPath = path.join(path.dirname(databasePath), "export");
  const written = await writeLearnerDataExport(store, folderPath, { exportedAt });
  assert.deepEqual(written.map((filePath) => path.basename(filePath)).sort(), Object.values(learnerExportFileNames).sort());
  const json = JSON.parse(fs.readFileSync(path.join(folderPath, learnerExportFileNames.json), "utf8"));
  assert.deepEqual(json.students.map((entry: { student: { studentId: string } }) => entry.student.studentId), ["RV-19", "RV-20"]);
  const evidenceCsv = fs.readFileSync(path.join(folderPath, learnerExportFileNames.evidence), "utf8").split("\r\n");
  assert.ok(evidenceCsv[0].startsWith("studentId,evidenceId,recordedAt,skillId,"));
  assert.equal(evidenceCsv.length, 4, "header, two rows, and the final line break");
  assert.ok(evidenceCsv[2].includes('"M.SIGN, ""flipped"""'));
  const masteryCsv = fs.readFileSync(path.join(folderPath, learnerExportFileNames.mastery), "utf8").trim().split("\r\n");
  assert.equal(masteryCsv.length, 1 + 2 * lateralEntryGraph().skills().length);
  assert.equal(fs.readFileSync(path.join(folderPath, learnerExportFileNames.fsrsCards), "utf8"), "");
  assert.ok(!fs.readdirSync(folderPath).some((name) => name.endsWith(".partial")));
  store.close();
});
