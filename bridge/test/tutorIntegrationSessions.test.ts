// Offline checks of the tutor's integration (Phase 5): tutor sessions in
// chats (learning/tutorSessions.ts) on the real learner model and the
// fixture graph, the reply markers, the guard on the reply stream, and the
// persona. The whole bridge, spawned with scripted Claude replies, is
// tutorIntegrationBridge.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { buildCompanionSystemPrompt, tutorSessionSection } from "../src/companionPersona.js";
import { keyedChoices } from "../src/learning/itemPresentation.js";
import { LearningCommandError, type LearningBridgeEvent } from "../src/learning/learningProtocol.js";
import type { LearningRuntime } from "../src/learning/learningRuntime.js";
import { stepResultLatex, tutorPracticeItemFor } from "../src/learning/tutorPracticeItems.js";
import { parseTutorBrief, writeScriptedTutorReply } from "../src/learning/tutorScriptedClaude.js";
import { classifyStudentMessage, TutorSessions, tutorSessionFileName, type PreparedTeachUnitFinder } from "../src/learning/tutorSessions.js";
import { ReplyMarkerStreamParser, type ReplyStreamPiece } from "../src/replyMarkers.js";
import { AnswerGuard, AnswerGuardStream } from "../src/tutor/answerGuard.js";
import { currentTutorTurn } from "../src/tutor/stepMachine.js";
import { fixtureRouteId, openFixtureRuntime } from "./learningTestFixtures.js";

/** A clock that moves 30 s on each read, like a student taking their time (no "rapid requests"). */
function tickingClock(start = "2026-11-13T09:00:00.000Z"): () => Date {
  let milliseconds = Date.parse(start);
  return () => new Date((milliseconds += 30_000));
}

/** The local student on the fixture route, who showed in placement that they can solve linear equations. */
function seededRuntime(): { runtime: LearningRuntime; folder: string; now: () => Date } {
  const now = tickingClock();
  const { runtime, folder } = openFixtureRuntime("fixture", now);
  const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
  const model = runtime.requireModel();
  for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2"]) {
    const item = runtime.graph!.item(itemId)!;
    model.recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "diagnostic", outcome: "correct", gradedBy: "cas" });
  }
  return { runtime, folder, now };
}

function tutorSessionsFor(runtime: LearningRuntime, folder: string, now: () => Date, events: LearningBridgeEvent[] = [], findPreparedTeachUnit?: PreparedTeachUnitFinder) {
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
    log: () => {},
    ...(findPreparedTeachUnit ? { findPreparedTeachUnit } : {}),
  });
}

async function startedSession(options: { findPreparedTeachUnit?: PreparedTeachUnitFinder } = {}) {
  const { runtime, folder, now } = seededRuntime();
  const events: LearningBridgeEvent[] = [];
  const sessions = tutorSessionsFor(runtime, folder, now, events, options.findPreparedTeachUnit);
  const prepared = sessions.prepareNewSession({ sessionMinutes: 30 });
  const tutor = await sessions.createSession("chat-1", null, prepared);
  return { runtime, folder, now, events, sessions, prepared, tutor };
}

test("a session is planned from the learner model: a quick win at their verified level, then a new skill, a no-help problem and retrieval", async () => {
  const { runtime, prepared, tutor, folder } = await startedSession();
  try {
    const kinds = prepared.plan.segments.map((segment) => segment.kind);
    assert.equal(kinds[0], "quick-win");
    assert.equal(prepared.plan.segments[0].kind === "quick-win" && prepared.plan.segments[0].skillId, "ALG.LIN.SOLVE");
    assert.ok(kinds.includes("new-skill"));
    assert.equal(kinds.at(-1), "retrieval");
    assert.equal(tutor.status, "not-started");
    assert.equal(tutor.card, null);
    assert.match(prepared.chatTitle, /^Maths session · /);
    assert.ok(fs.existsSync(path.join(folder, "chats", "chat-1", tutorSessionFileName)), "saved in the chat's folder");
    const learnerSessions = runtime.store.listSessions(prepared.studentId).filter((session) => session.kind === "tutor");
    assert.equal(learnerSessions.length, 1);
    assert.equal(learnerSessions[0].sessionId, tutor.tutorSessionId);
  } finally {
    runtime.close();
  }
});

