// Reads a graph folder (graph/src/**/*.yaml and graph/items/*.yaml) into typed records.
// Shape problems (a missing field, a wrong type, a YAML syntax error, LaTeX mangled by
// YAML double quotes) are reported here with the file, line and id; problems that need
// the whole graph (dangling references, cycles…) are validateGraph.ts's job.
//
// graph/glossary/ (kind: glossary, the languages team's file) is never read as graph
// source: only its term ids are taken, through the glossary's own reader, so skills'
// key_terms can be checked against them.

import fs from "node:fs";
import path from "node:path";
import { LineCounter, parseDocument, isMap, isSeq, type Document } from "yaml";
import { readGlossary } from "../languages/glossary.js";
import { readVerifyBlock } from "./readVerifyBlock.js";
import { readFrameworkScope } from "./routePriors.js";
import { FieldReader, closestMatch, didYouMean, isMapping, report, type RecordContext } from "./sourceFields.js";
import {
  coverageDepths,
  edgeStrengths,
  frameworkLevels,
  itemKinds,
  provenanceKinds,
  routeTracks,
  skillFileNames,
  skillKinds,
  type Alignment,
  type Cluster,
  type Coverage,
  type CurriculumUnit,
  type EdgeProposal,
  type Framework,
  type GraphGlossary,
  type GraphProblem,
  type GraphSource,
  type Item,
  type ItemChoice,
  type Misconception,
  type Route,
  type RouteFrameworkScope,
  type Skill,
  type SourceFileSummary,
  type Strand,
} from "./types.js";

export interface LoadedGraph {
  source: GraphSource;
  problems: GraphProblem[];
}

/** True when `graphDirectory` has a src/ folder to read. */
export function graphSourceExists(graphDirectory: string): boolean {
  return fs.existsSync(path.join(graphDirectory, "src"));
}

/** Reads every source file under `graphDirectory` (the folder holding src/ and items/). */
export function loadGraphSource(graphDirectory: string): LoadedGraph {
  const problems: GraphProblem[] = [];
  const source: GraphSource = {
    graphDirectory,
    frameworks: [],
    strands: [],
    clusters: [],
    skills: [],
    edgeProposals: [],
    units: [],
    routes: [],
    items: [],
    files: [],
  };
  const srcDirectory = path.join(graphDirectory, "src");
  if (!fs.existsSync(srcDirectory)) {
    problems.push({ severity: "error", code: "no-source", file: "src", message: `there is no src/ folder in ${graphDirectory}` });
    return { source, problems };
  }

  const frameworksFile = path.join(srcDirectory, "frameworks.yaml");
  if (fs.existsSync(frameworksFile)) readFrameworksFile(graphDirectory, frameworksFile, source, problems);
  else problems.push({ severity: "warning", code: "no-frameworks", file: "src/frameworks.yaml", message: "there is no src/frameworks.yaml yet, so no mapping or route can be checked" });

  for (const file of yamlFilesIn(graphDirectory, path.join(srcDirectory, "skills"), problems)) readSkillsFile(graphDirectory, file, source, problems);

  for (const entry of fs.existsSync(srcDirectory) ? fs.readdirSync(srcDirectory).sort() : []) {
    const pass = /^edges-pass-([a-z])$/.exec(entry);
    if (!pass) continue;
    if (pass[1] === "a") {
      problems.push({ severity: "error", code: "reserved-pass", file: `src/${entry}`, message: "pass a is the requires: lists inside skills/*.yaml; name extra passes edges-pass-b, edges-pass-c…" });
      continue;
    }
    for (const file of yamlFilesIn(graphDirectory, path.join(srcDirectory, entry), problems)) readEdgesFile(graphDirectory, file, pass[1], source, problems);
  }

  for (const file of yamlFilesIn(graphDirectory, path.join(srcDirectory, "mappings"), problems)) readMappingFile(graphDirectory, file, source, problems);

  const routesFile = path.join(srcDirectory, "routes.yaml");
  if (fs.existsSync(routesFile)) readRoutesFile(graphDirectory, routesFile, source, problems);

  for (const file of yamlFilesIn(graphDirectory, path.join(graphDirectory, "items"), problems)) readItemsFile(graphDirectory, file, source, problems);

  source.glossary = readGraphGlossary(graphDirectory);

  return { source, problems };
}

