// Reading the learner model's evidence export and scoring its predictions
// (placement validity on held-out answers; next-answer prediction against the
// global-average baseline). The metrics themselves are checked against
// scikit-learn in evaluationPredictionMetrics.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateLearnerModel, parseLearnerEvidence, type GradedAnswer } from "../src/evaluation/learnerEvidence.js";
import { renderLearnerModelReport } from "../src/evaluation/learnerModelReport.js";
import { areaUnderRocCurve } from "../src/evaluation/predictionMetrics.js";
import { randomStandardNormal, seededRandom } from "../src/evaluation/seededRandom.js";
import { assertClose } from "./evaluationTestHelpers.js";

test("JSON Lines records are read, with camelCase or snake_case names and every way of writing an outcome", () => {
  const evidence = parseLearnerEvidence(
    [
      '{"studentId":"S01","time":"2027-01-14T10:31:05Z","skillId":"CALC.INT.PARTS","itemId":"i3","phase":"tutor","c":1,"pPredBefore":0.62}',
      '{"student_id":"S01","timestamp":"2027-01-14T10:32:00Z","node_id":"ALG.QUAD.FORMULA","phase":"Held_Out","outcome":"dont_know","p_pred_before":0.4}',
      '{"studentId":"S02","time":"2027-01-14T10:33:00Z","skillId":"X","phase":"review","c":0.7}',
      "",
      "not json",
      '{"studentId":"S02","time":"yesterday","skillId":"X","phase":"lecture","c":2,"pPredBefore":1.5}',
    ].join("\n"),
    "evidence.jsonl",
  );
  assert.equal(evidence.answers.length, 3);
  const [first, second, third] = evidence.answers;
  assert.deepEqual(first, {
    sourcePosition: 1,
    studentId: "S01",
    timeMilliseconds: Date.parse("2027-01-14T10:31:05Z"),
    skillId: "CALC.INT.PARTS",
    itemId: "i3",
    phase: "tutor",
    gradedCorrectness: 1,
    correct: true,
    predictedProbabilityCorrect: 0.62,
  });
  // "I don't know" is c = 0 (plan §6.2).
  assert.equal(second.phase, "held-out");
  assert.equal(second.gradedCorrectness, 0);
  assert.equal(second.correct, false);
  assert.equal(second.itemId, null);
  // A soft grade of 0.7 counts as right; no prediction is kept as null, not dropped.
  assert.equal(third.correct, true);
  assert.equal(third.predictedProbabilityCorrect, null);

  assert.deepEqual(evidence.problems.map((problem) => problem.sourcePosition), [5, 6]);
  assert.equal(evidence.problems[0].message, "not valid JSON");
  assert.match(evidence.problems[1].message, /time "yesterday".*phase must be one of.*c must be a number.*pPredBefore must be from 0 to 1/);
});

test("a JSON array and a CSV export read the same way", () => {
  const fromArray = parseLearnerEvidence(
    JSON.stringify([{ studentId: "S01", time: "2027-01-14T10:00:00Z", skillId: "A", phase: "diagnostic", correct: true, pPredBefore: 0.8 }, "junk"]),
    "evidence.json",
  );
  assert.equal(fromArray.answers.length, 1);
  assert.equal(fromArray.answers[0].correct, true);
  assert.deepEqual(fromArray.problems, [{ sourcePosition: 2, message: "not an object" }]);

  const fromCsv = parseLearnerEvidence(
    "student_id,time,skill_id,item_id,phase,c,p_pred_before\nS01,2027-01-14T10:00:00Z,A,a1,probe,0,0.3\nS02,2027-01-14T10:05:00Z,B,,held-out,1,\n",
    "evidence.csv",
  );
  assert.equal(fromCsv.answers.length, 2);
  assert.equal(fromCsv.answers[0].phase, "probe");
  assert.equal(fromCsv.answers[0].predictedProbabilityCorrect, 0.3);
  assert.equal(fromCsv.answers[1].itemId, null);
  assert.equal(fromCsv.answers[1].predictedProbabilityCorrect, null);
  assert.equal(fromCsv.answers[1].sourcePosition, 3);
});

function answer(overrides: Partial<GradedAnswer> & Pick<GradedAnswer, "studentId" | "timeMilliseconds" | "correct">): GradedAnswer {
  return {
    sourcePosition: overrides.timeMilliseconds,
    skillId: "A",
    itemId: null,
    phase: "tutor",
    gradedCorrectness: overrides.correct ? 1 : 0,
    predictedProbabilityCorrect: 0.5,
    ...overrides,
  };
}

test("the baseline follows time order, not the order of the file", () => {
  // In time order: right, wrong, right; the baseline predicts ½, ⅔, ½ (Laplace-smoothed running share).
  const answersInFileOrder = [
    answer({ studentId: "S1", timeMilliseconds: 3000, correct: true, sourcePosition: 1 }),
    answer({ studentId: "S2", timeMilliseconds: 1000, correct: true, sourcePosition: 2 }),
    answer({ studentId: "S1", timeMilliseconds: 2000, correct: false, sourcePosition: 3 }),
  ];
  const evaluation = evaluateLearnerModel(answersInFileOrder, { resamples: 100 });
  const expectedLogLoss = -(Math.log(1 / 2) + Math.log(1 / 3) + Math.log(1 / 2)) / 3;
  assertClose(evaluation.nextAnswer!.baseline.logLoss!, expectedLogLoss, 1e-12);
});

