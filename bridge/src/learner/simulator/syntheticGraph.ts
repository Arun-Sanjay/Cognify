// Synthetic skill graphs shaped like the v1 lateral-entry graph (plan §4.2),
// for tuning the placement test before the real graph is finished, and for
// checking that a tuning doesn't only fit one graph.
//
// What is copied from the plan and the graph's own rules (graph/README.md):
// - ≈350 skills in ≈110 clusters over six strands (the skill files:
//   foundations, algebra, geometry, trigonometry, calculus, engineering),
//   grades 6–14 (13 and 14 are BE semesters 1 and 2), more skills in the
//   upper grades, as the v1 route has;
// - ≈1.5–2 prerequisites per skill after redundant (transitive) edges are
//   removed, at most 4, a longest chain of ≈8–10 skills, a few root skills
//   at the bottom (the graph's "foundation-root" tag);
// - edges mostly within a strand and from the grade just below, some across
//   strands (algebra feeds everything; trigonometry feeds calculus), each with
//   a strength (≈80% essential), conf 0.9 or 0.5 (two passes agreed, or one)
//   and a weight;
// - a lateral-entry route: the diploma (origin) taught some class 9–12 skills
//   (matrices, trigonometry, straight lines, basic calculus) and few of the
//   class 6–8 foundations; first-year BE (the destination, grades 13–14)
//   needs its own skills at core depth, so they are the goals and get the 0.30
//   route-gap prior; the class 11–12 skills the diploma never taught are
//   named by neither side (prior 0.5), as graph/README.md's prior table
//   gives them when the destination framework lists only first-year BE;
// - 3–5 items per skill in the graph's item kinds, a few skills with none
//   (skeleton stubs).
//
// The edge, route and item drawing also runs on a given skeleton of skills
// (compiledGraphAdapter.ts uses it on the real graph's skills while its
// edges, mappings and items are still being written). Everything is drawn
// from the seed; the same options give the same world.

import { createLearnerGraphView, type CoverageDepth, type LearnerGraphData, type PrerequisiteStrength } from "../graphView.js";
import type { ItemKind } from "../learnerTypes.js";
import { createPlacementItemBank, type PlacementItem } from "../placement.js";
import type { SimulationWorld } from "./graphShape.js";
import { namedRandom, weightedIndex, type RandomSource } from "./simulationRandom.js";

export type SyntheticGraphOptions = {
  seed: number;
  skillCount: number;
  clusterCount: number;
  /** The longest prerequisite chain aimed at, in skills. */
  targetMaxDepth: number;
  /** Relative chances of 1, 2, 3 and 4 prerequisites drawn for a skill that isn't a root (before redundant ones go). */
  prerequisiteCountWeights: readonly [number, number, number, number];
  /** Share of cross-cluster edges that are essential (inside a cluster it is 90%). */
  essentialShare: number;
  /** Share of edges two independent passes agreed on (conf 0.9; the rest 0.5). */
  highConfidenceShare: number;
  /** The weights an edge may get, drawn evenly ("how much of the prerequisite is used"). */
  edgeWeights: readonly number[];
  itemsPerSkill: { min: number; max: number };
  /** Skills with no items yet (stubs): the test can only infer them. */
  skillsWithoutItemsShare: number;
  /** The share of skills with the most dependents marked as gateways. */
  gatewayShare: number;
};

export const defaultSyntheticGraphOptions: SyntheticGraphOptions = Object.freeze({
  seed: 1,
  skillCount: 350,
  clusterCount: 110,
  targetMaxDepth: 9,
  prerequisiteCountWeights: Object.freeze([0.3, 0.45, 0.2, 0.05]) as unknown as readonly [number, number, number, number],
  essentialShare: 0.78,
  highConfidenceShare: 0.65,
  edgeWeights: Object.freeze([0.6, 0.7, 0.8, 0.9, 1]),
  itemsPerSkill: Object.freeze({ min: 3, max: 5 }),
  skillsWithoutItemsShare: 0.05,
  gatewayShare: 0.08,
});

export const syntheticRouteId = "synthetic-diploma-to-be";

/** A skill before it has edges: what a graph's skeleton holds. */
export type SkeletonSkill = {
  skillId: string;
  name: string;
  grade: number;
  strand: string;
  clusterId: string;
};

/** A skill with its drawn prerequisites. */
export type DraftSkill = SkeletonSkill & {
  indexInCluster: number;
  depth: number;
  /** Skills drawn so far that require this one. */
  dependentCount: number;
  prerequisites: { skillId: string; strength: PrerequisiteStrength; conf: number; weight: number }[];
};

