// The faculty review's gold sample (plan §4.4 step 7): a stratified random sample of prerequisite
// pairs for teachers to mark blind, its form (docs/graph/faculty-review-sample.md) and its scoring
// key (faculty-review-key.md), plus the same key as data (docs/graph/data/gold-v1.json) so the
// statistics report can describe the sample without drawing it again.
//
// The draw is deterministic: within each cell, edges are taken in the order of
// sha256("gold-v1|<skill>|<prerequisite>"), and the form's rows in the order of
// sha256("gold-v1|form|<skill>|<prerequisite>"). The same graph gives the same sample, row for row.
// The statistics command redraws it only when asked (--faculty-sample): reviewers may already be
// marking the forms, and a new draw from a changed graph would be a different sample.
//
// Ported from the Phase 2B integrator's generator (gen.mjs) so the committed forms can be re-made.

import { createHash } from "node:crypto";
import type { CompiledGraphContent } from "./compileGraph.js";
import type { Edge } from "./types.js";
import type { RedundantEdge } from "./graphEdges.js";

export const goldSampleId = "gold-v1";

export type GoldMark = "E" | "H" | "I" | "N";

export interface GoldSampleCell {
  id: string;
  label: string;
  /** What the graph says about every pair in the cell. */
  graph: GoldMark;
  /** How many pairs the cell holds in the graph the sample was drawn from. */
  N: number;
  /** How many were drawn. */
  taken: number;
  /** Of those drawn, how many are in the school layer (classes 5–12). */
  school: number;
  NSchool: number;
}

export interface GoldSampleRow {
  /** The row's number on the form. */
  number: number;
  /** 1: school layer, 2: engineering layer. */
  part: 1 | 2;
  cell: string;
  skill: string;
  requires: string;
  graph: GoldMark;
  /** The edge's conf when drawn; null for the control cells (no edge). */
  conf: number | null;
  /** The passes that proposed it, joined ("ab"); "" when none did. */
  passes: string;
  /** 1 + the skills that depend on the dependent skill; null for the control cells. */
  reach: number | null;
  /** For D1: the longer chain that implies the pair. */
  via?: string[];
}

/** The sample as data: what the key says, so later reports can use it without a redraw. */
export interface GoldSample {
  sample: string;
  /** YYYY-MM-DD */
  drawn: string;
  /** The content hash of the graph build it was drawn from. */
  graphHash: string;
  /**
   * edgeFingerprint of the graph it was drawn from: what the draw depends on (the edges, not item
   * wording or routes), so a report can tell whether the sample still describes the graph. Absent in
   * samples recorded without it.
   */
  edgeHash?: string;
  /** "v1 after pass c": which graph, in words. */
  graphLabel: string;
  cells: GoldSampleCell[];
  rows: GoldSampleRow[];
}