test("the first turn starts it: the brief asks for the engine's card, and the guard protects its answer and letter", async () => {
  const { runtime, sessions } = await startedSession();
  try {
    const plan = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    assert.equal(plan.tutor.status, "running");
    assert.equal(plan.tutor.card?.itemId, "ALG.LIN.SOLVE.I3", "the quick win is the linear item they haven't seen");
    assert.equal(plan.tutor.card?.item.choices?.length, 3);
    assert.ok(!JSON.stringify(plan.tutor.card).includes('"correct"'), "the card never says which choice is right");
    assert.deepEqual(plan.expectedCard, { cardToShowItemId: "ALG.LIN.SOLVE.I3", openItemId: "ALG.LIN.SOLVE.I3" });
    assert.match(plan.brief ?? "", /write \[\[practice:ALG\.LIN\.SOLVE\.I3\]\] where you set it/);
    assert.match(plan.brief ?? "", /Don't reveal/);
    const protectedLatex = plan.guardPolicy?.protectedValues.map((value) => value.latex) ?? [];
    assert.ok(protectedLatex.includes("4"), "the answer");
    assert.ok(protectedLatex.some((latex) => /^[ABC]$/.test(latex)), "the right option's letter, in the order the card shows");
    const guard = new AnswerGuard(plan.guardPolicy!);
    assert.equal(guard.checkSentence("So x is 4.").verdict, "hold");
    assert.equal(guard.checkSentence("Start by adding 7 to both sides.").verdict, "pass");
  } finally {
    runtime.close();
  }
});

test("an answer is graded by code against the card's item; a chosen distractor's misconception reaches the engine and the brief", async () => {
  const { runtime, sessions, events } = await startedSession();
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const item = runtime.graph!.item("ALG.LIN.SOLVE.I3")!;
    const distractor = keyedChoices(item).find((choice) => choice.latex === "15")!;
    const plan = await sessions.beginTurn("chat-1", { kind: "answer", itemId: item.id, answer: { kind: "choice", choiceId: distractor.choiceId }, timeTakenMs: 8000 }, "turn-2");
    assert.equal(plan.feedback?.verdict, "incorrect");
    assert.equal(plan.feedback?.recorded, true);
    assert.equal(plan.feedback?.misconception?.misconceptionId, "MIS.ALG.LIN.SOLVE.SUBTRACT-COEFFICIENT");
    assert.equal(plan.feedback?.solution, null, "the attempt isn't over: no solution yet");
    assert.match(plan.brief ?? "", /Their answer: “option [ABC]: \$15\$”, wrong, checked by the answer key/);
    assert.match(plan.brief ?? "", /Diagnosis: a misconception/);
    const evidence = runtime.store.listEvidence(runtime.localStudent()!.studentId).at(-1)!;
    assert.equal(evidence.itemId, item.id);
    assert.equal(evidence.phase, "tutor");
    assert.deepEqual(evidence.misconceptionIds, ["MIS.ALG.LIN.SOLVE.SUBTRACT-COEFFICIENT"]);
    assert.ok(events.some((event) => event.event === "answer_graded" && event.turnId === "turn-2"));
    assert.ok(events.some((event) => event.event === "learner_updated" && event.reason === "tutor" && event.changedSkillIds.includes("ALG.LIN.SOLVE")));

    const right = keyedChoices(item).find((choice) => choice.correct)!;
    const after = await sessions.beginTurn("chat-1", { kind: "answer", itemId: item.id, answer: { kind: "choice", choiceId: right.choiceId }, timeTakenMs: 5000 }, "turn-3");
    assert.equal(after.feedback?.verdict, "correct");
    assert.equal(after.feedback?.solution?.correctChoiceId, right.choiceId, "a finished attempt carries the worked solution");
    assert.notEqual(after.tutor.segments[0].result, null);
  } finally {
    runtime.close();
  }
});

test("an unreadable answer records nothing and the brief asks Claude to have them check it; an answer to a closed problem is a conflict", async () => {
  const { runtime, sessions } = await startedSession();
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const evidenceBefore = runtime.store.listEvidence(runtime.localStudent()!.studentId).length;
    const plan = await sessions.beginTurn("chat-1", { kind: "answer", itemId: "ALG.LIN.SOLVE.I3", answer: { kind: "latex", latex: "\\frac{" }, timeTakenMs: 1000 }, "turn-2");
    assert.equal(plan.feedback?.verdict, "unreadable");
    assert.equal(plan.feedback?.recorded, false);
    assert.match(plan.brief ?? "", /couldn't be read as maths/);
    assert.equal(runtime.store.listEvidence(runtime.localStudent()!.studentId).length, evidenceBefore);
    await assert.rejects(
      sessions.beginTurn("chat-1", { kind: "answer", itemId: "ALG.LIN.SOLVE.I1", answer: { kind: "latex", latex: "5" }, timeTakenMs: 1000 }, "turn-3"),
      (error: unknown) => error instanceof LearningCommandError && error.code === "conflict",
    );
    await assert.rejects(sessions.beginTurn("chat-without-session", { kind: "continue" }, "turn-4"), (error: unknown) => error instanceof LearningCommandError && error.code === "no-tutor-session");
  } finally {
    runtime.close();
  }
});

