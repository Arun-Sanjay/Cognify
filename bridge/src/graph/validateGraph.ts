// Whole-graph checks (plan §4.4 step 6), as errors (graph:build refuses to write) and
// warnings (worth a look). Every problem points at the record it's about.
//
// Errors: id format and uniqueness; every reference resolves; no cycles; at most 4
// essential prerequisites; every item's verify passes; a skill with a mastery_check has at
// least 3 passing items; route destinations reachable.
// Warnings: redundant (transitive) edges, which are also dropped from the compiled graph;
// orphans; a prerequisite from a later grade; stubs with too few items; more than 10%
// manual items in a file; mcq distractors without a misconception; and other smells.

import { cleanLatex, usesBareLog } from "../grading/latexNotation.js";
import { closestMatch, didYouMean } from "./sourceFields.js";
import { findCycles, findRedundantEdges, mergeEdgeProposals, prerequisiteMap, edgeKey, type RedundantEdge } from "./graphEdges.js";
import {
  computeRoutePriors,
  coverageByFramework,
  destinationScopesOf,
  isBounded,
  originScopesOf,
  routeScopes,
  scopeKey,
  unitInScope,
  unitLevel,
  type RoutePriorTable,
} from "./routePriors.js";
import { slowItemMilliseconds, type ItemVerification } from "./verifyItems.js";
import {
  foundationRootTag,
  type CurriculumUnit,
  type Edge,
  type FrameworkLevel,
  type GraphProblem,
  type GraphSource,
  type Item,
  type ProblemSeverity,
  type Route,
  type SourceLocation,
} from "./types.js";

export const maximumEssentialPrerequisites = 4;
export const minimumPassingItemsPerSkill = 3;
export const maximumManualItemShare = 0.1;
/** Above this grade, a skill with no prerequisites and no foundation-root tag is suspicious on a route. */
export const highestFoundationGrade = 8;

export const idFormats = {
  strand: /^[A-Z][A-Z0-9]*$/,
  cluster: /^[A-Z][A-Z0-9]*\.[A-Z0-9]+$/,
  skill: /^[A-Z][A-Z0-9]*\.[A-Z0-9]+\.[A-Z0-9]+(?:-[A-Z0-9]+)*$/,
  misconceptionSuffix: /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/,
  itemSuffix: /^I[1-9][0-9]*$/,
  framework: /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/,
  unit: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  route: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
};

export interface ValidationResult {
  problems: GraphProblem[];
  /** Every pass merged, before reduction. */
  mergedEdges: Edge[];
  /** Redundant edges removed: what the compiled graph holds. */
  reducedEdges: Edge[];
  redundantEdges: RedundantEdge[];
  cycles: string[][];
  routePriors: RoutePriorTable[];
}

class ProblemCollector {
  readonly problems: GraphProblem[] = [];
  add(severity: ProblemSeverity, code: string, location: SourceLocation, id: string | undefined, message: string): void {
    this.problems.push({ severity, code, file: location.file, line: location.line, id, message });
  }
  error(code: string, location: SourceLocation, id: string | undefined, message: string): void {
    this.add("error", code, location, id, message);
  }
  warning(code: string, location: SourceLocation, id: string | undefined, message: string): void {
    this.add("warning", code, location, id, message);
  }
}