/** What drawing needs from the checked graph. */
export interface GoldSampleInput {
  content: CompiledGraphContent;
  contentHash: string;
  reducedEdges: readonly Edge[];
  mergedEdges: readonly Edge[];
  redundantEdges: readonly RedundantEdge[];
  /** YYYY-MM-DD */
  drawn: string;
  graphLabel: string;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** sha256 over the reduced edges (pair, strength, conf, passes) and the pairs the reduction dropped: what a draw depends on. */
export function edgeFingerprint(reducedEdges: readonly Edge[], redundantPairs: readonly { skill: string; requires: string }[]): string {
  const edges = reducedEdges.map((edge) => `${edge.skill}|${edge.requires}|${edge.strength}|${edge.conf}|${edge.passes.join("")}`).sort();
  const dropped = redundantPairs.map((pair) => `${pair.skill}|${pair.requires}`).sort();
  return `sha256:${hash(JSON.stringify({ edges, dropped }))}`;
}
const pairKey = (edge: { skill: string; requires: string }) => `${edge.skill}|${edge.requires}`;
const passSet = (edge: { passes: readonly string[] }) => edge.passes.join("");

interface Pair {
  skill: string;
  requires: string;
  passes?: readonly string[];
  strength?: string;
}

interface CellRule {
  id: string;
  label: string;
  graph: GoldMark;
  n: number;
  pick: (edge: Edge, reach: number) => boolean;
}

const edgeCells: CellRule[] = [
  { id: "A1", label: "a + b agree, essential, load-bearing (reach ≥ 100)", graph: "E", pick: (e, reach) => passSet(e) === "ab" && e.strength === "essential" && reach >= 100, n: 15 },
  { id: "A2", label: "a + b agree, essential, reach < 100", graph: "E", pick: (e, reach) => passSet(e) === "ab" && e.strength === "essential" && reach < 100, n: 40 },
  { id: "A3", label: "a + b agree, helpful", graph: "H", pick: (e) => passSet(e) === "ab" && e.strength === "helpful", n: 8 },
  { id: "B1", label: "two of three (pass c confirmed a one-pass edge), essential", graph: "E", pick: (e) => (passSet(e) === "ac" || passSet(e) === "bc") && e.strength === "essential", n: 12 },
  { id: "B2", label: "two of three (pass c confirmed a one-pass edge), helpful", graph: "H", pick: (e) => (passSet(e) === "ac" || passSet(e) === "bc") && e.strength === "helpful", n: 10 },
  { id: "C1", label: "one of three (pass c said no), essential: every one", graph: "E", pick: (e) => e.passes.length === 1 && e.strength === "essential", n: 20 },
  { id: "C2", label: "one of three (pass c said no), helpful", graph: "H", pick: (e) => e.passes.length === 1 && e.strength === "helpful", n: 15 },
];

/** Graph structure the sample needs: direct prerequisites and dependents of the reduced edges. */
export function edgeStructure(skillIds: readonly string[], reducedEdges: readonly Edge[]) {
  const prerequisites = new Map(skillIds.map((id) => [id, [] as string[]]));
  const dependents = new Map(skillIds.map((id) => [id, [] as string[]]));
  for (const edge of reducedEdges) {
    prerequisites.get(edge.skill)!.push(edge.requires);
    dependents.get(edge.requires)!.push(edge.skill);
  }
  const closure = (id: string, next: Map<string, string[]>) => {
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length > 0) for (const other of next.get(pending.pop()!)!) if (!seen.has(other)) (seen.add(other), pending.push(other));
    return seen;
  };
  const ancestors = new Map(skillIds.map((id) => [id, closure(id, prerequisites)]));
  const descendantCount = new Map(skillIds.map((id) => [id, closure(id, dependents).size]));
  /** An edge's reach: its dependent skill plus everything that depends on it. */
  const reach = (edge: { skill: string }) => 1 + descendantCount.get(edge.skill)!;
  return { prerequisites, dependents, ancestors, descendantCount, reach, closure };
}

