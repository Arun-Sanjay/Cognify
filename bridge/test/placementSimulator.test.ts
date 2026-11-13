// Offline checks of the placement simulator (learner/simulator/): synthetic
// graphs shaped like the v1 route, synthetic students consistent with the
// prerequisite structure, the response model, determinism with a seed, the
// compiled-graph adapter, the tuning's choice rule, and the CLI's report.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { learnerModelParameters } from "../src/learner/learnerParameters.js";
import { placementParameters } from "../src/learner/placement.js";
import { readCompiledGraph, worldFromCompiledGraph, type CompiledGraphForSimulation } from "../src/learner/simulator/compiledGraphAdapter.js";
import { describeGraphShape, topologicalSkillOrder } from "../src/learner/simulator/graphShape.js";
import { prepareCohort, routePriorScenario, runPlacementSimulation } from "../src/learner/simulator/placementSimulation.js";
import { chooseBestCandidate, type EvaluatedCandidate } from "../src/learner/simulator/placementTuning.js";
import { runSimulateCli } from "../src/learner/simulator/simulateCli.js";
import { generateSyntheticWorld } from "../src/learner/simulator/syntheticGraph.js";
import {
  generateSyntheticStudent,
  simulatedResponse,
  studentProfiles,
  trueEssentialPrerequisites,
  trueItemParameters,
} from "../src/learner/simulator/syntheticStudents.js";
import type { ProfileSummary } from "../src/learner/simulator/placementSimulation.js";

test("synthetic graphs are shaped like the v1 lateral-entry route", () => {
  for (const seed of [1, 2]) {
    const world = generateSyntheticWorld({ seed });
    const shape = describeGraphShape(world);
    assert.ok(shape.skills >= 330 && shape.skills <= 370, `skills ${shape.skills}`);
    assert.ok(shape.clusters >= 100 && shape.clusters <= 120, `clusters ${shape.clusters}`);
    assert.deepEqual([shape.skillsByGrade[0].grade, shape.skillsByGrade.at(-1)!.grade], [6, 14]);
    assert.ok(shape.meanPrerequisites >= 1.5 && shape.meanPrerequisites <= 2, `prerequisites ${shape.meanPrerequisites}`);
    assert.ok(shape.maxPrerequisites <= 4);
    assert.ok(shape.maxDepth >= 8 && shape.maxDepth <= 10, `depth ${shape.maxDepth}`);
    // The goals are first-year BE, and nearly the whole graph leads to them.
    assert.ok(shape.goals > 0 && world.graph.route(world.routeId)!.goalSkillIds.every((skillId) => world.graph.skill(skillId)!.grade >= 13));
    assert.ok(shape.scope >= 0.75 * shape.skills, `scope ${shape.scope}`);
    assert.equal(topologicalSkillOrder(world.graph).length, shape.skills);
  }
  assert.deepEqual(generateSyntheticWorld({ seed: 4 }).data, generateSyntheticWorld({ seed: 4 }).data);
  assert.notDeepEqual(generateSyntheticWorld({ seed: 4 }).data.requires, generateSyntheticWorld({ seed: 5 }).data.requires);
});

test("a student's true knowledge is closed under the real essential prerequisites (before noise)", () => {
  const world = generateSyntheticWorld({ seed: 1 });
  const real = trueEssentialPrerequisites(world, 3);
  // Each real edge is one of the graph's essential edges.
  for (const [skillId, prerequisites] of real) {
    for (const prerequisiteId of prerequisites) {
      assert.ok(world.graph.prerequisites(skillId).some((edge) => edge.skillId === prerequisiteId && edge.strength === "essential"));
    }
  }
  for (const profile of Object.values(studentProfiles)) {
    const student = generateSyntheticStudent(world, { ...profile, truthNoise: 0 }, `closed/${profile.name}`, 3, real);
    for (const skillId of student.knownSkillIds) {
      for (const prerequisiteId of real.get(skillId)!) assert.ok(student.knownSkillIds.has(prerequisiteId), `${profile.name}: ${skillId} without ${prerequisiteId}`);
    }
  }
  // The profiles differ the way they should.
  const knownShare = (name: keyof typeof studentProfiles) =>
    generateSyntheticStudent(world, studentProfiles[name], `share/${name}`, 3, real).knownSkillIds.size / world.graph.skills().length;
  assert.ok(knownShare("strong") > knownShare("lateral-entrant"));
  assert.ok(knownShare("lateral-entrant") > knownShare("weak-foundations"));
});

