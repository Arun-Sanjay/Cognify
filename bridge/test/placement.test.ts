// Offline checks of the placement test (learner/placement.ts, plan §6.2 "The
// placement test"): which question it asks, when it stops, the strand-run
// limit, the held-out question, determinism, saved progress and the result.
//
// Every test sets the parameters it depends on, so a later re-tuning of the
// defaults (docs/simulation/placement-tuning.md) can't change what it checks.

import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultGuessSlipByItemKind, predictedCorrectProbability } from "../src/learner/evidenceStrength.js";
import { createLearnerGraphView, type LearnerGraphView } from "../src/learner/graphView.js";
import { learnerModelParameters } from "../src/learner/learnerParameters.js";
import type { AttemptOutcome, ItemKind } from "../src/learner/learnerTypes.js";
import {
  createPlacementItemBank,
  placementItemsFromCompiledItems,
  placementParameters,
  PlacementTest,
  type PlacementItem,
  type PlacementParameterOverrides,
  type PlacementQuestion,
} from "../src/learner/placement.js";
import { expectedInformationGain, PropagationReachCache, SkillUncertaintyObjective } from "../src/learner/placementInformation.js";
import { summarizePlacement } from "../src/learner/placementResult.js";
import { applyPlacementEvidence } from "../src/learner/placementUpdate.js";
import { routePriorsForStudent } from "../src/learner/priors.js";
import { SkillProbabilities } from "../src/learner/skillProbabilities.js";
import { assertClose, chainGraph, lateralEntryGraph, lateralEntryRouteId, requires, skill } from "./learnerTestFixtures.js";

/** The plan's placement propagation, pinned. */
const modelParameters = learnerModelParameters({ placementPropagation: { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 } });

/** Plain rules: skills only, no held-out question, never stopping early unless a test says so. */
const plainRules: PlacementParameterOverrides = {
  maxQuestions: 30,
  shortlistSize: 15,
  classifiedShareToStop: 1,
  minimumInformationGainBits: 0,
  informationGainStopAfterQuestions: 15,
  maxSameStrandInARow: 2,
  clusterLevel: { maxQuestions: 0, shortlistSize: 15 },
  selection: "information-gain",
  heldOutQuestion: false,
};

function items(skillIds: readonly string[], { perSkill = 1, kind = "numeric" as ItemKind } = {}): PlacementItem[] {
  return skillIds.flatMap((skillId) =>
    Array.from({ length: perSkill }, (_, index) => ({ itemId: `${skillId}#${index + 1}`, skillId, itemKind: kind })),
  );
}

function startTest(
  graph: LearnerGraphView,
  options: {
    rules?: PlacementParameterOverrides;
    priors?: ReadonlyMap<string, number>;
    goals?: readonly string[];
    itemList?: readonly PlacementItem[];
    seed?: number;
  } = {},
): PlacementTest {
  const skillIds = graph.skills().map((entry) => entry.skillId);
  return PlacementTest.start(
    {
      graph,
      itemBank: createPlacementItemBank(options.itemList ?? items(skillIds)),
      modelParameters,
      goalSkillIds: options.goals ?? [],
      probabilities: new SkillProbabilities((skillId) => options.priors?.get(skillId) ?? 0.5),
    },
    { parameters: placementParameters({ ...plainRules, ...options.rules, clusterLevel: { ...plainRules.clusterLevel, ...options.rules?.clusterLevel } }), seed: options.seed ?? 1 },
  );
}

/** Answers until the test ends (or `limit` questions), with `answer` deciding each outcome. */
function runTest(placement: PlacementTest, answer: (question: PlacementQuestion) => AttemptOutcome, limit = 100): PlacementQuestion[] {
  const asked: PlacementQuestion[] = [];
  for (let count = 0; count < limit; count += 1) {
    const question = placement.nextQuestion();
    if (!question) break;
    asked.push(question);
    placement.recordAnswer({ itemId: question.itemId, outcome: answer(question) });
  }
  return asked;
}

/** Skills with no edges between them, each in its own strand and cluster unless given. */
function looseGraph(skillIds: readonly string[], strandOf: (skillId: string) => string = () => "algebra", clusterOf: (skillId: string) => string = (id) => `cluster.${id}`) {
  return createLearnerGraphView({
    graphVersion: "loose",
    skills: skillIds.map((skillId) => skill(skillId, 8, { strand: strandOf(skillId), cluster: clusterOf(skillId) })),
    requires: [],
    routes: [],
  });
}

