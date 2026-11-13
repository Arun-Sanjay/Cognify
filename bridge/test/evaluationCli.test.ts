// The evaluation command line, end to end against a throwaway folder: read a
// file, write the Markdown, refuse a sheet with mistakes.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { renderPowerTable, runEvaluationCli, type CliEnvironment } from "../src/evaluation/evaluationCli.js";

interface CapturedEnvironment extends CliEnvironment {
  output: string[];
  errors: string[];
}

function capturingEnvironment(): CapturedEnvironment {
  const output: string[] = [];
  const errors: string[] = [];
  return {
    output,
    errors,
    readTextFile: (filePath) => fs.readFile(filePath, "utf8"),
    writeTextFile: (filePath, text) => fs.writeFile(filePath, text, "utf8"),
    writeOutput: (text) => output.push(text),
    writeError: (text) => errors.push(text),
    today: () => "2027-02-01",
  };
}

async function temporaryFolder(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "cognify-evaluation-cli-test-"));
}

const MARKS = [
  "participant_id,track,topic,condition,period,pre,post,delayed,max_score",
  "P01,lateral-entry,partial-fractions,cognify,1,4,12,11,16",
  "P01,lateral-entry,integration-by-parts,usual,2,4,8,7,16",
  "P02,lateral-entry,partial-fractions,usual,1,8,10,10,16",
  "P02,lateral-entry,integration-by-parts,cognify,2,6,14,12,16",
  "P03,lateral-entry,partial-fractions,cognify,1,2,9,8,16",
  "P03,lateral-entry,integration-by-parts,usual,2,4,7,6,16",
  "P04,lateral-entry,partial-fractions,usual,1,6,8,,16",
].join("\n");

test("pilot: writes the results section to --out, and passes sheet warnings on", async () => {
  const folder = await temporaryFolder();
  const marksPath = path.join(folder, "marks.csv");
  const resultsPath = path.join(folder, "pilot-results.md");
  await fs.writeFile(marksPath, MARKS);
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["pilot", marksPath, "--out", resultsPath], environment), 0);
  const markdown = await fs.readFile(resultsPath, "utf8");
  assert.ok(markdown.startsWith("## Pilot results\n"));
  assert.ok(markdown.includes("from `marks.csv` on 2027-02-01"));
  assert.ok(markdown.includes("Only one condition (left out of the paired comparison): P04."));
  assert.deepEqual(environment.output, []);
  assert.ok(environment.errors.some((line) => line.startsWith("warning: line 8: P04 has only a usual row")));
  assert.ok(environment.errors.some((line) => line.startsWith(`Wrote ${resultsPath}`)));
});

test("pilot: without --out the Markdown goes to stdout", async () => {
  const folder = await temporaryFolder();
  const marksPath = path.join(folder, "marks.csv");
  await fs.writeFile(marksPath, MARKS);
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["pilot", marksPath], environment), 0);
  assert.ok(environment.output.join("").startsWith("## Pilot results\n"));
});

test("pilot: a sheet with mistakes gives every error with its line and no report", async () => {
  const folder = await temporaryFolder();
  const marksPath = path.join(folder, "marks.csv");
  const resultsPath = path.join(folder, "pilot-results.md");
  await fs.writeFile(marksPath, `${MARKS}\nP05,lateral-entry,partial-fractions,cognify,1,4,20,,16\nP06,lateral-entry,fractions,both,1,4,8,,16`);
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["pilot", marksPath, "--out", resultsPath], environment), 1);
  assert.ok(environment.errors.includes("error: line 9: post 20 is outside 0…16\n"));
  assert.ok(environment.errors.includes('error: line 10: condition must be "cognify" or "usual", got "both"\n'));
  assert.ok(environment.errors.some((line) => line.startsWith("2 problem(s)")));
  await assert.rejects(fs.access(resultsPath));
});

test("learner-model: reads a JSON Lines export and writes the section, honouring --resamples and --seed", async () => {
  const folder = await temporaryFolder();
  const evidencePath = path.join(folder, "evidence.jsonl");
  const lines: string[] = [];
  for (let student = 0; student < 6; student += 1) {
    for (let index = 0; index < 8; index += 1) {
      const correct = (student + index) % 3 !== 0;
      lines.push(
        JSON.stringify({
          studentId: `S${student}`,
          time: new Date(Date.UTC(2027, 0, 10, 9, student * 10 + index)).toISOString(),
          skillId: "A",
          phase: index === 7 ? "held-out" : "tutor",
          c: correct ? 1 : 0,
          pPredBefore: correct ? 0.7 : 0.4,
        }),
      );
    }
  }
  lines.push("{broken");
  await fs.writeFile(evidencePath, lines.join("\n"));
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["learner-model", evidencePath, "--resamples", "150", "--seed", "7"], environment), 0);
  const markdown = environment.output.join("");
  assert.ok(markdown.includes("48 graded answers from 6 students; 1 unreadable records skipped"));
  assert.ok(markdown.includes("150 resamples, seed 7"));
  assert.ok(environment.errors.includes("skipped record 49: not valid JSON\n"));
});

test("learner-model: refuses bad options and an export with nothing readable", async () => {
  const folder = await temporaryFolder();
  const evidencePath = path.join(folder, "evidence.jsonl");
  await fs.writeFile(evidencePath, "nonsense\n");
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["learner-model", evidencePath, "--resamples", "5"], environment), 2);
  assert.equal(await runEvaluationCli(["learner-model", evidencePath], environment), 1);
  assert.ok(environment.errors.some((line) => line.startsWith("No readable graded answers")));
});

test("power: the table shows the plan's pilot sizes", async () => {
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["power", "--pairs", "20,30"], environment), 0);
  const table = environment.output.join("");
  assert.ok(table.includes("| 20 | 0.66 | 0.63 | 0.56 |"), table);
  assert.ok(table.includes("| 30 | 0.53 | 0.51 | 0.75 |"), table);
  assert.equal(renderPowerTable([20, 30]), table);
});

test("an unknown or missing command prints the usage and exits 2", async () => {
  const environment = capturingEnvironment();
  assert.equal(await runEvaluationCli(["report"], environment), 2);
  assert.equal(await runEvaluationCli([], environment), 2);
  assert.equal(await runEvaluationCli(["pilot"], environment), 2);
  assert.equal(await runEvaluationCli(["power", "--pairs", "2"], environment), 2);
  assert.ok(environment.errors.every((text) => text.includes("Usage:")));
});