test("the class-8 gap wipes out whole class-8 clusters and everything that really needs them", () => {
  const world = generateSyntheticWorld({ seed: 2 });
  const real = trueEssentialPrerequisites(world, 5);
  const student = generateSyntheticStudent(world, { ...studentProfiles["weak-foundations"], truthNoise: 0 }, "gap/1", 5, real);
  assert.equal(student.gapClusterIds.length, 2);
  for (const clusterId of student.gapClusterIds) {
    const members = world.graph.skills().filter((skill) => skill.cluster === clusterId);
    assert.ok(members.length > 0 && members.every((skill) => skill.grade === 8));
    for (const member of members) assert.equal(student.knownSkillIds.has(member.skillId), false);
  }
  const wiped = new Set(world.graph.skills().filter((skill) => student.gapClusterIds.includes(skill.cluster)).map((skill) => skill.skillId));
  for (const skillId of topologicalSkillOrder(world.graph)) {
    if (real.get(skillId)!.some((prerequisiteId) => wiped.has(prerequisiteId))) wiped.add(skillId);
  }
  for (const skillId of wiped) assert.equal(student.knownSkillIds.has(skillId), false, skillId);
});

test("answers follow the item's guess and slip, and a student gives the same answer to the same item every time", () => {
  const world = generateSyntheticWorld({ seed: 1 });
  const itemTruth = trueItemParameters(world, 8);
  const items = world.graph.skills().flatMap((skill) => world.itemBank.itemsForSkill(skill.skillId));
  const everyoneKnows = { studentKey: "knows", profile: { ...studentProfiles["lateral-entrant"], dontKnowIfKnown: 0 }, knownSkillIds: new Set(world.graph.skills().map((skill) => skill.skillId)), gapClusterIds: [] };
  const nobodyKnows = { ...everyoneKnows, studentKey: "doesn't", profile: { ...everyoneKnows.profile, dontKnowIfUnknown: 0 }, knownSkillIds: new Set<string>() };
  const share = (student: typeof everyoneKnows, kinds: readonly string[]) => {
    const asked = items.filter((item) => kinds.includes(item.itemKind));
    return asked.filter((item) => simulatedResponse(student, item, itemTruth.get(item.itemId)!, 8).outcome === "correct").length / asked.length;
  };
  const meanOf = (kinds: readonly string[], field: "guess" | "slip") => {
    const values = items.filter((item) => kinds.includes(item.itemKind)).map((item) => itemTruth.get(item.itemId)![field]);
    return values.reduce((total, value) => total + value, 0) / values.length;
  };
  // Known: right unless they slip; unknown: right only by a guess (about one in four on an MCQ, rarely on a typed answer).
  assert.ok(Math.abs(share(everyoneKnows, ["numeric", "expression"]) - (1 - meanOf(["numeric", "expression"], "slip"))) < 0.04);
  assert.ok(Math.abs(share(nobodyKnows, ["mcq"]) - meanOf(["mcq"], "guess")) < 0.05);
  assert.ok(share(nobodyKnows, ["numeric", "expression"]) < 0.08);
  const item = items[0];
  assert.deepEqual(simulatedResponse(everyoneKnows, item, itemTruth.get(item.itemId)!, 8), simulatedResponse(everyoneKnows, item, itemTruth.get(item.itemId)!, 8));
  // "I don't know" is always c = 0.
  const unsure = { ...nobodyKnows, profile: { ...nobodyKnows.profile, dontKnowIfUnknown: 1 } };
  assert.deepEqual(simulatedResponse(unsure, item, itemTruth.get(item.itemId)!, 8), { outcome: "dont-know", gradedCorrectness: 0 });
});

test("a simulation is deterministic with a seed, and its shares add up", () => {
  const worlds = [generateSyntheticWorld({ seed: 1 })];
  const settings = {
    modelParameters: learnerModelParameters({ placementPropagation: { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 } }),
    placementParameters: placementParameters({ maxQuestions: 8, clusterLevel: { maxQuestions: 2 } }),
    priors: routePriorScenario,
  };
  const run = () => runPlacementSimulation(prepareCohort({ worlds, profiles: Object.values(studentProfiles), studentsPerProfile: 2, seed: 99 }), settings, 99);
  const first = run();
  const second = run();
  assert.deepEqual(first.placements, second.placements);
  assert.deepEqual(first.profiles, second.profiles);
  assert.equal(first.profiles.length, 4);
  for (const placement of first.placements) {
    assert.ok(placement.questions <= 8);
    assert.ok(Math.abs(placement.correctShare + placement.wrongShare - placement.classifiedShare) < 1e-12);
    assert.ok(Math.abs(placement.falseKnownShare + placement.falseUnknownShare - placement.wrongShare) < 1e-12);
    assert.ok(placement.heldOut !== null, "every test asks its held-out question");
  }
  const other = runPlacementSimulation(prepareCohort({ worlds, profiles: Object.values(studentProfiles), studentsPerProfile: 2, seed: 100 }), settings, 100);
  assert.notDeepEqual(other.placements, first.placements);
});

