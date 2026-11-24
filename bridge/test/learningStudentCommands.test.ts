// bridge-learning's graph and student commands: graph_get, learner_get,
// routes_list, learner_enrol, learner_change_route, set_exam_date,
// learner_export and learner_erase, each on the fixture graph in a temp
// folder, with their errors.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { CompiledGraphContent, CompiledRoute, CompiledRouteScope } from "../src/graph/compileGraph.js";
import { parseLearnerEvidence } from "../src/evaluation/learnerEvidence.js";
import { learnerExportFileNames } from "../src/learner/learnerExport.js";
import { LearningCommandError, type LearningErrorCode } from "../src/learning/learningProtocol.js";
import { answerFor, enrolFixtureStudent, eventsNamed, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";
import { fixtureGraphContent, fixtureRouteId, rewriteGraphFile, skeletonGraphContent } from "./learningTestFixtures.js";

async function rejectsWith(promise: Promise<unknown>, code: LearningErrorCode): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof LearningCommandError && error.code === code);
}

async function withHarness(run: (harness: CommandHarness) => Promise<void>, options: Parameters<typeof openCommandHarness>[0] = {}): Promise<void> {
  const harness = openCommandHarness(options);
  try {
    await run(harness);
  } finally {
    harness.close();
  }
}

/** The fixture with a second lateral route, from another diploma to another university, for the route questions. */
function twoRouteGraph(): CompiledGraphContent & { contentHash: string } {
  const content = fixtureGraphContent();
  const route = content.routes[0];
  return {
    ...content,
    contentHash: "sha256:two-routes",
    frameworks: [
      ...content.frameworks,
      { ...content.frameworks[1], id: "TEST-DIPLOMA-NEW", name: "Test diploma mathematics, new scheme (2025)" },
      { ...content.frameworks[0], id: "OTHER-BE", board: "Other College (autonomous)", name: "Other first-year mathematics" },
    ],
    routes: [route, { ...route, id: "lateral-other", name: "New diploma to other BE", origin: ["TEST-DIPLOMA-NEW"], destination: ["OTHER-BE"], originScopes: [], destinationScopes: [] }],
  };
}

test("graph_get sends the view, nothing when the hash is known, and only the status without a graph", async () => {
  await withHarness(async (harness) => {
    const reply = await harness.run({ type: "graph_get" });
    assert.equal(reply.graph.status, "ready");
    assert.equal(reply.unchanged, false);
    const view = reply.view!;
    assert.equal(view.contentHash, fixtureGraphContent().contentHash);
    assert.deepEqual(view.strands.map((strand) => [strand.strandId, strand.skillCount, strand.clusterIds]), [
      ["ALG", 4, ["ALG.LIN", "ALG.QUAD"]],
      ["CALC", 2, ["CALC.DIFF"]],
    ]);
    const solve = view.skills.find((skill) => skill.skillId === "ALG.LIN.SOLVE")!;
    assert.equal(solve.gradeLabel, "Class 8");
    assert.equal(solve.itemCount, 3);
    assert.equal(view.skills.find((skill) => skill.skillId === "CALC.DIFF.CHAIN-RULE")!.itemCount, 0);
    assert.deepEqual(view.edges.find((edge) => edge.skillId === "ALG.QUAD.FACTOR"), {
      skillId: "ALG.QUAD.FACTOR",
      prerequisiteSkillId: "ALG.QUAD.STANDARD-FORM",
      strength: "essential",
      weight: 0.7,
      conf: 0.9,
    });
    assert.deepEqual(view.routes, [{ routeId: fixtureRouteId, name: "Test diploma to test BE", track: "lateral" }]);
    const quad = view.clusters.find((cluster) => cluster.clusterId === "ALG.QUAD")!;
    assert.deepEqual([quad.lowestGrade, quad.highestGrade, quad.gatewaySkillIds], [10, 10, ["ALG.QUAD.FORMULA"]]);

    const again = await harness.run({ type: "graph_get", knownContentHash: view.contentHash });
    assert.deepEqual([again.view, again.unchanged], [null, true]);
    const stale = await harness.run({ type: "graph_get", knownContentHash: "sha256:old" });
    assert.equal(stale.unchanged, false);
    assert.ok(stale.view);
  });
  await withHarness(
    async (harness) => {
      const reply = await harness.run({ type: "graph_get", knownContentHash: "sha256:old" });
      assert.deepEqual([reply.graph.status, reply.view, reply.unchanged], ["missing", null, false]);
      assert.match(reply.graph.message!, /isn't built yet/);
    },
    { graph: "missing" },
  );
});

test("learner_get before enrolment, without a graph and with a skeleton is a normal reply", async () => {
  await withHarness(async (harness) => {
    const reply = await harness.run({ type: "learner_get" });
    assert.equal(reply.student, null);
    assert.deepEqual([reply.skills, reply.latestPlacement, reply.nextSkillIds], [[], null, []]);
  });
  await withHarness(
    async (harness) => {
      const reply = await harness.run({ type: "learner_get" });
      assert.deepEqual([reply.graph.status, reply.student], ["missing", null]);
    },
    { graph: "missing" },
  );
  await withHarness(
    async (harness) => {
      await rejectsWith(harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId }), "graph-not-ready");
      const routes = await harness.run({ type: "routes_list" });
      assert.deepEqual(
        routes.tracks.map((track) => [track.track, track.available]),
        [
          ["lateral", false],
          ["board-switch", false],
          ["catch-up", false],
        ],
      );
      assert.match(routes.tracks[0].unavailableReason!, /still being written/);
    },
    { graph: skeletonGraphContent() },
  );
});