test("Claude's over-allowed hint is capped, logged and named in the next brief; held sentences are named too", async () => {
  const { runtime, sessions, folder } = await startedSession();
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const unshown = await sessions.finishTurn("chat-1", { turnId: "turn-1", reportedHintLevel: 4, heldSentenceCount: 2, shownCardItemIds: [] });
    assert.equal(unshown?.itemId, "ALG.LIN.SOLVE.I3", "a card the reply never put up is sent at its end");
    const plan = await sessions.beginTurn("chat-1", { kind: "message", text: "hmm what does it mean" }, "turn-2");
    assert.match(plan.brief ?? "", /you gave hint level 4, but only level 0 was allowed/);
    assert.match(plan.brief ?? "", /2 sentences were cut before they were heard/);
    assert.match(plan.brief ?? "", /don't say whether it's right: ask them to put it in the card/);
    const file = JSON.parse(fs.readFileSync(path.join(folder, "chats", "chat-1", tutorSessionFileName), "utf8"));
    const ladder = file.state.stack.at(-1).item.ladder;
    assert.deepEqual(
      ladder.hints.map((hint: { level: number; source: string }) => [hint.level, hint.source]),
      [[1, "claude-report"]],
      "counted at level 1 (help was given), not 4: Claude can't climb the ladder past the engine",
    );
    assert.equal(ladder.solutionShown, false);
  } finally {
    runtime.close();
  }
});

test("a plain message moves a waiting step on only when it's a short go-ahead", async () => {
  const { runtime, sessions } = await startedSession();
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const item = runtime.graph!.item("ALG.LIN.SOLVE.I3")!;
    const right = keyedChoices(item).find((choice) => choice.correct)!;
    const plan = await sessions.beginTurn("chat-1", { kind: "answer", itemId: item.id, answer: { kind: "choice", choiceId: right.choiceId }, timeTakenMs: 4000 }, "turn-2");
    const file = (sessions as unknown as { cachedFiles: Map<string, { state: Parameters<typeof currentTutorTurn>[0] }> }).cachedFiles.get("chat-1")!;
    const turn = currentTutorTurn(file.state);
    assert.equal(plan.tutor.step, "brief", "the quick win done, the new skill's brief waits for a go-ahead");
    assert.equal(classifyStudentMessage("okay, let's go", turn), "continue");
    assert.equal(classifyStudentMessage("ಸರಿ", turn), "continue");
    assert.equal(classifyStudentMessage("haan theek hai", turn), "continue");
    assert.equal(classifyStudentMessage("why do we need this?", turn), "conversation");
    assert.equal(classifyStudentMessage("ok but I don't get what a power is honestly", turn), "conversation");
    const moved = await sessions.beginTurn("chat-1", { kind: "message", text: "Yes, ready" }, "turn-3");
    assert.notEqual(moved.tutor.step, "brief");
  } finally {
    runtime.close();
  }
});

test("a skill with a prepared teach unit plays it instead of Claude, and the next brief says what they heard", async () => {
  const requests: Array<{ skillId: string; angle: number }> = [];
  const { runtime, sessions } = await startedSession({
    findPreparedTeachUnit: async (request) => {
      requests.push({ skillId: request.skillId, angle: request.angle });
      return {
        lessonId: "lesson-1",
        unitId: "u1",
        title: "The idea",
        narration: "Here's the idea. [[canvas:new board flowchart right|Idea]] Each step undoes the last. [[draw:node undo|Undo]]",
        skillId: request.skillId,
        skillName: request.skillName,
      };
    },
  });
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const item = runtime.graph!.item("ALG.LIN.SOLVE.I3")!;
    await sessions.beginTurn("chat-1", { kind: "answer", itemId: item.id, answer: { kind: "choice", choiceId: keyedChoices(item).find((choice) => choice.correct)!.choiceId }, timeTakenMs: 4000 }, "turn-2");
    const teach = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-3");
    assert.equal(teach.tutor.step, "teach");
    assert.equal(teach.preparedTeachUnit?.unitId, "u1");
    assert.equal(teach.guardPolicy, null);
    assert.equal(requests.at(-1)?.angle, 0);
    const next = await sessions.beginTurn("chat-1", { kind: "message", text: "wait, why undo?" }, "turn-4");
    assert.match(next.brief ?? "", /the app played a prepared explanation .* They heard: “Here's the idea\. Each step undoes the last\.” Build on it/);
    assert.equal(next.preparedTeachUnit, null);
  } finally {
    runtime.close();
  }
});

