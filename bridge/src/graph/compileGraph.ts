// Compiles a validated graph into graph/build/:
//   graph.json            compact, versioned, with a content hash: what the bridge loads
//   nodes.jsonl           every record, in the Learning Commons export shape
//   relationships.jsonl   every edge, in the same shape
// Edge passes are merged (conf 0.9 when two or more passes agree, else 0.5), redundant
// edges are removed (transitive reduction), each route gets its prior table (plan §6.2), and
// each cluster a summary (for the two-level placement test). The output depends only on
// the source: no timestamps, sorted records, so graph:check can tell when it's stale.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { VerifyBlock } from "../grading/verifyTypes.js";
import { learningCommonsExport } from "./learningCommonsExport.js";
import { destinationScopesOf, originScopesOf, unitsInScopes, type FrameworkScope, type RoutePrior } from "./routePriors.js";
import type { ValidationResult } from "./validateGraph.js";
import type { ItemVerification } from "./verifyItems.js";
import type { Alignment, Coverage, EdgeStrength, FrameworkLevel, GraphSource, ItemChoice, ItemKind, Provenance, RouteTrack, SectionReference, SkillKind } from "./types.js";

/** Bump when graph.json's shape changes in a way readers must know about. */
export const graphFormatVersion = 1;

export const buildFileNames = { graph: "graph.json", nodes: "nodes.jsonl", relationships: "relationships.jsonl" } as const;

export interface CompiledSkill {
  id: string;
  name: string;
  cluster: string;
  strand: string;
  grade: number;
  gradeLabel: string;
  kind: SkillKind;
  description?: string;
  gateway: boolean;
  tags: string[];
  /**
   * The skill's key terms: glossary ids (graph/glossary/maths-terms.yaml) in the author's order, for the
   * tutor to gloss (plan rule 22). Always written, [] when the skill names none; optional in the type
   * because builds made before key_terms existed lack it.
   */
  keyTerms?: string[];
  masteryCheck?: string;
  misconceptions: Array<{ id: string; text: string; remediation: string }>;
  alignments: Alignment[];
  provenance: Provenance;
  confidence: number;
  reviewedBy: string | null;
  version: number;
  isStub: boolean;
}

export interface CompiledEdge {
  skill: string;
  requires: string;
  strength: EdgeStrength;
  weight: number;
  conf: number;
  passes: string[];
  rationales: string[];
}

export interface CompiledCluster {
  id: string;
  name: string;
  strand: string;
  skills: string[];
  stubCount: number;
  grades: { lowest: number; highest: number } | null;
  gatewaySkills: string[];
  itemCount: number;
  /** Other clusters this cluster's skills require, with how many edges lead there. */
  requiresClusters: Array<{ cluster: string; edges: number }>;
}

export interface CompiledFramework {
  id: string;
  board: string;
  name: string;
  version: string;
  level: FrameworkLevel;
  source: { title: string; url: string; retrieved: string; notes?: string };
}

export interface CompiledUnit {
  /** "<framework>/<unit id>" */
  id: string;
  framework: string;
  courseCode: string;
  semester?: number;
  class?: number;
  unit: string;
  title: string;
  sectionRef: SectionReference;
  hours?: number;
  covers: Coverage[];
}

/** A route framework with its optional class (school) or semester (diploma, BE) bound; no bound when from and to are absent. */
export interface CompiledRouteScope {
  framework: string;
  from?: number;
  to?: number;
}

export interface CompiledRoute {
  id: string;
  name: string;
  track: RouteTrack;
  /** Origin framework ids, each once. A bounded route counts only some of their units: see originScopes. */
  origin: string[];
  /** Destination framework ids, each once. A bounded route counts only some of their units: see destinationScopes. */
  destination: string[];
  /** The origin frameworks with their class or semester bounds, as routes.yaml gives them. Absent in builds made before bounds existed: every framework unbounded. */
  originScopes?: CompiledRouteScope[];
  destinationScopes?: CompiledRouteScope[];
  /** The units ("<framework>/<unit id>") inside the origin scopes: the ones the priors count. Absent in older builds: every unit of the origin frameworks. */
  originUnits?: string[];
  destinationUnits?: string[];
  /**
   * The route's goals: the skills the destination covers at core or extended depth (an intro-only skill
   * isn't a goal), sorted. The learner model's goalSkillIds (learner/graphAdapter.ts) are the same list.
   */
  destinationSkills: string[];
  /**
   * One per skill in scope (the goals and all their ancestors), sorted by skill: 0.75 (0.60 on catch-up)
   * taught by the origin at core or extended depth, else 0.30 a goal the origin didn't teach, else 0.50.
   * The learner model's priors (learner/priors.ts) for the same skills.
   */
  priors: RoutePrior[];
}

