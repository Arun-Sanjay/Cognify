// learner.sqlite: the learner model's one database file (plan §3 Storage,
// §6.6), on node:sqlite (built into Node 24, so no dependency).
//
// The caller passes the path: the app's bridge uses
// ~/Library/Application Support/Cognify/learner.sqlite, tests use temp files.
//
// This class is storage only: it validates shapes and keeps the evidence
// append-only, but it doesn't compute anything. Record attempts through
// LearnerModel (learnerModel.ts), which computes each row's pPredBefore and
// keeps the mastery cache in step.
//
// Safe for the app to read while the bridge writes:
// - WAL journal: readers never block the writer or see half a transaction.
//   The app should open it read-only and leave the -wal and -shm files
//   beside it alone.
// - Every multi-row write is one transaction (BEGIN IMMEDIATE, so the write
//   lock is taken up front and a reader can't make it fail half-way).
// - A busy timeout, for the moment a checkpoint and a read meet.
// - synchronous = FULL: evidence is the source of truth, and a commit is a
//   few rows a minute, so durability costs nothing noticeable.
//
// Erasure really erases (a student withdrawing from the pilot; Settings →
// Erase): secure_delete is on, so a deleted row's bytes are overwritten
// rather than left in the page, and eraseStudent then rewrites the file
// (VACUUM) and empties the WAL (checkpoint TRUNCATE), so no copy of
// learner.sqlite or its -wal file still holds the erased student.

import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import type { EdgeViolation } from "./edgeViolations.js";
import {
  migrateLearnerDatabase,
  schemaVersionOf,
  type LearnerSchemaMigration,
  type MigrationReport,
  type PlacementStatus,
  type SessionKind,
} from "./learnerSchema.js";
import type {
  AttemptOutcome,
  EvidenceGrader,
  EvidencePhase,
  EvidenceRecord,
  ItemKind,
  KnowledgeClass,
  LearnerTrack,
  MasteryStatus,
  SkillMasterySnapshot,
} from "./learnerTypes.js";

export type StudentRecord = {
  /** Pseudonymous: "stu-…" when generated, or a pilot code like "RV-07". Never a name. */
  studentId: string;
  track: LearnerTrack;
  routeId: string | null;
  createdAt: string;
};

export type SessionRecord = {
  sessionId: string;
  studentId: string;
  kind: SessionKind;
  placementId: string | null;
  startedAt: string;
  endedAt: string | null;
  summary: unknown;
};

export type PlacementRecord = {
  placementId: string;
  studentId: string;
  routeId: string | null;
  status: PlacementStatus;
  startedAt: string;
  finishedAt: string | null;
  /** Whatever the placement test stores (progress between sittings, then the result); null until it does. */
  result: unknown;
};

/** An evidence row before SQLite gives it an ID. */
export type NewEvidenceRecord = Omit<EvidenceRecord, "evidenceId">;

export type MasteryBuildRecord = {
  studentId: string;
  parametersFingerprint: string;
  graphVersion: string;
  throughEvidenceId: number | null;
  builtAt: string;
};

export type StoredEdgeViolation = EdgeViolation & { violationId: number };

export type LearnerStoreOptions = {
  /** The clock for default timestamps (tests pin it). */
  now?: () => Date;
  /** For tests of the migration runner; production uses learnerSchemaMigrations. */
  migrations?: readonly LearnerSchemaMigration[];
  busyTimeoutMilliseconds?: number;
};

const studentIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Crockford base32: no I, L, O or U, so a read-aloud ID can't be misheard as another. */
const pseudonymAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

type DatabaseRow = Record<string, SQLOutputValue>;

export class LearnerStore {
  readonly databasePath: string;
  readonly migrationReport: MigrationReport;
  private readonly database: DatabaseSync;
  private readonly now: () => Date;
  private savepointDepth = 0;