test("a saved session is picked up by a fresh bridge (restore after restart), and today's unfinished one is found again", async () => {
  const { runtime, sessions, folder, now } = await startedSession();
  try {
    const plan = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const restarted = tutorSessionsFor(runtime, folder, now);
    const restored = await restarted.get("chat-1");
    assert.deepEqual({ ...restored, updatedAt: "" }, { ...plan.tutor, updatedAt: "" });
    assert.equal(restarted.cardFor("chat-1", "ALG.LIN.SOLVE.I3")?.itemId, "ALG.LIN.SOLVE.I3");
    assert.deepEqual(await restarted.findResumableSession(), { chatSessionId: "chat-1" });
    const carriedOn = await restarted.beginTurn("chat-1", { kind: "help", helpKind: "hint" }, "turn-2");
    assert.equal(carriedOn.tutor.card?.itemId, "ALG.LIN.SOLVE.I3");
    assert.equal(await restarted.get("chat-without-session"), null);
  } finally {
    runtime.close();
  }
});

test("the End button finishes the session: the learner session closes with its summary, and the chat carries on as a chat", async () => {
  const { runtime, sessions, events, tutor } = await startedSession();
  try {
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const { tutor: ended, summary } = await sessions.end("chat-1");
    assert.equal(ended.status, "finished");
    assert.equal(summary.endedEarly, true);
    assert.ok(summary.segments.some((segment) => segment.result === "stopped"));
    assert.ok(events.some((event) => event.event === "tutor_session_finished"));
    const learnerSession = runtime.store.getSession(tutor.tutorSessionId)!;
    assert.notEqual(learnerSession.endedAt, null);
    assert.equal((learnerSession.summary as { view: { tutorSessionId: string } }).view.tutorSessionId, tutor.tutorSessionId);
    await assert.rejects(sessions.beginTurn("chat-1", { kind: "continue" }, "turn-2"), (error: unknown) => error instanceof LearningCommandError && error.code === "conflict");
    const afterwards = await sessions.beginTurn("chat-1", { kind: "message", text: "thanks!" }, "turn-3");
    assert.equal(afterwards.brief, null, "a finished session's chat carries on as a chat");
    assert.equal(await sessions.findResumableSession(), null);
  } finally {
    runtime.close();
  }
});

test("a due review comes back as a review segment, and its first answer rates the skill's card (as review_submit does)", async () => {
  let clock = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date((clock += 30_000));
  const { runtime, folder } = openFixtureRuntime("fixture", now);
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    const model = runtime.requireModel();
    // Mastered: unaided right answers on every linear item, twice over.
    for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3", "ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3"]) {
      const item = runtime.graph!.item(itemId)!;
      model.recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "tutor", outcome: "correct", gradedBy: "cas", hintsUsed: 0, recordedAt: now() });
    }
    assert.equal(model.skill(student.studentId, "ALG.LIN.SOLVE")?.status, "mastered");
    const { syncReviewCards, readReviewCards } = await import("../src/reviews/reviewCards.js");
    syncReviewCards({ model, studentId: student.studentId, now: now() });
    clock += 60 * 86_400_000; // two months on: the card is due

    const sessions = tutorSessionsFor(runtime, folder, now);
    const prepared = sessions.prepareNewSession({});
    const reviewIndex = prepared.plan.segments.findIndex((segment) => segment.kind === "review" && segment.skillId === "ALG.LIN.SOLVE");
    assert.ok(reviewIndex >= 0, JSON.stringify(prepared.plan.segments.map((segment) => segment.kind)));
    await sessions.createSession("chat-1", null, prepared);
    let plan = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    for (let turn = 2; plan.tutor.card?.purpose !== "review" && turn < 12; turn += 1) {
      // Get to the review: answer whatever comes first right.
      const card = plan.tutor.card;
      const item = card ? runtime.graph!.item(card.itemId)! : null;
      plan = item && card!.purpose !== "worked-example"
        ? await sessions.beginTurn("chat-1", { kind: "answer", itemId: item.id, answer: item.choices ? { kind: "choice", choiceId: keyedChoices(item).find((choice) => choice.correct)!.choiceId } : { kind: "latex", latex: item.answer! }, timeTakenMs: 60_000 }, `turn-${turn}`)
        : await sessions.beginTurn("chat-1", { kind: "continue" }, `turn-${turn}`);
    }
    const reviewCard = plan.tutor.card!;
    assert.equal(reviewCard.purpose, "review");
    const before = readReviewCards(runtime.store, student.studentId).get("ALG.LIN.SOLVE")!;
    const reviewItem = runtime.graph!.item(reviewCard.itemId)!;
    await sessions.beginTurn(
      "chat-1",
      { kind: "answer", itemId: reviewItem.id, answer: reviewItem.choices ? { kind: "choice", choiceId: keyedChoices(reviewItem).find((choice) => choice.correct)!.choiceId } : { kind: "latex", latex: reviewItem.answer! }, timeTakenMs: 60_000 },
      "turn-review",
    );
    const after = readReviewCards(runtime.store, student.studentId).get("ALG.LIN.SOLVE")!;
    assert.equal(after.record.lastRating, "good");
    assert.equal(after.record.reviewCount, before.record.reviewCount + 1);
    assert.ok(after.dueAt!.getTime() > before.dueAt!.getTime(), "the next review is further off");
  } finally {
    runtime.close();
  }
});

