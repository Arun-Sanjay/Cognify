// graph:check and graph:build (bridge/package.json). Compiled by tsconfig.graph.json into
// bridge/.build-graph, never into dist/ (the app runs the bridge from dist).
//
//   npm run graph:check                         every problem, grouped by file and id, plus per-file counts
//   npm run graph:check -- --file algebra       only problems in files named algebra (skills, items, edges)
//   npm run graph:check -- --errors-only        hide warnings
//   npm run graph:check -- --summary            counts by problem code instead of every problem
//   npm run graph:check -- --item ALG.QUAD.FORMULA.I2   one item's check in detail
//   npm run graph:build                         check, then write graph/build/ (refuses while errors remain)
//   … -- --graph <folder>                       another graph folder (default: the repo's graph/)
//   node .build-graph/src/graph/graphCli.js stats --out docs/graph/graph-v1-statistics.md
//                                               the statistics report (graphStatisticsCommand.ts); with
//                                               --faculty-sample it also redraws the faculty gold sample
//
// Exit code 1 when there are errors (in the --file selection, if given).

import path from "node:path";
import { writeCompiledGraph } from "./compileGraph.js";
import { defaultGraphDirectory, fileMatches } from "./graphLocations.js";
import { graphSourceExists } from "./loadGraphSource.js";
import { runGraphCheck, type GraphCheckResult } from "./graphPipeline.js";
import { runStatisticsCommand } from "./graphStatisticsCommand.js";
import type { GraphProblem, SourceFileSummary } from "./types.js";

interface CliOptions {
  command: "check" | "build" | "stats";
  graphDirectory: string;
  file?: string;
  item?: string;
  errorsOnly: boolean;
  summary: boolean;
  /** stats only */
  out?: string;
  data?: string;
  label?: string;
  date?: string;
  facultySample: boolean;
  allowStale: boolean;
}

const usage = [
  "usage: graphCli.js check|build [--file <name>] [--item <id>] [--errors-only] [--summary] [--graph <folder>]",
  "       graphCli.js stats --out <report.md> [--faculty-sample] [--data <folder>] [--label v1] [--date YYYY-MM-DD] [--allow-stale] [--graph <folder>]",
].join("\n");

