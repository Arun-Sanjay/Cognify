// From the knowledge graph (bridge/src/graph/types.ts, plan §4.3) to the
// learner's view of it (graphView.ts).
//
// Only the fields the learner model reads are taken, as `Pick`s of the
// graph's own types, so this works on whatever the graph build hands over:
// the records read from graph/src, or the compiled graph/build files once
// they are parsed into the same shapes.
//
// What is derived here:
// - a skill's strand comes from its cluster;
// - edges: the graph's `skill requires requires` becomes the view's
//   prerequisite edge, with the merged edge's strength, weight and conf;
// - a route's coverage: for each skill, the deepest depth any unit of the
//   route's origin frameworks covers it at, and the same for the destination
//   frameworks (the route diff, §4.3); "none" where no unit covers it. A
//   compiled route that lists the units inside its class or semester bounds
//   (`originUnits`, `destinationUnits`; graph/README.md "Routes") counts only
//   those, as the graph's own prior table does: a student who left school
//   after class 9 wasn't taught its class 10 units. A unit on both lists
//   (bounds that overlap) counts on both sides;
// - a route's goal skills: what the destination covers at core or extended
//   depth (for lateral entry, first-year BE maths; plan §4.2);
// - the graph version: a hash of exactly these learner-relevant fields
//   (unless the build gives its own), so editing an item's wording doesn't
//   rebuild every student's cache, but changing an edge's conf does.

import { createHash } from "node:crypto";
import type { Cluster, CurriculumUnit, Edge, Route, RouteTrack, Skill } from "../graph/types.js";
import {
  compareStrings,
  createLearnerGraphView,
  type CoverageDepth,
  type LearnerGraphData,
  type LearnerGraphView,
  type RouteSkillCoverage,
} from "./graphView.js";
import { stableJson } from "./learnerParameters.js";
import type { LearnerTrack } from "./learnerTypes.js";

export type KnowledgeGraphForLearner = {
  /** The build's own version, when it has one; otherwise a content hash is used. */
  graphVersion?: string;
  skills: readonly Pick<Skill, "id" | "name" | "cluster" | "grade" | "gateway">[];
  clusters: readonly Pick<Cluster, "id" | "strand">[];
  /** Merged edges (one per skill → prerequisite pair, conf from the number of passes). */
  edges: readonly Pick<Edge, "skill" | "requires" | "strength" | "weight" | "conf">[];
  /** `id` is needed only for routes that list their units: "<framework>/<unit id>" as compiled, or the bare unit id. */
  units: readonly (Pick<CurriculumUnit, "framework" | "covers"> & { id?: string })[];
  routes: readonly KnowledgeGraphRoute[];
};

/** A route as the learner model needs it; the unit lists are the compiled graph's (absent in older builds and in graph/src records). */
export type KnowledgeGraphRoute = Pick<Route, "id" | "track" | "origin" | "destination"> & {
  /** The units ("<framework>/<unit id>") inside the origin's class or semester bounds. */
  originUnits?: readonly string[];
  destinationUnits?: readonly string[];
};

const depthRank: Readonly<Record<CoverageDepth, number>> = { none: 0, intro: 1, core: 2, extended: 3 };
const goalDepths: ReadonlySet<CoverageDepth> = new Set(["core", "extended"]);

/** The graph's route tracks are named for routes; the learner's for students. */
export function learnerTrackForRouteTrack(track: RouteTrack): LearnerTrack {
  switch (track) {
    case "lateral":
      return "diploma-to-engineering";
    case "board-switch":
      return "board-switch";
    case "catch-up":
      return "catch-up";
  }
}

export function learnerGraphDataFromKnowledgeGraph(graph: KnowledgeGraphForLearner): LearnerGraphData {
  const strandByClusterId = new Map(graph.clusters.map((cluster) => [cluster.id, cluster.strand]));
  const skills = graph.skills.map((skill) => {
    const strand = strandByClusterId.get(skill.cluster);
    if (strand === undefined) throw new Error(`skill ${skill.id} names unknown cluster ${skill.cluster}`);
    return { skillId: skill.id, name: skill.name, grade: skill.grade, gateway: skill.gateway, strand, cluster: skill.cluster };
  });
  const requires = graph.edges.map((edge) => ({
    skillId: edge.skill,
    prerequisiteSkillId: edge.requires,
    conf: edge.conf,
    weight: edge.weight,
    strength: edge.strength,
  }));
  const routes = graph.routes.map((route) => {
    const coverage = routeCoverage(graph.units, route);
    const goalSkillIds = Object.entries(coverage)
      .filter(([, depths]) => goalDepths.has(depths.destination))
      .map(([skillId]) => skillId)
      .sort(compareStrings);
    return { routeId: route.id, goalSkillIds, coverage, track: learnerTrackForRouteTrack(route.track) };
  });
  const withoutVersion = { skills, requires, routes };
  return { graphVersion: graph.graphVersion ?? contentVersion(withoutVersion), ...withoutVersion };
}

/** The view the learner model takes, straight from the graph's records. */
export function learnerGraphViewFromKnowledgeGraph(graph: KnowledgeGraphForLearner): LearnerGraphView {
  return createLearnerGraphView(learnerGraphDataFromKnowledgeGraph(graph));
}

/** The compiled id "<framework>/<unit id>", whether the unit carries it whole (compiled) or bare (graph/src). */
function unitKey(unit: KnowledgeGraphForLearner["units"][number]): string | undefined {
  if (unit.id === undefined) return undefined;
  return unit.id.startsWith(`${unit.framework}/`) ? unit.id : `${unit.framework}/${unit.id}`;
}

function routeCoverage(units: KnowledgeGraphForLearner["units"], route: KnowledgeGraphRoute): Record<string, RouteSkillCoverage> {
  const originFrameworkIds = new Set(route.origin);
  const destinationFrameworkIds = new Set(route.destination);
  const originUnitKeys = route.originUnits ? new Set(route.originUnits) : null;
  const destinationUnitKeys = route.destinationUnits ? new Set(route.destinationUnits) : null;
  const coverage: Record<string, RouteSkillCoverage> = {};
  for (const unit of units) {
    const key = unitKey(unit);
    const inOrigin = originUnitKeys ? key !== undefined && originUnitKeys.has(key) : originFrameworkIds.has(unit.framework);
    // Without unit lists, a framework on both sides would be a mistake in routes.yaml: it counts as origin, as it always has.
    const inDestination = destinationUnitKeys
      ? key !== undefined && destinationUnitKeys.has(key)
      : destinationFrameworkIds.has(unit.framework) && !(originUnitKeys === null && originFrameworkIds.has(unit.framework));
    const sides = [...(inOrigin ? (["origin"] as const) : []), ...(inDestination ? (["destination"] as const) : [])];
    if (sides.length === 0) continue;
    for (const covered of unit.covers) {
      const current = (coverage[covered.skill] ??= { origin: "none", destination: "none" });
      for (const side of sides) if (depthRank[covered.depth] > depthRank[current[side]]) current[side] = covered.depth;
    }
  }
  return coverage;
}

function contentVersion(data: unknown): string {
  return `sha256:${createHash("sha256").update(stableJson(data)).digest("hex").slice(0, 16)}`;
}
