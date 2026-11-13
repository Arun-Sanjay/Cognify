// Offline checks of the learner's graph view and the route priors (plan
// §4.3 "The route diff falls out of the mappings", §6.2).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ancestorSkillIds,
  createLearnerGraphView,
  descendantSkillIds,
  placementScopeSkillIds,
  type LearnerGraphData,
} from "../src/learner/graphView.js";
import { defaultLearnerModelParameters } from "../src/learner/learnerParameters.js";
import { routePriorForSkill, routePriorsForStudent } from "../src/learner/priors.js";
import { lateralEntryGraph, lateralEntryGraphData, lateralEntryRouteId, requires, skill } from "./learnerTestFixtures.js";

const routePriors = defaultLearnerModelParameters.routePriors;

test("the view indexes prerequisites and dependents both ways, sorted", () => {
  const graph = lateralEntryGraph();
  assert.deepEqual(graph.prerequisites("CALC.DERIV").map((edge) => [edge.skillId, edge.strength]), [
    ["ALG.QUAD", "helpful"],
    ["CALC.LIMIT", "essential"],
  ]);
  assert.deepEqual(graph.dependents("ALG.LINEAR").map((edge) => edge.skillId), ["ALG.QUAD", "FUNC.BASICS"]);
  assert.deepEqual(graph.prerequisites("ARITH.FRAC"), []);
  assert.deepEqual(graph.prerequisites("NO.SUCH.SKILL"), []);
  assert.equal(graph.skill("ALG.QUAD")?.gateway, true);
  assert.deepEqual(graph.route(lateralEntryRouteId)?.goalSkillIds, ["BE.PARTIAL", "ALG.QUAD"]);
  assert.equal(graph.route("no-such-route"), undefined);
});

test("ancestors, descendants and the placement scope", () => {
  const graph = lateralEntryGraph();
  assert.deepEqual([...ancestorSkillIds(graph, ["CALC.LIMIT"])].sort(), ["ALG.EXPR", "ALG.LINEAR", "ARITH.FRAC", "FUNC.BASICS"]);
  assert.ok(ancestorSkillIds(graph, ["CALC.DERIV"]).has("ALG.QUAD"));
  assert.ok(!ancestorSkillIds(graph, ["CALC.DERIV"], { essentialOnly: true }).has("ALG.QUAD"));
  assert.deepEqual([...descendantSkillIds(graph, ["CALC.LIMIT"])].sort(), ["BE.PARTIAL", "CALC.DERIV"]);
  const scope = placementScopeSkillIds(graph, graph.route(lateralEntryRouteId)!.goalSkillIds);
  assert.deepEqual([...scope].sort(), [
    "ALG.EXPR",
    "ALG.LINEAR",
    "ALG.QUAD",
    "ARITH.FRAC",
    "BE.PARTIAL",
    "CALC.DERIV",
    "CALC.LIMIT",
    "FUNC.BASICS",
  ]);
});

test("a broken graph is refused, not silently used", () => {
  const broken = (change: (data: LearnerGraphData) => LearnerGraphData) => () => createLearnerGraphView(change(lateralEntryGraphData()));
  assert.throws(broken((data) => ({ ...data, requires: [...data.requires, requires("ALG.EXPR", "NOPE")] })), /unknown skill NOPE/);
  assert.throws(broken((data) => ({ ...data, requires: [...data.requires, requires("ALG.EXPR", "ALG.EXPR")] })), /self-edge/);
  assert.throws(broken((data) => ({ ...data, requires: [...data.requires, requires("ALG.EXPR", "ARITH.FRAC")] })), /duplicate edge/);
  assert.throws(broken((data) => ({ ...data, requires: [requires("ALG.EXPR", "ARITH.FRAC", { conf: 0 })] })), /conf must be in \(0, 1\]/);
  assert.throws(broken((data) => ({ ...data, requires: [requires("ALG.EXPR", "ARITH.FRAC", { weight: 1.5 })] })), /weight/);
  assert.throws(broken((data) => ({ ...data, skills: [...data.skills, skill("ALG.EXPR", 8)] })), /duplicate skill/);
  assert.throws(broken((data) => ({ ...data, routes: [{ routeId: "r", goalSkillIds: ["NOPE"], coverage: {} }] })), /unknown skill NOPE/);
  assert.throws(
    broken((data) => ({ ...data, routes: [{ routeId: "r", goalSkillIds: [], coverage: { "ALG.EXPR": { origin: "deep" as never } } }] })),
    /unknown coverage depth/,
  );
});

test("route priors: taught 0.75, a route gap 0.30, anything else 0.5", () => {
  const { priorBySkillId, routeFound } = routePriorsForStudent(
    lateralEntryGraph(),
    { routeId: lateralEntryRouteId, track: "diploma-to-engineering" },
    routePriors,
  );
  assert.equal(routeFound, true);
  assert.deepEqual(Object.fromEntries([...priorBySkillId].map(([skillId, prior]) => [skillId, [prior.prior, prior.basis]])), {
    "ARITH.FRAC": [0.75, "taught-by-origin"],
    "ALG.EXPR": [0.75, "taught-by-origin"],
    // Taught by the origin and needed by the destination: taught wins, it isn't a gap.
    "ALG.LINEAR": [0.75, "taught-by-origin"],
    "CALC.DERIV": [0.75, "taught-by-origin"],
    // Never taught, or only introduced, but needed at core or deeper: the route's gaps.
    "FUNC.BASICS": [0.3, "route-gap"],
    "CALC.LIMIT": [0.3, "route-gap"],
    "BE.PARTIAL": [0.3, "route-gap"],
    "ALG.QUAD": [0.5, "default"],
    "TRIG.RATIOS": [0.5, "default"],
  });
});

test("route priors: 0.6 for taught skills on the Catch-up track", () => {
  const { priorBySkillId } = routePriorsForStudent(lateralEntryGraph(), { routeId: lateralEntryRouteId, track: "catch-up" }, routePriors);
  assert.equal(priorBySkillId.get("ARITH.FRAC")?.prior, 0.6);
  assert.equal(priorBySkillId.get("FUNC.BASICS")?.prior, 0.3);
});

test("route priors: depth by depth", () => {
  const prior = (origin: "none" | "intro" | "core" | "extended", destination: "none" | "intro" | "core" | "extended") =>
    routePriorForSkill({ origin, destination }, "board-switch", routePriors).prior;
  assert.equal(prior("core", "none"), 0.75);
  assert.equal(prior("extended", "extended"), 0.75);
  assert.equal(prior("none", "core"), 0.3);
  assert.equal(prior("intro", "extended"), 0.3);
  assert.equal(prior("intro", "intro"), 0.5);
  assert.equal(prior("none", "intro"), 0.5);
  assert.equal(prior("intro", "none"), 0.5);
  assert.equal(routePriorForSkill(undefined, "board-switch", routePriors).prior, 0.5);
});

test("route priors: no route, or an unknown one, gives every skill the default", () => {
  for (const routeId of [null, "no-such-route"]) {
    const { priorBySkillId, routeFound } = routePriorsForStudent(lateralEntryGraph(), { routeId, track: "board-switch" }, routePriors);
    assert.equal(routeFound, false);
    assert.ok([...priorBySkillId.values()].every((prior) => prior.prior === 0.5 && prior.basis === "default"));
  }
});