/** What may stand on what, beyond a strand's own skills. */
export type StrandFeeds = (dependentStrand: string, prerequisiteStrand: string) => boolean;

type SyntheticStrand = "FND" | "ALG" | "GEO" | "TRG" | "CAL" | "ENG";

const syntheticStrandNames: Readonly<Record<SyntheticStrand, string>> = {
  FND: "foundations",
  ALG: "algebra",
  GEO: "geometry",
  TRG: "trigonometry",
  CAL: "calculus",
  ENG: "engineering",
};

/** Relative number of skills per grade: the v1 route is heaviest in classes 11–12 and first-year BE. */
const skillWeightByGrade: ReadonlyMap<number, number> = new Map([
  [6, 18],
  [7, 22],
  [8, 34],
  [9, 40],
  [10, 44],
  [11, 52],
  [12, 52],
  [13, 50],
  [14, 38],
]);

/** Which strands have clusters in each grade, and how many. */
const strandWeightsByGrade: ReadonlyMap<number, Partial<Record<SyntheticStrand, number>>> = new Map([
  [6, { FND: 0.5, ALG: 0.2, GEO: 0.3 }],
  [7, { FND: 0.45, ALG: 0.3, GEO: 0.25 }],
  [8, { FND: 0.3, ALG: 0.4, GEO: 0.3 }],
  [9, { FND: 0.1, ALG: 0.4, GEO: 0.3, TRG: 0.2 }],
  [10, { ALG: 0.4, GEO: 0.3, TRG: 0.3 }],
  [11, { ALG: 0.35, GEO: 0.25, TRG: 0.2, CAL: 0.2 }],
  [12, { ALG: 0.3, GEO: 0.15, TRG: 0.1, CAL: 0.45 }],
  [13, { ALG: 0.25, CAL: 0.4, ENG: 0.35 }],
  [14, { ALG: 0.2, CAL: 0.3, ENG: 0.5 }],
]);

/** Strands a synthetic strand's skills may require, besides its own. */
const syntheticFeederStrands: Readonly<Record<string, readonly string[]>> = {
  foundations: [],
  algebra: ["foundations"],
  geometry: ["foundations", "algebra"],
  trigonometry: ["algebra", "geometry"],
  calculus: ["algebra", "trigonometry", "foundations"],
  engineering: ["algebra", "calculus", "trigonometry"],
};

export const syntheticStrandFeeds: StrandFeeds = (dependentStrand, prerequisiteStrand) =>
  syntheticFeederStrands[dependentStrand]?.includes(prerequisiteStrand) ?? false;

/** How likely the diploma (origin) taught a synthetic skill at core depth, by grade band and strand. */
export function syntheticOriginTaughtChance(grade: number, strand: string): number {
  if (grade <= 8) return 0.1;
  if (grade <= 10) return 0.45;
  if (grade <= 12) return ({ trigonometry: 0.6, algebra: 0.4, calculus: 0.35, geometry: 0.25, foundations: 0.3 } as Record<string, number>)[strand] ?? 0.1;
  return 0;
}

const itemKindWeights: readonly (readonly [ItemKind, number])[] = [
  ["numeric", 0.35],
  ["expression", 0.25],
  ["mcq", 0.25],
  ["solutions", 0.06],
  ["interval", 0.03],
  ["matrix", 0.03],
  ["worked", 0.03],
];

/** A synthetic world: graph, route and items. */
export function generateSyntheticWorld(overrides: Partial<SyntheticGraphOptions> = {}): SimulationWorld & { data: LearnerGraphData } {
  const options: SyntheticGraphOptions = { ...defaultSyntheticGraphOptions, ...overrides };
  const random = namedRandom("synthetic-graph", options.seed);
  const skills = drawSyntheticEdges(syntheticSkeleton(options, random), options, random, syntheticStrandFeeds);
  const gatewaySkillIds = mostDependedOnSkills(skills, options.gatewayShare);
  const coverage = drawSyntheticRouteCoverage(skills, random, syntheticOriginTaughtChance);
  const data: LearnerGraphData = {
    graphVersion: `synthetic:${options.seed}:${options.skillCount}:${options.clusterCount}`,
    skills: skills.map((skill) => ({
      skillId: skill.skillId,
      name: skill.name,
      grade: skill.grade,
      gateway: gatewaySkillIds.has(skill.skillId),
      strand: skill.strand,
      cluster: skill.clusterId,
    })),
    requires: requiresOf(skills),
    routes: [{ routeId: syntheticRouteId, goalSkillIds: goalSkillIdsOf(coverage), coverage, track: "diploma-to-engineering" }],
  };
  const items = drawSyntheticItems(skills, options, random, (skill) => skill.grade >= 11 && (skill.strand === "algebra" || skill.strand === "engineering"));
  return {
    name: `synthetic graph ${options.seed}`,
    source: "synthetic",
    graph: createLearnerGraphView(data),
    itemBank: createPlacementItemBank(items),
    routeId: syntheticRouteId,
    track: "diploma-to-engineering",
    data,
  };
}