/** Where a graph folder keeps its glossary, relative to the folder. */
export const glossaryFile = "glossary/maths-terms.yaml";

// The glossary's term ids, read with the languages team's own reader (bridge/src/languages/glossary.ts).
// Its own problems (a Kannada field in the wrong script…) are that reader's tests' business; graph:check
// only needs the ids, and says so when it can't get them.
function readGraphGlossary(graphDirectory: string): GraphGlossary | undefined {
  const full = path.join(graphDirectory, glossaryFile);
  if (!fs.existsSync(full)) return undefined;
  const glossary = readGlossary(full);
  const fatal = glossary.problems.find((problem) => problem.severity === "error" && unreadableGlossaryCodes.has(problem.code));
  if (fatal) return { file: glossaryFile, readable: false, termIds: [], error: fatal.message };
  return { file: glossaryFile, readable: true, termIds: glossary.terms.map((term) => term.id) };
}

/** The glossary reader's codes for a file it couldn't read at all. */
const unreadableGlossaryCodes = new Set(["unreadable", "yaml-syntax", "not-a-mapping", "wrong-kind"]);

function yamlFilesIn(graphDirectory: string, directory: string, problems: GraphProblem[]): string[] {
  if (!fs.existsSync(directory)) return [];
  const files: string[] = [];
  for (const name of fs.readdirSync(directory).sort()) {
    if (name.startsWith(".")) continue;
    const full = path.join(directory, name);
    if (name.endsWith(".yaml")) files.push(full);
    else if (fs.statSync(full).isFile()) {
      problems.push({ severity: "warning", code: "ignored-file", file: path.relative(graphDirectory, full), message: "is ignored: graph files end in .yaml" });
    }
  }
  return files;
}

interface ParsedYamlFile {
  relativePath: string;
  data: Record<string, unknown>;
  /** The line of the `index`th entry of the top-level list `key`. */
  lineOf(key: string, index: number): number | undefined;
}

function parseYamlFile(graphDirectory: string, file: string, problems: GraphProblem[]): ParsedYamlFile | undefined {
  const relativePath = path.relative(graphDirectory, file);
  const text = fs.readFileSync(file, "utf8");
  const lineCounter = new LineCounter();
  let document: Document.Parsed;
  try {
    document = parseDocument(text, { lineCounter, prettyErrors: true, uniqueKeys: true });
  } catch (error) {
    problems.push({ severity: "error", code: "yaml-syntax", file: relativePath, message: `couldn't be read as YAML: ${(error as Error).message}` });
    return undefined;
  }
  if (document.errors.length > 0) {
    for (const error of document.errors) {
      const line = error.linePos?.[0]?.line;
      const firstLine = error.message.split("\n")[0];
      const hint = /escape/i.test(error.message) ? " (LaTeX in double quotes: use single quotes, '\\sin x', or a | block)" : "";
      problems.push({ severity: "error", code: "yaml-syntax", file: relativePath, line, message: `YAML syntax error: ${firstLine}${hint}` });
    }
    return undefined;
  }
  const data = document.toJS({ maxAliasCount: 100 }) as unknown;
  if (data === null || data === undefined) {
    problems.push({ severity: "warning", code: "empty-file", file: relativePath, message: "is empty" });
    return undefined;
  }
  if (!isMapping(data)) {
    problems.push({ severity: "error", code: "not-a-mapping", file: relativePath, line: 1, message: "must be a mapping at the top level (file:, skills:, items:…)" });
    return undefined;
  }
  if (data.kind === "glossary") {
    problems.push({ severity: "warning", code: "ignored-file", file: relativePath, line: 1, message: `is a glossary (kind: glossary) and is ignored here: the graph reads its glossary only from ${glossaryFile}` });
    return undefined;
  }
  return {
    relativePath,
    data,
    lineOf(key, index) {
      const root = document.contents;
      if (!isMap(root)) return undefined;
      const list = root.get(key, true);
      if (!isSeq(list)) return undefined;
      const entry = list.items[index] as { range?: [number, number, number] } | undefined;
      const offset = entry?.range?.[0];
      return offset === undefined ? undefined : lineCounter.linePos(offset).line;
    },
  };
}

