// Offline checks of the session planner (plan §6.4; §5 rules 13, 14, 15, 20).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  interleaveReviews,
  planTutorSession,
  remediationCapStatus,
  syllabusCoverage,
  type PlannedSegment,
  type SessionPlannerInput,
} from "../src/tutor/sessionPlanner.js";
import { knownRow, masteryRow, snapshotOf, tutorGoalSkillIds, tutorGraph } from "./tutorTestFixtures.js";

const now = new Date("2026-11-13T15:00:00.000Z");
const graph = tutorGraph();

/**
 * Fractions and linear equations known; expressions and ratios learned
 * earlier and practised days ago; quadratics ready (both prerequisites
 * known); the rest not yet.
 */
function typicalSnapshot() {
  return snapshotOf([
    knownRow("NUM.FRAC", 0.97, { status: "mastered", directAttempts: 4, lastDirectAttemptAt: "2026-11-05T10:00:00.000Z" }),
    knownRow("ALG.LIN", 0.92),
    knownRow("ALG.EXPR", 0.9, { status: "mastered", directAttempts: 3, lastDirectAttemptAt: "2026-11-10T10:00:00.000Z" }),
    masteryRow("ALG.QUAD", { probability: 0.4, status: "ready" }),
    masteryRow("CALC.DIFF", { probability: 0.2, status: "unknown", knowledge: "unknown" }),
    knownRow("TRIG.RATIO", 0.85, { status: "mastered", directAttempts: 3, lastDirectAttemptAt: "2026-11-08T10:00:00.000Z" }),
    masteryRow("TRIG.IDENT", { probability: 0.45, status: "ready" }),
  ]);
}

function plan(overrides: Partial<SessionPlannerInput> = {}) {
  return planTutorSession({ graph, snapshot: typicalSnapshot(), goalSkillIds: tutorGoalSkillIds, dueReviews: [], now, ...overrides });
}

const kinds = (segments: readonly PlannedSegment[]) => segments.map((segment) => `${segment.kind}:${"skillId" in segment ? segment.skillId : segment.skillIds.join("+")}`);

test("a plan is a quick win, reviews, new skills, one no-help problem and closing retrieval, in that order", () => {
  const result = plan({ dueReviews: [{ skillId: "TRIG.RATIO", dueAt: "2026-11-12T00:00:00.000Z" }], sessionMinutes: 45 });
  assert.deepEqual(kinds(result.segments), [
    "quick-win:ALG.LIN",
    "review:TRIG.RATIO",
    "new-skill:ALG.QUAD",
    "new-skill:TRIG.IDENT",
    "no-help-check:ALG.QUAD",
    "retrieval:ALG.QUAD+TRIG.IDENT+NUM.FRAC+ALG.EXPR",
  ]);
  const quickWin = result.segments[0];
  assert.equal(quickWin.kind === "quick-win" && quickWin.reason, "prerequisite-of-todays-skill", "the warm-up leads into today's skill");
  assert.ok(result.estimatedMinutes <= 45, `${result.estimatedMinutes} minutes`);
});

test("due reviews take at most 30% of the session; the rest wait, with a note", () => {
  const dueReviews = ["NUM.FRAC", "ALG.EXPR", "TRIG.RATIO", "ALG.LIN"].map((skillId) => ({ skillId }));
  const result = plan({ dueReviews, sessionMinutes: 30 });
  const reviews = result.segments.filter((segment) => segment.kind === "review");
  assert.equal(reviews.length, 3, "30% of 30 minutes is 9 minutes: three 3-minute reviews");
  assert.ok(reviews.reduce((total, segment) => total + segment.estimatedMinutes, 0) <= 0.3 * 30);
  assert.ok(result.notes.some((note) => /1 due review waits/.test(note)), result.notes.join(" | "));
});

test("reviews are interleaved: never two from one cluster in a row, a look-alike from the same strand next", () => {
  const ordered = interleaveReviews(
    [{ skillId: "TRIG.RATIO" }, { skillId: "TRIG.RATIO" }, { skillId: "ALG.LIN" }, { skillId: "TRIG.IDENT" }, { skillId: "ALG.EXPR" }],
    graph,
  );
  assert.deepEqual(ordered.map((review) => review.skillId), ["TRIG.RATIO", "TRIG.IDENT", "TRIG.RATIO", "ALG.LIN", "ALG.EXPR"]);
});

test("a second new skill comes from a different cluster, and only when the time allows", () => {
  assert.equal(plan({ sessionMinutes: 30 }).segments.filter((segment) => segment.kind === "new-skill").length, 1);
  const long = plan({ sessionMinutes: 60 }).segments.filter((segment) => segment.kind === "new-skill");
  assert.equal(long.length, 2);
  assert.notEqual(graph.skill(long[0].skillId)!.cluster, graph.skill(long[1].skillId)!.cluster);
});