test("routes_list has the three tracks in build order, the fixture's route, and the current route once enrolled", async () => {
  await withHarness(async (harness) => {
    const before = await harness.run({ type: "routes_list" });
    assert.deepEqual(before.tracks.map((track) => track.track), ["lateral", "board-switch", "catch-up"]);
    const [lateral, boardSwitch, catchUp] = before.tracks;
    assert.equal(lateral.title, "Diploma to engineering");
    assert.equal(lateral.available, true);
    assert.equal(lateral.unavailableReason, null);
    // One route: nothing to ask.
    assert.deepEqual(lateral.questions, []);
    const route = lateral.routes[0];
    assert.equal(route.routeId, fixtureRouteId);
    assert.deepEqual(route.origin.map((framework) => framework.frameworkId), ["TEST-DIPLOMA"]);
    assert.deepEqual(route.destination.map((framework) => [framework.frameworkId, framework.level]), [["TEST-BE", "be"]]);
    // Goals: what the destination covers at core depth; scope: them and all they rest on.
    assert.equal(route.goalSkillCount, 3);
    assert.equal(route.scopeSkillCount, 5);
    assert.deepEqual(route.answers, { origin: "TEST-DIPLOMA", destination: "TEST-BE" });
    assert.deepEqual([boardSwitch.available, boardSwitch.unavailableReason, catchUp.unavailableReason], [false, "Coming after the diploma route.", "Coming after changing boards."]);
    assert.equal(before.currentRouteId, null);
    await enrolFixtureStudent(harness);
    assert.equal((await harness.run({ type: "routes_list" })).currentRouteId, fixtureRouteId);
  });
});

test("routes the track has more than one of come with the questions that tell them apart", async () => {
  await withHarness(
    async (harness) => {
      const lateral = (await harness.run({ type: "routes_list" })).tracks[0];
      assert.deepEqual(lateral.questions.map((question) => question.questionId), ["origin", "destination"]);
      const [origin, destination] = lateral.questions;
      assert.equal(origin.prompt, "Which diploma scheme did you study?");
      // Same board: the part of the name that differs.
      assert.deepEqual(
        origin.choices.map((choice) => [choice.choiceId, choice.label, choice.detail]),
        [
          ["TEST-DIPLOMA", "Test diploma mathematics", "Test Board"],
          ["TEST-DIPLOMA-NEW", "New scheme", "Test Board"],
        ],
      );
      // Different boards: the board's own short name.
      assert.deepEqual(
        destination.choices.map((choice) => [choice.choiceId, choice.label]),
        [
          ["TEST-BE", "Test University"],
          ["OTHER-BE", "Other College"],
        ],
      );
      assert.deepEqual(
        lateral.routes.map((route) => [route.routeId, route.answers]),
        [
          [fixtureRouteId, { origin: "TEST-DIPLOMA", destination: "TEST-BE" }],
          ["lateral-other", { origin: "TEST-DIPLOMA-NEW", destination: "OTHER-BE" }],
        ],
      );
    },
    { graph: twoRouteGraph() },
  );
});