function topLevel(file: ParsedYamlFile, problems: GraphProblem[], known: readonly string[]): FieldReader {
  const reader = new FieldReader(file.data, { file: file.relativePath, line: 1, problems });
  reader.rejectUnknownFields(known);
  return reader;
}

/** Each entry of a top-level list as a FieldReader with its own context (line, id). */
function entriesOf(
  file: ParsedYamlFile,
  key: string,
  problems: GraphProblem[],
  what: string,
): Array<{ fields: FieldReader; context: RecordContext }> {
  const raw = file.data[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    problems.push({ severity: "error", code: "wrong-type", file: file.relativePath, message: `${key} must be a list of ${what}s` });
    return [];
  }
  const result: Array<{ fields: FieldReader; context: RecordContext }> = [];
  raw.forEach((entry, index) => {
    const id = isMapping(entry) && (typeof entry.id === "string" || typeof entry.id === "number") ? String(entry.id) : undefined;
    const context: RecordContext = { file: file.relativePath, line: file.lineOf(key, index), id, problems };
    if (!isMapping(entry)) {
      report(context, "error", "not-a-mapping", `${key}[${index}] must be a mapping of fields (a ${what})`);
      return;
    }
    if (id === undefined) report(context, "error", "missing-id", `${key}[${index}] has no id`);
    result.push({ fields: new FieldReader(entry, context), context });
  });
  return result;
}

function emptySummary(file: string, kind: SourceFileSummary["kind"]): SourceFileSummary {
  return { file, kind, skills: 0, stubs: 0, items: 0, manualItems: 0, edges: 0, units: 0 };
}

// ── frameworks.yaml ─────────────────────────────────────────────────────────

function readFrameworksFile(graphDirectory: string, file: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  topLevel(parsed, problems, ["frameworks"]);
  source.files.push(emptySummary(parsed.relativePath, "frameworks"));
  for (const { fields, context } of entriesOf(parsed, "frameworks", problems, "framework")) {
    fields.rejectUnknownFields(["id", "board", "name", "version", "level", "source"]);
    const sourceFields = fields.has("source") ? FieldReader.of(fields.values.source, context, "source", "source") : undefined;
    if (!fields.has("source")) fields.missing("source", "{title, url, retrieved: YYYY-MM-DD, notes}");
    sourceFields?.rejectUnknownFields(["title", "url", "retrieved", "notes"]);
    const retrieved = sourceFields?.text("retrieved", { required: true, hint: "the date you read the document, YYYY-MM-DD" });
    if (retrieved !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) sourceFields!.error("bad-value", `source.retrieved must be a date YYYY-MM-DD (got “${retrieved}”)`);
    const framework: Framework = {
      id: fields.text("id") ?? "",
      board: fields.text("board", { required: true }) ?? "",
      name: fields.text("name", { required: true }) ?? "",
      version: fields.text("version", { required: true }) ?? "",
      level: fields.choice("level", frameworkLevels, { required: true }) ?? "school",
      source: {
        title: sourceFields?.text("title", { required: true }) ?? "",
        url: sourceFields?.text("url", { required: true }) ?? "",
        retrieved: retrieved ?? "",
        notes: sourceFields?.text("notes"),
      },
      location: { file: parsed.relativePath, line: context.line },
    };
    if (framework.id) source.frameworks.push(framework);
  }
}

// ── skills/*.yaml ───────────────────────────────────────────────────────────