export function validateGraph(source: GraphSource, verifications: ReadonlyMap<string, ItemVerification>): ValidationResult {
  const collector = new ProblemCollector();
  const strandIds = checkUniqueIds(collector, source.strands, "strand");
  const clusterIds = checkUniqueIds(collector, source.clusters, "cluster");
  const skillIds = checkUniqueIds(collector, source.skills, "skill");
  const frameworkIds = checkUniqueIds(collector, source.frameworks, "framework");
  checkUniqueIds(collector, source.routes, "route");
  checkUniqueIds(collector, source.items, "item");
  const skillsById = new Map(source.skills.map((skill) => [skill.id, skill]));
  const misconceptionIds = new Map<string, string>();

  // ── ids, formats and references of strands, clusters, skills ──
  for (const strand of source.strands) {
    if (!idFormats.strand.test(strand.id)) collector.error("bad-id", strand.location, strand.id, `strand id ${strand.id} must be capital letters and digits, like ALG`);
  }
  for (const cluster of source.clusters) {
    if (!idFormats.cluster.test(cluster.id)) collector.error("bad-id", cluster.location, cluster.id, `cluster id ${cluster.id} must be <STRAND>.<CLUSTER> in capitals and digits, like ALG.QUAD`);
    else if (!cluster.id.startsWith(`${cluster.strand}.`)) collector.error("bad-id", cluster.location, cluster.id, `cluster ${cluster.id} is in strand ${cluster.strand}, so its id must start with ${cluster.strand}.`);
    if (!strandIds.has(cluster.strand)) collector.error("dangling-reference", cluster.location, cluster.id, `strand ${cluster.strand} doesn't exist${didYouMean(closestMatch(cluster.strand, strandIds))}`);
  }
  for (const skill of source.skills) {
    if (!idFormats.skill.test(skill.id)) {
      collector.error("bad-id", skill.location, skill.id, `skill id ${skill.id} must be <CLUSTER>.<SKILL>: capitals and digits, with hyphens only in the last part (ALG.QUAD.STANDARD-FORM)`);
    } else if (!skill.id.startsWith(`${skill.cluster}.`) || skill.id.split(".").length !== 3) {
      collector.error("bad-id", skill.location, skill.id, `skill ${skill.id} is in cluster ${skill.cluster}, so its id must be ${skill.cluster}.<SKILL>`);
    }
    if (!clusterIds.has(skill.cluster)) collector.error("dangling-reference", skill.location, skill.id, `cluster ${skill.cluster} doesn't exist${didYouMean(closestMatch(skill.cluster, clusterIds))}`);
    for (const misconception of skill.misconceptions) {
      const prefix = `MIS.${skill.id}.`;
      if (!misconception.id.startsWith(prefix) || !idFormats.misconceptionSuffix.test(misconception.id.slice(prefix.length))) {
        collector.error("bad-id", skill.location, skill.id, `misconception id ${misconception.id} must be ${prefix}<NAME> (capitals, digits and hyphens)`);
      }
      if (misconceptionIds.has(misconception.id)) collector.error("duplicate-id", skill.location, skill.id, `misconception ${misconception.id} is defined twice`);
      misconceptionIds.set(misconception.id, skill.id);
    }
    for (const related of skill.relatesTo) {
      if (related === skill.id) collector.error("self-reference", skill.location, skill.id, "relates_to lists the skill itself");
      else if (!skillIds.has(related)) collector.error("dangling-reference", skill.location, skill.id, `relates_to ${related}: no such skill${didYouMean(closestMatch(related, skillIds))}`);
    }
    if (skill.gateway && skill.isStub) collector.warning("gateway-stub", skill.location, skill.id, "is a gateway skill but still a stub (no mastery_check); hub skills are reviewed first");
  }
  checkKeyTerms(collector, source);

  // ── edges ──
  const seenProposals = new Set<string>();
  const validProposals = source.edgeProposals.filter((proposal) => {
    const owner = skillsById.get(proposal.skill);
    if (!owner) {
      collector.error("dangling-reference", proposal.location, proposal.skill, `edge from ${proposal.skill}: no such skill${didYouMean(closestMatch(proposal.skill, skillIds))}`);
      return false;
    }
    if (proposal.requires === proposal.skill) {
      collector.error("self-reference", proposal.location, proposal.skill, "requires itself");
      return false;
    }
    if (!skillIds.has(proposal.requires)) {
      collector.error("dangling-reference", proposal.location, proposal.skill, `requires ${proposal.requires}, which doesn't exist${didYouMean(closestMatch(proposal.requires, skillIds))}`);
      return false;
    }
    const key = `${proposal.pass}|${edgeKey(proposal.skill, proposal.requires)}`;
    if (seenProposals.has(key)) {
      collector.error("duplicate-edge", proposal.location, proposal.skill, `requires ${proposal.requires} twice in pass ${proposal.pass}`);
      return false;
    }
    seenProposals.add(key);
    return true;
  });
  const mergedEdges = mergeEdgeProposals(validProposals);
  const cycles = findCycles(mergedEdges);
  for (const cycle of cycles) {
    const first = skillsById.get(cycle[0]);
    collector.error("cycle", first?.location ?? { file: "src" }, cycle[0], `is on a cycle of prerequisites: ${cycle.join(" → ")} (each requires the next; remove one edge)`);
  }
  const redundantEdges = cycles.length === 0 ? findRedundantEdges(mergedEdges) : [];
  const redundantKeys = new Set(redundantEdges.map((redundant) => edgeKey(redundant.edge.skill, redundant.edge.requires)));
  for (const redundant of redundantEdges) {
    for (const proposal of redundant.edge.proposals) {
      collector.warning("redundant-edge", proposal.location, proposal.skill, `requires ${proposal.requires} is implied by ${redundant.via.join(" → ")}; list direct prerequisites only (dropped from the build)`);
    }
  }
  const reducedEdges = mergedEdges.filter((edge) => !redundantKeys.has(edgeKey(edge.skill, edge.requires)));
  const prerequisites = prerequisiteMap(reducedEdges);
  const dependents = new Set(reducedEdges.map((edge) => edge.requires));
  for (const skill of source.skills) {
    const own = reducedEdges.filter((edge) => edge.skill === skill.id);
    const essential = own.filter((edge) => edge.strength === "essential");
    if (essential.length > maximumEssentialPrerequisites) {
      collector.error("too-many-prerequisites", skill.location, skill.id, `has ${essential.length} essential prerequisites (at most ${maximumEssentialPrerequisites}): ${essential.map((edge) => edge.requires).join(", ")}; make some helpful, or split the skill`);
    }
    for (const edge of own) {
      const prerequisite = skillsById.get(edge.requires);
      if (prerequisite && prerequisite.grade > skill.grade) {
        collector.warning("later-grade-prerequisite", edge.proposals[0].location, skill.id, `(grade ${skill.grade}) requires ${prerequisite.id} (grade ${prerequisite.grade}): a prerequisite from a later grade is suspicious`);
      }
    }
    if (own.length === 0 && !dependents.has(skill.id) && !mergedEdges.some((edge) => edge.skill === skill.id) && !skill.tags.includes(foundationRootTag)) {
      collector.warning("orphan", skill.location, skill.id, `has no prerequisite edges in either direction (relates_to doesn't count); connect it, or tag it ${foundationRootTag} if it's a starting point`);
    }
    for (const related of skill.relatesTo) {
      if (mergedEdges.some((edge) => (edge.skill === skill.id && edge.requires === related) || (edge.skill === related && edge.requires === skill.id))) {
        collector.warning("relates-and-requires", skill.location, skill.id, `has both a requires edge and relates_to with ${related}: relates_to is only for skills with no order between them`);
      }
    }
  }

  // ── items ──
  const itemsBySkill = new Map<string, Item[]>();
  const promptOwners = new Map<string, string>();
  for (const item of source.items) {
    const list = itemsBySkill.get(item.skill);
    if (list) list.push(item);
    else itemsBySkill.set(item.skill, [item]);
    checkItem(collector, item, skillIds, misconceptionIds, verifications);
    const normalisedPrompt = item.prompt.replace(/\s+/g, " ").trim().toLowerCase();
    const earlier = promptOwners.get(normalisedPrompt);
    if (earlier && earlier !== item.id) collector.warning("duplicate-prompt", item.location, item.id, `has the same prompt as ${earlier}`);
    else promptOwners.set(normalisedPrompt, item.id);
  }
  for (const skill of source.skills) {
    const items = itemsBySkill.get(skill.id) ?? [];
    const passing = items.filter((item) => verifications.get(item.id)?.status === "passed").length;
    if (passing >= minimumPassingItemsPerSkill) continue;
    const detail = `has ${passing} item${passing === 1 ? "" : "s"} whose verify passes (${items.length} written); every skill needs at least ${minimumPassingItemsPerSkill}`;
    if (skill.isStub) collector.warning("too-few-items", skill.location, skill.id, `${detail} (a warning while it's a stub; an error once it has a mastery_check)`);
    else collector.error("too-few-items", skill.location, skill.id, detail);
  }
  for (const file of source.files) {
    if (file.kind !== "items" || file.items === 0) continue;
    if (file.manualItems > maximumManualItemShare * file.items) {
      collector.warning("too-many-manual-items", { file: file.file }, undefined, `${file.manualItems} of ${file.items} items (${Math.round((100 * file.manualItems) / file.items)}%) are manual; keep it under ${maximumManualItemShare * 100}% so code checks the rest`);
    }
  }

  // ── frameworks, mappings, routes ──
  for (const framework of source.frameworks) {
    if (!idFormats.framework.test(framework.id)) collector.error("bad-id", framework.location, framework.id, `framework id ${framework.id} must be capitals, digits and hyphens, like DTE-C20`);
  }
  const unitKeys = new Set<string>();
  const frameworkLevels = new Map(source.frameworks.map((framework) => [framework.id, framework.level]));
  for (const unit of source.units) {
    const key = `${unit.framework}/${unit.id}`;
    if (!idFormats.unit.test(unit.id)) collector.error("bad-id", unit.location, unit.id, `unit id ${unit.id} may use letters, digits, dots, hyphens and underscores only`);
    if (unitKeys.has(key)) collector.error("duplicate-id", unit.location, unit.id, `unit ${unit.id} appears twice in ${unit.framework}`);
    unitKeys.add(key);
    if (!frameworkIds.has(unit.framework)) collector.error("dangling-reference", unit.location, unit.id, `framework ${unit.framework} isn't in frameworks.yaml${didYouMean(closestMatch(unit.framework, frameworkIds))}`);
    const level = frameworkLevels.get(unit.framework);
    if (level === "school" && unit.semester !== undefined) collector.warning("level-mismatch", unit.location, unit.id, `${unit.framework} is a school framework: use class, not semester`);
    if ((level === "diploma" || level === "be") && unit.schoolClass !== undefined) collector.warning("level-mismatch", unit.location, unit.id, `${unit.framework} is a ${level} framework: use semester, not class`);
    const seen = new Set<string>();
    for (const coverage of unit.covers) {
      if (!skillIds.has(coverage.skill)) collector.error("dangling-reference", unit.location, unit.id, `covers ${coverage.skill}, which doesn't exist${didYouMean(closestMatch(coverage.skill, skillIds))}`);
      if (seen.has(coverage.skill)) collector.warning("duplicate-coverage", unit.location, unit.id, `covers ${coverage.skill} twice`);
      seen.add(coverage.skill);
    }
  }
  const coverage = coverageByFramework(source.units, routeScopes(source.routes));
  const routePriors: RoutePriorTable[] = [];
  const cyclic = new Set(cycles.flat());
  for (const route of source.routes) {
    if (!idFormats.route.test(route.id)) collector.error("bad-id", route.location, route.id, `route id ${route.id} must be lower-case words joined by hyphens, like lateral-c20`);
    checkRouteScopes(collector, route, frameworkIds, frameworkLevels, source.units, coverage);
    const table = computeRoutePriors(route, coverage, prerequisites, skillIds);
    routePriors.push(table);
    const unreachable = table.scope.filter((skill) => cyclic.has(skill));
    if (unreachable.length > 0) collector.error("unreachable-destination", route.location, route.id, `can't reach ${unreachable.slice(0, 8).join(", ")}${unreachable.length > 8 ? "…" : ""} from skills with no prerequisites: they sit on a cycle`);
    const looseRoots = table.scope.filter((skill) => {
      const record = skillsById.get(skill);
      return record && (prerequisites.get(skill) ?? []).length === 0 && record.grade > highestFoundationGrade && !record.tags.includes(foundationRootTag);
    });
    if (looseRoots.length > 0) {
      collector.warning("route-starts-high", route.location, route.id, `reaches ${looseRoots.length} skill${looseRoots.length === 1 ? "" : "s"} above class ${highestFoundationGrade} with no prerequisites, so the route can't trace them back to foundations: ${looseRoots.slice(0, 10).join(", ")}${looseRoots.length > 10 ? "…" : ""} (add prerequisites, or tag ${foundationRootTag})`);
    }
  }

  return { problems: collector.problems, mergedEdges, reducedEdges, redundantEdges, cycles, routePriors };
}

