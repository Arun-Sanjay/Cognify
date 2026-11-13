// learner.sqlite's schema and its versioned migrations (plan §3 Storage,
// §6.2, §6.6).
//
// The bridge is the only writer; the app reads the same file (GRDB) for the
// dashboard. So:
// - `PRAGMA user_version` is the schema version. Each migration runs in its
//   own transaction together with the version bump, so a failed migration
//   leaves the file exactly as it was. `schema_migrations` keeps a readable
//   history beside it.
// - A file newer than this code is refused, never written: an older bridge
//   must not scribble on a schema it doesn't understand.
// - Tables are STRICT and every enum column has a CHECK built from the same
//   lists as the TypeScript types (learnerTypes.ts), so a bad value fails at
//   the write, not later in the app.
// - Times are ISO 8601 UTC text; lists are JSON arrays in `…_json` columns.
// - Migrations are append-only too: never edit a shipped one, add the next.

import type { DatabaseSync } from "node:sqlite";
import {
  attemptOutcomes,
  evidenceGraders,
  evidencePhases,
  itemKinds,
  knowledgeClasses,
  learnerTracks,
  masteryStatuses,
} from "./learnerTypes.js";

export type LearnerSchemaMigration = {
  version: number;
  name: string;
  apply(database: DatabaseSync): void;
};

export const sessionKinds = ["placement", "tutor", "review", "practice"] as const;
export type SessionKind = (typeof sessionKinds)[number];

export const placementStatuses = ["in-progress", "finished", "abandoned"] as const;
export type PlacementStatus = (typeof placementStatuses)[number];

function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
}

const initialSchemaSql = `
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
) STRICT;

-- Pseudonymous: an ID, never a name (plan §10 ethics).
CREATE TABLE students (
  student_id TEXT PRIMARY KEY,
  track TEXT NOT NULL CHECK (track IN (${sqlList(learnerTracks)})),
  route_id TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE placements (
  placement_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (student_id),
  route_id TEXT,
  status TEXT NOT NULL CHECK (status IN (${sqlList(placementStatuses)})),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  -- Written by the placement test: known / unknown / uncertain skills, fringes, questions asked.
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json))
) STRICT;
CREATE INDEX placements_by_student ON placements (student_id, started_at);

-- A placement can take two sittings: two sessions with one placement_id.
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (student_id),
  kind TEXT NOT NULL CHECK (kind IN (${sqlList(sessionKinds)})),
  placement_id TEXT REFERENCES placements (placement_id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json))
) STRICT;
CREATE INDEX sessions_by_student ON sessions (student_id, started_at);

-- The source of truth. Append-only (the triggers below); AUTOINCREMENT so an
-- ID is never reused, because replay order, predictions and violations all
-- refer to evidence IDs.
CREATE TABLE evidence (
  evidence_id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students (student_id),
  recorded_at TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN (${sqlList(itemKinds)})),
  guess_override REAL CHECK (guess_override IS NULL OR (guess_override > 0 AND guess_override < 1)),
  slip_override REAL CHECK (slip_override IS NULL OR (slip_override > 0 AND slip_override < 1)),
  phase TEXT NOT NULL CHECK (phase IN (${sqlList(evidencePhases)})),
  outcome TEXT NOT NULL CHECK (outcome IN (${sqlList(attemptOutcomes)})),
  graded_correctness REAL NOT NULL CHECK (graded_correctness >= 0 AND graded_correctness <= 1),
  graded_by TEXT NOT NULL CHECK (graded_by IN (${sqlList(evidenceGraders)})),
  first_error_step INTEGER CHECK (first_error_step IS NULL OR first_error_step >= 1),
  misconception_ids_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(misconception_ids_json) AND json_type(misconception_ids_json) = 'array'),
  hints_used INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
  time_taken_ms INTEGER CHECK (time_taken_ms IS NULL OR time_taken_ms >= 0),
  after_instruction INTEGER NOT NULL DEFAULT 0 CHECK (after_instruction IN (0, 1)),
  p_pred_before REAL NOT NULL CHECK (p_pred_before >= 0 AND p_pred_before <= 1),
  session_id TEXT REFERENCES sessions (session_id),
  CHECK (outcome <> 'dont-know' OR graded_correctness = 0)
) STRICT;
CREATE INDEX evidence_by_student ON evidence (student_id, evidence_id);
CREATE INDEX evidence_by_student_skill ON evidence (student_id, skill_id, evidence_id);

-- The one way evidence ever leaves: erasing a whole student who withdraws
-- (plan §10: voluntary). The erasure marks the student here, deletes, and
-- removes the mark, all in one transaction.
CREATE TABLE evidence_erasures (
  student_id TEXT PRIMARY KEY
) STRICT;

CREATE TRIGGER evidence_rows_are_never_updated
BEFORE UPDATE ON evidence
BEGIN
  SELECT RAISE(ABORT, 'evidence is append-only');
END;

CREATE TRIGGER evidence_rows_leave_only_by_erasure
BEFORE DELETE ON evidence
WHEN NOT EXISTS (SELECT 1 FROM evidence_erasures WHERE student_id = OLD.student_id)
BEGIN
  SELECT RAISE(ABORT, 'evidence is append-only: only erasing the whole student removes it');
END;

-- A cache, rebuilt by replaying evidence (replay.ts). Safe to delete.
CREATE TABLE mastery (
  student_id TEXT NOT NULL REFERENCES students (student_id),
  skill_id TEXT NOT NULL,
  probability REAL NOT NULL CHECK (probability >= 0 AND probability <= 1),
  status TEXT NOT NULL CHECK (status IN (${sqlList(masteryStatuses)})),
  knowledge TEXT NOT NULL CHECK (knowledge IN (${sqlList(knowledgeClasses)})),
  direct_attempts INTEGER NOT NULL,
  unaided_attempts INTEGER NOT NULL,
  distinct_unaided_items INTEGER NOT NULL,
  active_misconception_ids_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(active_misconception_ids_json) AND json_type(active_misconception_ids_json) = 'array'),
  last_evidence_id INTEGER,
  last_updated_at TEXT,
  last_direct_attempt_at TEXT,
  PRIMARY KEY (student_id, skill_id)
) STRICT, WITHOUT ROWID;

-- What the mastery cache was built from, so a change of parameters or graph is noticed.
CREATE TABLE mastery_builds (
  student_id TEXT PRIMARY KEY REFERENCES students (student_id),
  parameters_fingerprint TEXT NOT NULL,
  graph_version TEXT NOT NULL,
  through_evidence_id INTEGER,
  built_at TEXT NOT NULL
) STRICT;

-- Derived like the mastery cache: "B right while its prerequisite A wrong",
-- for a person to review (edgeViolations.ts). Never edits the graph.
CREATE TABLE edge_violations (
  violation_id INTEGER PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (student_id),
  prerequisite_skill_id TEXT NOT NULL,
  dependent_skill_id TEXT NOT NULL,
  prerequisite_evidence_id INTEGER NOT NULL,
  dependent_evidence_id INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  edge_conf REAL NOT NULL,
  detected_at TEXT NOT NULL
) STRICT;
CREATE INDEX edge_violations_by_edge ON edge_violations (prerequisite_skill_id, dependent_skill_id);
CREATE INDEX edge_violations_by_student ON edge_violations (student_id);

-- Reserved for Phase 6 (FSRS reviews with ts-fsrs): one card per mastered skill.
-- card_json holds the ts-fsrs Card; due_at is pulled out so "what's due" is one indexed query.
CREATE TABLE fsrs_cards (
  student_id TEXT NOT NULL REFERENCES students (student_id),
  skill_id TEXT NOT NULL,
  due_at TEXT NOT NULL,
  card_json TEXT NOT NULL CHECK (json_valid(card_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (student_id, skill_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX fsrs_cards_by_due ON fsrs_cards (student_id, due_at);
`;

