// bridge-learning's spaced reviews over simulated days: a card when a skill
// is mastered (wherever it was mastered), review_next only when one is due,
// one graded try on a fresh item, the rating from the grade (Again, Hard,
// Good, Easy) and the FSRS schedule that follows, a lapse sending the skill
// back to learning until it is mastered again, the quiet credit to a strong
// prerequisite, interleaving, and the errors.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompiledItem } from "../src/graph/compileGraph.js";
import { LearningCommandError, type LearningAttempt, type LearningErrorCode } from "../src/learning/learningProtocol.js";
import { lapsedCardDueAt, readReviewCards, reviewSchedulerSettings } from "../src/reviews/reviewCards.js";
import { fastAnswerMilliseconds, reviewRatingFor } from "../src/reviews/reviewRating.js";
import { answerFor, enrolFixtureStudent, eventsNamed, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";

const day = 86_400_000;

async function rejectsWith(promise: Promise<unknown>, code: LearningErrorCode): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof LearningCommandError && error.code === code);
}

async function withStudent(run: (harness: CommandHarness, studentId: string) => Promise<void>): Promise<void> {
  const harness = openCommandHarness();
  try {
    await run(harness, await enrolFixtureStudent(harness));
  } finally {
    harness.close();
  }
}

function itemOf(harness: CommandHarness, attempt: LearningAttempt): CompiledItem {
  return harness.runtime.graph!.item(attempt.item.itemId)!;
}

/** Right answers in free practice until the skill is mastered. */
async function master(harness: CommandHarness, skillId: string): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    const next = await harness.run({ type: "practice_next", skillId });
    const reply = await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(itemOf(harness, next.attempt!), "right"), timeTakenMs: 60_000 });
    harness.advanceMinutes(1);
    if (reply.skillChange?.statusAfter === "mastered") return;
  }
  throw new Error(`${skillId} wasn't mastered`);
}

async function review(harness: CommandHarness, how: "right" | "wrong" | "dont-know", options: { timeTakenMs?: number; hint?: boolean } = {}) {
  const next = await harness.run({ type: "review_next" });
  assert.ok(next.attempt, "a review is due");
  if (options.hint) await harness.run({ type: "review_hint", attemptId: next.attempt.attemptId });
  const reply = await harness.run({
    type: "review_submit",
    attemptId: next.attempt.attemptId,
    answer: answerFor(itemOf(harness, next.attempt), how),
    timeTakenMs: options.timeTakenMs ?? 60_000,
  });
  return { next, reply };
}

test("the rating comes from the grade: wrong Again, a hint Hard, right Good, right and fast Easy", () => {
  assert.equal(reviewRatingFor({ verdict: "incorrect", hintsUsed: 0, timeTakenMs: 1000, itemKind: "mcq" }), "again");
  assert.equal(reviewRatingFor({ verdict: "dont-know", hintsUsed: 0, timeTakenMs: null, itemKind: "numeric" }), "again");
  assert.equal(reviewRatingFor({ verdict: "correct", hintsUsed: 1, timeTakenMs: 1000, itemKind: "mcq" }), "hard");
  assert.equal(reviewRatingFor({ verdict: "correct", hintsUsed: 0, timeTakenMs: fastAnswerMilliseconds.mcq! + 1, itemKind: "mcq" }), "good");
  assert.equal(reviewRatingFor({ verdict: "correct", hintsUsed: 0, timeTakenMs: null, itemKind: "mcq" }), "good");
  assert.equal(reviewRatingFor({ verdict: "correct", hintsUsed: 0, timeTakenMs: fastAnswerMilliseconds.numeric!, itemKind: "numeric" }), "easy");
  assert.equal(reviewSchedulerSettings.version, "FSRS-6");
  assert.equal(reviewSchedulerSettings.desiredRetention, 0.9);
});

