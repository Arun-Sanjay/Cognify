// Offline checks of the step state machine (plan §5 rules 1, 5, 6, 9, 10, 11,
// 12, 13, 15; §6.4), as scripted sessions against a fake learner model.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlannedSegment } from "../src/tutor/sessionPlanner.js";
import {
  advanceTutorSession,
  classifyWrongAnswer,
  createTutorSession,
  currentTutorTurn,
  restoreTutorSession,
  shownStepCountFor,
  shownStepsFor,
  type GradedAnswer,
  type TutorEffect,
  type TutorEvent,
  type TutorSessionState,
} from "../src/tutor/stepMachine.js";
import { choosePracticeItem } from "../src/tutor/practiceItemChoice.js";
import { composeTurnBrief } from "../src/tutor/turnBrief.js";
import { clock, fakeContext, itemBank, planWith, practiceItem, type FakeContext } from "./tutorTestFixtures.js";

const right: GradedAnswer = { outcome: "correct", gradedBy: "cas" };
const wrong: GradedAnswer = { outcome: "incorrect", gradedBy: "cas" };

const newSkill = (skillId: string, fresh: boolean): PlannedSegment => ({
  kind: "new-skill",
  skillId,
  estimatedMinutes: fresh ? 12 : 7,
  fresh,
  unlockedGoalSkillCount: 1,
  cluster: "",
});

/** An event without its time: the session's clock adds one unless the test gives it. */
type EventWithoutTime = TutorEvent extends infer Event ? (Event extends TutorEvent ? Omit<Event, "at"> & { at?: string } : never) : never;

/** Drives a session one event at a time, checking after each that the state survives a save and restore. */
class Session {
  state: TutorSessionState;
  effects: TutorEffect[] = [];
  readonly time = clock();

  constructor(
    segments: PlannedSegment[],
    readonly context: FakeContext = fakeContext(),
  ) {
    this.state = createTutorSession({ sessionId: "ses-1", studentId: "stu-1", plan: planWith(segments), at: this.time.at(0) });
  }

  send(event: EventWithoutTime): TutorEffect[] {
    const before = JSON.stringify(this.state);
    const at = event.at ?? this.time.next(10);
    const result = advanceTutorSession(this.state, { ...event, at } as TutorEvent, this.context);
    assert.equal(JSON.stringify(this.state), before, "advancing never changes the state it was given");
    assert.deepEqual(restoreTutorSession(JSON.stringify(result.state)), result.state, "the state is plain JSON");
    this.state = result.state;
    this.effects = result.effects;
    return result.effects;
  }

  start() {
    return this.send({ type: "start" });
  }
  continue() {
    return this.send({ type: "continue" });
  }
  answer(grade: GradedAnswer, itemId = this.openItemId!, answerText = "x = ?") {
    return this.send({ type: "answer", itemId, grade, answerText });
  }
  ask(kind: "hint" | "example" | "answer", at?: string) {
    return this.send({ type: "help-request", kind, at });
  }

  get frame() {
    return this.state.stack.at(-1);
  }
  get step() {
    return this.frame?.step;
  }
  get openItemId() {
    return this.frame?.item?.item.itemId;
  }
  get turn() {
    return currentTutorTurn(this.state);
  }
}

