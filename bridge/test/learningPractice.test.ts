// bridge-learning's free practice: practice_next (the bridge's pick, a named
// skill, fresh items, the prerequisite probe and the detour to a gap),
// practice_submit (two tries, the worked solution only at the end, evidence
// with hintsUsed and instruction, the mastery rule and its review card) and
// practice_hint (the item's own ladder), with the errors.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompiledItem } from "../src/graph/compileGraph.js";
import { LearningCommandError, type LearningErrorCode, type PracticeNextReply } from "../src/learning/learningProtocol.js";
import { answerFor, enrolFixtureStudent, eventsNamed, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";
import { fixtureGraphContent, rewriteGraphFile } from "./learningTestFixtures.js";

async function rejectsWith(promise: Promise<unknown>, code: LearningErrorCode, message?: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof LearningCommandError && error.code === code && (!message || message.test(error.message)));
}

async function withStudent(run: (harness: CommandHarness, studentId: string) => Promise<void>): Promise<void> {
  const harness = openCommandHarness();
  try {
    await run(harness, await enrolFixtureStudent(harness));
  } finally {
    harness.close();
  }
}

function itemOf(harness: CommandHarness, reply: PracticeNextReply): CompiledItem {
  return harness.runtime.graph!.item(reply.attempt!.item.itemId)!;
}

/** One practice item answered one way; the clock moves a minute. */
async function practiseOnce(harness: CommandHarness, skillId: string | null, how: "right" | "wrong" | "dont-know") {
  const next = await harness.run({ type: "practice_next", skillId });
  const reply = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(itemOf(harness, next), how), timeTakenMs: 25_000 });
  harness.advanceMinutes(1);
  return { next, reply };
}

test("practice_next picks a ready skill and puts a fresh item on screen without its answer", async () => {
  await withStudent(async (harness) => {
    const next = await harness.run({ type: "practice_next" });
    assert.equal(next.emptyReason, null);
    const attempt = next.attempt!;
    assert.equal(attempt.mode, "practice");
    assert.ok((await harness.run({ type: "learner_get" })).readySkillIds.includes(attempt.skill.skillId));
    assert.match(attempt.detail!, /^Class \d+ · 1 of 5$/);
    assert.deepEqual([attempt.triesUsed, attempt.maximumTries, attempt.finished, attempt.review, attempt.nextHintLevel], [0, 2, false, null, 1]);
    assert.ok(attempt.skill.name.length > 0 && attempt.skill.clusterName);
    const json = JSON.stringify(attempt.item);
    const compiled = itemOf(harness, next);
    assert.ok(!json.includes('"solution"') && !json.includes('"verify"') && !json.includes('"answer"'));
    if (compiled.answer) assert.ok(!json.includes(`"${compiled.answer}"`));

    // Asked by name: a fresh item each time until the skill has none left unseen.
    const seen = new Set<string>();
    for (let index = 0; index < 3; index += 1) {
      const named = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
      seen.add(named.attempt!.item.itemId);
      await harness.run({ type: "practice_submit", attemptId: named.attempt!.attemptId, answer: answerFor(itemOf(harness, named), "right"), timeTakenMs: 9000 });
    }
    assert.equal(seen.size, 3);

    assert.deepEqual(await harness.run({ type: "practice_next", skillId: "NO.SUCH.SKILL" }), {
      attempt: null,
      emptyReason: "unknown-skill",
      message: "That skill isn't in the maths map.",
    });
    const noItems = await harness.run({ type: "practice_next", skillId: "CALC.DIFF.CHAIN-RULE" });
    assert.equal(noItems.emptyReason, "no-items");
    assert.match(noItems.message!, /no practice questions for Differentiate a composite function/);
  });
});

