// Writes the knowledge tracing dataset for the real graph (knowledgeTracingData.ts)
// and the app's learner model's predictions on its test students, as a
// kt_model run that kt_model/src/compare.py can read. From a private build:
//
//   cd bridge && npx tsc -p . --outDir .build-kt
//   node .build-kt/src/learner/simulator/knowledgeTracingDataCli.js --out ../kt_model/runs/cognify-maths
//
// Options: --students 20000 (training and validation), --test-students 3000,
// --seed 20261216, --graph-json (graph/build/graph.json).

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { readCompiledGraph } from "./compiledGraphAdapter.js";
import { historyCsvRow, knowledgeTracingVocabulary, learnerModelPredictions, routesForHistories, simulateHistory } from "./knowledgeTracingData.js";
import { defaultGraphJsonPath } from "./simulateCli.js";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    students: { type: "string", default: "20000" },
    "test-students": { type: "string", default: "3000" },
    seed: { type: "string", default: "20261216" },
    "graph-json": { type: "string", default: defaultGraphJsonPath },
  },
});
const [students, testStudents, seed] = [values.students, values["test-students"], values.seed].map(Number);
if (!values.out || ![students, testStudents, seed].every((value) => Number.isInteger(value) && value > 0)) {
  console.error("Usage: knowledgeTracingDataCli --out <folder> [--students 20000] [--test-students 3000] [--seed 20261216] [--graph-json <graph.json>]");
  process.exit(2);
}
const compiled = readCompiledGraph(values["graph-json"]);
if (!compiled) {
  console.error(`No graph at ${values["graph-json"]}: run npm run graph:build first.`);
  process.exit(1);
}

const dataDirectory = path.join(values.out, "data");
const learnerModelDirectory = path.join(values.out, "learner-model");
for (const directory of [dataDirectory, learnerModelDirectory]) fs.mkdirSync(directory, { recursive: true });

const routes = routesForHistories(compiled, seed);
const vocabulary = knowledgeTracingVocabulary(compiled, routes);
const writeJson = (name: string, value: unknown) => fs.writeFileSync(path.join(dataDirectory, name), `${JSON.stringify(value, null, 1)}\n`);
writeJson("keyid2idx.json", vocabulary.keyToIndex);
writeJson("concept_map.json", vocabulary.conceptMap);
writeJson("source.json", { graphContentHash: vocabulary.graphContentHash, seed, students, testStudents });

const header = "uid,questions,concepts,responses";
let answerCount = 0;
let correctCount = 0;
function writeHistories(fileName: string, prefix: string, count: number, predictions?: string[]): void {
  const rows = [header];
  for (let position = 0; position < count; position += 1) {
    const history = simulateHistory(routes, `${prefix}${position}`, seed);
    answerCount += history.answers.length;
    correctCount += history.answers.reduce((sum, answer) => sum + answer.correct, 0);
    rows.push(historyCsvRow(history));
    if (predictions) {
      const { world } = routes.find((route) => route.world.routeId === history.routeId)!;
      // The first answer has no history, so kt_model predicts from the second on.
      learnerModelPredictions(world, history).forEach((probability, index) => {
        if (index > 0) predictions.push(`${history.uid},${index},${history.answers[index].correct},${probability}`);
      });
    }
  }
  fs.writeFileSync(path.join(dataDirectory, fileName), `${rows.join("\n")}\n`);
}
writeHistories("train_valid.csv", "train_", students);
const predictions = ["uid,t,label,probability"];
writeHistories("test.csv", "test_", testStudents, predictions);
fs.writeFileSync(path.join(learnerModelDirectory, "test.csv.gz"), gzipSync(`${predictions.join("\n")}\n`));
console.log(
  `${students + testStudents} students, ${answerCount} answers (${((100 * correctCount) / answerCount).toFixed(1)}% right), ` +
    `${Object.keys(vocabulary.keyToIndex.concepts).length} skills, ${Object.keys(vocabulary.keyToIndex.questions).length} questions → ${values.out}`,
);