export function drawGoldSample(input: GoldSampleInput): GoldSample {
  const { content } = input;
  const skills = new Map(content.skills.map((skill) => [skill.id, skill]));
  const structure = edgeStructure(content.skills.map((skill) => skill.id), input.reducedEdges);
  const layer = (id: string) => (skills.get(id)!.grade <= 12 ? "school" : "engineering");
  const redundantPath = new Map(input.redundantEdges.map((redundant) => [pairKey(redundant.edge), redundant.via]));
  const mergedKeys = new Set(input.mergedEdges.map(pairKey));
  const relatedPairs = new Set(content.relatesTo.flatMap(([first, second]) => [`${first}|${second}`, `${second}|${first}`]));
  const unproposed: Pair[] = [];
  for (const a of content.skills) {
    for (const b of content.skills) {
      if (a.id === b.id || a.cluster !== b.cluster || b.grade > a.grade) continue;
      if (mergedKeys.has(`${a.id}|${b.id}`) || mergedKeys.has(`${b.id}|${a.id}`)) continue;
      if (structure.ancestors.get(a.id)!.has(b.id) || structure.ancestors.get(b.id)!.has(a.id) || relatedPairs.has(`${a.id}|${b.id}`)) continue;
      unproposed.push({ skill: a.id, requires: b.id });
    }
  }
  const controlCells: Array<{ id: string; label: string; graph: GoldMark; population: Pair[]; n: number }> = [
    {
      id: "D1",
      label: "control: proposed by a pass but implied by a longer path (dropped as redundant)",
      graph: "I",
      population: input.redundantEdges.map((redundant) => ({ skill: redundant.edge.skill, requires: redundant.edge.requires, passes: redundant.edge.passes, strength: redundant.edge.strength })),
      n: 15,
    },
    { id: "D2", label: "control: same cluster, never proposed, no path either way", graph: "N", population: unproposed, n: 15 },
  ];
  // Seats per layer in proportion to its size (largest remainder), then the first edges in hash order.
  const allocate = <T extends Pair>(population: readonly T[], total: number): T[] => {
    const groups = { school: population.filter((pair) => layer(pair.skill) === "school"), engineering: population.filter((pair) => layer(pair.skill) === "engineering") };
    if (total >= population.length) return [...population];
    const exact = { school: (total * groups.school.length) / population.length, engineering: (total * groups.engineering.length) / population.length };
    const take = { school: Math.floor(exact.school), engineering: Math.floor(exact.engineering) };
    let left = total - take.school - take.engineering;
    for (const key of (["school", "engineering"] as const).slice().sort((x, y) => exact[y] - take[y] - (exact[x] - take[x]))) {
      if (left > 0) {
        take[key] += 1;
        left -= 1;
      }
    }
    const chosen: T[] = [];
    for (const key of ["school", "engineering"] as const) {
      chosen.push(...[...groups[key]].sort((x, y) => hash(`${goldSampleId}|${pairKey(x)}`).localeCompare(hash(`${goldSampleId}|${pairKey(y)}`))).slice(0, take[key]));
    }
    return chosen;
  };

  const rows: Array<Omit<GoldSampleRow, "number" | "part">> = [];
  const cells: GoldSampleCell[] = [];
  for (const cell of edgeCells) {
    const population = input.reducedEdges.filter((edge) => cell.pick(edge, structure.reach(edge)));
    const chosen = allocate(population, cell.n);
    cells.push({ id: cell.id, label: cell.label, graph: cell.graph, N: population.length, taken: chosen.length, school: chosen.filter((e) => layer(e.skill) === "school").length, NSchool: population.filter((e) => layer(e.skill) === "school").length });
    for (const edge of chosen) {
      rows.push({ cell: cell.id, skill: edge.skill, requires: edge.requires, graph: edge.strength === "essential" ? "E" : "H", conf: edge.conf, passes: passSet(edge), reach: structure.reach(edge) });
    }
  }
  for (const cell of controlCells) {
    const chosen = allocate(cell.population, cell.n);
    cells.push({ id: cell.id, label: cell.label, graph: cell.graph, N: cell.population.length, taken: chosen.length, school: chosen.filter((e) => layer(e.skill) === "school").length, NSchool: cell.population.filter((e) => layer(e.skill) === "school").length });
    for (const pair of chosen) {
      const via = redundantPath.get(pairKey(pair));
      rows.push({ cell: cell.id, skill: pair.skill, requires: pair.requires, graph: cell.graph, conf: null, passes: pair.passes ? pair.passes.join("") : "", reach: null, ...(via ? { via } : {}) });
    }
  }
  if (new Set(rows.map(pairKey)).size !== rows.length) throw new Error("the gold sample drew the same pair twice");

  const numbered: GoldSampleRow[] = [];
  let number = 0;
  for (const part of [1, 2] as const) {
    const inPart = rows.filter((row) => (layer(row.skill) === "school") === (part === 1));
    inPart.sort((x, y) => hash(`${goldSampleId}|form|${pairKey(x)}`).localeCompare(hash(`${goldSampleId}|form|${pairKey(y)}`)));
    for (const row of inPart) numbered.push({ number: (number += 1), part, ...row });
  }
  return {
    sample: goldSampleId,
    drawn: input.drawn,
    graphHash: input.contentHash,
    edgeHash: edgeFingerprint(input.reducedEdges, input.redundantEdges.map((redundant) => redundant.edge)),
    graphLabel: input.graphLabel,
    cells,
    rows: numbered,
  };
}

