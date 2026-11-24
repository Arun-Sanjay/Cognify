// The figures behind docs/graph/graph-v1-statistics.md (the course report's numbers on the knowledge
// graph), computed with the pipeline's own loader and validator so they match graph:check and the
// app. graphCli stats writes the report (statisticsReport.ts); this module only counts.
//
// Two inputs aren't in the graph itself, because they record events rather than the graph:
// - the pass c ballot (docs/graph/data/pass-c-ballot.json): which disputed edges the blind third pass
//   was asked about. Its yes votes are graph/src/edges-pass-c/; a no vote is a ballot edge with no
//   pass c proposal. Edges added after pass c were never on the ballot.
// - the gold sample (docs/graph/data/gold-v1.json, goldSample.ts).
//
// Ported from the Phase 2B integrator's stats.mjs.

import path from "node:path";
import type { CompiledGraphContent } from "./compileGraph.js";
import type { GraphCheckResult } from "./graphPipeline.js";
import { skillFileNames, type Edge, type EdgeStrength } from "./types.js";

export interface PassCBallotEdge {
  skill: string;
  requires: string;
  /** The one pass that proposed it before pass c: ["a"] or ["b"]. */
  passes: string[];
  strength: EdgeStrength;
  /** The skill file of the dependent skill. */
  dependentFile: string;
  /** Which of the two candidate sets (one per judge) it was in. */
  set: number;
}

/** The calls one pass c judge named as debatable in their notes, with their vote. */
export interface PassCFlags {
  judge: number;
  /** What the calls have in common, in our words. */
  note?: string;
  calls: Array<{ skill: string; requires: string; vote: "yes" | "no" }>;
}

export interface PassCBallot {
  /** The candidate sets: which dependent files each judge saw. */
  sets: Array<{ set: number; files: string[] }>;
  disputed: PassCBallotEdge[];
  /** The judges' "debatable" calls; the first group is the one the report leads with. */
  flagged: PassCFlags[];
}

export interface StatisticsInput {
  result: Pick<GraphCheckResult, "source" | "validation" | "verifications" | "problems">;
  /** The compiled graph the report describes (graph/build/graph.json, or the same compiled in memory). */
  content: CompiledGraphContent;
  contentHash: string;
  ballot: PassCBallot;
}

type Counts = Record<string, number>;

export const count = <T>(list: readonly T[], key: (value: T) => string): Counts => {
  const result: Counts = {};
  for (const value of list) result[key(value)] = (result[key(value)] ?? 0) + 1;
  return result;
};
export const sortCounts = (counts: Counts): Counts => Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
export const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((1000 * part) / whole) / 10);
export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
};
export const mean = (values: readonly number[]) => Math.round((100 * values.reduce((a, b) => a + b, 0)) / values.length) / 100;
const round3 = (value: number) => Math.round(1000 * value) / 1000;
/** part / whole, or 0 when there is nothing to divide (a small graph with no agreed edges). */
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

export const gradeBands = ["5-8", "9-10", "11-12", "13-14 (BE)"] as const;
export type GradeBand = (typeof gradeBands)[number];
export const gradeBand = (grade: number): GradeBand => (grade <= 8 ? "5-8" : grade <= 10 ? "9-10" : grade <= 12 ? "11-12" : "13-14 (BE)");

const edgeKey = (edge: { skill: string; requires: string }) => `${edge.skill}|${edge.requires}`;
const passSet = (edge: { passes: readonly string[] }) => edge.passes.join("");

