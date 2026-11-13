// Offline checks of replay (the mastery cache rebuilt from evidence), edge
// violations, and the LearnerModel facade that records attempts live, all
// against temp databases.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { learnerModelParameters } from "../src/learner/learnerParameters.js";
import { LearnerModel, type RecordAttemptInput } from "../src/learner/learnerModel.js";
import { LearnerStore } from "../src/learner/learnerStore.js";
import type { EvidenceRecord } from "../src/learner/learnerTypes.js";
import { logOdds } from "../src/learner/skillProbabilities.js";
import { replayEvidence } from "../src/learner/replay.js";
import { summarizeEdgeViolations } from "../src/learner/edgeViolations.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";
import {
  assertClose,
  evidenceRow,
  lateralEntryGraph,
  lateralEntryRouteId,
  steppingClock,
  temporaryDatabasePath,
} from "./learnerTestFixtures.js";

const student = { studentId: "stu-TEST", track: "diploma-to-engineering" as const, routeId: lateralEntryRouteId };
const rightCasLogLR = Math.log(0.88 / 0.03);

function replay(evidence: EvidenceRecord[], parameters = defaultLearnerModelParameters) {
  return replayEvidence({ student, evidence, graph: lateralEntryGraph(), parameters });
}

/** A placement sitting, a held-out question, then tutoring. */
function sampleEvidence(): EvidenceRecord[] {
  return [
    evidenceRow({ evidenceId: 1, skillId: "FUNC.BASICS" }),
    evidenceRow({ evidenceId: 2, skillId: "CALC.LIMIT", outcome: "dont-know" }),
    evidenceRow({ evidenceId: 3, skillId: "ALG.LINEAR", outcome: "incorrect", itemKind: "mcq" }),
    evidenceRow({ evidenceId: 4, skillId: "ALG.QUAD" }),
    evidenceRow({ evidenceId: 5, skillId: "CALC.DERIV", phase: "held-out" }),
    evidenceRow({ evidenceId: 6, skillId: "CALC.LIMIT", phase: "tutor", sessionId: "session-2", afterInstruction: true }),
    evidenceRow({ evidenceId: 7, skillId: "CALC.LIMIT", phase: "tutor", sessionId: "session-2", itemId: "CALC.LIMIT.item2", hintsUsed: 1 }),
    evidenceRow({
      evidenceId: 8,
      skillId: "CALC.LIMIT",
      phase: "tutor",
      sessionId: "session-2",
      itemKind: "worked",
      outcome: "partial",
      gradedCorrectness: 0.6,
      gradedBy: "claude",
      misconceptionIds: ["M.LIMIT-IS-VALUE"],
    }),
  ];
}

