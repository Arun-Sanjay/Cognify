// The whole bridge (src/main.js, spawned as the app does) running a tutor
// session with scripted Claude replies (COGNIFY_SCRIPTED_CLAUDE=replies:…):
// the command flow, the brief on the message, the persona's tutor section
// (and an ordinary chat's prompt unchanged), [[practice:id]] cards at their
// place and the fallback card, the answer guard holding a sentence that
// gives the answer away while the walkthrough goes through, what's saved,
// and the session picked up again after the bridge restarts. Nothing here
// reads or writes ~/.claude, the user's chats or learner data.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { TutorBridgeClient, tutorBridgeEnvironment, tutorBridgeFolders, type TutorBridgeFolders } from "../harness/tutorBridgeClient.js";
import { buildCompanionSystemPrompt } from "../src/companionPersona.js";
import { keyedChoices } from "../src/learning/itemPresentation.js";
import { LearningRuntime } from "../src/learning/learningRuntime.js";
import { fixtureGraphPath, fixtureRouteId } from "./learningTestFixtures.js";

let folders: TutorBridgeFolders;
let quickWinChoices: { right: string; distractor: string };

/** The scripted Claude's log: each turn's system prompt, the message as Claude got it, and the reply. */
function scriptedLog(): Array<{ sessionId: string; systemPrompt: string; messageText: string; replyText: string }> {
  if (!fs.existsSync(folders.scriptedLogPath)) return [];
  return fs.readFileSync(folders.scriptedLogPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function startBridge(replies: string[], name: string): TutorBridgeClient {
  const repliesPath = path.join(folders.rootFolder, `${name}.json`);
  fs.writeFileSync(repliesPath, JSON.stringify(replies));
  return new TutorBridgeClient(tutorBridgeEnvironment(folders, `replies:${repliesPath}`, { secondsPerTurn: 40 }));
}

before(() => {
  folders = tutorBridgeFolders(fs.mkdtempSync(path.join(os.tmpdir(), "cognify-tutor-bridge-test-")));
  tutorBridgeEnvironment(folders, "brief");
  fs.copyFileSync(fixtureGraphPath, folders.graphFilePath);
  // The local student, who solved two linear equations in placement: today's quick win is the third.
  const runtime = LearningRuntime.open({ databasePath: folders.learnerDatabasePath, graphFilePath: folders.graphFilePath, log: () => {} });
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2"]) {
      const item = runtime.graph!.item(itemId)!;
      runtime.requireModel().recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "diagnostic", outcome: "correct", gradedBy: "cas" });
    }
    const choices = keyedChoices(runtime.graph!.item("ALG.LIN.SOLVE.I3")!);
    quickWinChoices = { right: choices.find((choice) => choice.correct)!.choiceId, distractor: choices.find((choice) => choice.latex === "15")!.choiceId };
  } finally {
    runtime.close();
  }
});

