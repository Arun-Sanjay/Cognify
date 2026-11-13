// Command line for the placement simulation (plan §10 "Before any
// students"). Separate from the bridge process: it simulates, prints the
// tuning report, and exits. From a private build (never bridge/dist, which
// the app uses):
//
//   cd bridge && npx tsc -p . --outDir .build-sim
//   node .build-sim/src/learner/simulator/simulateCli.js --out ../docs/simulation/placement-tuning.md
//   node .build-sim/src/learner/simulator/simulateCli.js --quick            # a fast smoke run to stdout
//
// Options: --seed (20261113), --tuning-students 25 and --students 100 (per
// profile per graph), --tuning-graphs 1,2 and --evaluation-graphs 3,4,5
// (synthetic graph seeds), --graph-json (graph/build/graph.json), --no-fill
// (refuse a real graph that is still missing parts instead of filling them),
// --out. Progress goes to stderr; the report to --out or stdout.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { learnerModelParameters } from "../learnerParameters.js";
import { defaultPlacementParameters, placementParameters, tunedPlacementModelOverrides } from "../placement.js";
import { readCompiledGraph, worldFromCompiledGraph } from "./compiledGraphAdapter.js";
import { describeGraphShape, type SimulationWorld } from "./graphShape.js";
import { prepareCohort, routePriorScenario, runPlacementSimulation, type CohortMember } from "./placementSimulation.js";
import { defaultTuningStages, planStartingSettings, tunePlacement, withCandidate, type TuningSettings, type TuningStage } from "./placementTuning.js";
import { generateSyntheticWorld } from "./syntheticGraph.js";
import { studentProfiles } from "./syntheticStudents.js";
import { renderPlacementTuningReport, type EvaluationBlock } from "./tuningReport.js";

export interface SimulateCliEnvironment {
  writeTextFile(filePath: string, text: string): Promise<void>;
  writeOutput(text: string): void;
  writeError(text: string): void;
  /** YYYY-MM-DD for the report's date line. */
  today(): string;
  /** Wall-clock seconds, for the report's run time. */
  seconds(): number;
}

export const USAGE = `Usage:
  simulateCli [--out <report.md>] [--seed 20261113] [--tuning-students 25] [--students 100]
              [--tuning-graphs 1,2] [--evaluation-graphs 3,4,5] [--graph-json <graph.json>] [--no-fill] [--quick]`;

/** The repository's graph/build/graph.json, from a build anywhere directly under bridge/ (dist/ or .build-*). */
export const defaultGraphJsonPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../graph/build/graph.json");

type Options = {
  out?: string;
  seed: number;
  tuningStudents: number;
  students: number;
  tuningGraphs: number[];
  evaluationGraphs: number[];
  graphJson: string;
  fill: boolean;
  quick: boolean;
};

function parseOptions(argumentsList: readonly string[]): Options | string {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (!argument.startsWith("--")) return `unexpected argument "${argument}"`;
    const [name, inline] = argument.slice(2).split("=", 2);
    if (name === "no-fill" || name === "quick") {
      flags.add(name);
      continue;
    }
    const value = inline ?? argumentsList[index + 1];
    if (inline === undefined) index += 1;
    if (value === undefined) return `--${name} needs a value`;
    values.set(name, value);
  }
  const known = new Set(["out", "seed", "tuning-students", "students", "tuning-graphs", "evaluation-graphs", "graph-json"]);
  for (const name of values.keys()) if (!known.has(name)) return `unknown option --${name}`;
  const quick = flags.has("quick");
  const whole = (name: string, fallback: number, minimum: number): number | string => {
    const value = values.has(name) ? Number(values.get(name)) : fallback;
    return Number.isInteger(value) && value >= minimum ? value : `--${name} must be a whole number of at least ${minimum}`;
  };
  const seeds = (name: string, fallback: number[]): number[] | string => {
    if (!values.has(name)) return fallback;
    const list = values.get(name)!.split(",").map((text) => Number(text.trim()));
    return list.length > 0 && list.every((seed) => Number.isInteger(seed)) ? list : `--${name} must be whole numbers, comma-separated`;
  };
  const seed = whole("seed", 20261113, 0);
  const tuningStudents = whole("tuning-students", quick ? 4 : 25, 1);
  const students = whole("students", quick ? 8 : 100, 1);
  const tuningGraphs = seeds("tuning-graphs", quick ? [1] : [1, 2]);
  const evaluationGraphs = seeds("evaluation-graphs", quick ? [3] : [3, 4, 5]);
  for (const value of [seed, tuningStudents, students, tuningGraphs, evaluationGraphs]) if (typeof value === "string") return value;
  return {
    out: values.get("out"),
    seed: seed as number,
    tuningStudents: tuningStudents as number,
    students: students as number,
    tuningGraphs: tuningGraphs as number[],
    evaluationGraphs: evaluationGraphs as number[],
    graphJson: values.get("graph-json") ?? defaultGraphJsonPath,
    fill: !flags.has("no-fill"),
    quick,
  };
}

