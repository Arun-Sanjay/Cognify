// Command line for the evaluation (plan §10). Separate from the bridge
// process: it reads a file, writes Markdown, and exits. Usage is in
// docs/evaluation/data-and-analysis.md; in short, after a bridge build:
//
//   node dist/src/evaluation/evaluationCli.js pilot marks.csv --out pilot-results.md
//   node dist/src/evaluation/evaluationCli.js learner-model evidence.jsonl --out model-results.md
//   node dist/src/evaluation/evaluationCli.js power --pairs 10,20,30
//   node dist/src/evaluation/evaluationCli.js allocate --count 20 --track lateral-entry --seed 41729
//
// Without --out the Markdown goes to stdout. Problems go to stderr; a sheet
// with errors produces no report (exit code 1), so wrong marks can't quietly
// become results.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allocateSequences, allocationCsv, participantCodes } from "./allocation.js";
import { analyzePilot } from "./analyzePilot.js";
import { evaluateLearnerModel, parseLearnerEvidence } from "./learnerEvidence.js";
import { AktModel, type AktModelFile } from "../knowledgeTracing/aktModel.js";
import { compareKnowledgeTracing, renderKnowledgeTracingComparison } from "./knowledgeTracingComparison.js";
import { renderLearnerModelReport } from "./learnerModelReport.js";
import { formatNumber, markdownTable } from "./markdownFormatting.js";
import { parsePilotSheet } from "./pilotData.js";
import { renderPilotReport } from "./pilotReport.js";
import { minimumDetectableDz, pairedTTestPower } from "./power.js";
import { normalQuantile } from "./distributions.js";

export interface CliEnvironment {
  readTextFile(filePath: string): Promise<string>;
  writeTextFile(filePath: string, text: string): Promise<void>;
  writeOutput(text: string): void;
  writeError(text: string): void;
  /** YYYY-MM-DD for the report's date line. */
  today(): string;
}

export const USAGE = `Usage:
  evaluationCli pilot <marks.csv> [--out <results.md>]
  evaluationCli learner-model <evidence.jsonl|.json|.csv> [--out <results.md>] [--resamples 2000] [--seed 20261113]
                [--knowledge-tracing <kt_model/models/cognify-maths-akt.json>]
  evaluationCli power [--pairs 10,15,20,25,30,40] [--power 0.8] [--alpha 0.05]
  evaluationCli allocate (--count 20 [--prefix P] | --ids P01,P02,…) --track <name> --seed <whole number> [--block 4] [--out <allocation.csv>]`;

interface ParsedArguments {
  command: string | undefined;
  positional: string[];
  options: Map<string, string>;
}

function parseArguments(argumentsList: readonly string[]): ParsedArguments {
  const [command, ...rest] = argumentsList;
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument.startsWith("--")) {
      const [name, inlineValue] = argument.slice(2).split("=", 2);
      const value = inlineValue ?? rest[index + 1];
      if (inlineValue === undefined) index += 1;
      options.set(name, value ?? "");
    } else {
      positional.push(argument);
    }
  }
  return { command, positional, options };
}