/** A tiny compiled graph: three skills over two clusters, a diploma and a BE framework, a route and items. */
function miniCompiledGraph(): CompiledGraphForSimulation {
  return {
    formatVersion: 1,
    contentHash: "sha256:0123456789abcdef",
    clusters: [
      { id: "ALG.LIN", strand: "ALG" },
      { id: "LA.MAT", strand: "LA" },
    ],
    skills: [
      { id: "ALG.LIN.SOLVE", name: "Solve a linear equation", cluster: "ALG.LIN", grade: 8, gateway: false },
      { id: "ALG.LIN.SYSTEM", name: "Solve two linear equations", cluster: "ALG.LIN", grade: 10, gateway: false },
      { id: "LA.MAT.RANK", name: "Find a matrix's rank", cluster: "LA.MAT", grade: 13, gateway: true },
    ],
    edges: [
      { skill: "ALG.LIN.SYSTEM", requires: "ALG.LIN.SOLVE", strength: "essential", weight: 1, conf: 0.9 },
      { skill: "LA.MAT.RANK", requires: "ALG.LIN.SYSTEM", strength: "essential", weight: 0.8, conf: 0.5 },
    ],
    units: [
      { framework: "DTE-C20", covers: [{ skill: "ALG.LIN.SYSTEM", depth: "core", order: 1 }] },
      { framework: "VTU-2025", covers: [{ skill: "LA.MAT.RANK", depth: "core", order: 1 }] },
    ],
    routes: [{ id: "lateral-c20", track: "lateral", origin: ["DTE-C20"], destination: ["VTU-2025"] }],
    items: [
      { id: "ALG.LIN.SOLVE.I1", skill: "ALG.LIN.SOLVE", kind: "numeric" },
      { id: "ALG.LIN.SYSTEM.I1", skill: "ALG.LIN.SYSTEM", kind: "mcq", choices: [1, 2, 3, 4, 5] },
      { id: "LA.MAT.RANK.I1", skill: "LA.MAT.RANK", kind: "numeric" },
      { id: "LA.MAT.RANK.I2", skill: "LA.MAT.RANK", kind: "worked", needsReview: true },
    ],
  };
}

test("compiled graph: a complete graph is used as it is", () => {
  const { world, filled, realEdges, realItems } = worldFromCompiledGraph(miniCompiledGraph(), { fill: true, seed: 1 });
  assert.deepEqual(filled, []);
  assert.equal(realEdges, 2);
  assert.equal(realItems, 3);
  assert.equal(world.routeId, "lateral-c20");
  assert.equal(world.track, "diploma-to-engineering");
  assert.equal(world.graph.graphVersion, "sha256:0123456789abcdef");
  assert.deepEqual(world.graph.route("lateral-c20")!.goalSkillIds, ["LA.MAT.RANK"]);
  assert.deepEqual(world.graph.prerequisites("LA.MAT.RANK").map((edge) => [edge.skillId, edge.conf, edge.weight]), [["ALG.LIN.SYSTEM", 0.5, 0.8]]);
  assert.equal(world.itemBank.item("ALG.LIN.SYSTEM.I1")!.guessOverride, 0.2);
  assert.equal(world.itemBank.item("LA.MAT.RANK.I2"), undefined);
  assert.match(world.name, /^real graph \(01234567\)$/);
});

test("compiled graph: a skeleton still being written is filled in, and says what was filled", () => {
  const skeleton = { ...miniCompiledGraph(), edges: [], units: [], routes: [], items: [] };
  const { world, filled } = worldFromCompiledGraph(skeleton, { fill: true, seed: 1 });
  assert.equal(filled.length, 3);
  assert.match(filled.join("\n"), /prerequisite edges/);
  assert.match(filled.join("\n"), /route coverage/);
  assert.match(filled.join("\n"), /items for 3 of 3/);
  // The real skills, clusters and grades; synthetic edges only from lower grades; BE skills are the goals.
  assert.deepEqual(world.graph.skills().map((skill) => skill.skillId), ["ALG.LIN.SOLVE", "ALG.LIN.SYSTEM", "LA.MAT.RANK"]);
  for (const skill of world.graph.skills()) {
    for (const edge of world.graph.prerequisites(skill.skillId)) assert.ok(world.graph.skill(edge.skillId)!.grade <= skill.grade);
  }
  assert.deepEqual(world.graph.route(world.routeId)!.goalSkillIds, ["LA.MAT.RANK"]);
  assert.match(world.name, /filled in/);
  assert.throws(() => worldFromCompiledGraph(skeleton, { fill: false, seed: 1 }), /no edges yet/);
  assert.throws(() => worldFromCompiledGraph(miniCompiledGraph(), { fill: true, seed: 1, routeId: "nope" }), /no route nope/);
});

