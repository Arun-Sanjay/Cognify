// The misconception explorer on Cognify's own graph: Sanath's page
// (graph/explorer/misconception_explorer.html) with the skills, questions and
// misconceptions of graph/build/graph.json, for whoever reviews the content.
// The shape (nodes, edges, adjacency, edge kinds) is the one his builder made
// for the web app's quiz bank.
//
//   npm run graph:explorer        writes graph/explorer/output/misconceptions.html
//
// It shows answers and worked solutions' misconceptions, so it's for authors
// and faculty, never for students.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CompiledGraphContent, CompiledItem } from "./compileGraph.js";
import { defaultGraphDirectory } from "./graphLocations.js";

type ExplorerNode = { id: string; kind: string; label: string; status?: string; source?: string };
type ExplorerEdge = { source: string; target: string; kind: string };
export type ExplorerGraph = {
  version: 1;
  nodes: ExplorerNode[];
  edges: ExplorerEdge[];
  /** Node id → positions in `edges`. */
  adjacency: Record<string, number[]>;
  /** The misconception whose whole path (question, answer, idea, remedy, practice) opens first. */
  exampleId: string | null;
};

type ExplorerSource = Pick<CompiledGraphContent, "strands" | "clusters" | "skills" | "edges" | "items">;

export function buildExplorerGraph(graph: ExplorerSource): ExplorerGraph {
  const nodes = new Map<string, ExplorerNode>();
  const edges: ExplorerEdge[] = [];
  const add = (node: ExplorerNode) => {
    if (nodes.has(node.id)) throw new Error(`two explorer nodes are called ${node.id}`);
    nodes.set(node.id, node);
    return node.id;
  };
  const link = (source: string, target: string, kind: string) => edges.push({ source, target, kind });
  const questionId = (item: CompiledItem) => `maths:question:${item.id}`;
  const misconceptionId = (id: string) => `maths:misconception:${id}`;

  for (const strand of graph.strands) add({ id: `maths:strand:${strand.id}`, kind: "subject", label: strand.name });
  for (const cluster of graph.clusters) {
    link(`maths:strand:${cluster.strand}`, add({ id: `maths:cluster:${cluster.id}`, kind: "topic", label: cluster.name }), "contains");
  }
  for (const skill of graph.skills) {
    const skillNode = add({ id: `maths:skill:${skill.id}`, kind: "concept", label: skill.name, source: `${skill.id} · ${skill.gradeLabel}` });
    link(`maths:cluster:${skill.cluster}`, skillNode, "contains");
    for (const misconception of skill.misconceptions) {
      const idea = add({ id: misconceptionId(misconception.id), kind: "misconception", label: misconception.text, source: misconception.id });
      link(skillNode, idea, "associated_with");
      link(idea, add({ id: `${idea}:remedy`, kind: "remediation", label: misconception.remediation }), "remediated_by");
    }
  }
  for (const edge of graph.edges) link(`maths:skill:${edge.requires}`, `maths:skill:${edge.skill}`, "prerequisite_of");
  for (const item of graph.items) {
    const question = add({ id: questionId(item), kind: "question", label: item.prompt, source: `${item.id} · ${item.kind}`, ...(item.needsReview ? { status: "needs review" } : {}) });
    link(question, `maths:skill:${item.skill}`, "tests");
    const shownByAnswer = new Set<string>();
    (item.choices ?? []).forEach((choice, index) => {
      if (!choice.misconception) return;
      const response = add({ id: `${question}:choice:${index + 1}`, kind: "response", label: `Chose $${choice.latex}$` });
      link(question, response, "has_response");
      link(response, misconceptionId(choice.misconception), "suggests");
      shownByAnswer.add(choice.misconception);
    });
    for (const id of item.misconceptions) {
      if (!shownByAnswer.has(id)) link(question, misconceptionId(id), "diagnostic_check");
      link(`${misconceptionId(id)}:remedy`, question, "practice_question");
    }
  }
  const adjacency: Record<string, number[]> = Object.fromEntries([...nodes.keys()].map((id) => [id, []]));
  edges.forEach((edge, position) => {
    for (const end of new Set([edge.source, edge.target])) {
      if (!adjacency[end]) throw new Error(`the explorer has no node ${end}`);
      adjacency[end].push(position);
    }
  });
  return { version: 1, nodes: [...nodes.values()], edges, adjacency, exampleId: exampleMisconception(graph.items) };
}

/** One that a wrong choice gives away and that another question practises. */
function exampleMisconception(items: readonly CompiledItem[]): string | null {
  for (const item of items) {
    for (const choice of item.choices ?? []) {
      const id = choice.misconception;
      if (id && items.some((other) => other.id !== item.id && other.misconceptions.includes(id))) return `maths:misconception:${id}`;
    }
  }
  return null;
}

/** The page with the graph inside it ("<" escaped, so no text in the graph can close the script tag). */
export function renderExplorer(template: string, graph: ExplorerGraph): string {
  return template.replace("__GRAPH__", () => JSON.stringify(graph).replaceAll("<", "\\u003c"));
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const compiled = JSON.parse(fs.readFileSync(path.join(defaultGraphDirectory, "build", "graph.json"), "utf8")) as CompiledGraphContent;
  const graph = buildExplorerGraph(compiled);
  const folder = path.join(defaultGraphDirectory, "explorer");
  const output = path.join(folder, "output", "misconceptions.html");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, renderExplorer(fs.readFileSync(path.join(folder, "misconception_explorer.html"), "utf8"), graph));
  console.log(`${graph.nodes.length} nodes, ${graph.edges.length} edges → ${output}`);
}