/** The sample's figures the report quotes: sizes, and the precision estimate's width for essential edges. */
export function goldSampleFigures(sample: GoldSample) {
  const essentialCells = sample.cells.filter((cell) => cell.graph === "E");
  const essentialN = essentialCells.reduce((total, cell) => total + cell.N, 0);
  // At a true precision of 0.9 (variance 0.09 per row), weighted by N, with each cell's finite-population
  // correction. An empty cell adds nothing; a cell with edges but no rows can't be estimated at all.
  const variance = essentialCells.reduce((total, cell) => (cell.N === 0 ? total : total + (cell.N / essentialN) ** 2 * (0.09 / cell.taken) * (1 - cell.taken / cell.N)), 0);
  const standardError = Math.sqrt(variance);
  return {
    essentialCells,
    essentialN,
    halfWidth: (1.96 * standardError).toFixed(2),
    missBelow: (0.9 - 1.96 * standardError).toFixed(2),
    essentialRows: essentialCells.reduce((total, cell) => total + cell.taken, 0),
    controlRows: sample.cells.filter((cell) => cell.id.startsWith("D")).reduce((total, cell) => total + cell.taken, 0),
    partRows: [1, 2].map((part) => sample.rows.filter((row) => row.part === part).length),
  };
}

const escapeCell = (text: unknown) => String(text).replace(/\|/g, "\\|");
const thousands = (value: number) => value.toLocaleString("en-US");

/** faculty-review-sample.md: the blind form. */
export function renderFacultyForm(sample: GoldSample, content: CompiledGraphContent): string {
  const skills = new Map(content.skills.map((skill) => [skill.id, skill]));
  const skillCell = (id: string) => `\`${id}\` ${escapeCell(skills.get(id)!.name)} (${skills.get(id)!.gradeLabel})`;
  const { partRows } = goldSampleFigures(sample);
  const parts = [
    { id: 1, title: "Part 1: school layer (the skill is taught in classes 5–12)", who: "a PU lecturer and a CBSE teacher, each on their own" },
    { id: 2, title: "Part 2: engineering layer (the skill is taught in BE semesters 1–2, or Additional Mathematics)", who: "RVCE mathematics faculty (two, each on their own, if possible)" },
  ];
  const total = sample.rows.length;
  let form = `# Faculty review: gold sample of ${total} prerequisite pairs

Cognify's knowledge graph says which maths skills a student needs before another one (plan §4.4). Three independent passes by a language model proposed and checked these links. Before the app relies on them, people who teach the material have to check a sample. This form is that sample: ${total} pairs of skills, chosen at random within groups so the whole graph can be judged from it (plan §4.4 step 7).

**For each row, decide whether the skill on the left needs the skill on the right first, and how much.** Judge the maths and how you teach it. Don't judge how any particular syllabus orders the chapters.

| Mark | Meaning |
|---|---|
| **E** | Essential: a student can't sensibly learn the left skill without the right one. |
| **H** | Helpful: the left skill is easier with the right one, but it can be learned without it. |
| **I** | Indirect: it is needed, but only through some other skill in between. Name that skill in the note if one comes to mind. |
| **N** | Not needed. |
| **R** | The other way round: the right skill needs the left one. |
| **?** | Can't judge (outside your area, or the skill isn't clear). Add a note. |

- Mark every row in your part on your own, without discussing it first. Two people marking the same part separately is what lets us measure agreement (Cohen's kappa).
- Some rows are deliberately pairs we think are *not* direct prerequisites, so expect to use I and N as well as E and H.
- What each skill covers is listed after the form (our own descriptions, by id). The name alone can be ambiguous, so check the description when in doubt.
- Please don't open the graph files or the build while marking: the form is blind on purpose.
- Allow about a minute a row: roughly ${partRows[0]} minutes for Part 1 and ${partRows[1]} for Part 2.

Reviewer: ______________________  Role and institution: ______________________  Date: ____________

`;
  for (const part of parts) {
    const rows = sample.rows.filter((row) => row.part === part.id);
    form += `## ${part.title}\n\nFor ${part.who}. ${rows.length} rows.\n\n| # | This skill… | …needs this one first? | Mark | Note |\n|---|---|---|---|---|\n`;
    for (const row of rows) form += `| ${row.number} | ${skillCell(row.skill)} | ${skillCell(row.requires)} | | |\n`;
    form += "\n";
  }
  const sampleSkillIds = [...new Set(sample.rows.flatMap((row) => [row.skill, row.requires]))].sort();
  form += `## What each skill covers\n\nOur own descriptions (plan §4.5), for the ${sampleSkillIds.length} skills that appear above.\n\n`;
  for (const id of sampleSkillIds) {
    const skill = skills.get(id)!;
    form += `- **\`${id}\`** ${escapeCell(skill.name)} (${skill.gradeLabel}). ${escapeCell(skill.description ?? "")}\n`;
  }
  form += `\n---\n\nSample \`${sample.sample}\`, drawn on ${sample.drawn} from graph build \`${sample.graphHash.slice(0, 19)}…\`. Return the marked form to whoever sent it. They hold the scoring key.\n`;
  return form;
}