test("compiled graph: a missing file is no graph yet; another format is refused", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-simulator-test-"));
  process.on("exit", () => fs.rmSync(folder, { recursive: true, force: true }));
  assert.equal(readCompiledGraph(path.join(folder, "graph.json")), undefined);
  fs.writeFileSync(path.join(folder, "v2.json"), JSON.stringify({ ...miniCompiledGraph(), formatVersion: 2 }));
  assert.throws(() => readCompiledGraph(path.join(folder, "v2.json")), /graph format 2/);
  fs.writeFileSync(path.join(folder, "v1.json"), JSON.stringify(miniCompiledGraph()));
  assert.equal(readCompiledGraph(path.join(folder, "v1.json"))!.skills.length, 3);
});

/** A candidate with the given per-profile classified shares and accuracies. */
function candidate(label: string, profiles: [classified: number, accuracy: number][], questions = 30): EvaluatedCandidate {
  const summary = (name: string, classified: number, accuracy: number) => ({ profile: name, meanClassifiedShare: classified, meanAccuracy: accuracy, meanQuestions: questions }) as ProfileSummary;
  const meanClassified = profiles.reduce((total, [classified]) => total + classified, 0) / profiles.length;
  const meanAccuracy = profiles.reduce((total, [, accuracy]) => total + accuracy, 0) / profiles.length;
  return {
    candidate: { label },
    modelParameters: learnerModelParameters(),
    placementParameters: placementParameters(),
    profiles: profiles.map(([classified, accuracy], index) => summary(`p${index}`, classified, accuracy)),
    overall: summary("all", meanClassified, meanAccuracy),
    feasible: profiles.every(([, accuracy]) => accuracy >= 0.85),
    milliseconds: 0,
  };
}

test("tuning picks the most-classifying setting whose every profile keeps 85% accuracy", () => {
  const options = [
    candidate("careful", [[0.4, 0.92], [0.42, 0.9]]),
    candidate("bold", [[0.6, 0.88], [0.62, 0.84]]), // one profile under 85%
    candidate("good", [[0.5, 0.88], [0.52, 0.86]]),
  ];
  assert.equal(chooseBestCandidate(options), 2);
  // Within a point, fewer questions win…
  assert.equal(chooseBestCandidate([candidate("long", [[0.5, 0.9]], 30), candidate("short", [[0.493, 0.9]], 24)]), 1);
  // …unless one of them is the current value, which stays on a difference that small, and goes on a bigger one.
  assert.equal(chooseBestCandidate([candidate("plan", [[0.495, 0.9]]), candidate("new", [[0.503, 0.9]])], 0), 0);
  assert.equal(chooseBestCandidate([candidate("plan", [[0.48, 0.9]]), candidate("new", [[0.503, 0.9]])], 0), 1);
  // Nothing feasible: the best worst-profile accuracy.
  assert.equal(chooseBestCandidate([candidate("a", [[0.6, 0.8], [0.6, 0.83]]), candidate("b", [[0.5, 0.84], [0.5, 0.82]])]), 1);
});

test("the CLI's quick run writes the whole report", async () => {
  let output = "";
  const errors: string[] = [];
  const exitCode = await runSimulateCli(["--quick", "--tuning-students", "1", "--students", "1", "--graph-json", path.join(os.tmpdir(), "no-such-graph.json")], {
    writeTextFile: async () => assert.fail("no --out was given"),
    writeOutput: (text) => {
      output += text;
    },
    writeError: (text) => {
      errors.push(text);
    },
    today: () => "2026-11-13",
    seconds: () => 0,
  });
  assert.equal(exitCode, 0);
  for (const heading of ["# Placement test: tuning by simulation", "## Summary", "## Method", "## What was tried", "## Results on the evaluation graphs", "## Chosen defaults", "## Limitations"]) {
    assert.ok(output.includes(heading), heading);
  }
  assert.match(output, /not built yet/);
  assert.equal(await runSimulateCli(["--students", "zero"], { writeTextFile: async () => {}, writeOutput: () => {}, writeError: () => {}, today: () => "", seconds: () => 0 }), 2);
});
