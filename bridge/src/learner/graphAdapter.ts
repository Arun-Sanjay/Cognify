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
//   frameworks (the route diff, §4.3); "none" where no unit covers it;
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
  units: readonly Pick<CurriculumUnit, "framework" | "covers">[];
  routes: readonly Pick<Route, "id" | "track" | "origin" | "destination">[];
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
    const coverage = routeCoverage(graph.units, new Set(route.origin), new Set(route.destination));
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

function routeCoverage(
  units: KnowledgeGraphForLearner["units"],
  originFrameworkIds: ReadonlySet<string>,
  destinationFrameworkIds: ReadonlySet<string>,
): Record<string, RouteSkillCoverage> {
  const coverage: Record<string, RouteSkillCoverage> = {};
  for (const unit of units) {
    const side = originFrameworkIds.has(unit.framework) ? "origin" : destinationFrameworkIds.has(unit.framework) ? "destination" : undefined;
    // A framework on both sides of a route would be a mistake in routes.yaml; it counts as origin.
    if (!side) continue;
    for (const covered of unit.covers) {
      const current = (coverage[covered.skill] ??= { origin: "none", destination: "none" });
      if (depthRank[covered.depth] > depthRank[current[side]]) current[side] = covered.depth;
    }
  }
  return coverage;
}

function contentVersion(data: unknown): string {
  return `sha256:${createHash("sha256").update(stableJson(data)).digest("hex").slice(0, 16)}`;
}
