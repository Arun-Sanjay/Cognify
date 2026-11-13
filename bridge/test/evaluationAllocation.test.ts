// The pilot's random allocation to sequences: balanced blocks, reproducible
// from the seed, and written as a CSV for the key sheet.

import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateSequences, allocationCsv, participantCodes } from "../src/evaluation/allocation.js";
import { runEvaluationCli, type CliEnvironment } from "../src/evaluation/evaluationCli.js";

test("every full block is half Cognify-first and half usual-first", () => {
  const allocations = allocateSequences(participantCodes(24), 41729, 4);
  assert.equal(allocations.length, 24);
  for (let blockStart = 0; blockStart < 24; blockStart += 4) {
    const block = allocations.slice(blockStart, blockStart + 4);
    assert.equal(block.filter((allocation) => allocation.firstCondition === "cognify").length, 2);
  }
  // Not simply alternating: the order within blocks is random.
  const pattern = allocations.map((allocation) => (allocation.firstCondition === "cognify" ? "C" : "U")).join("");
  assert.notEqual(pattern, "CUCU".repeat(6));
});

test("the same seed gives the same list; another seed gives another", () => {
  const codes = participantCodes(20);
  assert.deepEqual(allocateSequences(codes, 7), allocateSequences(codes, 7));
  assert.notDeepEqual(allocateSequences(codes, 7), allocateSequences(codes, 8));
});

test("a partial last block keeps the sequences within half a block of each other", () => {
  for (let seed = 1; seed <= 50; seed += 1) {
    const allocations = allocateSequences(participantCodes(11), seed, 4);
    const cognifyFirst = allocations.filter((allocation) => allocation.firstCondition === "cognify").length;
    assert.ok(Math.abs(cognifyFirst - (11 - cognifyFirst)) <= 2, `seed ${seed}: ${cognifyFirst} of 11`);
  }
});

test("bad block sizes and duplicate codes are refused", () => {
  assert.throws(() => allocateSequences(["P01"], 1, 3), /even/);
  assert.throws(() => allocateSequences(["P01", "P01"], 1), /unique/);
});

test("codes are zero-padded and the CSV names both periods", () => {
  assert.deepEqual(participantCodes(3), ["P01", "P02", "P03"]);
  assert.equal(participantCodes(120, "S")[0], "S001");
  assert.equal(
    allocationCsv([{ participantId: "P01", firstCondition: "usual" }], "lateral-entry"),
    "participant_id,track,sequence,period_1,period_2\nP01,lateral-entry,usual-first,usual,cognify\n",
  );
});

test("allocate on the command line needs a seed and a track, and prints the CSV", async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const environment: CliEnvironment = {
    readTextFile: async () => "",
    writeTextFile: async () => {},
    writeOutput: (text) => output.push(text),
    writeError: (text) => errors.push(text),
    today: () => "2027-02-01",
  };
  assert.equal(await runEvaluationCli(["allocate", "--count", "8", "--track", "lateral-entry"], environment), 2);
  assert.equal(await runEvaluationCli(["allocate", "--count", "8", "--seed", "5", "--track", "two words"], environment), 2);
  assert.equal(await runEvaluationCli(["allocate", "--ids", "A1,A2,A3,A4", "--seed", "5", "--track", "catch-up"], environment), 0);
  const lines = output.join("").trim().split("\n");
  assert.equal(lines[0], "participant_id,track,sequence,period_1,period_2");
  assert.deepEqual(lines.slice(1).map((line) => line.split(",")[0]), ["A1", "A2", "A3", "A4"]);
  assert.equal(lines.filter((line) => line.includes(",cognify-first,")).length, 2);
});
