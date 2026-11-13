// The part of the skill graph the learner model reads (plan §4.3, §6.2).
//
// The learner model never reads graph files itself: it takes a
// `LearnerGraphView`, so it can be tested on small hand-made graphs and the
// compiled graph (graph/build, written by bridge/src/graph) only needs a thin
// adapter that fills `LearnerGraphData` (graphAdapter.ts, once the compiled
// format is settled).
//
// Edges point from a skill to what it requires:
//   prerequisites(B) → [{ skillId: A, … }]   "B requires A"
//   dependents(A)    → [{ skillId: B, … }]   the same edge, seen from A
// `conf` is how sure we are the edge is real (2+ independent LLM passes 0.9,
// one pass 0.5, expert-reviewed higher); `weight` is how much of A the skill
// B actually uses. Propagation scales by both; readiness (the outer fringe)
// looks only at `strength: "essential"` edges.

import type { LearnerTrack } from "./learnerTypes.js";

export type PrerequisiteStrength = "essential" | "helpful";

export type LearnerSkill = {
  skillId: string;
  name: string;
  /**
   * Where the skill sits on the one maths spine, as a comparable number:
   * school classes as themselves (5…12), first-year BE as 13 and up. The
   * adapter maps diploma semesters onto it. Ties in the next-skill choice go
   * to the lower grade.
   */
  grade: number;
  /** A hub many later skills stand on; mastery needs p ≥ 0.98 instead of 0.95. */
  gateway: boolean;
  strand: string;
  cluster: string;
};

/** One requires-edge, seen from the skill it was looked up from. */
export type SkillEdge = {
  /** The skill at the other end: the prerequisite in `prerequisites()`, the dependent in `dependents()`. */
  skillId: string;
  conf: number;
  weight: number;
  strength: PrerequisiteStrength;
};

/** How deeply a curriculum covers a skill (the CurriculumItem —covers→ Skill depth). */
export type CoverageDepth = "none" | "intro" | "core" | "extended";

export type RouteSkillCoverage = {
  /** What the student's old syllabus (or earlier grades, on Catch-up) did with the skill. */
  origin: CoverageDepth;
  /** What the syllabus they are moving to needs. */
  destination: CoverageDepth;
};

/** One route (origin curriculum → destination curriculum), compiled from the mappings. */
export type RouteTable = {
  routeId: string;
  /** The skills the route aims at (first-year BE maths on the lateral-entry route). */
  goalSkillIds: readonly string[];
  /** Skills absent here are covered by neither side ("none" / "none"). */
  coverageBySkillId: ReadonlyMap<string, RouteSkillCoverage>;
  /** The track the route was compiled for, when it says (the student's own track wins). */
  track?: LearnerTrack;
};

export interface LearnerGraphView {
  /** Changes whenever the compiled graph changes; stored with the mastery cache so it is rebuilt. */
  readonly graphVersion: string;
  skill(skillId: string): LearnerSkill | undefined;
  /** Every skill, in a stable order. */
  skills(): readonly LearnerSkill[];
  /** What `skillId` requires (direct edges only). */
  prerequisites(skillId: string): readonly SkillEdge[];
  /** What requires `skillId` (direct edges only). */
  dependents(skillId: string): readonly SkillEdge[];
  route(routeId: string): RouteTable | undefined;
}

/** Plain data a view is built from: what the compiled-graph adapter produces. */
export type LearnerGraphData = {
  graphVersion: string;
  skills: readonly LearnerSkill[];
  requires: readonly {
    skillId: string;
    prerequisiteSkillId: string;
    conf: number;
    weight: number;
    strength: PrerequisiteStrength;
  }[];
  routes: readonly {
    routeId: string;
    goalSkillIds: readonly string[];
    coverage: Readonly<Record<string, Partial<RouteSkillCoverage>>>;
    track?: LearnerTrack;
  }[];
};

const coverageDepths: readonly CoverageDepth[] = ["none", "intro", "core", "extended"];

/**
 * Builds an indexed, validated view. Throws on an edge or route naming a
 * skill that doesn't exist, a duplicate skill or edge, a self-edge, or conf /
 * weight outside (0, 1]: the graph validator should already have caught
 * these, and a learner model built on a broken graph would be silently wrong.
 */