/** Clusters per grade and strand, and skills per cluster, ordered by grade (so prerequisites can only come earlier). */
function syntheticSkeleton(options: SyntheticGraphOptions, random: RandomSource): SkeletonSkill[] {
  const totalWeight = [...skillWeightByGrade.values()].reduce((sum, weight) => sum + weight, 0);
  const skeleton: SkeletonSkill[] = [];
  for (const [grade, gradeWeight] of skillWeightByGrade) {
    const skillsAtGrade = Math.max(1, Math.round((options.skillCount * gradeWeight) / totalWeight));
    const clustersAtGrade = Math.max(1, Math.min(skillsAtGrade, Math.round((options.clusterCount * gradeWeight) / totalWeight)));
    const clusterStrands = apportion(strandWeightsByGrade.get(grade)!, clustersAtGrade);
    const sizes = clusterSizes(skillsAtGrade, clustersAtGrade, random);
    clusterStrands.forEach((strand, clusterIndex) => {
      const clusterLabel = `C${String(clusterIndex + 1).padStart(2, "0")}`;
      const clusterId = `${strand}.G${String(grade).padStart(2, "0")}.${clusterLabel}`;
      for (let index = 0; index < sizes[clusterIndex]; index += 1) {
        skeleton.push({
          skillId: `${clusterId}.S${index + 1}`,
          name: `${syntheticStrandNames[strand]} ${grade}, ${clusterLabel} skill ${index + 1}`,
          grade,
          strand: syntheticStrandNames[strand],
          clusterId,
        });
      }
    });
  }
  return skeleton;
}

/**
 * Prerequisites for every skill of a skeleton, then the build's transitive
 * reduction. The skeleton is visited by grade (then cluster, then its own
 * order), and a skill's prerequisites are drawn only from skills already
 * visited, so the result has no cycles.
 */
export function drawSyntheticEdges(skeleton: readonly SkeletonSkill[], options: SyntheticGraphOptions, random: RandomSource, feeds: StrandFeeds): DraftSkill[] {
  const ordered = [...skeleton].sort((first, second) => first.grade - second.grade);
  const drafted: DraftSkill[] = [];
  const draftedById = new Map<string, DraftSkill>();
  const clusterSize = new Map<string, number>();
  for (const skill of ordered) {
    const indexInCluster = clusterSize.get(skill.clusterId) ?? 0;
    clusterSize.set(skill.clusterId, indexInCluster + 1);
    const draft: DraftSkill = { ...skill, indexInCluster, depth: 1, dependentCount: 0, prerequisites: [] };
    draft.prerequisites = choosePrerequisites(draft, drafted, options, random, feeds);
    for (const edge of draft.prerequisites) {
      const prerequisite = draftedById.get(edge.skillId)!;
      prerequisite.dependentCount += 1;
      draft.depth = Math.max(draft.depth, prerequisite.depth + 1);
    }
    drafted.push(draft);
    draftedById.set(draft.skillId, draft);
  }
  removeRedundantEdges(drafted);
  return drafted;
}

/** The diploma's coverage (origin) and first-year BE's (destination, grades 13–14). */
export function drawSyntheticRouteCoverage(
  skills: readonly Pick<SkeletonSkill, "skillId" | "grade" | "strand">[],
  random: RandomSource,
  originTaughtChance: (grade: number, strand: string) => number,
): Record<string, { origin?: CoverageDepth; destination?: CoverageDepth }> {
  const coverage: Record<string, { origin?: CoverageDepth; destination?: CoverageDepth }> = {};
  for (const skill of skills) {
    const entry: { origin?: CoverageDepth; destination?: CoverageDepth } = {};
    const roll = random();
    const taught = originTaughtChance(skill.grade, skill.strand);
    if (roll < taught) entry.origin = "core";
    else if (roll < taught + (skill.grade >= 9 ? 0.12 : 0.03)) entry.origin = "intro";
    if (skill.grade >= 13) entry.destination = random() < 0.85 ? "core" : "extended";
    if (entry.origin || entry.destination) coverage[skill.skillId] = entry;
  }
  return coverage;
}