// key_terms name glossary ids (graph/glossary/maths-terms.yaml). An unknown id would be skipped by the
// tutor without a word, so it's an error here, with the closest id as a suggestion.
function checkKeyTerms(collector: ProblemCollector, source: GraphSource): void {
  const users = source.skills.filter((skill) => skill.keyTerms.length > 0);
  const glossary = source.glossary;
  if (glossary && !glossary.readable) {
    const message = `couldn't be read as a glossary (${glossary.error ?? "unknown problem"}), so no skill's key_terms can be checked`;
    if (users.length > 0) collector.error("glossary-unreadable", { file: glossary.file }, undefined, `${message}: ${users.length} skill${users.length === 1 ? "" : "s"} name key terms`);
    else collector.warning("glossary-unreadable", { file: glossary.file }, undefined, message);
    return;
  }
  if (users.length === 0) return;
  if (!glossary) {
    for (const skill of users) {
      collector.error("no-glossary", skill.location, skill.id, `key_terms names ${skill.keyTerms.join(", ")}, but this graph folder has no glossary/maths-terms.yaml to find them in`);
    }
    return;
  }
  const termIds = new Set(glossary.termIds);
  for (const skill of users) {
    for (const term of skill.keyTerms) {
      if (!termIds.has(term)) collector.error("dangling-reference", skill.location, skill.id, `key_terms ${term} isn't in ${glossary.file}${didYouMean(closestMatch(term, termIds))}`);
    }
  }
}

