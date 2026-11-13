// The placement test on the real graph v1 (graph/build/graph.json): its own
// skills, merged edges (conf 0.9 / 0.5), curriculum units, lateral-entry
// routes and code-checked items, with nothing filled in. Only the students
// are synthetic (syntheticStudents.ts).
//
// The question is plan §9 Phase 3's acceptance line, at least 75% of the
// in-scope skills classified in 30 questions or fewer at an accuracy aim of
// 85%, and what gets closer to it. Each option is run on the same students
// (common random numbers), with the code's tuned defaults
// (defaultPlacementParameters, learnerModelParameters(tunedPlacementModelOverrides))
// unless the option says otherwise:
//   a  as the app runs it: 30 questions;
//   b  40 questions;
//   c  two sittings of 25 (50 in all), the progress saved and resumed in between;
//   d  the 30-question placement, then the first tutor session's probes: about
//      10 more answers the model chooses and learns from (tutorProbes.ts);
//   e  30 questions, with every conf 0.9 edge at weight 1 in the model (what
//      faculty confirming the agreed edges would let it trust). The students
//      stay the same, so this is the model's side of the review only.
//
// The routes' worlds share one graph, so they share one true prerequisite
// structure and one set of true item parameters; the students differ by route.

import { learnerModelParameters } from "../learnerParameters.js";
import { defaultPlacementParameters, placementParameters, tunedPlacementModelOverrides, tunedPlacementPropagation, type PlacementParameters } from "../placement.js";
import { routePriorsForStudent, type RoutePriorBasis } from "../priors.js";
import { placementScopeSkillIds } from "../graphView.js";
import { worldFromCompiledGraph, type CompiledGraphForSimulation } from "./compiledGraphAdapter.js";
import { describeGraphShape, type GraphShape, type SimulationWorld } from "./graphShape.js";
import {
  routePriorScenario,
  runPlacementSimulation,
  summarizePlacements,
  type CohortMember,
  type PlacementSimulationSettings,
  type ProfileSummary,
  type SimulatedPlacement,
} from "./placementSimulation.js";
import { mixSeeds } from "./simulationRandom.js";
import { generateSyntheticStudent, trueEssentialPrerequisites, trueItemParameters, type StudentProfile } from "./syntheticStudents.js";

export const realGraphOptionKeys = ["a", "b", "c", "d", "e"] as const;
export type RealGraphOptionKey = (typeof realGraphOptionKeys)[number];

export type RealGraphOption = {
  key: RealGraphOptionKey;
  label: string;
  /** One sentence for the report. */
  description: string;
  settings: PlacementSimulationSettings;
  /** Run on the graph with every conf ≥ 0.9 edge at weight 1. */
  trustAgreedEdges: boolean;
};

/** The code's defaults: what the bridge runs (learningRuntime.ts). */
export function codeDefaultSettings(): PlacementSimulationSettings {
  return {
    modelParameters: learnerModelParameters(tunedPlacementModelOverrides),
    placementParameters: placementParameters({}, defaultPlacementParameters),
    priors: routePriorScenario,
  };
}

export function realGraphOptions(input: { probes: number; sittingQuestions: number }): RealGraphOption[] {
  const base = codeDefaultSettings();
  const withQuestions = (maxQuestions: number): PlacementParameters => placementParameters({ maxQuestions }, base.placementParameters);
  return [
    { key: "a", label: "a. as is (30 questions)", description: "The app's placement as it runs today: the code's tuned defaults, 30 questions with the held-out one.", settings: base, trustAgreedEdges: false },
    { key: "b", label: "b. 40 questions", description: "The same test with a 40-question limit.", settings: { ...base, placementParameters: withQuestions(40) }, trustAgreedEdges: false },
    {
      key: "c",
      label: `c. two sittings of ${input.sittingQuestions}`,
      description: `${2 * input.sittingQuestions} questions in two sittings: after ${input.sittingQuestions} answers the progress is saved, the probabilities are rebuilt from the saved answers as the learner model replays them, and the test resumes.`,
      settings: { ...base, placementParameters: withQuestions(2 * input.sittingQuestions), sittingBreakAfterQuestions: input.sittingQuestions },
      trustAgreedEdges: false,
    },
    {
      key: "d",
      label: `d. 30 + first session (${input.probes} probes)`,
      description: `The 30-question placement, then ${input.probes} more answers in the first tutor session, chosen by the model (expected skills newly classified) and applied with the tutoring update the app uses for probes.`,
      settings: { ...base, tutorProbes: input.probes },
      trustAgreedEdges: false,
    },
    {
      key: "e",
      label: "e. agreed edges trusted (weight 1)",
      description: "30 questions, with every conf 0.9 edge (agreed by two passes) at weight 1 in the model; the students are unchanged.",
      settings: base,
      trustAgreedEdges: true,
    },
  ];
}