/** Simulated students: the model's predictions track true ability with some noise; one held-out answer each. */
function simulateEvidence(studentCount: number, answersPerStudent: number, seed: number): GradedAnswer[] {
  const random = seededRandom(seed);
  const answers: GradedAnswer[] = [];
  let time = Date.parse("2027-01-10T09:00:00Z");
  for (let student = 0; student < studentCount; student += 1) {
    const ability = randomStandardNormal(random);
    for (let index = 0; index <= answersPerStudent; index += 1) {
      const difficulty = randomStandardNormal(random);
      const correct = random() < 1 / (1 + Math.exp(-(ability - difficulty)));
      const estimatedAbility = ability + 0.5 * randomStandardNormal(random);
      time += 60_000;
      answers.push({
        sourcePosition: answers.length + 1,
        studentId: `S${student}`,
        timeMilliseconds: time,
        skillId: `SKILL.${index % 7}`,
        itemId: `item-${index}`,
        phase: index === answersPerStudent ? "held-out" : index < 8 ? "diagnostic" : "tutor",
        gradedCorrectness: correct ? 1 : 0,
        correct,
        predictedProbabilityCorrect: index === 3 ? null : 1 / (1 + Math.exp(-(estimatedAbility - difficulty))),
      });
    }
  }
  return answers;
}

test("an informative model beats the global average on every measure, and held-out answers are scored separately", () => {
  const answers = simulateEvidence(30, 20, 9);
  const evaluation = evaluateLearnerModel(answers, { resamples: 300, seed: 1 });
  assert.equal(evaluation.answersRead, 30 * 21);
  assert.equal(evaluation.students, 30);
  assert.equal(evaluation.answersWithoutPrediction, 30);

  const heldOut = evaluation.heldOut!;
  assert.equal(heldOut.answers, 30);
  const heldOutAnswers = answers.filter((graded) => graded.phase === "held-out");
  assertClose(heldOut.auroc!.auroc, areaUnderRocCurve(heldOutAnswers.map((graded) => graded.predictedProbabilityCorrect!), heldOutAnswers.map((graded) => graded.correct))!, 1e-12);

  const { model, baseline, comparison } = evaluation.nextAnswer!;
  assert.equal(model.answers, 30 * 19);
  assert.ok(model.auroc!.auroc > 0.75, `model AUROC ${model.auroc!.auroc}`);
  assert.ok(model.logLoss! < baseline.logLoss!);
  assert.ok(model.brierScore! < baseline.brierScore!);
  assert.ok(comparison.aurocDeLong!.difference > 0 && comparison.aurocDeLong!.pValue < 0.001);
  assert.ok(comparison.aurocDifference.interval!.lower > 0);
  assert.ok(comparison.logLossDifference.interval!.upper < 0);
  assert.ok(comparison.brierDifference.interval!.upper < 0);
  // Answers within a student are correlated, so the student bootstrap isn't narrower than DeLong by much, if at all.
  const bootstrapWidth = model.aurocStudentBootstrap.interval!.upper - model.aurocStudentBootstrap.interval!.lower;
  assert.ok(bootstrapWidth > 0.5 * (model.auroc!.interval.upper - model.auroc!.interval.lower));

  assert.deepEqual(evaluation.byPhase.map((phase) => [phase.phase, phase.answers]), [
    ["diagnostic", 30 * 7],
    ["tutor", 30 * 12],
    ["held-out", 30],
  ]);
  assert.deepEqual(evaluation.bootstrap, { resamples: 300, seed: 1 });
});

test("the Markdown section reports both analyses and says which interval to quote", () => {
  const evaluation = evaluateLearnerModel(simulateEvidence(12, 15, 4), { resamples: 200, seed: 2 });
  const markdown = renderLearnerModelReport(evaluation, { sourceName: "evidence.jsonl", generatedOn: "2027-02-01", problemCount: 2 });
  for (const heading of [
    "## Learner model: placement validity and next-answer prediction",
    "### Placement validity (held-out questions)",
    "### Next-answer prediction",
    "#### Calibration of the learner model",
    "### By phase",
    "### Notes on method",
  ]) {
    assert.ok(markdown.includes(`${heading}\n`), `missing ${heading}`);
  }
  assert.ok(markdown.includes("192 graded answers from 12 students; 12 without a prediction left out; 2 unreadable records skipped"));
  assert.ok(markdown.includes("200 resamples, seed 2"));
  assert.match(markdown, /\| Learner model \| 0\.\d{3} \[0\.\d{3}, [01]\.\d{3}\] \| \[/);
  assert.ok(markdown.includes("| Global average (baseline) |"));
  assert.ok(markdown.includes("Only 12 students"));
  assert.ok(!/NaN|Infinity/.test(markdown));
});

test("evidence with no held-out answers, or nothing else, says so instead of printing empty numbers", () => {
  const onlyHeldOut = evaluateLearnerModel(
    [answer({ studentId: "S1", timeMilliseconds: 1, correct: true, phase: "held-out", predictedProbabilityCorrect: 0.7 })],
    { resamples: 100 },
  );
  assert.equal(onlyHeldOut.nextAnswer, null);
  assert.equal(onlyHeldOut.heldOut!.auroc, null);
  const markdown = renderLearnerModelReport(onlyHeldOut, { sourceName: "e.jsonl", generatedOn: "2027-02-01" });
  assert.ok(markdown.includes("No scored answers outside the held-out questions yet."));
  assert.ok(markdown.includes("AUROC: not defined"));

  const noHeldOut = evaluateLearnerModel([answer({ studentId: "S1", timeMilliseconds: 1, correct: true }), answer({ studentId: "S1", timeMilliseconds: 2, correct: false })], {
    resamples: 100,
  });
  assert.equal(noHeldOut.heldOut, null);
  assert.ok(renderLearnerModelReport(noHeldOut, { sourceName: "e.jsonl", generatedOn: "2027-02-01" }).includes("No held-out answers yet."));
});