test("a fresh skill: brief → teach → worked example → faded practice → check → mastered", () => {
  const session = new Session([newSkill("ALG.QUAD", true)]);
  session.start();
  assert.equal(session.step, "brief");
  assert.deepEqual(session.continue(), [{ kind: "teach", skillId: "ALG.QUAD", angle: 0, misconceptionId: null }]);
  session.continue();
  assert.equal(session.step, "worked-example");
  assert.equal(session.frame!.item!.purpose, "worked-example");
  assert.equal(session.turn.mayRevealAnswer, true, "a worked example is shown in full");

  session.continue();
  assert.deepEqual([session.step, session.frame!.item!.fadeStage, session.frame!.item!.shownStepCount], ["guided-practice", "last-step-blank", 2]);
  assert.equal(session.turn.cardToShowItemId, session.openItemId);
  session.answer(right);
  assert.deepEqual([session.frame!.item!.fadeStage, session.frame!.item!.shownStepCount], ["more-blanks", 1]);
  session.answer(right);
  assert.deepEqual([session.frame!.item!.fadeStage, session.frame!.item!.shownStepCount], ["solve-yourself", 0]);
  session.answer(right);
  assert.equal(session.step, "independent-check");

  session.context.masteredSkillIds.add("ALG.QUAD");
  const effects = session.answer(right);
  assert.equal(session.state.status, "finished");
  assert.deepEqual(session.state.outcomes, [{ segmentIndex: 0, kind: "new-skill", skillId: "ALG.QUAD", result: "mastered" }]);
  assert.ok(effects.some((effect) => effect.kind === "session-finished"));

  const recorded = session.context.recorded;
  assert.deepEqual(recorded.map((attempt) => attempt.hintsUsed), [1, 1, 0, 0], "faded examples are aided; only the last two earn credit");
  assert.deepEqual(recorded.map((attempt) => attempt.afterInstruction), [true, false, false, false], "the first attempt after teaching follows instruction");
  assert.ok(recorded.every((attempt) => attempt.phase === "tutor" && attempt.sessionId === "ses-1" && attempt.studentId === "stu-1"));
  assert.equal(new Set(recorded.map((attempt) => attempt.itemId)).size, 4, "every problem is a different item");
});

test("a slip on the check gets a pointer to the step, and a fixed answer with help doesn't count as the check", () => {
  const session = new Session([newSkill("ALG.QUAD", false)], fakeContext({ probabilities: { "ALG.QUAD": 0.9 } }));
  session.start();
  session.continue();
  assert.deepEqual([session.step, session.frame!.item!.fadeStage], ["guided-practice", "solve-yourself"], "a skill started before skips the teaching");
  session.answer(right);
  assert.equal(session.step, "independent-check");
  const checkItemId = session.openItemId;
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.diagnosis?.errorClass, "slip");
  assert.equal(session.state.lastExchange?.feedbackLevel, 1);
  assert.equal(session.openItemId, checkItemId, "same problem, another try");
  session.answer(right);
  assert.equal(session.state.lastExchange?.transition, "aided-check");
  assert.equal(session.step, "guided-practice");
  session.answer(right);
  assert.equal(session.step, "independent-check");
  assert.notEqual(session.openItemId, checkItemId, "a fresh problem for the new check");
  session.answer(right);
  assert.deepEqual(session.state.outcomes.map((outcome) => outcome.result), ["checked"], "mastery is the learner model's call");
});

test("a misconception is re-taught from another angle, aimed at it, before any more practice", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  const effects = session.answer({ ...wrong, misconceptionIds: ["MIS.SIGN"] });
  assert.deepEqual(effects.filter((effect) => effect.kind === "teach"), [{ kind: "teach", skillId: "ALG.LIN", angle: 1, misconceptionId: "MIS.SIGN" }]);
  assert.equal(session.step, "teach");
  assert.equal(session.state.lastExchange?.transition, "reteach");
  session.continue();
  assert.equal(session.step, "worked-example");
  session.continue();
  assert.deepEqual([session.step, session.frame!.item!.fadeStage], ["guided-practice", "last-step-blank"]);
});