function readSkillsFile(graphDirectory: string, file: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  const stem = path.basename(file, ".yaml");
  const top = topLevel(parsed, problems, ["file", "strands", "clusters", "skills"]);
  const declared = top.text("file", { required: true, hint: `the file's own name, file: ${stem}` });
  if (declared !== undefined && declared !== stem) top.error("file-name-mismatch", `file: ${declared} doesn't match the file name ${stem}.yaml`);
  if (!(skillFileNames as readonly string[]).includes(stem)) {
    top.warning("unexpected-file-name", `${stem}.yaml isn't one of the agreed skill files (${skillFileNames.join(", ")})${didYouMean(closestMatch(stem, skillFileNames))}`);
  }
  const summary = emptySummary(parsed.relativePath, "skills");
  source.files.push(summary);

  for (const { fields, context } of entriesOf(parsed, "strands", problems, "strand")) {
    fields.rejectUnknownFields(["id", "name"]);
    const strand: Strand = { id: fields.text("id") ?? "", name: fields.text("name", { required: true }) ?? "", location: { file: parsed.relativePath, line: context.line } };
    if (strand.id) source.strands.push(strand);
  }
  for (const { fields, context } of entriesOf(parsed, "clusters", problems, "cluster")) {
    fields.rejectUnknownFields(["id", "name", "strand"]);
    const cluster: Cluster = {
      id: fields.text("id") ?? "",
      name: fields.text("name", { required: true }) ?? "",
      strand: fields.text("strand", { required: true }) ?? "",
      location: { file: parsed.relativePath, line: context.line },
    };
    if (cluster.id) source.clusters.push(cluster);
  }
  for (const { fields, context } of entriesOf(parsed, "skills", problems, "skill")) {
    const skill = readSkill(fields, context, parsed.relativePath);
    if (!skill) continue;
    source.skills.push(skill);
    source.edgeProposals.push(...skill.requires);
    summary.skills += 1;
    if (skill.isStub) summary.stubs += 1;
    summary.edges += skill.requires.length;
  }
}

const skillFields = [
  "id",
  "name",
  "cluster",
  "grade",
  "kind",
  "description",
  "gateway",
  "tags",
  "mastery_check",
  "misconceptions",
  "requires",
  "relates_to",
  "key_terms",
  "alignments",
  "provenance",
  "confidence",
  "reviewed_by",
  "version",
] as const;

function readSkill(fields: FieldReader, context: RecordContext, file: string): Skill | undefined {
  fields.rejectUnknownFields(skillFields);
  const id = fields.text("id");
  if (!id) return undefined;
  const location = { file, line: context.line };
  const masteryCheck = fields.text("mastery_check");
  const isStub = masteryCheck === undefined;
  const description = fields.text("description");
  if (!isStub && description === undefined) fields.error("missing-field", "description is missing: a skill with a mastery_check needs a description in our own words");

  const misconceptions: Misconception[] = [];
  for (const [index, entry] of fields.list("misconceptions").entries()) {
    const misconception = FieldReader.of(entry, context, `misconceptions[${index}]`, "misconception");
    if (!misconception) continue;
    misconception.rejectUnknownFields(["id", "text", "remediation"]);
    const misconceptionId = misconception.text("id", { required: true });
    if (!misconceptionId) continue;
    misconceptions.push({
      id: misconceptionId,
      skill: id,
      text: misconception.text("text", { required: true, hint: "the mistaken belief, in our own words" }) ?? "",
      remediation: misconception.text("remediation", { required: true, hint: "how to put it right" }) ?? "",
      location,
    });
  }

  const requires: EdgeProposal[] = [];
  for (const [index, entry] of fields.list("requires").entries()) {
    const requirement = FieldReader.of(entry, context, `requires[${index}]`, "requirement");
    if (!requirement) continue;
    requirement.rejectUnknownFields(["skill", "strength", "weight", "rationale", "passes"]);
    const prerequisite = requirement.text("skill", { required: true, hint: "the prerequisite skill's id" });
    const strength = requirement.choice("strength", edgeStrengths, { required: true });
    const weight = requirement.number("weight", { required: true, min: 0, max: 1, hint: "how much of the prerequisite the skill uses, 0–1" });
    const rationale = requirement.text("rationale", { required: true, hint: "why it's a direct prerequisite" });
    const passes = requirement.has("passes") ? requirement.textList("passes") : ["a"];
    for (const pass of passes) {
      if (!/^[a-z]$/.test(pass)) requirement.error("bad-value", `requires[${index}].passes must list pass letters like a, b (got “${pass}”)`);
    }
    if (!prerequisite || !strength || weight === undefined) continue;
    for (const pass of new Set(passes)) {
      requires.push({ skill: id, requires: prerequisite, strength, weight, rationale: rationale ?? "", pass, location });
    }
  }

  const keyTerms: string[] = [];
  for (const term of fields.textList("key_terms", { hint: "glossary ids from graph/glossary/maths-terms.yaml: [TERM.ALG.QUADRATIC]" })) {
    const trimmed = term.trim();
    if (keyTerms.includes(trimmed)) fields.warning("duplicate-key-term", `key_terms lists ${trimmed} twice (it's kept once)`);
    else if (trimmed) keyTerms.push(trimmed);
  }

  const alignments: Alignment[] = [];
  for (const [index, entry] of fields.list("alignments").entries()) {
    const alignment = FieldReader.of(entry, context, `alignments[${index}]`, "alignment");
    if (!alignment) continue;
    alignment.rejectUnknownFields(["system", "code"]);
    const system = alignment.text("system", { required: true });
    const code = alignment.text("code", { required: true });
    if (system && code) alignments.push({ system, code });
  }

  const reviewedBy = fields.values.reviewed_by;
  if (reviewedBy !== undefined && reviewedBy !== null && typeof reviewedBy !== "string") fields.error("wrong-type", "reviewed_by must be a name or null");

  return {
    id,
    name: fields.text("name", { required: true, hint: "what the student can do, as a short phrase" }) ?? "",
    cluster: fields.text("cluster", { required: true }) ?? "",
    grade: fields.number("grade", { required: true, min: 5, max: 14, integer: true, hint: "5–12 school class, 13–14 BE semester 1–2" }) ?? 0,
    kind: fields.choice("kind", skillKinds, { required: true }) ?? "concept",
    description,
    gateway: fields.boolean("gateway", false),
    tags: fields.textList("tags"),
    masteryCheck,
    misconceptions,
    requires,
    relatesTo: fields.textList("relates_to"),
    keyTerms,
    alignments,
    provenance: fields.choice("provenance", provenanceKinds, { fallback: "llm" }) ?? "llm",
    confidence: fields.number("confidence", { min: 0, max: 1 }) ?? 0.5,
    reviewedBy: typeof reviewedBy === "string" ? reviewedBy : null,
    version: fields.number("version", { min: 1, integer: true }) ?? 1,
    isStub,
    location,
  };
}