test("the scope is the goals and all their ancestors", () => {
  const placement = startTest(lateralEntryGraph(), { goals: ["BE.PARTIAL", "ALG.QUAD"] });
  assert.deepEqual(placement.scopeSkillIds, ["ALG.EXPR", "ALG.LINEAR", "ALG.QUAD", "ARITH.FRAC", "BE.PARTIAL", "CALC.DERIV", "CALC.LIMIT", "FUNC.BASICS"]);
  // No goals: every skill.
  assert.equal(startTest(lateralEntryGraph()).scopeSkillIds.length, 9);
  assert.throws(() => startTest(lateralEntryGraph(), { goals: ["NOT.A.SKILL"] }), /goal skill NOT\.A\.SKILL/);
});

test("it asks the shortlisted question with the largest expected information gain", () => {
  const graph = chainGraph();
  const placement = startTest(graph, { rules: { shortlistSize: 5 } });
  const question = placement.nextQuestion()!;
  const reach = new PropagationReachCache(graph, modelParameters.placementPropagation);
  const scope = new Set(["A", "B", "C", "D", "E"]);
  const gains = ["A", "B", "C", "D", "E"].map((skillId) => ({
    skillId,
    bits: expectedInformationGain({ skillId, guessSlip: defaultGuessSlipByItemKind.numeric, probabilityOf: () => 0.5, reach, objective: new SkillUncertaintyObjective(scope, () => 0.5) }).bits,
  }));
  const best = gains.reduce((winner, entry) => (entry.bits > winner.bits ? entry : winner));
  assert.equal(question.skillId, best.skillId);
  assertClose(question.expectedInformationGainBits!, best.bits, 1e-12);
  assert.equal(question.purpose, "skill");
  assert.equal(question.dontKnowAllowed, true);
  // Asking again before an answer gives the same question.
  assert.deepEqual(placement.nextQuestion(), question);
});

test("only the shortlist (the skills nearest p = 0.5) is scored", () => {
  // HUB stands on L1–L3 and under U1–U3, so it is worth more than ISO, but it sits at 0.6.
  const graph = createLearnerGraphView({
    graphVersion: "hub",
    skills: ["L1", "L2", "L3", "HUB", "U1", "U2", "U3", "ISO"].map((skillId) => skill(skillId, 8)),
    requires: [requires("HUB", "L1"), requires("HUB", "L2"), requires("HUB", "L3"), requires("U1", "HUB"), requires("U2", "HUB"), requires("U3", "HUB")],
    routes: [],
  });
  const priors = new Map([["HUB", 0.6]]);
  const itemList = items(["HUB", "ISO"]);
  assert.equal(startTest(graph, { priors, itemList, rules: { shortlistSize: 1 } }).nextQuestion()!.skillId, "ISO");
  assert.equal(startTest(graph, { priors, itemList, rules: { shortlistSize: 2 } }).nextQuestion()!.skillId, "HUB");
});

test("never more than two questions in a row from one strand", () => {
  const xs = ["X1", "X2", "X3", "X4", "X5"];
  const graph = looseGraph([...xs, "Y1", "Y2"], (skillId) => (skillId.startsWith("X") ? "algebra" : "geometry"));
  // Algebra sits at 0.5, geometry further away, so the shortlist of 3 is all algebra.
  const priors = new Map([["Y1", 0.3], ["Y2", 0.3]]);
  const asked = runTest(startTest(graph, { priors, rules: { shortlistSize: 3 } }), () => "dont-know");
  assert.deepEqual(
    asked.map((question) => question.strand),
    ["algebra", "algebra", "geometry", "algebra", "algebra", "geometry", "algebra"],
  );
  // With one strand only, the rule gives way rather than stopping the test.
  const single = runTest(startTest(looseGraph(["A", "B", "C"])), () => "incorrect");
  assert.equal(single.length, 3);
});

