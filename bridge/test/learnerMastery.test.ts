// Offline checks of the mastery rule, statuses, the fringes, the next-skill
// choice and prerequisite probes (plan §6.2).

import assert from "node:assert/strict";
import { test } from "node:test";
import { createLearnerGraphView } from "../src/learner/graphView.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";
import type { AttemptOutcome } from "../src/learner/learnerTypes.js";
import {
  activeMisconceptionIds,
  checkMasteryRule,
  chooseNextSkill,
  choosePrerequisiteProbe,
  classifyKnowledge,
  failedAttemptsSinceLastCorrect,
  innerFringeSkillIds,
  masteryStatus,
  needsPrerequisiteProbe,
  outerFringeSkillIds,
  rankNextSkills,
  snapshotFromRows,
  type DirectAttemptSummary,
} from "../src/learner/mastery.js";
import { lateralEntryGraph, lateralEntryGraphData, snapshotRow } from "./learnerTestFixtures.js";

const masteryParameters = defaultLearnerModelParameters.mastery;
const probeParameters = defaultLearnerModelParameters.prerequisiteProbe;

let nextEvidenceId = 1;
function attempt(itemId: string, outcome: AttemptOutcome, extra: Partial<DirectAttemptSummary> = {}): DirectAttemptSummary {
  return {
    evidenceId: nextEvidenceId++,
    itemId,
    outcome,
    hintsUsed: 0,
    misconceptionIds: [],
    phase: "tutor",
    recordedAt: "2026-11-13T10:00:00.000Z",
    sessionId: "session-1",
    ...extra,
  };
}

/** Three clean right answers on two items. */
const cleanRun = () => [attempt("q1", "correct"), attempt("q2", "correct"), attempt("q1", "correct")];

test("mastery: p ≥ 0.95 with 3 unaided attempts on 2 items, the last right and no recent misconception", () => {
  const check = checkMasteryRule({ probability: 0.96, isGateway: false, directAttempts: cleanRun() }, masteryParameters);
  assert.deepEqual(check, { met: true, unmetRequirements: [], probabilityThreshold: 0.95, unaidedAttempts: 3, distinctUnaidedItems: 2 });
});

test("mastery: a gateway skill needs 0.98", () => {
  assert.deepEqual(checkMasteryRule({ probability: 0.96, isGateway: true, directAttempts: cleanRun() }, masteryParameters).unmetRequirements, [
    "probability",
  ]);
  assert.equal(checkMasteryRule({ probability: 0.981, isGateway: true, directAttempts: cleanRun() }, masteryParameters).met, true);
});

test("mastery: each requirement fails on its own", () => {
  const unmet = (directAttempts: DirectAttemptSummary[], probability = 0.99) =>
    checkMasteryRule({ probability, isGateway: false, directAttempts }, masteryParameters).unmetRequirements;
  assert.deepEqual(unmet(cleanRun(), 0.94), ["probability"]);
  assert.deepEqual(unmet([attempt("q1", "correct"), attempt("q2", "correct")]), ["unaidedAttempts"]);
  // A hinted attempt earns no credit (§5 rule 12): only 2 unaided here.
  assert.deepEqual(unmet([attempt("q1", "correct"), attempt("q1", "correct", { hintsUsed: 1 }), attempt("q2", "correct")]), [
    "unaidedAttempts",
  ]);
  // …and its item doesn't count as a distinct one either.
  assert.deepEqual(unmet([attempt("q1", "correct"), attempt("q2", "correct", { hintsUsed: 1 }), attempt("q1", "correct"), attempt("q1", "correct")]), [
    "distinctItems",
  ]);
  assert.deepEqual(unmet([attempt("q1", "correct"), attempt("q1", "correct"), attempt("q1", "correct")]), ["distinctItems"]);
  assert.deepEqual(unmet([...cleanRun(), attempt("q3", "incorrect")]), ["lastAttemptCorrect"]);
  assert.deepEqual(unmet([...cleanRun(), attempt("q3", "dont-know")]), ["lastAttemptCorrect"]);
  assert.deepEqual(unmet([attempt("q1", "correct", { misconceptionIds: ["M.SIGN"] }), attempt("q2", "correct"), attempt("q3", "correct")]), [
    "noRecentMisconception",
  ]);
  assert.deepEqual(unmet([]), ["unaidedAttempts", "distinctItems", "lastAttemptCorrect"], "a high p from inference alone isn't mastery");
});

test("mastery: a misconception four attempts back no longer blocks it", () => {
  const directAttempts = [attempt("q1", "incorrect", { misconceptionIds: ["M.SIGN"] }), ...cleanRun()];
  assert.deepEqual(activeMisconceptionIds(directAttempts, 3), []);
  assert.deepEqual(activeMisconceptionIds(directAttempts, 4), ["M.SIGN"]);
  assert.equal(checkMasteryRule({ probability: 0.97, isGateway: false, directAttempts }, masteryParameters).met, true);
});