export interface CompiledItem {
  id: string;
  skill: string;
  kind: ItemKind;
  difficulty: number;
  prompt: string;
  answer?: string;
  choices?: ItemChoice[];
  solution: string[];
  /**
   * The item's verify block. Typed VerifyBlock so code that switches exhaustively over it
   * keeps compiling, but it may also be a pde block ({type: "pde"}, or an mcq whose check is
   * one; verifyTypes.ts PdeVerify): checkAnswer and checkVerifyBlock handle both. A reader
   * that switches on verify.type must give "pde" a case before any item uses it.
   */
  verify: VerifyBlock;
  misconceptions: string[];
  provenance: Provenance;
  /** A manual item: no code checked it, so faculty must. */
  needsReview: boolean;
}

export interface CompiledGraphContent {
  formatVersion: number;
  counts: {
    strands: number;
    clusters: number;
    skills: number;
    stubs: number;
    edges: number;
    edgesFromSeveralPasses: number;
    redundantEdgesRemoved: number;
    misconceptions: number;
    items: number;
    manualItems: number;
    frameworks: number;
    units: number;
    routes: number;
  };
  strands: Array<{ id: string; name: string }>;
  clusters: CompiledCluster[];
  skills: CompiledSkill[];
  edges: CompiledEdge[];
  /** Pairs [a, b] with a < b. */
  relatesTo: Array<[string, string]>;
  frameworks: CompiledFramework[];
  units: CompiledUnit[];
  routes: CompiledRoute[];
  items: CompiledItem[];
}

export interface CompiledGraph {
  content: CompiledGraphContent;
  contentHash: string;
  /** The three files' text, by file name. */
  files: Record<string, string>;
}

export function gradeLabel(grade: number): string {
  if (grade === 13) return "BE semester 1";
  if (grade === 14) return "BE semester 2";
  return `Class ${grade}`;
}

const byId = <T extends { id: string }>(first: T, second: T) => first.id.localeCompare(second.id);