/**
 * The fixture with bounded routes shaped like graph/src/routes.yaml's, where a
 * destination bound is what the new classmates have ALREADY done: a class 10
 * joiner's destination is @9, a class 11 joiner's @10, a semester 3 lateral
 * entrant's @1-2. A catch-up route's destination is the class they're in.
 */
function schoolRoutesGraph(): CompiledGraphContent & { contentHash: string } {
  const content = fixtureGraphContent();
  const fixtureRoute = content.routes[0];
  const school = (id: string, board: string) => ({ ...content.frameworks[1], id, board, name: `${board} Mathematics, classes 8-12`, level: "school" as const });
  const route = (id: string, track: CompiledRoute["track"], originScopes: CompiledRouteScope[], destinationScopes: CompiledRouteScope[]): CompiledRoute => ({
    ...fixtureRoute,
    id,
    name: id,
    track,
    origin: originScopes.map((scope) => scope.framework),
    destination: destinationScopes.map((scope) => scope.framework),
    originScopes,
    destinationScopes,
  });
  return {
    ...content,
    contentHash: "sha256:school-routes",
    frameworks: [...content.frameworks, school("BOARD-A", "Board A"), school("BOARD-B", "Board B")],
    routes: [
      route("lateral-sem3", "lateral", [{ framework: "TEST-DIPLOMA" }], [{ framework: "TEST-BE", from: 1, to: 2 }]),
      route("lateral-sem2", "lateral", [{ framework: "TEST-DIPLOMA" }], [{ framework: "TEST-BE", from: 1, to: 1 }]),
      // As board-switch-icse9-cbse10, -icse10-cbse11 and -cbse9-icse10.
      route("board-switch-a9-b10", "board-switch", [{ framework: "BOARD-A", from: 9, to: 9 }], [{ framework: "BOARD-B", from: 9, to: 9 }]),
      route("board-switch-a10-b11", "board-switch", [{ framework: "BOARD-A", from: 9, to: 10 }], [{ framework: "BOARD-B", from: 10, to: 10 }]),
      route("board-switch-b9-a10", "board-switch", [{ framework: "BOARD-B", from: 9, to: 9 }], [{ framework: "BOARD-A", from: 9, to: 9 }]),
      route("catch-up-a9", "catch-up", [{ framework: "BOARD-A", from: 8, to: 8 }], [{ framework: "BOARD-A", from: 9, to: 9 }]),
      route("catch-up-a10", "catch-up", [{ framework: "BOARD-A", from: 8, to: 9 }], [{ framework: "BOARD-A", from: 10, to: 10 }]),
    ],
  };
}

/** What the app does with the answers (LearningTrackOption.routes(matching:)): the routes that fit every one. */
function routesMatching(routes: readonly { routeId: string; answers: Record<string, string> }[], answers: Record<string, string>): string[] {
  return routes.filter((route) => Object.entries(answers).every(([questionId, choiceId]) => route.answers[questionId] === choiceId)).map((route) => route.routeId);
}

test("the stage question asks for the class or semester the student joins (or, catching up, is in), not the destination bound", async () => {
  await withHarness(
    async (harness) => {
      const [lateral, boardSwitch, catchUp] = (await harness.run({ type: "routes_list" })).tracks;
      const stageOf = (track: typeof lateral) => track.questions.find((question) => question.questionId === "stage")!;

      const joining = stageOf(boardSwitch);
      assert.equal(joining.prompt, "Which class are you joining?");
      assert.deepEqual(joining.choices.map((choice) => [choice.choiceId, choice.label]), [
        ["class-10", "Class 10"],
        ["class-11", "Class 11"],
      ]);
      assert.deepEqual(
        boardSwitch.routes.map((route) => [route.routeId, route.answers.stage]),
        [
          ["board-switch-a9-b10", "class-10"],
          ["board-switch-a10-b11", "class-11"],
          ["board-switch-b9-a10", "class-10"],
        ],
      );
      // A Board A class 9 student joining Board B's class 10 answers truthfully and gets that route (before the
      // fix "Class 10" picked the class 10 → 11 route, and a Board B student's true "Class 10" was greyed out).
      assert.deepEqual(routesMatching(boardSwitch.routes, { origin: "BOARD-A", destination: "BOARD-B", stage: "class-10" }), ["board-switch-a9-b10"]);
      assert.deepEqual(routesMatching(boardSwitch.routes, { origin: "BOARD-A", destination: "BOARD-B", stage: "class-11" }), ["board-switch-a10-b11"]);
      assert.deepEqual(routesMatching(boardSwitch.routes, { origin: "BOARD-B", destination: "BOARD-A", stage: "class-10" }), ["board-switch-b9-a10"]);

      // Lateral entry after the first year (destination @1-2) joins semester 3.
      const semester = stageOf(lateral);
      assert.equal(semester.prompt, "Which semester are you joining?");
      assert.deepEqual(semester.choices.map((choice) => [choice.choiceId, choice.label]), [
        ["semester-2", "Semester 2"],
        ["semester-3", "Semester 3"],
      ]);
      assert.equal(lateral.routes.find((route) => route.routeId === "lateral-sem3")!.answers.stage, "semester-3");

      // Catching up: the class they're in, which is the destination itself.
      const inClass = stageOf(catchUp);
      assert.equal(inClass.prompt, "Which class are you in?");
      assert.deepEqual(inClass.choices.map((choice) => choice.choiceId), ["class-9", "class-10"]);
      assert.deepEqual(routesMatching(catchUp.routes, { stage: "class-10" }), ["catch-up-a10"]);
    },
    { graph: schoolRoutesGraph() },
  );
});