/**
 * Report only, outside the five options: options a, c and e again with the
 * placement update's hop limit raised to `maxHops` (κ and γ as tuned). The
 * defaults were tuned on synthetic graphs nine skills deep, where accuracy was
 * the binding limit; the real graph is far deeper. The code keeps 3 hops.
 */
export function longerReachOptions(options: readonly RealGraphOption[], maxHops: number): RealGraphOption[] {
  const modelParameters = learnerModelParameters({ placementPropagation: { ...tunedPlacementPropagation, maxHops } });
  return options
    .filter((option) => option.key === "a" || option.key === "c" || option.key === "e")
    .map((option) => ({
      ...option,
      label: `${option.label}, ${maxHops} hops`,
      description: `${option.description} Placement evidence spreads up to ${maxHops} hops instead of ${tunedPlacementPropagation.maxHops}.`,
      settings: { ...option.settings, modelParameters },
    }));
}

/** The compiled graph with every edge of conf ≥ `minimumConf` at weight 1 (nothing else changed). */
export function withAgreedEdgesTrusted(compiled: CompiledGraphForSimulation, minimumConf = 0.9): CompiledGraphForSimulation {
  return { ...compiled, edges: compiled.edges.map((edge) => (edge.conf >= minimumConf ? { ...edge, weight: 1 } : edge)) };
}

/**
 * The compiled graph with every edge of conf ≥ `minimumConf` at conf 1: used
 * only to draw the students' true structure for option e's bracket (the review
 * finds every agreed edge real). The draws for the other edges are the same
 * as on the graph itself, since each essential edge takes one draw in order.
 */
export function withAgreedEdgesCertain(compiled: CompiledGraphForSimulation, minimumConf = 0.9): CompiledGraphForSimulation {
  return { ...compiled, edges: compiled.edges.map((edge) => (edge.conf >= minimumConf ? { ...edge, conf: 1 } : edge)) };
}

/** The graph's lateral-entry routes, by ID. */
export function lateralRouteIds(compiled: CompiledGraphForSimulation): string[] {
  return compiled.routes
    .filter((route) => route.track === "lateral")
    .map((route) => route.id)
    .sort();
}

export type RouteWorld = {
  routeId: string;
  world: SimulationWorld;
  /** The same route on the graph with the agreed edges trusted (option e). */
  trustedWorld: SimulationWorld;
  shape: GraphShape;
  /** Scope skills by prior basis (0.75 taught by the origin, 0.30 a route gap, 0.50 otherwise). */
  scopeByPriorBasis: Record<RoutePriorBasis, number>;
  /** Mean conf × weight over the edges between scope skills: how much of an answer one hop passes on. */
  meanEdgeFactorInScope: number;
  meanTrustedEdgeFactorInScope: number;
  /** Mean weight of the same edges. */
  meanEdgeWeightInScope: number;
  /** Share of the scope that is first-year BE (grade 13 or above). */
  beShareOfScope: number;
  /**
   * The route table the graph build writes (graph.json `destinationSkills`, `priors`; bridge/src/graph/routePriors.ts),
   * against the learner model's: its goal count, and how many skills it gives a different prior. Undefined in an older build.
   */
  buildTable?: { goals: number; scope: number; priorDifferences: number; introOnlyGoals: number; introTaughtAt075: number };
};

