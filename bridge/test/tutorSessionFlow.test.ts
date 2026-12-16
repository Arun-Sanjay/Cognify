// Tutor sessions in chats, review round two (2026-11-13), in process on the
// fixture graph with the real learner model:
// - the teach step moves on once the student answers Claude's check
//   question, or says a go-ahead in any of the languages (it used to wait for
//   a bare "ok" and re-teach every turn);
// - when the planned minutes run out, the answer that ended the part still
//   counts this turn (its review rating, the brief's "Their answer"), and the
//   session finishes as done, not "ended early";
// - a language chosen in Settings during a session (or on Learn before
//   picking it up again) is the one the session explains in from then on;
// - the next English stage offered is one past the stage actually taught,
//   and a declined offer waits five more sessions.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { keyedChoices } from "../src/learning/itemPresentation.js";
import { readLanguageProfile, writeLanguageProfile } from "../src/learning/languageProfileStore.js";
import type { LearningBridgeEvent, LearnerAnswer } from "../src/learning/learningProtocol.js";
import type { LearningRuntime } from "../src/learning/learningRuntime.js";
import { englishStageSuggestionFor } from "../src/learning/tutorLanguage.js";
import { classifyStudentMessage, TutorSessions, type TutorTurnPlan } from "../src/learning/tutorSessions.js";
import { readReviewCards, syncReviewCards } from "../src/reviews/reviewCards.js";
import type { TutorTurn } from "../src/tutor/stepMachine.js";
import { fixtureRouteId, openFixtureRuntime } from "./learningTestFixtures.js";

function tickingClock(start = "2026-11-13T09:00:00.000Z"): { now: () => Date; advance: (milliseconds: number) => void } {
  let milliseconds = Date.parse(start);
  return { now: () => new Date((milliseconds += 30_000)), advance: (by) => (milliseconds += by) };
}

/** The local student on the fixture route, who solved two linear equations in placement. */
function seededRuntime() {
  const clock = tickingClock();
  const { runtime, folder } = openFixtureRuntime("fixture", clock.now);
  const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
  for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2"]) {
    const item = runtime.graph!.item(itemId)!;
    runtime.requireModel().recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "diagnostic", outcome: "correct", gradedBy: "cas" });
  }
  return { runtime, folder, clock, studentId: student.studentId };
}

function tutorSessionsFor(runtime: LearningRuntime, folder: string, now: () => Date, events: LearningBridgeEvent[] = [], logs: string[] = []) {
  return new TutorSessions({
    runtime: () => runtime,
    chatFolderPath: async (chatSessionId) => {
      const chatFolder = path.join(folder, "chats", chatSessionId);
      fs.mkdirSync(chatFolder, { recursive: true });
      return chatFolder;
    },
    emitEvent: (event) => events.push(event),
    indexFilePath: path.join(folder, "support", "tutor-sessions.json"),
    now,
    log: (line) => logs.push(line),
  });
}

function rightAnswerFor(runtime: LearningRuntime, itemId: string): LearnerAnswer {
  const item = runtime.graph!.item(itemId)!;
  return item.choices ? { kind: "choice", choiceId: keyedChoices(item).find((choice) => choice.correct)!.choiceId } : { kind: "latex", latex: item.answer! };
}

const nowLine = (plan: TutorTurnPlan) => (plan.brief ?? "").split("\n").find((line) => line.startsWith("Now: ")) ?? "";

/** Answers every card right and says "continue" otherwise, until the step is `step` (at most 12 turns). */
async function driveTo(sessions: TutorSessions, runtime: LearningRuntime, plan: TutorTurnPlan, step: string, turn: { number: number }): Promise<TutorTurnPlan> {
  while (plan.tutor.step !== step && turn.number < 12) {
    const card = plan.tutor.card;
    const answerable = card && card.purpose !== "worked-example";
    turn.number += 1;
    plan = answerable
      ? await sessions.beginTurn("chat-1", { kind: "answer", itemId: card.itemId, answer: rightAnswerFor(runtime, card.itemId), timeTakenMs: 60_000 }, `turn-${turn.number}`)
      : await sessions.beginTurn("chat-1", { kind: "continue" }, `turn-${turn.number}`);
  }
  assert.equal(plan.tutor.step, step);
  return plan;
}

// MARK: The teach step (review finding tutorlang-3)

