// graph/build/nodes.jsonl and relationships.jsonl in the record shape of the Learning
// Commons Knowledge Graph's JSONL export (CZI; docs.learningcommons.org/knowledge-graph,
// "Local files" and "Common relationship properties"), so the two can be loaded side by side:
//
//   node:         {"type":"node","identifier":…,"labels":[…],"properties":{…}}
//   relationship: {"type":"relationship","identifier":…,"label":…,"properties":{relationshipType,
//                  sourceEntity, sourceEntityKey, sourceEntityValue, targetEntity, targetEntityKey,
//                  targetEntityValue, …},"source_identifier":…,"source_labels":[…],
//                  "target_identifier":…,"target_labels":[…]}
//
// Our labels are our own entities (Skill, not their LearningComponent); hasChild and
// relatesTo mean what they mean there. Identifiers are our readable ids, not UUIDs, so
// diffs of the build stay reviewable. No timestamps, so a rebuild of the same source is
// byte-for-byte the same.

import type { CompiledGraphContent, CompiledRouteScope } from "./compileGraph.js";

export const exportProvider = "Cognify";

type Properties = Record<string, unknown>;

interface NodeRecord {
  type: "node";
  identifier: string;
  labels: string[];
  properties: Properties;
}

interface RelationshipRecord {
  type: "relationship";
  identifier: string;
  label: string;
  properties: Properties;
  source_identifier: string;
  source_labels: string[];
  target_identifier: string;
  target_labels: string[];
}

function node(label: string, identifier: string, properties: Properties): NodeRecord {
  return { type: "node", identifier, labels: [label], properties: { identifier, ...withoutUndefined(properties), provider: exportProvider } };
}

function relationship(
  label: string,
  sourceLabel: string,
  source: string,
  targetLabel: string,
  target: string,
  properties: Properties = {},
): RelationshipRecord {
  return {
    type: "relationship",
    identifier: `${label}:${source}->${target}`,
    label,
    properties: {
      relationshipType: label,
      sourceEntity: sourceLabel,
      sourceEntityKey: "identifier",
      sourceEntityValue: source,
      targetEntity: targetLabel,
      targetEntityKey: "identifier",
      targetEntityValue: target,
      ...withoutUndefined(properties),
      provider: exportProvider,
    },
    source_identifier: source,
    source_labels: [sourceLabel],
    target_identifier: target,
    target_labels: [targetLabel],
  };
}

function withoutUndefined(properties: Properties): Properties {
  return Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined));
}

/** The two JSONL files' text (one record per line, trailing newline). */
export function learningCommonsExport(graph: CompiledGraphContent): { nodes: string; relationships: string } {
  const nodes: NodeRecord[] = [];
  const relationships: RelationshipRecord[] = [];

  for (const strand of graph.strands) nodes.push(node("Strand", strand.id, { name: strand.name }));
  for (const cluster of graph.clusters) {
    nodes.push(node("Cluster", cluster.id, { name: cluster.name, strand: cluster.strand }));
    relationships.push(relationship("hasChild", "Strand", cluster.strand, "Cluster", cluster.id));
  }
  for (const skill of graph.skills) {
    const { misconceptions, ...properties } = skill;
    nodes.push(node("Skill", skill.id, { ...properties, id: undefined }));
    relationships.push(relationship("hasChild", "Cluster", skill.cluster, "Skill", skill.id));
    for (const misconception of misconceptions) {
      nodes.push(node("Misconception", misconception.id, { description: misconception.text, remediation: misconception.remediation, skill: skill.id }));
      relationships.push(relationship("hinders", "Misconception", misconception.id, "Skill", skill.id));
    }
  }
  for (const edge of graph.edges) {
    relationships.push(
      relationship("requires", "Skill", edge.skill, "Skill", edge.requires, {
        strength: edge.strength,
        weight: edge.weight,
        conf: edge.conf,
        passes: edge.passes,
        rationale: edge.rationales.join(" | "),
      }),
    );
  }
  for (const [first, second] of graph.relatesTo) relationships.push(relationship("relatesTo", "Skill", first, "Skill", second));
  for (const framework of graph.frameworks) nodes.push(node("Framework", framework.id, { ...framework, id: undefined }));
  for (const unit of graph.units) {
    const { covers, ...properties } = unit;
    nodes.push(node("CurriculumUnit", unit.id, { ...properties, id: undefined }));
    relationships.push(relationship("hasChild", "Framework", unit.framework, "CurriculumUnit", unit.id));
    for (const coverage of covers) relationships.push(relationship("covers", "CurriculumUnit", unit.id, "Skill", coverage.skill, { depth: coverage.depth, order: coverage.order }));
  }
  for (const route of graph.routes) {
    nodes.push(node("Route", route.id, { name: route.name, track: route.track }));
    // One relationship per framework; a class or semester bound is a property ("9-10"), several if it's named twice.
    const bounds = (scopes: CompiledRouteScope[] | undefined, framework: string): string[] | undefined => {
      const named = (scopes ?? []).filter((scope) => scope.framework === framework);
      const written = named.filter((scope) => scope.from !== undefined || scope.to !== undefined);
      return written.length === 0 || written.length < named.length ? undefined : written.map((scope) => (scope.from === scope.to ? `${scope.from}` : `${scope.from ?? ""}-${scope.to ?? ""}`));
    };
    for (const framework of route.origin) relationships.push(relationship("hasOrigin", "Route", route.id, "Framework", framework, { bounds: bounds(route.originScopes, framework) }));
    for (const framework of route.destination) relationships.push(relationship("hasDestination", "Route", route.id, "Framework", framework, { bounds: bounds(route.destinationScopes, framework) }));
  }
  for (const item of graph.items) {
    nodes.push(node("Item", item.id, { ...item, id: undefined }));
    relationships.push(relationship("assesses", "Item", item.id, "Skill", item.skill));
    for (const misconception of item.misconceptions) relationships.push(relationship("targets", "Item", item.id, "Misconception", misconception));
  }

  const toLines = (records: unknown[]) => records.map((record) => JSON.stringify(record)).join("\n") + (records.length > 0 ? "\n" : "");
  return { nodes: toLines(nodes), relationships: toLines(relationships) };
}