test("a wrong first try gets a nudge, the second try is aided, and the worked solution comes only at the end", async () => {
  await withStudent(async (harness, studentId) => {
    const next = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.FORMULA" });
    const item = itemOf(harness, next);
    const first = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 40_000 });
    assert.deepEqual([first.feedback.verdict, first.feedback.solution, first.feedback.recorded], ["incorrect", null, true]);
    assert.equal(first.feedback.feedbackMarkdown, "Not quite. Have another look.");
    assert.deepEqual([first.attempt.triesUsed, first.attempt.finished], [1, false]);
    assert.equal(first.skillChange!.skillId, "ALG.QUAD.FORMULA");
    assert.ok(first.skillChange!.probabilityAfter < first.skillChange!.probabilityBefore);

    const second = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, "right"), timeTakenMs: 30_000 });
    assert.equal(second.feedback.verdict, "correct");
    assert.ok(second.feedback.solution!.stepsMarkdown.length > 0);
    assert.deepEqual([second.attempt.triesUsed, second.attempt.finished, second.attempt.nextHintLevel], [2, true, null]);
    await rejectsWith(harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1 }), "conflict", /already done/);
    await rejectsWith(harness.run({ type: "practice_hint", attemptId: next.attempt!.attemptId }), "conflict");

    const [firstRow, secondRow] = harness.runtime.store.listEvidence(studentId);
    assert.deepEqual([firstRow.phase, firstRow.hintsUsed, firstRow.afterInstruction, firstRow.timeTakenMs], ["tutor", 0, false, 40_000]);
    // "Not quite" is help: the retry doesn't count as unaided work, and follows instruction.
    assert.deepEqual([secondRow.hintsUsed, secondRow.afterInstruction], [1, true]);
    const session = harness.runtime.store.getSession(firstRow.sessionId!)!;
    assert.equal(session.kind, "practice");
    assert.equal(secondRow.sessionId, firstRow.sessionId);
    assert.deepEqual(eventsNamed(harness, "learner_updated").map((event) => event.reason).slice(1), ["practice", "practice"]);
    assert.ok(eventsNamed(harness, "learner_updated")[1].changedSkillIds.includes("ALG.QUAD.FORMULA"));

    // I don't know ends the attempt at once, with the answer and the solution.
    const dontKnow = await practiseOnce(harness, "ALG.LIN.SOLVE", "dont-know");
    assert.deepEqual([dontKnow.reply.feedback.verdict, dontKnow.reply.attempt.finished], ["dont-know", true]);
    assert.match(dontKnow.reply.feedback.feedbackMarkdown, /The answer is/);
    assert.ok(dontKnow.reply.feedback.solution);
  });
});

test("an answer code can't read records nothing and leaves the try; a stale attempt is not-found", async () => {
  await withStudent(async (harness, studentId) => {
    const next = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    const unreadable = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: { kind: "latex", latex: "\\frac{" }, timeTakenMs: 1000 });
    assert.deepEqual([unreadable.feedback.verdict, unreadable.feedback.recorded, unreadable.skillChange, unreadable.attempt.triesUsed], ["unreadable", false, null, 0]);
    assert.equal(harness.runtime.store.listEvidence(studentId).length, 0);
    await rejectsWith(harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: { kind: "choice", choiceId: "choice-x" }, timeTakenMs: 1 }), "invalid-request");
    await rejectsWith(harness.run({ type: "practice_submit", attemptId: "practice-unknown", answer: { kind: "dont-know" }, timeTakenMs: 1 }), "not-found");
    await rejectsWith(harness.run({ type: "practice_hint", attemptId: "practice-unknown" }), "not-found");
    // A rebuilt graph drops the attempts held in memory.
    rewriteGraphFile(harness.graphFilePath, { ...fixtureGraphContent(), contentHash: "sha256:rebuilt" });
    await rejectsWith(harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1 }), "not-found", /expired/);
  });
});

test("practice_hint climbs the item's own ladder to the worked solution, and any hint makes the answer aided", async () => {
  await withStudent(async (harness, studentId) => {
    const next = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    const levels = next.attempt!.item.hintLevels;
    assert.equal(levels[0], 1);
    assert.equal(levels.at(-1), 4);
    const given: number[] = [];
    for (const expected of levels) {
      const reply = await harness.run({ type: "practice_hint", attemptId: next.attempt!.attemptId });
      assert.equal(reply.hint.level, expected);
      given.push(reply.hint.level);
      assert.equal(reply.attempt.hintsGiven.length, given.length);
      assert.equal(reply.hint.isFullSolution, expected === 4);
    }
    await rejectsWith(harness.run({ type: "practice_hint", attemptId: next.attempt!.attemptId }), "conflict", /no more hints/);
    const reply = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(itemOf(harness, next), "right"), timeTakenMs: 5000 });
    assert.equal(reply.feedback.verdict, "correct");
    const row = harness.runtime.store.listEvidence(studentId)[0];
    assert.deepEqual([row.hintsUsed, row.afterInstruction], [4, true]);
    assert.equal(reply.skillChange!.statusAfter, "learning");
  });
});

test("three unaided right answers on two items master a skill and give it a review card three days out", async () => {
  await withStudent(async (harness, studentId) => {
    const changes = [];
    for (let index = 0; index < 3; index += 1) changes.push((await practiseOnce(harness, "ALG.LIN.SOLVE", "right")).reply.skillChange!);
    assert.deepEqual(
      changes.map((change) => change.becameMastered),
      [false, false, true],
    );
    assert.equal(changes[2].statusAfter, "mastered");
    const cards = harness.runtime.store.listFsrsCards(studentId);
    assert.deepEqual(cards.map((card) => card.skillId), ["ALG.LIN.SOLVE"]);
    const masteredAt = harness.runtime.store.listEvidence(studentId).at(-1)!.recordedAt;
    assert.equal(Date.parse(cards[0].dueAt) - Date.parse(masteredAt), 3 * 86_400_000);
    const state = (await harness.run({ type: "learner_get" })).skills.find((skill) => skill.skillId === "ALG.LIN.SOLVE")!;
    assert.deepEqual([state.status, state.dueAt, state.isDue, state.unaidedAttempts], ["mastered", cards[0].dueAt, false, 3]);

    // Once mastered, the bridge's pick moves on to something else.
    const next = await harness.run({ type: "practice_next" });
    assert.notEqual(next.attempt!.skill.skillId, "ALG.LIN.SOLVE");
  });
});

