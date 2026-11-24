// graphCli stats: writes the statistics report (docs/graph/graph-v1-statistics.md) from the graph as
// graph:check sees it, and, only with --faculty-sample, draws the faculty gold sample again.
//
//   node .build-graph/src/graph/graphCli.js stats --out docs/graph/graph-v1-statistics.md
//   … --faculty-sample          also redraw the gold sample: faculty-review-sample.md and
//                               faculty-review-key.md beside the report, and data/gold-v1.json
//   … --data <folder>           where pass-c-ballot.json and gold-v1.json are (default: data/ beside --out)
//   … --label v1.1              the graph version in the title (default: from the file name, else v1)
//   … --date YYYY-MM-DD         the date to print (the report has none without it); also the draw date
//   … --allow-stale             write even when graph/build/ is out of date (the report says so)
//
// Relative paths are taken from the repository root (the folder holding graph/), so the command is
// the same from bridge/ or anywhere else. The report depends only on its inputs: the same graph,
// ballot and sample give the same bytes.

import fs from "node:fs";
import path from "node:path";
import { drawGoldSample, goldSampleJson, parseGoldSample, renderFacultyForm, renderFacultyKey, goldSampleId, type GoldSample } from "./goldSample.js";
import { runGraphCheck } from "./graphPipeline.js";
import { computeGraphStatistics, parsePassCBallot, type StatisticsInput } from "./graphStatistics.js";
import { renderStatisticsReport } from "./statisticsReport.js";

export interface StatisticsCommandOptions {
  graphDirectory: string;
  out: string;
  data?: string;
  label?: string;
  date?: string;
  facultySample: boolean;
  allowStale: boolean;
}

export interface StatisticsCommandResult {
  status: number;
  /** Lines for the terminal. */
  messages: string[];
  written: string[];
}

export const ballotFileName = "pass-c-ballot.json";
export const goldSampleFileName = `${goldSampleId}.json`;
export const facultyFormFileName = "faculty-review-sample.md";
export const facultyKeyFileName = "faculty-review-key.md";

/** The folder holding graph/ (and docs/): relative paths on the command line are taken from here. */
export function repositoryRootOf(graphDirectory: string): string {
  return path.dirname(path.resolve(graphDirectory));
}

export function runStatisticsCommand(options: StatisticsCommandOptions): StatisticsCommandResult {
  const messages: string[] = [];
  const written: string[] = [];
  const fail = (message: string): StatisticsCommandResult => ({ status: 1, messages: [...messages, message], written });
  const root = repositoryRootOf(options.graphDirectory);
  const resolve = (file: string) => (path.isAbsolute(file) ? file : path.join(root, file));
  const out = resolve(options.out);
  const outDirectory = path.dirname(out);
  const dataDirectory = options.data ? resolve(options.data) : path.join(outDirectory, "data");
  const label = options.label ?? /graph-(v[0-9][0-9.]*)-statistics\.md$/.exec(path.basename(out))?.[1] ?? "v1";
  if (options.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(options.date)) return fail(`--date must be YYYY-MM-DD (got ${options.date})`);

  const result = runGraphCheck(options.graphDirectory);
  if (!result.compiled) return fail(`The graph has ${result.errorCount} error${result.errorCount === 1 ? "" : "s"}: fix them first (graphCli check lists them). Statistics are only made from a graph that compiles.`);
  const stale = result.staleBuildFiles ?? [];
  if (stale.length > 0 && !options.allowStale) {
    return fail(`graph/build is out of date (${stale.join(", ")}): build it first (graphCli build), or pass --allow-stale to describe graph/src as compiled now.`);
  }
  if (stale.length > 0) messages.push(`graph/build is out of date (${stale.join(", ")}): the report describes graph/src as compiled now, and says so.`);

  const ballotFile = path.join(dataDirectory, ballotFileName);
  if (!fs.existsSync(ballotFile)) return fail(`No pass c ballot at ${ballotFile}: the report needs it (which disputed edges pass c voted on).`);
  let ballot;
  try {
    ballot = parsePassCBallot(fs.readFileSync(ballotFile, "utf8"), ballotFile);
  } catch (error) {
    return fail((error as Error).message);
  }

  const { content, contentHash } = result.compiled;
  const essentialEdges = result.validation.reducedEdges.filter((edge) => edge.strength === "essential").length;
  const sampleFile = path.join(dataDirectory, goldSampleFileName);
  let sample: GoldSample;
  if (options.facultySample) {
    const passes = [...new Set(result.source.edgeProposals.map((proposal) => proposal.pass))].sort();
    sample = drawGoldSample({
      content,
      contentHash,
      reducedEdges: result.validation.reducedEdges,
      mergedEdges: result.validation.mergedEdges,
      redundantEdges: result.validation.redundantEdges,
      drawn: options.date ?? new Date().toISOString().slice(0, 10),
      graphLabel: `${label} after pass ${passes[passes.length - 1] ?? "a"}`,
    });
    fs.mkdirSync(dataDirectory, { recursive: true });
    for (const [file, text] of [
      [path.join(outDirectory, facultyFormFileName), renderFacultyForm(sample, content)],
      [path.join(outDirectory, facultyKeyFileName), renderFacultyKey(sample, content, essentialEdges)],
      [sampleFile, goldSampleJson(sample)],
    ] as const) {
      writeAtomically(file, text);
      written.push(file);
    }
    messages.push(`Drew gold sample ${sample.sample}: ${sample.rows.length} pairs from build ${contentHash.slice(0, 19)}…, drawn ${sample.drawn}.`);
  } else {
    if (!fs.existsSync(sampleFile)) return fail(`No gold sample at ${sampleFile}: pass --faculty-sample to draw one (it rewrites the faculty forms).`);
    try {
      sample = parseGoldSample(fs.readFileSync(sampleFile, "utf8"), sampleFile);
    } catch (error) {
      return fail((error as Error).message);
    }
  }

  const input: StatisticsInput = { result, content, contentHash, ballot };
  const report = renderStatisticsReport(input, computeGraphStatistics(input), sample, { label, date: options.date, buildUpToDate: stale.length === 0 });
  fs.mkdirSync(outDirectory, { recursive: true });
  writeAtomically(out, report);
  written.push(out);
  const shown = (file: string) => (path.relative(root, file).startsWith("..") ? file : path.relative(root, file));
  messages.push(`Wrote ${written.map(shown).join(", ")} (graph ${contentHash.slice(0, 19)}…).`);
  return { status: 0, messages, written };
}

function writeAtomically(file: string, text: string): void {
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, text);
  fs.renameSync(temporary, file);
}
