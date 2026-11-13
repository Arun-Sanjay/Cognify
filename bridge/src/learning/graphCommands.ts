// graph_get: the app's view of the compiled graph (docs/learning-protocol.md
// "graph_get"): strands, clusters, skills (with their grade label and how
// many items code can grade), edges and routes, enough for the Map to draw
// and every screen to look names up. Never fails for a missing graph: the
// status says so and the view is null. The app sends the content hash it
// already has, so an unchanged graph costs one small reply.

import type { LearningCommandContext } from "./learningCommands.js";
import type { GraphGetCommand, GraphGetReply, LearningGraphView } from "./learningProtocol.js";
import type { LearningGraph } from "./learningRuntime.js";

// A loaded graph never changes (a reload makes a new LearningGraph), so its view is built once.
const viewsByGraph = new WeakMap<LearningGraph, LearningGraphView>();

export function learningGraphView(graph: LearningGraph): LearningGraphView {
  const cached = viewsByGraph.get(graph);
  if (cached) return cached;
  const { content } = graph;
  const view: LearningGraphView = {
    contentHash: graph.contentHash,
    graphVersion: graph.graphVersion,
    strands: content.strands.map((strand) => {
      const clusters = content.clusters.filter((cluster) => cluster.strand === strand.id);
      return {
        strandId: strand.id,
        name: strand.name,
        clusterIds: clusters.map((cluster) => cluster.id),
        skillCount: content.skills.filter((skill) => skill.strand === strand.id).length,
      };
    }),
    clusters: content.clusters.map((cluster) => ({
      clusterId: cluster.id,
      name: cluster.name,
      strandId: cluster.strand,
      skillIds: [...cluster.skills],
      lowestGrade: cluster.grades?.lowest ?? null,
      highestGrade: cluster.grades?.highest ?? null,
      gatewaySkillIds: [...cluster.gatewaySkills],
    })),
    skills: content.skills.map((skill) => ({
      skillId: skill.id,
      name: skill.name,
      clusterId: skill.cluster,
      strandId: skill.strand,
      grade: skill.grade,
      gradeLabel: skill.gradeLabel,
      kind: skill.kind,
      gateway: skill.gateway,
      description: skill.description ?? null,
      isStub: skill.isStub,
      itemCount: graph.gradableItemsForSkill(skill.id).length,
    })),
    edges: content.edges.map((edge) => ({
      skillId: edge.skill,
      prerequisiteSkillId: edge.requires,
      strength: edge.strength,
      weight: edge.weight,
      conf: edge.conf,
    })),
    routes: content.routes.map((route) => ({ routeId: route.id, name: route.name, track: route.track })),
  };
  viewsByGraph.set(graph, view);
  return view;
}

export function handleGraphGet(command: GraphGetCommand, context: LearningCommandContext): GraphGetReply {
  const { runtime } = context;
  const graph = runtime.graph;
  if (!graph) return { graph: runtime.graphStatus, view: null, unchanged: false };
  if (command.knownContentHash && command.knownContentHash === graph.contentHash) return { graph: runtime.graphStatus, view: null, unchanged: true };
  return { graph: runtime.graphStatus, view: learningGraphView(graph), unchanged: false };
}