/** faculty-review-key.md: what the graph says about each pair, and how to score the forms. */
export function renderFacultyKey(sample: GoldSample, content: CompiledGraphContent, essentialEdgeCount: number): string {
  const figures = goldSampleFigures(sample);
  const total = sample.rows.length;
  const control = (id: string) => sample.cells.find((cell) => cell.id === id);
  const passLabel = (passes: string) => passes.split("").join(" + ");
  const reducedEdgeCount = content.edges.length;
  let key = `# Faculty review: scoring key for the gold sample

**For whoever collects and scores the forms. Don't give this file to reviewers**: [faculty-review-sample.md](faculty-review-sample.md) is the blind form.

Sample \`${sample.sample}\`, ${total} pairs, drawn on ${sample.drawn} from graph build \`${sample.graphHash}\` (graph ${sample.graphLabel}). If the graph changes before the review, keep this key: it records what the graph said when the sample was drawn.

## How the sample was drawn

The ${thousands(reducedEdgeCount)} edges in the build were split into cells by how many of the three passes proposed them and how strong they are. Two control cells add pairs the graph says are *not* direct prerequisites, so that kappa has both kinds of answer to work with. Within each cell, the school and engineering layers get seats in proportion to their size (largest remainder), and the edges are taken in the order of sha256(\`${sample.sample}|<skill>|<prerequisite>\`), which is a fixed random order anyone can recompute. The form's row order is sha256(\`${sample.sample}|form|<skill>|<prerequisite>\`) within each part.

| Cell | What it holds | Graph says | Population N | Sampled n | of which school | Weight N/n |
|---|---|---|---|---|---|---|
`;
  for (const cell of sample.cells) key += `| ${cell.id} | ${cell.label} | ${cell.graph} | ${thousands(cell.N)} | ${cell.taken} | ${cell.school} | ${cell.taken > 0 ? (cell.N / cell.taken).toFixed(2) : "–"} |\n`;
  key += `| | **Total** | | ${thousands(sample.cells.reduce((sum, cell) => sum + cell.N, 0))} | ${total} | ${sample.rows.filter((row) => row.part === 1).length} | |

"Load-bearing" means the edge lies under many skills: its reach is 1 + the number of skills that depend on its dependent skill, directly or through others. Cell C1 is every essential edge that only one pass of three proposed. The ${control("D1")?.N ?? 0} implied pairs of D1 are edges a pass proposed that a longer chain already implies, so the build drops them; the graph's answer for them is **I**. D2 pairs share a cluster, the prerequisite is from the same or an earlier grade, no pass proposed the pair in either direction, there is no path between them, and they aren't listed as alternatives (relates_to). The graph's answer for them is **N**.

## Scoring

1. **Read each mark as a direct-prerequisite verdict.** E or H is *yes*; I, N and R are *no*; ? is left out. The graph's answer is *yes* for cells A1–C2 and *no* for D1 and D2. For the three-way comparison, the categories are E, H and *no*.
2. **Agreement between two reviewers of the same part.** Cohen's kappa on the yes/no verdict and on E/H/no, over the rows both marked (not ?). This is the inter-rater figure plan §4.4 asks for.
3. **Agreement between each reviewer and the graph.** Cohen's kappa on yes/no over all their rows. Because the cells were sampled at different rates, this is the kappa *of the sample*. For a population figure, weight each row by its cell's N/n.
4. **Precision of essential edges (target ≥ 0.9).** Over the rows the graph calls essential (cells ${figures.essentialCells.map((cell) => cell.id).join(", ").replace(/, ([^,]*)$/, " and $1")}, n = ${figures.essentialRows}), strict precision is the share marked E, and lenient precision the share marked E or H. The estimate for all ${thousands(essentialEdgeCount)} essential edges weights each cell by N: Σ N·p / Σ N, with N = ${figures.essentialCells.map((cell) => `${cell.N} (${cell.id})`).join(", ")}. At a true precision of 0.9, this weighted estimate has a 95% interval of about ±${figures.halfWidth}. That allows for the cells' sampling rates and for C1 being a census, so an estimate below ${figures.missBelow} means the target is missed.
5. **Does conf mean anything?** Compare the yes rate of cells A (both first passes), B (two of three) and C (one of three). If conf 0.9 edges aren't confirmed clearly more often than conf 0.5 ones, the learner model's conf scaling (plan §6.2) is doing nothing useful.
6. **Missed and indirect edges.** D2 rows marked E or H are edges every pass missed. D1 rows marked E or H mean either the reviewer wants the direct link or the chain in between is wrong; the chain is in the table below.
7. **After scoring**, the two reviewers of each part settle their differences. Their agreed answer is the gold label, and it goes back into the graph: an edge both reviewers reject is deleted, a strength they change is changed, and every skill they checked gets \`reviewed_by\`.

## The key

Reach is blank for the control cells. Passes: a = the skill authors, b = the independent second pass, c = the blind third pass on the disputed edges.

| # | Part | Cell | Skill | Needs | Graph | conf | Passes | Reach | Chain (D1) |
|---|---|---|---|---|---|---|---|---|---|
`;
  for (const row of [...sample.rows].sort((x, y) => x.number - y.number)) {
    key += `| ${row.number} | ${row.part} | ${row.cell} | \`${row.skill}\` | \`${row.requires}\` | ${row.graph} | ${row.conf ?? ""} | ${row.passes ? passLabel(row.passes) : "none"} | ${row.reach ?? ""} | ${row.via ? row.via.map((id) => `\`${id}\``).join(" → ") : ""} |\n`;
  }
  return key;
}

/** The sample as data (docs/graph/data/gold-v1.json): one row per line, so a diff shows what changed. */
export function goldSampleJson(sample: GoldSample): string {
  const lines = (records: readonly unknown[]) => records.map((record) => `    ${JSON.stringify(record)}`).join(",\n");
  return `{
  "about": "The faculty review's gold sample ${sample.sample} as data: the scoring key of docs/graph/faculty-review-key.md. Written with the forms by graphCli stats --faculty-sample; read by graphCli stats. Don't give it to reviewers.",
  "sample": ${JSON.stringify(sample.sample)},
  "drawn": ${JSON.stringify(sample.drawn)},
  "graphHash": ${JSON.stringify(sample.graphHash)},${sample.edgeHash ? `\n  "edgeHash": ${JSON.stringify(sample.edgeHash)},` : ""}
  "graphLabel": ${JSON.stringify(sample.graphLabel)},
  "cells": [
${lines(sample.cells)}
  ],
  "rows": [
${lines(sample.rows)}
  ]
}
`;
}

/** Reads docs/graph/data/gold-v1.json (as goldSampleJson writes it). Throws with a reason when it isn't one. */
export function parseGoldSample(text: string, file: string): GoldSample {
  const data = JSON.parse(text) as Partial<GoldSample>;
  if (typeof data.sample !== "string" || typeof data.drawn !== "string" || typeof data.graphHash !== "string" || !Array.isArray(data.cells) || !Array.isArray(data.rows)) {
    throw new Error(`${file} isn't a gold sample (it needs sample, drawn, graphHash, cells and rows)`);
  }
  return { sample: data.sample, drawn: data.drawn, graphHash: data.graphHash, edgeHash: data.edgeHash, graphLabel: data.graphLabel ?? "", cells: data.cells, rows: data.rows };
}