test("a mastered skill comes back when FSRS says, on a fresh item, and the intervals grow with each Good", async () => {
  await withStudent(async (harness, studentId) => {
    assert.deepEqual(await harness.run({ type: "review_next" }), { attempt: null, dueCount: 0, nextDueAt: null });
    await master(harness, "ALG.LIN.SOLVE");
    const masteredAt = Date.parse(harness.runtime.store.listEvidence(studentId).at(-1)!.recordedAt);
    const waiting = await harness.run({ type: "review_next" });
    assert.deepEqual([waiting.attempt, waiting.dueCount], [null, 0]);
    assert.equal(Date.parse(waiting.nextDueAt!) - masteredAt, 3 * day);

    // Not yet: a minute before it's due.
    harness.setTime(new Date(Date.parse(waiting.nextDueAt!) - 60_000).toISOString());
    assert.equal((await harness.run({ type: "review_next" })).attempt, null);
    harness.advanceMinutes(61);
    const today = (await harness.run({ type: "today_get" })).today;
    assert.deepEqual([today.dueReviews.count, today.dueReviews.skills[0].skillId, today.dueReviews.skills[0].gradeLabel], [1, "ALG.LIN.SOLVE", "Class 8"]);
    assert.equal((await harness.run({ type: "learner_get" })).skills.find((skill) => skill.skillId === "ALG.LIN.SOLVE")!.status, "due");

    const answeredBefore = harness.runtime.store.listEvidence(studentId).map((row) => row.itemId);
    const first = await review(harness, "right");
    const attempt = first.next.attempt!;
    assert.deepEqual([attempt.mode, attempt.detail, attempt.maximumTries, attempt.review!.dueAt, attempt.review!.lastReviewedAt], ["review", "Review 1 of 1", 1, waiting.nextDueAt, null]);
    // Fresh: not the item answered last.
    assert.notEqual(attempt.item.itemId, answeredBefore.at(-1));
    assert.equal(first.reply.rating, "good");
    assert.equal(first.reply.feedback.verdict, "correct");
    assert.ok(first.reply.feedback.solution);
    assert.deepEqual([first.reply.attempt.finished, first.reply.dueCount], [true, 0]);
    assert.deepEqual([first.reply.skillChange!.statusBefore, first.reply.skillChange!.statusAfter], ["due", "mastered"]);
    const reviewedAt = harness.now().getTime();
    // FSRS-6 with its default weights: a Good three days in sets the next review two weeks out.
    assert.equal(Date.parse(first.reply.nextDueAt!) - reviewedAt, 14 * day);
    const row = harness.runtime.store.listEvidence(studentId).at(-1)!;
    assert.equal(row.phase, "review");
    assert.equal(harness.runtime.store.getSession(row.sessionId!)!.kind, "review");
    assert.equal(eventsNamed(harness, "learner_updated").at(-1)!.reason, "review");

    // Three more Goods on time: each interval longer than the last.
    let previousInterval = 14 * day;
    let dueAt = Date.parse(first.reply.nextDueAt!);
    for (let index = 0; index < 3; index += 1) {
      harness.setTime(new Date(dueAt).toISOString());
      const { reply } = await review(harness, "right");
      const interval = Date.parse(reply.nextDueAt!) - harness.now().getTime();
      assert.ok(interval > previousInterval, `interval ${interval / day} days after ${previousInterval / day}`);
      assert.ok(interval <= 365 * day);
      previousInterval = interval;
      dueAt = Date.parse(reply.nextDueAt!);
    }
    const card = readReviewCards(harness.runtime.store, studentId).get("ALG.LIN.SOLVE")!;
    assert.deepEqual([card.record.reviewCount, card.record.lastRating, card.record.lapse], [4, "good", null]);
  });
});

test("a fast clean answer is Easy (a longer gap than Good), and a hint makes it Hard (a shorter one)", async () => {
  const intervals: Record<string, number> = {};
  for (const how of ["easy", "good", "hard"] as const) {
    await withStudent(async (harness) => {
      await master(harness, "ALG.LIN.SOLVE");
      harness.advanceDays(3);
      const { next, reply } = await review(harness, "right", { timeTakenMs: how === "easy" ? 5000 : 60_000, hint: how === "hard" });
      assert.equal(reply.rating, how);
      if (how === "hard") assert.ok(next.attempt!.nextHintLevel !== null);
      intervals[how] = Date.parse(reply.nextDueAt!) - harness.now().getTime();
    });
  }
  assert.ok(intervals.easy > intervals.good && intervals.good > intervals.hard, JSON.stringify(intervals));
});