test("at a teach step, answering Claude's check question moves on, and the brief has Claude say whether it's on track", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({ sessionMinutes: 30 }));
    const turn = { number: 1 };
    let plan = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    plan = await driveTo(sessions, runtime, plan, "teach", turn);
    assert.match(nowLine(plan), /Then one question to check they followed/);

    // A doubt keeps the step: Claude answers it first.
    plan = await sessions.beginTurn("chat-1", { kind: "message", text: "I don't get the bottom part" }, "turn-doubt");
    assert.equal(plan.tutor.step, "teach");
    assert.match(nowLine(plan), /^Now: Answer what they said/);

    // Their answer to the check question (not a go-ahead word, not a question): on to the worked example.
    plan = await sessions.beginTurn("chat-1", { kind: "message", text: "The bottom number tells you how many parts." }, "turn-answer");
    assert.equal(plan.tutor.step, "worked-example");
    assert.match(plan.brief ?? "", /^Their message answers the question you asked to check they followed: say in a sentence whether it's on track/m);
    assert.match(nowLine(plan), /^Now: Walk through the worked example above/);
  } finally {
    runtime.close();
  }
});

test("go-ahead words in every language move the lesson on; questions and doubts never do", () => {
  const at = (step: string, lastEvent: string | null = null) =>
    ({ frame: { step }, item: null, lastExchange: lastEvent ? { at: "", event: lastEvent } : null }) as unknown as TutorTurn;
  for (const text of ["Okay, I understand.", "yes please", "ಸರಿ, ಅರ್ಥ ಆಯ್ತು", "हाँ, समझ गया", "understood!", "ok 👍", "haan samajh gaya", "ಗೊತ್ತಾಯ್ತು", "Sure, let's go."]) {
    assert.equal(classifyStudentMessage(text, at("brief")), "continue", text);
  }
  for (const text of ["What's a denominator", "why?", "I didn't get that", "ಅರ್ಥ ಆಗಿಲ್ಲ", "समझ नहीं आया", "Can you explain it again", "wait", "no"]) {
    assert.equal(classifyStudentMessage(text, at("teach")), "conversation", text);
  }
  assert.equal(classifyStudentMessage("The top says how many we take.", at("teach")), "answers-check-question");
  // At a brief, a remark is answered once; a second one in a row moves on rather than going round again.
  assert.equal(classifyStudentMessage("I'm a bit nervous about this", at("brief")), "conversation");
  assert.equal(classifyStudentMessage("fine, I'll give it a go", at("brief", "conversation")), "continue");
  // With a problem open, a message is never a go-ahead.
  const open = { frame: { step: "guided-practice" }, item: { purpose: "guided", ladder: { closed: false } }, lastExchange: null } as unknown as TutorTurn;
  assert.equal(classifyStudentMessage("ok", open), "conversation");
});

// MARK: Time running out (tutorlang-4, tutorlang-7)

test("an answer that ends a part after the minutes are up still counts: its review is rated and the brief says how it went", async () => {
  const clock = tickingClock();
  const { runtime, folder } = openFixtureRuntime("fixture", clock.now);
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    const model = runtime.requireModel();
    for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3", "ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3"]) {
      const item = runtime.graph!.item(itemId)!;
      model.recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "tutor", outcome: "correct", gradedBy: "cas", hintsUsed: 0, recordedAt: clock.now() });
    }
    syncReviewCards({ model, studentId: student.studentId, now: clock.now() });
    clock.advance(60 * 86_400_000);
    const events: LearningBridgeEvent[] = [];
    const sessions = tutorSessionsFor(runtime, folder, clock.now, events);
    const prepared = sessions.prepareNewSession({ sessionMinutes: 10 });
    assert.equal(prepared.plan.segments[0].kind, "review");
    await sessions.createSession("chat-1", null, prepared);
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const card = first.tutor.card!;
    assert.equal(card.purpose, "review");
    const before = readReviewCards(runtime.store, student.studentId).get("ALG.LIN.SOLVE")!;
    clock.advance(15 * 60_000);
    const answered = await sessions.beginTurn("chat-1", { kind: "answer", itemId: card.itemId, answer: rightAnswerFor(runtime, card.itemId), timeTakenMs: 60_000 }, "turn-2");
    const after = readReviewCards(runtime.store, student.studentId).get("ALG.LIN.SOLVE")!;
    assert.equal(answered.feedback?.verdict, "correct");
    assert.equal(after.record.reviewCount, before.record.reviewCount + 1, "the review card is rated even though the time jump came in the same turn");
    assert.equal(after.record.lastRating, "good");
    assert.match(answered.brief ?? "", /^Their answer: .*, right, checked by the CAS; attempt 1 on this problem\.$/m);
    assert.match(answered.brief ?? "", /Today's time is nearly up/);
    assert.equal(answered.tutor.segments.find((segment) => segment.state === "current")?.kind, "no-help-check");

    // The closing problem and recall, then the end: done, not "ended early".
    let plan = answered;
    for (let turn = 3; plan.tutor.status !== "finished" && turn < 12; turn += 1) {
      const open = plan.tutor.card!;
      plan = await sessions.beginTurn("chat-1", { kind: "answer", itemId: open.itemId, answer: rightAnswerFor(runtime, open.itemId), timeTakenMs: 60_000 }, `turn-${turn}`);
    }
    assert.equal(plan.tutor.status, "finished");
    assert.match(nowLine(plan), /^Now: The session is done\./);
    const finished = events.find((event) => event.event === "tutor_session_finished");
    assert.ok(finished && finished.event === "tutor_session_finished");
    assert.equal(finished.summary.endedEarly, false);
  } finally {
    runtime.close();
  }
});