function parseArguments(argv: string[]): CliOptions | string {
  const [command, ...rest] = argv;
  if (command !== "check" && command !== "build" && command !== "stats") return usage;
  const options: CliOptions = {
    command,
    graphDirectory: process.env.COGNIFY_GRAPH_DIRECTORY ?? defaultGraphDirectory,
    errorsOnly: false,
    summary: false,
    facultySample: false,
    allowStale: false,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    const value = () => {
      const next = rest[index + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(`${argument} needs a value`);
      index += 1;
      return next;
    };
    try {
      if (argument === "--file") options.file = value();
      else if (argument === "--item") options.item = value();
      else if (argument === "--graph") options.graphDirectory = path.resolve(value());
      else if (argument === "--errors-only") options.errorsOnly = true;
      else if (argument === "--summary") options.summary = true;
      else if (command === "stats" && argument === "--out") options.out = value();
      else if (command === "stats" && argument === "--data") options.data = value();
      else if (command === "stats" && argument === "--label") options.label = value();
      else if (command === "stats" && argument === "--date") options.date = value();
      else if (command === "stats" && argument === "--faculty-sample") options.facultySample = true;
      else if (command === "stats" && argument === "--allow-stale") options.allowStale = true;
      else return `unknown option ${argument}\n${usage}`;
    } catch (error) {
      return (error as Error).message;
    }
  }
  if (command === "stats" && !options.out) return `stats needs --out <report.md> (e.g. --out docs/graph/graph-v1-statistics.md)\n${usage}`;
  return options;
}

function main(): number {
  const parsed = parseArguments(process.argv.slice(2));
  if (typeof parsed === "string") {
    console.error(parsed);
    return 2;
  }
  const options = parsed;
  if (!graphSourceExists(options.graphDirectory)) {
    console.error(`No graph source yet: ${path.join(options.graphDirectory, "src")} doesn't exist. See graph/README.md to start one.`);
    return 1;
  }
  if (options.command === "stats") {
    const stats = runStatisticsCommand({
      graphDirectory: options.graphDirectory,
      out: options.out!,
      data: options.data,
      label: options.label,
      date: options.date,
      facultySample: options.facultySample,
      allowStale: options.allowStale,
    });
    for (const message of stats.messages) (stats.status === 0 ? console.log : console.error)(message);
    return stats.status;
  }
  const result = runGraphCheck(options.graphDirectory);
  if (options.item) return printItem(result, options.item);

  console.log(`Graph ${options.command}: ${options.graphDirectory}`);
  console.log(describeTotals(result));
  const shown = result.problems.filter((problem) => fileMatches(problem.file, options.file) && (!options.errorsOnly || problem.severity === "error"));
  if (options.summary) printCodeCounts(shown);
  else printProblems(shown);
  printFileTable(result, options.file);
  const shownErrors = shown.filter((problem) => problem.severity === "error").length;
  const hiddenErrors = result.errorCount - result.problems.filter((problem) => fileMatches(problem.file, options.file) && problem.severity === "error").length;
  const shownWarnings = result.problems.filter((problem) => fileMatches(problem.file, options.file) && problem.severity === "warning").length;
  const timing = `${(result.milliseconds.total / 1000).toFixed(1)} s (read ${result.milliseconds.load} ms, CAS ${result.milliseconds.verify} ms, validate ${result.milliseconds.validate} ms, compile ${result.milliseconds.compile} ms)`;
  console.log("");
  console.log(`${plural(shownErrors, "error")}, ${plural(shownWarnings, "warning")}${options.file ? ` in files matching “${options.file}”` : ""}; ${timing}`);
  if (options.file && hiddenErrors > 0) console.log(`(${plural(hiddenErrors, "more error")} in other files: run without --file to see them)`);

  if (options.command === "build") {
    if (!result.compiled) {
      console.log(`graph:build wrote nothing: fix the ${plural(result.errorCount, "error")} first.`);
      return 1;
    }
    const written = writeCompiledGraph(options.graphDirectory, result.compiled);
    console.log(`Wrote ${written.join(", ")} (${result.compiled.contentHash.slice(0, 19)}…).`);
    return 0;
  }
  if (result.compiled) {
    if (result.staleBuildFiles && result.staleBuildFiles.length > 0) console.log(`graph/build is out of date (${result.staleBuildFiles.join(", ")}): run npm run graph:build.`);
    else console.log("graph/build is up to date.");
  } else if (result.errorCount > 0 && !options.file) {
    console.log("graph:build will refuse to write until the errors are fixed.");
  }
  return shownErrors > 0 ? 1 : 0;
}

const plural = (count: number, word: string, pluralWord = `${word}s`) => `${count} ${count === 1 ? word : pluralWord}`;

function describeTotals(result: GraphCheckResult): string {
  const { source, validation } = result;
  const stubs = source.skills.filter((skill) => skill.isStub).length;
  const manual = source.items.filter((item) => item.verify.type === "manual" && !item.uncheckable).length;
  const passing = [...result.verifications.values()].filter((verification) => verification.status === "passed").length;
  const agreed = validation.reducedEdges.filter((edge) => edge.passes.length >= 2).length;
  return [
    `  ${plural(source.skills.length, "skill")} (${plural(stubs, "stub")}) in ${plural(source.clusters.length, "cluster")}, ${plural(source.strands.length, "strand")}`,
    `  ${plural(validation.reducedEdges.length, "prerequisite edge")} after reduction (${agreed} agreed by two or more passes; ${validation.redundantEdges.length} redundant dropped)`,
    `  ${plural(source.items.length, "item")}: ${passing} pass their check, ${manual} manual`,
    `  ${plural(source.frameworks.length, "framework")}, ${plural(source.units.length, "mapped unit")}, ${plural(source.routes.length, "route")}`,
  ].join("\n");
}

function printProblems(problems: GraphProblem[]): void {
  let currentFile: string | undefined;
  let currentRecord: string | undefined;
  for (const problem of problems) {
    if (problem.file !== currentFile) {
      currentFile = problem.file;
      currentRecord = undefined;
      console.log(`\n${problem.file}`);
    }
    const record = problem.id ? `${problem.id}${problem.line ? ` (line ${problem.line})` : ""}` : problem.line ? `line ${problem.line}` : "(file)";
    if (record !== currentRecord) {
      currentRecord = record;
      console.log(`  ${record}`);
    }
    console.log(`    ${problem.severity === "error" ? "error  " : "warning"}  ${problem.message}  [${problem.code}]`);
  }
}

// With hundreds of skeleton stubs, "too-few-items" alone is hundreds of lines; this is the overview.
function printCodeCounts(problems: GraphProblem[]): void {
  const counts = new Map<string, { severity: string; count: number; example: GraphProblem }>();
  for (const problem of problems) {
    const key = `${problem.severity} ${problem.code}`;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { severity: problem.severity, count: 1, example: problem });
  }
  if (counts.size === 0) return;
  console.log("\nBy problem (count, code, one example):");
  const rows = [...counts.values()].sort((first, second) => (first.severity === second.severity ? second.count - first.count : first.severity === "error" ? -1 : 1));
  for (const row of rows) {
    const where = `${row.example.file}${row.example.line ? `:${row.example.line}` : ""}${row.example.id ? ` ${row.example.id}` : ""}`;
    console.log(`  ${String(row.count).padStart(5)}  ${row.severity === "error" ? "error  " : "warning"}  ${row.example.code}  e.g. ${where}: ${row.example.message}`);
  }
}

