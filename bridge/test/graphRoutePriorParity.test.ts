// The graph build's route table (graph.json routes: destinationSkills, priors; src/graph/routePriors.ts)
// must say what the learner model computes from the same compiled graph (learner/graphAdapter.ts and
// learner/priors.ts, which the app uses): the same goals, the same scope (goals and their ancestors),
// and the same prior, origin depth and destination depth for every skill in it. An intro is not
// teaching to mastery on either side: it makes neither a goal nor "taught". graph/README.md "Routes".
//
// Checked on the bounded fixture (every rule, small enough to read) and on the real graph source,
// compiled in memory without the CAS (items don't touch routes), so authors' unbuilt edits count too.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compileGraph, type CompiledGraphContent } from "../src/graph/compileGraph.js";
import { defaultGraphDirectory } from "../src/graph/graphLocations.js";
import { graphSourceExists, loadGraphSource } from "../src/graph/loadGraphSource.js";
import { runGraphCheck } from "../src/graph/graphPipeline.js";
import { validateGraph } from "../src/graph/validateGraph.js";
import { learnerGraphViewFromKnowledgeGraph, learnerTrackForRouteTrack } from "../src/learner/graphAdapter.js";
import { placementScopeSkillIds } from "../src/learner/graphView.js";
import { learnerModelParameters } from "../src/learner/learnerParameters.js";
import { tunedPlacementModelOverrides } from "../src/learner/placement.js";
import { routePriorsForStudent } from "../src/learner/priors.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const boundedFixture = path.join(bridgeDirectory, "test/fixtures/graph/bounded");

/** The route priors the app's learner model uses (learningRuntime.ts: learnerModelParameters(tunedPlacementModelOverrides)). */
const appRoutePriors = learnerModelParameters(tunedPlacementModelOverrides).routePriors;

/** Every disagreement between the build's route tables and the learner model's, as readable lines. */
function disagreements(content: CompiledGraphContent): string[] {
  const view = learnerGraphViewFromKnowledgeGraph(content);
  const found: string[] = [];
  for (const route of content.routes) {
    const learnerRoute = view.route(route.id);
    if (!learnerRoute) {
      found.push(`${route.id}: the learner model has no such route`);
      continue;
    }
    const sameList = (label: string, build: readonly string[], learner: readonly string[]) => {
      const learnerSet = new Set(learner);
      const buildSet = new Set(build);
      const onlyBuild = build.filter((skill) => !learnerSet.has(skill));
      const onlyLearner = learner.filter((skill) => !buildSet.has(skill));
      if (onlyBuild.length > 0) found.push(`${route.id}: ${label} only in the build: ${onlyBuild.join(", ")}`);
      if (onlyLearner.length > 0) found.push(`${route.id}: ${label} only in the learner model: ${onlyLearner.join(", ")}`);
    };
    sameList("goals", route.destinationSkills, learnerRoute.goalSkillIds);
    sameList("scope", route.priors.map((prior) => prior.skill), [...placementScopeSkillIds(view, learnerRoute.goalSkillIds)]);
    const { priorBySkillId } = routePriorsForStudent(view, { routeId: route.id, track: learnerTrackForRouteTrack(route.track) }, appRoutePriors);
    for (const prior of route.priors) {
      const coverage = learnerRoute.coverageBySkillId.get(prior.skill) ?? { origin: "none", destination: "none" };
      const learnerPrior = priorBySkillId.get(prior.skill)?.prior;
      if (learnerPrior !== prior.prior || coverage.origin !== prior.originDepth || coverage.destination !== prior.destinationDepth) {
        found.push(
          `${route.id}: ${prior.skill}: build ${prior.prior} (origin ${prior.originDepth}, destination ${prior.destinationDepth}), learner model ${learnerPrior} (origin ${coverage.origin}, destination ${coverage.destination})`,
        );
      }
    }
  }
  return found;
}