test("two misses probe the weakest prerequisite, down at most two levels, then a short lesson and back up (rule 5)", () => {
  const context = fakeContext({ probabilities: { "ALG.QUAD": 0.3, "ALG.LIN": 0.4, "ALG.EXPR": 0.6, "NUM.FRAC": 0.5 } });
  const session = new Session([newSkill("ALG.QUAD", false)], context);
  session.start();
  session.continue();
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.diagnosis?.errorClass, "undiagnosed", "one miss isn't evidence of a gap");
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.diagnosis?.errorClass, "missing-prerequisite");
  assert.deepEqual([session.frame!.role, session.frame!.skillId, session.step, session.frame!.levelsDown], ["probe", "ALG.LIN", "prerequisite-probe", 1]);
  assert.equal(session.frame!.item!.ladder.helpMode, "off", "a probe is answered without help");

  session.answer(wrong);
  assert.deepEqual([session.frame!.skillId, session.frame!.levelsDown], ["NUM.FRAC", 2]);
  session.answer(wrong);
  assert.equal(session.state.stack.length, 3, "never more than two levels below the segment's skill");
  assert.deepEqual([session.frame!.role, session.step], ["prerequisite-lesson", "brief"]);
  assert.equal(session.state.lastExchange?.transition, "prerequisite-lesson-started");

  // The lesson on the deepest gap: teach, a worked example, one of their own.
  session.continue();
  assert.equal(session.step, "teach");
  session.continue();
  session.continue();
  assert.deepEqual([session.step, session.frame!.item!.fadeStage], ["guided-practice", "solve-yourself"]);
  session.answer(right);
  // Back up: the level-1 probe that failed becomes a lesson too.
  assert.deepEqual([session.frame!.skillId, session.frame!.role, session.step], ["ALG.LIN", "prerequisite-lesson", "brief"]);
  session.continue();
  session.continue();
  session.continue();
  session.answer(right);
  // And back to the segment's skill: a worked example, then fading again.
  assert.deepEqual([session.frame!.skillId, session.frame!.role, session.step], ["ALG.QUAD", "segment", "worked-example"]);
  assert.equal(session.state.lastExchange?.transition, "returned-from-prerequisite");

  assert.deepEqual(
    context.recorded.map((attempt) => `${attempt.skillId}:${attempt.phase}:${attempt.outcome}`),
    [
      "ALG.QUAD:tutor:incorrect",
      "ALG.QUAD:tutor:incorrect",
      "ALG.LIN:probe:incorrect",
      "NUM.FRAC:probe:incorrect",
      "NUM.FRAC:tutor:correct",
      "ALG.LIN:tutor:correct",
    ],
  );
});

test("a probe answered right sends the skill back to be re-taught from another angle", () => {
  const session = new Session([newSkill("ALG.QUAD", false)], fakeContext({ probabilities: { "ALG.QUAD": 0.3, "ALG.LIN": 0.4, "ALG.EXPR": 0.6 } }));
  session.start();
  session.continue();
  session.answer(wrong);
  session.answer(wrong);
  const effects = session.answer(right);
  assert.deepEqual(effects.filter((effect) => effect.kind === "teach"), [{ kind: "teach", skillId: "ALG.QUAD", angle: 1, misconceptionId: null }]);
  assert.equal(session.state.lastExchange?.transition, "probe-correct");
  assert.equal(session.state.stack.length, 1);
});

test("Claude's label of the broken prerequisite is probed straight away", () => {
  const session = new Session([newSkill("ALG.QUAD", false)], fakeContext({ probabilities: { "ALG.QUAD": 0.3, "ALG.LIN": 0.4, "ALG.EXPR": 0.6 } }));
  session.start();
  session.continue();
  session.answer({ ...wrong, gradedBy: "cas", suspectedPrerequisiteSkillId: "ALG.EXPR" });
  assert.deepEqual([session.frame!.role, session.frame!.skillId], ["probe", "ALG.EXPR"]);
});

test("a word problem missed after its bare equation was solved is rephrased, not re-taught (rule 6)", () => {
  const items = itemBank(["ALG.LIN", "NUM.FRAC"]);
  items.set("ALG.LIN", items.get("ALG.LIN")!.map((item) => ({ ...item, presentation: "word-problem" as const, bareFormItemId: "ALG.LIN.bare" })));
  const context = fakeContext({ items });
  context.answeredCorrectlyBefore = (itemId) => itemId === "ALG.LIN.bare";
  const session = new Session([newSkill("ALG.LIN", false)], context);
  session.start();
  session.continue();
  const itemId = session.openItemId;
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.diagnosis?.errorClass, "language");
  assert.equal(session.state.lastExchange?.transition, "rephrase");
  assert.equal(session.openItemId, itemId);
  session.answer(right);
  const retry = context.recorded.at(-1)!;
  assert.equal(retry.hintsUsed, 0, "a rephrase isn't maths help");
  assert.equal(retry.afterInstruction, false);
});

test("two misses with no gap to probe switch to a worked example of a different problem, then fading (rule 9)", () => {
  const session = new Session([newSkill("NUM.FRAC", false)]);
  session.start();
  session.continue();
  const failedItemId = session.openItemId;
  session.answer(wrong);
  assert.equal(session.turn.mayRevealAnswer, false, "one attempt and one hint don't allow the answer");
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.transition, "worked-example-switch");
  assert.equal(session.step, "worked-example");
  assert.notEqual(session.openItemId, failedItemId, "the example is a near-identical problem, not the one they missed");
  session.continue();
  assert.deepEqual([session.step, session.frame!.item!.fadeStage], ["guided-practice", "last-step-blank"]);
});

