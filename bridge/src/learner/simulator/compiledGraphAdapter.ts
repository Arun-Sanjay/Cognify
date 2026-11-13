// The real graph (graph/build/graph.json, written by `npm run graph:build`)
// as a simulation world, so the placement test can be checked on the graph
// students will actually meet (plan §10).
//
// The compiled graph goes through the learner's own adapter
// (learner/graphAdapter.ts), exactly as the bridge will load it: skills,
// cluster strands, merged edges, the route's coverage from the curriculum
// units, and the goals. Its items become the placement's item bank
// (placementItemsFromCompiledItems).
//
// While the graph is still being written, parts may be missing. With `fill`
// on, each missing part is drawn the way the synthetic graphs draw it
// (syntheticGraph.ts) on the real skills, and the world says what was filled:
// - no edges yet: synthetic prerequisites on the real skills, clusters,
//   strands and grades;
// - no lateral-entry route, or one with no goals (no curriculum units yet):
//   a synthetic diploma → first-year BE coverage, with the diploma's strands
//   from plan §4.2 (C-20: matrices and determinants, straight lines,
//   trigonometry, differential and integral calculus; C-25 adds vectors and
//   complex numbers, and introduces limits);
// - skills in scope with no items: 3–5 synthetic items each.
// A filled world tests the real skeleton's shape (cluster sizes, grade
// spread, strands), not the real prerequisite structure; the report says so.

import fs from "node:fs";
import { learnerGraphDataFromKnowledgeGraph, type KnowledgeGraphForLearner } from "../graphAdapter.js";
import { createLearnerGraphView, placementScopeSkillIds, type LearnerGraphData } from "../graphView.js";
import { createPlacementItemBank, placementItemsFromCompiledItems, type CompiledItemForPlacement } from "../placement.js";
import type { SimulationWorld } from "./graphShape.js";
import { namedRandom } from "./simulationRandom.js";
import {
  defaultSyntheticGraphOptions,
  drawSyntheticEdges,
  drawSyntheticItems,
  drawSyntheticRouteCoverage,
  goalSkillIdsOf,
  requiresOf,
  type SkeletonSkill,
} from "./syntheticGraph.js";

/** The parts of graph.json (compileGraph.ts `CompiledGraphContent`) the simulator reads. */
export type CompiledGraphForSimulation = KnowledgeGraphForLearner & {
  formatVersion: number;
  contentHash?: string;
  items: readonly CompiledItemForPlacement[];
};

/** The compiled format this adapter was written against (compileGraph.ts `graphFormatVersion`). */
export const supportedCompiledGraphFormat = 1;

/** Reads graph.json; undefined when the file doesn't exist yet. Throws on a file it can't use. */
export function readCompiledGraph(filePath: string): CompiledGraphForSimulation | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<CompiledGraphForSimulation>;
  if (parsed.formatVersion !== supportedCompiledGraphFormat) {
    throw new Error(`${filePath} is graph format ${String(parsed.formatVersion)}; the simulator reads format ${supportedCompiledGraphFormat}`);
  }
  for (const field of ["skills", "clusters", "edges", "units", "routes", "items"] as const) {
    if (!Array.isArray(parsed[field])) throw new Error(`${filePath} has no ${field} list`);
  }
  return parsed as CompiledGraphForSimulation;
}

export type CompiledWorldOptions = {
  /** Which route; the first lateral-entry route by default. */
  routeId?: string;
  /** Draw what's missing (see the header); without it a graph with no edges, goals or items is refused. */
  fill: boolean;
  seed: number;
  /** Items faculty must still check (no code verified them): left out unless asked for. */
  includeItemsNeedingReview?: boolean;
};

export type CompiledWorld = {
  world: SimulationWorld;
  /** What was filled in, in words, for the report. Empty for a complete graph. */
  filled: string[];
  realSkills: number;
  realEdges: number;
  realItems: number;
};

