// bridge-learning's placement commands: a whole test to its "where your
// foundations break" result, with nothing that gives right/wrong or the
// held-out question away; pausing, resuming in a new sitting and after a
// bridge restart; abandoning; and the errors.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import { test } from "node:test";
import { LearningCommandError, type LearningErrorCode, type PlacementAnswerReply, type PlacementStateReply } from "../src/learning/learningProtocol.js";
import { answerFor, enrolFixtureStudent, eventsNamed, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";
import { rewriteGraphFile, skeletonGraphContent } from "./learningTestFixtures.js";

async function rejectsWith(promise: Promise<unknown>, code: LearningErrorCode, message?: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof LearningCommandError && error.code === code && (!message || message.test(error.message)));
}

async function withHarness(run: (harness: CommandHarness) => Promise<void>): Promise<void> {
  const harness = openCommandHarness();
  try {
    await run(harness);
  } finally {
    harness.close();
  }
}

/** A student who knows linear equations and calculus but not quadratics. */
const quadraticGap = (skillId: string) => (skillId.startsWith("ALG.QUAD") ? "dont-know" : "right");

async function answerOnScreen(harness: CommandHarness, state: PlacementStateReply["placement"], how = quadraticGap): Promise<PlacementAnswerReply> {
  const question = state.question!;
  const item = harness.runtime.graph!.item(question.item.itemId)!;
  harness.advanceMinutes(1);
  return harness.run({ type: "placement_answer", placementId: state.placementId, itemId: item.id, answer: answerFor(item, how(item.skill)), timeTakenMs: 20_000 });
}

/** Every key anywhere in a reply. */
function keysOf(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const element of value) keysOf(element, keys);
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      keys.add(key);
      keysOf(inner, keys);
    }
  }
  return keys;
}

const givesAway = ["purpose", "heldOut", "verdict", "correct", "solution", "answer", "answerLatex", "misconception", "misconceptionId", "verify", "pPredBefore"];

test("a whole placement test runs to its result, saying only 'Got it.' and never showing the held-out question", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    const started = await harness.run({ type: "placement_start" });
    assert.equal(started.placement.status, "in-progress");
    assert.equal(started.placement.answeredCount, 0);
    assert.equal(started.placement.aboutTotal, 30);
    assert.equal(started.placement.sitting, 1);
    assert.equal(started.placement.question!.questionNumber, 1);
    assert.ok(started.placement.question!.strandName);

    const replies: PlacementAnswerReply[] = [];
    let state = started.placement;
    while (state.question) {
      const reply = await answerOnScreen(harness, state);
      replies.push(reply);
      assert.equal(reply.acknowledgement, "Got it.");
      assert.equal(reply.placement.answeredCount, replies.length);
      if (reply.placement.question) assert.equal(reply.placement.question.questionNumber, replies.length + 1);
      state = reply.placement;
    }
    assert.ok(replies.length >= 5 && replies.length <= 30);
    // Right and wrong never reach the app, nor which question was held out.
    for (const reply of [started, ...replies]) {
      const keys = keysOf({ placement: reply.placement });
      for (const key of givesAway) assert.equal(keys.has(key), false, `${key} reached the app`);
    }
    const last = replies.at(-1)!;
    assert.equal(last.placement.status, "finished");
    assert.equal(last.placement.question, null);
    assert.ok(replies.slice(0, -1).every((reply) => reply.result === null));

    const result = last.result!;
    assert.equal(result.questionsAsked, replies.length);
    assert.equal(result.scopeSize, 5);
    assert.equal(result.knownCount + result.unknownCount + result.uncertainCount, 5);
    assert.ok(!JSON.stringify(result).includes("held"));
    const standardForm = result.foundationBreaks.find((foundationBreak) => foundationBreak.skillId === "ALG.QUAD.STANDARD-FORM");
    assert.ok(standardForm, "the quadratic gap starts at standard form");
    assert.equal(standardForm.gradeLabel, "Class 10");
    const quadratics = result.clusters.find((cluster) => cluster.clusterId === "ALG.QUAD")!;
    assert.deepEqual([quadratics.name, quadratics.verdict, quadratics.gapsFromGradeLabel], ["Quadratic equations", "gap", "Class 10"]);
    assert.ok(quadratics.gapSkillIds.includes("ALG.QUAD.FORMULA"));
    assert.equal(result.clusters.find((cluster) => cluster.clusterId === "ALG.LIN")!.verdict, "solid");
    assert.ok(result.readySkillIds.includes("ALG.QUAD.STANDARD-FORM"));
    assert.ok(result.nextSkills.every((skill) => skill.name.length > 0 && skill.gradeLabel.startsWith("Class")));

    // The evidence: every answer a row, exactly one held out (logged with its prediction, for validity).
    const evidence = harness.runtime.store.listEvidence(studentId);
    assert.equal(evidence.length, replies.length);
    assert.equal(evidence.filter((row) => row.phase === "held-out").length, 1);
    assert.ok(evidence.every((row) => row.phase === "diagnostic" || row.phase === "held-out"));
    assert.ok(evidence.filter((row) => row.outcome === "dont-know").every((row) => row.gradedBy === "none" && row.gradedCorrectness === 0));

    assert.deepEqual((await harness.run({ type: "placement_result" })).result, result);
    assert.deepEqual((await harness.run({ type: "placement_result", placementId: started.placement.placementId })).result, result);
    const learner = await harness.run({ type: "learner_get" });
    assert.deepEqual([learner.latestPlacement!.status, learner.latestPlacement!.answeredCount], ["finished", replies.length]);
    assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => event.reason), ["enrolled", "placement", "placement"]);
  });
});