test("rapid hint requests are logged as gaming and answered with a request for any attempt (rule 11)", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  session.ask("hint", session.time.at(100));
  const effects = session.ask("hint", session.time.at(104));
  assert.deepEqual(session.state.lastExchange?.helpDecision, {
    kind: "ask-for-attempt",
    reason: "gaming",
    offer: "example-then-your-turn",
    gamingSignal: "rapid-hint-requests",
  });
  assert.ok(effects.some((effect) => effect.kind === "log" && effect.entry.kind === "gaming"));
  assert.equal(session.state.log.filter((entry) => entry.kind === "gaming").length, 1);
});

test("asking for an example shows a near-identical problem worked, and this one stays theirs", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  const openItemId = session.openItemId;
  session.ask("example");
  const example = session.state.lastExchange?.exampleItem;
  assert.ok(example && example.itemId !== openItemId);
  assert.notEqual(example.answerLatex, session.frame!.item!.item.answerLatex, "the example never shares the open problem's answer");
  assert.equal(session.openItemId, openItemId);
  assert.equal(session.turn.mayRevealAnswer, false);
});

test("a shown step is followed by a near-identical your-turn problem before moving on (rule 10)", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  const shownItem = session.frame!.item!.item;
  session.answer(wrong); // feedback, level 1
  session.ask("hint", session.time.at(200)); // level 2
  session.ask("answer", session.time.at(300));
  assert.deepEqual(session.state.lastExchange?.helpDecision, { kind: "show-step", level: 4 });
  session.answer(right);
  assert.equal(session.state.lastExchange?.transition, "your-turn");
  const yourTurn = session.frame!.item!;
  assert.equal(yourTurn.isYourTurn, true);
  assert.equal(yourTurn.item.difficulty, shownItem.difficulty, "near-identical: same difficulty");
  assert.notEqual(yourTurn.item.itemId, shownItem.itemId);
  session.answer(right);
  assert.equal(session.context.recorded.at(-1)!.hintsUsed, 1, "a your-turn right after a shown solution isn't unaided");
  assert.equal(session.step, "independent-check");
});

test("the no-help problem refuses hints, is gone through after a miss, then a your-turn, then retrieval to the end", () => {
  const session = new Session([
    { kind: "no-help-check", skillId: "ALG.LIN", estimatedMinutes: 3 },
    { kind: "retrieval", skillIds: ["ALG.LIN", "NUM.FRAC"], estimatedMinutes: 3 },
  ]);
  session.start();
  assert.equal(session.frame!.item!.purpose, "no-help-check");
  assert.equal(session.turn.allowedHintLevel, null);
  session.ask("hint");
  assert.deepEqual(session.state.lastExchange?.helpDecision, { kind: "help-off" });
  const missedItemId = session.openItemId;
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.walkthroughItem?.itemId, missedItemId);
  assert.equal(session.frame!.item!.purpose, "your-turn");
  assert.equal(session.frame!.item!.ladder.helpMode, "on", "the your-turn problem comes with help");
  session.answer(wrong);
  assert.deepEqual(session.state.outcomes, [{ segmentIndex: 0, kind: "no-help-check", skillId: "ALG.LIN", result: "wrong" }]);

  assert.equal(session.frame!.item!.purpose, "retrieval");
  assert.equal(session.turn.retrievalQuestionNumber, 1);
  assert.ok(!session.state.usedItemIds.slice(0, -1).includes(session.openItemId!), "retrieval uses a problem not seen this session");
  session.answer(right);
  assert.equal(session.frame!.skillId, "NUM.FRAC");
  const effects = session.answer(right);
  assert.equal(session.state.status, "finished");
  const finished = effects.find((effect) => effect.kind === "session-finished");
  assert.deepEqual(finished?.kind === "session-finished" && finished.summary.outcomes.map((outcome) => outcome.result), ["wrong", "correct", "correct"]);
});

