// The learning runtime (learning/learningRuntime.ts): opening the store,
// loading and reloading the graph in each of its states, the one local
// student, the exam date and erasure. Temp folders only.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { LearningCommandError } from "../src/learning/learningProtocol.js";
import { daysUntil, isIsoDate, LearningRuntime, learnerProfileFileName, protocolTrackFor } from "../src/learning/learningRuntime.js";
import { tunedPlacementPropagation } from "../src/learner/placement.js";
import { fixtureGraphContent, fixtureRouteId, openFixtureRuntime, rewriteGraphFile, skeletonGraphContent } from "./learningTestFixtures.js";

function assertLearningError(work: () => unknown, code: string): void {
  assert.throws(work, (error: unknown) => error instanceof LearningCommandError && error.code === code);
}

test("a missing graph is a normal state: no graph, no model, a friendly message", () => {
  const { runtime } = openFixtureRuntime("missing");
  try {
    assert.equal(runtime.graphStatus.status, "missing");
    assert.equal(runtime.graph, null);
    assert.equal(runtime.learnerModel, null);
    assert.match(runtime.graphStatus.message ?? "", /isn't built yet/);
    assertLearningError(() => runtime.requireGraph(), "graph-missing");
    assertLearningError(() => runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId }), "graph-missing");
    assert.equal(runtime.localStudent(), null);
    assertLearningError(() => runtime.requireStudent(), "no-student");
    assert.deepEqual(runtime.refreshGraph(), { changed: false });
  } finally {
    runtime.close();
  }
});

test("a skeleton graph loads as 'building': readable, but nobody can enrol yet", () => {
  const { runtime } = openFixtureRuntime(skeletonGraphContent());
  try {
    assert.equal(runtime.graphStatus.status, "building");
    assert.equal(runtime.graphStatus.counts?.skills, 6);
    assert.equal(runtime.graphStatus.counts?.routes, 0);
    assert.ok(runtime.requireGraph({ ready: false }).skill("ALG.LIN.SOLVE"));
    assert.ok(runtime.learnerModel, "the model works on a skeleton too");
    assertLearningError(() => runtime.requireGraph(), "graph-not-ready");
    assertLearningError(() => runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId }), "graph-not-ready");
  } finally {
    runtime.close();
  }
});

test("the fixture graph is ready, with lookups, the placement item bank and the tuned parameters", () => {
  const { runtime } = openFixtureRuntime();
  try {
    const status = runtime.graphStatus;
    assert.equal(status.status, "ready");
    assert.equal(status.message, null);
    assert.equal(status.contentHash, fixtureGraphContent().contentHash);
    assert.match(status.graphVersion ?? "", /^sha256:/);
    assert.deepEqual(status.counts, { strands: 2, clusters: 3, skills: 6, stubs: 1, edges: 5, items: 15, routes: 1 });
    const graph = runtime.requireGraph();
    assert.equal(graph.skill("ALG.LIN.SOLVE")?.gradeLabel, "Class 8");
    assert.equal(graph.gradableItemsForSkill("ALG.LIN.SOLVE").length, 3);
    assert.equal(graph.misconception("MIS.ALG.LIN.SOLVE.SIGN-CHANGE")?.skillId, "ALG.LIN.SOLVE");
    assert.equal(graph.route(fixtureRouteId)?.track, "lateral");
    assert.ok(graph.placementItemBank().item("ALG.LIN.SOLVE.I3"));
    assert.deepEqual(runtime.parameters.placementPropagation, { ...tunedPlacementPropagation });
  } finally {
    runtime.close();
  }
});