export function computeGraphStatistics(input: StatisticsInput) {
  const { source, validation } = input.result;
  const { content, ballot } = input;
  const skills = new Map(source.skills.map((skill) => [skill.id, skill]));
  const strandOfCluster = new Map(source.clusters.map((cluster) => [cluster.id, cluster.strand]));
  const fileOfSkill = (id: string) => path.basename(skills.get(id)!.location.file, ".yaml");

  // ── skills ──
  const clusterSizes = source.clusters.map((cluster) => source.skills.filter((skill) => skill.cluster === cluster.id).length);
  const skillStats = {
    total: source.skills.length,
    stubs: source.skills.filter((skill) => skill.isStub).length,
    clusters: source.clusters.length,
    strands: source.strands.length,
    byFile: count(source.skills, (skill) => fileOfSkill(skill.id)),
    byBand: count(source.skills, (skill) => gradeBand(skill.grade)),
    byKind: count(source.skills, (skill) => skill.kind),
    gateway: source.skills.filter((skill) => skill.gateway).length,
    diplomaOnly: source.skills.filter((skill) => skill.tags.includes("diploma-only")).length,
    foundationRootTagged: source.skills.filter((skill) => skill.tags.includes("foundation-root")).length,
    misconceptions: source.skills.reduce((total, skill) => total + skill.misconceptions.length, 0),
    byStrand: count(source.skills, (skill) => strandOfCluster.get(skill.cluster) ?? "?"),
    clusterSize: { min: Math.min(...clusterSizes), median: median(clusterSizes), mean: mean(clusterSizes), max: Math.max(...clusterSizes) },
  };

  // ── items ──
  const items = source.items;
  const innerType = (item: (typeof items)[number]) => (item.verify.type === "mcq" ? item.verify.check.type : "");
  const manual = items.filter((item) => item.verify.type === "manual");
  const checkedPerSkill = source.skills.map((skill) => items.filter((item) => item.skill === skill.id && item.verify.type !== "manual").length);
  const formOf = (item: (typeof items)[number]): unknown => {
    const verify = item.verify as { form?: unknown; check?: { form?: unknown } };
    return verify.form ?? verify.check?.form;
  };
  const itemStats = {
    total: items.length,
    byKind: sortCounts(count(items, (item) => item.kind)),
    byVerifyType: sortCounts(count(items, (item) => item.verify.type)),
    mcqCheckTypes: sortCounts(count(items.filter((item) => item.verify.type === "mcq"), innerType)),
    manual: manual.length,
    manualShare: percent(manual.length, items.length),
    manualByFile: count(manual, (item) => path.basename(item.location.file, ".yaml")),
    manualReasons: sortCounts(count(manual, (item) => (item.verify.type === "manual" ? (item.verify.reason ?? "unstated") : ""))),
    itemsByFile: count(items, (item) => path.basename(item.location.file, ".yaml")),
    byDifficulty: count(items, (item) => String(item.difficulty)),
    checkedPerSkill: { min: Math.min(...checkedPerSkill), median: median(checkedPerSkill), mean: mean(checkedPerSkill), max: Math.max(...checkedPerSkill) },
    complexForm: items.filter((item) => Boolean(formOf(item))).length,
  };

  // ── edges: passes, agreement, conf, strength ──
  const merged = validation.mergedEdges;
  const reduced = validation.reducedEdges;
  const proposals = source.edgeProposals;
  const agreement = (edges: readonly Edge[]) => {
    const has = (edge: Edge, pass: string) => edge.passes.includes(pass);
    const both = edges.filter((edge) => has(edge, "a") && has(edge, "b")).length;
    const aOnly = edges.filter((edge) => has(edge, "a") && !has(edge, "b")).length;
    const bOnly = edges.filter((edge) => !has(edge, "a") && has(edge, "b")).length;
    const either = both + aOnly + bOnly;
    return {
      both,
      aOnly,
      bOnly,
      either,
      jaccard: round3(ratio(both, either)),
      dice: round3(ratio(2 * both, 2 * both + aOnly + bOnly)),
      aConfirmedByB: percent(both, both + aOnly),
      bConfirmedByA: percent(both, both + bOnly),
    };
  };
  const edgeStats = {
    merged: merged.length,
    reduced: reduced.length,
    redundantDropped: validation.redundantEdges.length,
    redundantByPassSet: count(validation.redundantEdges, (redundant) => passSet(redundant.edge)),
    byPassSet: sortCounts(count(reduced, passSet)),
    byPassSetBeforeReduction: sortCounts(count(merged, passSet)),
    byConf: count(reduced, (edge) => String(edge.conf)),
    byStrength: count(reduced, (edge) => edge.strength),
    byStrengthConf: count(reduced, (edge) => `${edge.strength} @ ${edge.conf}`),
    byStrengthPassSet: count(reduced, (edge) => `${edge.strength} ${passSet(edge)}`),
    weight: { mean: mean(reduced.map((edge) => edge.weight)), median: median(reduced.map((edge) => edge.weight)) },
    relatesTo: content.relatesTo.length,
    proposalsByPass: count(proposals, (proposal) => proposal.pass),
    proposalStrengthByPass: count(proposals, (proposal) => `${proposal.pass} ${proposal.strength}`),
  };
  const agreementAB = { beforeReduction: agreement(merged), afterReduction: agreement(reduced) };

  // Strength agreement between a and b where both proposed the edge, with Cohen's kappa.
  const bothAB = reduced.filter((edge) => edge.passes.includes("a") && edge.passes.includes("b"));
  const strengthOf = (edge: Edge, pass: string) => edge.proposals.find((proposal) => proposal.pass === pass)!.strength;
  const strengthAB = { bothEssential: 0, bothHelpful: 0, mixed: 0, n: 0, observed: 0, kappa: 0, aEssential: 0, bEssential: 0 };
  for (const edge of bothAB) {
    const a = strengthOf(edge, "a");
    const b = strengthOf(edge, "b");
    if (a === b) strengthAB[a === "essential" ? "bothEssential" : "bothHelpful"] += 1;
    else strengthAB.mixed += 1;
    if (a === "essential") strengthAB.aEssential += 1;
    if (b === "essential") strengthAB.bEssential += 1;
  }
  {
    const n = bothAB.length;
    const observed = ratio(strengthAB.bothEssential + strengthAB.bothHelpful, n);
    const expected = ratio(strengthAB.aEssential, n) * ratio(strengthAB.bEssential, n) + (1 - ratio(strengthAB.aEssential, n)) * (1 - ratio(strengthAB.bEssential, n));
    strengthAB.n = n;
    strengthAB.observed = round3(observed);
    // κ is undefined when chance agreement is certain (every edge the same strength in both passes): report 1 if they agree, else 0.
    strengthAB.kappa = n === 0 ? 0 : expected === 1 ? (observed === 1 ? 1 : 0) : round3((observed - expected) / (1 - expected));
  }

  // ── pass c ──
  const passCProposals = proposals.filter((proposal) => proposal.pass === "c");
  const passCKeys = new Set(passCProposals.map(edgeKey));
  const yesBy = (filter: (edge: PassCBallotEdge) => boolean) => {
    const list = ballot.disputed.filter(filter);
    const yes = list.filter((edge) => passCKeys.has(edgeKey(edge))).length;
    return { n: list.length, yes, no: list.length - yes, yesRate: percent(yes, list.length) };
  };
  const ballotByKey = new Map(ballot.disputed.map((edge) => [edgeKey(edge), edge]));
  const passC = {
    overall: yesBy(() => true),
    bySet: Object.fromEntries(ballot.sets.map(({ set }) => [String(set), yesBy((edge) => edge.set === set)])),
    byFile: Object.fromEntries(skillFileNames.map((file) => [file, yesBy((edge) => edge.dependentFile === file)])),
    sidedWithA: yesBy((edge) => edge.passes.join("") === "a"),
    sidedWithB: yesBy((edge) => edge.passes.join("") === "b"),
    onEssential: yesBy((edge) => edge.strength === "essential"),
    onHelpful: yesBy((edge) => edge.strength === "helpful"),
    /** Pass c essential votes on edges the proposing pass called helpful: the only way pass c can change a strength. */
    raised: passCProposals.filter((proposal) => proposal.strength === "essential" && ballotByKey.get(edgeKey(proposal))?.strength === "helpful").map(edgeKey),
  };
  const essentialProposalsPerSkill = new Map<string, number>();
  for (const edge of merged) if (edge.strength === "essential") essentialProposalsPerSkill.set(edge.skill, (essentialProposalsPerSkill.get(edge.skill) ?? 0) + 1);

  // ── structure: prerequisites per skill, dependents, depth ──
  const prerequisites = new Map(source.skills.map((skill) => [skill.id, [] as string[]]));
  const dependents = new Map(source.skills.map((skill) => [skill.id, [] as string[]]));
  for (const edge of reduced) {
    prerequisites.get(edge.skill)!.push(edge.requires);
    dependents.get(edge.requires)!.push(edge.skill);
  }
  const inDegree = source.skills.map((skill) => prerequisites.get(skill.id)!.length);
  const outDegree = source.skills.map((skill) => dependents.get(skill.id)!.length);
  const maxInDegree = Math.max(...inDegree);
  const maxOutDegree = Math.max(...outDegree);
  const essentialPerSkill = source.skills.map((skill) => reduced.filter((edge) => edge.skill === skill.id && edge.strength === "essential").length);
  const depthMemo = new Map<string, number>();
  const depth = (id: string): number => {
    const known = depthMemo.get(id);
    if (known !== undefined) return known;
    const below = prerequisites.get(id)!;
    const value = below.length === 0 ? 0 : 1 + Math.max(...below.map(depth));
    depthMemo.set(id, value);
    return value;
  };
  const depths = source.skills.map((skill) => depth(skill.id));
  const maxDepth = Math.max(...depths);
  const deepest = source.skills.filter((skill) => depth(skill.id) === maxDepth).map((skill) => skill.id);
  const chain = (id: string) => {
    const result = [id];
    let current = id;
    while (prerequisites.get(current)!.length > 0) {
      current = prerequisites.get(current)!.reduce((best, candidate) => (depth(candidate) > depth(best) ? candidate : best));
      result.push(current);
    }
    return result;
  };
  const closure = (id: string, next: Map<string, string[]>) => {
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length > 0) for (const other of next.get(pending.pop()!)!) if (!seen.has(other)) (seen.add(other), pending.push(other));
    return seen;
  };
  const ancestorCounts = source.skills.map((skill) => closure(skill.id, prerequisites).size);
  const inBand = (band: GradeBand) => source.skills.filter((skill) => gradeBand(skill.grade) === band).map((skill) => depth(skill.id));
  const structure = {
    prerequisitesPerSkill: {
      dist: count(inDegree, String),
      mean: mean(inDegree),
      median: median(inDegree),
      max: maxInDegree,
      maxSkills: source.skills.filter((skill) => prerequisites.get(skill.id)!.length === maxInDegree).map((skill) => skill.id),
    },
    essentialPerSkill: { dist: count(essentialPerSkill, String), mean: mean(essentialPerSkill), max: Math.max(...essentialPerSkill) },
    /** Essential proposals per skill before the reduction (merged edges). */
    essentialProposalsMax: Math.max(0, ...essentialProposalsPerSkill.values()),
    essentialProposalsAtMax: [...essentialProposalsPerSkill.entries()].filter(([, value]) => value === Math.max(0, ...essentialProposalsPerSkill.values())).map(([id]) => id),
    dependentsPerSkill: {
      dist: count(outDegree, String),
      mean: mean(outDegree),
      median: median(outDegree),
      max: maxOutDegree,
      maxSkills: source.skills.filter((skill) => dependents.get(skill.id)!.length === maxOutDegree).map((skill) => skill.id),
    },
    depth: {
      max: maxDepth,
      deepest,
      longestChain: chain(deepest[0]),
      meanByBand: Object.fromEntries(gradeBands.map((band) => [band, inBand(band).length > 0 ? mean(inBand(band)) : 0])),
      maxByBand: Object.fromEntries(gradeBands.map((band) => [band, inBand(band).length > 0 ? Math.max(...inBand(band)) : 0])),
      ancestors: { mean: mean(ancestorCounts), median: median(ancestorCounts), max: Math.max(...ancestorCounts) },
    },
  };

  // ── roots and reaching the foundations ──
  const roots = source.skills.filter((skill) => prerequisites.get(skill.id)!.length === 0);
  const isFoundation = (id: string) => skills.get(id)!.grade <= 8 || skills.get(id)!.tags.includes("foundation-root");
  const reachesFoundations = (id: string) => {
    const below = [...closure(id, prerequisites), id];
    const rootsBelow = below.filter((other) => prerequisites.get(other)!.length === 0);
    return rootsBelow.length > 0 && rootsBelow.every(isFoundation);
  };
  const rootStats = {
    count: roots.length,
    ids: roots.map((skill) => skill.id),
    taggedFoundationRoot: roots.filter((skill) => skill.tags.includes("foundation-root")).length,
    /** Tagged foundation-root, but with prerequisites of its own. */
    taggedWithPrerequisites: source.skills.filter((skill) => skill.tags.includes("foundation-root") && prerequisites.get(skill.id)!.length > 0).map((skill) => skill.id),
    aboveClass8: roots.filter((skill) => skill.grade > 8).map((skill) => skill.id),
  };
  const reachability = { ok: source.skills.filter((skill) => reachesFoundations(skill.id)).length, failing: source.skills.filter((skill) => !reachesFoundations(skill.id)).map((skill) => skill.id) };

  // ── routes ──
  const scopeText = (scope: { framework: string; from?: number; to?: number }) =>
    scope.from === undefined ? scope.framework : `${scope.framework}@${scope.from}${scope.to !== scope.from ? `-${scope.to}` : ""}`;
  const routes = content.routes.map((route) => {
    const goals = new Set(route.destinationSkills);
    const priors = route.priors;
    const goalPriors = priors.filter((prior) => goals.has(prior.skill));
    const ancestorPriors = priors.filter((prior) => !goals.has(prior.skill));
    const byPrior = (list: typeof priors) => count(list, (prior) => String(prior.prior));
    return {
      id: route.id,
      track: route.track,
      name: route.name,
      destinationFrameworks: route.destination,
      origin: (route.originScopes ?? route.origin.map((framework) => ({ framework }))).map(scopeText),
      destination: (route.destinationScopes ?? route.destination.map((framework) => ({ framework }))).map(scopeText),
      goals: goals.size,
      ancestorsInScope: ancestorPriors.length,
      scope: priors.length,
      priorsAll: byPrior(priors),
      priorsGoals: byPrior(goalPriors),
      priorsAncestors: byPrior(ancestorPriors),
      goalsReachFoundations: route.destinationSkills.filter(reachesFoundations).length,
      gapsByStrand: sortCounts(count(priors.filter((prior) => prior.prior === 0.3), (prior) => (skills.get(prior.skill) ? strandOfCluster.get(skills.get(prior.skill)!.cluster) ?? "?" : "?"))),
    };
  });
  const allGoals = new Set(content.routes.flatMap((route) => route.destinationSkills));
  const inAnyScope = new Set(content.routes.flatMap((route) => route.priors.map((prior) => prior.skill)));

  // ── where the edges run ──
  const gradeOf = (id: string) => skills.get(id)!.grade;
  const strandOf = (id: string) => strandOfCluster.get(skills.get(id)!.cluster);
  const strengthSplit = reduced.filter((edge) => edge.passes.length >= 2 && new Set(edge.proposals.map((proposal) => proposal.strength)).size > 1);
  const uncertain = {
    strengthSplit: strengthSplit.length,
    strengthSplitByPassSet: count(strengthSplit, passSet),
    laterGrade: reduced.filter((edge) => gradeOf(edge.requires) > gradeOf(edge.skill)).length,
    crossStrandEdges: reduced.filter((edge) => strandOf(edge.requires) !== strandOf(edge.skill)).length,
    crossFileEdges: reduced.filter((edge) => fileOfSkill(edge.requires) !== fileOfSkill(edge.skill)).length,
  };
  const gradeGap = count(reduced, (edge) => String(Math.min(gradeOf(edge.skill) - gradeOf(edge.requires), 5)));

  return {
    skills: skillStats,
    items: itemStats,
    edges: edgeStats,
    agreementAB,
    strengthAgreementAB: strengthAB,
    passC,
    structure,
    roots: rootStats,
    reachability,
    routes,
    goalsUnion: { n: allGoals.size, reachOk: [...allGoals].filter(reachesFoundations).length },
    skillsInNoRoute: source.skills.filter((skill) => !inAnyScope.has(skill.id)).map((skill) => skill.id),
    uncertain,
    gradeGap,
    cycles: validation.cycles.length,
  };
}

export type GraphStatistics = ReturnType<typeof computeGraphStatistics>;

/** Reads docs/graph/data/pass-c-ballot.json. Throws with a reason when it isn't one. */
export function parsePassCBallot(text: string, file: string): PassCBallot {
  const data = JSON.parse(text) as Partial<PassCBallot>;
  if (!Array.isArray(data.disputed) || !Array.isArray(data.sets)) throw new Error(`${file} isn't a pass c ballot (it needs sets and disputed)`);
  for (const [index, edge] of data.disputed.entries()) {
    if (typeof edge?.skill !== "string" || typeof edge.requires !== "string" || !Array.isArray(edge.passes) || (edge.strength !== "essential" && edge.strength !== "helpful") || typeof edge.set !== "number") {
      throw new Error(`${file}: disputed[${index}] needs skill, requires, passes, strength and set`);
    }
  }
  return { sets: data.sets, disputed: data.disputed, flagged: data.flagged ?? [] };
}
