// bridge-learning's Today: today_get on an empty Mac (no graph, a skeleton,
// no student, no placement) and on a busy student two weeks in (the plan, due
// reviews, the streak in local days, minutes per week, gaps fixed this week,
// misconceptions, progress against placement, the exam countdown).

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyActivity, localDayKey, startOfLocalWeek, streakSummary } from "../src/learning/learningActivity.js";
import { todaySessionMinutes, todaySessionMinutesFor } from "../src/learning/todayCommands.js";
import type { SessionRecord } from "../src/learner/learnerStore.js";
import type { EvidenceRecord } from "../src/learner/learnerTypes.js";
import { answerFor, enrolFixtureStudent, openCommandHarness, type CommandHarness } from "./fixtures/learning/commandHarness.js";
import { skeletonGraphContent } from "./learningTestFixtures.js";

async function withHarness(run: (harness: CommandHarness) => Promise<void>, options: Parameters<typeof openCommandHarness>[0] = {}): Promise<void> {
  const harness = openCommandHarness(options);
  try {
    await run(harness);
  } finally {
    harness.close();
  }
}

async function practise(harness: CommandHarness, skillId: string, how: "right" | "wrong", minutes = 2): Promise<void> {
  const next = await harness.run({ type: "practice_next", skillId });
  const item = harness.runtime.graph!.item(next.attempt!.item.itemId)!;
  harness.advanceMinutes(minutes);
  await harness.run({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, how), timeTakenMs: minutes * 60_000 });
}

async function placeWithQuadraticGap(harness: CommandHarness): Promise<void> {
  let state = (await harness.run({ type: "placement_start" })).placement;
  while (state.question) {
    const item = harness.runtime.graph!.item(state.question.item.itemId)!;
    harness.advanceMinutes(1);
    const how = item.skill.startsWith("ALG.QUAD") ? "dont-know" : "right";
    state = (await harness.run({ type: "placement_answer", placementId: state.placementId, itemId: item.id, answer: answerFor(item, how), timeTakenMs: 30_000 })).placement;
  }
}

test("Today works with no graph, a skeleton, no student and no placement, and says which", async () => {
  await withHarness(
    async (harness) => {
      const today = (await harness.run({ type: "today_get" })).today;
      assert.equal(today.hero.state, "graph-not-ready");
      assert.match(today.hero.message!, /isn't built yet/);
      assert.equal(today.generatedAt, harness.now().toISOString());
      assert.deepEqual([today.streak.current, today.streak.longest, today.streak.activeToday, today.streak.days.length], [0, 0, false, 84]);
      assert.equal(today.streak.days.at(-1)!.date, "2026-11-13");
      assert.ok(today.streak.days.every((day) => !day.active && day.minutes === 0));
      assert.deepEqual(today.progress.weeklyMinutes.map((week) => week.weekStart), ["2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"]);
      assert.deepEqual([today.dueReviews, today.gapsFixedThisWeek, today.exam, today.progress.strands], [{ count: 0, skills: [] }, { count: 0, skills: [] }, null, []]);
    },
    { graph: "missing" },
  );
  await withHarness(
    async (harness) => {
      const hero = (await harness.run({ type: "today_get" })).today.hero;
      assert.equal(hero.state, "graph-not-ready");
      assert.match(hero.message!, /still being written/);
    },
    { graph: skeletonGraphContent() },
  );
  await withHarness(async (harness) => {
    assert.equal((await harness.run({ type: "today_get" })).today.hero.state, "needs-route");
    await enrolFixtureStudent(harness);
    await harness.run({ type: "set_exam_date", date: "2026-12-08", label: "End-sem" });
    const today = (await harness.run({ type: "today_get" })).today;
    assert.deepEqual([today.hero.state, today.hero.planPreview, today.hero.estimatedMinutes], ["needs-placement", [], null]);
    assert.deepEqual(today.exam, { date: "2026-12-08", label: "End-sem", daysLeft: 25 });
    assert.ok(today.progress.strands.length > 0);
    assert.equal(today.progress.placementComparison, null);
  });
});

test("with every goal it can teach known and nothing due, Today is all caught up until the next review", async () => {
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    let state = (await harness.run({ type: "placement_start" })).placement;
    while (state.question) {
      const item = harness.runtime.graph!.item(state.question.item.itemId)!;
      harness.advanceMinutes(1);
      state = (await harness.run({ type: "placement_answer", placementId: state.placementId, itemId: item.id, answer: answerFor(item, "right"), timeTakenMs: 20_000 })).placement;
    }
    const today = (await harness.run({ type: "today_get" })).today;
    assert.equal(today.hero.state, "all-caught-up");
    const cards = harness.runtime.store.listFsrsCards(harness.runtime.localStudent()!.studentId);
    assert.ok(cards.length > 0);
    assert.equal(today.hero.nextReviewAt, cards.map((card) => card.dueAt).sort()[0]);
    // Mastered in the placement test: known all along, not a gap fixed.
    assert.equal(today.gapsFixedThisWeek.count, 0);
  });
});