after(() => {
  fs.rmSync(folders.rootFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const turnFields = (chatSessionId: string, displayText: string) => ({ sessionId: chatSessionId, inputMode: "typed", displayText });

test("a tutor session through the real bridge: brief, cards, guard, saved messages, and an ordinary chat left as it was", async () => {
  const client = startBridge(
    [
      // 1: the first turn (the quick win's card), with a card Claude may not choose.
      "Warm-up first. [[practice:ALG.QUAD.FACTOR.I1]] {{practice}} Which value works? {{hint}}",
      // 2: after a wrong answer: a walkthrough of another problem (fine), then the answer (held).
      "Not this time. In the last one we had $3x = 15$, so $x = 5$. Honestly, the answer is ${{answer}}$. Look at the sign in your first step. {{hint}}",
      // 3: after the right answer (the next segment's brief).
      "Nice, you moved the seven across properly. Next up is something new. Ready? {{hint}}",
      // 4: an ordinary chat: tutor markers there are dropped, never shown.
      "Here you go. [[practice:ALG.LIN.SOLVE.I1]] Done. [[hint:2]]",
    ],
    "replies-first",
  );
  try {
    await client.ready;
    const started = await client.request({ type: "start_tutor_session", sessionMinutes: 30 });
    assert.equal(started.resumed, false);
    assert.equal(started.tutor.status, "not-started");
    assert.match(started.chat.displayTitle, /^Maths session/);
    const chatSessionId: string = started.chat.sessionId;
    await client.request({ type: "open_chat", sessionId: chatSessionId });

    // Turn 1: tutor_continue starts it; the card goes out at its marker, the made-up one is refused.
    const first = await client.runTurn({ type: "tutor_continue", ...turnFields(chatSessionId, "Got it, carry on.") });
    assert.equal(first.reply.ok, true, first.reply.error);
    assert.equal(first.reply.data.turnId, first.turn.turnId);
    assert.equal(first.reply.data.tutor.card.itemId, "ALG.LIN.SOLVE.I3");
    assert.deepEqual(first.turn.practiceCards.map((card) => card.itemId), ["ALG.LIN.SOLVE.I3"]);
    const textBeforeCard = first.turn.events.slice(0, first.turn.events.findIndex((event) => event.event === "practice_item")).filter((event) => event.event === "text_delta").map((event) => event.text).join("");
    assert.equal(textBeforeCard.trim(), "Warm-up first.", "the card goes out at its place in the reply");
    assert.equal(first.turn.visibleText.includes("[["), false);
    assert.equal(first.turn.finished.completionStatus, "completed");

    // Turn 2: a distractor; the guard holds the sentence with the answer, the walkthrough goes through.
    const second = await client.runTurn({ type: "submit_answer", ...turnFields(chatSessionId, "That's my choice."), itemId: "ALG.LIN.SOLVE.I3", answer: { kind: "choice", choiceId: quickWinChoices.distractor }, timeTakenMs: 9000 });
    assert.equal(second.reply.ok, true, second.reply.error);
    assert.equal(second.reply.data.feedback.verdict, "incorrect");
    assert.equal(second.reply.data.feedback.misconception.misconceptionId, "MIS.ALG.LIN.SOLVE.SUBTRACT-COEFFICIENT");
    assert.equal(second.turn.answerGraded.verdict, "incorrect", "answer_graded carries the same grade");
    assert.ok(second.turn.visibleText.includes("In the last one we had $3x = 15$, so $x = 5$."));
    assert.ok(second.turn.visibleText.includes("Look at the sign in your first step."));
    assert.equal(second.turn.visibleText.includes("Honestly"), false, "held: never shown or spoken");
    assert.ok(client.stderrLines.some((line) => line.startsWith("[tutor] held a sentence")));

    // Turn 3: the right choice; the attempt is over, so the solution comes with the grade.
    const third = await client.runTurn({ type: "submit_answer", ...turnFields(chatSessionId, "That's my choice."), itemId: "ALG.LIN.SOLVE.I3", answer: { kind: "choice", choiceId: quickWinChoices.right }, timeTakenMs: 6000 });
    assert.equal(third.reply.data.feedback.verdict, "correct");
    assert.equal(third.reply.data.feedback.solution.correctChoiceId, quickWinChoices.right);
    assert.equal(third.reply.data.tutor.step, "brief");

    // What Claude got: the brief after the message, the tutor's section in its prompt.
    const tutorTurns = scriptedLog().filter((entry) => entry.sessionId === chatSessionId);
    assert.equal(tutorTurns.length, 3);
    // The session's first turn reads as the student saying "Let's start." whatever the app sent (decision C5).
    assert.match(tutorTurns[0].messageText, /^\[typed\] Let's start\.\n\n\(Tutor brief\./);
    assert.match(tutorTurns[1].messageText, /Their answer: “option [ABC]: \$15\$”, wrong/);
    assert.match(tutorTurns[1].messageText, /Don't reveal/);
    assert.equal(tutorTurns[0].systemPrompt, buildCompanionSystemPrompt(null, { tutorSession: true }));

    // What was saved: the student's messages as the app showed them, the reply without the held sentence.
    const opened = await client.request({ type: "open_chat", sessionId: chatSessionId });
    const texts = opened.messages.map((message: { role: string; text: string }) => `${message.role}: ${message.text}`);
    assert.equal(texts[0], "user: Let's start.");
    assert.equal(texts[2], "user: That's my choice.");
    assert.ok(texts[3].startsWith("assistant: Not this time."));
    assert.equal(texts.some((text: string) => text.includes("Honestly")), false);

    // An ordinary chat: the persona exactly as before, no brief, tutor markers dropped.
    const ordinaryChat = (await client.request({ type: "create_chat" })).chat.sessionId as string;
    const ordinary = await client.runTurn({ type: "send_message", sessionId: ordinaryChat, text: "what's 2 plus 2?", inputMode: "typed", attachedScreenSets: [] });
    assert.equal(ordinary.turn.visibleText, "Here you go. Done. ");
    assert.equal(ordinary.turn.practiceCards.length, 0);
    const ordinaryEntry = scriptedLog().find((entry) => entry.sessionId === ordinaryChat)!;
    assert.equal(ordinaryEntry.systemPrompt, buildCompanionSystemPrompt(null), "an ordinary chat's prompt is unchanged");
    assert.equal(ordinaryEntry.messageText, "[typed] what's 2 plus 2?");
    assert.equal((await client.request({ type: "tutor_get", sessionId: ordinaryChat })).tutor, null);
    const notTutor = await client.send({ type: "tutor_continue", ...turnFields(ordinaryChat, "Got it, carry on."), turnId: "turn-not-a-tutor-chat" });
    assert.equal(notTutor.ok, false);
    assert.equal(notTutor.errorCode, "no-tutor-session");
  } finally {
    await client.close();
  }
});

test("after a restart the session carries on where it was; a forgotten card is sent at the reply's end; End finishes it", async () => {
  const client = startBridge(
    [
      // The teach step (no card), then the worked example, whose reply forgets its [[practice:id]].
      "Bring the power down and lower it by one. [[canvas:new board flowchart right|Power rule]] [[draw:node down|Bring the power down]] What's the derivative of x cubed? {{hint}}",
      "Watch this one, term by term. {{hint}}",
    ],
    "replies-after-restart",
  );
  try {
    await client.ready;
    const chats = (await client.request({ type: "list_chats" })).chats as Array<{ sessionId: string; displayTitle: string }>;
    const chatSessionId = chats.find((chat) => chat.displayTitle.startsWith("Maths session"))!.sessionId;
    const restored = (await client.request({ type: "tutor_get", sessionId: chatSessionId })).tutor;
    assert.equal(restored.status, "running");
    assert.equal(restored.step, "brief", "where the last bridge left it");
    assert.equal(restored.segments[0].state, "done");

    // A start today picks the unfinished session up instead of planning a new one.
    const again = await client.request({ type: "start_tutor_session" });
    assert.equal(again.resumed, true);
    assert.equal(again.chat.sessionId, chatSessionId);

    const teach = await client.runTurn({ type: "tutor_continue", ...turnFields(chatSessionId, "Got it, carry on.") });
    assert.equal(teach.reply.data.tutor.step, "teach");
    assert.ok(teach.turn.events.some((event) => event.event === "canvas_opened"), "the board still draws in a tutor turn");
    const example = await client.runTurn({ type: "tutor_continue", ...turnFields(chatSessionId, "Got it, carry on.") });
    assert.equal(example.reply.data.tutor.step, "worked-example");
    const cardId = example.reply.data.tutor.card.itemId;
    assert.deepEqual(example.turn.practiceCards.map((card) => card.itemId), [cardId], "sent anyway, at the end");
    const cardEventIndex = example.turn.events.findIndex((event) => event.event === "practice_item");
    const finishedIndex = example.turn.events.findIndex((event) => event.event === "turn_finished");
    assert.ok(cardEventIndex > 0 && cardEventIndex < finishedIndex, "before turn_finished, so the app ties it to this turn");

    const sessionFinished = new Promise<any>((resolve) => client.addListener((event) => event.event === "tutor_session_finished" && resolve(event)));
    const ended = await client.request({ type: "end_tutor_session", sessionId: chatSessionId });
    assert.equal(ended.tutor.status, "finished");
    assert.equal(ended.summary.endedEarly, true);
    assert.equal((await sessionFinished).summary.tutorSessionId, ended.summary.tutorSessionId);
    const afterEnd = await client.send({ type: "tutor_continue", ...turnFields(chatSessionId, "Got it, carry on."), turnId: "turn-after-end" });
    assert.equal(afterEnd.errorCode, "conflict");
  } finally {
    await client.close();
  }
});
