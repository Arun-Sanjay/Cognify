// Prerequisite edges: merging independent passes (plan §4.4), cycles, and transitive
// reduction. An edge "A requires B" points from A to its prerequisite B.

import type { Edge, EdgeProposal } from "./types.js";

/** Confidence of an edge proposed by two or more independent passes, and by one (plan §4.4). */
export const confidenceFromSeveralPasses = 0.9;
export const confidenceFromOnePass = 0.5;

export const edgeKey = (skill: string, requires: string): string => `${skill} → ${requires}`;

/**
 * Merges every pass's proposals into one edge per (skill, prerequisite): conf 0.9 when two
 * or more passes proposed it, else 0.5; the strongest strength; the mean weight; every
 * rationale kept (in pass order, without repeats).
 */
export function mergeEdgeProposals(proposals: readonly EdgeProposal[]): Edge[] {
  const groups = new Map<string, EdgeProposal[]>();
  for (const proposal of proposals) {
    const key = edgeKey(proposal.skill, proposal.requires);
    const group = groups.get(key);
    if (group) group.push(proposal);
    else groups.set(key, [proposal]);
  }
  const edges: Edge[] = [];
  for (const group of groups.values()) {
    const ordered = [...group].sort((first, second) => first.pass.localeCompare(second.pass));
    const passes = [...new Set(ordered.map((proposal) => proposal.pass))];
    const rationales = [...new Set(ordered.map((proposal) => proposal.rationale.trim()).filter((rationale) => rationale.length > 0))];
    const weight = ordered.reduce((total, proposal) => total + proposal.weight, 0) / ordered.length;
    edges.push({
      skill: ordered[0].skill,
      requires: ordered[0].requires,
      strength: ordered.some((proposal) => proposal.strength === "essential") ? "essential" : "helpful",
      weight: Math.round(weight * 1000) / 1000,
      conf: passes.length >= 2 ? confidenceFromSeveralPasses : confidenceFromOnePass,
      passes,
      rationales,
      proposals: ordered,
    });
  }
  return edges.sort((first, second) => first.skill.localeCompare(second.skill) || first.requires.localeCompare(second.requires));
}

/** skill → its direct prerequisites. */
export function prerequisiteMap(edges: readonly Pick<Edge, "skill" | "requires">[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const edge of edges) {
    const list = map.get(edge.skill);
    if (list) list.push(edge.requires);
    else map.set(edge.skill, [edge.requires]);
  }
  for (const list of map.values()) list.sort();
  return map;
}

/**
 * Every cycle of "requires" edges, one path per strongly connected component, written
 * A → B → C → A (A requires B requires C requires A). Tarjan's algorithm, iteratively.
 */
export function findCycles(edges: readonly Pick<Edge, "skill" | "requires">[]): string[][] {
  const prerequisites = prerequisiteMap(edges);
  const nodes = [...new Set(edges.flatMap((edge) => [edge.skill, edge.requires]))].sort();
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;

  for (const start of nodes) {
    if (index.has(start)) continue;
    const work: Array<{ node: string; next: number }> = [{ node: start, next: 0 }];
    index.set(start, counter);
    lowLink.set(start, counter);
    counter += 1;
    stack.push(start);
    onStack.add(start);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const neighbours = prerequisites.get(frame.node) ?? [];
      if (frame.next < neighbours.length) {
        const neighbour = neighbours[frame.next];
        frame.next += 1;
        if (!index.has(neighbour)) {
          index.set(neighbour, counter);
          lowLink.set(neighbour, counter);
          counter += 1;
          stack.push(neighbour);
          onStack.add(neighbour);
          work.push({ node: neighbour, next: 0 });
        } else if (onStack.has(neighbour)) {
          lowLink.set(frame.node, Math.min(lowLink.get(frame.node)!, index.get(neighbour)!));
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1].node;
        lowLink.set(parent, Math.min(lowLink.get(parent)!, lowLink.get(frame.node)!));
      }
      if (lowLink.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        const selfLoop = component.length === 1 && (prerequisites.get(component[0]) ?? []).includes(component[0]);
        if (component.length > 1 || selfLoop) components.push(component.sort());
      }
    }
  }
  return components.map((component) => cyclePathWithin(component, prerequisites)).sort((first, second) => first[0].localeCompare(second[0]));
}

// A shortest cycle through the component's first node, by breadth-first search.
function cyclePathWithin(component: string[], prerequisites: Map<string, string[]>): string[] {
  const members = new Set(component);
  const start = component[0];
  const previous = new Map<string, string>();
  const queue = [start];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const neighbour of prerequisites.get(node) ?? []) {
      if (!members.has(neighbour)) continue;
      if (neighbour === start) {
        const path = [start];
        let step: string | undefined = node;
        const reversed: string[] = [];
        while (step !== undefined && step !== start) {
          reversed.push(step);
          step = previous.get(step);
        }
        return [...path, ...reversed.reverse(), start];
      }
      if (!previous.has(neighbour)) {
        previous.set(neighbour, node);
        queue.push(neighbour);
      }
    }
  }
  return [...component, start];
}

export interface RedundantEdge {
  edge: Edge;
  /** The longer path that already implies it: [skill, …, prerequisite]. */
  via: string[];
}

/**
 * Edges implied by a longer path (A requires C is redundant when A requires B and B
 * requires C). Removing them all gives the transitive reduction, which for an acyclic
 * graph is unique. Call only when there are no cycles.
 */
export function findRedundantEdges(edges: readonly Edge[]): RedundantEdge[] {
  const prerequisites = prerequisiteMap(edges);
  const descendantCache = new Map<string, Set<string>>();
  const reachableFrom = (node: string): Set<string> => {
    const cached = descendantCache.get(node);
    if (cached) return cached;
    const result = new Set<string>();
    for (const next of prerequisites.get(node) ?? []) {
      result.add(next);
      for (const further of reachableFrom(next)) result.add(further);
    }
    descendantCache.set(node, result);
    return result;
  };
  const redundant: RedundantEdge[] = [];
  for (const edge of edges) {
    const others = (prerequisites.get(edge.skill) ?? []).filter((prerequisite) => prerequisite !== edge.requires);
    const through = others.find((other) => reachableFrom(other).has(edge.requires));
    if (through === undefined) continue;
    redundant.push({ edge, via: [edge.skill, ...pathBetween(through, edge.requires, prerequisites)] });
  }
  return redundant;
}

function pathBetween(from: string, to: string, prerequisites: Map<string, string[]>): string[] {
  const previous = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const node = queue.shift()!;
    if (node === to) break;
    for (const next of prerequisites.get(node) ?? []) {
      if (previous.has(next)) continue;
      previous.set(next, node);
      queue.push(next);
    }
  }
  const path = [to];
  let step = to;
  while (step !== from) {
    step = previous.get(step)!;
    path.push(step);
  }
  return path.reverse();
}

/** Every skill `skill` depends on, directly or through others. */
export function ancestorsOf(skill: string, prerequisites: Map<string, string[]>): Set<string> {
  const result = new Set<string>();
  const queue = [skill];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const next of prerequisites.get(node) ?? []) {
      if (result.has(next)) continue;
      result.add(next);
      queue.push(next);
    }
  }
  return result;
}