/** One world per route, with nothing filled in: a graph still missing edges, routes or items is refused. */
export function realRouteWorlds(compiled: CompiledGraphForSimulation, routeIds: readonly string[], seed: number): RouteWorld[] {
  const trusted = withAgreedEdgesTrusted(compiled);
  return routeIds.map((routeId) => {
    const { world, filled } = worldFromCompiledGraph(compiled, { fill: false, seed, routeId });
    if (filled.length > 0) throw new Error(`the real graph needed filling in for ${routeId}: ${filled.join("; ")}`);
    const trustedWorld = worldFromCompiledGraph(trusted, { fill: false, seed, routeId }).world;
    const named = { ...world, name: routeId };
    const scope = placementScopeSkillIds(world.graph, world.graph.route(routeId)!.goalSkillIds);
    const priors = routePriorsForStudent(world.graph, { routeId, track: world.track }, learnerModelParameters().routePriors);
    const scopeByPriorBasis: Record<RoutePriorBasis, number> = { "taught-by-origin": 0, "route-gap": 0, default: 0 };
    for (const skillId of scope) scopeByPriorBasis[priors.priorBySkillId.get(skillId)!.basis] += 1;
    return {
      routeId,
      world: named,
      trustedWorld: { ...trustedWorld, name: routeId },
      shape: describeGraphShape(named),
      scopeByPriorBasis,
      meanEdgeFactorInScope: meanOverScopeEdges(world, scope, (edge) => edge.conf * edge.weight),
      meanTrustedEdgeFactorInScope: meanOverScopeEdges(trustedWorld, scope, (edge) => edge.conf * edge.weight),
      meanEdgeWeightInScope: meanOverScopeEdges(world, scope, (edge) => edge.weight),
      beShareOfScope: [...scope].filter((skillId) => world.graph.skill(skillId)!.grade >= 13).length / scope.size,
      buildTable: buildRouteTable(compiled, routeId, scope, (skillId) => priors.priorBySkillId.get(skillId)?.prior ?? 0.5),
    };
  });
}

/** The fields of a compiled route the learner adapter doesn't read: the build's own prior table. */
type CompiledRouteTable = {
  id: string;
  destinationSkills?: readonly string[];
  priors?: readonly { skill: string; prior: number; originDepth?: string; destinationDepth?: string }[];
};

function buildRouteTable(compiled: CompiledGraphForSimulation, routeId: string, learnerScope: ReadonlySet<string>, learnerPrior: (skillId: string) => number): RouteWorld["buildTable"] {
  const route = (compiled.routes as readonly CompiledRouteTable[]).find((candidate) => candidate.id === routeId);
  if (!route?.destinationSkills || !route.priors) return undefined;
  let priorDifferences = 0;
  let introTaughtAt075 = 0;
  for (const entry of route.priors) {
    if (!learnerScope.has(entry.skill)) continue;
    if (entry.prior !== learnerPrior(entry.skill)) priorDifferences += 1;
    if (entry.originDepth === "intro" && entry.prior === 0.75) introTaughtAt075 += 1;
  }
  return {
    goals: route.destinationSkills.length,
    scope: route.priors.length,
    priorDifferences,
    introOnlyGoals: route.priors.filter((entry) => entry.destinationDepth === "intro" && route.destinationSkills!.includes(entry.skill)).length,
    introTaughtAt075,
  };
}

function meanOverScopeEdges(world: SimulationWorld, scope: ReadonlySet<string>, value: (edge: { conf: number; weight: number }) => number): number {
  const values = [...scope].flatMap((skillId) =>
    world.graph
      .prerequisites(skillId)
      .filter((edge) => scope.has(edge.skillId))
      .map(value),
  );
  return values.length === 0 ? 0 : values.reduce((total, entry) => total + entry, 0) / values.length;
}

