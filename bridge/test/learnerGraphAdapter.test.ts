// Offline checks of the adapter from the knowledge graph's records
// (bridge/src/graph/types.ts) to the learner's graph view.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  learnerGraphDataFromKnowledgeGraph,
  learnerGraphViewFromKnowledgeGraph,
  learnerTrackForRouteTrack,
  type KnowledgeGraphForLearner,
} from "../src/learner/graphAdapter.js";
import { routePriorsForStudent } from "../src/learner/priors.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";

/** Two diploma units, one VTU unit, one route between them. */
function miniKnowledgeGraph(): KnowledgeGraphForLearner {
  return {
    skills: [
      { id: "ALG.LINEAR", name: "Solve a linear equation", cluster: "ALG.EQUATIONS", grade: 8, gateway: false },
      { id: "CALC.LIMIT", name: "Evaluate a limit", cluster: "CALC.LIMITS", grade: 11, gateway: false },
      { id: "CALC.DERIV", name: "Differentiate from first principles", cluster: "CALC.DERIVATIVES", grade: 12, gateway: true },
      { id: "BE.PARTIAL", name: "Find partial derivatives", cluster: "CALC.MULTIVARIABLE", grade: 13, gateway: false },
    ],
    clusters: [
      { id: "ALG.EQUATIONS", strand: "algebra" },
      { id: "CALC.LIMITS", strand: "calculus" },
      { id: "CALC.DERIVATIVES", strand: "calculus" },
      { id: "CALC.MULTIVARIABLE", strand: "calculus" },
    ],
    edges: [
      { skill: "CALC.DERIV", requires: "CALC.LIMIT", strength: "essential", weight: 0.8, conf: 0.9 },
      { skill: "BE.PARTIAL", requires: "CALC.DERIV", strength: "essential", weight: 1, conf: 0.5 },
      { skill: "CALC.LIMIT", requires: "ALG.LINEAR", strength: "helpful", weight: 0.4, conf: 0.5 },
    ],
    units: [
      { framework: "DTE-C20", covers: [{ skill: "ALG.LINEAR", depth: "core", order: 1 }, { skill: "CALC.LIMIT", depth: "intro", order: 2 }] },
      { framework: "DTE-C20", covers: [{ skill: "CALC.DERIV", depth: "core", order: 1 }, { skill: "CALC.LIMIT", depth: "intro", order: 2 }] },
      {
        framework: "VTU-2025",
        covers: [
          { skill: "CALC.LIMIT", depth: "core", order: 1 },
          { skill: "CALC.DERIV", depth: "extended", order: 2 },
          { skill: "BE.PARTIAL", depth: "core", order: 3 },
        ],
      },
      { framework: "CBSE-2026-27", covers: [{ skill: "ALG.LINEAR", depth: "extended", order: 1 }] },
    ],
    routes: [{ id: "c20-to-vtu", track: "lateral", origin: ["DTE-C20"], destination: ["VTU-2025"] }],
  };
}

test("skills take their strand from their cluster, and edges keep strength, weight and conf", () => {
  const graph = learnerGraphViewFromKnowledgeGraph(miniKnowledgeGraph());
  assert.deepEqual(graph.skill("CALC.DERIV"), {
    skillId: "CALC.DERIV",
    name: "Differentiate from first principles",
    grade: 12,
    gateway: true,
    strand: "calculus",
    cluster: "CALC.DERIVATIVES",
  });
  assert.deepEqual(graph.prerequisites("CALC.DERIV"), [{ skillId: "CALC.LIMIT", conf: 0.9, weight: 0.8, strength: "essential" }]);
  assert.deepEqual(graph.dependents("ALG.LINEAR"), [{ skillId: "CALC.LIMIT", conf: 0.5, weight: 0.4, strength: "helpful" }]);
});

test("a route's coverage is the deepest depth on each side, and its goals what the destination teaches at core", () => {
  const route = learnerGraphViewFromKnowledgeGraph(miniKnowledgeGraph()).route("c20-to-vtu")!;
  assert.deepEqual(Object.fromEntries(route.coverageBySkillId), {
    "ALG.LINEAR": { origin: "core", destination: "none" },
    "CALC.LIMIT": { origin: "intro", destination: "core" },
    "CALC.DERIV": { origin: "core", destination: "extended" },
    "BE.PARTIAL": { origin: "none", destination: "core" },
  });
  assert.deepEqual(route.goalSkillIds, ["BE.PARTIAL", "CALC.DERIV", "CALC.LIMIT"]);
  assert.equal(route.track, "diploma-to-engineering");
});

test("the route priors fall out of the mappings", () => {
  const graph = learnerGraphViewFromKnowledgeGraph(miniKnowledgeGraph());
  const { priorBySkillId } = routePriorsForStudent(graph, { routeId: "c20-to-vtu", track: "diploma-to-engineering" }, defaultLearnerModelParameters.routePriors);
  assert.deepEqual(Object.fromEntries([...priorBySkillId].map(([skillId, prior]) => [skillId, prior.prior])), {
    "ALG.LINEAR": 0.75,
    "BE.PARTIAL": 0.3,
    "CALC.DERIV": 0.75,
    "CALC.LIMIT": 0.3,
  });
});

test("the graph version is a hash of what the learner reads, unless the build gives one", () => {
  const version = learnerGraphDataFromKnowledgeGraph(miniKnowledgeGraph()).graphVersion;
  assert.match(version, /^sha256:[0-9a-f]{16}$/);
  assert.equal(learnerGraphDataFromKnowledgeGraph(miniKnowledgeGraph()).graphVersion, version);
  const changedConf = miniKnowledgeGraph();
  changedConf.edges = changedConf.edges.map((edge) => (edge.skill === "BE.PARTIAL" ? { ...edge, conf: 0.9 } : edge));
  assert.notEqual(learnerGraphDataFromKnowledgeGraph(changedConf).graphVersion, version);
  assert.equal(learnerGraphDataFromKnowledgeGraph({ ...miniKnowledgeGraph(), graphVersion: "build-42" }).graphVersion, "build-42");
});

test("route tracks map onto student tracks, and a skill in an unknown cluster is refused", () => {
  assert.equal(learnerTrackForRouteTrack("lateral"), "diploma-to-engineering");
  assert.equal(learnerTrackForRouteTrack("board-switch"), "board-switch");
  assert.equal(learnerTrackForRouteTrack("catch-up"), "catch-up");
  const broken = miniKnowledgeGraph();
  broken.skills = [...broken.skills, { id: "X", name: "X", cluster: "NOWHERE", grade: 9, gateway: false }];
  assert.throws(() => learnerGraphDataFromKnowledgeGraph(broken), /unknown cluster NOWHERE/);
});
