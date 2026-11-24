// The knowledge graph's types (plan §4.3), as read from graph/src and graph/items.
// graph/README.md is the authoring guide for the YAML these come from; the YAML is
// snake_case, these are camelCase. Every record keeps where it was written (file + line)
// so a problem can point at it.

import type { AnyVerifyBlock } from "../grading/verifyTypes.js";

export type { AnyVerifyBlock, VerifyBlock } from "../grading/verifyTypes.js";

/** A place in the graph folder: "src/skills/algebra.yaml", line 42. */
export interface SourceLocation {
  /** Relative to the graph folder, e.g. "src/skills/algebra.yaml". */
  file: string;
  line?: number;
}

export const skillKinds = ["concept", "procedure", "representation"] as const;
export type SkillKind = (typeof skillKinds)[number];

export const edgeStrengths = ["essential", "helpful"] as const;
export type EdgeStrength = (typeof edgeStrengths)[number];

export const provenanceKinds = ["llm", "expert", "data"] as const;
export type Provenance = (typeof provenanceKinds)[number];

export const coverageDepths = ["intro", "core", "extended"] as const;
export type CoverageDepth = (typeof coverageDepths)[number];

export const frameworkLevels = ["diploma", "school", "be"] as const;
export type FrameworkLevel = (typeof frameworkLevels)[number];

export const routeTracks = ["lateral", "board-switch", "catch-up"] as const;
export type RouteTrack = (typeof routeTracks)[number];

export const itemKinds = ["numeric", "expression", "mcq", "solutions", "interval", "matrix", "worked"] as const;
export type ItemKind = (typeof itemKinds)[number];

/** The skill files every author group writes (graph/src/skills/<file>.yaml). */
export const skillFileNames = ["foundations", "algebra", "trigonometry", "geometry", "calculus", "engineering"] as const;

/** A tag that marks a skill as a starting point of the graph: no prerequisites, by design. */
export const foundationRootTag = "foundation-root";

export interface Strand {
  id: string;
  name: string;
  location: SourceLocation;
}

export interface Cluster {
  id: string;
  name: string;
  strand: string;
  location: SourceLocation;
}

export interface Misconception {
  id: string;
  /** The skill it belongs to (and hinders). */
  skill: string;
  text: string;
  remediation: string;
  location: SourceLocation;
}

/** One pass's proposal that `skill` requires `requires`. */
export interface EdgeProposal {
  skill: string;
  requires: string;
  strength: EdgeStrength;
  weight: number;
  rationale: string;
  /** The independent edge pass that proposed it: "a" (skills/*.yaml), "b" (edges-pass-b/*.yaml)… */
  pass: string;
  location: SourceLocation;
}

/** A merged prerequisite edge: `skill` requires `requires` (plan §4.4). */
export interface Edge {
  skill: string;
  requires: string;
  /** The strongest strength any pass gave. */
  strength: EdgeStrength;
  /** The mean of the passes' weights. */
  weight: number;
  /** 0.9 when two or more passes proposed it, 0.5 for one. */
  conf: number;
  passes: string[];
  rationales: string[];
  proposals: EdgeProposal[];
}

export interface Alignment {
  /** The outside framework: "CCSS", "LearningCommons", "NCERT"… */
  system: string;
  code: string;
}

export interface Skill {
  id: string;
  name: string;
  cluster: string;
  /** 5–12 school class; 13 = BE semester 1; 14 = BE semester 2. */
  grade: number;
  kind: SkillKind;
  description?: string;
  gateway: boolean;
  tags: string[];
  /** What the student must do to show mastery. A skill without one is a skeleton stub. */
  masteryCheck?: string;
  misconceptions: Misconception[];
  /** Pass a's proposals, as written in the skill. */
  requires: EdgeProposal[];
  /**
   * Glossary ids (graph/glossary/maths-terms.yaml, "TERM.ALG.QUADRATIC") of the skill's key
   * terms, in the author's order, each once: the words the tutor glosses in the student's
   * language (plan rule 22). Empty when the skill names none.
   */
  keyTerms: string[];
  relatesTo: string[];
  alignments: Alignment[];
  provenance: Provenance;
  confidence: number;
  reviewedBy: string | null;
  version: number;
  isStub: boolean;
  location: SourceLocation;
}

export interface FrameworkSource {
  title: string;
  url: string;
  /** YYYY-MM-DD */
  retrieved: string;
  notes?: string;
}