test("enrolment creates the student once, then changes the route, setting a placement under way aside", async () => {
  await withHarness(
    async (harness) => {
      const enrolled = await harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId });
      assert.equal(enrolled.created, true);
      assert.equal(enrolled.abandonedPlacementId, null);
      const learner = enrolled.learner;
      assert.equal(learner.student!.track, "lateral");
      assert.equal(learner.student!.routeName, "Test diploma to test BE");
      assert.equal(learner.skills.length, 6);
      assert.deepEqual([...learner.goalSkillIds].sort(), ["ALG.QUAD.FORMULA", "CALC.DIFF.CHAIN-RULE", "CALC.DIFF.POWER-RULE"]);
      assert.equal(learner.skills.find((skill) => skill.skillId === "TRIG.NONE"), undefined);
      assert.equal(learner.skills.filter((skill) => skill.inScope).length, 5);
      assert.equal(Object.values(learner.statusCounts).reduce((total, count) => total + count, 0), 6);
      assert.ok(learner.nextSkillIds.length <= 5);
      assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => event.reason), ["enrolled"]);

      // The same route again changes nothing.
      const same = await harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId });
      assert.equal(same.created, false);
      assert.equal(eventsNamed(harness, "learner_updated").length, 1);

      const started = await harness.run({ type: "placement_start" });
      const changed = await harness.run({ type: "learner_change_route", track: "lateral", routeId: "lateral-other" });
      assert.equal(changed.created, false);
      assert.equal(changed.abandonedPlacementId, started.placement.placementId);
      assert.equal(changed.learner.student!.routeId, "lateral-other");
      assert.equal(changed.learner.latestPlacement!.status, "abandoned");
      assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => event.reason), ["enrolled", "placement", "route-changed"]);
    },
    { graph: twoRouteGraph() },
  );
});

test("set-up answers that pick no route are kept with the student, merged on a route change, exported and erased", async () => {
  await withHarness(
    async (harness) => {
      const enrolled = await harness.run({
        type: "learner_enrol",
        track: "lateral",
        routeId: fixtureRouteId,
        answers: { medium: " kannada ", "academic-year": "2026-27" },
      });
      assert.deepEqual(enrolled.learner.student!.profileAnswers, { medium: "kannada", "academic-year": "2026-27" });
      assert.deepEqual((await harness.run({ type: "learner_get" })).student!.profileAnswers, { medium: "kannada", "academic-year": "2026-27" });

      // The same route again with a new answer: only the answers change, with no event.
      const eventsBefore = harness.events.length;
      const same = await harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId, answers: { "academic-year": "2027-28" } });
      assert.deepEqual(same.learner.student!.profileAnswers, { medium: "kannada", "academic-year": "2027-28" });
      assert.equal(harness.events.length, eventsBefore);

      // A route change merges: an empty answer removes one, questions left out keep theirs.
      const changed = await harness.run({ type: "learner_change_route", track: "lateral", routeId: "lateral-other", answers: { medium: "", goal: "board exam" } });
      assert.deepEqual(changed.learner.student!.profileAnswers, { "academic-year": "2027-28", goal: "board exam" });
      const unchanged = await harness.run({ type: "learner_change_route", track: "lateral", routeId: fixtureRouteId });
      assert.deepEqual(unchanged.learner.student!.profileAnswers, { "academic-year": "2027-28", goal: "board exam" });

      await rejectsWith(harness.run({ type: "learner_change_route", track: "lateral", routeId: fixtureRouteId, answers: { medium: 3 as unknown as string } }), "invalid-request");
      await rejectsWith(harness.run({ type: "learner_change_route", track: "lateral", routeId: fixtureRouteId, answers: ["kannada"] as unknown as Record<string, string> }), "invalid-request");
      await rejectsWith(harness.run({ type: "learner_change_route", track: "lateral", routeId: fixtureRouteId, answers: { medium: "x".repeat(201) } }), "invalid-request");

      const folderPath = path.join(harness.folder, "export");
      await harness.run({ type: "learner_export", folderPath });
      const profile = JSON.parse(fs.readFileSync(path.join(folderPath, "learner-profile.json"), "utf8"));
      assert.deepEqual(profile.profileAnswers, { "academic-year": "2027-28", goal: "board exam" });

      await harness.run({ type: "learner_erase", confirm: true });
      const again = await harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId });
      assert.deepEqual(again.learner.student!.profileAnswers, {});
    },
    { graph: twoRouteGraph() },
  );
});