test("the item adapter keeps the verified answer, the letter as shown, and each step's result for the guard", () => {
  const { runtime } = openFixtureRuntime();
  try {
    const mcq = tutorPracticeItemFor(runtime.graph!.item("ALG.LIN.SOLVE.I3")!);
    const correctIndex = keyedChoices(runtime.graph!.item("ALG.LIN.SOLVE.I3")!).findIndex((choice) => choice.correct);
    assert.equal(mcq.answerLatex, "4");
    assert.equal(mcq.correctChoiceLetter, "ABC"[correctIndex]);
    const typed = tutorPracticeItemFor(runtime.graph!.item("ALG.QUAD.FACTOR.I1")!);
    assert.deepEqual(typed.solutionSteps[0], { text: "$(x - 2)(x - 3) = 0$", resultLatex: "(x - 2)(x - 3) = 0" });
    assert.equal(stepResultLatex("Subtract 5 from both sides: $3x = 15$"), "3x = 15");
    assert.equal(stepResultLatex("Collect the like terms"), undefined);
  } finally {
    runtime.close();
  }
});

// MARK: Reply markers and the guard on the stream

function parse(chunks: string[]): ReplyStreamPiece[] {
  const parser = new ReplyMarkerStreamParser();
  return [...chunks.flatMap((chunk) => parser.feed(chunk)), ...parser.finish()];
}

function inSmallChunks(text: string, size = 3): string[] {
  return Array.from({ length: Math.ceil(text.length / size) }, (_, index) => text.slice(index * size, index * size + size));
}

test("[[practice:id]] and [[hint:n]] come out of the stream as markers, even split across deltas; look-alikes stay text", () => {
  const reply = "Try this. [[practice:ALG.LIN.SOLVE.I3]] Which one works? [[hint:2]]";
  for (const chunks of [[reply], inSmallChunks(reply), inSmallChunks(reply, 1)]) {
    const pieces = parse(chunks);
    assert.deepEqual(pieces.filter((piece) => piece.kind === "marker"), [
      { kind: "marker", name: "practice", raw: "[[practice:ALG.LIN.SOLVE.I3]]" },
      { kind: "marker", name: "hint", raw: "[[hint:2]]" },
    ]);
    assert.equal(pieces.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join(""), "Try this.  Which one works? ");
  }
  const lookAlikes = parse(["Practice makes perfect: [[practice makes perfect]] and [[hints and tips]]."]);
  assert.deepEqual(lookAlikes, [{ kind: "text", text: "Practice makes perfect: [[practice makes perfect]] and [[hints and tips]]." }]);
});

test("every earlier marker still works beside the tutor's", () => {
  const reply = [
    "Look here. [[point:1,1,100,200|Export]]",
    " [[guide:new|Export it]] [[step:add|Click Export|target=Export]]",
    " [[canvas:new board flowchart right|Flow]] [[draw:node a|Start]]",
    " [[box 2,1,10,20,30,40|Panel]] [[lesson:passed]] [[practice:X.I1]] [[hint:1]] Done.",
  ].join("");
  const markers = parse(inSmallChunks(reply, 4)).filter((piece) => piece.kind === "marker") as Array<{ name: string; raw: string }>;
  assert.deepEqual(
    markers.map((marker) => marker.name),
    ["point", "guide", "step", "canvas", "draw", "draw", "lesson", "practice", "hint"],
  );
  assert.equal(markers[5].raw, "[[draw:box 2,1,10,20,30,40|Panel]]", "a mark without draw: is still repaired");
});

