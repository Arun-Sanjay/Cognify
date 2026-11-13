// The whole check, in order: read the source, run every item through the CAS, validate,
// and (only when there are no errors) compile. graph:check, graph:build and the tests all
// go through here, so they can never disagree.

import { compileGraph, staleBuildFiles, type CompiledGraph } from "./compileGraph.js";
import { loadGraphSource } from "./loadGraphSource.js";
import type { GraphProblem, GraphSource } from "./types.js";
import { validateGraph, type ValidationResult } from "./validateGraph.js";
import { verifyItems, type ItemVerification } from "./verifyItems.js";

export interface GraphCheckResult {
  source: GraphSource;
  verifications: Map<string, ItemVerification>;
  validation: ValidationResult;
  /** Shape problems from reading, then whole-graph problems, sorted by file, line and id. */
  problems: GraphProblem[];
  errorCount: number;
  warningCount: number;
  /** Present only when there are no errors. */
  compiled?: CompiledGraph;
  /** With `compiled`: build files that are missing or out of date. */
  staleBuildFiles?: string[];
  milliseconds: { load: number; verify: number; validate: number; compile: number; total: number };
}

export function runGraphCheck(graphDirectory: string): GraphCheckResult {
  const started = performance.now();
  const loaded = loadGraphSource(graphDirectory);
  const afterLoad = performance.now();
  const verifications = verifyItems(loaded.source.items);
  const afterVerify = performance.now();
  const validation = validateGraph(loaded.source, verifications);
  const afterValidate = performance.now();
  const problems = sortProblems([...loaded.problems, ...validation.problems]);
  const errorCount = problems.filter((problem) => problem.severity === "error").length;
  const warningCount = problems.length - errorCount;
  let compiled: CompiledGraph | undefined;
  let stale: string[] | undefined;
  if (errorCount === 0) {
    compiled = compileGraph(loaded.source, validation, verifications);
    stale = staleBuildFiles(graphDirectory, compiled);
  }
  const finished = performance.now();
  return {
    source: loaded.source,
    verifications,
    validation,
    problems,
    errorCount,
    warningCount,
    compiled,
    staleBuildFiles: stale,
    milliseconds: {
      load: Math.round(afterLoad - started),
      verify: Math.round(afterVerify - afterLoad),
      validate: Math.round(afterValidate - afterVerify),
      compile: Math.round(finished - afterValidate),
      total: Math.round(finished - started),
    },
  };
}

export function sortProblems(problems: GraphProblem[]): GraphProblem[] {
  return [...problems].sort(
    (first, second) =>
      first.file.localeCompare(second.file) ||
      (first.line ?? 0) - (second.line ?? 0) ||
      (first.id ?? "").localeCompare(second.id ?? "") ||
      (first.severity === second.severity ? 0 : first.severity === "error" ? -1 : 1) ||
      first.message.localeCompare(second.message),
  );
}
