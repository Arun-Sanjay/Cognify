// Route priors (plan §4.3 and §6.2): the learner model's starting belief that a student on
// a route already knows each skill, from the difference between the syllabus they studied
// (origin) and the one they're going to (destination).
//
//   destination teaches it at core/extended, origin not at all or only at intro → 0.30 (a gap)
//   origin teaches it (any depth)                                               → 0.75 (0.60 on catch-up)
//   otherwise (neither mentions it: a foundation or bridging ancestor)          → 0.50
//
// The scope is the destination's skills plus all their ancestors (plan §6.2 step 1).

import { ancestorsOf } from "./graphEdges.js";
import type { CoverageDepth, CurriculumUnit, Route } from "./types.js";

export const gapPrior = 0.3;
export const taughtPrior = 0.75;
export const taughtPriorOnCatchUp = 0.6;
export const neutralPrior = 0.5;

export type DepthOrNone = CoverageDepth | "none";

const depthRank: Record<DepthOrNone, number> = { none: 0, intro: 1, core: 2, extended: 3 };

export interface RoutePrior {
  skill: string;
  prior: number;
  originDepth: DepthOrNone;
  destinationDepth: DepthOrNone;
}

export interface RoutePriorTable {
  route: string;
  /** Skills the destination frameworks cover, at any depth. */
  destinationSkills: string[];
  /** Destination skills and all their ancestors, sorted. */
  scope: string[];
  priors: RoutePrior[];
}

/** framework id → skill → the deepest depth any of its units covers it at. */
export function coverageByFramework(units: readonly CurriculumUnit[]): Map<string, Map<string, CoverageDepth>> {
  const result = new Map<string, Map<string, CoverageDepth>>();
  for (const unit of units) {
    let skills = result.get(unit.framework);
    if (!skills) result.set(unit.framework, (skills = new Map()));
    for (const coverage of unit.covers) {
      const current = skills.get(coverage.skill);
      if (!current || depthRank[coverage.depth] > depthRank[current]) skills.set(coverage.skill, coverage.depth);
    }
  }
  return result;
}

function deepest(frameworks: readonly string[], skill: string, coverage: Map<string, Map<string, CoverageDepth>>): DepthOrNone {
  let best: DepthOrNone = "none";
  for (const framework of frameworks) {
    const depth = coverage.get(framework)?.get(skill);
    if (depth && depthRank[depth] > depthRank[best]) best = depth;
  }
  return best;
}

export function priorFor(originDepth: DepthOrNone, destinationDepth: DepthOrNone, route: Pick<Route, "track">): number {
  if (depthRank[destinationDepth] >= depthRank.core && depthRank[originDepth] <= depthRank.intro) return gapPrior;
  if (originDepth !== "none") return route.track === "catch-up" ? taughtPriorOnCatchUp : taughtPrior;
  return neutralPrior;
}

export function computeRoutePriors(
  route: Route,
  coverage: Map<string, Map<string, CoverageDepth>>,
  prerequisites: Map<string, string[]>,
  knownSkills: ReadonlySet<string>,
): RoutePriorTable {
  const destinationSkills = new Set<string>();
  for (const framework of route.destination) for (const skill of coverage.get(framework)?.keys() ?? []) if (knownSkills.has(skill)) destinationSkills.add(skill);
  const scope = new Set<string>(destinationSkills);
  for (const skill of destinationSkills) for (const ancestor of ancestorsOf(skill, prerequisites)) if (knownSkills.has(ancestor)) scope.add(ancestor);
  const sortedScope = [...scope].sort();
  const priors = sortedScope.map((skill) => {
    const originDepth = deepest(route.origin, skill, coverage);
    const destinationDepth = deepest(route.destination, skill, coverage);
    return { skill, prior: priorFor(originDepth, destinationDepth, route), originDepth, destinationDepth };
  });
  return { route: route.id, destinationSkills: [...destinationSkills].sort(), scope: sortedScope, priors };
}
