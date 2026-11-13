// A compiled graph the size of the real one (about 400 skills), generated
// from a seed, for the commands' speed checks: 20 strands, 80 clusters,
// grades 6 to 14, about two prerequisites per skill (earlier skills only, so
// no cycles), three gradable items per skill (one mcq, two numeric), and one
// lateral route whose diploma taught the school skills and whose BE
// destination needs the top grades.

import type { CompiledGraphContent, CompiledItem, CompiledSkill } from "../../../src/graph/compileGraph.js";
import { gradeLabel } from "../../../src/graph/compileGraph.js";

export const largeGraphRouteId = "lateral-large";

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function largeGraphContent({ skillCount = 400, seed = 20261113 }: { skillCount?: number; seed?: number } = {}): CompiledGraphContent & { contentHash: string } {
  const random = seededRandom(seed);
  const strandCount = 20;
  const clusterCount = 80;
  const strands = Array.from({ length: strandCount }, (_, index) => ({ id: `S${index}`, name: `Strand ${index}` }));
  const skills: CompiledSkill[] = Array.from({ length: skillCount }, (_, index) => {
    const cluster = index % clusterCount;
    const grade = 6 + Math.floor((index / skillCount) * 9);
    return {
      id: `SK.${String(index).padStart(3, "0")}`,
      name: `Skill ${index}`,
      cluster: `C${cluster}`,
      strand: `S${cluster % strandCount}`,
      grade,
      gradeLabel: gradeLabel(grade),
      kind: "procedure",
      gateway: index % 37 === 0,
      tags: index < 20 ? ["foundation-root"] : [],
      misconceptions: [{ id: `MIS.SK.${index}`, text: `A wrong idea about skill ${index}.`, remediation: "Go back to the definition." }],
      alignments: [],
      provenance: "llm",
      confidence: 0.7,
      reviewedBy: null,
      version: 1,
      isStub: false,
    } as CompiledSkill;
  });
  const edges: CompiledGraphContent["edges"] = [];
  for (let index = 20; index < skillCount; index += 1) {
    const prerequisites = new Set<number>();
    const wanted = 1 + Math.floor(random() * 3);
    while (prerequisites.size < wanted) prerequisites.add(Math.max(0, index - 1 - Math.floor(random() * 40)));
    for (const prerequisite of prerequisites) {
      edges.push({
        skill: skills[index].id,
        requires: skills[prerequisite].id,
        strength: random() < 0.8 ? "essential" : "helpful",
        weight: Math.round((0.4 + random() * 0.6) * 100) / 100,
        conf: random() < 0.5 ? 0.9 : 0.5,
        passes: ["a"],
        rationales: ["generated"],
      });
    }
  }
  const clusters: CompiledGraphContent["clusters"] = Array.from({ length: clusterCount }, (_, index) => {
    const members = skills.filter((skill) => skill.cluster === `C${index}`);
    const grades = members.map((skill) => skill.grade);
    return {
      id: `C${index}`,
      name: `Cluster ${index}`,
      strand: `S${index % strandCount}`,
      skills: members.map((skill) => skill.id),
      stubCount: 0,
      grades: { lowest: Math.min(...grades), highest: Math.max(...grades) },
      gatewaySkills: members.filter((skill) => skill.gateway).map((skill) => skill.id),
      itemCount: members.length * 3,
      requiresClusters: [],
    };
  });
  const items: CompiledItem[] = [];
  for (const [index, skill] of skills.entries()) {
    const a = 2 + (index % 7);
    const b = 3 + (index % 5);
    items.push({
      id: `${skill.id}.I1`,
      skill: skill.id,
      kind: "mcq",
      difficulty: 1,
      prompt: `What is $${a} + ${b}$?`,
      choices: [
        { latex: String(a + b), correct: true },
        { latex: String(a * b), correct: false, misconception: `MIS.SK.${index}` },
        { latex: String(a + b + 1), correct: false },
        { latex: String(a - b), correct: false },
      ],
      solution: [`${a} + ${b} = ${a + b}`],
      verify: { type: "mcq", check: { type: "evaluate", expression: `${a} + ${b}` } },
      misconceptions: [`MIS.SK.${index}`],
      provenance: "llm",
      needsReview: false,
    });
    for (const [offset, difficulty] of [
      [2, 2],
      [3, 3],
    ] as const) {
      items.push({
        id: `${skill.id}.I${offset}`,
        skill: skill.id,
        kind: "numeric",
        difficulty,
        prompt: `Work out $${a} \\times ${b + offset}$.`,
        answer: String(a * (b + offset)),
        solution: [`${a} \\times ${b + offset}`, `= ${a * (b + offset)}`],
        verify: { type: "evaluate", expression: `${a} \\times ${b + offset}` },
        misconceptions: [],
        provenance: "llm",
        needsReview: false,
      });
    }
  }
  const schoolSkills = skills.filter((skill) => skill.grade <= 10);
  const beSkills = skills.filter((skill) => skill.grade >= 13);
  return {
    formatVersion: 1,
    contentHash: `sha256:large-${skillCount}-${seed}`,
    counts: {
      strands: strandCount,
      clusters: clusterCount,
      skills: skillCount,
      stubs: 0,
      edges: edges.length,
      edgesFromSeveralPasses: 0,
      redundantEdgesRemoved: 0,
      misconceptions: skillCount,
      items: items.length,
      manualItems: 0,
      frameworks: 2,
      units: 2,
      routes: 1,
    },
    strands,
    clusters,
    skills,
    edges,
    relatesTo: [],
    frameworks: [
      { id: "LARGE-DIPLOMA", board: "Large Board", name: "Large diploma mathematics", version: "1", level: "diploma", source: { title: "t", url: "https://example.org", retrieved: "2026-11-13" } },
      { id: "LARGE-BE", board: "Large University", name: "Large BE mathematics", version: "1", level: "be", source: { title: "t", url: "https://example.org", retrieved: "2026-11-13" } },
    ],
    units: [
      {
        id: "LARGE-DIPLOMA/U1",
        framework: "LARGE-DIPLOMA",
        courseCode: "LD1",
        semester: 1,
        unit: "1",
        title: "School skills",
        sectionRef: { doc: "Large diploma" },
        covers: schoolSkills.map((skill, order) => ({ skill: skill.id, depth: "core", order: order + 1 })),
      },
      {
        id: "LARGE-BE/U1",
        framework: "LARGE-BE",
        courseCode: "LB1",
        semester: 1,
        unit: "1",
        title: "First-year skills",
        sectionRef: { doc: "Large BE" },
        covers: beSkills.map((skill, order) => ({ skill: skill.id, depth: "core", order: order + 1 })),
      },
    ],
    routes: [
      {
        id: largeGraphRouteId,
        name: "Large diploma to large BE",
        track: "lateral",
        origin: ["LARGE-DIPLOMA"],
        destination: ["LARGE-BE"],
        originScopes: [{ framework: "LARGE-DIPLOMA" }],
        destinationScopes: [{ framework: "LARGE-BE" }],
        originUnits: ["LARGE-DIPLOMA/U1"],
        destinationUnits: ["LARGE-BE/U1"],
        destinationSkills: beSkills.map((skill) => skill.id),
        priors: [],
      },
    ],
    items,
  } as CompiledGraphContent & { contentHash: string };
}