test("pausing ends the sitting; resuming and a bridge restart carry on with the same question", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    const started = await harness.run({ type: "placement_start" });
    let reply = await answerOnScreen(harness, started.placement);
    reply = await answerOnScreen(harness, reply.placement);
    const onScreen = reply.placement.question!.item.itemId;

    const paused = await harness.run({ type: "placement_pause", placementId: started.placement.placementId });
    assert.deepEqual([paused.placement.status, paused.placement.question, paused.placement.answeredCount, paused.placement.sitting], ["paused", null, 2, 1]);
    const today = (await harness.run({ type: "today_get" })).today;
    assert.deepEqual([today.hero.state, today.hero.placementAnsweredCount, today.hero.placementAboutTotal], ["placement-in-progress", 2, 30]);
    await rejectsWith(harness.run({ type: "placement_start" }), "placement-in-progress");

    harness.advanceMinutes(60);
    const resumed = await harness.run({ type: "placement_resume" });
    assert.deepEqual([resumed.placement.status, resumed.placement.sitting, resumed.placement.answeredCount], ["in-progress", 2, 2]);
    assert.equal(resumed.placement.question!.questionNumber, 3);
    assert.equal(resumed.placement.question!.item.itemId, onScreen);
    // Asking again while it's open doesn't start a third sitting.
    assert.equal((await harness.run({ type: "placement_resume" })).placement.sitting, 2);

    // A restart forgets the open session; the answer to the question on screen still lands.
    harness.restart();
    const afterRestart = await answerOnScreen(harness, resumed.placement);
    assert.equal(afterRestart.placement.answeredCount, 3);
    assert.equal(afterRestart.placement.sitting, 3);
    const placementSessions = harness.runtime.store.listSessions(harness.runtime.localStudent()!.studentId).filter((session) => session.kind === "placement");
    assert.equal(placementSessions.length, 3);
    assert.ok(placementSessions.slice(0, 2).every((session) => session.endedAt !== null));
  });
});

test("abandoning sets the test aside; a new one can start, and starting over a test under way needs abandonCurrent", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    const first = await harness.run({ type: "placement_start" });
    await answerOnScreen(harness, first.placement);
    await rejectsWith(harness.run({ type: "placement_start" }), "placement-in-progress", /under way/);
    const second = await harness.run({ type: "placement_start", abandonCurrent: true });
    assert.notEqual(second.placement.placementId, first.placement.placementId);
    assert.equal(harness.runtime.store.getPlacement(first.placement.placementId)!.status, "abandoned");
    await rejectsWith(answerOnScreen(harness, first.placement), "conflict");

    const abandoned = await harness.run({ type: "placement_abandon", placementId: second.placement.placementId });
    assert.deepEqual([abandoned.placement.status, abandoned.placement.question], ["abandoned", null]);
    // Again is harmless.
    assert.equal((await harness.run({ type: "placement_abandon", placementId: second.placement.placementId })).placement.status, "abandoned");
    await rejectsWith(harness.run({ type: "placement_resume" }), "no-placement");
    await rejectsWith(harness.run({ type: "placement_result" }), "no-placement");
    assert.equal((await harness.run({ type: "placement_start" })).placement.status, "in-progress");
  });
});

test("an answer that isn't for the question on screen, can't be read, or picks a choice on a typed item records nothing", async () => {
  await withHarness(async (harness) => {
    const studentId = await enrolFixtureStudent(harness);
    const started = await harness.run({ type: "placement_start" });
    const question = started.placement.question!;
    const placementId = started.placement.placementId;
    await rejectsWith(
      harness.run({ type: "placement_answer", placementId, itemId: "ALG.LIN.SOLVE.I3", answer: { kind: "dont-know" }, timeTakenMs: 1 }),
      "conflict",
      /isn't the one on screen/,
    );
    await rejectsWith(harness.run({ type: "placement_answer", placementId: "no-such-test", itemId: question.item.itemId, answer: { kind: "dont-know" }, timeTakenMs: 1 }), "no-placement");
    // The first question is typed (an equation).
    assert.equal(question.item.choices, null);
    await rejectsWith(harness.run({ type: "placement_answer", placementId, itemId: question.item.itemId, answer: { kind: "latex", latex: "   " }, timeTakenMs: 1 }), "invalid-request", /Type an answer/);
    await rejectsWith(harness.run({ type: "placement_answer", placementId, itemId: question.item.itemId, answer: { kind: "latex", latex: "\\frac{" }, timeTakenMs: 1 }), "invalid-request");
    await rejectsWith(harness.run({ type: "placement_answer", placementId, itemId: question.item.itemId, answer: { kind: "choice", choiceId: "choice-x" }, timeTakenMs: 1 }), "invalid-request");
    assert.equal(harness.runtime.store.listEvidence(studentId).length, 0);
    const reply = await harness.run({ type: "placement_answer", placementId, itemId: question.item.itemId, answer: { kind: "dont-know" }, timeTakenMs: -5 });
    assert.equal(reply.placement.answeredCount, 1);
    // A time the app got wrong is left out rather than refused.
    assert.equal(harness.runtime.store.listEvidence(studentId)[0].timeTakenMs, null);
    await rejectsWith(harness.run({ type: "placement_result", placementId }), "conflict", /isn't finished/);
  });
});

test("placement needs a student and a ready graph", async () => {
  await withHarness(async (harness) => {
    await rejectsWith(harness.run({ type: "placement_start" }), "no-student");
    await rejectsWith(harness.run({ type: "placement_resume" }), "no-student");
    await enrolFixtureStudent(harness);
    rewriteGraphFile(harness.graphFilePath, skeletonGraphContent());
    await rejectsWith(harness.run({ type: "placement_start" }), "graph-not-ready");
    assert.ok((await harness.run({ type: "learner_get" })).student);
  });
});