test("enrolment creates the one local student, then changes their route; a reopen finds them again", () => {
  const { runtime, databasePath, graphFilePath, folder } = openFixtureRuntime();
  let studentId: string;
  try {
    const first = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    assert.equal(first.created, true);
    assert.equal(first.student.track, "diploma-to-engineering");
    assert.equal(protocolTrackFor(first.student.track), "lateral");
    studentId = first.student.studentId;
    const again = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    assert.equal(again.created, false);
    assert.equal(again.student.studentId, studentId);
    assert.equal(runtime.store.listStudents().length, 1);
    assertLearningError(() => runtime.enrolLocalStudent({ track: "lateral", routeId: "no-such-route" }), "unknown-route");
    assertLearningError(() => runtime.enrolLocalStudent({ track: "catch-up", routeId: fixtureRouteId }), "invalid-request");
    assert.ok(runtime.requireModel().snapshot(studentId).get("ALG.QUAD.FACTOR"));
  } finally {
    runtime.close();
  }
  const reopened = LearningRuntime.open({ databasePath, graphFilePath, log: () => {} });
  try {
    assert.equal(reopened.localStudent()?.studentId, studentId);
    assert.ok(fs.existsSync(path.join(path.dirname(databasePath), learnerProfileFileName)));
  } finally {
    reopened.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a changed graph.json is reloaded on refresh; a broken one keeps the graph already loaded", () => {
  const { runtime, graphFilePath } = openFixtureRuntime();
  try {
    const generation = runtime.generation;
    assert.deepEqual(runtime.refreshGraph(), { changed: false });
    const changed = { ...fixtureGraphContent(), contentHash: "sha256:changed" };
    rewriteGraphFile(graphFilePath, changed);
    assert.deepEqual(runtime.refreshGraph(), { changed: true });
    assert.equal(runtime.graphStatus.contentHash, "sha256:changed");
    assert.equal(runtime.generation, generation + 1);

    fs.writeFileSync(graphFilePath, "{ half written");
    assert.deepEqual(runtime.refreshGraph(), { changed: false });
    assert.equal(runtime.graphStatus.status, "ready");
    assert.equal(runtime.graph?.contentHash, "sha256:changed");

    rewriteGraphFile(graphFilePath, skeletonGraphContent());
    assert.deepEqual(runtime.refreshGraph(), { changed: true });
    assert.equal(runtime.graphStatus.status, "building");

    fs.rmSync(graphFilePath);
    assert.deepEqual(runtime.refreshGraph(), { changed: true });
    assert.equal(runtime.graphStatus.status, "missing");
    assert.equal(runtime.learnerModel, null);
  } finally {
    runtime.close();
  }
});

test("a graph in a format this bridge doesn't read is 'unreadable', not a crash", () => {
  const { runtime } = openFixtureRuntime({ ...fixtureGraphContent(), formatVersion: 99 });
  try {
    assert.equal(runtime.graphStatus.status, "unreadable");
    assertLearningError(() => runtime.requireGraph(), "graph-missing");
  } finally {
    runtime.close();
  }
});

test("the exam date is kept with the student, counted in whole local days, and can be cleared", () => {
  const { runtime } = openFixtureRuntime("fixture", () => new Date(2026, 10, 13, 22, 30));
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    assert.equal(runtime.exam(student.studentId), null);
    assert.deepEqual(runtime.setExam(student.studentId, "2026-12-01", "  Maths 1 end-sem "), { date: "2026-12-01", label: "Maths 1 end-sem", daysLeft: 18 });
    assert.equal(runtime.exam(student.studentId)?.daysLeft, 18);
    assertLearningError(() => runtime.setExam(student.studentId, "2026-02-30", null), "invalid-request");
    assert.equal(runtime.setExam(student.studentId, null, null), null);
    assert.equal(daysUntil("2026-11-13", new Date(2026, 10, 13, 0, 1)), 0);
    assert.equal(daysUntil("2026-11-10", new Date(2026, 10, 13, 12)), -3);
    assert.equal(isIsoDate("2027-02-29"), false);
    assert.equal(isIsoDate("2028-02-29"), true);
  } finally {
    runtime.close();
  }
});

test("erasing removes the local student, their evidence and their exam date", () => {
  const { runtime } = openFixtureRuntime();
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    runtime.setExam(student.studentId, "2026-12-01", null);
    runtime.requireModel().recordAttempt({
      studentId: student.studentId,
      skillId: "ALG.LIN.SOLVE",
      itemId: "ALG.LIN.SOLVE.I1",
      itemKind: "solutions",
      phase: "tutor",
      outcome: "correct",
      gradedBy: "cas",
    });
    runtime.store.saveFsrsCard({ studentId: student.studentId, skillId: "ALG.LIN.SOLVE", dueAt: new Date("2026-11-12T00:00:00Z"), card: { stability: 1 } });
    assert.deepEqual([...runtime.store.dueReviewSkillIds(student.studentId, new Date("2026-11-13T00:00:00Z"))], ["ALG.LIN.SOLVE"]);
    assert.deepEqual(runtime.eraseLocalStudent(), { erased: true, evidenceRowsRemoved: 1 });
    assert.equal(runtime.localStudent(), null);
    assert.equal(runtime.profileForExport().examsByStudentId[student.studentId], undefined);
    assert.deepEqual(runtime.eraseLocalStudent(), { erased: false, evidenceRowsRemoved: 0 });
    const fresh = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    assert.equal(fresh.created, true);
    assert.notEqual(fresh.student.studentId, student.studentId);
  } finally {
    runtime.close();
  }
});