// ── edges-pass-b/*.yaml ─────────────────────────────────────────────────────

function readEdgesFile(graphDirectory: string, file: string, pass: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  const top = topLevel(parsed, problems, ["file", "pass", "edges"]);
  const declaredPass = top.text("pass");
  if (declaredPass !== undefined && declaredPass !== pass) top.error("pass-mismatch", `pass: ${declaredPass} doesn't match the folder edges-pass-${pass}`);
  const summary = emptySummary(parsed.relativePath, "edges");
  source.files.push(summary);
  const raw = parsed.data.edges;
  if (raw !== undefined && !Array.isArray(raw)) {
    top.error("wrong-type", "edges must be a list of {skill, requires, strength, weight, rationale}");
    return;
  }
  (Array.isArray(raw) ? raw : []).forEach((entry, index) => {
    const context: RecordContext = { file: parsed.relativePath, line: parsed.lineOf("edges", index), problems };
    const fields = FieldReader.of(entry, context, `edges[${index}]`, "edge");
    if (!fields) return;
    context.id = typeof (entry as Record<string, unknown>).skill === "string" ? String((entry as Record<string, unknown>).skill) : undefined;
    fields.rejectUnknownFields(["skill", "requires", "strength", "weight", "rationale"]);
    const skill = fields.text("skill", { required: true });
    const requires = fields.text("requires", { required: true });
    const strength = fields.choice("strength", edgeStrengths, { required: true });
    const weight = fields.number("weight", { required: true, min: 0, max: 1 });
    const rationale = fields.text("rationale", { required: true }) ?? "";
    if (!skill || !requires || !strength || weight === undefined) return;
    source.edgeProposals.push({ skill, requires, strength, weight, rationale, pass, location: { file: parsed.relativePath, line: context.line } });
    summary.edges += 1;
  });
}

// ── mappings/*.yaml ─────────────────────────────────────────────────────────