export function createLearnerGraphView(data: LearnerGraphData): LearnerGraphView {
  const skillsById = new Map<string, LearnerSkill>();
  for (const skill of data.skills) {
    if (skillsById.has(skill.skillId)) throw new Error(`duplicate skill ${skill.skillId}`);
    if (!Number.isFinite(skill.grade)) throw new Error(`skill ${skill.skillId} has no numeric grade`);
    skillsById.set(skill.skillId, Object.freeze({ ...skill }));
  }
  const requireSkill = (skillId: string, context: string): void => {
    if (!skillsById.has(skillId)) throw new Error(`${context} names unknown skill ${skillId}`);
  };

  const prerequisitesBySkillId = new Map<string, SkillEdge[]>();
  const dependentsBySkillId = new Map<string, SkillEdge[]>();
  const seenEdges = new Set<string>();
  for (const edge of data.requires) {
    const edgeName = `edge ${edge.skillId} requires ${edge.prerequisiteSkillId}`;
    requireSkill(edge.skillId, edgeName);
    requireSkill(edge.prerequisiteSkillId, edgeName);
    if (edge.skillId === edge.prerequisiteSkillId) throw new Error(`${edgeName} is a self-edge`);
    if (seenEdges.has(`${edge.skillId}\u0000${edge.prerequisiteSkillId}`)) throw new Error(`duplicate ${edgeName}`);
    seenEdges.add(`${edge.skillId}\u0000${edge.prerequisiteSkillId}`);
    for (const [name, value] of [["conf", edge.conf], ["weight", edge.weight]] as const) {
      if (!(value > 0 && value <= 1)) throw new Error(`${edgeName}: ${name} must be in (0, 1], got ${value}`);
    }
    if (edge.strength !== "essential" && edge.strength !== "helpful") {
      throw new Error(`${edgeName}: unknown strength ${String(edge.strength)}`);
    }
    const sharedValues = { conf: edge.conf, weight: edge.weight, strength: edge.strength };
    appendToList(prerequisitesBySkillId, edge.skillId, Object.freeze({ skillId: edge.prerequisiteSkillId, ...sharedValues }));
    appendToList(dependentsBySkillId, edge.prerequisiteSkillId, Object.freeze({ skillId: edge.skillId, ...sharedValues }));
  }
  // Sorted so propagation and fringe scans visit neighbours in the same order every run.
  for (const edges of [...prerequisitesBySkillId.values(), ...dependentsBySkillId.values()]) {
    edges.sort((first, second) => compareStrings(first.skillId, second.skillId));
  }

  const routesById = new Map<string, RouteTable>();
  for (const route of data.routes) {
    if (routesById.has(route.routeId)) throw new Error(`duplicate route ${route.routeId}`);
    for (const goalSkillId of route.goalSkillIds) requireSkill(goalSkillId, `route ${route.routeId}'s goals`);
    const coverageBySkillId = new Map<string, RouteSkillCoverage>();
    for (const [skillId, coverage] of Object.entries(route.coverage)) {
      requireSkill(skillId, `route ${route.routeId}'s coverage`);
      const origin = coverage.origin ?? "none";
      const destination = coverage.destination ?? "none";
      if (!coverageDepths.includes(origin) || !coverageDepths.includes(destination)) {
        throw new Error(`route ${route.routeId}: unknown coverage depth for ${skillId}`);
      }
      coverageBySkillId.set(skillId, Object.freeze({ origin, destination }));
    }
    routesById.set(
      route.routeId,
      Object.freeze({ routeId: route.routeId, goalSkillIds: Object.freeze([...route.goalSkillIds]), coverageBySkillId, track: route.track }),
    );
  }

  const orderedSkills = Object.freeze([...skillsById.values()].sort((first, second) => compareStrings(first.skillId, second.skillId)));
  const noEdges: readonly SkillEdge[] = Object.freeze([]);
  return {
    graphVersion: data.graphVersion,
    skill: (skillId) => skillsById.get(skillId),
    skills: () => orderedSkills,
    prerequisites: (skillId) => prerequisitesBySkillId.get(skillId) ?? noEdges,
    dependents: (skillId) => dependentsBySkillId.get(skillId) ?? noEdges,
    route: (routeId) => routesById.get(routeId),
  };
}

/**
 * Every skill some of `skillIds` require, at any depth (not including the
 * starting skills unless one requires another). With `essentialOnly`, only
 * essential edges are followed.
 */
export function ancestorSkillIds(
  graph: LearnerGraphView,
  skillIds: Iterable<string>,
  { essentialOnly = false }: { essentialOnly?: boolean } = {},
): Set<string> {
  return walk(skillIds, (skillId) => graph.prerequisites(skillId), essentialOnly);
}

/** Every skill that requires some of `skillIds`, at any depth. */
export function descendantSkillIds(
  graph: LearnerGraphView,
  skillIds: Iterable<string>,
  { essentialOnly = false }: { essentialOnly?: boolean } = {},
): Set<string> {
  return walk(skillIds, (skillId) => graph.dependents(skillId), essentialOnly);
}

/** The placement test's scope (§6.2 step 1): the goal skills plus all their ancestors. */
export function placementScopeSkillIds(graph: LearnerGraphView, goalSkillIds: Iterable<string>): Set<string> {
  const goals = [...goalSkillIds];
  return new Set([...goals, ...ancestorSkillIds(graph, goals)]);
}

function walk(startSkillIds: Iterable<string>, neighbours: (skillId: string) => readonly SkillEdge[], essentialOnly: boolean): Set<string> {
  const reached = new Set<string>();
  const pending = [...startSkillIds];
  while (pending.length > 0) {
    const skillId = pending.pop()!;
    for (const edge of neighbours(skillId)) {
      if (essentialOnly && edge.strength !== "essential") continue;
      if (reached.has(edge.skillId)) continue;
      reached.add(edge.skillId);
      pending.push(edge.skillId);
    }
  }
  return reached;
}

function appendToList<Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Plain code-point order, so results never depend on the machine's locale. */
export function compareStrings(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}