test("knowledge classes: known at 0.8 and up, unknown at 0.2 and below", () => {
  const knowledge = defaultLearnerModelParameters.knowledge;
  assert.equal(classifyKnowledge(0.8, knowledge), "known");
  assert.equal(classifyKnowledge(0.79, knowledge), "uncertain");
  assert.equal(classifyKnowledge(0.21, knowledge), "uncertain");
  assert.equal(classifyKnowledge(0.2, knowledge), "unknown");
});

test("statuses are decided in order: mastered/due, learning, known, ready, then the knowledge class", () => {
  const status = (overrides: Partial<Parameters<typeof masteryStatus>[0]>) =>
    masteryStatus({
      masteryRuleMet: false,
      reviewDue: false,
      hasTeachingAttempts: false,
      knowledge: "uncertain",
      essentialPrerequisitesKnown: false,
      ...overrides,
    });
  assert.equal(status({ masteryRuleMet: true, hasTeachingAttempts: true, knowledge: "known" }), "mastered");
  assert.equal(status({ masteryRuleMet: true, reviewDue: true, knowledge: "known" }), "due");
  assert.equal(status({ reviewDue: true }), "uncertain", "a due card on a skill no longer mastered isn't 'due'");
  assert.equal(status({ hasTeachingAttempts: true, knowledge: "known" }), "learning");
  assert.equal(status({ knowledge: "known", essentialPrerequisitesKnown: true }), "known");
  assert.equal(status({ knowledge: "unknown", essentialPrerequisitesKnown: true }), "ready");
  assert.equal(status({ knowledge: "unknown" }), "unknown");
  assert.equal(status({}), "uncertain");
});

/** Fractions, expressions and linear equations known; the rest not. */
function partlyKnownSnapshot(extra: Record<string, Partial<ReturnType<typeof snapshotRow>>> = {}) {
  const probabilities: Record<string, number> = {
    "ARITH.FRAC": 0.9,
    "ALG.EXPR": 0.85,
    "ALG.LINEAR": 0.9,
    "ALG.QUAD": 0.5,
    "FUNC.BASICS": 0.3,
    "CALC.LIMIT": 0.2,
    "CALC.DERIV": 0.6,
    "BE.PARTIAL": 0.1,
    "TRIG.RATIOS": 0.5,
  };
  return snapshotFromRows(Object.entries(probabilities).map(([skillId, probability]) => snapshotRow(skillId, probability, extra[skillId])));
}

test("the outer fringe: not known, with every essential prerequisite known (helpful ones don't count)", () => {
  const graph = lateralEntryGraph();
  assert.deepEqual(outerFringeSkillIds(graph, partlyKnownSnapshot()), ["ALG.QUAD", "FUNC.BASICS", "TRIG.RATIOS"]);
  const routeScope = new Set(["BE.PARTIAL", "ALG.QUAD", "CALC.DERIV", "CALC.LIMIT", "FUNC.BASICS", "ALG.LINEAR", "ALG.EXPR", "ARITH.FRAC"]);
  assert.deepEqual(outerFringeSkillIds(graph, partlyKnownSnapshot(), routeScope), ["ALG.QUAD", "FUNC.BASICS"]);
  // CALC.DERIV requires ALG.QUAD only helpfully: knowing the limit is enough to be ready for it.
  const limitKnown = partlyKnownSnapshot({ "CALC.LIMIT": { knowledge: "known", probability: 0.9 }, "FUNC.BASICS": { knowledge: "known", probability: 0.9 } });
  assert.ok(outerFringeSkillIds(graph, limitKnown).includes("CALC.DERIV"));
});

test("the inner fringe: known skills no known skill stands on", () => {
  assert.deepEqual(innerFringeSkillIds(lateralEntryGraph(), partlyKnownSnapshot()), ["ALG.LINEAR"]);
  const nothingKnown = snapshotFromRows(lateralEntryGraph().skills().map((entry) => snapshotRow(entry.skillId, 0.4)));
  assert.deepEqual(innerFringeSkillIds(lateralEntryGraph(), nothingKnown), []);
  assert.deepEqual(outerFringeSkillIds(lateralEntryGraph(), nothingKnown), ["ARITH.FRAC", "TRIG.RATIOS"]);
});

test("next skill: the fringe skill that unlocks the most goals wins, even at a higher grade", () => {
  const ranked = rankNextSkills({
    graph: lateralEntryGraph(),
    snapshot: partlyKnownSnapshot(),
    goalSkillIds: ["BE.PARTIAL", "CALC.LIMIT", "ALG.QUAD"],
  });
  assert.deepEqual(
    ranked.map((candidate) => [candidate.skillId, candidate.unlockedGoalSkillCount]),
    [["FUNC.BASICS", 2], ["ALG.QUAD", 1]],
  );
  assert.ok(!ranked.some((candidate) => candidate.skillId === "TRIG.RATIOS"), "skills off the route aren't candidates");
});