/** Runs one command; returns the process exit code. */
export async function runEvaluationCli(argumentsList: readonly string[], environment: CliEnvironment): Promise<number> {
  const { command, positional, options } = parseArguments(argumentsList);
  const emit = async (markdown: string): Promise<void> => {
    const outputPath = options.get("out");
    if (outputPath) {
      await environment.writeTextFile(outputPath, markdown);
      environment.writeError(`Wrote ${outputPath}\n`);
    } else {
      environment.writeOutput(markdown);
    }
  };

  if (command === "pilot") {
    const inputPath = positional[0];
    if (!inputPath) return usageError(environment, "pilot needs the marks CSV");
    const sheet = parsePilotSheet(await environment.readTextFile(inputPath));
    for (const warning of sheet.warnings) environment.writeError(`warning: ${warning.lineNumber === null ? "" : `line ${warning.lineNumber}: `}${warning.message}\n`);
    if (sheet.errors.length > 0) {
      for (const error of sheet.errors) environment.writeError(`error: ${error.lineNumber === null ? "" : `line ${error.lineNumber}: `}${error.message}\n`);
      environment.writeError(`${sheet.errors.length} problem(s) in ${inputPath}; fix them and run again. No report written.\n`);
      return 1;
    }
    const analysis = analyzePilot(sheet.rows);
    await emit(renderPilotReport(analysis, { sourceName: path.basename(inputPath), generatedOn: environment.today(), warnings: sheet.warnings }));
    return 0;
  }

  if (command === "learner-model") {
    const inputPath = positional[0];
    if (!inputPath) return usageError(environment, "learner-model needs the evidence export");
    const resamples = options.has("resamples") ? Number(options.get("resamples")) : undefined;
    const seed = options.has("seed") ? Number(options.get("seed")) : undefined;
    if (resamples !== undefined && !(Number.isInteger(resamples) && resamples >= 100)) return usageError(environment, "--resamples must be a whole number ≥ 100");
    if (seed !== undefined && !Number.isInteger(seed)) return usageError(environment, "--seed must be a whole number");
    const evidence = parseLearnerEvidence(await environment.readTextFile(inputPath), inputPath);
    for (const problem of evidence.problems) environment.writeError(`skipped record ${problem.sourcePosition}: ${problem.message}\n`);
    if (evidence.answers.length === 0) {
      environment.writeError(`No readable graded answers in ${inputPath}. No report written.\n`);
      return 1;
    }
    const evaluation = evaluateLearnerModel(evidence.answers, { resamples, seed });
    let report = renderLearnerModelReport(evaluation, { sourceName: path.basename(inputPath), generatedOn: environment.today(), problemCount: evidence.problems.length });
    const modelPath = options.get("knowledge-tracing");
    if (modelPath) {
      const model = new AktModel(JSON.parse(await environment.readTextFile(modelPath)) as AktModelFile);
      report += `\n${renderKnowledgeTracingComparison(compareKnowledgeTracing(model, evidence.answers, { resamples, seed }), model.file.trainedOn)}`;
    }
    await emit(report);
    return 0;
  }

  if (command === "power") {
    const pairsList = (options.get("pairs") ?? "10,15,20,25,30,40,50").split(",").map((text) => Number(text.trim()));
    const power = Number(options.get("power") ?? "0.8");
    const alpha = Number(options.get("alpha") ?? "0.05");
    if (pairsList.some((pairs) => !(Number.isInteger(pairs) && pairs >= 3))) return usageError(environment, "--pairs must be whole numbers ≥ 3, comma-separated");
    if (!(power > 0 && power < 1) || !(alpha > 0 && alpha < 1)) return usageError(environment, "--power and --alpha must be between 0 and 1");
    await emit(renderPowerTable(pairsList, power, alpha));
    return 0;
  }

  if (command === "allocate") {
    const seedText = options.get("seed");
    const track = options.get("track") ?? "";
    const blockSize = Number(options.get("block") ?? "4");
    // The seed is required, so it is chosen and written down on purpose (the protocol records it).
    if (!seedText || !/^\d+$/.test(seedText)) return usageError(environment, "allocate needs --seed, a whole number you record in the protocol");
    if (!/^[\w\-]+$/.test(track)) return usageError(environment, "allocate needs --track, letters, digits and hyphens only (it goes into a CSV)");
    if (!(Number.isInteger(blockSize) && blockSize >= 2 && blockSize % 2 === 0)) return usageError(environment, "--block must be an even whole number");
    let participantIds: string[];
    if (options.has("ids")) {
      participantIds = (options.get("ids") ?? "").split(",").map((text) => text.trim()).filter((text) => text !== "");
    } else {
      const count = Number(options.get("count"));
      if (!(Number.isInteger(count) && count >= 1)) return usageError(environment, "allocate needs --count or --ids");
      participantIds = participantCodes(count, options.get("prefix") ?? "P");
    }
    if (participantIds.length === 0 || new Set(participantIds).size !== participantIds.length) return usageError(environment, "--ids must be unique, comma-separated codes");
    await emit(allocationCsv(allocateSequences(participantIds, Number(seedText), blockSize), track));
    return 0;
  }

  return usageError(environment, command ? `unknown command "${command}"` : "no command");
}

/** The minimum detectable dz for each pilot size, for pilot-protocol.md and the report's method section. */
export function renderPowerTable(pairsList: readonly number[], power = 0.8, alpha = 0.05): string {
  const normalApproximation = (pairs: number): number => (normalQuantile(1 - alpha / 2) + normalQuantile(power)) / Math.sqrt(pairs);
  return (
    [
      `Minimum detectable effect for the paired t test, two-sided α = ${alpha}, power ${power} (exact, noncentral t; the normal approximation is too optimistic at these sizes):`,
      "",
      markdownTable(
        ["Participants (pairs)", "Minimum detectable dz", "Normal approximation", "Power at dz 0.5"],
        pairsList.map((pairs) => [
          String(pairs),
          formatNumber(minimumDetectableDz(pairs, power, { alpha }), 2),
          formatNumber(normalApproximation(pairs), 2),
          formatNumber(pairedTTestPower(0.5, pairs, { alpha }), 2),
        ]),
        [true, true, true, true],
      ),
    ].join("\n") + "\n"
  );
}

function usageError(environment: CliEnvironment, message: string): number {
  environment.writeError(`${message}\n\n${USAGE}\n`);
  return 2;
}

const nodeEnvironment: CliEnvironment = {
  readTextFile: (filePath) => fs.readFile(filePath, "utf8"),
  writeTextFile: (filePath, text) => fs.writeFile(filePath, text, "utf8"),
  writeOutput: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
  // The local date (en-CA formats as YYYY-MM-DD), not UTC's, which is a day behind in India until 05:30.
  today: () => new Date().toLocaleDateString("en-CA"),
};

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runEvaluationCli(process.argv.slice(2), nodeEnvironment).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
