// The learner model's route coverage on class- and semester-bounded routes
// (graph/README.md "Routes"; bridge-learning's to-do 7): a compiled route
// lists the units inside its bounds (originUnits, destinationUnits), and only
// those count, so a student who left school after class 9 isn't credited
// with class 10, and a framework may sit on both sides of a route bounded
// apart. The fixture is test/fixtures/graph/bounded, compiled in memory.

import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CompiledGraphContent } from "../src/graph/compileGraph.js";
import { runGraphCheck } from "../src/graph/graphPipeline.js";
import { learnerGraphViewFromKnowledgeGraph, learnerTrackForRouteTrack } from "../src/learner/graphAdapter.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";
import { routePriorsForStudent } from "../src/learner/priors.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const boundedFixture = path.join(bridgeDirectory, "test/fixtures/graph/bounded");

function compiledBoundedGraph(): CompiledGraphContent {
  const result = runGraphCheck(boundedFixture);
  assert.ok(result.compiled, "the bounded fixture compiles");
  return result.compiled.content;
}

/** The learner model's prior for each skill of a route, keyed without the fixture's "BND." prefix. */
function learnerPriors(content: CompiledGraphContent, routeId: string): Record<string, number> {
  const view = learnerGraphViewFromKnowledgeGraph(content);
  const route = content.routes.find((candidate) => candidate.id === routeId)!;
  const { priorBySkillId } = routePriorsForStudent(view, { routeId, track: learnerTrackForRouteTrack(route.track) }, defaultLearnerModelParameters.routePriors);
  return Object.fromEntries([...priorBySkillId].map(([skillId, prior]) => [skillId.replace("BND.", ""), prior.prior]));
}

test("the learner model's coverage is the compiled prior table's: only units inside the bounds count", () => {
  const content = compiledBoundedGraph();
  const view = learnerGraphViewFromKnowledgeGraph(content);
  for (const route of content.routes) {
    const learnerRoute = view.route(route.id)!;
    for (const prior of route.priors) {
      const coverage = learnerRoute.coverageBySkillId.get(prior.skill) ?? { origin: "none", destination: "none" };
      assert.deepEqual([coverage.origin, coverage.destination], [prior.originDepth, prior.destinationDepth], `${route.id}: ${prior.skill}`);
    }
  }
});

test("class 10 outside the origin's bound is no longer taught, and a framework bounded apart sits on both sides", () => {
  const content = compiledBoundedGraph();
  // TEST-SCHOOL@8-9: quadratics (class 10) is neither taught nor a goal of TEST-BE@1.
  assert.equal(learnerPriors(content, "lateral-bounded")["BASE.QUAD"], 0.5);
  // Unbounded, class 10 counts as taught, as before.
  assert.equal(learnerPriors(content, "lateral-unbounded")["BASE.QUAD"], 0.75);
  // TEST-SCHOOL@8 → TEST-SCHOOL@9–10: class 8 is taught, classes 9 and 10 are route gaps.
  const boardSwitch = learnerPriors(content, "board-switch-bounded");
  assert.deepEqual([boardSwitch["BASE.COUNT"], boardSwitch["BASE.ALG"], boardSwitch["BASE.QUAD"]], [0.75, 0.3, 0.3]);
  const goals = view(content).route("board-switch-bounded")!.goalSkillIds;
  assert.ok(goals.includes("BND.BASE.ALG") && goals.includes("BND.BASE.QUAD"), `goals ${goals.join(", ")}`);
  assert.ok(!goals.includes("BND.BASE.COUNT"), "class 8 isn't a goal of classes 9 and 10");
});

test("destination bounds limit the goals: TEST-BE@1 leaves semester 2 out", () => {
  const content = compiledBoundedGraph();
  const bounded = view(content).route("lateral-bounded")!.goalSkillIds;
  const unbounded = view(content).route("lateral-unbounded")!.goalSkillIds;
  const compiled = content.routes.find((route) => route.id === "lateral-bounded")!.destinationSkills;
  assert.deepEqual([...bounded].sort(), [...compiled].sort());
  assert.ok(unbounded.length >= bounded.length);
});

test("a route without unit lists (an older build, or graph/src records) counts every unit of its frameworks", () => {
  const content = compiledBoundedGraph();
  const withoutLists = {
    ...content,
    routes: content.routes.map(({ originUnits: _originUnits, destinationUnits: _destinationUnits, ...route }) => route),
  };
  // Without the lists the bounds are invisible: class 10 is taught again.
  assert.equal(learnerPriors(withoutLists, "lateral-bounded")["BASE.QUAD"], 0.75);
});

function view(content: CompiledGraphContent) {
  return learnerGraphViewFromKnowledgeGraph(content);
}