test("a review's hints stop before anything that gives the answer: no worked solution before its one try (plan §5 rule 7)", async () => {
  await withStudent(async (harness, studentId) => {
    await master(harness, "ALG.LIN.SOLVE");
    harness.advanceDays(4);
    const next = await harness.run({ type: "review_next" });
    const attemptId = next.attempt!.attemptId;
    const levels = next.attempt!.item.hintLevels;
    // Before the try: the idea, and the first step when the item has one (neither states its answer here).
    const allowedBeforeTry = levels.filter((level) => level <= 2);
    const given: number[] = [];
    for (const expected of allowedBeforeTry) {
      const reply = await harness.run({ type: "review_hint", attemptId });
      assert.equal(reply.hint.level, expected);
      assert.equal(reply.hint.isFullSolution, false);
      given.push(reply.hint.level);
    }
    const waiting = (await harness.run({ type: "review_next" })).attempt!;
    assert.equal(waiting.attemptId, attemptId);
    // One try, so nothing comes after it either: the button goes, and nothing says "after a try".
    assert.deepEqual([waiting.nextHintLevel, waiting.moreHintsAfterTry, waiting.finished], [null, false, false]);
    // Asking again and again never reaches the worked solution.
    for (let index = 0; index < 3; index += 1) {
      await assert.rejects(
        harness.run({ type: "review_hint", attemptId }),
        (error: unknown) => error instanceof LearningCommandError && error.code === "conflict" && /Have a go first/.test(error.message),
      );
    }
    assert.ok(waiting.hintsGiven.every((hint) => !hint.isFullSolution && !hint.markdown.includes("**Answer:**")));
    // The try itself is the student's: rated Hard for the hints, and graded as usual.
    const reply = await harness.run({ type: "review_submit", attemptId, answer: answerFor(itemOf(harness, waiting), "right"), timeTakenMs: 30_000 });
    assert.deepEqual([reply.rating, reply.attempt.finished, reply.attempt.nextHintLevel], ["hard", true, null]);
    assert.equal(harness.runtime.store.listEvidence(studentId).at(-1)!.hintsUsed, Math.max(...given));
  });
});