test("chosen by classification gain, a question still records its gain in bits, and the stop rule reads bits", () => {
  const graph = looseGraph(["A", "B"]);
  const question = startTest(graph, { rules: { selection: "classification-gain" } }).nextQuestion()!;
  // One skill, no edges, p 0.5, a typed item: the mutual information h(0.455) − [0.5·h(0.12) + 0.5·h(0.03)].
  const bits = (p: number) => -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  assertClose(question.expectedInformationGainBits!, bits(0.455) - 0.5 * bits(0.12) - 0.5 * bits(0.03), 1e-12);
  // About 0.72 bits but 1 skill classified: a floor of 0.9 stops it only if the rule reads bits.
  const stopping = startTest(graph, { rules: { selection: "classification-gain", minimumInformationGainBits: 0.9, informationGainStopAfterQuestions: 0 } });
  assert.equal(stopping.nextQuestion(), undefined);
  assert.equal(stopping.stopReason, "information-gain");
});

test("it stops at the question limit, the held-out question included and last", () => {
  const graph = looseGraph(["A", "B", "C", "D", "E", "F"]);
  const placement = startTest(graph, { itemList: items(["A", "B", "C", "D", "E", "F"], { perSkill: 2 }), rules: { maxQuestions: 4, heldOutQuestion: true } });
  const asked = runTest(placement, () => "correct");
  assert.deepEqual(asked.map((question) => question.purpose), ["skill", "skill", "skill", "held-out"]);
  assert.equal(placement.stopReason, "question-limit");
  assert.equal(placement.finished, true);
  assert.equal(placement.nextQuestion(), undefined);
});

test("it stops once the classified share is reached", () => {
  const placement = startTest(looseGraph(["A", "B"]), { rules: { classifiedShareToStop: 0.5 } });
  const asked = runTest(placement, () => "correct");
  // One right typed answer takes its skill to 0.967 (known): half the scope is classified.
  assert.equal(asked.length, 1);
  assert.equal(placement.stopReason, "classified");
  assertClose(placement.classifiedShare(), 0.5, 1e-12);
});

test("it stops when the best expected gain is under the floor, but only after the set number of questions", () => {
  const graph = looseGraph(["A", "B", "C", "D"]);
  // A typed question is worth at most about 0.72 bits here, so a 5-bit floor always fires.
  const afterTwo = startTest(graph, { rules: { minimumInformationGainBits: 5, informationGainStopAfterQuestions: 2 } });
  assert.equal(runTest(afterTwo, () => "incorrect").length, 2);
  assert.equal(afterTwo.stopReason, "information-gain");
  const atOnce = startTest(graph, { rules: { minimumInformationGainBits: 5, informationGainStopAfterQuestions: 0 } });
  assert.equal(atOnce.nextQuestion(), undefined);
  assert.equal(atOnce.stopReason, "information-gain");
});

test("it stops when no question is left to ask", () => {
  // A right MCQ answer only reaches 0.78, so neither skill gets classified and the items run out first.
  const placement = startTest(looseGraph(["A", "B"]), { itemList: items(["A", "B"], { kind: "mcq" }) });
  assert.equal(runTest(placement, () => "correct").length, 2);
  assert.equal(placement.classifiedShare(), 0);
  assert.equal(placement.stopReason, "no-questions-left");
});

test("the held-out question is reserved at the start, asked last, and never changes a probability", () => {
  const ids = ["A", "B", "C", "D"];
  const placement = startTest(looseGraph(ids), { itemList: items(ids, { perSkill: 2 }), rules: { maxQuestions: 3, heldOutQuestion: true }, seed: 7 });
  const heldOutSkillId = placement.heldOutSkillId!;
  assert.ok(ids.includes(heldOutSkillId));
  const first = placement.nextQuestion()!;
  placement.recordAnswer({ itemId: first.itemId, outcome: "correct" });
  const second = placement.nextQuestion()!;
  placement.recordAnswer({ itemId: second.itemId, outcome: "incorrect" });
  assert.notEqual(first.skillId, heldOutSkillId);
  assert.notEqual(second.skillId, heldOutSkillId);

  const heldOut = placement.nextQuestion()!;
  assert.equal(heldOut.purpose, "held-out");
  assert.equal(heldOut.skillId, heldOutSkillId);
  assert.equal(heldOut.expectedInformationGainBits, null);
  // Its prediction is the final placement's.
  assertClose(heldOut.pPredBefore, predictedCorrectProbability(placement.probabilities.get(heldOutSkillId), defaultGuessSlipByItemKind.numeric), 1e-15);
  const before = ids.map((skillId) => placement.probabilities.get(skillId));
  placement.recordAnswer({ itemId: heldOut.itemId, outcome: "correct" });
  assert.deepEqual(ids.map((skillId) => placement.probabilities.get(skillId)), before);
  assert.equal(placement.probabilities.hasBeenUpdated(heldOutSkillId), false);
  assert.equal(placement.finished, true);

  const result = placement.result();
  assert.deepEqual(result.heldOut, { skillId: heldOutSkillId, itemId: heldOut.itemId, outcome: "correct", gradedCorrectness: 1, pPredBefore: heldOut.pPredBefore });
  assert.equal(result.questionsAsked, 3);
  assert.equal(result.adaptiveQuestions, 2);
});