test("past seven minutes of remediation the item is gone through, one your-turn follows, and the skill is deferred (rule 15)", () => {
  const session = new Session([newSkill("ALG.LIN", false), { kind: "no-help-check", skillId: "NUM.FRAC", estimatedMinutes: 3 }]);
  session.start();
  session.continue();
  const missedItemId = session.openItemId;
  session.answer(wrong, missedItemId, "x = 1");
  const firstMissAt = Date.parse(session.state.remediationStartedAt!);
  session.send({ type: "continue", at: new Date(firstMissAt + 5 * 60_000 + 1000).toISOString() });
  assert.equal(session.turn.remediation.status, "wrap-up");
  session.send({ type: "answer", itemId: missedItemId!, grade: wrong, answerText: "x = 2", at: new Date(firstMissAt + 7 * 60_000 + 1000).toISOString() });
  assert.equal(session.state.lastExchange?.transition, "deferred-by-cap");
  assert.equal(session.state.lastExchange?.walkthroughItem?.itemId, missedItemId);
  assert.ok(session.state.log.some((entry) => entry.kind === "remediation-cap"));
  session.send({ type: "answer", itemId: session.openItemId!, grade: right, at: new Date(firstMissAt + 8 * 60_000).toISOString() });
  assert.deepEqual(session.state.deferredSkillIds, ["ALG.LIN"]);
  assert.equal(session.state.outcomes[0].result, "deferred");
  assert.equal(session.frame?.skillId, "NUM.FRAC", "the session moves on");
});

test("ending early jumps to the no-help problem and retrieval, and says where to pick up next time", () => {
  const session = new Session([
    { kind: "quick-win", skillId: "NUM.FRAC", estimatedMinutes: 2, reason: "verified-skill" },
    newSkill("ALG.QUAD", true),
    newSkill("TRIG.IDENT", true),
    { kind: "no-help-check", skillId: "ALG.LIN", estimatedMinutes: 3 },
    { kind: "retrieval", skillIds: ["NUM.FRAC"], estimatedMinutes: 1.5 },
  ]);
  session.start();
  session.answer(right);
  assert.equal(session.frame!.skillId, "ALG.QUAD");
  session.continue();
  session.send({ type: "end-session" });
  assert.equal(session.state.lastExchange?.transition, "session-ended-early");
  assert.equal(session.frame!.item!.purpose, "no-help-check");
  assert.deepEqual(
    session.state.outcomes.map((outcome) => `${outcome.skillId}:${outcome.result}`),
    ["NUM.FRAC:correct", "ALG.QUAD:stopped", "TRIG.IDENT:skipped"],
  );
  session.answer(right);
  const effects = session.answer(right);
  const finished = effects.find((effect) => effect.kind === "session-finished");
  assert.equal(finished?.kind === "session-finished" && finished.summary.resumeSkillId, "ALG.QUAD");
  assert.equal(finished?.kind === "session-finished" && finished.summary.endedEarly, true);
});

test("Claude's hint over the allowed level is logged and carried to the next turn's brief", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  session.send({ type: "hint-reported", level: 3 });
  assert.ok(session.state.log.some((entry) => entry.kind === "hint-over-allowed" && entry.reported === 3 && entry.allowed === 0));
  session.send({ type: "continue" });
  assert.deepEqual(session.state.lastExchange?.hintOverAllowed, { reported: 3, allowed: 0 });
});

test("sentences the answer guard held are logged and named in the next turn's brief", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  session.send({ type: "reply-guarded", sentences: 2 });
  assert.equal(session.state.lastExchange?.sentencesHeldLastReply, undefined, "a report about the last reply doesn't start a turn");
  session.send({ type: "continue" });
  assert.equal(session.state.lastExchange?.sentencesHeldLastReply, 2);
  session.send({ type: "end-session" });
  session.answer(right);
  assert.ok(session.state.log.some((entry) => entry.kind === "answer-held" && entry.sentences === 2));
});

test("a review is recorded as a review; its your-turn after two misses is ordinary practice", () => {
  const session = new Session([{ kind: "review", skillId: "ALG.LIN", estimatedMinutes: 3, dueAt: null }]);
  session.start();
  assert.equal(session.frame!.item!.purpose, "review");
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.feedbackLevel, 1);
  session.answer(wrong);
  assert.equal(session.state.lastExchange?.transition, "worked-example-switch");
  assert.ok(session.state.lastExchange?.exampleItem, "a worked near-identical example first");
  assert.equal(session.frame!.item!.purpose, "your-turn");
  session.answer(right);
  assert.equal(session.state.status, "finished");
  assert.deepEqual(session.context.recorded.map((attempt) => attempt.phase), ["review", "review", "tutor"]);
  assert.equal(session.state.outcomes[0].result, "wrong", "a review reports its first answer");
});