test("a wrong review says the answer and points at the worked solution, never \"have another look\"", async () => {
  await withStudent(async (harness) => {
    await master(harness, "ALG.LIN.SOLVE");
    harness.advanceDays(3);
    const { reply } = await review(harness, "wrong");
    assert.equal(reply.attempt.finished, true);
    assert.doesNotMatch(reply.feedback.feedbackMarkdown, /another look/);
    assert.match(reply.feedback.feedbackMarkdown, /^Not quite[.:].* The answer is \$.+\$\. Here's how it goes\.$/);
  });
});

test("a failed review sends the skill back to learning; mastering it again puts the card back with its memory", async () => {
  await withStudent(async (harness, studentId) => {
    await master(harness, "ALG.LIN.SOLVE");
    harness.advanceDays(3);
    const { reply } = await review(harness, "wrong");
    assert.deepEqual([reply.rating, reply.nextDueAt, reply.attempt.finished, reply.dueCount], ["again", null, true, 0]);
    assert.ok(reply.feedback.solution, "the worked solution after a miss");
    assert.equal(reply.skillChange!.statusAfter, "learning");
    const lapsed = readReviewCards(harness.runtime.store, studentId).get("ALG.LIN.SOLVE")!;
    assert.ok(lapsed.record.lapse?.rated);
    assert.equal(lapsed.record.card.lapses, 1);
    assert.equal(harness.runtime.store.listFsrsCards(studentId)[0].dueAt, lapsedCardDueAt.toISOString());
    assert.equal(harness.runtime.store.dueReviewSkillIds(studentId, new Date("2030-01-01")).size, 0);
    const state = (await harness.run({ type: "learner_get" })).skills.find((skill) => skill.skillId === "ALG.LIN.SOLVE")!;
    assert.deepEqual([state.status, state.dueAt], ["learning", null]);
    harness.advanceDays(10);
    assert.equal((await harness.run({ type: "review_next" })).attempt, null);

    await master(harness, "ALG.LIN.SOLVE");
    const back = readReviewCards(harness.runtime.store, studentId).get("ALG.LIN.SOLVE")!;
    assert.equal(back.record.lapse, null);
    assert.equal(back.record.card.lapses, 1);
    assert.ok(back.dueAt!.getTime() > harness.now().getTime());
    assert.equal(back.record.firstMasteredAt, lapsed.record.firstMasteredAt);
    assert.notEqual(back.record.masteredAt, lapsed.record.masteredAt);
  });
});

test("a Good review quietly credits a strong prerequisite that is due, so it isn't asked straight after", async () => {
  await withStudent(async (harness, studentId) => {
    // The formula stands on standard form (essential, conf 0.9, weight 0.9).
    await master(harness, "ALG.QUAD.FORMULA");
    harness.advanceMinutes(10);
    await master(harness, "ALG.QUAD.STANDARD-FORM");
    harness.advanceDays(3);
    harness.advanceMinutes(60);
    const due = await harness.run({ type: "review_next" });
    assert.equal(due.dueCount, 2);
    assert.equal(due.attempt!.skill.skillId, "ALG.QUAD.FORMULA");
    const reply = await harness.run({ type: "review_submit", attemptId: due.attempt!.attemptId, answer: answerFor(itemOf(harness, due.attempt!), "right"), timeTakenMs: 60_000 });
    assert.equal(reply.rating, "good");
    assert.equal(reply.dueCount, 0);
    const credited = readReviewCards(harness.runtime.store, studentId).get("ALG.QUAD.STANDARD-FORM")!;
    assert.equal(credited.record.creditCount, 1);
    assert.equal(credited.record.reviewCount, 0);
    assert.ok(credited.dueAt!.getTime() > harness.now().getTime() + 7 * day);
    assert.ok(eventsNamed(harness, "learner_updated").at(-1)!.changedSkillIds.includes("ALG.QUAD.STANDARD-FORM"));
  });
});

test("reviews interleave: after one from a cluster, another cluster's comes next while one waits", async () => {
  await withStudent(async (harness) => {
    await master(harness, "ALG.QUAD.FORMULA");
    harness.advanceMinutes(5);
    await master(harness, "ALG.QUAD.STANDARD-FORM");
    harness.advanceMinutes(5);
    await master(harness, "ALG.LIN.SOLVE");
    harness.advanceDays(4);
    // A hint keeps the formula's review Hard, so it credits nothing.
    const first = await review(harness, "right", { hint: true });
    assert.deepEqual([first.next.attempt!.skill.skillId, first.next.attempt!.detail, first.reply.rating], ["ALG.QUAD.FORMULA", "Review 1 of 3", "hard"]);
    const second = await harness.run({ type: "review_next" });
    assert.equal(second.attempt!.skill.skillId, "ALG.LIN.SOLVE");
    assert.equal(second.attempt!.detail, "Review 2 of 3");
    assert.equal(second.dueCount, 2);
  });
});

test("an unfinished review stays on screen; an unreadable answer records nothing and keeps the try", async () => {
  await withStudent(async (harness, studentId) => {
    await master(harness, "ALG.QUAD.STANDARD-FORM");
    harness.advanceDays(3);
    const first = await harness.run({ type: "review_next" });
    const again = await harness.run({ type: "review_next" });
    assert.equal(again.attempt!.attemptId, first.attempt!.attemptId);
    const evidenceBefore = harness.runtime.store.listEvidence(studentId).length;
    const unreadable = await harness.run({ type: "review_submit", attemptId: first.attempt!.attemptId, answer: { kind: "latex", latex: "\\frac{" }, timeTakenMs: 1000 });
    assert.deepEqual([unreadable.rating, unreadable.feedback.verdict, unreadable.attempt.finished, unreadable.dueCount], [null, "unreadable", false, 1]);
    assert.equal(harness.runtime.store.listEvidence(studentId).length, evidenceBefore);
    await rejectsWith(harness.run({ type: "review_submit", attemptId: "review-unknown", answer: { kind: "dont-know" }, timeTakenMs: 1 }), "not-found");
    // A practice attempt id isn't a review's.
    const practice = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
    await rejectsWith(harness.run({ type: "review_submit", attemptId: practice.attempt!.attemptId, answer: { kind: "dont-know" }, timeTakenMs: 1 }), "not-found");
    const hint = await harness.run({ type: "review_hint", attemptId: first.attempt!.attemptId });
    assert.equal(hint.hint.level, 1);
  });
});

test("a skill mastered in placement gets its card too, and reviews need a student", async () => {
  const harness = openCommandHarness();
  try {
    await rejectsWith(harness.run({ type: "review_next" }), "no-student");
    const studentId = await enrolFixtureStudent(harness);
    // Three right answers on the power rule in placement master it.
    let state = (await harness.run({ type: "placement_start" })).placement;
    while (state.question) {
      const item = harness.runtime.graph!.item(state.question.item.itemId)!;
      harness.advanceMinutes(1);
      state = (await harness.run({ type: "placement_answer", placementId: state.placementId, itemId: item.id, answer: answerFor(item, item.skill.startsWith("ALG.QUAD") ? "dont-know" : "right"), timeTakenMs: 20_000 })).placement;
    }
    const mastered = (await harness.run({ type: "learner_get" })).skills.filter((skill) => skill.status === "mastered").map((skill) => skill.skillId);
    assert.deepEqual([...readReviewCards(harness.runtime.store, studentId).keys()].sort(), [...mastered].sort());
  } finally {
    harness.close();
  }
});