/** The route's goals: what the destination covers at core or extended depth (graphAdapter.ts's rule). */
export function goalSkillIdsOf(coverage: Readonly<Record<string, { destination?: CoverageDepth }>>): string[] {
  return Object.entries(coverage)
    .filter(([, entry]) => entry.destination === "core" || entry.destination === "extended")
    .map(([skillId]) => skillId)
    .sort();
}

/** 3–5 items per skill in the graph's mix of kinds; a few skills get none. */
export function drawSyntheticItems(
  skills: readonly Pick<SkeletonSkill, "skillId" | "grade" | "strand">[],
  options: Pick<SyntheticGraphOptions, "itemsPerSkill" | "skillsWithoutItemsShare">,
  random: RandomSource,
  allowsMatrices: (skill: Pick<SkeletonSkill, "grade" | "strand">) => boolean,
): PlacementItem[] {
  const items: PlacementItem[] = [];
  for (const skill of skills) {
    if (random() < options.skillsWithoutItemsShare) continue;
    const count = options.itemsPerSkill.min + Math.floor(random() * (options.itemsPerSkill.max - options.itemsPerSkill.min + 1));
    for (let number = 1; number <= count; number += 1) {
      let itemKind = itemKindWeights[weightedIndex(random, itemKindWeights.map(([, weight]) => weight))][0];
      // Matrices only where there are matrices.
      if (itemKind === "matrix" && !allowsMatrices(skill)) itemKind = "numeric";
      items.push({ itemId: `${skill.skillId}#${number}`, skillId: skill.skillId, itemKind });
    }
  }
  return items;
}

export function requiresOf(skills: readonly DraftSkill[]): LearnerGraphData["requires"] {
  return skills.flatMap((skill) =>
    skill.prerequisites.map((edge) => ({
      skillId: skill.skillId,
      prerequisiteSkillId: edge.skillId,
      conf: edge.conf,
      weight: edge.weight,
      strength: edge.strength,
    })),
  );
}