export function worldFromCompiledGraph(compiled: CompiledGraphForSimulation, options: CompiledWorldOptions): CompiledWorld {
  const random = namedRandom("compiled-fill", options.seed, compiled.contentHash ?? "");
  const filled: string[] = [];
  const base = learnerGraphDataFromKnowledgeGraph({ ...compiled, graphVersion: compiled.contentHash });
  let requires = base.requires;
  if (requires.length === 0) {
    if (!options.fill) throw new Error("the compiled graph has no edges yet");
    const skeleton: SkeletonSkill[] = [...base.skills]
      .sort((first, second) => first.grade - second.grade || compare(first.cluster, second.cluster) || compare(first.skillId, second.skillId))
      .map((skill) => ({ skillId: skill.skillId, name: skill.name, grade: skill.grade, strand: skill.strand, clusterId: skill.cluster }));
    // The real strands (30 of them) have no feeder table; any strand may stand on any other, from a lower grade.
    requires = requiresOf(drawSyntheticEdges(skeleton, defaultSyntheticGraphOptions, random, () => true));
    filled.push(`prerequisite edges (none written yet): ${requires.length} synthetic edges on the real skills`);
  }

  let routes = base.routes;
  let route = options.routeId
    ? routes.find((candidate) => candidate.routeId === options.routeId)
    : routes.find((candidate) => candidate.track === "diploma-to-engineering");
  if (options.routeId && !route) throw new Error(`the compiled graph has no route ${options.routeId}`);
  if (!route || route.goalSkillIds.length === 0) {
    if (!options.fill) throw new Error("the compiled graph has no lateral-entry route with goals yet");
    const coverage = drawSyntheticRouteCoverage(
      base.skills.map((skill) => ({ skillId: skill.skillId, grade: skill.grade, strand: skill.strand })),
      random,
      diplomaTaughtChance,
    );
    const routeId = route?.routeId ?? "filled-lateral";
    route = { routeId, goalSkillIds: goalSkillIdsOf(coverage), coverage, track: "diploma-to-engineering" };
    routes = [...routes.filter((candidate) => candidate.routeId !== routeId), route];
    filled.push(`route coverage (no curriculum units yet): synthetic diploma → first-year BE coverage, ${route.goalSkillIds.length} goals`);
  }

  const data: LearnerGraphData = { graphVersion: base.graphVersion, skills: base.skills, requires, routes };
  const graph = createLearnerGraphView(data);
  const items = placementItemsFromCompiledItems(compiled.items, { includeItemsNeedingReview: options.includeItemsNeedingReview ?? false });
  const realItems = items.length;
  const scope = placementScopeSkillIds(graph, route.goalSkillIds);
  const skillsWithItems = new Set(items.map((item) => item.skillId));
  const missing = [...scope].filter((skillId) => !skillsWithItems.has(skillId)).sort(compare);
  if (missing.length > 0) {
    if (!options.fill && skillsWithItems.size === 0) throw new Error("the compiled graph has no items yet");
    if (options.fill) {
      const synthetic = drawSyntheticItems(
        missing.map((skillId) => {
          const skill = graph.skill(skillId)!;
          return { skillId, grade: skill.grade, strand: skill.strand };
        }),
        { itemsPerSkill: defaultSyntheticGraphOptions.itemsPerSkill, skillsWithoutItemsShare: 0 },
        random,
        (skill) => skill.strand === "MAT" || skill.strand === "LA",
      );
      items.push(...synthetic);
      filled.push(`items for ${missing.length} of ${scope.size} in-scope skills (${realItems} real items): ${synthetic.length} synthetic items`);
    }
  }

  const label = filled.length === 0 ? "real graph" : "real skills, filled in";
  return {
    world: {
      name: `${label} (${(compiled.contentHash ?? "unhashed").replace(/^sha256:/, "").slice(0, 8)})`,
      source: "compiled",
      graph,
      itemBank: createPlacementItemBank(items),
      routeId: route.routeId,
      track: route.track ?? "diploma-to-engineering",
    },
    filled,
    realSkills: base.skills.length,
    realEdges: base.requires.length,
    realItems,
  };
}

/**
 * The diploma's coverage when no units say it yet, by the real graph's strand
 * IDs (graph/src/skills): plan §4.2's C-20 and C-25 topics at grades 11–12, a
 * good part of classes 9–10, little below.
 */
export function diplomaTaughtChance(grade: number, strand: string): number {
  if (grade <= 8) return 0.1;
  if (grade <= 10) return 0.45;
  if (grade <= 12) return ({ MAT: 0.7, TRIG: 0.6, CG: 0.45, DIF: 0.5, INT: 0.45, VEC: 0.3, CPX: 0.3, LIM: 0.2 } as Record<string, number>)[strand] ?? 0.1;
  return 0;
}

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}