function printFileTable(result: GraphCheckResult, selection: string | undefined): void {
  const files = new Map<string, SourceFileSummary>();
  for (const summary of result.source.files) files.set(summary.file, summary);
  for (const problem of result.problems) {
    if (!files.has(problem.file)) files.set(problem.file, { file: problem.file, kind: "skills", skills: 0, stubs: 0, items: 0, manualItems: 0, edges: 0, units: 0 });
  }
  const rows = [...files.values()].filter((summary) => fileMatches(summary.file, selection)).sort((first, second) => first.file.localeCompare(second.file));
  if (rows.length === 0) return;
  const counts = (file: string, severity: string) => result.problems.filter((problem) => problem.file === file && problem.severity === severity).length;
  const header = ["file", "skills", "stubs", "items", "manual", "edges", "units", "errors", "warnings"];
  const table = rows.map((summary) => [
    summary.file,
    cell(summary.skills),
    cell(summary.stubs),
    cell(summary.items),
    cell(summary.manualItems),
    cell(summary.edges),
    cell(summary.units),
    String(counts(summary.file, "error")),
    String(counts(summary.file, "warning")),
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...table.map((row) => row[column].length)));
  const format = (row: string[]) => row.map((value, column) => (column === 0 ? value.padEnd(widths[column]) : value.padStart(widths[column]))).join("  ");
  console.log(`\nPer file:\n  ${format(header)}`);
  for (const row of table) console.log(`  ${format(row)}`);
}

const cell = (value: number) => (value === 0 ? "–" : String(value));

function printItem(result: GraphCheckResult, itemId: string): number {
  const item = result.source.items.find((candidate) => candidate.id === itemId);
  if (!item) {
    console.error(`No item ${itemId}.`);
    return 1;
  }
  const verification = result.verifications.get(item.id)!;
  console.log(`${item.id}  (${item.location.file}${item.location.line ? `:${item.location.line}` : ""})`);
  console.log(`  skill ${item.skill}, kind ${item.kind}, difficulty ${item.difficulty}`);
  if (item.answer !== undefined) console.log(`  answer: ${item.answer}`);
  console.log(`  verify: ${JSON.stringify(item.verify)}`);
  console.log(`  result: ${verification.status} (${verification.milliseconds} ms): ${verification.message}`);
  item.choices?.forEach((choice, index) => {
    const choiceResult = verification.choices?.[index];
    console.log(`    ${String.fromCharCode(65 + index)}${choice.correct ? " (correct)" : ""}  ${choice.latex}  →  ${choiceResult ? `${choiceResult.status}: ${choiceResult.message}` : "not checked"}`);
  });
  const related = result.problems.filter((problem) => problem.id === item.id);
  for (const problem of related) console.log(`  ${problem.severity}: ${problem.message}`);
  return verification.status === "passed" || verification.status === "manual" ? 0 : 1;
}

process.exitCode = main();
