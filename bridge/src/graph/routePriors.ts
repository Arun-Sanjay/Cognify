// Route priors (plan §4.3 and §6.2): the learner model's starting belief that a student on
// a route already knows each skill, from the difference between the syllabus they studied
// (origin) and the one they're going to (destination).
//
//   origin teaches it at core or extended depth                                  → 0.75 (0.60 on catch-up)
//   else the destination teaches it at core or extended (origin none or intro)   → 0.30 (a gap)
//   otherwise (only introduced, or a foundation or bridging ancestor neither names) → 0.50
//
// The goals are what the destination covers at core or extended depth: an intro isn't
// teaching to mastery, on either side. The scope is the goals plus all their ancestors
// (plan §6.2 step 1).
//
// These are the learner model's rules (bridge/src/learner/priors.ts and graphAdapter.ts,
// which the app uses), so graph.json's table is what the app computes;
// test/graphRoutePriorParity.test.ts compares the two on the fixtures and the real graph.
//
// A route's frameworks may carry a class (school) or semester (diploma, BE) bound:
// "KSEAB-2026-27@9" or "NCERT-2022@6-8". Frameworks are one board-year across several
// classes, so without a bound a student who left KSEAB after class 9 would be credited with
// its class 10 units. Only units whose class or semester lies inside the bound count.

import { ancestorsOf } from "./graphEdges.js";
import type { CoverageDepth, CurriculumUnit, Route, RouteFrameworkScope } from "./types.js";

export const gapPrior = 0.3;
export const taughtPrior = 0.75;
export const taughtPriorOnCatchUp = 0.6;
export const neutralPrior = 0.5;

export type DepthOrNone = CoverageDepth | "none";

const depthRank: Record<DepthOrNone, number> = { none: 0, intro: 1, core: 2, extended: 3 };

/** Core or extended: taught and examined. An intro is met, not taught to mastery. */
export function isTaughtDepth(depth: DepthOrNone): boolean {
  return depthRank[depth] >= depthRank.core;
}

export interface RoutePrior {
  skill: string;
  prior: number;
  originDepth: DepthOrNone;
  destinationDepth: DepthOrNone;
}

export interface RoutePriorTable {
  route: string;
  /** The goals: skills the destination covers at core or extended depth (as the learner model's goalSkillIds), sorted. */
  destinationSkills: string[];
  /** The goals and all their ancestors, sorted. */
  scope: string[];
  priors: RoutePrior[];
}

// ── class and semester bounds ───────────────────────────────────────────────

/** A framework and its optional bound; `text` is how routes.yaml wrote it, when known. */
export type FrameworkScope = Pick<RouteFrameworkScope, "framework" | "from" | "to"> & { text?: string };

export type FrameworkScopeReading = { ok: true; scope: RouteFrameworkScope } | { ok: false; framework: string; error: string };

/**
 * Reads "DTE-C20", "KSEAB-2026-27@9" or "NCERT-2022@6-8" (an en dash works too). The bound
 * is a class for a school framework and a semester for a diploma or BE one.
 */
export function readFrameworkScope(text: string): FrameworkScopeReading {
  const trimmed = text.trim();
  const at = trimmed.indexOf("@");
  if (at < 0) return { ok: true, scope: { framework: trimmed, text: trimmed } };
  const framework = trimmed.slice(0, at).trim();
  const bound = /^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/.exec(trimmed.slice(at + 1).trim());
  if (!framework || !bound) {
    return { ok: false, framework, error: `“${trimmed}” has a bound that can't be read: write FRAMEWORK@9 for one class or semester, or FRAMEWORK@6-8 for a range` };
  }
  const from = Number(bound[1]);
  const to = bound[2] === undefined ? from : Number(bound[2]);
  if (from > to) return { ok: false, framework, error: `“${trimmed}”: the bound runs backwards (write the lower class or semester first, ${framework}@${to}-${from})` };
  return { ok: true, scope: { framework, from, to, text: trimmed } };
}

/** "DTE-C20", "KSEAB-2026-27@9", "NCERT-2022@6-8": the key a scope's coverage is stored under. */
export function scopeKey(scope: FrameworkScope): string {
  if (scope.from === undefined && scope.to === undefined) return scope.framework;
  if (scope.from === scope.to) return `${scope.framework}@${scope.from}`;
  return `${scope.framework}@${scope.from ?? ""}-${scope.to ?? ""}`;
}

export function isBounded(scope: FrameworkScope): boolean {
  return scope.from !== undefined || scope.to !== undefined;
}

/** The class (school) or semester (diploma, BE) a unit is taught in. */
export function unitLevel(unit: Pick<CurriculumUnit, "schoolClass" | "semester">): number | undefined {
  return unit.schoolClass ?? unit.semester;
}

/** True when the unit belongs to the scope's framework and its class or semester lies inside the bound. */
export function unitInScope(unit: Pick<CurriculumUnit, "framework" | "schoolClass" | "semester">, scope: FrameworkScope): boolean {
  if (unit.framework !== scope.framework) return false;
  if (!isBounded(scope)) return true;
  const level = unitLevel(unit);
  if (level === undefined) return false;
  return (scope.from === undefined || level >= scope.from) && (scope.to === undefined || level <= scope.to);
}

