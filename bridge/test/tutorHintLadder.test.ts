// Offline checks of the hint ladder (plan §5 rules 7, 9, 10, 11, 12).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aidBeforeNextAttempt,
  closeLadder,
  decideHelpRequest,
  giveFeedbackAfterWrongAnswer,
  mayRevealAnswer,
  maximumHintLevel,
  recordLadderAttempt,
  recordReportedHint,
  shouldSwitchToWorkedExample,
  startHintLadder,
  type HelpRequestKind,
  type HintLadderState,
} from "../src/tutor/hintLadder.js";
import { clock } from "./tutorTestFixtures.js";

const time = clock();
const ladder = (overrides: Partial<Parameters<typeof startHintLadder>[0]> = {}) =>
  startHintLadder({ itemId: "item-1", at: time.at(0), helpMode: "on", topicIsNew: false, ...overrides });

/** Requests a minute apart, so none of them is "rapid". */
function ask(state: HintLadderState, kind: HelpRequestKind, secondsFromStart: number) {
  return decideHelpRequest(state, { at: time.at(secondsFromStart), kind });
}

test("on a topic they've met, the ladder opens with “what do you think?” and climbs one rung per request", () => {
  let state = ladder();
  const levels: unknown[] = [];
  for (const seconds of [60, 120, 180]) {
    const decided = ask(state, "hint", seconds);
    state = decided.state;
    levels.push(decided.decision.kind === "give-hint" ? decided.decision.level : decided.decision.kind);
  }
  assert.deepEqual(levels, [0, 1, 2]);
});

test("before any attempt it stops at level 2, and never with a dead end: an attempt or an example is offered", () => {
  let state = ladder();
  for (const seconds of [60, 120, 180]) state = ask(state, "hint", seconds).state;
  const atTheTop = ask(state, "hint", 240);
  assert.deepEqual(atTheTop.decision, { kind: "ask-for-attempt", reason: "top-of-ladder-before-attempt", offer: "hint-or-example" });
  const example = ask(atTheTop.state, "example", 300);
  assert.deepEqual(example.decision, { kind: "worked-example", reason: "asked-for-example" });
  assert.equal(example.state.exampleShown, true);
});

test("on a brand-new topic the ladder starts at level 1 and may reach 3 before an attempt (don't stonewall)", () => {
  let state = ladder({ topicIsNew: true });
  assert.equal(maximumHintLevel(state), 3);
  const levels: unknown[] = [];
  for (const seconds of [60, 120, 180]) {
    const decided = ask(state, "hint", seconds);
    state = decided.state;
    levels.push(decided.decision.kind === "give-hint" ? decided.decision.level : decided.decision.kind);
  }
  assert.deepEqual(levels, [1, 2, 3]);
});

test("the answer is never allowed before an attempt plus levels 1 and 2", () => {
  let state = ladder();
  assert.equal(mayRevealAnswer(state), false);
  state = recordLadderAttempt(state, { at: time.at(30), outcome: "incorrect" });
  assert.equal(mayRevealAnswer(state), false, "an attempt alone isn't enough");
  state = giveFeedbackAfterWrongAnswer(state, time.at(31)).state; // level 1
  assert.equal(mayRevealAnswer(state), false, "level 1 alone isn't enough");
  state = ask(state, "hint", 120).state; // level 2
  assert.equal(mayRevealAnswer(state), true);
  assert.equal(maximumHintLevel(state), 4);
  const justTellMe = ask(state, "answer", 200);
  assert.deepEqual(justTellMe.decision, { kind: "show-step", level: 4 });
  assert.equal(justTellMe.state.solutionShown, true, "a shown step must be followed by a your-turn problem (rule 10)");
});

test("“I don't know” isn't an attempt for the answer's gate, but it is a failed attempt for rule 9", () => {
  let state = ladder();
  state = recordLadderAttempt(state, { at: time.at(30), outcome: "dont-know" });
  state = giveFeedbackAfterWrongAnswer(state, time.at(31)).state;
  state = ask(state, "hint", 120).state;
  assert.equal(mayRevealAnswer(state), false);
  state = recordLadderAttempt(state, { at: time.at(150), outcome: "dont-know" });
  assert.equal(shouldSwitchToWorkedExample(state), true);
  const decided = ask(state, "hint", 240);
  assert.deepEqual(decided.decision, { kind: "worked-example", reason: "two-failed-attempts" });
});

test("“just tell me” before it's allowed gives the next rung and asks for any attempt; asked again, it's gaming", () => {
  let state = ladder();
  const first = ask(state, "answer", 60);
  assert.deepEqual(first.decision, { kind: "give-hint", level: 0, askForAttempt: true });
  state = first.state;
  const second = ask(state, "answer", 200);
  assert.deepEqual(second.decision, {
    kind: "ask-for-attempt",
    reason: "gaming",
    offer: "example-then-your-turn",
    gamingSignal: "repeated-just-tell-me",
  });
  assert.equal(second.state.hints.length, first.state.hints.length, "gaming doesn't climb the ladder");
  assert.deepEqual(second.state.gamingSignals.map((entry) => entry.signal), ["repeated-just-tell-me"]);
});