test("two misses bring one quick check on the weakest prerequisite; passing it goes back, once per session", async () => {
  await withStudent(async (harness) => {
    // Two misses at standard form (the two tries of one item).
    const missed = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    const item = itemOf(harness, missed);
    await harness.run({ type: "practice_submit", attemptId: missed.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    await harness.run({ type: "practice_submit", attemptId: missed.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });

    const probe = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    assert.equal(probe.attempt!.skill.skillId, "ALG.LIN.SOLVE");
    assert.equal(probe.attempt!.detail, "Quick check · Needed for: Write a quadratic equation in standard form");
    assert.deepEqual([probe.attempt!.maximumTries, probe.attempt!.nextHintLevel], [1, null]);
    await rejectsWith(harness.run({ type: "practice_hint", attemptId: probe.attempt!.attemptId }), "conflict", /hints are off/);
    // Until it's answered, asking again shows the same check.
    const again = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    assert.equal(again.attempt!.skill.skillId, "ALG.LIN.SOLVE");
    const passed = await harness.run({ type: "practice_submit", attemptId: again.attempt!.attemptId, answer: answerFor(itemOf(harness, again), "right"), timeTakenMs: 10_000 });
    assert.equal(passed.attempt.finished, true);
    const probeRow = harness.runtime.store.listEvidence(harness.runtime.localStudent()!.studentId).at(-1)!;
    assert.equal(probeRow.phase, "probe");

    const back = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    assert.equal(back.attempt!.skill.skillId, "ALG.QUAD.STANDARD-FORM");
    assert.match(back.attempt!.detail!, /^Class 10 · \d of 5$/);
    // More misses in the same session don't probe again.
    const backItem = itemOf(harness, back);
    await harness.run({ type: "practice_submit", attemptId: back.attempt!.attemptId, answer: answerFor(backItem, "wrong"), timeTakenMs: 20_000 });
    await harness.run({ type: "practice_submit", attemptId: back.attempt!.attemptId, answer: answerFor(backItem, "wrong"), timeTakenMs: 20_000 });
    assert.equal((await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" })).attempt!.skill.skillId, "ALG.QUAD.STANDARD-FORM");
  });
});

test("a missed quick check finds the gap, and its items come first until one is right", async () => {
  await withStudent(async (harness) => {
    const missed = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    const item = itemOf(harness, missed);
    await harness.run({ type: "practice_submit", attemptId: missed.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    await harness.run({ type: "practice_submit", attemptId: missed.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    const probe = await practiseOnce(harness, "ALG.QUAD.STANDARD-FORM", "wrong");
    assert.equal(probe.next.attempt!.skill.skillId, "ALG.LIN.SOLVE");

    // Linear equations rest on nothing: the gap is there.
    const detour = await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" });
    assert.equal(detour.attempt!.skill.skillId, "ALG.LIN.SOLVE");
    assert.equal(detour.attempt!.detail, "Class 8 · Needed for: Write a quadratic equation in standard form");
    assert.equal(detour.attempt!.maximumTries, 2);
    await harness.run({ type: "practice_submit", attemptId: detour.attempt!.attemptId, answer: answerFor(itemOf(harness, detour), "right"), timeTakenMs: 15_000 });
    assert.equal((await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" })).attempt!.skill.skillId, "ALG.QUAD.STANDARD-FORM");
  });
});

test("practice sessions end after a quiet half hour, at their last answer", async () => {
  await withStudent(async (harness, studentId) => {
    await practiseOnce(harness, "ALG.LIN.SOLVE", "right");
    const lastAnswerAt = harness.runtime.store.listEvidence(studentId).at(-1)!.recordedAt;
    harness.advanceMinutes(45);
    await practiseOnce(harness, "ALG.LIN.SOLVE", "right");
    const sessions = harness.runtime.store.listSessions(studentId).filter((session) => session.kind === "practice");
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].endedAt, lastAnswerAt);
    assert.equal(sessions[1].endedAt, null);
  });
});

test("practice needs a student and a ready graph", async () => {
  const harness = openCommandHarness();
  try {
    await rejectsWith(harness.run({ type: "practice_next" }), "no-student");
  } finally {
    harness.close();
  }
  const missing = openCommandHarness({ graph: "missing" });
  try {
    await rejectsWith(missing.run({ type: "practice_next" }), "no-student");
  } finally {
    missing.close();
  }
});