test("next skill: ties go to the lower grade, then to an active misconception, then by ID", () => {
  const graph = lateralEntryGraph();
  const goalSkillIds = ["BE.PARTIAL", "ALG.QUAD"];
  // FUNC.BASICS (grade 11) and ALG.QUAD (grade 10) each unlock one goal.
  assert.equal(chooseNextSkill({ graph, snapshot: partlyKnownSnapshot(), goalSkillIds })?.skillId, "ALG.QUAD");

  const sameGradeData = lateralEntryGraphData();
  sameGradeData.skills = sameGradeData.skills.map((entry) => (entry.skillId === "FUNC.BASICS" ? { ...entry, grade: 10 } : entry));
  const sameGrade = createLearnerGraphView(sameGradeData);
  assert.equal(chooseNextSkill({ graph: sameGrade, snapshot: partlyKnownSnapshot(), goalSkillIds })?.skillId, "ALG.QUAD", "by ID");
  const withMisconception = partlyKnownSnapshot({ "FUNC.BASICS": { activeMisconceptionIds: ["M.FUNCTION-AS-FORMULA"] } });
  assert.equal(chooseNextSkill({ graph: sameGrade, snapshot: withMisconception, goalSkillIds })?.skillId, "FUNC.BASICS");

  assert.equal(
    chooseNextSkill({ graph, snapshot: partlyKnownSnapshot(), goalSkillIds, excludedSkillIds: new Set(["ALG.QUAD"]) })?.skillId,
    "FUNC.BASICS",
  );
});

test("next skill: nothing once every goal is known", () => {
  const allKnown = snapshotFromRows(lateralEntryGraph().skills().map((entry) => snapshotRow(entry.skillId, 0.9)));
  assert.equal(chooseNextSkill({ graph: lateralEntryGraph(), snapshot: allKnown, goalSkillIds: ["BE.PARTIAL"] }), undefined);
});

test("a prerequisite probe comes after 2 failed attempts since the last right one", () => {
  assert.equal(needsPrerequisiteProbe([attempt("q1", "incorrect")], probeParameters), false);
  assert.equal(needsPrerequisiteProbe([attempt("q1", "incorrect"), attempt("q2", "dont-know")], probeParameters), true);
  assert.equal(needsPrerequisiteProbe([attempt("q1", "incorrect"), attempt("q2", "correct"), attempt("q3", "incorrect")], probeParameters), false);
  assert.equal(failedAttemptsSinceLastCorrect([attempt("q1", "correct"), attempt("q2", "partial"), attempt("q3", "incorrect")]), 2);
});

test("the probe goes to the weakest prerequisite, at most 2 levels down", () => {
  const graph = lateralEntryGraph();
  const snapshot = partlyKnownSnapshot();
  // CALC.DERIV requires CALC.LIMIT (p 0.2, essential) and ALG.QUAD (p 0.5, helpful).
  assert.deepEqual(choosePrerequisiteProbe({ graph, snapshot, failingSkillId: "CALC.DERIV" }, probeParameters), {
    skillId: "CALC.LIMIT",
    levelsDown: 1,
    probedForSkillId: "CALC.DERIV",
    probability: 0.2,
  });
  // The limit question fails too: one level further down.
  assert.equal(choosePrerequisiteProbe({ graph, snapshot, failingSkillId: "CALC.LIMIT", levelsDownSoFar: 1 }, probeParameters)?.skillId, "FUNC.BASICS");
  // Two levels below the first failure, the chain stops: teach from there.
  assert.equal(choosePrerequisiteProbe({ graph, snapshot, failingSkillId: "FUNC.BASICS", levelsDownSoFar: 2 }, probeParameters), undefined);
  // A skill with no prerequisites has nothing to probe.
  assert.equal(choosePrerequisiteProbe({ graph, snapshot, failingSkillId: "ARITH.FRAC" }, probeParameters), undefined);
});

test("the probe skips mastered prerequisites and prefers essential edges on a tie", () => {
  const graph = lateralEntryGraph();
  const limitMastered = partlyKnownSnapshot({ "CALC.LIMIT": { status: "mastered" } });
  assert.equal(choosePrerequisiteProbe({ graph, snapshot: limitMastered, failingSkillId: "CALC.DERIV" }, probeParameters)?.skillId, "ALG.QUAD");
  const tied = partlyKnownSnapshot({ "CALC.LIMIT": { probability: 0.5 } });
  assert.equal(choosePrerequisiteProbe({ graph, snapshot: tied, failingSkillId: "CALC.DERIV" }, probeParameters)?.skillId, "CALC.LIMIT");
});