function readMappingFile(graphDirectory: string, file: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  const stem = path.basename(file, ".yaml");
  const top = topLevel(parsed, problems, ["framework", "units"]);
  const framework = top.text("framework", { required: true, hint: `the framework id, framework: ${stem}` });
  if (!framework) return;
  if (framework !== stem) top.warning("file-name-mismatch", `framework: ${framework} doesn't match the file name ${stem}.yaml`);
  const summary = emptySummary(parsed.relativePath, "mapping");
  source.files.push(summary);
  for (const { fields, context } of entriesOf(parsed, "units", problems, "unit")) {
    fields.rejectUnknownFields(["id", "course_code", "semester", "class", "unit", "title", "section_ref", "hours", "covers"]);
    const id = fields.text("id");
    if (!id) continue;
    const semester = fields.number("semester", { min: 1, max: 8, integer: true });
    const schoolClass = fields.number("class", { min: 1, max: 12, integer: true });
    if ((semester === undefined) === (schoolClass === undefined)) fields.error("missing-field", "give exactly one of semester (diploma, BE) or class (school)");
    const title = fields.text("title", { required: true }) ?? "";
    if (title.length > 120) fields.warning("long-title", `title is ${title.length} characters: store the unit's name, never syllabus text (plan §4.5)`);
    const reference = fields.has("section_ref") ? FieldReader.of(fields.values.section_ref, context, "section_ref", "section_ref") : undefined;
    if (!fields.has("section_ref")) fields.missing("section_ref", "{doc, chapter, section, page}: where the unit is, as a reference");
    reference?.rejectUnknownFields(["doc", "chapter", "section", "page"]);
    const covers: Coverage[] = [];
    for (const [index, entry] of fields.list("covers", { required: true, hint: "the skills the unit teaches: [{skill, depth, order}]" }).entries()) {
      const coverage = FieldReader.of(entry, context, `covers[${index}]`, "coverage");
      if (!coverage) continue;
      coverage.rejectUnknownFields(["skill", "depth", "order"]);
      const skill = coverage.text("skill", { required: true });
      const depth = coverage.choice("depth", coverageDepths, { required: true });
      const order = coverage.number("order", { min: 0, integer: true }) ?? index + 1;
      if (skill && depth) covers.push({ skill, depth, order });
    }
    const unit: CurriculumUnit = {
      id,
      framework,
      courseCode: fields.text("course_code", { required: true }) ?? "",
      semester,
      schoolClass,
      unit: fields.text("unit", { required: true }) ?? "",
      title,
      sectionRef: {
        doc: reference?.text("doc", { required: true }) ?? "",
        chapter: reference?.text("chapter"),
        section: reference?.text("section"),
        page: reference?.text("page"),
      },
      hours: fields.number("hours", { min: 0 }),
      covers,
      location: { file: parsed.relativePath, line: context.line },
    };
    source.units.push(unit);
    summary.units += 1;
  }
}

// ── routes.yaml ─────────────────────────────────────────────────────────────

function readRoutesFile(graphDirectory: string, file: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  topLevel(parsed, problems, ["routes"]);
  source.files.push(emptySummary(parsed.relativePath, "routes"));
  for (const { fields, context } of entriesOf(parsed, "routes", problems, "route")) {
    fields.rejectUnknownFields(["id", "name", "track", "origin", "destination"]);
    const id = fields.text("id");
    if (!id) continue;
    const originScopes = readRouteScopes(fields, "origin", "the framework ids the student comes from, each optionally bounded: DTE-C20, KSEAB-2026-27@9-10");
    const destinationScopes = readRouteScopes(fields, "destination", "the framework ids the student is going to, each optionally bounded: VTU-2025, CBSE-2026-27@10-12");
    const route: Route = {
      id,
      name: fields.text("name", { required: true }) ?? "",
      track: fields.choice("track", routeTracks, { required: true }) ?? "lateral",
      origin: [...new Set(originScopes.map((scope) => scope.framework))],
      destination: [...new Set(destinationScopes.map((scope) => scope.framework))],
      originScopes,
      destinationScopes,
      location: { file: parsed.relativePath, line: context.line },
    };
    source.routes.push(route);
  }
}