test("bounded fixture: the build's goals, scope and priors are the learner model's", () => {
  const result = runGraphCheck(boundedFixture);
  assert.ok(result.compiled, "the bounded fixture compiles");
  const content = result.compiled.content;
  assert.deepEqual(disagreements(content), []);
  // The cases the two used to disagree on. TEST-SCHOOL@9–10 covers TRIG only at intro: not a goal,
  // and not an ancestor of a goal, so out of scope (it used to be a goal at 0.50).
  const boardSwitch = content.routes.find((route) => route.id === "board-switch-bounded")!;
  assert.deepEqual(boardSwitch.destinationSkills, ["BND.BASE.ALG", "BND.BASE.QUAD"]);
  assert.ok(!boardSwitch.priors.some((prior) => prior.skill === "BND.BASE.TRIG"));
  // An origin that only introduced a skill hasn't taught it: LINALG (the diploma's intro, BE core) is a gap.
  const lateral = content.routes.find((route) => route.id === "lateral-bounded")!;
  assert.deepEqual(lateral.priors.find((prior) => prior.skill === "BND.TOP.LINALG"), { skill: "BND.TOP.LINALG", prior: 0.3, originDepth: "intro", destinationDepth: "core" });
});

test("a skill the origin only introduced is 0.50 in both unless the destination teaches it (then a gap), never 0.75", () => {
  // A route the fixture lacks: class 10 alone (QUAD core, TRIG intro) to BE semester 1 (CALC, LINALG core).
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-graph-parity-"));
  fs.cpSync(boundedFixture, directory, { recursive: true });
  fs.appendFileSync(
    path.join(directory, "src/routes.yaml"),
    "  - {id: lateral-class-ten, name: Class 10 alone to BE semester 1, track: lateral, origin: [TEST-SCHOOL@10], destination: [TEST-BE@1]}\n",
  );
  const result = runGraphCheck(directory);
  assert.ok(result.compiled, "compiles");
  assert.deepEqual(disagreements(result.compiled.content), []);
  const route = result.compiled.content.routes.find((candidate) => candidate.id === "lateral-class-ten")!;
  const rows = Object.fromEntries(route.priors.map((prior) => [prior.skill.replace("BND.", ""), [prior.prior, prior.originDepth, prior.destinationDepth]]));
  assert.deepEqual(rows, {
    "BASE.ALG": [0.5, "none", "none"],
    "BASE.COUNT": [0.5, "none", "none"],
    "BASE.QUAD": [0.75, "core", "none"],
    "BASE.TRIG": [0.5, "intro", "none"], // the build used to say 0.75 here
    "TOP.CALC": [0.3, "none", "core"],
    "TOP.LINALG": [0.3, "none", "core"],
  });
  fs.rmSync(directory, { recursive: true, force: true });
});

const noRealGraph = graphSourceExists(defaultGraphDirectory) ? false : `${path.join(defaultGraphDirectory, "src")} doesn't exist yet`;

test("real graph: the build's goals, scope and priors are the learner model's, on every route", { skip: noRealGraph }, (t) => {
  const loaded = loadGraphSource(defaultGraphDirectory);
  // Without the CAS every full skill has "too few passing items"; routes don't depend on items, so
  // only the other errors stop the comparison (graphRealSource.test.ts reports them all).
  const validation = validateGraph(loaded.source, new Map());
  const itemCodes = new Set(["too-few-items", "item-check-failed", "item-check-invalid"]);
  const blocking = [...loaded.problems, ...validation.problems].filter((problem) => problem.severity === "error" && !itemCodes.has(problem.code));
  if (blocking.length > 0) {
    t.skip(`the real graph has ${blocking.length} structural errors (graphRealSource.test.ts lists them), e.g. ${blocking[0].file} ${blocking[0].id ?? ""} ${blocking[0].message}`);
    return;
  }
  const content = compileGraph(loaded.source, validation, new Map()).content;
  assert.ok(content.routes.length > 0, "the real graph has routes");
  assert.deepEqual(disagreements(content), []);
  for (const route of content.routes) {
    assert.ok(route.destinationSkills.length > 0, `${route.id} has goals`);
    const depths = new Map(route.priors.map((prior) => [prior.skill, prior.destinationDepth]));
    assert.ok(
      route.destinationSkills.every((skill) => depths.get(skill) === "core" || depths.get(skill) === "extended"),
      `${route.id}: every goal is covered by the destination at core or extended depth`,
    );
    assert.ok(
      route.priors.every((prior) => prior.prior !== 0.75 && prior.prior !== 0.6 ? true : prior.originDepth === "core" || prior.originDepth === "extended"),
      `${route.id}: "taught" means the origin covers it at core or extended depth`,
    );
  }
});