test("the cap reached during a probe drops the probes and goes through the segment's problem", () => {
  const session = new Session([newSkill("ALG.QUAD", false)], fakeContext({ probabilities: { "ALG.QUAD": 0.3, "ALG.LIN": 0.4, "ALG.EXPR": 0.6 } }));
  session.start();
  session.continue();
  const segmentItemId = session.openItemId;
  session.answer(wrong);
  const firstMissAt = Date.parse(session.state.remediationStartedAt!);
  session.answer(wrong);
  assert.equal(session.frame!.role, "probe");
  session.send({ type: "answer", itemId: session.openItemId!, grade: wrong, at: new Date(firstMissAt + 7 * 60_000 + 5000).toISOString() });
  assert.equal(session.state.stack.length, 1);
  assert.equal(session.state.lastExchange?.walkthroughItem?.itemId, segmentItemId);
  assert.equal(session.frame!.item!.endsFrameAs, "deferred");
});

test("a question during teaching is a conversation turn: the lesson doesn't move on", () => {
  const session = new Session([newSkill("ALG.QUAD", true)]);
  session.start();
  session.continue();
  assert.equal(session.step, "teach");
  session.send({ type: "conversation" });
  assert.equal(session.step, "teach");
  assert.equal(session.state.lastExchange?.event, "conversation");
  session.continue();
  assert.equal(session.step, "worked-example");
});

test("an answer to a problem that isn't open is ignored and logged", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  const openItemId = session.openItemId;
  session.answer(right, "SOMETHING.ELSE");
  assert.equal(session.openItemId, openItemId);
  assert.equal(session.context.recorded.length, 0);
  assert.ok(session.state.log.some((entry) => entry.kind === "ignored-event"));
});

test("a session restored from JSON carries on exactly where it was", () => {
  const session = new Session([newSkill("ALG.QUAD", true)]);
  session.start();
  session.continue();
  session.continue();
  session.continue();
  const saved = JSON.stringify(session.state);
  const restored = restoreTutorSession(saved);
  const event: TutorEvent = { type: "answer", at: session.time.next(), itemId: session.openItemId!, grade: right };
  assert.deepEqual(advanceTutorSession(restored, event, fakeContext()).state, advanceTutorSession(session.state, event, fakeContext()).state);
  assert.throws(() => restoreTutorSession(JSON.stringify({ ...JSON.parse(saved), schemaVersion: 99 })), /schema 99/);
});

test("a skill with no items left ends its run instead of stalling", () => {
  const items = new Map([["ALG.LIN", [practiceItem("ALG.LIN", 1)]]]);
  const session = new Session([newSkill("ALG.LIN", false), { kind: "retrieval", skillIds: ["ALG.LIN"], estimatedMinutes: 1.5 }], fakeContext({ items }));
  session.start();
  session.continue();
  session.answer(right);
  // No unseen item for the check, and none for retrieval: the session ends.
  assert.equal(session.state.status, "finished");
  assert.ok(session.state.log.some((entry) => entry.kind === "no-item"));
});

// MARK: Pure helpers