test("graph_get sends a skeleton's view while the map is being written, and itemCount counts only items code can grade", async () => {
  await withHarness(
    async (harness) => {
      const reply = await harness.run({ type: "graph_get" });
      assert.equal(reply.graph.status, "building");
      assert.ok(reply.view, "the Map draws the graph being written");
      assert.equal(reply.view.skills.length, fixtureGraphContent().skills.length);
      assert.ok(reply.view.skills.every((skill) => skill.itemCount === 0));
    },
    { graph: skeletonGraphContent() },
  );
  const content = fixtureGraphContent();
  const solveItems = content.items.filter((item) => item.skill === "ALG.LIN.SOLVE");
  // One item a person still has to check, and one worked item: neither is practice or placement material.
  const withUngradable = {
    ...content,
    contentHash: "sha256:ungradable",
    items: [...content.items, { ...solveItems[0], id: "ALG.LIN.SOLVE.CHECK-ME", needsReview: true }, { ...solveItems[0], id: "ALG.LIN.SOLVE.WORKED", kind: "worked" as const }],
  };
  await withHarness(
    async (harness) => {
      const view = (await harness.run({ type: "graph_get" })).view!;
      assert.equal(view.skills.find((skill) => skill.skillId === "ALG.LIN.SOLVE")!.itemCount, solveItems.length);
    },
    { graph: withUngradable },
  );
});

test("learner_get fills inScope and goalSkillIds from the route, for the Map's My route switch and goal diamonds", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    const learner = await harness.run({ type: "learner_get" });
    // Goals: what the destination teaches at core or extended depth.
    const destinationSkills = fixtureGraphContent().routes[0].destinationSkills;
    assert.ok(learner.goalSkillIds.length > 0);
    assert.ok(learner.goalSkillIds.every((goal) => destinationSkills.includes(goal)));
    for (const goal of learner.goalSkillIds) assert.equal(learner.skills.find((skill) => skill.skillId === goal)!.inScope, true, goal);
    assert.ok(learner.skills.some((skill) => skill.inScope && !learner.goalSkillIds.includes(skill.skillId)), "what the goals rest on is in scope too");
    assert.ok(learner.skills.some((skill) => !skill.inScope), "a skill off the route is out of scope");
  });
});

test("enrolment and route changes refuse unknown routes, the wrong track, and a change before enrolling", async () => {
  await withHarness(async (harness) => {
    await rejectsWith(harness.run({ type: "learner_change_route", track: "lateral", routeId: fixtureRouteId }), "no-student");
    await rejectsWith(harness.run({ type: "learner_enrol", track: "lateral", routeId: "no-such-route" }), "unknown-route");
    await rejectsWith(harness.run({ type: "learner_enrol", track: "catch-up", routeId: fixtureRouteId }), "invalid-request");
    await rejectsWith(harness.run({ type: "learner_enrol", track: "lateral", routeId: "" }), "invalid-request");
    assert.equal((await harness.run({ type: "learner_get" })).student, null);
  });
  await withHarness(
    async (harness) => {
      await rejectsWith(harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId }), "graph-missing");
    },
    { graph: "missing" },
  );
});