test("replay is deterministic and runs in evidence-ID order whatever order rows arrive in", () => {
  const first = replay(sampleEvidence());
  const second = replay(sampleEvidence());
  const shuffled = replay([...sampleEvidence()].reverse());
  for (const other of [second, shuffled]) {
    assert.deepEqual([...other.mastery], [...first.mastery]);
    assert.deepEqual(other.predictions, first.predictions);
    assert.deepEqual(other.violations, first.violations);
  }
  assert.deepEqual(first.predictions.map((prediction) => prediction.evidenceId), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("replay: the first answer, by hand", () => {
  const result = replay([evidenceRow({ evidenceId: 1, skillId: "FUNC.BASICS" })]);
  // FUNC.BASICS is a route gap (prior 0.30): P(correct) = 0.3·0.88 + 0.7·0.03 = 0.285, posterior 0.264 / 0.285.
  assertClose(result.predictions[0].pPredBefore, 0.285);
  assertClose(result.mastery.get("FUNC.BASICS")!.probability, 0.264 / 0.285);
  // Its prerequisite ALG.LINEAR (taught, 0.75) gains κ = 0.6 of the log-LR; ALG.EXPR two hops, 0.42.
  assertClose(logOdds(result.mastery.get("ALG.LINEAR")!.probability), logOdds(0.75) + 0.6 * rightCasLogLR);
  assertClose(logOdds(result.mastery.get("ALG.EXPR")!.probability), logOdds(0.75) + 0.42 * rightCasLogLR);
  // A success never reaches what stands on it.
  assert.equal(result.mastery.get("CALC.LIMIT")!.probability, 0.3);
  assert.equal(result.mastery.get("CALC.LIMIT")!.lastEvidenceId, null);
  assert.equal(result.mastery.get("ALG.LINEAR")!.lastEvidenceId, 1);
});

test("replay: a held-out question is predicted and logged, and changes nothing", () => {
  const withoutHeldOut = replay(sampleEvidence().filter((evidence) => evidence.phase !== "held-out"));
  const withHeldOut = replay(sampleEvidence());
  const heldOutPrediction = withHeldOut.predictions.find((prediction) => prediction.evidenceId === 5)!;
  // CALC.DERIV after ids 1–4: its prediction comes from its probability at that point.
  assert.ok(heldOutPrediction.pPredBefore > 0 && heldOutPrediction.pPredBefore < 1);
  const derivative = withHeldOut.mastery.get("CALC.DERIV")!;
  assert.equal(derivative.directAttempts, 0);
  assert.equal(derivative.probability, withoutHeldOut.mastery.get("CALC.DERIV")!.probability);
});

test("replay: counts, misconceptions and statuses come out of the evidence", () => {
  const limit = replay(sampleEvidence()).mastery.get("CALC.LIMIT")!;
  assert.equal(limit.directAttempts, 4);
  assert.equal(limit.unaidedAttempts, 3, "the hinted attempt earns no credit");
  assert.equal(limit.distinctUnaidedItems, 1);
  assert.deepEqual(limit.activeMisconceptionIds, ["M.LIMIT-IS-VALUE"]);
  assert.equal(limit.status, "learning");
  assert.equal(limit.lastDirectAttemptAt, sampleEvidence()[7].recordedAt);
});

test("replay: inference alone never masters a skill", () => {
  const evidence = Array.from({ length: 30 }, (_, index) =>
    evidenceRow({ evidenceId: index + 1, skillId: "BE.PARTIAL", phase: "tutor", itemId: `BE.PARTIAL.item${index % 3}` }),
  );
  const result = replay(evidence);
  assert.equal(result.mastery.get("BE.PARTIAL")!.status, "mastered");
  const derivative = result.mastery.get("CALC.DERIV")!;
  assert.ok(derivative.probability <= 0.9, `capped at 0.90, got ${derivative.probability}`);
  assert.equal(derivative.status, "known");
});

test("replay: a skill the graph no longer has is still kept, and named", () => {
  const result = replay([evidenceRow({ evidenceId: 1, skillId: "OLD.REMOVED.SKILL" })]);
  assert.deepEqual(result.skillsMissingFromGraph, ["OLD.REMOVED.SKILL"]);
  assertClose(result.mastery.get("OLD.REMOVED.SKILL")!.probability, 0.88 / 0.91, 1e-9, "from the default prior 0.5");
});

test("violations: B right while its essential prerequisite A was wrong, in either order", () => {
  const result = replay([
    evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect" }),
    evidenceRow({ evidenceId: 2, skillId: "ALG.QUAD" }),
    evidenceRow({ evidenceId: 3, skillId: "FUNC.BASICS" }),
    evidenceRow({ evidenceId: 4, skillId: "ARITH.FRAC", outcome: "dont-know" }),
    evidenceRow({ evidenceId: 5, skillId: "ALG.EXPR" }),
  ]);
  assert.deepEqual(
    result.violations.map((violation) => [violation.prerequisiteSkillId, violation.dependentSkillId, violation.prerequisiteEvidenceId, violation.dependentEvidenceId]),
    [
      ["ALG.LINEAR", "ALG.QUAD", 1, 2],
      ["ALG.LINEAR", "FUNC.BASICS", 1, 3],
      ["ARITH.FRAC", "ALG.EXPR", 4, 5],
    ],
  );
  // ALG.EXPR right after ALG.LINEAR wrong is fine: EXPR is the prerequisite there.
  const reverse = replay([
    evidenceRow({ evidenceId: 1, skillId: "FUNC.BASICS" }),
    evidenceRow({ evidenceId: 2, skillId: "ALG.LINEAR", outcome: "incorrect" }),
  ]);
  assert.deepEqual(reverse.violations.map((violation) => [violation.prerequisiteSkillId, violation.dependentSkillId]), [["ALG.LINEAR", "FUNC.BASICS"]]);
});

test("violations: not for helpful edges, hinted answers, tutor sessions or different sessions", () => {
  const cases: EvidenceRecord[][] = [
    // CALC.DERIV requires ALG.QUAD only helpfully.
    [evidenceRow({ evidenceId: 1, skillId: "ALG.QUAD", outcome: "incorrect" }), evidenceRow({ evidenceId: 2, skillId: "CALC.DERIV" })],
    [evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect" }), evidenceRow({ evidenceId: 2, skillId: "ALG.QUAD", hintsUsed: 2 })],
    [
      evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect", phase: "tutor" }),
      evidenceRow({ evidenceId: 2, skillId: "ALG.QUAD", phase: "tutor" }),
    ],
    [evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect" }), evidenceRow({ evidenceId: 2, skillId: "ALG.QUAD", sessionId: "session-2" })],
    [evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect", sessionId: null }), evidenceRow({ evidenceId: 2, skillId: "ALG.QUAD", sessionId: null })],
    // A later right answer to A in the same session replaces the wrong one.
    [
      evidenceRow({ evidenceId: 1, skillId: "ALG.LINEAR", outcome: "incorrect" }),
      evidenceRow({ evidenceId: 2, skillId: "ALG.LINEAR" }),
      evidenceRow({ evidenceId: 3, skillId: "ALG.QUAD" }),
    ],
  ];
  for (const [index, evidence] of cases.entries()) assert.deepEqual(replay(evidence).violations, [], `case ${index}`);
});

test("violations are summarized per edge for a person to review", () => {
  const violation = (studentId: string, prerequisiteSkillId: string, dependentSkillId: string) => ({
    studentId,
    prerequisiteSkillId,
    dependentSkillId,
    prerequisiteEvidenceId: 1,
    dependentEvidenceId: 2,
    sessionId: "s",
    edgeConf: 0.9,
    detectedAt: "2026-11-13T09:00:00.000Z",
  });
  assert.deepEqual(
    summarizeEdgeViolations([violation("s1", "A", "B"), violation("s2", "A", "B"), violation("s1", "A", "B"), violation("s1", "C", "D")]),
    [
      { prerequisiteSkillId: "A", dependentSkillId: "B", violationCount: 3, studentCount: 2, edgeConf: 0.9 },
      { prerequisiteSkillId: "C", dependentSkillId: "D", violationCount: 1, studentCount: 1, edgeConf: 0.9 },
    ],
  );
});

// MARK: The model, live

function openModel(databasePath = temporaryDatabasePath(), parameters = defaultLearnerModelParameters) {
  const now = steppingClock();
  const store = new LearnerStore(databasePath, { now });
  const model = new LearnerModel({ store, graph: lateralEntryGraph(), parameters, now });
  return { store, model, databasePath };
}

/** A placement sitting (with a held-out question), then a tutor session, through the model. */
function recordSampleSessions(model: LearnerModel, store: LearnerStore, studentId: string): void {
  const placement = store.startPlacement({ studentId });
  const sitting = store.startSession({ studentId, kind: "placement", placementId: placement.placementId });
  const diagnostic = (skillId: string, outcome: RecordAttemptInput["outcome"], extra: Partial<RecordAttemptInput> = {}) =>
    model.recordAttempt({
      studentId,
      skillId,
      itemId: `${skillId}.q1`,
      itemKind: "numeric",
      phase: "diagnostic",
      outcome,
      gradedBy: outcome === "dont-know" ? "none" : "cas",
      sessionId: sitting.sessionId,
      ...extra,
    });
  diagnostic("FUNC.BASICS", "correct");
  diagnostic("CALC.LIMIT", "dont-know");
  diagnostic("ALG.LINEAR", "incorrect", { itemKind: "mcq", gradedBy: "answer-key" });
  diagnostic("ALG.QUAD", "correct");
  diagnostic("CALC.DERIV", "correct", { phase: "held-out" });
  store.finishPlacement(placement.placementId, { status: "finished", result: { known: ["ALG.QUAD"] } });
  store.endSession(sitting.sessionId);

  const tutoring = store.startSession({ studentId, kind: "tutor" });
  const practise = (itemId: string, outcome: RecordAttemptInput["outcome"], extra: Partial<RecordAttemptInput> = {}) =>
    model.recordAttempt({
      studentId,
      skillId: "CALC.LIMIT",
      itemId,
      itemKind: "expression",
      phase: "tutor",
      outcome,
      gradedBy: "cas",
      sessionId: tutoring.sessionId,
      ...extra,
    });
  practise("CALC.LIMIT.q1", "incorrect", { afterInstruction: true, misconceptionIds: ["M.LIMIT-IS-VALUE"] });
  practise("CALC.LIMIT.q2", "partial", { itemKind: "worked", gradedBy: "claude", gradedCorrectness: 0.6, afterInstruction: true });
  practise("CALC.LIMIT.q3", "correct", { afterInstruction: true, hintsUsed: 1 });
  practise("CALC.LIMIT.q1", "correct", { timeTakenMs: 41_500 });
}

test("recording live gives exactly the cache a rebuild from evidence gives", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  recordSampleSessions(model, store, studentId);
  const liveMastery = store.listMastery(studentId);
  const liveViolations = store.listEdgeViolations({ studentId }).map(({ violationId, ...violation }) => violation);
  assert.equal(liveMastery.length, lateralEntryGraph().skills().length);
  assert.ok(liveViolations.length > 0, "ALG.QUAD right after ALG.LINEAR wrong");

  const rebuilt = model.rebuild(studentId);
  assert.deepEqual(store.listMastery(studentId), liveMastery);
  assert.deepEqual(store.listEdgeViolations({ studentId }).map(({ violationId, ...violation }) => violation), liveViolations);
  // Every stored prediction is what the replay predicts, to the last bit.
  for (const prediction of rebuilt.predictions) assert.equal(prediction.pPredBefore, prediction.recordedPPredBefore);
  store.close();
});

test("the recorded prediction is the one asked for just before", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const predicted = model.predictCorrect(studentId, { skillId: "FUNC.BASICS", itemKind: "numeric", phase: "diagnostic" });
  assertClose(predicted, 0.285);
  const result = model.recordAttempt({
    studentId,
    skillId: "FUNC.BASICS",
    itemId: "FUNC.BASICS.q1",
    itemKind: "numeric",
    phase: "diagnostic",
    outcome: "correct",
    gradedBy: "cas",
  });
  assert.equal(result.pPredBefore, predicted);
  assert.equal(result.evidence.pPredBefore, predicted);
  assert.equal(result.update, "placement");
  assert.deepEqual(result.probabilityChanges.map((change) => change.skillId), ["FUNC.BASICS", "ALG.EXPR", "ALG.LINEAR", "ARITH.FRAC"]);
  assert.ok(result.changedSkills.some((row) => row.skillId === "ALG.LINEAR"));
  assert.ok(!result.changedSkills.some((row) => row.skillId === "TRIG.RATIOS"));
  // Learning only after instruction, and only in tutoring.
  assertClose(
    model.predictCorrect(studentId, { skillId: "CALC.LIMIT", itemKind: "numeric", phase: "tutor", afterInstruction: true }),
    0.37 * 0.88 + 0.63 * 0.03,
  );
  assertClose(model.predictCorrect(studentId, { skillId: "CALC.LIMIT", itemKind: "numeric", phase: "diagnostic", afterInstruction: true }), 0.285);
  store.close();
});

test("new parameters re-derive every cache from the same evidence, which stays untouched", () => {
  const databasePath = temporaryDatabasePath();
  const first = openModel(databasePath);
  const { studentId } = first.model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  recordSampleSessions(first.model, first.store, studentId);
  const evidenceBefore = first.store.listEvidence(studentId);
  const masteryBefore = first.store.listMastery(studentId);
  first.store.close();

  const sameParameters = openModel(databasePath);
  assert.deepEqual(sameParameters.model.rebuildStaleStudents(), []);
  assert.deepEqual([...sameParameters.model.snapshot(studentId).values()].map((row) => row.probability), masteryBefore.map((row) => row.probability));
  sameParameters.store.close();

  const retuned = openModel(databasePath, learnerModelParameters({ placementPropagation: { kappa: 0.3 } }));
  assert.deepEqual(retuned.model.rebuildStaleStudents(), [studentId]);
  assert.deepEqual(retuned.model.rebuildStaleStudents(), []);
  assert.deepEqual(retuned.store.listEvidence(studentId), evidenceBefore);
  const expressionsBefore = masteryBefore.find((row) => row.skillId === "ALG.EXPR")!.probability;
  const expressionsAfter = retuned.store.getMastery(studentId, "ALG.EXPR")!.probability;
  assert.ok(expressionsAfter < expressionsBefore, "weaker propagation raises the inferred skill less");
  retuned.store.close();
});

test("tutoring to mastery, then a failed review sends it back to learning", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = store.startSession({ studentId, kind: "tutor" });
  const practise = (itemId: string, outcome: RecordAttemptInput["outcome"], phase: RecordAttemptInput["phase"] = "tutor") =>
    model.recordAttempt({ studentId, skillId: "CALC.LIMIT", itemId, itemKind: "numeric", phase, outcome, gradedBy: "cas", sessionId: session.sessionId });
  assert.equal(practise("q1", "correct").skill.status, "learning");
  assert.equal(practise("q2", "correct").skill.status, "learning");
  assert.deepEqual(model.masteryCheck(studentId, "CALC.LIMIT").unmetRequirements, ["unaidedAttempts"], "one more unaided problem");
  const third = practise("q1", "correct").skill;
  assert.equal(third.status, "mastered");
  assert.equal(third.unaidedAttempts, 3);
  assert.equal(third.distinctUnaidedItems, 2);
  assert.equal(practise("q3", "incorrect", "review").skill.status, "learning");
  store.close();
});

test("a mastered skill whose review card is due reads as due", () => {
  const { store, model, databasePath } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  for (const itemId of ["q1", "q2", "q1"]) {
    model.recordAttempt({ studentId, skillId: "ALG.EXPR", itemId, itemKind: "numeric", phase: "tutor", outcome: "correct", gradedBy: "cas" });
  }
  // Phase 6 writes FSRS cards; here one is written by hand.
  const raw = new DatabaseSync(databasePath);
  raw
    .prepare("INSERT INTO fsrs_cards (student_id, skill_id, due_at, card_json, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(studentId, "ALG.EXPR", "2026-11-20T00:00:00.000Z", "{}", "2026-11-13T10:00:00.000Z");
  raw.close();
  assert.equal(model.snapshot(studentId, { at: new Date("2026-11-19T00:00:00Z") }).get("ALG.EXPR")!.status, "mastered");
  assert.equal(model.snapshot(studentId, { at: new Date("2026-11-21T00:00:00Z") }).get("ALG.EXPR")!.status, "due");
  store.close();
});

test("the model chooses the next skill and the prerequisite probe from live data", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  // Priors alone: fractions, expressions, linear equations and derivatives are taught (0.75), not known.
  assert.deepEqual(model.outerFringe(studentId), ["ARITH.FRAC"]);
  const sitting = store.startSession({ studentId, kind: "placement" });
  for (const skillId of ["ARITH.FRAC", "ALG.EXPR", "ALG.LINEAR"]) {
    model.recordAttempt({ studentId, skillId, itemId: `${skillId}.q1`, itemKind: "numeric", phase: "diagnostic", outcome: "correct", gradedBy: "cas", sessionId: sitting.sessionId });
  }
  assert.deepEqual(model.outerFringe(studentId), ["ALG.QUAD", "FUNC.BASICS"]);
  assert.deepEqual(model.innerFringe(studentId), ["ALG.LINEAR"]);
  assert.equal(model.chooseNextSkill(studentId)?.skillId, "ALG.QUAD", "one goal each: the lower grade wins");
  assert.equal(model.snapshot(studentId).get("FUNC.BASICS")!.status, "ready");
  assert.equal(model.snapshot(studentId).get("TRIG.RATIOS")!.status, "ready", "outside the route, but ready all the same");

  const tutoring = store.startSession({ studentId, kind: "tutor" });
  for (const itemId of ["q1", "q2"]) {
    model.recordAttempt({ studentId, skillId: "CALC.DERIV", itemId, itemKind: "numeric", phase: "tutor", outcome: "incorrect", gradedBy: "cas", sessionId: tutoring.sessionId });
  }
  assert.equal(model.needsPrerequisiteProbe(studentId, "CALC.DERIV", { sessionId: tutoring.sessionId }), true);
  assert.equal(model.needsPrerequisiteProbe(studentId, "CALC.DERIV", { sessionId: sitting.sessionId }), false);
  assert.equal(model.choosePrerequisiteProbe(studentId, "CALC.DERIV")?.skillId, "CALC.LIMIT");
  store.close();
});

test("a new route re-derives the priors from the same evidence", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "board-switch", routeId: null });
  assert.equal(model.snapshot(studentId).get("FUNC.BASICS")!.probability, 0.5);
  assert.deepEqual(model.goalSkillIds(studentId), []);
  model.changeRoute(studentId, { track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  assert.equal(model.snapshot(studentId).get("FUNC.BASICS")!.probability, 0.3);
  assert.equal(store.getMastery(studentId, "FUNC.BASICS")!.probability, 0.3);
  assert.equal(model.routePriors(studentId).routeFound, true);
  store.close();
});

test("a refused attempt writes nothing and leaves the model working", () => {
  const { store, model } = openModel();
  const { studentId } = model.enrollStudent({ track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const other = model.enrollStudent({ track: "board-switch" });
  const otherSession = store.startSession({ studentId: other.studentId, kind: "tutor" });
  const base: RecordAttemptInput = { studentId, skillId: "ALG.EXPR", itemId: "q1", itemKind: "numeric", phase: "tutor", outcome: "correct", gradedBy: "cas" };
  assert.throws(() => model.recordAttempt({ ...base, phase: "diagnostic", afterInstruction: true }), /placement assumes no learning/);
  assert.throws(() => model.recordAttempt({ ...base, outcome: "dont-know" }), /"none" exactly when/);
  assert.throws(() => model.recordAttempt({ ...base, phase: "practice" as never }), /phase must be one of/);
  assert.throws(() => model.recordAttempt({ ...base, guessOverride: 0.95 }), /guess \+ slip/);
  assert.throws(() => model.recordAttempt({ ...base, hintsUsed: -1 }), /hintsUsed/);
  assert.throws(() => model.recordAttempt({ ...base, outcome: "partial", gradedBy: "claude" }), /needs its graded correctness/);
  assert.throws(() => model.recordAttempt({ ...base, sessionId: otherSession.sessionId }), /isn't stu-/);
  assert.throws(() => model.recordAttempt({ ...base, studentId: "stu-NOBODY" }), /no student/);
  assert.throws(() => model.recordAttempt({ ...base, skillId: "NOT.IN.GRAPH" }), /the graph has no skill NOT.IN.GRAPH/);
  assert.throws(
    () => new LearnerModel({ store, graph: lateralEntryGraph(), parameters: { ...defaultLearnerModelParameters, knowledge: { knownAtOrAbove: 0.3, unknownAtOrBelow: 0.4 } } }),
    /unknownAtOrBelow must be below/,
  );
  assert.equal(store.latestEvidenceId(studentId), null);
  assert.equal(model.recordAttempt(base).evidence.evidenceId, 1);
  assert.equal(store.getMastery(studentId, "ALG.EXPR")!.directAttempts, 1);
  store.close();
});