  constructor(databasePath: string, options: LearnerStoreOptions = {}) {
    this.databasePath = databasePath;
    this.now = options.now ?? (() => new Date());
    mkdirSync(path.dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath, {
      timeout: options.busyTimeoutMilliseconds ?? 5000,
      enableForeignKeyConstraints: true,
    });
    try {
      this.database.exec("PRAGMA journal_mode = WAL");
      this.database.exec("PRAGMA synchronous = FULL");
      // Deleted rows are overwritten with zeros, not left in free space (see the header).
      this.database.exec("PRAGMA secure_delete = ON");
      this.migrationReport = migrateLearnerDatabase(this.database, options.migrations, this.now);
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  get schemaVersion(): number {
    return schemaVersionOf(this.database);
  }

  get journalMode(): string {
    return String((this.database.prepare("PRAGMA journal_mode").get() as DatabaseRow).journal_mode);
  }

  /** Whether deleted rows are overwritten (on from the constructor). */
  get secureDelete(): boolean {
    return Number((this.database.prepare("PRAGMA secure_delete").get() as DatabaseRow).secure_delete) === 1;
  }

  /** Folds the WAL back into the main file (so a copy of just learner.sqlite is complete) and closes. */
  close(): void {
    if (!this.database.isOpen) return;
    try {
      this.database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.database.close();
    }
  }

  /**
   * Runs `work` in one transaction: committed if it returns, rolled back if
   * it throws. Nests (inner calls become savepoints), so store methods that
   * write several rows can be combined into one atomic step.
   */
  transaction<Result>(work: () => Result): Result {
    if (!this.database.isTransaction) {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        this.database.exec("COMMIT");
        return result;
      } catch (error) {
        if (this.database.isTransaction) this.database.exec("ROLLBACK");
        throw error;
      }
    }
    const savepointName = `learner_step_${++this.savepointDepth}`;
    this.database.exec(`SAVEPOINT ${savepointName}`);
    try {
      const result = work();
      this.database.exec(`RELEASE ${savepointName}`);
      return result;
    } catch (error) {
      this.database.exec(`ROLLBACK TO ${savepointName}`);
      this.database.exec(`RELEASE ${savepointName}`);
      throw error;
    } finally {
      this.savepointDepth -= 1;
    }
  }

  // MARK: Students

  createStudent(input: { studentId?: string; track: LearnerTrack; routeId?: string | null; createdAt?: Date }): StudentRecord {
    const studentId = input.studentId ?? makePseudonymousStudentId();
    if (!studentIdPattern.test(studentId)) {
      throw new RangeError(`student IDs are 1–64 letters, digits, ".", "_" or "-" (got "${studentId}")`);
    }
    const createdAt = (input.createdAt ?? this.now()).toISOString();
    this.database
      .prepare("INSERT INTO students (student_id, track, route_id, created_at) VALUES (?, ?, ?, ?)")
      .run(studentId, input.track, input.routeId ?? null, createdAt);
    return { studentId, track: input.track, routeId: input.routeId ?? null, createdAt };
  }

  getStudent(studentId: string): StudentRecord | undefined {
    const row = this.database.prepare("SELECT * FROM students WHERE student_id = ?").get(studentId) as DatabaseRow | undefined;
    return row ? studentFromRow(row) : undefined;
  }

  requireStudent(studentId: string): StudentRecord {
    const student = this.getStudent(studentId);
    if (!student) throw new Error(`no student ${studentId}`);
    return student;
  }

  listStudents(): StudentRecord[] {
    return (this.database.prepare("SELECT * FROM students ORDER BY created_at, student_id").all() as DatabaseRow[]).map(studentFromRow);
  }

  /** A changed track or route changes every prior: rebuild the student's cache after (LearnerModel does). */
  setStudentRoute(studentId: string, route: { track: LearnerTrack; routeId: string | null }): StudentRecord {
    const result = this.database
      .prepare("UPDATE students SET track = ?, route_id = ? WHERE student_id = ?")
      .run(route.track, route.routeId, studentId);
    if (Number(result.changes) === 0) throw new Error(`no student ${studentId}`);
    return this.requireStudent(studentId);
  }

  // MARK: Sessions

  startSession(input: { studentId: string; kind: SessionKind; placementId?: string | null; startedAt?: Date }): SessionRecord {
    const sessionId = randomUUID();
    if (input.placementId) {
      const placement = this.requirePlacement(input.placementId);
      if (placement.studentId !== input.studentId) throw new Error(`placement ${input.placementId} isn't ${input.studentId}'s`);
    }
    this.database
      .prepare("INSERT INTO sessions (session_id, student_id, kind, placement_id, started_at) VALUES (?, ?, ?, ?, ?)")
      .run(sessionId, input.studentId, input.kind, input.placementId ?? null, (input.startedAt ?? this.now()).toISOString());
    return this.getSession(sessionId)!;
  }

  endSession(sessionId: string, input: { endedAt?: Date; summary?: unknown } = {}): SessionRecord {
    const result = this.database
      .prepare("UPDATE sessions SET ended_at = ?, summary_json = ? WHERE session_id = ?")
      .run((input.endedAt ?? this.now()).toISOString(), jsonOrNull(input.summary), sessionId);
    if (Number(result.changes) === 0) throw new Error(`no session ${sessionId}`);
    return this.getSession(sessionId)!;
  }

  getSession(sessionId: string): SessionRecord | undefined {
    const row = this.database.prepare("SELECT * FROM sessions WHERE session_id = ?").get(sessionId) as DatabaseRow | undefined;
    return row ? sessionFromRow(row) : undefined;
  }

  listSessions(studentId: string): SessionRecord[] {
    return (
      this.database.prepare("SELECT * FROM sessions WHERE student_id = ? ORDER BY started_at, session_id").all(studentId) as DatabaseRow[]
    ).map(sessionFromRow);
  }

  // MARK: Placements

  /** `routeId` defaults to the student's current route. */
  startPlacement(input: { studentId: string; routeId?: string | null; startedAt?: Date }): PlacementRecord {
    const student = this.requireStudent(input.studentId);
    const placementId = randomUUID();
    this.database
      .prepare("INSERT INTO placements (placement_id, student_id, route_id, status, started_at) VALUES (?, ?, ?, 'in-progress', ?)")
      .run(placementId, student.studentId, input.routeId === undefined ? student.routeId : input.routeId, (input.startedAt ?? this.now()).toISOString());
    return this.requirePlacement(placementId);
  }

  /** Saves the placement test's own state between questions or sittings. */
  savePlacementProgress(placementId: string, result: unknown): PlacementRecord {
    const placement = this.requirePlacement(placementId);
    if (placement.status !== "in-progress") throw new Error(`placement ${placementId} is already ${placement.status}`);
    this.database.prepare("UPDATE placements SET result_json = ? WHERE placement_id = ?").run(jsonOrNull(result), placementId);
    return this.requirePlacement(placementId);
  }

  finishPlacement(
    placementId: string,
    input: { status: Exclude<PlacementStatus, "in-progress">; result?: unknown; finishedAt?: Date },
  ): PlacementRecord {
    const placement = this.requirePlacement(placementId);
    if (placement.status !== "in-progress") throw new Error(`placement ${placementId} is already ${placement.status}`);
    this.database
      .prepare("UPDATE placements SET status = ?, finished_at = ?, result_json = ? WHERE placement_id = ?")
      .run(
        input.status,
        (input.finishedAt ?? this.now()).toISOString(),
        input.result === undefined ? jsonOrNull(placement.result) : jsonOrNull(input.result),
        placementId,
      );
    return this.requirePlacement(placementId);
  }

  getPlacement(placementId: string): PlacementRecord | undefined {
    const row = this.database.prepare("SELECT * FROM placements WHERE placement_id = ?").get(placementId) as DatabaseRow | undefined;
    return row ? placementFromRow(row) : undefined;
  }

  listPlacements(studentId: string): PlacementRecord[] {
    return (
      this.database.prepare("SELECT * FROM placements WHERE student_id = ? ORDER BY started_at, placement_id").all(studentId) as DatabaseRow[]
    ).map(placementFromRow);
  }

  private requirePlacement(placementId: string): PlacementRecord {
    const placement = this.getPlacement(placementId);
    if (!placement) throw new Error(`no placement ${placementId}`);
    return placement;
  }

  // MARK: Evidence (append-only)

  /** Appends one row and returns it with its ID. A session given must be the same student's. */
  appendEvidence(evidence: NewEvidenceRecord): EvidenceRecord {
    if (evidence.sessionId) {
      const session = this.getSession(evidence.sessionId);
      if (!session) throw new Error(`no session ${evidence.sessionId}`);
      if (session.studentId !== evidence.studentId) throw new Error(`session ${evidence.sessionId} isn't ${evidence.studentId}'s`);
    }
    const result = this.database
      .prepare(
        `INSERT INTO evidence (
          student_id, recorded_at, skill_id, item_id, item_kind, guess_override, slip_override, phase, outcome,
          graded_correctness, graded_by, first_error_step, misconception_ids_json, hints_used, time_taken_ms,
          after_instruction, p_pred_before, session_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        evidence.studentId,
        evidence.recordedAt,
        evidence.skillId,
        evidence.itemId,
        evidence.itemKind,
        evidence.guessOverride,
        evidence.slipOverride,
        evidence.phase,
        evidence.outcome,
        evidence.gradedCorrectness,
        evidence.gradedBy,
        evidence.firstErrorStep,
        JSON.stringify(evidence.misconceptionIds),
        evidence.hintsUsed,
        evidence.timeTakenMs,
        evidence.afterInstruction ? 1 : 0,
        evidence.pPredBefore,
        evidence.sessionId,
      );
    return { ...evidence, misconceptionIds: [...evidence.misconceptionIds], evidenceId: Number(result.lastInsertRowid) };
  }

  /** One student's evidence in append order (the order replay uses). */
  listEvidence(studentId: string, { afterEvidenceId }: { afterEvidenceId?: number } = {}): EvidenceRecord[] {
    return (
      this.database
        .prepare("SELECT * FROM evidence WHERE student_id = ? AND evidence_id > ? ORDER BY evidence_id")
        .all(studentId, afterEvidenceId ?? 0) as DatabaseRow[]
    ).map(evidenceFromRow);
  }

  getEvidence(evidenceId: number): EvidenceRecord | undefined {
    const row = this.database.prepare("SELECT * FROM evidence WHERE evidence_id = ?").get(evidenceId) as DatabaseRow | undefined;
    return row ? evidenceFromRow(row) : undefined;
  }

  latestEvidenceId(studentId: string): number | null {
    const row = this.database.prepare("SELECT MAX(evidence_id) AS latest FROM evidence WHERE student_id = ?").get(studentId) as DatabaseRow;
    return row.latest === null ? null : Number(row.latest);
  }

  // MARK: Derived state (mastery cache, edge violations)

  /** Replaces a student's whole mastery cache and violation log (after a full replay). */
  replaceDerivedState(
    studentId: string,
    derived: { mastery: Iterable<SkillMasterySnapshot>; violations: readonly EdgeViolation[]; build: Omit<MasteryBuildRecord, "studentId" | "builtAt"> },
  ): void {
    this.transaction(() => {
      this.database.prepare("DELETE FROM mastery WHERE student_id = ?").run(studentId);
      this.database.prepare("DELETE FROM edge_violations WHERE student_id = ?").run(studentId);
      this.writeDerivedChanges(studentId, { masteryRows: derived.mastery, newViolations: derived.violations, build: derived.build });
    });
  }

  /** Upserts mastery rows and appends new violations (after one live attempt). */
  writeDerivedChanges(
    studentId: string,
    derived: {
      masteryRows: Iterable<SkillMasterySnapshot>;
      newViolations: readonly EdgeViolation[];
      build: Omit<MasteryBuildRecord, "studentId" | "builtAt">;
    },
  ): void {
    this.transaction(() => {
      const upsertMastery = this.database.prepare(
        `INSERT INTO mastery (
          student_id, skill_id, probability, status, knowledge, direct_attempts, unaided_attempts, distinct_unaided_items,
          active_misconception_ids_json, last_evidence_id, last_updated_at, last_direct_attempt_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (student_id, skill_id) DO UPDATE SET
          probability = excluded.probability, status = excluded.status, knowledge = excluded.knowledge,
          direct_attempts = excluded.direct_attempts, unaided_attempts = excluded.unaided_attempts,
          distinct_unaided_items = excluded.distinct_unaided_items,
          active_misconception_ids_json = excluded.active_misconception_ids_json,
          last_evidence_id = excluded.last_evidence_id, last_updated_at = excluded.last_updated_at,
          last_direct_attempt_at = excluded.last_direct_attempt_at`,
      );
      for (const row of derived.masteryRows) {
        upsertMastery.run(
          studentId,
          row.skillId,
          row.probability,
          row.status,
          row.knowledge,
          row.directAttempts,
          row.unaidedAttempts,
          row.distinctUnaidedItems,
          JSON.stringify(row.activeMisconceptionIds),
          row.lastEvidenceId,
          row.lastUpdatedAt,
          row.lastDirectAttemptAt,
        );
      }
      const insertViolation = this.database.prepare(
        `INSERT INTO edge_violations (
          student_id, prerequisite_skill_id, dependent_skill_id, prerequisite_evidence_id, dependent_evidence_id,
          session_id, edge_conf, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const violation of derived.newViolations) {
        if (violation.studentId !== studentId) throw new Error(`violation for ${violation.studentId} written under ${studentId}`);
        insertViolation.run(
          studentId,
          violation.prerequisiteSkillId,
          violation.dependentSkillId,
          violation.prerequisiteEvidenceId,
          violation.dependentEvidenceId,
          violation.sessionId,
          violation.edgeConf,
          violation.detectedAt,
        );
      }
      this.database
        .prepare(
          `INSERT INTO mastery_builds (student_id, parameters_fingerprint, graph_version, through_evidence_id, built_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (student_id) DO UPDATE SET
            parameters_fingerprint = excluded.parameters_fingerprint, graph_version = excluded.graph_version,
            through_evidence_id = excluded.through_evidence_id, built_at = excluded.built_at`,
        )
        .run(studentId, derived.build.parametersFingerprint, derived.build.graphVersion, derived.build.throughEvidenceId, this.now().toISOString());
    });
  }

  listMastery(studentId: string): SkillMasterySnapshot[] {
    return (this.database.prepare("SELECT * FROM mastery WHERE student_id = ? ORDER BY skill_id").all(studentId) as DatabaseRow[]).map(
      masteryFromRow,
    );
  }

  getMastery(studentId: string, skillId: string): SkillMasterySnapshot | undefined {
    const row = this.database.prepare("SELECT * FROM mastery WHERE student_id = ? AND skill_id = ?").get(studentId, skillId) as
      | DatabaseRow
      | undefined;
    return row ? masteryFromRow(row) : undefined;
  }

  getMasteryBuild(studentId: string): MasteryBuildRecord | undefined {
    const row = this.database.prepare("SELECT * FROM mastery_builds WHERE student_id = ?").get(studentId) as DatabaseRow | undefined;
    if (!row) return undefined;
    return {
      studentId: String(row.student_id),
      parametersFingerprint: String(row.parameters_fingerprint),
      graphVersion: String(row.graph_version),
      throughEvidenceId: nullableNumber(row.through_evidence_id),
      builtAt: String(row.built_at),
    };
  }

  /** Every logged violation, or one student's, oldest first. */
  listEdgeViolations({ studentId }: { studentId?: string } = {}): StoredEdgeViolation[] {
    const rows = (
      studentId
        ? this.database.prepare("SELECT * FROM edge_violations WHERE student_id = ? ORDER BY violation_id").all(studentId)
        : this.database.prepare("SELECT * FROM edge_violations ORDER BY violation_id").all()
    ) as DatabaseRow[];
    return rows.map((row) => ({
      violationId: Number(row.violation_id),
      studentId: String(row.student_id),
      prerequisiteSkillId: String(row.prerequisite_skill_id),
      dependentSkillId: String(row.dependent_skill_id),
      prerequisiteEvidenceId: Number(row.prerequisite_evidence_id),
      dependentEvidenceId: Number(row.dependent_evidence_id),
      sessionId: String(row.session_id),
      edgeConf: Number(row.edge_conf),
      detectedAt: String(row.detected_at),
    }));
  }

  // MARK: FSRS cards (reserved for Phase 6)

  /** Skills whose review card is due at `at` (empty until Phase 6 writes cards). */
  dueReviewSkillIds(studentId: string, at: Date = this.now()): Set<string> {
    const rows = this.database
      .prepare("SELECT skill_id FROM fsrs_cards WHERE student_id = ? AND due_at <= ?")
      .all(studentId, at.toISOString()) as DatabaseRow[];
    return new Set(rows.map((row) => String(row.skill_id)));
  }

  /** Every FSRS card row as stored (for the data export). */
  listFsrsCards(studentId: string): { skillId: string; dueAt: string; card: unknown; updatedAt: string }[] {
    return (this.database.prepare("SELECT * FROM fsrs_cards WHERE student_id = ? ORDER BY skill_id").all(studentId) as DatabaseRow[]).map(
      (row) => ({ skillId: String(row.skill_id), dueAt: String(row.due_at), card: JSON.parse(String(row.card_json)), updatedAt: String(row.updated_at) }),
    );
  }

  /**
   * Writes a skill's review card (Phase 6, bridge-learning's reviews): the
   * ts-fsrs Card as JSON, with its due time pulled out for dueReviewSkillIds.
   */
  saveFsrsCard(input: { studentId: string; skillId: string; dueAt: Date; card: unknown; updatedAt?: Date }): void {
    this.requireStudent(input.studentId);
    this.database
      .prepare(
        `INSERT INTO fsrs_cards (student_id, skill_id, due_at, card_json, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (student_id, skill_id) DO UPDATE SET
          due_at = excluded.due_at, card_json = excluded.card_json, updated_at = excluded.updated_at`,
      )
      .run(input.studentId, input.skillId, input.dueAt.toISOString(), JSON.stringify(input.card ?? null), (input.updatedAt ?? this.now()).toISOString());
  }

  /** Removes a skill's review card (its skill left the graph, or a failed review sent it back to learning). */
  deleteFsrsCard(studentId: string, skillId: string): void {
    this.database.prepare("DELETE FROM fsrs_cards WHERE student_id = ? AND skill_id = ?").run(studentId, skillId);
  }

  // MARK: Erasure

  /**
   * Removes everything about one student, evidence included: the only way
   * evidence ever leaves (a student withdrawing from the pilot). Then the
   * file is rewritten without the freed pages and the WAL emptied
   * (`scrubFreedSpace`), so the student's rows can't be read back from
   * learner.sqlite's bytes. `lastErasureScrubbed` says whether that ran: not
   * inside an outer transaction (the caller scrubs after it), nor when
   * SQLite refused (the rows are gone either way, secure_delete zeroed them
   * in their pages, and close() checkpoints the WAL again).
   */
  eraseStudent(studentId: string): { evidenceRowsRemoved: number } {
    const insideOuterTransaction = this.database.isTransaction;
    const { evidenceRowsRemoved } = this.transaction(() => {
      this.requireStudent(studentId);
      this.database.prepare("INSERT INTO evidence_erasures (student_id) VALUES (?)").run(studentId);
      const evidenceRowsRemoved = Number(this.database.prepare("DELETE FROM evidence WHERE student_id = ?").run(studentId).changes);
      this.database.prepare("DELETE FROM evidence_erasures WHERE student_id = ?").run(studentId);
      for (const table of ["mastery", "mastery_builds", "edge_violations", "fsrs_cards", "sessions", "placements", "students"]) {
        this.database.prepare(`DELETE FROM ${table} WHERE student_id = ?`).run(studentId);
      }
      return { evidenceRowsRemoved };
    });
    this.lastErasureWasScrubbed = !insideOuterTransaction && this.scrubFreedSpace();
    return { evidenceRowsRemoved };
  }

  private lastErasureWasScrubbed = false;

  /** Whether the last eraseStudent also rewrote the file and emptied the WAL (`scrubFreedSpace`). */
  get lastErasureScrubbed(): boolean {
    return this.lastErasureWasScrubbed;
  }

  /**
   * Rewrites the database without its free pages (VACUUM) and folds the WAL
   * back in, truncating it (the old page images, the erased rows among them,
   * were there). Outside any transaction only. False when SQLite refused,
   * for instance while another connection is reading.
   */
  scrubFreedSpace(): boolean {
    if (this.database.isTransaction) return false;
    try {
      this.database.exec("VACUUM");
      const checkpoint = this.database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as DatabaseRow | undefined;
      // busy = 1: a reader kept part of the WAL; the next checkpoint (close) tries again.
      return Number(checkpoint?.busy ?? 0) === 0;
    } catch {
      return false;
    }
  }
}

/** "stu-" and 10 random Crockford base32 characters (50 bits). */
export function makePseudonymousStudentId(): string {
  const bytes = randomBytes(10);
  return `stu-${[...bytes].map((byte) => pseudonymAlphabet[byte % 32]).join("")}`;
}

function jsonOrNull(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

function parseJsonOrNull(value: SQLOutputValue): unknown {
  return value === null ? null : JSON.parse(String(value));
}

function nullableNumber(value: SQLOutputValue): number | null {
  return value === null ? null : Number(value);
}

function nullableString(value: SQLOutputValue): string | null {
  return value === null ? null : String(value);
}

function studentFromRow(row: DatabaseRow): StudentRecord {
  return {
    studentId: String(row.student_id),
    track: String(row.track) as LearnerTrack,
    routeId: nullableString(row.route_id),
    createdAt: String(row.created_at),
  };
}

function sessionFromRow(row: DatabaseRow): SessionRecord {
  return {
    sessionId: String(row.session_id),
    studentId: String(row.student_id),
    kind: String(row.kind) as SessionKind,
    placementId: nullableString(row.placement_id),
    startedAt: String(row.started_at),
    endedAt: nullableString(row.ended_at),
    summary: parseJsonOrNull(row.summary_json),
  };
}

function placementFromRow(row: DatabaseRow): PlacementRecord {
  return {
    placementId: String(row.placement_id),
    studentId: String(row.student_id),
    routeId: nullableString(row.route_id),
    status: String(row.status) as PlacementStatus,
    startedAt: String(row.started_at),
    finishedAt: nullableString(row.finished_at),
    result: parseJsonOrNull(row.result_json),
  };
}

function evidenceFromRow(row: DatabaseRow): EvidenceRecord {
  return {
    evidenceId: Number(row.evidence_id),
    studentId: String(row.student_id),
    recordedAt: String(row.recorded_at),
    skillId: String(row.skill_id),
    itemId: String(row.item_id),
    itemKind: String(row.item_kind) as ItemKind,
    guessOverride: nullableNumber(row.guess_override),
    slipOverride: nullableNumber(row.slip_override),
    phase: String(row.phase) as EvidencePhase,
    outcome: String(row.outcome) as AttemptOutcome,
    gradedCorrectness: Number(row.graded_correctness),
    gradedBy: String(row.graded_by) as EvidenceGrader,
    firstErrorStep: nullableNumber(row.first_error_step),
    misconceptionIds: JSON.parse(String(row.misconception_ids_json)) as string[],
    hintsUsed: Number(row.hints_used),
    timeTakenMs: nullableNumber(row.time_taken_ms),
    afterInstruction: Number(row.after_instruction) === 1,
    pPredBefore: Number(row.p_pred_before),
    sessionId: nullableString(row.session_id),
  };
}

function masteryFromRow(row: DatabaseRow): SkillMasterySnapshot {
  return {
    skillId: String(row.skill_id),
    probability: Number(row.probability),
    status: String(row.status) as MasteryStatus,
    knowledge: String(row.knowledge) as KnowledgeClass,
    directAttempts: Number(row.direct_attempts),
    unaidedAttempts: Number(row.unaided_attempts),
    distinctUnaidedItems: Number(row.distinct_unaided_items),
    activeMisconceptionIds: JSON.parse(String(row.active_misconception_ids_json)) as string[],
    lastEvidenceId: nullableNumber(row.last_evidence_id),
    lastUpdatedAt: nullableString(row.last_updated_at),
    lastDirectAttemptAt: nullableString(row.last_direct_attempt_at),
  };
}