test('"I don\'t know" counts as c = 0, exactly like a wrong answer', () => {
  const graph = chainGraph();
  const wrong = startTest(graph);
  const unsure = startTest(graph);
  const question = wrong.nextQuestion()!;
  assert.deepEqual(unsure.nextQuestion(), question);
  wrong.recordAnswer({ itemId: question.itemId, outcome: "incorrect" });
  const record = unsure.recordAnswer({ itemId: question.itemId, outcome: "dont-know" });
  assert.equal(record.gradedCorrectness, 0);
  for (const skillId of ["A", "B", "C", "D", "E"]) assert.equal(unsure.probabilities.get(skillId), wrong.probabilities.get(skillId));
});

test("an answer must be to the question waiting for one", () => {
  const placement = startTest(chainGraph());
  assert.throws(() => placement.recordAnswer({ itemId: "A#1", outcome: "correct" }), /no placement question is waiting/);
  const question = placement.nextQuestion()!;
  const other = question.itemId === "A#1" ? "B#1" : "A#1";
  assert.throws(() => placement.recordAnswer({ itemId: other, outcome: "correct" }), /waiting question is/);
  assert.throws(() => placement.recordAnswer({ itemId: question.itemId, outcome: "partial" }), /needs its graded correctness/);
});

test("deterministic: the same seed and answers give the same test, and the seed picks the held-out question", () => {
  const graph = lateralEntryGraph();
  const priors = routePriorsForStudent(graph, { routeId: lateralEntryRouteId, track: "diploma-to-engineering" }, modelParameters.routePriors);
  const priorMap = new Map([...priors.priorBySkillId].map(([skillId, prior]) => [skillId, prior.prior]));
  const goals = graph.route(lateralEntryRouteId)!.goalSkillIds;
  const itemList = items(graph.skills().map((entry) => entry.skillId), { perSkill: 3 });
  const answer = (question: PlacementQuestion): AttemptOutcome => (graph.skill(question.skillId)!.grade <= 8 ? "correct" : "dont-know");
  const rules: PlacementParameterOverrides = { heldOutQuestion: true, maxQuestions: 8, clusterLevel: { maxQuestions: 2, shortlistSize: 15 } };
  const run = (seed: number) => {
    const placement = startTest(graph, { priors: priorMap, goals, itemList, rules, seed });
    runTest(placement, answer);
    return placement;
  };
  assert.deepEqual(run(11).progress(), run(11).progress());
  assert.deepEqual(run(11).result(), run(11).result());
  const heldOutSkills = new Set(Array.from({ length: 12 }, (_, seed) => run(seed).heldOutSkillId));
  assert.ok(heldOutSkills.size >= 2, "different seeds reserve different held-out questions");
});

test("saved progress resumes in JSON where the test stopped, and resuming leaves the saved copy alone", () => {
  const graph = lateralEntryGraph();
  const goals = graph.route(lateralEntryRouteId)!.goalSkillIds;
  const itemList = items(graph.skills().map((entry) => entry.skillId), { perSkill: 2 });
  const rules: PlacementParameterOverrides = { heldOutQuestion: true, clusterLevel: { maxQuestions: 2, shortlistSize: 15 } };
  const original = startTest(graph, { goals, itemList, rules, seed: 3 });
  runTest(original, (question) => (question.questionNumber % 2 === 0 ? "correct" : "incorrect"), 3);
  const saved = JSON.parse(JSON.stringify(original.progress()));

  // The learner model would rebuild these from the evidence; here the answers are replayed on the priors.
  const probabilities = new SkillProbabilities(() => 0.5);
  for (const answer of saved.answers) {
    applyPlacementEvidence(
      probabilities,
      graph,
      { skillId: answer.skillId, gradedCorrectness: answer.gradedCorrectness, guessSlip: defaultGuessSlipByItemKind[answer.itemKind as ItemKind] },
      modelParameters.placementPropagation,
    );
  }
  const resumed = PlacementTest.resume({ graph, itemBank: createPlacementItemBank(itemList), modelParameters, goalSkillIds: goals, probabilities }, saved);
  assert.equal(resumed.answers.length, 3);
  assert.equal(resumed.level, original.level);
  assert.deepEqual(resumed.nextQuestion(), original.nextQuestion());
  resumed.recordAnswer({ itemId: resumed.pendingQuestion!.itemId, outcome: "correct" });
  assert.equal(saved.answers.length, 3);
  assert.throws(() => PlacementTest.resume({ graph, itemBank: createPlacementItemBank(itemList), modelParameters, goalSkillIds: goals, probabilities }, { format: "something else" } as never), /isn't a placement test's saved progress/);
});

