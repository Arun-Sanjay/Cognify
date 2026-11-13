// Small hand-made graphs and helpers for the learner model's tests, so every
// expected number can be worked out by hand.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLearnerGraphView, type LearnerGraphData, type LearnerGraphView, type PrerequisiteStrength } from "../src/learner/graphView.js";
import type { LearnerSkill } from "../src/learner/graphView.js";
import type { EvidenceRecord, SkillMasterySnapshot } from "../src/learner/learnerTypes.js";

export function skill(skillId: string, grade: number, extra: Partial<LearnerSkill> = {}): LearnerSkill {
  return { skillId, name: skillId, grade, gateway: false, strand: "algebra", cluster: "algebra.basics", ...extra };
}

/** "dependent requires prerequisite", essential, conf and weight 1 unless given. */
export function requires(
  dependent: string,
  prerequisite: string,
  extra: { conf?: number; weight?: number; strength?: PrerequisiteStrength } = {},
): LearnerGraphData["requires"][number] {
  return { skillId: dependent, prerequisiteSkillId: prerequisite, conf: extra.conf ?? 1, weight: extra.weight ?? 1, strength: extra.strength ?? "essential" };
}

/** A ← B ← C ← D ← E: each requires the one before (all essential, conf 1, weight 1). */
export function chainGraph(): LearnerGraphView {
  return createLearnerGraphView({
    graphVersion: "chain-1",
    skills: [skill("A", 6), skill("B", 7), skill("C", 8), skill("D", 9), skill("E", 10)],
    requires: [requires("B", "A"), requires("C", "B"), requires("D", "C"), requires("E", "D")],
    routes: [],
  });
}

/** TOP requires LEFT and RIGHT; both require BASE. */
export function diamondGraph(): LearnerGraphView {
  return createLearnerGraphView({
    graphVersion: "diamond-1",
    skills: [skill("BASE", 6), skill("LEFT", 7), skill("RIGHT", 7), skill("TOP", 8)],
    requires: [requires("LEFT", "BASE"), requires("RIGHT", "BASE"), requires("TOP", "LEFT"), requires("TOP", "RIGHT")],
    routes: [],
  });
}

export const lateralEntryRouteId = "dte-c20-to-vtu-2025";

/**
 * A miniature lateral-entry spine:
 *
 *   ARITH.FRAC (6) ← ALG.EXPR (8) ← ALG.LINEAR (8) ← ALG.QUAD (10, gateway)
 *                                                ↖ FUNC.BASICS (11) ← CALC.LIMIT (11) ← CALC.DERIV (12) ← BE.PARTIAL (13)
 *   CALC.DERIV also requires ALG.QUAD, helpfully.
 *   TRIG.RATIOS (10) stands alone, outside the route's scope.
 *
 * The route's origin (diploma C-20) taught fractions, expressions, linear
 * equations and derivatives, and only introduced limits; the destination
 * (VTU first year) needs functions, limits and partial derivatives at core.
 */