/** A route's origin scopes: as written, or each origin framework unbounded. */
export function originScopesOf(route: Pick<Route, "origin" | "originScopes">): FrameworkScope[] {
  return route.originScopes ?? route.origin.map((framework) => ({ framework }));
}

/** A route's destination scopes: as written, or each destination framework unbounded. */
export function destinationScopesOf(route: Pick<Route, "destination" | "destinationScopes">): FrameworkScope[] {
  return route.destinationScopes ?? route.destination.map((framework) => ({ framework }));
}

/** Every scope the routes name (origin and destination), for coverageByFramework. */
export function routeScopes(routes: ReadonlyArray<Pick<Route, "origin" | "destination" | "originScopes" | "destinationScopes">>): FrameworkScope[] {
  return routes.flatMap((route) => [...originScopesOf(route), ...destinationScopesOf(route)]);
}

// ── coverage and priors ─────────────────────────────────────────────────────

function deepenCoverage(skills: Map<string, CoverageDepth>, unit: Pick<CurriculumUnit, "covers">): void {
  for (const coverage of unit.covers) {
    const current = skills.get(coverage.skill);
    if (!current || depthRank[coverage.depth] > depthRank[current]) skills.set(coverage.skill, coverage.depth);
  }
}

/**
 * framework id → skill → the deepest depth any of its units covers it at. With `scopes`,
 * each bounded scope also gets an entry under its scopeKey ("KSEAB-2026-27@9") from only the
 * units inside its bound.
 */
export function coverageByFramework(units: readonly CurriculumUnit[], scopes: readonly FrameworkScope[] = []): Map<string, Map<string, CoverageDepth>> {
  const result = new Map<string, Map<string, CoverageDepth>>();
  for (const unit of units) {
    let skills = result.get(unit.framework);
    if (!skills) result.set(unit.framework, (skills = new Map()));
    deepenCoverage(skills, unit);
  }
  for (const scope of scopes) {
    if (!isBounded(scope)) continue;
    const key = scopeKey(scope);
    if (result.has(key)) continue;
    const inside = units.filter((unit) => unitInScope(unit, scope));
    if (inside.length === 0) continue;
    const skills = new Map<string, CoverageDepth>();
    for (const unit of inside) deepenCoverage(skills, unit);
    result.set(key, skills);
  }
  return result;
}

/** The units (as "<framework>/<unit id>") inside any of the scopes, sorted. */
export function unitsInScopes(units: readonly CurriculumUnit[], scopes: readonly FrameworkScope[]): string[] {
  return units
    .filter((unit) => scopes.some((scope) => unitInScope(unit, scope)))
    .map((unit) => `${unit.framework}/${unit.id}`)
    .sort();
}

function deepest(keys: readonly string[], skill: string, coverage: Map<string, Map<string, CoverageDepth>>): DepthOrNone {
  let best: DepthOrNone = "none";
  for (const key of keys) {
    const depth = coverage.get(key)?.get(skill);
    if (depth && depthRank[depth] > depthRank[best]) best = depth;
  }
  return best;
}

/** The learner model's rule (learner/priors.ts routePriorForSkill): taught beats gap, and an intro counts on neither side. */
export function priorFor(originDepth: DepthOrNone, destinationDepth: DepthOrNone, route: Pick<Route, "track">): number {
  if (isTaughtDepth(originDepth)) return route.track === "catch-up" ? taughtPriorOnCatchUp : taughtPrior;
  if (isTaughtDepth(destinationDepth)) return gapPrior;
  return neutralPrior;
}

/**
 * The route's prior table. `coverage` comes from coverageByFramework(units, routeScopes(routes)),
 * so a bounded scope finds its own entry; an unbounded one uses the whole framework's.
 */
export function computeRoutePriors(
  route: Route,
  coverage: Map<string, Map<string, CoverageDepth>>,
  prerequisites: Map<string, string[]>,
  knownSkills: ReadonlySet<string>,
): RoutePriorTable {
  const originKeys = originScopesOf(route).map(scopeKey);
  const destinationKeys = destinationScopesOf(route).map(scopeKey);
  const destinationSkills = new Set<string>();
  for (const key of destinationKeys) {
    for (const [skill, depth] of coverage.get(key) ?? []) if (knownSkills.has(skill) && isTaughtDepth(depth)) destinationSkills.add(skill);
  }
  const scope = new Set<string>(destinationSkills);
  for (const skill of destinationSkills) for (const ancestor of ancestorsOf(skill, prerequisites)) if (knownSkills.has(ancestor)) scope.add(ancestor);
  const sortedScope = [...scope].sort();
  const priors = sortedScope.map((skill) => {
    const originDepth = deepest(originKeys, skill, coverage);
    const destinationDepth = deepest(destinationKeys, skill, coverage);
    return { skill, prior: priorFor(originDepth, destinationDepth, route), originDepth, destinationDepth };
  });
  return { route: route.id, destinationSkills: [...destinationSkills].sort(), scope: sortedScope, priors };
}