test("a new sitting is numbered, closes the last one, and asks the same unanswered question again", () => {
  const placement = startTest(chainGraph(), { rules: { heldOutQuestion: false } });
  const shown = placement.nextQuestion()!;
  assert.equal(shown.sitting, 1);
  placement.endSitting("2026-11-13T10:00:00.000Z");
  placement.startSitting({ sessionId: "second", startedAt: "2026-11-14T09:00:00.000Z" });
  const again = placement.nextQuestion()!;
  assert.deepEqual({ ...again, sitting: 1 }, shown);
  assert.equal(again.sitting, 2);
  assert.deepEqual(
    placement.progress().sittings.map(({ sitting, sessionId, endedAt }) => [sitting, sessionId, endedAt]),
    [
      [1, null, "2026-11-13T10:00:00.000Z"],
      [2, "second", null],
    ],
  );
});

test("two levels: one question per open cluster first, then skills inside the open clusters", () => {
  const ids = ["P1", "P2", "Q1", "Q2", "R1", "R2", "S1", "S2"];
  const graph = looseGraph(ids, (skillId) => `strand-${skillId[0]}`, (skillId) => `cluster-${skillId[0]}`);
  const placement = startTest(graph, { rules: { clusterLevel: { maxQuestions: 3, shortlistSize: 15 } } });
  assert.equal(placement.level, "clusters");
  const asked = runTest(placement, () => "dont-know", 5);
  assert.deepEqual(asked.map((question) => question.purpose), ["cluster", "cluster", "cluster", "skill", "skill"]);
  assert.equal(new Set(asked.slice(0, 3).map((question) => question.cluster)).size, 3);
  assert.equal(placement.level, "skills");
});