/** Builds the compiled graph from a source that validated without errors. */
export function compileGraph(source: GraphSource, validation: ValidationResult, verifications: ReadonlyMap<string, ItemVerification>): CompiledGraph {
  const clustersById = new Map(source.clusters.map((cluster) => [cluster.id, cluster]));
  const skillCluster = new Map(source.skills.map((skill) => [skill.id, skill.cluster]));
  const itemCounts = new Map<string, number>();
  for (const item of source.items) itemCounts.set(item.skill, (itemCounts.get(item.skill) ?? 0) + 1);

  const skills: CompiledSkill[] = [...source.skills].sort(byId).map((skill) => ({
    id: skill.id,
    name: skill.name,
    cluster: skill.cluster,
    strand: clustersById.get(skill.cluster)?.strand ?? "",
    grade: skill.grade,
    gradeLabel: gradeLabel(skill.grade),
    kind: skill.kind,
    description: skill.description,
    gateway: skill.gateway,
    tags: [...skill.tags].sort(),
    keyTerms: [...skill.keyTerms],
    masteryCheck: skill.masteryCheck,
    misconceptions: [...skill.misconceptions].sort(byId).map(({ id, text, remediation }) => ({ id, text, remediation })),
    alignments: skill.alignments,
    provenance: skill.provenance,
    confidence: skill.confidence,
    reviewedBy: skill.reviewedBy,
    version: skill.version,
    isStub: skill.isStub,
  }));

  const edges: CompiledEdge[] = validation.reducedEdges.map(({ skill, requires, strength, weight, conf, passes, rationales }) => ({ skill, requires, strength, weight, conf, passes, rationales }));

  const clusters: CompiledCluster[] = [...source.clusters].sort(byId).map((cluster) => {
    const members = skills.filter((skill) => skill.cluster === cluster.id);
    const crossEdges = new Map<string, number>();
    for (const edge of edges) {
      if (skillCluster.get(edge.skill) !== cluster.id) continue;
      const target = skillCluster.get(edge.requires);
      if (target && target !== cluster.id) crossEdges.set(target, (crossEdges.get(target) ?? 0) + 1);
    }
    const grades = members.map((skill) => skill.grade);
    return {
      id: cluster.id,
      name: cluster.name,
      strand: cluster.strand,
      skills: members.map((skill) => skill.id),
      stubCount: members.filter((skill) => skill.isStub).length,
      grades: grades.length > 0 ? { lowest: Math.min(...grades), highest: Math.max(...grades) } : null,
      gatewaySkills: members.filter((skill) => skill.gateway).map((skill) => skill.id),
      itemCount: members.reduce((total, skill) => total + (itemCounts.get(skill.id) ?? 0), 0),
      requiresClusters: [...crossEdges.entries()].sort(([first], [second]) => first.localeCompare(second)).map(([target, count]) => ({ cluster: target, edges: count })),
    };
  });

  const relatedPairs = new Set<string>();
  for (const skill of source.skills) {
    for (const related of skill.relatesTo) {
      const [first, second] = [skill.id, related].sort();
      relatedPairs.add(`${first}\u0000${second}`);
    }
  }
  const relatesTo = [...relatedPairs].sort().map((pair) => pair.split("\u0000") as [string, string]);

  const units: CompiledUnit[] = source.units
    .map((unit) => ({
      id: `${unit.framework}/${unit.id}`,
      framework: unit.framework,
      courseCode: unit.courseCode,
      semester: unit.semester,
      class: unit.schoolClass,
      unit: unit.unit,
      title: unit.title,
      sectionRef: unit.sectionRef,
      hours: unit.hours,
      covers: [...unit.covers].sort((first, second) => first.order - second.order || first.skill.localeCompare(second.skill)),
    }))
    .sort(byId);

  const priorTables = new Map(validation.routePriors.map((table) => [table.route, table]));
  const routes: CompiledRoute[] = [...source.routes].sort(byId).map((route) => {
    const table = priorTables.get(route.id);
    const originScopes = originScopesOf(route);
    const destinationScopes = destinationScopesOf(route);
    return {
      id: route.id,
      name: route.name,
      track: route.track,
      origin: route.origin,
      destination: route.destination,
      originScopes: originScopes.map(compiledScope),
      destinationScopes: destinationScopes.map(compiledScope),
      originUnits: unitsInScopes(source.units, originScopes),
      destinationUnits: unitsInScopes(source.units, destinationScopes),
      destinationSkills: table?.destinationSkills ?? [],
      priors: table?.priors ?? [],
    };
  });

  const items: CompiledItem[] = [...source.items].sort(byId).map((item) => ({
    id: item.id,
    skill: item.skill,
    kind: item.kind,
    difficulty: item.difficulty,
    prompt: item.prompt,
    answer: item.answer,
    choices: item.choices,
    solution: item.solution,
    verify: item.verify as VerifyBlock,
    misconceptions: item.misconceptions,
    provenance: item.provenance,
    needsReview: item.verify.type === "manual" || verifications.get(item.id)?.status === "manual",
  }));

  const content: CompiledGraphContent = {
    formatVersion: graphFormatVersion,
    counts: {
      strands: source.strands.length,
      clusters: clusters.length,
      skills: skills.length,
      stubs: skills.filter((skill) => skill.isStub).length,
      edges: edges.length,
      edgesFromSeveralPasses: edges.filter((edge) => edge.passes.length >= 2).length,
      redundantEdgesRemoved: validation.redundantEdges.length,
      misconceptions: skills.reduce((total, skill) => total + skill.misconceptions.length, 0),
      items: items.length,
      manualItems: items.filter((item) => item.needsReview).length,
      frameworks: source.frameworks.length,
      units: units.length,
      routes: routes.length,
    },
    strands: [...source.strands].sort(byId).map(({ id, name }) => ({ id, name })),
    clusters,
    skills,
    edges,
    relatesTo,
    frameworks: [...source.frameworks].sort(byId).map(({ id, board, name, version, level, source: frameworkSource }) => ({ id, board, name, version, level, source: frameworkSource })),
    units,
    routes,
    items,
  };
  const contentJson = JSON.stringify(content);
  const contentHash = `sha256:${createHash("sha256").update(contentJson).digest("hex")}`;
  // contentHash sits right after formatVersion so a reader can check it without parsing the rest.
  const { formatVersion, ...rest } = content;
  const graphJson = `${JSON.stringify({ formatVersion, contentHash, ...rest })}\n`;
  const lc = learningCommonsExport(content);
  return {
    content,
    contentHash,
    files: { [buildFileNames.graph]: graphJson, [buildFileNames.nodes]: lc.nodes, [buildFileNames.relationships]: lc.relationships },
  };
}

function compiledScope({ framework, from, to }: FrameworkScope): CompiledRouteScope {
  return from === undefined && to === undefined ? { framework } : { framework, from, to };
}

export function buildDirectoryOf(graphDirectory: string): string {
  return path.join(graphDirectory, "build");
}

/** Writes the build files (each through a temporary file, so a reader never sees half of one). */
export function writeCompiledGraph(graphDirectory: string, compiled: CompiledGraph): string[] {
  const directory = buildDirectoryOf(graphDirectory);
  fs.mkdirSync(directory, { recursive: true });
  const written: string[] = [];
  for (const [name, text] of Object.entries(compiled.files)) {
    const target = path.join(directory, name);
    const temporary = `${target}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, target);
    written.push(path.relative(graphDirectory, target));
  }
  return written;
}

/** The build files that are missing or differ from what the source compiles to now. */
export function staleBuildFiles(graphDirectory: string, compiled: CompiledGraph): string[] {
  const directory = buildDirectoryOf(graphDirectory);
  return Object.entries(compiled.files)
    .filter(([name, text]) => {
      const target = path.join(directory, name);
      return !fs.existsSync(target) || fs.readFileSync(target, "utf8") !== text;
    })
    .map(([name]) => `build/${name}`);
}