test("wrong answers are classified in the order language, misconception, slip, missing prerequisite", () => {
  const item = practiceItem("ALG.LIN", 1);
  const base = {
    item,
    grade: wrong,
    failedAttemptsOnItem: 1,
    failedSinceCorrectOnSkill: 1,
    skillProbability: 0.5,
    knownThreshold: 0.8,
    previousAttemptOnSkillCorrect: false,
    bareFormSolved: false,
    prerequisiteProbeSkillId: "NUM.FRAC",
    labelledPrerequisite: false,
  };
  assert.equal(classifyWrongAnswer({ ...base, item: { ...item, presentation: "word-problem" }, bareFormSolved: true, grade: { ...wrong, misconceptionIds: ["M"] } }).errorClass, "language");
  assert.equal(classifyWrongAnswer({ ...base, grade: { ...wrong, misconceptionIds: ["M"] }, skillProbability: 0.95 }).errorClass, "misconception");
  assert.equal(classifyWrongAnswer({ ...base, skillProbability: 0.95 }).errorClass, "slip");
  assert.equal(classifyWrongAnswer({ ...base, previousAttemptOnSkillCorrect: true }).errorClass, "slip");
  assert.equal(classifyWrongAnswer({ ...base, skillProbability: 0.95, grade: { outcome: "dont-know", gradedBy: "none" } }).errorClass, "undiagnosed", "“I don't know” is never a slip");
  assert.equal(classifyWrongAnswer({ ...base, skillProbability: 0.95, failedAttemptsOnItem: 2, failedSinceCorrectOnSkill: 2 }).errorClass, "missing-prerequisite");
  assert.equal(classifyWrongAnswer({ ...base, labelledPrerequisite: true }).errorClass, "missing-prerequisite");
  assert.equal(classifyWrongAnswer(base).errorClass, "undiagnosed");
  assert.equal(classifyWrongAnswer({ ...base, failedSinceCorrectOnSkill: 2, prerequisiteProbeSkillId: undefined }).errorClass, "undiagnosed");
});

test("a faded example never shows worked a step that already gives the answer away", () => {
  const item = practiceItem("ALG.LIN", 1, {
    prompt: "Solve $2x + 4 = 10$.",
    answerLatex: "x = 3",
    solutionSteps: [
      { text: "Subtract 4 from both sides.", resultLatex: "2x = 6" },
      { text: "Divide both sides by 2.", resultLatex: "x = \\frac{6}{2}" },
      { text: "Simplify.", resultLatex: "x = 3" },
    ],
  });
  assert.equal(shownStepCountFor(item, "last-step-blank"), 1, "x = 6/2 is the answer, so step 2 stays blank too");
  assert.equal(shownStepCountFor(item, "more-blanks"), 1);
  assert.equal(shownStepCountFor(item, "full-example"), 3, "a worked example shows everything");
  assert.equal(shownStepCountFor(practiceItem("ALG.LIN", 2), "last-step-blank"), 2);
});

test("fading shows all steps, then all but the last, then about half, then none", () => {
  assert.deepEqual(["full-example", "last-step-blank", "more-blanks", "solve-yourself"].map((stage) => shownStepsFor(stage as never, 3)), [3, 2, 1, 0]);
  assert.deepEqual(["full-example", "last-step-blank", "more-blanks", "solve-yourself"].map((stage) => shownStepsFor(stage as never, 4)), [4, 3, 2, 0]);
  assert.deepEqual(["last-step-blank", "more-blanks"].map((stage) => shownStepsFor(stage as never, 1)), [0, 0]);
});

// MARK: Review round two (2026-11-13)

test("time running out goes to the closing problem as a normal end: not marked as ended early, and the skill is picked up next time", () => {
  const session = new Session([
    { kind: "quick-win", skillId: "NUM.FRAC", estimatedMinutes: 2, reason: "verified-skill" },
    newSkill("ALG.QUAD", true),
    newSkill("TRIG.IDENT", true),
    { kind: "no-help-check", skillId: "ALG.LIN", estimatedMinutes: 3 },
    { kind: "retrieval", skillIds: ["NUM.FRAC"], estimatedMinutes: 1.5 },
  ]);
  session.start();
  session.answer(right);
  session.send({ type: "end-session", reason: "time-up" });
  assert.equal(session.state.lastExchange?.transition, "time-up");
  assert.equal(session.state.endedEarly, false);
  assert.equal(session.frame!.item!.purpose, "no-help-check");
  assert.deepEqual(
    session.state.outcomes.map((outcome) => `${outcome.skillId}:${outcome.result}`),
    ["NUM.FRAC:correct", "ALG.QUAD:stopped", "TRIG.IDENT:skipped"],
  );
  assert.ok(session.state.log.some((entry) => entry.kind === "segment-skipped" && entry.reason === "the session's time was up"));
  session.answer(right);
  const effects = session.answer(right);
  const finished = effects.find((effect) => effect.kind === "session-finished");
  assert.equal(finished?.kind === "session-finished" && finished.summary.endedEarly, false, "the summary says done, not ended early");
  assert.equal(finished?.kind === "session-finished" && finished.summary.resumeSkillId, "ALG.QUAD");
  assert.equal(session.state.lastExchange?.transition, "session-finished");
  assert.match(composeTurnBrief(session.turn) ?? "", /^Now: The session is done\./m);
});