/** Mean conf × weight over the edges inside a world's route scope (for the synthetic reference). */
export function meanEdgeFactorInRouteScope(world: SimulationWorld): number {
  const goals = world.graph.route(world.routeId)?.goalSkillIds ?? [];
  return meanOverScopeEdges(world, placementScopeSkillIds(world.graph, goals), (edge) => edge.conf * edge.weight);
}

/**
 * The students: `studentsPerProfile` of each profile on each route. One true
 * prerequisite structure and one set of true item parameters for the graph
 * (keyed by its content hash), so every route's students live in the same world.
 */
export function prepareRealGraphCohort(input: {
  routeWorlds: readonly RouteWorld[];
  profiles: readonly StudentProfile[];
  studentsPerProfile: number;
  seed: number;
  graphKey: string;
  /** Draw the true structure from this world's edges instead (withAgreedEdgesCertain); the same skills and order. */
  truthWorld?: SimulationWorld;
}): CohortMember[] {
  if (input.routeWorlds.length === 0) return [];
  const graphWorld = { ...input.routeWorlds[0].world, name: input.graphKey };
  const itemTruth = trueItemParameters(graphWorld, mixSeeds(input.seed, input.graphKey));
  const realPrerequisites = trueEssentialPrerequisites(input.truthWorld ? { ...input.truthWorld, name: input.graphKey } : graphWorld, input.seed);
  const cohort: CohortMember[] = [];
  for (const { routeId, world } of input.routeWorlds) {
    for (const profile of input.profiles) {
      for (let number = 1; number <= input.studentsPerProfile; number += 1) {
        const studentKey = `${input.graphKey}/${routeId}/${profile.name}/${number}`;
        cohort.push({ world, student: generateSyntheticStudent(world, profile, studentKey, input.seed, realPrerequisites), itemTruth });
      }
    }
  }
  return cohort;
}

export type OptionResult = {
  option: RealGraphOption;
  /** Every route pooled. */
  profiles: ProfileSummary[];
  overall: ProfileSummary;
  byRoute: { routeId: string; profiles: ProfileSummary[]; overall: ProfileSummary }[];
  placements: SimulatedPlacement[];
  milliseconds: number;
};

/** Runs one option on the cohort (swapping in the trusted-edge worlds for option e) and summarizes it by profile and by route. */
export function runRealGraphOption(option: RealGraphOption, cohort: readonly CohortMember[], routeWorlds: readonly RouteWorld[], seed: number): OptionResult {
  const trustedByRoute = new Map(routeWorlds.map((route) => [route.routeId, route.trustedWorld]));
  const members = option.trustAgreedEdges ? cohort.map((member) => ({ ...member, world: trustedByRoute.get(member.world.routeId)! })) : cohort;
  const summary = runPlacementSimulation(members, option.settings, seed);
  const byRoute = routeWorlds.map(({ routeId }) => {
    const placements = summary.placements.filter((placement) => placement.worldName === routeId);
    const names = [...new Set(placements.map((placement) => placement.profile))];
    return {
      routeId,
      profiles: names.map((name) => summarizePlacements(name, placements.filter((placement) => placement.profile === name))),
      overall: summarizePlacements("all students", placements),
    };
  });
  return { option, profiles: summary.profiles, overall: summary.overall, byRoute, placements: summary.placements, milliseconds: summary.milliseconds };
}

/** Students whose two results differ in any classified share or held-out prediction (for the two-sitting check). */
export function differingPlacements(first: readonly SimulatedPlacement[], second: readonly SimulatedPlacement[]): number {
  if (first.length !== second.length) return Math.max(first.length, second.length);
  let differing = 0;
  for (let index = 0; index < first.length; index += 1) {
    const one = first[index];
    const other = second[index];
    const same =
      one.studentKey === other.studentKey &&
      one.questions === other.questions &&
      one.classifiedShare === other.classifiedShare &&
      one.correctShare === other.correctShare &&
      one.heldOut?.prediction === other.heldOut?.prediction;
    if (!same) differing += 1;
  }
  return differing;
}