/** Every migration, in order. Version numbers start at 1 and have no gaps. */
export const learnerSchemaMigrations: readonly LearnerSchemaMigration[] = Object.freeze([
  {
    version: 1,
    name: "students, sessions, placements, evidence, mastery cache, edge violations, reserved FSRS cards",
    apply: (database: DatabaseSync) => database.exec(initialSchemaSql),
  },
]);

export class LearnerDatabaseTooNewError extends Error {
  constructor(readonly fileVersion: number, readonly supportedVersion: number) {
    super(`learner.sqlite is at schema version ${fileVersion}, newer than this bridge understands (${supportedVersion})`);
    this.name = "LearnerDatabaseTooNewError";
  }
}

export type MigrationReport = { fromVersion: number; toVersion: number; appliedVersions: number[] };

export function schemaVersionOf(database: DatabaseSync): number {
  const row = database.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

/**
 * Brings `database` up to the last migration's version. Each step is one
 * transaction (the migration plus the version bump and its history row), so
 * a failure rolls that step back and rethrows, leaving the earlier ones.
 */
export function migrateLearnerDatabase(
  database: DatabaseSync,
  migrations: readonly LearnerSchemaMigration[] = learnerSchemaMigrations,
  now: () => Date = () => new Date(),
): MigrationReport {
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) throw new Error(`migration ${index + 1} is numbered ${migration.version}`);
  });
  const supportedVersion = migrations.length;
  const fromVersion = schemaVersionOf(database);
  if (fromVersion > supportedVersion) throw new LearnerDatabaseTooNewError(fromVersion, supportedVersion);

  const appliedVersions: number[] = [];
  for (const migration of migrations.slice(fromVersion)) {
    database.exec("BEGIN IMMEDIATE");
    try {
      migration.apply(database);
      database
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, now().toISOString());
      // PRAGMA can't take a bound parameter; the version is an integer we own.
      database.exec(`PRAGMA user_version = ${migration.version}`);
      database.exec("COMMIT");
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
    appliedVersions.push(migration.version);
  }
  return { fromVersion, toVersion: schemaVersionOf(database), appliedVersions };
}