test("a skill deferred by the remediation cap isn't one of today's new skills (rule 15)", () => {
  const result = plan({ deferredSkillIds: new Set(["ALG.QUAD"]) });
  assert.deepEqual(result.segments.filter((segment) => segment.kind === "new-skill").map((segment) => segment.skillId), ["TRIG.IDENT"]);
  assert.ok(result.notes.some((note) => note.includes("ALG.QUAD")));
});

test("the skill left part-way last time goes first while it's still ready", () => {
  const result = plan({ resumeSkillId: "TRIG.IDENT" });
  assert.equal(result.segments.find((segment) => segment.kind === "new-skill")?.skillId, "TRIG.IDENT");
});

test("a fresh skill gets the full path's time; one started before gets less", () => {
  const snapshot = new Map(typicalSnapshot());
  snapshot.set("ALG.QUAD", masteryRow("ALG.QUAD", { probability: 0.5, status: "learning", directAttempts: 2, lastDirectAttemptAt: "2026-11-12T10:00:00.000Z" }));
  const result = planTutorSession({ graph, snapshot, goalSkillIds: tutorGoalSkillIds, dueReviews: [], now });
  const segment = result.segments.find((entry) => entry.kind === "new-skill" && entry.skillId === "ALG.QUAD");
  assert.equal(segment?.kind === "new-skill" && segment.fresh, false);
  assert.equal(segment?.estimatedMinutes, 7);
});

test("skills without practice items are never planned", () => {
  const result = plan({ hasPracticeItems: (skillId) => skillId !== "ALG.QUAD" && skillId !== "ALG.LIN" });
  assert.ok(!kinds(result.segments).some((entry) => entry.includes("ALG.QUAD") || entry.startsWith("quick-win:ALG.LIN")));
});

test("a brand-new student with nothing known gets a plan without a quick win, and says why", () => {
  const result = planTutorSession({ graph, snapshot: new Map(), goalSkillIds: tutorGoalSkillIds, dueReviews: [], now });
  assert.ok(!result.segments.some((segment) => segment.kind === "quick-win"));
  assert.ok(result.notes.some((note) => /No quick win/.test(note)));
  assert.equal(result.segments.find((segment) => segment.kind === "new-skill")?.skillId, "NUM.FRAC");
});

test("without a route there's nothing new to plan, and the plan says so instead of failing", () => {
  const result = planTutorSession({ graph, snapshot: typicalSnapshot(), goalSkillIds: [], dueReviews: [], now });
  assert.ok(!result.segments.some((segment) => segment.kind === "new-skill"));
  assert.ok(result.notes.some((note) => /no route/.test(note)));
});

test("retrieval asks about today's skills first, then earlier topics practised at least 8 hours ago, oldest first", () => {
  const snapshot = new Map(typicalSnapshot());
  // Practised an hour ago: too recent for spaced retrieval.
  snapshot.set("TRIG.RATIO", knownRow("TRIG.RATIO", 0.85, { status: "mastered", directAttempts: 3, lastDirectAttemptAt: "2026-11-13T14:00:00.000Z" }));
  const result = planTutorSession({ graph, snapshot, goalSkillIds: tutorGoalSkillIds, dueReviews: [], now, sessionMinutes: 30 });
  const retrieval = result.segments.find((segment) => segment.kind === "retrieval");
  assert.deepEqual(retrieval?.kind === "retrieval" && retrieval.skillIds, ["ALG.QUAD", "NUM.FRAC", "ALG.EXPR"]);
});

test("syllabus coverage counts the goal skills known, being learned and untouched, by cluster", () => {
  const snapshot = new Map(typicalSnapshot());
  snapshot.set("CALC.DIFF", masteryRow("CALC.DIFF", { status: "learning", directAttempts: 1 }));
  const coverage = syllabusCoverage(graph, snapshot, ["CALC.DIFF", "TRIG.IDENT", "TRIG.RATIO"]);
  assert.equal(coverage.goalSkillCount, 3);
  assert.equal(coverage.knownGoalSkillCount, 1);
  assert.equal(coverage.startedGoalSkillCount, 2);
  assert.deepEqual(
    coverage.clusters.map((cluster) => [cluster.cluster, cluster.known, cluster.learning, cluster.untouched]),
    [
      ["calculus.derivatives", 0, 1, 0],
      ["trigonometry.identities", 0, 0, 1],
      ["trigonometry.ratios", 1, 0, 0],
    ],
  );
});

test("the remediation cap: within for 5 minutes, wrap up from 5, move on from 7 (rule 15)", () => {
  const started = "2026-11-13T09:00:00.000Z";
  assert.deepEqual(remediationCapStatus(null, started), { status: "none", elapsedMs: 0 });
  assert.equal(remediationCapStatus(started, "2026-11-13T09:04:59.000Z").status, "within");
  assert.equal(remediationCapStatus(started, "2026-11-13T09:05:00.000Z").status, "wrap-up");
  assert.equal(remediationCapStatus(started, "2026-11-13T09:07:00.000Z").status, "move-on");
});

test("the same inputs always give the same plan", () => {
  assert.deepEqual(plan({ sessionMinutes: 45 }), plan({ sessionMinutes: 45 }));
});