export function lateralEntryGraphData(): LearnerGraphData {
  return {
    graphVersion: "mini-lateral-1",
    skills: [
      skill("ARITH.FRAC", 6, { strand: "number", cluster: "number.fractions" }),
      skill("ALG.EXPR", 8),
      skill("ALG.LINEAR", 8),
      skill("ALG.QUAD", 10, { gateway: true }),
      skill("FUNC.BASICS", 11, { strand: "functions", cluster: "functions.basics" }),
      skill("CALC.LIMIT", 11, { strand: "calculus", cluster: "calculus.limits" }),
      skill("CALC.DERIV", 12, { strand: "calculus", cluster: "calculus.derivatives" }),
      skill("BE.PARTIAL", 13, { strand: "calculus", cluster: "calculus.multivariable" }),
      skill("TRIG.RATIOS", 10, { strand: "trigonometry", cluster: "trigonometry.ratios" }),
    ],
    requires: [
      requires("ALG.EXPR", "ARITH.FRAC"),
      requires("ALG.LINEAR", "ALG.EXPR"),
      requires("ALG.QUAD", "ALG.LINEAR"),
      requires("FUNC.BASICS", "ALG.LINEAR"),
      requires("CALC.LIMIT", "FUNC.BASICS"),
      requires("CALC.DERIV", "CALC.LIMIT"),
      requires("CALC.DERIV", "ALG.QUAD", { strength: "helpful", conf: 0.5, weight: 0.5 }),
      requires("BE.PARTIAL", "CALC.DERIV"),
    ],
    routes: [
      {
        routeId: lateralEntryRouteId,
        goalSkillIds: ["BE.PARTIAL", "ALG.QUAD"],
        coverage: {
          "ARITH.FRAC": { origin: "core", destination: "none" },
          "ALG.EXPR": { origin: "core" },
          "ALG.LINEAR": { origin: "extended", destination: "core" },
          "FUNC.BASICS": { origin: "none", destination: "core" },
          "CALC.LIMIT": { origin: "intro", destination: "core" },
          "CALC.DERIV": { origin: "core", destination: "core" },
          "BE.PARTIAL": { destination: "extended" },
        },
      },
    ],
  };
}

export function lateralEntryGraph(): LearnerGraphView {
  return createLearnerGraphView(lateralEntryGraphData());
}

/** A fresh temp folder's database path; the folder is removed when the process exits. */
export function temporaryDatabasePath(name = "learner.sqlite"): string {
  const folderPath = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-learner-test-"));
  process.on("exit", () => fs.rmSync(folderPath, { recursive: true, force: true }));
  return path.join(folderPath, name);
}

/** A clock that starts at a fixed time and moves on a second each call. */
export function steppingClock(start = "2026-11-13T09:00:00.000Z"): () => Date {
  let milliseconds = Date.parse(start);
  return () => {
    const now = new Date(milliseconds);
    milliseconds += 1000;
    return now;
  };
}

/** An evidence row for the pure replay tests (IDs and times given by the test). */
export function evidenceRow(overrides: Partial<EvidenceRecord> & Pick<EvidenceRecord, "evidenceId" | "skillId">): EvidenceRecord {
  const outcome = overrides.outcome ?? "correct";
  return {
    studentId: "stu-TEST",
    recordedAt: new Date(Date.parse("2026-11-13T09:00:00.000Z") + overrides.evidenceId * 60_000).toISOString(),
    itemId: `${overrides.skillId}.item1`,
    itemKind: "numeric",
    guessOverride: null,
    slipOverride: null,
    phase: "diagnostic",
    outcome,
    gradedCorrectness: outcome === "correct" ? 1 : 0,
    gradedBy: outcome === "dont-know" ? "none" : "cas",
    firstErrorStep: null,
    misconceptionIds: [],
    hintsUsed: 0,
    timeTakenMs: null,
    afterInstruction: false,
    pPredBefore: 0.5,
    sessionId: "session-1",
    ...overrides,
  };
}

/** A mastery snapshot row with only the probability (and anything else given) set. */
export function snapshotRow(skillId: string, probability: number, extra: Partial<SkillMasterySnapshot> = {}): SkillMasterySnapshot {
  return {
    skillId,
    probability,
    status: "uncertain",
    knowledge: probability >= 0.8 ? "known" : probability <= 0.2 ? "unknown" : "uncertain",
    directAttempts: 0,
    unaidedAttempts: 0,
    distinctUnaidedItems: 0,
    activeMisconceptionIds: [],
    lastEvidenceId: null,
    lastUpdatedAt: null,
    lastDirectAttemptAt: null,
    ...extra,
  };
}

export function assertClose(actual: number, expected: number, tolerance = 1e-9, message?: string): void {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${message ? `${message}: ` : ""}expected ${expected}, got ${actual} (off by ${Math.abs(actual - expected)})`);
  }
}