export interface Framework {
  id: string;
  board: string;
  name: string;
  version: string;
  level: FrameworkLevel;
  source: FrameworkSource;
  location: SourceLocation;
}

/** Where a unit sits in its document, stored as a reference and never as copied text (plan §4.5). */
export interface SectionReference {
  doc: string;
  chapter?: string;
  section?: string;
  page?: string;
}

export interface Coverage {
  skill: string;
  depth: CoverageDepth;
  order: number;
}

export interface CurriculumUnit {
  /** Unique within its framework; the compiled id is "<framework>/<id>". */
  id: string;
  framework: string;
  courseCode: string;
  semester?: number;
  schoolClass?: number;
  unit: string;
  title: string;
  sectionRef: SectionReference;
  hours?: number;
  covers: Coverage[];
  location: SourceLocation;
}

/**
 * One framework on a route, optionally bounded to some of its classes (school) or
 * semesters (diploma, BE): "KSEAB-2026-27@9-10" is KSEAB-2026-27's class 9 and 10 units only.
 */
export interface RouteFrameworkScope {
  framework: string;
  /** The lowest class or semester included; absent: no bound. */
  from?: number;
  /** The highest class or semester included; absent: no bound. */
  to?: number;
  /** As written in routes.yaml. */
  text: string;
}

export interface Route {
  id: string;
  name: string;
  track: RouteTrack;
  /** The framework ids the student comes from, each once, without class bounds. */
  origin: string[];
  /** The framework ids the student is going to, each once, without class bounds. */
  destination: string[];
  /** origin as written, with any class or semester bounds: what the route priors use. Absent: origin, unbounded. */
  originScopes?: RouteFrameworkScope[];
  /** destination as written, with any class or semester bounds. Absent: destination, unbounded. */
  destinationScopes?: RouteFrameworkScope[];
  location: SourceLocation;
}

export interface ItemChoice {
  latex: string;
  correct: boolean;
  misconception?: string;
}

export interface Item {
  id: string;
  skill: string;
  kind: ItemKind;
  difficulty: 1 | 2 | 3;
  /** Markdown with $…$ LaTeX, in our own words. */
  prompt: string;
  answer?: string;
  choices?: ItemChoice[];
  solution: string[];
  /** Any verify block, pde included. */
  verify: AnyVerifyBlock;
  /** True when the verify block, the answer or a choice had errors (already reported): the item can't be checked. */
  uncheckable?: boolean;
  misconceptions: string[];
  provenance: Provenance;
  location: SourceLocation;
}

/** What one YAML file holds, for graph:check's per-file counts. */
export interface SourceFileSummary {
  file: string;
  kind: "frameworks" | "skills" | "edges" | "mapping" | "routes" | "items";
  skills: number;
  stubs: number;
  items: number;
  manualItems: number;
  edges: number;
  units: number;
}

/** The glossary the skills' key_terms name (graph/glossary/maths-terms.yaml), as far as graph:check needs it. */
export interface GraphGlossary {
  /** Relative to the graph folder: "glossary/maths-terms.yaml". */
  file: string;
  /** False when the file is missing or couldn't be read as a glossary: then no key term can be checked. */
  readable: boolean;
  /** Every term id the file defines. */
  termIds: string[];
  /** Why it couldn't be read, when it couldn't. */
  error?: string;
}

/** Everything read from a graph folder. */
export interface GraphSource {
  graphDirectory: string;
  /** The glossary beside src/ (glossary/maths-terms.yaml); absent when the folder has none. */
  glossary?: GraphGlossary;
  frameworks: Framework[];
  strands: Strand[];
  clusters: Cluster[];
  skills: Skill[];
  /** Proposals from every pass, flat: pass a from the skills, pass b and later from edges-pass-*. */
  edgeProposals: EdgeProposal[];
  units: CurriculumUnit[];
  routes: Route[];
  items: Item[];
  files: SourceFileSummary[];
}

export type ProblemSeverity = "error" | "warning";

/** One thing graph:check reports. `code` is stable, for tests and filtering. */
export interface GraphProblem {
  severity: ProblemSeverity;
  code: string;
  /** Relative to the graph folder. */
  file: string;
  line?: number;
  /** The record it's about (skill, item, unit… id). */
  id?: string;
  message: string;
}