/** Runs the simulation and writes the report; returns the exit code. */
export async function runSimulateCli(argumentsList: readonly string[], environment: SimulateCliEnvironment): Promise<number> {
  const parsed = parseOptions(argumentsList);
  if (typeof parsed === "string") {
    environment.writeError(`${parsed}\n\n${USAGE}\n`);
    return 2;
  }
  const options = parsed;
  const started = environment.seconds();
  const profiles = Object.values(studentProfiles);
  const progress = (text: string) => environment.writeError(`${text}\n`);

  const tuningWorlds = options.tuningGraphs.map((seed) => generateSyntheticWorld({ seed }));
  const evaluationWorlds = options.evaluationGraphs.map((seed) => generateSyntheticWorld({ seed }));
  const reviewedWorlds = options.evaluationGraphs.map((seed) => ({
    ...generateSyntheticWorld({ seed, highConfidenceShare: 1, edgeWeights: [1] }),
    name: `reviewed synthetic graph ${seed}`,
  }));

  const realGraph = loadRealGraph(options, progress);

  const tuningCohort = prepareCohort({ worlds: tuningWorlds, profiles, studentsPerProfile: options.tuningStudents, seed: options.seed });
  progress(`Tuning on ${tuningCohort.length} simulated students (${tuningWorlds.length} graphs × ${profiles.length} profiles × ${options.tuningStudents}).`);
  const stages = options.quick ? quickStages() : defaultTuningStages();
  const tuning = tunePlacement({
    cohort: tuningCohort,
    seed: options.seed,
    stages,
    start: planStartingSettings,
    onCandidate: (stage, evaluated) =>
      progress(
        `  ${stage.name}: ${evaluated.candidate.label} → classified ${(evaluated.overall.meanClassifiedShare * 100).toFixed(1)}%, accuracy ${(evaluated.overall.meanAccuracy * 100).toFixed(1)}% (${(evaluated.milliseconds / 1000).toFixed(1)} s)`,
      ),
  });

  const evaluate = (title: string, description: string, worlds: readonly SimulationWorld[]): EvaluationBlock => {
    const cohort = prepareCohort({ worlds, profiles, studentsPerProfile: options.students, seed: options.seed });
    progress(`${title}: ${cohort.length} simulated students.`);
    return {
      title,
      description,
      runs: [
        { label: "plan values", ...summaryFor(cohort, options.seed, planStartingSettings) },
        { label: "chosen", ...summaryFor(cohort, options.seed, tuning.chosen) },
      ],
    };
  };
  const evaluations: EvaluationBlock[] = [
    evaluate(
      "Results on the evaluation graphs",
      `Synthetic graphs ${options.evaluationGraphs.join(", ")}, not used in tuning; ${options.students} students per profile per graph, the plan's values against the chosen ones.`,
      evaluationWorlds,
    ),
  ];
  if (realGraph.world) {
    evaluations.push(
      evaluate(
        "Results on the real graph",
        realGraph.filled.length === 0
          ? "graph/build/graph.json as compiled: its own skills, edges, route and items."
          : `graph/build/graph.json's own skills, clusters, strands and grades, with what isn't written yet filled in (${realGraph.filled.length} parts; see Method). This tests the real skeleton's shape, not its prerequisite structure.`,
        [realGraph.world],
      ),
    );
  }
  evaluations.push(
    evaluate(
      "Reviewed graphs: every edge conf 0.9, weight 1",
      "The evaluation graphs again, with every edge as if two passes and a reviewer agreed it is real and fully used. An upper bracket for what a reviewed graph allows; the true structure is then the drawn one with every essential edge real.",
      reviewedWorlds,
    ),
  );

  const report = renderPlacementTuningReport({
    generatedOn: environment.today(),
    command: `node …/learner/simulator/simulateCli.js ${argumentsList.join(" ")}`.trim(),
    seed: options.seed,
    elapsedSeconds: environment.seconds() - started,
    tuningWorlds: tuningWorlds.map((world) => ({ name: world.name, shape: describeGraphShape(world) })),
    evaluationWorlds: evaluationWorlds.map((world) => ({ name: world.name, shape: describeGraphShape(world) })),
    realGraph: {
      path: path.relative(path.resolve(defaultGraphJsonPath, "../../.."), options.graphJson) || options.graphJson,
      status: realGraph.status,
      detail: realGraph.detail,
      shape: realGraph.world ? describeGraphShape(realGraph.world) : undefined,
      filled: realGraph.filled,
    },
    tuningStudentsPerProfile: options.tuningStudents,
    evaluationStudentsPerProfile: options.students,
    profiles,
    tuning,
    evaluations,
    planValues: { model: learnerModelParameters(planStartingSettings.model), placement: placementParameters(planStartingSettings.placement) },
    codeDefaults: { model: learnerModelParameters(tunedPlacementModelOverrides), placement: defaultPlacementParameters },
  });
  if (options.out) {
    await environment.writeTextFile(options.out, report);
    progress(`Wrote ${options.out}`);
  } else {
    environment.writeOutput(report);
  }
  return 0;
}

