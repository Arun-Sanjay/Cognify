// bridge-learning's free practice: practice_next (the bridge's pick, a named
// skill, fresh items, the prerequisite probe and the detour to a gap, the
// "your turn" question after a shown solution), practice_submit (two tries,
// the worked solution only at the end, evidence with hintsUsed and
// instruction, the last try's words, the mastery rule and its review card)
// and practice_hint (the item's own ladder, nothing that states the answer
// before a try, the worked solution ending the attempt), with the errors.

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

test("practice_hint: the idea and the first step before a try, the rest after one, and the worked solution ends the attempt (plan §5 rules 7, 10)", async () => {
  await withStudent(async (harness, studentId) => {
    const next = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    const attemptId = next.attempt!.attemptId;
    const item = itemOf(harness, next);
    const levels = next.attempt!.item.hintLevels;
    assert.equal(levels[0], 1);
    assert.equal(levels.at(-1), 4);
    let attempt = next.attempt!;
    const beforeTry = levels.filter((level) => level <= 2);
    for (const expected of beforeTry) {
      const reply = await harness.run({ type: "practice_hint", attemptId });
      assert.deepEqual([reply.hint.level, reply.hint.isFullSolution], [expected, false]);
      assert.equal(reply.attempt.hintsGiven.length, beforeTry.indexOf(expected) + 1);
      attempt = reply.attempt;
    }
    // Tapping alone never reaches the answer: no next level now, and the card may say more comes after a try.
    assert.deepEqual([attempt.nextHintLevel, attempt.moreHintsAfterTry, attempt.finished], [null, true, false]);
    await rejectsWith(harness.run({ type: "practice_hint", attemptId }), "conflict", /Have a go first/);

    // A wrong try opens the rest of the ladder, one rung at a time.
    const wrong = await harness.run({ type: "practice_submit", attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    assert.deepEqual([wrong.attempt.finished, wrong.attempt.moreHintsAfterTry, wrong.attempt.nextHintLevel], [false, false, levels.find((level) => level > 2)]);
    const afterTry = levels.filter((level) => level > 2);
    let last = await harness.run({ type: "practice_hint", attemptId });
    assert.equal(last.hint.level, afterTry[0]);
    for (const expected of afterTry.slice(1)) {
      last = await harness.run({ type: "practice_hint", attemptId });
      assert.equal(last.hint.level, expected);
    }
    // The worked solution is the answer: it ends the attempt, with no try left to copy it into.
    assert.deepEqual([last.hint.isFullSolution, last.attempt.finished, last.attempt.nextHintLevel, last.attempt.moreHintsAfterTry], [true, true, null, false]);
    await rejectsWith(harness.run({ type: "practice_submit", attemptId, answer: answerFor(item, "right"), timeTakenMs: 5000 }), "conflict", /already done/);
    await rejectsWith(harness.run({ type: "practice_hint", attemptId }), "conflict", /already done/);
    const rows = harness.runtime.store.listEvidence(studentId);
    assert.equal(rows.length, 1, "only the wrong try is evidence");
    assert.deepEqual([rows[0].outcome, rows[0].hintsUsed], ["incorrect", Math.max(...beforeTry)]);

    // Rule 10: a question like it comes next, from the same skill, never the same item.
    const yourTurn = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    assert.equal(yourTurn.attempt!.skill.skillId, "ALG.LIN.SOLVE");
    assert.notEqual(yourTurn.attempt!.item.itemId, item.id);
    assert.equal(yourTurn.attempt!.detail, "Class 8 · Your turn");
    // Help on it follows the same rule, and a right answer there is the student's own (unaided).
    const right = await harness.run({ type: "practice_submit", attemptId: yourTurn.attempt!.attemptId, answer: answerFor(itemOf(harness, yourTurn), "right"), timeTakenMs: 9000 });
    assert.equal(right.feedback.verdict, "correct");
    assert.deepEqual([harness.runtime.store.listEvidence(studentId).at(-1)!.hintsUsed, harness.runtime.store.listEvidence(studentId).at(-1)!.afterInstruction], [0, true]);
    // Then the set carries on where it was.
    assert.match((await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" })).attempt!.detail!, /^Class 8 · 2 of 5$/);
  });
});

test("a copied answer can't complete mastery: no try follows the worked solution (plan §5 rule 12)", async () => {
  await withStudent(async (harness, studentId) => {
    const skillId = "CALC.DIFF.POWER-RULE";
    // Two right answers on two items: learning, with two unaided attempts.
    for (let index = 0; index < 2; index += 1) await practiseOnce(harness, skillId, "right");
    const next = await harness.run({ type: "practice_next", skillId });
    const item = itemOf(harness, next);
    const attemptId = next.attempt!.attemptId;
    await harness.run({ type: "practice_submit", attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    let reply = await harness.run({ type: "practice_hint", attemptId });
    while (!reply.hint.isFullSolution) reply = await harness.run({ type: "practice_hint", attemptId });
    assert.equal(reply.attempt.finished, true);
    // Before the fix, typing the shown answer here mastered the skill (p 0.9999, "latest attempt correct").
    await rejectsWith(harness.run({ type: "practice_submit", attemptId, answer: answerFor(item, "right"), timeTakenMs: 5000 }), "conflict");
    const state = (await harness.run({ type: "learner_get" })).skills.find((skill) => skill.skillId === skillId)!;
    assert.equal(state.status, "learning");
    assert.equal(harness.runtime.store.listEvidence(studentId).at(-1)!.outcome, "incorrect");
    // The question like it comes next even when the bridge picks.
    const yourTurn = await harness.run({ type: "practice_next" });
    assert.equal(yourTurn.attempt!.skill.skillId, skillId);
    assert.ok(yourTurn.attempt!.detail!.endsWith("· Your turn"), yourTurn.attempt!.detail!);
    assert.notEqual(yourTurn.attempt!.item.itemId, item.id);
  });
});

test("after I don't know a question like it comes next, even when the set has ended; it never brings another", async () => {
  const harness = openCommandHarness({ settings: { practiceSetSize: 2 } });
  try {
    await enrolFixtureStudent(harness);
    const first = await practiseOnce(harness, null, "right");
    const skillId = first.next.attempt!.skill.skillId;
    const second = await practiseOnce(harness, null, "dont-know");
    assert.deepEqual([second.next.attempt!.skill.skillId, second.next.attempt!.detail!.endsWith("2 of 2")], [skillId, true]);
    // The set of two has ended, but the shown solution is followed up first.
    const yourTurn = await harness.run({ type: "practice_next" });
    assert.equal(yourTurn.attempt!.skill.skillId, skillId);
    assert.ok(yourTurn.attempt!.detail!.endsWith("· Your turn"), yourTurn.attempt!.detail!);
    assert.notEqual(yourTurn.attempt!.item.itemId, second.next.attempt!.item.itemId);
    await harness.run({ type: "practice_submit", attemptId: yourTurn.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1000 });
    const after = await harness.run({ type: "practice_next" });
    assert.ok(!after.attempt!.detail!.endsWith("Your turn"), after.attempt!.detail!);
  } finally {
    harness.close();
  }
});

test("the last wrong try says the answer and points at the worked solution, never \"have another look\"", async () => {
  await withStudent(async (harness) => {
    const next = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    const item = itemOf(harness, next);
    const first = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    assert.match(first.feedback.feedbackMarkdown, /^Not quite\. (Have another look|Check your method on this one)\.$/);
    const second = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 20_000 });
    assert.equal(second.attempt.finished, true);
    assert.ok(second.feedback.solution);
    assert.doesNotMatch(second.feedback.feedbackMarkdown, /another look|Check your method/);
    const answerLatex = second.feedback.solution!.answerLatex!;
    assert.ok(
      [`Not quite. The answer is $${answerLatex}$. Here's how it goes.`, `Not quite: that's a common mix-up. The answer is $${answerLatex}$. Here's how it goes.`].includes(
        second.feedback.feedbackMarkdown,
      ),
      second.feedback.feedbackMarkdown,
    );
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
    // Back at the skill, the missed item's solution is followed by one like it (rule 10).
    assert.equal(back.attempt!.detail, "Class 10 · Your turn");
    // More misses in the same session don't probe again.
    const backItem = itemOf(harness, back);
    await harness.run({ type: "practice_submit", attemptId: back.attempt!.attemptId, answer: answerFor(backItem, "wrong"), timeTakenMs: 20_000 });
    await harness.run({ type: "practice_submit", attemptId: back.attempt!.attemptId, answer: answerFor(backItem, "wrong"), timeTakenMs: 20_000 });
    const afterMisses = (await harness.run({ type: "practice_next", skillId: "ALG.QUAD.STANDARD-FORM" })).attempt!;
    assert.equal(afterMisses.skill.skillId, "ALG.QUAD.STANDARD-FORM");
    // A your-turn question that's missed doesn't bring another: the set carries on.
    assert.match(afterMisses.detail!, /^Class 10 · \d of 5$/);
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