// MARK: The language (tutorlang-6)

test("a language chosen in Settings during a session is the one it explains in from the next turn", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada", englishStage: 1, moveTowardEnglish: true, changedAt: "2026-11-01T09:00:00.000Z" });
    const events: LearningBridgeEvent[] = [];
    const logs: string[] = [];
    const sessions = tutorSessionsFor(runtime, folder, clock.now, events, logs);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({ sessionMinutes: 30 }));
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    assert.match(first.brief ?? "", /^Language: Kannada \(ಕನ್ನಡ\), chosen by the student in Settings/m);

    writeLanguageProfile(runtime, studentId, { ...readLanguageProfile(runtime, studentId), explanationLanguage: "english", englishStage: 3, changedAt: clock.now().toISOString() });
    const second = await sessions.beginTurn("chat-1", { kind: "message", text: "hmm" }, "turn-2");
    assert.doesNotMatch(second.brief ?? "", /Kannada/);
    assert.match(second.brief ?? "", /^Language: English/m);
    assert.equal(second.tutor.language, "english");
    assert.ok(logs.some((line) => /chose english since the session began/.test(line)));

    // Picked up again from Learn in another language: that one.
    const resumed = await sessions.resumeInLanguage("chat-1", "hindi");
    assert.equal(resumed?.language, "hindi");
    assert.ok(events.some((event) => event.event === "tutor_state" && event.tutor.language === "hindi"));
    const third = await sessions.beginTurn("chat-1", { kind: "message", text: "hmm" }, "turn-3");
    assert.match(third.brief ?? "", /^Language: Hindi/m, "Learn's language holds until the student chooses again");
  } finally {
    runtime.close();
  }
});

test("a language given to start_tutor_session that differs from Settings holds while Settings doesn't change", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "english", englishStage: 3, moveTowardEnglish: true, changedAt: "2026-11-01T09:00:00.000Z" });
    const sessions = tutorSessionsFor(runtime, folder, clock.now);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({ sessionMinutes: 30, language: "hindi" }));
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const second = await sessions.beginTurn("chat-1", { kind: "message", text: "hmm" }, "turn-2");
    assert.match(second.brief ?? "", /^Language: Hindi/m);
    assert.equal((await sessions.resumeInLanguage("chat-1", null))?.language, "hindi");
  } finally {
    runtime.close();
  }
});

// MARK: The next English stage (tutorlang-8, consistency-7, to-do 1)

test("a board-switch student on a mix is offered stage 3, never the 2 a mix already has, and a declined offer waits five more sessions", () => {
  const clock = tickingClock();
  const { runtime } = openFixtureRuntime("fixture", clock.now);
  try {
    // The fixture graph has only a lateral route; the track is what decides here.
    const { studentId } = runtime.requireModel().enrollStudent({ track: "board-switch", routeId: null });
    const finishSession = (day: number) => {
      const session = runtime.store.startSession({ studentId, kind: "tutor", startedAt: new Date(`2026-11-${String(day).padStart(2, "0")}T09:00:00.000Z`) });
      runtime.store.endSession(session.sessionId, { endedAt: new Date(`2026-11-${String(day).padStart(2, "0")}T09:30:00.000Z`), summary: { itemDiagnoses: [null, null] } });
    };
    // Kanglish, saved at the track's stage 1: taught at 2, as every mix is.
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada-english", englishStage: 1, moveTowardEnglish: true, changedAt: "2026-11-01T08:00:00.000Z" });
    for (let day = 2; day <= 6; day += 1) finishSession(day);
    assert.equal(englishStageSuggestionFor(runtime, studentId), 3);

    // "Not now" on the 7th: nothing until five more sessions have finished after it.
    writeLanguageProfile(runtime, studentId, { ...readLanguageProfile(runtime, studentId), stageOfferDeclinedAt: "2026-11-07T08:00:00.000Z" });
    assert.equal(readLanguageProfile(runtime, studentId).stageOfferDeclinedAt, "2026-11-07T08:00:00.000Z", "the field survives a save");
    assert.equal(englishStageSuggestionFor(runtime, studentId), null);
    for (let day = 7; day <= 10; day += 1) finishSession(day);
    assert.equal(englishStageSuggestionFor(runtime, studentId), null, "four sessions since the decline");
    finishSession(11);
    assert.equal(englishStageSuggestionFor(runtime, studentId), 3);
  } finally {
    runtime.close();
  }
});