// "KSEAB-2026-27@9-10": a framework and the classes (or semesters) of it the route counts.
// A bound that can't be read is an error; the framework is kept unbounded so its other
// checks still run.
function readRouteScopes(fields: FieldReader, field: "origin" | "destination", hint: string): RouteFrameworkScope[] {
  const scopes: RouteFrameworkScope[] = [];
  for (const text of fields.textList(field, { required: true, single: true, hint })) {
    const reading = readFrameworkScope(text);
    if (reading.ok) scopes.push(reading.scope);
    else {
      fields.error("bad-value", `${fields.name(field)} ${reading.error}`);
      if (reading.framework) scopes.push({ framework: reading.framework, text });
    }
  }
  return scopes;
}

// ── items/*.yaml ────────────────────────────────────────────────────────────

const itemFields = ["id", "skill", "kind", "difficulty", "prompt", "answer", "choices", "solution", "verify", "misconceptions", "provenance"] as const;

function readItemsFile(graphDirectory: string, file: string, source: GraphSource, problems: GraphProblem[]): void {
  const parsed = parseYamlFile(graphDirectory, file, problems);
  if (!parsed) return;
  const stem = path.basename(file, ".yaml");
  const top = topLevel(parsed, problems, ["file", "items"]);
  const declared = top.text("file");
  if (declared !== undefined && declared !== stem) top.error("file-name-mismatch", `file: ${declared} doesn't match the file name ${stem}.yaml`);
  const summary = emptySummary(parsed.relativePath, "items");
  source.files.push(summary);
  for (const { fields, context } of entriesOf(parsed, "items", problems, "item")) {
    const item = readItem(fields, context, parsed.relativePath);
    if (!item) continue;
    source.items.push(item);
    summary.items += 1;
    if (item.verify.type === "manual" && !item.uncheckable) summary.manualItems += 1;
  }
}

function readItem(fields: FieldReader, context: RecordContext, file: string): Item | undefined {
  fields.rejectUnknownFields(itemFields);
  const id = fields.text("id");
  if (!id) return undefined;
  const kind = fields.choice("kind", itemKinds, { required: true }) ?? "numeric";
  const verify = fields.has("verify") ? readVerifyBlock(fields.values.verify, context) : undefined;
  if (!fields.has("verify")) fields.missing("verify", "how code proves the answer right (graph/README.md lists the types)");
  const answerRequired = kind !== "mcq" && verify?.type !== "manual";
  const errorsBefore = context.problems.filter((problem) => problem.severity === "error").length;
  const answer = fields.latex("answer", { required: answerRequired, hint: "the final answer in LaTeX" });

  let choices: ItemChoice[] | undefined;
  if (fields.has("choices")) {
    choices = [];
    for (const [index, entry] of fields.list("choices").entries()) {
      const choice = FieldReader.of(entry, context, `choices[${index}]`, "choice");
      if (!choice) continue;
      choice.rejectUnknownFields(["latex", "correct", "misconception"]);
      const latex = choice.latex("latex", { required: true });
      if (latex === undefined) continue;
      const correct = choice.boolean("correct", false);
      const misconception = choice.text("misconception");
      choices.push(misconception === undefined ? { latex, correct } : { latex, correct, misconception });
    }
  }
  // An answer or choice that couldn't be read is already reported; checking without it would only add noise.
  const answerOrChoicesDamaged = context.problems.filter((problem) => problem.severity === "error").length > errorsBefore;
  const difficulty = fields.number("difficulty", { required: true, min: 1, max: 3, integer: true }) ?? 1;
  const solution = fields.textList("solution", { required: true, single: true, hint: "the worked steps, as a list of short lines" });
  return {
    id,
    skill: fields.text("skill", { required: true }) ?? "",
    kind,
    difficulty: difficulty as 1 | 2 | 3,
    prompt: fields.text("prompt", { required: true, hint: "the question, Markdown with $…$ LaTeX" }) ?? "",
    answer,
    choices,
    solution,
    verify: verify ?? { type: "manual", reason: "unreadable verify block" },
    uncheckable: verify === undefined || answerOrChoicesDamaged ? true : undefined,
    misconceptions: fields.textList("misconceptions"),
    provenance: fields.choice("provenance", provenanceKinds, { fallback: "llm" }) ?? "llm",
    location: { file, line: context.line },
  };
}
