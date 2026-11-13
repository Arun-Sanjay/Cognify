// What a simulation world looks like, measured the same way for a synthetic
// graph and the real compiled one, so the tuning report can show that the
// synthetic graphs are shaped like the v1 lateral-entry graph (plan §4.2:
// ≈300–400 skills in ≈120 clusters, grades 6–14, ≈1.5–2 prerequisites per
// skill, depth ≈8–10).

import { compareStrings, placementScopeSkillIds, type LearnerGraphView } from "../graphView.js";
import type { PlacementItemBank } from "../placement.js";
import type { LearnerTrack } from "../learnerTypes.js";

/** One graph, its items and the route the simulated students are on. */
export type SimulationWorld = {
  name: string;
  source: "synthetic" | "compiled";
  graph: LearnerGraphView;
  itemBank: PlacementItemBank;
  routeId: string;
  track: LearnerTrack;
};

export type GraphShape = {
  graphVersion: string;
  skills: number;
  clusters: number;
  strands: number;
  edges: number;
  essentialEdges: number;
  /** Edges with conf ≥ 0.9 (two or more independent passes agreed). */
  highConfidenceEdges: number;
  /** Mean prerequisites over every skill, roots included. */
  meanPrerequisites: number;
  /** Mean prerequisites over skills that have any. */
  meanPrerequisitesOfNonRoots: number;
  maxPrerequisites: number;
  /** Skills on the longest prerequisite chain (a root alone is 1). */
  maxDepth: number;
  skillsByGrade: { grade: number; skills: number }[];
  gatewaySkills: number;
  goals: number;
  scope: number;
  scopeClusters: number;
  items: number;
  /** Scope skills with at least one item. */
  askableScopeSkills: number;
};

/** Prerequisites before the skills that need them; ties by skill ID. Throws on a cycle. */
export function topologicalSkillOrder(graph: LearnerGraphView): string[] {
  const remainingPrerequisites = new Map<string, number>();
  for (const skill of graph.skills()) remainingPrerequisites.set(skill.skillId, graph.prerequisites(skill.skillId).length);
  const ready = [...remainingPrerequisites.entries()].filter(([, count]) => count === 0).map(([skillId]) => skillId).sort(compareStrings);
  const order: string[] = [];
  while (ready.length > 0) {
    const skillId = ready.shift()!;
    order.push(skillId);
    const released: string[] = [];
    for (const edge of graph.dependents(skillId)) {
      const left = remainingPrerequisites.get(edge.skillId)! - 1;
      remainingPrerequisites.set(edge.skillId, left);
      if (left === 0) released.push(edge.skillId);
    }
    ready.push(...released);
    ready.sort(compareStrings);
  }
  if (order.length !== remainingPrerequisites.size) throw new Error("the graph has a prerequisite cycle");
  return order;
}

/** Each skill's depth: 1 for a skill with no prerequisites, else 1 + its deepest prerequisite's. */
export function skillDepths(graph: LearnerGraphView): Map<string, number> {
  const depths = new Map<string, number>();
  for (const skillId of topologicalSkillOrder(graph)) {
    const prerequisiteDepths = graph.prerequisites(skillId).map((edge) => depths.get(edge.skillId)!);
    depths.set(skillId, 1 + Math.max(0, ...prerequisiteDepths));
  }
  return depths;
}

export function describeGraphShape(world: Pick<SimulationWorld, "graph" | "itemBank" | "routeId">): GraphShape {
  const { graph, itemBank } = world;
  const skills = graph.skills();
  const prerequisiteCounts = skills.map((skill) => graph.prerequisites(skill.skillId).length);
  const allEdges = skills.flatMap((skill) => graph.prerequisites(skill.skillId));
  const nonRootCounts = prerequisiteCounts.filter((count) => count > 0);
  const depths = skillDepths(graph);
  const gradeCounts = new Map<number, number>();
  for (const skill of skills) gradeCounts.set(skill.grade, (gradeCounts.get(skill.grade) ?? 0) + 1);
  const goals = graph.route(world.routeId)?.goalSkillIds ?? [];
  const scope = goals.length > 0 ? placementScopeSkillIds(graph, goals) : new Set(skills.map((skill) => skill.skillId));
  const scopeSkills = [...scope];
  return {
    graphVersion: graph.graphVersion,
    skills: skills.length,
    clusters: new Set(skills.map((skill) => skill.cluster)).size,
    strands: new Set(skills.map((skill) => skill.strand)).size,
    edges: allEdges.length,
    essentialEdges: allEdges.filter((edge) => edge.strength === "essential").length,
    highConfidenceEdges: allEdges.filter((edge) => edge.conf >= 0.9).length,
    meanPrerequisites: average(prerequisiteCounts),
    meanPrerequisitesOfNonRoots: average(nonRootCounts),
    maxPrerequisites: Math.max(0, ...prerequisiteCounts),
    maxDepth: Math.max(0, ...depths.values()),
    skillsByGrade: [...gradeCounts.entries()].sort(([first], [second]) => first - second).map(([grade, count]) => ({ grade, skills: count })),
    gatewaySkills: skills.filter((skill) => skill.gateway).length,
    goals: goals.length,
    scope: scope.size,
    scopeClusters: new Set(scopeSkills.map((skillId) => graph.skill(skillId)!.cluster)).size,
    items: skills.reduce((total, skill) => total + itemBank.itemsForSkill(skill.skillId).length, 0),
    askableScopeSkills: scopeSkills.filter((skillId) => itemBank.itemsForSkill(skillId).length > 0).length,
  };
}

function average(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
}