test("a skill out of fresh items brings back the one not yet solved, least recently shown, never the one just solved, and the brief says it's a repeat", () => {
  // Three items: the worked example takes the easy one, faded practice the other two; "solve it yourself" has to reuse one.
  const items = new Map([["ALG.LIN", [practiceItem("ALG.LIN", 1, { difficulty: 1 }), practiceItem("ALG.LIN", 2), practiceItem("ALG.LIN", 3)]]]);
  const context = fakeContext({ items });
  context.answeredCorrectlyBefore = (itemId) => context.recorded.some((attempt) => attempt.itemId === itemId && attempt.outcome === "correct");
  const session = new Session([newSkill("ALG.LIN", true)], context);
  session.start();
  session.continue();
  session.continue();
  assert.equal(session.openItemId, "ALG.LIN.i1", "the worked example");
  session.continue();
  assert.equal(session.openItemId, "ALG.LIN.i2");
  assert.equal(session.frame!.item!.seenEarlierThisSession, undefined, "a fresh item isn't marked");
  session.answer(right);
  assert.equal(session.openItemId, "ALG.LIN.i3");
  session.answer(right);
  // Before: the same difficulty won, so i2 (just solved two turns ago) came back word for word. Now the example they only watched.
  assert.equal(session.openItemId, "ALG.LIN.i1");
  assert.equal(session.frame!.item!.seenEarlierThisSession, true);
  assert.match(composeTurnBrief(session.turn) ?? "", /They've seen this problem earlier today \(there's no new one\): say so/);
});

test("reusing items: least recently shown first, solved ones last, and never the one just solved", () => {
  const items = [1, 2, 3, 4].map((number) => practiceItem("ALG.LIN", number));
  const choose = (input: Partial<Parameters<typeof choosePracticeItem>[0]>) =>
    choosePracticeItem({ items, purpose: "guided", usedThisSession: new Set(items.map((item) => item.itemId)), ...input })?.itemId;
  assert.equal(choose({ usedInOrder: ["ALG.LIN.i1", "ALG.LIN.i2", "ALG.LIN.i3", "ALG.LIN.i4", "ALG.LIN.i1"] }), "ALG.LIN.i2", "the least recently shown");
  assert.equal(choose({ usedInOrder: ["ALG.LIN.i1", "ALG.LIN.i2", "ALG.LIN.i3", "ALG.LIN.i4"], answeredCorrectly: (itemId) => itemId !== "ALG.LIN.i3" }), "ALG.LIN.i3", "one not yet solved first");
  assert.equal(choose({ usedInOrder: ["ALG.LIN.i1", "ALG.LIN.i2", "ALG.LIN.i3", "ALG.LIN.i4"], justSolvedItemId: "ALG.LIN.i1" }), "ALG.LIN.i2", "never the one just solved");
  assert.equal(
    choosePracticeItem({ items: [items[0]], purpose: "guided", usedThisSession: new Set([items[0].itemId]), justSolvedItemId: items[0].itemId }),
    undefined,
    "not even when it's the only one left: the step ends instead",
  );
  // Fresh items still come first, as before.
  assert.equal(choosePracticeItem({ items, purpose: "guided", usedThisSession: new Set(["ALG.LIN.i1", "ALG.LIN.i2"]), usedInOrder: ["ALG.LIN.i1", "ALG.LIN.i2"] })?.itemId, "ALG.LIN.i3");
});

test("an example asked for right after a hint is shown, not refused as gaming (rule 11)", () => {
  const session = new Session([newSkill("ALG.LIN", false)]);
  session.start();
  session.continue();
  session.ask("hint", session.time.at(100));
  session.ask("example", session.time.at(104));
  assert.deepEqual(session.state.lastExchange?.helpDecision, { kind: "worked-example", reason: "asked-for-example" });
  assert.ok(session.state.lastExchange?.exampleItem, "an example to show");
  assert.equal(session.state.log.filter((entry) => entry.kind === "gaming").length, 0);
  assert.match(composeTurnBrief(session.turn) ?? "", /^Worked example to show in full: /m);
});