/** The classes a school framework's bound may name, and the semesters a diploma or BE one's may. */
export const routeBoundLimits = { school: { lowest: 1, highest: 12, unit: "class" }, semester: { lowest: 1, highest: 8, unit: "semester" } } as const;

// A route's frameworks: each must exist, a bound must fit the framework's classes or
// semesters and contain some of its units, and origin and destination shouldn't share units.
function checkRouteScopes(
  collector: ProblemCollector,
  route: Route,
  frameworkIds: ReadonlySet<string>,
  frameworkLevels: ReadonlyMap<string, FrameworkLevel>,
  units: readonly CurriculumUnit[],
  coverage: ReadonlyMap<string, unknown>,
): void {
  const sides = [
    { side: "origin", scopes: originScopesOf(route) },
    { side: "destination", scopes: destinationScopesOf(route) },
  ] as const;
  for (const { side, scopes } of sides) {
    const warnedUnmapped = new Set<string>();
    for (const scope of scopes) {
      const written = scope.text ?? scopeKey(scope);
      if (!frameworkIds.has(scope.framework)) {
        const where = isBounded(scope) ? ` (in ${written})` : "";
        collector.error("dangling-reference", route.location, route.id, `framework ${scope.framework} isn't in frameworks.yaml${where}${didYouMean(closestMatch(scope.framework, frameworkIds))}`);
        continue;
      }
      const mapped = coverage.has(scope.framework);
      const firstMention = !warnedUnmapped.has(scope.framework);
      warnedUnmapped.add(scope.framework);
      if (!mapped && firstMention && side === "destination") {
        collector.warning("no-mapping", route.location, route.id, `destination ${scope.framework} has no mapping yet (src/mappings/${scope.framework}.yaml), so the route has no goal skills from it`);
      }
      if (!mapped && firstMention && side === "origin") {
        collector.warning("no-mapping", route.location, route.id, `origin ${scope.framework} has no mapping yet (src/mappings/${scope.framework}.yaml), so every goal skill counts as a gap (prior 0.30)`);
      }
      if (!isBounded(scope)) continue;
      const limits = frameworkLevels.get(scope.framework) === "school" ? routeBoundLimits.school : routeBoundLimits.semester;
      const outside = [scope.from, scope.to].find((value) => value !== undefined && (value < limits.lowest || value > limits.highest));
      if (outside !== undefined) {
        collector.error("out-of-range", route.location, route.id, `${side} ${written}: ${scope.framework} is a ${frameworkLevels.get(scope.framework)} framework, so its bound is a ${limits.unit} from ${limits.lowest} to ${limits.highest} (got ${outside})`);
        continue;
      }
      if (mapped && !units.some((unit) => unitInScope(unit, scope))) {
        const levels = [...new Set(units.filter((unit) => unit.framework === scope.framework).map(unitLevel).filter((level): level is number => level !== undefined))].sort((a, b) => a - b);
        collector.warning("empty-bound", route.location, route.id, `${side} ${written} contains none of ${scope.framework}'s units (they are in ${limits.unit} ${levels.join(", ")}), so it counts for nothing`);
      }
    }
  }
  for (const origin of originScopesOf(route)) {
    for (const destination of destinationScopesOf(route)) {
      if (origin.framework !== destination.framework) continue;
      const low = Math.max(origin.from ?? -Infinity, destination.from ?? -Infinity);
      const high = Math.min(origin.to ?? Infinity, destination.to ?? Infinity);
      if (low > high) continue;
      const shared = Number.isFinite(low) && Number.isFinite(high) ? (low === high ? ` ${low}` : ` ${low}–${high}`) : "";
      collector.warning("route-overlap", route.location, route.id, `origin ${scopeKey(origin)} and destination ${scopeKey(destination)} share ${origin.framework}${shared ? ` (${shared.trim()})` : ""}: those units count on both sides, so they are never a gap; bound them apart (${origin.framework}@6-8 → ${origin.framework}@9)`);
    }
  }
}