test("the result: known, unknown and uncertain skills, the fringes, where the foundations break, and each cluster", () => {
  const graph = lateralEntryGraph();
  const probabilities = new Map([
    ["ARITH.FRAC", 0.95],
    ["ALG.EXPR", 0.9],
    ["ALG.LINEAR", 0.1],
    ["ALG.QUAD", 0.1],
    ["FUNC.BASICS", 0.15],
    ["CALC.LIMIT", 0.5],
    ["CALC.DERIV", 0.05],
    ["BE.PARTIAL", 0.05],
  ]);
  const goals = graph.route(lateralEntryRouteId)!.goalSkillIds;
  const priors = routePriorsForStudent(graph, { routeId: lateralEntryRouteId, track: "diploma-to-engineering" }, modelParameters.routePriors);
  const summary = summarizePlacement({
    graph,
    scope: new Set(probabilities.keys()),
    goalSkillIds: goals,
    probabilityOf: (skillId) => probabilities.get(skillId)!,
    knowledge: modelParameters.knowledge,
    priorBasisOf: (skillId) => priors.priorBySkillId.get(skillId)!.basis,
    askedSkillIds: new Set(["ALG.EXPR", "ALG.LINEAR"]),
  });
  assert.deepEqual(summary.knownSkillIds, ["ALG.EXPR", "ARITH.FRAC"]);
  assert.deepEqual(summary.unknownSkillIds, ["ALG.LINEAR", "ALG.QUAD", "BE.PARTIAL", "CALC.DERIV", "FUNC.BASICS"]);
  assert.deepEqual(summary.uncertainSkillIds, ["CALC.LIMIT"]);
  assertClose(summary.classifiedShare, 7 / 8, 1e-12);
  // Ready to learn: linear equations (expressions are known). The edge of what's known: expressions.
  assert.deepEqual(summary.outerFringeSkillIds, ["ALG.LINEAR"]);
  assert.deepEqual(summary.innerFringeSkillIds, ["ALG.EXPR"]);
  // The foundations break at linear equations, a class-8 skill both goals stand on.
  assert.deepEqual(
    summary.foundationBreaks.map(({ skillId, gradeLabel, unlockedGoalSkillCount }) => [skillId, gradeLabel, unlockedGoalSkillCount]),
    [["ALG.LINEAR", "Class 8", 2]],
  );
  assert.equal(summary.nextSkills[0].skillId, "ALG.LINEAR");
  const algebra = summary.clusters.find((cluster) => cluster.clusterId === "algebra.basics")!;
  assert.deepEqual(
    [algebra.knownCount, algebra.unknownCount, algebra.uncertainCount, algebra.askedCount, algebra.verdict, algebra.gapsFromGradeLabel],
    [1, 2, 0, 2, "mixed", "Class 8"],
  );
  assert.deepEqual(algebra.gapSkills.map((gap) => gap.skillId), ["ALG.LINEAR", "ALG.QUAD"]);
  const functions = summary.clusters.find((cluster) => cluster.clusterId === "functions.basics")!;
  assert.deepEqual([functions.verdict, functions.routeGapCount, functions.gapsFromGradeLabel], ["gap", 1, "Class 11"]);
  assert.equal(summary.clusters.find((cluster) => cluster.clusterId === "number.fractions")!.verdict, "solid");
  assert.equal(summary.clusters.find((cluster) => cluster.clusterId === "calculus.limits")!.verdict, "uncertain");
  assert.equal(summary.clusters.find((cluster) => cluster.clusterId === "calculus.multivariable")!.gapsFromGradeLabel, "BE semester 1");
  // Clusters read from the lowest class up.
  assert.deepEqual(summary.clusters.map((cluster) => cluster.lowestGrade), [...summary.clusters.map((cluster) => cluster.lowestGrade)].sort((a, b) => a - b));
  assert.deepEqual(
    summary.gapsByGrade.map(({ grade, known, unknown, uncertain }) => [grade, known, unknown, uncertain]),
    [
      [6, 1, 0, 0],
      [8, 1, 1, 0],
      [10, 0, 1, 0],
      [11, 0, 1, 1],
      [12, 0, 1, 0],
      [13, 0, 1, 0],
    ],
  );
});

test("parameters are checked", () => {
  assert.throws(() => placementParameters({ maxQuestions: 0 }), /maxQuestions/);
  assert.throws(() => placementParameters({ classifiedShareToStop: 1.2 }), /classifiedShareToStop/);
  assert.throws(() => placementParameters({ shortlistSize: 2.5 }), /shortlistSize/);
  assert.throws(() => placementParameters({ itemKinds: [] }), /itemKinds/);
  assert.throws(() => placementParameters({ selection: "vibes" as never }), /selection/);
  assert.equal(placementParameters({ clusterLevel: { maxQuestions: 0 } }).clusterLevel.shortlistSize, placementParameters().clusterLevel.shortlistSize);
  // A worked solution is graded by Claude, not code: not a placement item by default (plan step 5).
  assert.equal(placementParameters().itemKinds.includes("worked"), false);
});

test("compiled items: unchecked ones are left out, and an MCQ guesses one in its number of choices", () => {
  const compiled = [
    { id: "I1", skill: "S", kind: "mcq" as const, choices: [1, 2, 3, 4, 5] },
    { id: "I2", skill: "S", kind: "mcq" as const, choices: [1, 2, 3, 4] },
    { id: "I3", skill: "S", kind: "numeric" as const },
    { id: "I4", skill: "S", kind: "worked" as const, needsReview: true },
  ];
  assert.deepEqual(placementItemsFromCompiledItems(compiled), [
    { itemId: "I1", skillId: "S", itemKind: "mcq", guessOverride: 0.2 },
    { itemId: "I2", skillId: "S", itemKind: "mcq", guessOverride: null },
    { itemId: "I3", skillId: "S", itemKind: "numeric", guessOverride: null },
  ]);
  assert.equal(placementItemsFromCompiledItems(compiled, { includeItemsNeedingReview: true }).length, 4);
  assert.throws(() => createPlacementItemBank([...items(["A"]), ...items(["A"])]), /duplicate placement item A#1/);
});
