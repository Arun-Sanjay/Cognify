// The knowledge tracing model in the bridge: the TypeScript forward pass
// against PyTorch's own outputs (fixtures/knowledgeTracing/parity.json, from
// kt_model/src/export_app_model.py --parity-fixture), what counts as history,
// and the shipped model on the real graph.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareKnowledgeTracing, renderKnowledgeTracingComparison } from "../src/evaluation/knowledgeTracingComparison.js";
import type { GradedAnswer } from "../src/evaluation/learnerEvidence.js";
import { AktModel, binaryEntropy, type AktModelFile } from "../src/knowledgeTracing/aktModel.js";
import { forecastSkill, tracedAnswers } from "../src/knowledgeTracing/skillForecast.js";
import { learnerModelPredictions, routesForHistories, simulateHistory, historyCsvRow, longestHistory } from "../src/learner/simulator/knowledgeTracingData.js";
import { readCompiledGraph } from "../src/learner/simulator/compiledGraphAdapter.js";
import { defaultGraphJsonPath } from "../src/learner/simulator/simulateCli.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const parity = JSON.parse(fs.readFileSync(path.join(bridgeDirectory, "test/fixtures/knowledgeTracing/parity.json"), "utf8")) as {
  model: AktModelFile;
  sequences: { questions: number[]; responses: number[]; probabilities: number[]; entropies: number[] }[];
};
const shippedModelPath = path.join(bridgeDirectory, "..", "kt_model", "models", "cognify-maths-akt.json");

test("every prediction matches PyTorch, whatever the history's length", () => {
  const model = new AktModel(parity.model);
  const skills = parity.model.skillIds.length;
  for (const { questions, responses, probabilities, entropies } of parity.sequences) {
    const answers = questions.map((itemIndex, index) => ({ itemIndex, skillIndex: itemIndex % skills, correct: responses[index] === 1 }));
    for (let next = 1; next < answers.length; next += 1) {
      const predicted = model.probability(model.readHistory(answers.slice(0, next)), answers[next]);
      assert.ok(Math.abs(predicted - probabilities[next - 1]) < 1e-5, `${predicted} against ${probabilities[next - 1]}`);
      assert.ok(Math.abs(binaryEntropy(predicted) - entropies[next - 1]) < 1e-4);
    }
  }
});

test("a model file this code can't run is refused", () => {
  assert.throws(() => new AktModel({ ...parity.model, formatVersion: 2 }), /format 2/);
  const { "ffn.3.weight": _missing, ...tensors } = parity.model.tensors;
  assert.throws(() => new AktModel({ ...parity.model, tensors }), /ffn\.3\.weight/);
});

const row = (skillId: string, itemId: string, gradedCorrectness: number, phase: "tutor" | "held-out" = "tutor") => ({ skillId, itemId, gradedCorrectness, phase });

test("history leaves out held-out questions and anything the model never saw", () => {
  const model = new AktModel(parity.model);
  const evidence = [row("S0", "Q0", 1), row("S1", "Q1", 0, "held-out"), row("S0", "NEW", 1), row("NEW", "Q2", 1), row("S2", "Q2", 0)];
  assert.deepEqual(tracedAnswers(model, evidence), [
    { skillIndex: 0, itemIndex: 0, correct: true },
    { skillIndex: 2, itemIndex: 2, correct: false },
  ]);
});

test("a forecast needs a skill it knows and five answers", () => {
  const model = new AktModel(parity.model);
  const evidence = [0, 1, 2, 3].map((index) => row(`S${index % 3}`, `Q${index}`, 1));
  assert.deepEqual(forecastSkill(model, { skillId: "S9", itemIds: ["Q0"], evidence }), { kind: "not-covered" });
  assert.deepEqual(forecastSkill(model, { skillId: "S0", itemIds: ["NEW"], evidence }), { kind: "not-covered" });
  assert.deepEqual(forecastSkill(model, { skillId: "S0", itemIds: ["Q0"], evidence }), { kind: "too-few-answers", answersUsed: 4 });
  const forecast = forecastSkill(model, { skillId: "S0", itemIds: ["Q0", "Q3"], evidence: [...evidence, row("S1", "Q4", 0)] });
  assert.ok(forecast.kind === "forecast" && forecast.answersUsed === 5 && forecast.probability > 0 && forecast.probability < 1);
});