function checkUniqueIds(collector: ProblemCollector, records: ReadonlyArray<{ id: string; location: SourceLocation }>, what: string): Set<string> {
  const ids = new Set<string>();
  const first = new Map<string, SourceLocation>();
  for (const record of records) {
    if (ids.has(record.id)) {
      const earlier = first.get(record.id)!;
      collector.error("duplicate-id", record.location, record.id, `${what} id ${record.id} is already used at ${earlier.file}${earlier.line ? `:${earlier.line}` : ""}`);
      continue;
    }
    ids.add(record.id);
    first.set(record.id, record.location);
  }
  return ids;
}

function checkItem(
  collector: ProblemCollector,
  item: Item,
  skillIds: ReadonlySet<string>,
  misconceptionIds: ReadonlyMap<string, string>,
  verifications: ReadonlyMap<string, ItemVerification>,
): void {
  const at = item.location;
  if (!skillIds.has(item.skill)) collector.error("dangling-reference", at, item.id, `skill ${item.skill} doesn't exist${didYouMean(closestMatch(item.skill, skillIds))}`);
  const suffix = item.id.startsWith(`${item.skill}.`) ? item.id.slice(item.skill.length + 1) : undefined;
  if (suffix === undefined || !idFormats.itemSuffix.test(suffix)) collector.error("bad-id", at, item.id, `item id must be ${item.skill}.I<n> (I1, I2…)`);
  for (const misconception of item.misconceptions) {
    if (!misconceptionIds.has(misconception)) collector.error("dangling-reference", at, item.id, `misconceptions lists ${misconception}, which isn't defined${didYouMean(closestMatch(misconception, misconceptionIds.keys()))}`);
  }

  // Kind and verify type go together. A conceptual mcq (choices in words) may be manual.
  const mcqMismatch = item.kind === "mcq" ? item.verify.type !== "mcq" && item.verify.type !== "manual" : item.verify.type === "mcq";
  if (mcqMismatch && !item.uncheckable) {
    collector.error(
      "kind-mismatch",
      at,
      item.id,
      item.kind === "mcq"
        ? `kind mcq needs verify: {type: mcq, check: {…}}; move the current verify block (${item.verify.type}) under check:`
        : `verify type mcq is only for kind: mcq items`,
    );
  }
  const expectedVerify: Partial<Record<Item["kind"], string[]>> = { interval: ["interval", "manual"], matrix: ["matrix", "manual"], solutions: ["solutions", "substitute", "manual"] };
  const allowed = expectedVerify[item.kind];
  if (allowed && !allowed.includes(item.verify.type)) collector.warning("kind-mismatch", at, item.id, `kind ${item.kind} usually has verify type ${allowed[0]} (it has ${item.verify.type})`);

  if (item.kind === "mcq") {
    const choices = item.choices ?? [];
    if (choices.length < 3) collector.warning("few-choices", at, item.id, `has ${choices.length} choices; give 3–5`);
    if (choices.length > 6) collector.warning("many-choices", at, item.id, `has ${choices.length} choices; give 3–5`);
    const correct = choices.filter((choice) => choice.correct);
    if (correct.length !== 1) collector.error("mcq-correct-count", at, item.id, `needs exactly one choice with correct: true (it has ${correct.length})`);
    const seenLatex = new Set<string>();
    choices.forEach((choice, index) => {
      const letter = String.fromCharCode(65 + index);
      const normalised = cleanLatex(choice.latex).replace(/\s+/g, "");
      if (seenLatex.has(normalised)) collector.error("duplicate-choice", at, item.id, `choice ${letter} repeats an earlier choice`);
      seenLatex.add(normalised);
      if (choice.correct && choice.misconception) collector.warning("correct-choice-misconception", at, item.id, `the correct choice ${letter} names a misconception`);
      if (!choice.correct && !choice.misconception) collector.warning("distractor-without-misconception", at, item.id, `distractor ${letter} “${choice.latex}” names no misconception; each distractor should model a real mistake`);
      if (choice.misconception) {
        if (!misconceptionIds.has(choice.misconception)) collector.error("dangling-reference", at, item.id, `choice ${letter}'s misconception ${choice.misconception} isn't defined${didYouMean(closestMatch(choice.misconception, misconceptionIds.keys()))}`);
        else if (!item.misconceptions.includes(choice.misconception)) collector.warning("misconception-not-listed", at, item.id, `choice ${letter} targets ${choice.misconception}; add it to the item's misconceptions`);
      }
    });
    if (item.answer !== undefined && correct.length === 1 && cleanLatex(item.answer).replace(/\s+/g, "") !== cleanLatex(correct[0].latex).replace(/\s+/g, "")) {
      collector.warning("answer-not-correct-choice", at, item.id, "answer differs from the correct choice's latex; for mcq the correct choice is the answer");
    }
  } else if (item.choices !== undefined) {
    collector.error("choices-on-non-mcq", at, item.id, `has choices but kind is ${item.kind}; only mcq items have choices`);
  }

  // Prompts and LaTeX.
  const dollars = (item.prompt.match(/(?<!\\)\$/g) ?? []).length;
  if (dollars % 2 !== 0) collector.error("unbalanced-dollars", at, item.id, "prompt has an odd number of $ signs: some maths isn't closed");
  const latexFields = [item.answer, ...(item.choices ?? []).map((choice) => choice.latex), JSON.stringify(item.verify)].filter((value): value is string => value !== undefined);
  if (latexFields.some((value) => usesBareLog(value.replace(/\\\\/g, "\\")))) {
    collector.warning("bare-log", at, item.id, "uses \\log with no base: NCERT's class 12 book writes log for ln, so write \\ln or \\log_{10}");
  }
  if (item.verify.type === "antiderivative" && item.answer !== undefined && !/\+\s*[CcK]\b|\+\s*C_/.test(item.answer)) {
    collector.warning("no-constant", at, item.id, "an indefinite integral's answer should end with + C");
  }

  // The CAS verdict.
  const verification = verifications.get(item.id);
  if (!verification || item.uncheckable) return;
  if (verification.status === "failed") collector.error("item-check-failed", at, item.id, `its answer fails the check: ${verification.message}`);
  if (verification.status === "invalid") collector.error("item-check-invalid", at, item.id, `can't be checked: ${verification.message}`);
  if (verification.milliseconds > slowItemMilliseconds) collector.warning("slow-item", at, item.id, `took ${(verification.milliseconds / 1000).toFixed(1)} s to check; simplify the verify block so graph:check stays fast`);
}

