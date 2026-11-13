// Command line for the placement test on the real graph v1 (realGraphStudy.ts):
// runs options a–e on every lateral-entry route and writes
// docs/simulation/placement-real-graph.md. From a private build (never
// bridge/dist, which the app uses):
//
//   cd bridge && npx tsc -p . --outDir .build-sim
//   node .build-sim/src/learner/simulator/realGraphCli.js --out ../docs/simulation/placement-real-graph.md
//   node .build-sim/src/learner/simulator/realGraphCli.js --quick          # a fast smoke run to stdout
//
// Options: --seed (20261113), --students 100 (per profile per route),
// --probes 10 (option d), --sitting 25 (option c: two sittings of this many),
// --hops 5 (the report-only longer-reach runs of options a, c and e),
// --routes (comma-separated; every lateral route by default), --graph-json
// (graph/build/graph.json), --no-checks (skip the two-sittings check and option
// e's bracket), --out. When --out names an existing report, its hand-written
// Recommendation (between the markers) is kept. Progress goes to stderr.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { placementItemsFromCompiledItems, placementParameters } from "../placement.js";
import { readCompiledGraph, worldFromCompiledGraph } from "./compiledGraphAdapter.js";
import { describeGraphShape } from "./graphShape.js";
import { summarizePlacements } from "./placementSimulation.js";
import {
  codeDefaultSettings,
  differingPlacements,
  lateralRouteIds,
  longerReachOptions,
  meanEdgeFactorInRouteScope,
  prepareRealGraphCohort,
  realGraphOptions,
  realRouteWorlds,
  runRealGraphOption,
  withAgreedEdgesCertain,
  type OptionResult,
  type RealGraphOption,
} from "./realGraphStudy.js";
import { extractRecommendation, renderRealGraphReport, type RealGraphReportInput } from "./realGraphReport.js";
import { defaultGraphJsonPath, type SimulateCliEnvironment } from "./simulateCli.js";
import { generateSyntheticWorld } from "./syntheticGraph.js";
import { studentProfiles } from "./syntheticStudents.js";

export interface RealGraphCliEnvironment extends SimulateCliEnvironment {
  /** The file's text, or undefined when it doesn't exist. */
  readTextFile(filePath: string): Promise<string | undefined>;
}

export const REAL_GRAPH_USAGE = `Usage:
  realGraphCli [--out <report.md>] [--seed 20261113] [--students 100] [--probes 10] [--sitting 25] [--hops 5]
               [--routes a,b] [--graph-json <graph.json>] [--no-checks] [--quick]`;

type Options = {
  out?: string;
  seed: number;
  students: number;
  probes: number;
  sitting: number;
  hops: number;
  routes?: string[];
  graphJson: string;
  checks: boolean;
};

function parseOptions(argumentsList: readonly string[]): Options | string {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (!argument.startsWith("--")) return `unexpected argument "${argument}"`;
    const [name, inline] = argument.slice(2).split("=", 2);
    if (name === "no-checks" || name === "quick") {
      flags.add(name);
      continue;
    }
    const value = inline ?? argumentsList[index + 1];
    if (inline === undefined) index += 1;
    if (value === undefined) return `--${name} needs a value`;
    values.set(name, value);
  }
  const known = new Set(["out", "seed", "students", "probes", "sitting", "hops", "routes", "graph-json"]);
  for (const name of values.keys()) if (!known.has(name)) return `unknown option --${name}`;
  const quick = flags.has("quick");
  const whole = (name: string, fallback: number, minimum: number): number | string => {
    const value = values.has(name) ? Number(values.get(name)) : fallback;
    return Number.isInteger(value) && value >= minimum ? value : `--${name} must be a whole number of at least ${minimum}`;
  };
  const seed = whole("seed", 20261113, 0);
  const students = whole("students", quick ? 2 : 100, 1);
  const probes = whole("probes", 10, 0);
  const sitting = whole("sitting", 25, 1);
  const hops = whole("hops", 5, 1);
  for (const value of [seed, students, probes, sitting, hops]) if (typeof value === "string") return value;
  const routes = values.get("routes")?.split(",").map((text) => text.trim()).filter((text) => text.length > 0);
  if (routes && routes.length === 0) return "--routes must name at least one route";
  return {
    out: values.get("out"),
    seed: seed as number,
    students: students as number,
    probes: probes as number,
    sitting: sitting as number,
    hops: hops as number,
    routes,
    graphJson: values.get("graph-json") ?? defaultGraphJsonPath,
    checks: !flags.has("no-checks") && !quick,
  };
}