test("the shipped model runs on the real graph: right answers raise a forecast, wrong ones lower it, in good time", () => {
  const model = AktModel.read(shippedModelPath);
  const graph = readCompiledGraph(defaultGraphJsonPath)!;
  const covered = graph.items.filter((item) => model.itemIndex(item.id) !== undefined && model.skillIndex(item.skill) !== undefined);
  assert.ok(covered.length > 1500, `only ${covered.length} of the graph's questions are in the model: retrain it (kt_model/README.md)`);
  const skillId = covered.find((item) => item.skill.startsWith("ALG."))!.skill;
  const itemIds = covered.filter((item) => item.skill === skillId).map((item) => item.id);
  const history = (correct: number) => Array.from({ length: 150 }, (_, index) => row(index < 144 ? covered[index * 7].skill : skillId, index < 144 ? covered[index * 7].id : itemIds[index % itemIds.length], index < 144 ? index % 2 : correct));
  const started = performance.now();
  const right = forecastSkill(model, { skillId, itemIds, evidence: history(1) });
  const elapsed = performance.now() - started;
  const wrong = forecastSkill(model, { skillId, itemIds, evidence: history(0) });
  assert.ok(right.kind === "forecast" && wrong.kind === "forecast");
  assert.equal(right.answersUsed, longestHistory - 1);
  assert.ok(right.probability > wrong.probability + 0.2, `${right.probability} against ${wrong.probability}`);
  assert.ok(elapsed < 250, `${elapsed} ms`);
});

test("simulated histories are reproducible, fit kt_model's format, and stay in the route's scope", () => {
  const routes = routesForHistories(readCompiledGraph(defaultGraphJsonPath)!, 5);
  const inScope = new Map(routes.map((route) => [route.world.routeId, new Set(route.skillIds)]));
  for (let index = 0; index < 20; index += 1) {
    const history = simulateHistory(routes, `s${index}`, 5);
    assert.deepEqual(simulateHistory(routes, `s${index}`, 5), history);
    assert.ok(history.answers.length >= 30 && history.answers.length <= longestHistory);
    assert.equal(historyCsvRow(history).split('"').length, 7);
    assert.ok(history.answers.every((answer) => inScope.get(history.routeId)!.has(answer.item.skillId)));
    const predictions = learnerModelPredictions(routes.find((route) => route.world.routeId === history.routeId)!.world, history);
    assert.ok(predictions.length === history.answers.length && predictions.every((value) => value > 0 && value < 1));
  }
});

test("the comparison scores both models on the same answers, from earlier answers only", () => {
  const model = new AktModel(parity.model);
  const answers = ["a", "b", "c"].flatMap((studentId, student): GradedAnswer[] =>
    Array.from({ length: 20 }, (_, index) => {
      const item = (index * 5 + student) % 6;
      return {
        sourcePosition: student * 20 + index,
        studentId,
        timeMilliseconds: index,
        skillId: `S${item % 3}`,
        itemId: `Q${item}`,
        phase: "tutor",
        gradedCorrectness: (index * 7 + student) % 3 === 0 ? 0 : 1,
        correct: (index * 7 + student) % 3 !== 0,
        predictedProbabilityCorrect: 0.6,
      };
    }),
  );
  const comparison = compareKnowledgeTracing(model, answers, { resamples: 100 })!;
  assert.deepEqual([comparison.answers, comparison.students], [45, 3]);
  assert.equal(comparison.learnerModel.auroc, 0.5);
  // Changing the last answer can't change any prediction, only that answer's own score.
  const flipped = answers.map((answer, index) => (index === 19 ? { ...answer, correct: !answer.correct } : answer));
  const moved = Math.abs(compareKnowledgeTracing(model, flipped, { resamples: 100 })!.knowledgeTracing.accuracy - comparison.knowledgeTracing.accuracy);
  assert.ok(Math.abs(moved - 1 / 45) < 1e-12);
  assert.match(renderKnowledgeTracingComparison(comparison, "simulated students"), /45 answers from 3 students.*simulated students/);
  assert.equal(compareKnowledgeTracing(model, answers.slice(0, 5)), null);
});