test("set_exam_date keeps a countdown in local days, clears it with null, and refuses a bad date", async () => {
  await withHarness(async (harness) => {
    await rejectsWith(harness.run({ type: "set_exam_date", date: "2026-12-08" }), "no-student");
    await enrolFixtureStudent(harness);
    const set = await harness.run({ type: "set_exam_date", date: "2026-12-08", label: "  Maths 1 end-sem " });
    assert.deepEqual(set.exam, { date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25 });
    assert.equal((await harness.run({ type: "learner_get" })).student!.exam!.daysLeft, 25);
    assert.equal(eventsNamed(harness, "learner_updated").at(-1)!.reason, "exam-date");
    await rejectsWith(harness.run({ type: "set_exam_date", date: "2026-02-30" }), "invalid-request");
    assert.equal((await harness.run({ type: "set_exam_date", date: null })).exam, null);
  });
});

test("learner_export writes the JSON, the CSVs, the profile and evidence.jsonl the evaluation reads", async () => {
  await withHarness(async (harness) => {
    await rejectsWith(harness.run({ type: "learner_export", folderPath: path.join(harness.folder, "export") }), "no-student");
    const studentId = await enrolFixtureStudent(harness);
    await harness.run({ type: "set_exam_date", date: "2026-12-08", label: "End-sem" });
    const started = await harness.run({ type: "placement_start" });
    const question = started.placement.question!;
    const item = harness.runtime.graph!.item(question.item.itemId)!;
    await harness.run({ type: "placement_answer", placementId: started.placement.placementId, itemId: item.id, answer: answerFor(item, "right"), timeTakenMs: 12_000 });
    const practice = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    await harness.run({ type: "practice_submit", attemptId: practice.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 4000 });

    await rejectsWith(harness.run({ type: "learner_export", folderPath: "relative/folder" }), "invalid-request");
    const folderPath = path.join(harness.folder, "my data");
    const reply = await harness.run({ type: "learner_export", folderPath });
    assert.equal(reply.folderPath, folderPath);
    assert.equal(reply.exportedAt, harness.now().toISOString());
    const names = reply.files.map((file) => path.basename(file)).sort();
    assert.deepEqual(names, [...Object.values(learnerExportFileNames), "evidence.jsonl", "learner-profile.json", "language-profile.json", "term-exposure.json"].sort());
    for (const file of reply.files) assert.ok(fs.existsSync(file), file);

    const json = JSON.parse(fs.readFileSync(path.join(folderPath, learnerExportFileNames.json), "utf8"));
    assert.deepEqual(json.students.map((entry: { student: { studentId: string } }) => entry.student.studentId), [studentId]);
    assert.equal(json.students[0].evidence.length, 2);

    const lines = fs.readFileSync(path.join(folderPath, "evidence.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(Object.keys(lines[0]).sort(), ["c", "itemId", "pPredBefore", "phase", "skillId", "studentId", "time"]);
    assert.deepEqual(lines.map((line) => [line.phase, line.c]), [
      ["diagnostic", 1],
      ["tutor", 0],
    ]);
    const parsed = parseLearnerEvidence(fs.readFileSync(path.join(folderPath, "evidence.jsonl"), "utf8"), "evidence.jsonl");
    assert.deepEqual(parsed.problems, []);
    assert.equal(parsed.answers.length, 2);
    assert.ok(parsed.answers.every((answer) => answer.predictedProbabilityCorrect !== null && answer.studentId === studentId));

    const profile = JSON.parse(fs.readFileSync(path.join(folderPath, "learner-profile.json"), "utf8"));
    assert.deepEqual(profile.exam, { date: "2026-12-08", label: "End-sem", daysLeft: 25 });
    assert.ok(fs.readFileSync(path.join(folderPath, learnerExportFileNames.evidence), "utf8").startsWith("studentId,"));
  });
});

test("learner_erase needs confirmation, removes the student and their evidence, and the next enrolment starts afresh", async () => {
  await withHarness(async (harness) => {
    await rejectsWith(harness.run({ type: "learner_erase", confirm: false }), "not-confirmed");
    assert.deepEqual(await harness.run({ type: "learner_erase", confirm: true }), { erased: false, evidenceRowsRemoved: 0 });
    const firstId = await enrolFixtureStudent(harness);
    await harness.run({ type: "set_exam_date", date: "2026-12-08" });
    const practice = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    await harness.run({ type: "practice_submit", attemptId: practice.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1000 });

    const erased = await harness.run({ type: "learner_erase", confirm: true });
    assert.deepEqual(erased, { erased: true, evidenceRowsRemoved: 1 });
    assert.equal(eventsNamed(harness, "learner_updated").at(-1)!.reason, "erased");
    assert.equal((await harness.run({ type: "learner_get" })).student, null);
    assert.equal(harness.runtime.store.listStudents().length, 0);
    // The open attempt was the erased student's.
    await rejectsWith(harness.run({ type: "practice_submit", attemptId: practice.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1 }), "no-student");
    const secondId = await enrolFixtureStudent(harness);
    assert.notEqual(secondId, firstId);
    assert.equal((await harness.run({ type: "learner_get" })).student!.exam, null);
  });
});

test("learner_erase leaves nothing of the student in learner.sqlite's bytes (secure_delete, VACUUM, an emptied WAL)", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    await harness.run({ type: "set_exam_date", date: "2026-12-08" });
    const answeredItemIds: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      const next = await harness.run({ type: "practice_next", skillId: index % 2 === 0 ? "ALG.LIN.SOLVE" : "ALG.QUAD.STANDARD-FORM" });
      const item = harness.runtime.graph!.item(next.attempt!.item.itemId)!;
      answeredItemIds.push(item.id);
      await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, index % 3 === 0 ? "wrong" : "right"), timeTakenMs: 20_000 });
      harness.advanceMinutes(1);
    }
    // A placement under way too: its progress JSON is a row of its own.
    const placement = (await harness.run({ type: "placement_start" })).placement;
    const question = harness.runtime.graph!.item(placement.question!.item.itemId)!;
    await harness.run({ type: "placement_answer", placementId: placement.placementId, itemId: question.id, answer: answerFor(question, "right"), timeTakenMs: 10_000 });

    const filesOnDisk = [harness.databasePath, `${harness.databasePath}-wal`];
    const bytesOf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file).toString("latin1") : "");
    const holding = (text: string) => filesOnDisk.filter((file) => bytesOf(file).includes(text)).map((file) => path.basename(file));
    assert.ok(holding(studentId).length > 0, "the student is in the files before");
    assert.equal(harness.runtime.store.secureDelete, true);

    const erased = await harness.run({ type: "learner_erase", confirm: true });
    assert.deepEqual([erased.erased, erased.evidenceRowsRemoved > 6], [true, true]);
    assert.equal(harness.runtime.store.lastErasureScrubbed, true);
    // Before the fix, the raw file still held the erased id dozens of times in its free pages.
    assert.deepEqual(holding(studentId), [], "no file holds the erased student's id");
    for (const itemId of new Set(answeredItemIds)) assert.deepEqual(holding(itemId), [], `no file holds the answered item ${itemId}`);
    assert.equal(fs.readFileSync(path.join(path.dirname(harness.databasePath), "learner-profile.json"), "utf8").includes(studentId), false);

    // The store goes on as before: same schema, and the next student enrols.
    harness.restart();
    assert.deepEqual(holding(studentId), []);
    assert.equal(harness.runtime.store.schemaVersion, 1);
    assert.notEqual(await enrolFixtureStudent(harness), studentId);
  });
});

test("a graph rebuilt under the student keeps their state and is announced", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    harness.events.length = 0;
    rewriteGraphFile(harness.graphFilePath, { ...fixtureGraphContent(), contentHash: "sha256:rebuilt" });
    const reply = await harness.run({ type: "learner_get" });
    assert.equal(reply.graph.contentHash, "sha256:rebuilt");
    assert.ok(reply.student);
    assert.deepEqual(harness.events.map((event) => event.event), ["graph_updated", "learner_updated"]);
  });
});

test("the evaluation reads the learner store's own rows: recordedAt (or recorded_at) is the time", () => {
  const text = [
    '{"studentId":"S01","recordedAt":"2027-01-14T10:31:05Z","skillId":"A","itemId":"a1","phase":"tutor","c":1,"pPredBefore":0.6}',
    '{"student_id":"S01","recorded_at":"2027-01-14T10:32:05Z","skill_id":"A","phase":"review","c":0}',
  ].join("\n");
  const parsed = parseLearnerEvidence(text, "rows.jsonl");
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.answers.map((answer) => answer.timeMilliseconds), [Date.parse("2027-01-14T10:31:05Z"), Date.parse("2027-01-14T10:32:05Z")]);
});