test("a busy fortnight: the plan, due reviews, the streak in local days, weekly minutes, gaps fixed and progress", async () => {
  // Monday 2 November, 10:00 in India.
  await withHarness(
    async (harness) => {
      await enrolFixtureStudent(harness);
      await harness.run({ type: "set_exam_date", date: "2026-12-08", label: "Maths 1 end-sem" });
      await placeWithQuadraticGap(harness);
      // Tuesday to Thursday: a little each day. Friday and Saturday off.
      for (const date of ["2026-11-03", "2026-11-04", "2026-11-05"]) {
        harness.setTime(`${date}T04:30:00.000Z`);
        await practise(harness, "ALG.LIN.SOLVE", "right");
      }
      // Sunday to Thursday of the next week.
      harness.setTime("2026-11-08T04:30:00.000Z");
      await practise(harness, "CALC.DIFF.POWER-RULE", "right");
      harness.setTime("2026-11-09T04:30:00.000Z");
      await practise(harness, "CALC.DIFF.POWER-RULE", "right");
      harness.setTime("2026-11-10T04:30:00.000Z");
      for (let index = 0; index < 3; index += 1) await practise(harness, "ALG.QUAD.STANDARD-FORM", "right", 3);
      harness.setTime("2026-11-11T04:30:00.000Z");
      // A distractor that names a misconception.
      let mcq = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
      while (mcq.attempt!.item.kind !== "mcq") mcq = await harness.run({ type: "practice_next", skillId: "ALG.LIN.SOLVE" });
      await harness.run({ type: "practice_submit", attemptId: mcq.attempt!.attemptId, answer: answerFor(harness.runtime.graph!.item(mcq.attempt!.item.itemId)!, "wrong"), timeTakenMs: 60_000 });
      harness.setTime("2026-11-12T04:30:00.000Z");
      await practise(harness, "CALC.DIFF.POWER-RULE", "right");
      // 00:30 on Friday 13th in India, still the 12th in UTC.
      harness.setTime("2026-11-12T19:00:00.000Z");
      await practise(harness, "CALC.DIFF.POWER-RULE", "right");
      harness.setTime("2026-11-13T09:00:00.000Z");

      const today = (await harness.run({ type: "today_get" })).today;
      const days = new Map(today.streak.days.map((entry) => [entry.date, entry]));
      assert.deepEqual(
        ["2026-11-02", "2026-11-03", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-12", "2026-11-13"].map((date) => days.get(date)!.active),
        [true, true, true, false, false, true, true, true],
      );
      assert.deepEqual([today.streak.current, today.streak.longest, today.streak.activeToday], [6, 6, true]);
      assert.ok(days.get("2026-11-02")!.minutes >= 9, "the placement sitting counts");
      assert.equal(days.get("2026-11-10")!.minutes, 9);
      assert.equal(today.streak.days.at(-1)!.date, "2026-11-13");

      const weeks = today.progress.weeklyMinutes;
      assert.deepEqual(weeks.slice(-2).map((week) => week.weekStart), ["2026-11-02", "2026-11-09"]);
      const weekTotal = (monday: string) =>
        today.streak.days.filter((entry) => entry.date >= monday && entry.date < (monday === "2026-11-02" ? "2026-11-09" : "2026-11-16")).reduce((total, entry) => total + entry.minutes, 0);
      assert.ok(Math.abs(weeks.at(-1)!.minutes - weekTotal("2026-11-09")) <= 2);
      assert.ok(Math.abs(weeks.at(-2)!.minutes - weekTotal("2026-11-02")) <= 2);

      // Standard form was a gap at placement and was mastered on Tuesday.
      assert.deepEqual(
        today.gapsFixedThisWeek.skills.map((skill) => [skill.skillId, skill.fromGradeLabel]),
        [["ALG.QUAD.STANDARD-FORM", "Class 10"]],
      );
      assert.equal(today.gapsFixedThisWeek.count, 1);
      assert.equal(localDayKey(new Date(today.gapsFixedThisWeek.skills[0].fixedAt)), "2026-11-10");

      // The power rule was mastered in placement on the 2nd; its first review came due on the 5th.
      assert.ok(today.dueReviews.skills.some((skill) => skill.skillId === "CALC.DIFF.POWER-RULE"));
      assert.equal(today.dueReviews.count, today.dueReviews.skills.length);

      assert.equal(today.hero.state, "ready");
      const preview = today.hero.planPreview;
      assert.ok(preview.length >= 2);
      for (const item of preview) assert.match(item.title, /^(Quick win|Review|New|On your own|Retrieval): /);
      assert.ok(preview.some((item) => item.kind === "review" && item.skillId === "CALC.DIFF.POWER-RULE"));
      assert.ok(preview.some((item) => item.kind === "new-skill"));
      const sum = Math.round(preview.reduce((total, item) => total + item.estimatedMinutes, 0) * 100) / 100;
      assert.equal(today.hero.estimatedMinutes, sum);

      const misconception = today.progress.activeMisconceptions[0];
      assert.equal(misconception.skillId, "ALG.LIN.SOLVE");
      assert.match(misconception.misconceptionId, /^MIS\.ALG\.LIN\.SOLVE\./);
      assert.ok(misconception.text.length > 0);
      assert.equal(misconception.lastSeenAt, "2026-11-11T04:30:00.000Z");

      const algebra = today.progress.strands.find((strand) => strand.strandId === "ALG")!;
      assert.equal(algebra.name, "Algebra");
      assert.equal(algebra.share, (algebra.masteredCount + algebra.knownCount) / algebra.skillCount);
      const comparison = today.progress.placementComparison!;
      assert.ok(comparison.knownShareNow >= comparison.knownShareAtPlacement);
      assert.equal(today.exam!.daysLeft, 25);
    },
    { start: "2026-11-02T04:30:00.000Z" },
  );
});

test("time on task is the union of sessions and answers, split at local midnight, and a crashed session is capped", () => {
  const session = (sessionId: string, startedAt: string, endedAt: string | null): SessionRecord => ({ sessionId, studentId: "s", kind: "tutor", placementId: null, startedAt, endedAt, summary: null });
  const answer = (recordedAt: string, timeTakenMs: number | null, sessionId: string | null): EvidenceRecord =>
    ({ evidenceId: 1, studentId: "s", recordedAt, skillId: "A", itemId: "A.I1", itemKind: "mcq", phase: "tutor", outcome: "correct", gradedCorrectness: 1, gradedBy: "answer-key", firstErrorStep: null, misconceptionIds: [], hintsUsed: 0, timeTakenMs, afterInstruction: false, pPredBefore: 0.5, sessionId, guessOverride: null, slipOverride: null }) as EvidenceRecord;
  const now = new Date("2026-11-14T12:00:00.000Z");
  // 23:50 to 00:20 in India: ten minutes on the 12th, twenty on the 13th; the answer inside adds nothing.
  const activity = dailyActivity(
    [session("one", "2026-11-12T18:20:00.000Z", "2026-11-12T18:50:00.000Z"), session("crashed", "2026-11-13T10:00:00.000Z", null)],
    [answer("2026-11-12T18:40:00.000Z", 120_000, "one"), answer("2026-11-13T11:00:00.000Z", null, "crashed")],
    now,
  );
  assert.equal(Math.round(activity.minutesByDay.get("2026-11-12")!), 10);
  // The 13th: twenty minutes past midnight, then the session left open until its last answer (an hour).
  assert.equal(Math.round(activity.minutesByDay.get("2026-11-13")!), 20 + 60);
  const streak = streakSummary(activity, now);
  // Today (the 14th) is still empty: the streak counts from yesterday.
  assert.deepEqual([streak.current, streak.activeToday], [2, false]);
  assert.equal(localDayKey(startOfLocalWeek(new Date("2026-11-15T20:00:00.000Z"))), "2026-11-16");

  // A session that "ended" ten hours later (the app was left open) counts four hours at most.
  const leftOpen = dailyActivity([session("long", "2026-11-14T01:00:00.000Z", "2026-11-14T11:00:00.000Z")], [], now);
  assert.equal(Math.round(leftOpen.minutesByDay.get("2026-11-14")!), 240);
});

test("today_get plans the hero's session at the length the student uses, kept between 5 and 120 minutes", async () => {
  assert.deepEqual([todaySessionMinutesFor(undefined), todaySessionMinutesFor(null), todaySessionMinutesFor(Number.NaN)], [todaySessionMinutes, todaySessionMinutes, todaySessionMinutes]);
  assert.deepEqual([todaySessionMinutesFor(1), todaySessionMinutesFor(19.6), todaySessionMinutesFor(500)], [5, 20, 120]);
  await withHarness(async (harness) => {
    await enrolFixtureStudent(harness);
    await placeWithQuadraticGap(harness);
    // The power rule, mastered in placement, comes due for review three days later.
    harness.advanceDays(5);
    const byDefault = (await harness.run({ type: "today_get" })).today;
    const thirty = (await harness.run({ type: "today_get", sessionMinutes: 30 })).today.hero;
    const short = (await harness.run({ type: "today_get", sessionMinutes: 5 })).today.hero;
    assert.equal(byDefault.hero.state, "ready");
    assert.ok(byDefault.dueReviews.count > 0);
    assert.deepEqual(byDefault.hero, thirty, "left out, the tutor's default length");
    // Reviews get at most 30% of a session: none fit in 5 minutes (3 minutes each), one does in 30.
    assert.ok(thirty.planPreview.some((item) => item.kind === "review"));
    assert.ok(!short.planPreview.some((item) => item.kind === "review"));
    assert.ok(short.estimatedMinutes! < thirty.estimatedMinutes!, `${short.estimatedMinutes} then ${thirty.estimatedMinutes}`);
  });
});