/** Whole numbers per strand proportional to the weights (largest remainder), in strand order. */
function apportion(weights: Partial<Record<SyntheticStrand, number>>, total: number): SyntheticStrand[] {
  const entries = Object.entries(weights) as [SyntheticStrand, number][];
  const sum = entries.reduce((accumulated, [, weight]) => accumulated + weight, 0);
  const counts = entries.map(([strand, weight]) => {
    const exact = (total * weight) / sum;
    return { strand, count: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = total - counts.reduce((accumulated, entry) => accumulated + entry.count, 0);
  for (const entry of [...counts].sort((first, second) => second.remainder - first.remainder)) {
    if (left === 0) break;
    entry.count += 1;
    left -= 1;
  }
  return counts.flatMap((entry) => Array.from({ length: entry.count }, () => entry.strand));
}

/** `skills` split into `clusters` sizes of 1 or more that vary (2–5 mostly). */
function clusterSizes(skills: number, clusters: number, random: RandomSource): number[] {
  const sizes = Array.from({ length: clusters }, (_, index) => Math.floor(skills / clusters) + (index < skills % clusters ? 1 : 0));
  for (let move = 0; move < clusters; move += 1) {
    const from = Math.floor(random() * clusters);
    const to = Math.floor(random() * clusters);
    if (from !== to && sizes[from] > 2) {
      sizes[from] -= 1;
      sizes[to] += 1;
    }
  }
  return sizes;
}

/** The deepest a skill of this grade may sit, so the longest chain lands near the target. */
function depthCap(grade: number, targetMaxDepth: number): number {
  return Math.max(1, 2 + Math.round(((grade - 6) * (targetMaxDepth - 2)) / 8));
}

function choosePrerequisites(
  skill: DraftSkill,
  earlier: readonly DraftSkill[],
  options: SyntheticGraphOptions,
  random: RandomSource,
  feeds: StrandFeeds,
): DraftSkill["prerequisites"] {
  const lowestGrade = earlier[0]?.grade ?? skill.grade;
  const isRootCandidate = skill.indexInCluster === 0 && (skill.grade <= lowestGrade || (skill.grade === lowestGrade + 1 && random() < 0.3));
  if (isRootCandidate || earlier.length === 0) return [];
  const wanted = 1 + weightedIndex(random, options.prerequisiteCountWeights);
  const deepestAllowed = depthCap(skill.grade, options.targetMaxDepth) - 1;
  const chosen: DraftSkill[] = [];
  const strengths = new Map<string, PrerequisiteStrength>();

  if (skill.indexInCluster > 0 && random() < 0.8) {
    const sameCluster = earlier.filter((other) => other.clusterId === skill.clusterId);
    const target = random() < 0.5 ? sameCluster[0] : sameCluster.at(-1)!;
    if (target.depth <= deepestAllowed) {
      chosen.push(target);
      strengths.set(target.skillId, random() < 0.9 ? "essential" : "helpful");
    }
  }

  // Recent grades first; a skill nothing needs yet is favoured, because the v1
  // graph is built for its route, so nearly every skill leads to a goal.
  const weightFor = (other: DraftSkill): number => {
    const gap = skill.grade - other.grade;
    if (gap < 0 || other.clusterId === skill.clusterId) return 0;
    const byGap = gap === 0 ? 0.3 : gap === 1 ? 1 : gap === 2 ? 0.4 : 0.1;
    return other.dependentCount === 0 ? byGap * 4 : byGap;
  };
  for (let attempt = 0; chosen.length < wanted && attempt < 8; attempt += 1) {
    const sameStrand = random() < 0.65;
    const pool = earlier.filter(
      (other) =>
        !chosen.includes(other) &&
        other.depth <= deepestAllowed &&
        (sameStrand ? other.strand === skill.strand : other.strand !== skill.strand && feeds(skill.strand, other.strand)),
    );
    const weights = pool.map(weightFor);
    if (!weights.some((weight) => weight > 0)) continue;
    const target = pool[weightedIndex(random, weights)];
    chosen.push(target);
    strengths.set(target.skillId, random() < options.essentialShare ? "essential" : "helpful");
  }
  // A skill that isn't a root always stands on something below it.
  if (chosen.length === 0) {
    const fallback = earlier.filter((other) => other.clusterId !== skill.clusterId || other.grade < skill.grade);
    const shallow = fallback.filter((other) => other.depth <= deepestAllowed);
    const pool = shallow.length > 0 ? shallow : fallback.length > 0 ? fallback : [...earlier];
    const target = pool[Math.floor(random() * pool.length)];
    chosen.push(target);
    strengths.set(target.skillId, "essential");
  }
  return chosen.map((target) => ({
    skillId: target.skillId,
    strength: strengths.get(target.skillId)!,
    conf: random() < options.highConfidenceShare ? 0.9 : 0.5,
    weight: options.edgeWeights[Math.floor(random() * options.edgeWeights.length)],
  }));
}

/** Drops an edge B → A when A is already an ancestor of another of B's prerequisites (the graph build's transitive reduction). */
function removeRedundantEdges(skills: DraftSkill[]): void {
  const ancestorsById = new Map<string, Set<string>>();
  for (const skill of skills) {
    const prerequisiteIds = skill.prerequisites.map((edge) => edge.skillId);
    const ancestorsOfOthers = (excluded: string) => {
      const reached = new Set<string>();
      for (const prerequisiteId of prerequisiteIds) {
        if (prerequisiteId === excluded) continue;
        for (const ancestor of ancestorsById.get(prerequisiteId)!) reached.add(ancestor);
      }
      return reached;
    };
    skill.prerequisites = skill.prerequisites.filter((edge) => !ancestorsOfOthers(edge.skillId).has(edge.skillId));
    const ancestors = new Set<string>();
    for (const edge of skill.prerequisites) {
      ancestors.add(edge.skillId);
      for (const ancestor of ancestorsById.get(edge.skillId)!) ancestors.add(ancestor);
    }
    ancestorsById.set(skill.skillId, ancestors);
  }
}

/** The skills with the most descendants (any edge), the top `share` of them. */
export function mostDependedOnSkills(skills: readonly DraftSkill[], share: number): Set<string> {
  const dependentsById = new Map<string, string[]>();
  for (const skill of skills) {
    for (const edge of skill.prerequisites) {
      const list = dependentsById.get(edge.skillId);
      if (list) list.push(skill.skillId);
      else dependentsById.set(edge.skillId, [skill.skillId]);
    }
  }
  const descendantCount = new Map<string, number>();
  for (const skill of skills) {
    const reached = new Set<string>();
    const pending = [...(dependentsById.get(skill.skillId) ?? [])];
    while (pending.length > 0) {
      const next = pending.pop()!;
      if (reached.has(next)) continue;
      reached.add(next);
      pending.push(...(dependentsById.get(next) ?? []));
    }
    descendantCount.set(skill.skillId, reached.size);
  }
  const ranked = [...skills].sort(
    (first, second) => descendantCount.get(second.skillId)! - descendantCount.get(first.skillId)! || (first.skillId < second.skillId ? -1 : 1),
  );
  return new Set(ranked.slice(0, Math.round(skills.length * share)).map((skill) => skill.skillId));
}