/** Runs the study and writes the report; returns the exit code. */
export async function runRealGraphCli(argumentsList: readonly string[], environment: RealGraphCliEnvironment): Promise<number> {
  const parsed = parseOptions(argumentsList);
  if (typeof parsed === "string") {
    environment.writeError(`${parsed}\n\n${REAL_GRAPH_USAGE}\n`);
    return 2;
  }
  const options = parsed;
  const started = environment.seconds();
  const progress = (text: string) => environment.writeError(`${text}\n`);

  const compiled = readCompiledGraph(options.graphJson);
  if (!compiled) {
    environment.writeError(`${options.graphJson} doesn't exist: run graph:build first\n`);
    return 1;
  }
  const routeIds = options.routes ?? lateralRouteIds(compiled);
  if (routeIds.length === 0) {
    environment.writeError("the graph has no lateral-entry route\n");
    return 1;
  }
  const routeWorlds = realRouteWorlds(compiled, routeIds, options.seed);
  const graphKey = `real graph ${(compiled.contentHash ?? "unhashed").replace(/^sha256:/, "").slice(0, 8)}`;
  const profiles = Object.values(studentProfiles);
  const cohort = prepareRealGraphCohort({ routeWorlds, profiles, studentsPerProfile: options.students, seed: options.seed, graphKey });
  progress(`Real graph ${graphKey}: ${routeIds.length} lateral routes, ${cohort.length} simulated students.`);

  const studyOptions = realGraphOptions({ probes: options.probes, sittingQuestions: options.sitting });
  const run = (option: RealGraphOption, members = cohort): OptionResult => {
    const result = runRealGraphOption(option, members, routeWorlds, options.seed);
    progress(
      `  ${option.label}: classified ${(result.overall.meanClassifiedShare * 100).toFixed(1)}%, accuracy ${(result.overall.meanAccuracy * 100).toFixed(1)}%, held-out AUROC ${result.overall.heldOutAuroc?.toFixed(2) ?? "—"} (${(result.milliseconds / 1000).toFixed(1)} s)`,
    );
    return result;
  };
  const results = studyOptions.map((option) => run(option));

  const checks: RealGraphReportInput["checks"] = {};
  if (options.checks) {
    const twoSittings = results.find((result) => result.option.key === "c")!;
    const base = codeDefaultSettings();
    const oneSitting = run({
      ...twoSittings.option,
      label: `${2 * options.sitting} questions in one sitting (check)`,
      settings: { ...base, placementParameters: placementParameters({ maxQuestions: 2 * options.sitting }, base.placementParameters) },
    });
    checks.twoSittingsAgainstOne = {
      students: oneSitting.placements.length,
      differing: differingPlacements(twoSittings.placements, oneSitting.placements),
      oneSittingOverall: summarizePlacements("all students", oneSitting.placements),
    };
    const truthWorld = worldFromCompiledGraph(withAgreedEdgesCertain(compiled), { fill: false, seed: options.seed, routeId: routeIds[0] }).world;
    const confirmedCohort = prepareRealGraphCohort({ routeWorlds, profiles, studentsPerProfile: options.students, seed: options.seed, graphKey, truthWorld });
    progress(`Option e's bracket: the same students with every agreed edge real.`);
    checks.confirmedTruth = {
      base: run(studyOptions.find((option) => option.key === "a")!, confirmedCohort),
      trusted: run(studyOptions.find((option) => option.key === "e")!, confirmedCohort),
    };
    progress(`Report only: options a, c and e with placement evidence spreading ${options.hops} hops.`);
    checks.longerReach = { maxHops: options.hops, results: longerReachOptions(studyOptions, options.hops).map((option) => run(option)) };
  }

  const reference = { ...generateSyntheticWorld({ seed: 3 }), name: "synthetic graph 3" };
  const existing = options.out ? await environment.readTextFile(options.out) : undefined;
  const model = codeDefaultSettings().modelParameters;
  const report = renderRealGraphReport({
    generatedOn: environment.today(),
    command: `node …/learner/simulator/realGraphCli.js ${argumentsList.join(" ")}`.trim(),
    seed: options.seed,
    elapsedSeconds: environment.seconds() - started,
    graph: {
      path: path.relative(path.resolve(defaultGraphJsonPath, "../../.."), options.graphJson) || options.graphJson,
      contentHash: compiled.contentHash ?? "unhashed",
      skills: compiled.skills.length,
      edges: compiled.edges.length,
      agreedEdges: compiled.edges.filter((edge) => edge.conf >= 0.9).length,
      units: compiled.units.length,
      routes: compiled.routes.length,
      items: compiled.items.length,
      placementItems: placementItemsFromCompiledItems(compiled.items).filter((item) => item.itemKind !== "worked").length,
    },
    routeWorlds,
    syntheticReference: { name: reference.name, shape: describeGraphShape(reference), meanEdgeFactorInScope: meanEdgeFactorInRouteScope(reference) },
    studentsPerProfile: options.students,
    probes: options.probes,
    sittingQuestions: options.sitting,
    tutoring: {
      kappa: model.tutoring.propagation.kappa,
      gammaPerHop: model.tutoring.propagation.gammaPerHop,
      maxHops: model.tutoring.propagation.maxHops,
      floor: model.tutoring.inferredProbabilityFloor,
      ceiling: model.tutoring.inferredProbabilityCeiling,
    },
    profiles,
    results,
    checks,
    recommendation: existing === undefined ? undefined : extractRecommendation(existing),
  });
  if (options.out) {
    await environment.writeTextFile(options.out, report);
    progress(`Wrote ${options.out}`);
  } else {
    environment.writeOutput(report);
  }
  return 0;
}

const nodeEnvironment: RealGraphCliEnvironment = {
  readTextFile: async (filePath) => {
    try {
      return await fs.readFile(filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  },
  writeTextFile: async (filePath, text) => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, text, "utf8");
  },
  writeOutput: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
  today: () => new Date().toLocaleDateString("en-CA"),
  seconds: () => performance.now() / 1000,
};

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runRealGraphCli(process.argv.slice(2), nodeEnvironment).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