function summaryFor(cohort: readonly CohortMember[], seed: number, settings: TuningSettings) {
  const merged = withCandidate(settings, { label: "" });
  const summary = runPlacementSimulation(
    cohort,
    { modelParameters: learnerModelParameters(merged.model), placementParameters: placementParameters(merged.placement), priors: routePriorScenario },
    seed,
  );
  return { profiles: summary.profiles, overall: summary.overall };
}

function loadRealGraph(
  options: Options,
  progress: (text: string) => void,
): { world?: SimulationWorld; status: "missing" | "loaded" | "unusable"; detail: string; filled: string[] } {
  try {
    const compiled = readCompiledGraph(options.graphJson);
    if (!compiled) return { status: "missing", detail: "not built yet, so only synthetic graphs were simulated.", filled: [] };
    const result = worldFromCompiledGraph(compiled, { fill: options.fill, seed: options.seed });
    progress(`Real graph: ${result.realSkills} skills, ${result.realEdges} edges, ${result.realItems} items${result.filled.length > 0 ? "; filled: " + result.filled.join("; ") : ""}.`);
    return {
      world: result.world,
      status: "loaded",
      detail: `${result.realSkills} skills, ${result.realEdges} edges and ${result.realItems} code-checked items when this ran.`,
      filled: result.filled,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    progress(`Real graph not used: ${message}`);
    return { status: "unusable", detail: `not used: ${message}.`, filled: [] };
  }
}

/** A smoke run: one value per stage, so --quick exercises every code path in seconds. */
function quickStages(): TuningStage[] {
  return defaultTuningStages().map((stage) => ({ ...stage, candidates: stage.candidates.slice(0, 2) }));
}

const nodeEnvironment: SimulateCliEnvironment = {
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
  runSimulateCli(process.argv.slice(2), nodeEnvironment).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