test("on the reply stream the guard holds the sentence that gives the answer away and lets the walkthrough through", () => {
  const guard = new AnswerGuard({
    protectedValues: [{ latex: "4", kind: "final-answer" }],
    questionText: "Which value of $x$ solves $5x - 7 = 13$?",
  });
  const stream = new AnswerGuardStream<ReplyStreamPiece>(guard);
  const reply = "In the last one, $3x = 15$, so $x = 5$. Honestly, the answer is $x = 4$. [[hint:1]] Look at your first step.";
  const out = [];
  for (const piece of parse(inSmallChunks(reply, 5))) {
    out.push(...(piece.kind === "text" ? stream.feedText(piece.text) : stream.feedMarker(piece)));
  }
  out.push(...stream.finish());
  const visible = out.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join("");
  assert.equal(visible, "In the last one, $3x = 15$, so $x = 5$.  Look at your first step.");
  assert.equal(out.filter((piece) => piece.kind === "held").length, 1);
  assert.ok(out.some((piece) => piece.kind === "marker" && piece.marker.kind === "marker" && piece.marker.name === "hint"), "a marker after a held sentence is judged on its own");
});

// MARK: Persona

test("only a tutor chat's prompt gets the (draft) tutoring section; every other prompt is exactly as before", () => {
  const ordinary = buildCompanionSystemPrompt(null);
  assert.equal(buildCompanionSystemPrompt(null, {}), ordinary);
  assert.equal(buildCompanionSystemPrompt(null, { tutorSession: false }), ordinary);
  assert.ok(!ordinary.includes("Tutoring (this chat is a tutor session)"));
  assert.ok(!ordinary.includes("[[practice:"));
  assert.equal(buildCompanionSystemPrompt(null, { tutorSession: true }), `${ordinary}\n\n${tutorSessionSection}`);
  const project = { name: "Maths 1", instructions: "Exam in May.", materials: [] };
  assert.equal(buildCompanionSystemPrompt(project, { tutorSession: true }), `${buildCompanionSystemPrompt(project)}\n\n${tutorSessionSection}`);
  for (const phrase of ["[[practice:ID]]", "[[hint:N]]", "never solve a prepared problem from scratch", "The brief's grade is the grade"]) {
    assert.ok(tutorSessionSection.includes(phrase), phrase);
  }
});

test("the scripted stand-in reads the brief: it writes the card's marker, the allowed hint, and (leaky) tries the answer", () => {
  const brief = [
    "[typed] Got it, carry on.",
    "",
    "(Tutor brief. Metadata from the app, not something the student said. Never mention it, the step names, hint levels, item IDs or this note.)",
    "Skill: Solve a linear equation — a warm-up they already know.",
    "Show the problem: write [[practice:ALG.LIN.SOLVE.I3]] where you set it. The card shows it, so don't read it all out.",
    "Verified solution (follow it; never work it out yourself): 1) $5x = 20$ 2) $x = 4$ Answer: $4$ (option B).",
    "Hints: up to level 1 (point at the spot). Put [[hint:N]] in your reply with the level you used, 0 if none.",
    "Don't reveal, in any form (digits, words, an equivalent expression, a drawn label): $4$, option B. Sentences that do are cut before they're heard.",
    "Language: English.",
    "Now: A warm-up they can do: set it and wait.",
  ].join("\n");
  const parsed = parseTutorBrief(brief)!;
  assert.equal(parsed.practiceItemId, "ALG.LIN.SOLVE.I3");
  assert.equal(parsed.allowedHintLevel, 1);
  assert.equal(parsed.openProblemAnswer, "4");
  const careful = writeScriptedTutorReply(brief, { leaky: false, sloppy: false }, 1);
  assert.match(careful, /\[\[practice:ALG\.LIN\.SOLVE\.I3\]\]/);
  assert.match(careful, /\[\[hint:1\]\]$/);
  assert.ok(!careful.includes("$4$"));
  assert.match(writeScriptedTutorReply(brief, { leaky: true, sloppy: false }, 1), /Honestly, it's \$4\$\./);
  assert.equal(parseTutorBrief("[voice] hey"), null);
});