test("rapid hint requests with no attempt between are gaming; an attempt resets the window", () => {
  let state = ladder();
  state = ask(state, "hint", 60).state;
  const rapid = ask(state, "hint", 65);
  assert.equal(rapid.decision.kind, "ask-for-attempt");
  assert.equal(rapid.decision.kind === "ask-for-attempt" && rapid.decision.gamingSignal, "rapid-hint-requests");
  state = recordLadderAttempt(rapid.state, { at: time.at(70), outcome: "incorrect" });
  const afterAttempt = ask(state, "hint", 75);
  assert.equal(afterAttempt.decision.kind, "give-hint", "after an attempt a quick request is fine");
});

test("help off: no hints until the problem closes, then it may be gone through", () => {
  let state = ladder({ helpMode: "off" });
  assert.equal(maximumHintLevel(state), null);
  assert.deepEqual(ask(state, "hint", 60).decision, { kind: "help-off" });
  assert.equal(giveFeedbackAfterWrongAnswer(state, time.at(61)).level, null);
  state = recordLadderAttempt(state, { at: time.at(90), outcome: "incorrect" });
  assert.equal(mayRevealAnswer(state), false);
  state = closeLadder(state);
  assert.equal(mayRevealAnswer(state), true);
});

test("feedback after a wrong answer is the next rung, at least level 1", () => {
  let state = recordLadderAttempt(ladder(), { at: time.at(30), outcome: "incorrect" });
  const first = giveFeedbackAfterWrongAnswer(state, time.at(31));
  assert.equal(first.level, 1);
  state = recordLadderAttempt(first.state, { at: time.at(60), outcome: "incorrect" });
  assert.equal(giveFeedbackAfterWrongAnswer(state, time.at(61)).level, 2);
});

test("every kind of help counts against mastery credit, except “what do you think?” (rule 12)", () => {
  let state = ladder();
  assert.equal(aidBeforeNextAttempt(state), 0);
  state = ask(state, "hint", 60).state; // level 0
  assert.equal(aidBeforeNextAttempt(state), 0);
  state = ask(state, "hint", 120).state; // level 1
  assert.equal(aidBeforeNextAttempt(state), 1);
  state = ask(state, "example", 180).state;
  assert.equal(aidBeforeNextAttempt(state), 2);
  assert.equal(aidBeforeNextAttempt(ladder({ builtInAid: 1 })), 1, "a faded example's shown steps are help");
});

test("Claude's [[hint:n]] over the turn's level is flagged, and counted as help either way", () => {
  let state = recordLadderAttempt(ladder(), { at: time.at(30), outcome: "incorrect" });
  state = giveFeedbackAfterWrongAnswer(state, time.at(31)).state; // turn level 1
  const over = recordReportedHint(state, { at: time.at(40), level: 3 });
  assert.equal(over.overAllowed, true);
  assert.equal(over.allowedLevel, 1);
  assert.equal(aidBeforeNextAttempt(over.state), 2);
  const within = recordReportedHint(state, { at: time.at(40), level: 1 });
  assert.equal(within.overAllowed, false);
  assert.equal(aidBeforeNextAttempt(within.state), 1, "the same rung isn't counted twice");
  assert.equal(recordReportedHint(state, { at: time.at(40), level: 4 }).state.solutionShown, true);
  const helpOff = recordReportedHint(ladder({ helpMode: "off" }), { at: time.at(40), level: 1 });
  assert.equal(helpOff.overAllowed, true, "any hint while help is off is over");
});

test("the ladder never changes the state it was given", () => {
  const state = ladder();
  const before = JSON.stringify(state);
  ask(state, "hint", 60);
  recordLadderAttempt(state, { at: time.at(30), outcome: "incorrect" });
  giveFeedbackAfterWrongAnswer(state, time.at(31));
  recordReportedHint(state, { at: time.at(40), level: 2 });
  assert.equal(JSON.stringify(state), before);
});

test("asking for an example is never gaming, however soon after a hint: the example is rule 11's own remedy", () => {
  // The first real-Claude run: Hint, then Example a few seconds later, was answered with "give me just the sign first".
  const afterHint = ask(ladder(), "hint", 100).state;
  const example = ask(afterHint, "example", 104);
  assert.deepEqual(example.decision, { kind: "worked-example", reason: "asked-for-example" });
  assert.deepEqual(example.state.gamingSignals, []);
  // "Just tell me" again and again still is gaming, and the ladder doesn't climb for it.
  const once = ask(ladder(), "answer", 100).state;
  const twice = ask(once, "answer", 160);
  assert.equal(twice.decision.kind, "ask-for-attempt");
  assert.equal(twice.decision.kind === "ask-for-attempt" && twice.decision.gamingSignal, "repeated-just-tell-me");
  // Rapid hints too.
  const rapid = ask(ask(ladder(), "hint", 100).state, "hint", 104);
  assert.equal(rapid.decision.kind === "ask-for-attempt" && rapid.decision.gamingSignal, "rapid-hint-requests");
});
