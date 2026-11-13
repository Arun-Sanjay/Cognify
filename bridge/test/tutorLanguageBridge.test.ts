// The explanation language through the whole bridge (src/main.js spawned as
// the app does, with the scripted Claude): a student who chose Kannada in
// Settings (learner_set_language) gets the language section in a tutor
// turn's brief, and a note saying it's their choice on an ordinary chat's
// message; an English student's ordinary message is unchanged. The session's
// first turn shows "Let's start.". Nothing here reads or writes ~/.claude,
// the user's chats or learner data.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { TutorBridgeClient, tutorBridgeEnvironment, tutorBridgeFolders, type TutorBridgeFolders } from "../harness/tutorBridgeClient.js";
import { LearningRuntime } from "../src/learning/learningRuntime.js";
import { fixtureGraphPath, fixtureRouteId } from "./learningTestFixtures.js";

let folders: TutorBridgeFolders;

function scriptedLog(): Array<{ sessionId: string; messageText: string; replyText: string }> {
  if (!fs.existsSync(folders.scriptedLogPath)) return [];
  return fs.readFileSync(folders.scriptedLogPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

before(() => {
  folders = tutorBridgeFolders(fs.mkdtempSync(path.join(os.tmpdir(), "cognify-tutor-language-test-")));
  tutorBridgeEnvironment(folders, "brief");
  fs.copyFileSync(fixtureGraphPath, folders.graphFilePath);
  const runtime = LearningRuntime.open({ databasePath: folders.learnerDatabasePath, graphFilePath: folders.graphFilePath, log: () => {} });
  try {
    const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2"]) {
      const item = runtime.graph!.item(itemId)!;
      runtime.requireModel().recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "diagnostic", outcome: "correct", gradedBy: "cas" });
    }
  } finally {
    runtime.close();
  }
});

after(() => {
  fs.rmSync(folders.rootFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("Kannada chosen in Settings: the tutor brief's language section, and a note on an ordinary chat; English: no note", async () => {
  const client = new TutorBridgeClient(tutorBridgeEnvironment(folders, "brief", { secondsPerTurn: 40 }));
  try {
    await client.ready;
    const chosen = await client.request({ type: "learner_set_language", explanationLanguage: "kannada", englishStage: 1 });
    assert.equal(chosen.languageProfile.explanationLanguage, "kannada");
    assert.equal(chosen.languageProfile.englishStage, 1);

    const started = await client.request({ type: "start_tutor_session", sessionMinutes: 30 });
    assert.equal(started.tutor.language, "kannada", "the session takes the saved language");
    const chatSessionId = started.chat.sessionId as string;
    await client.request({ type: "open_chat", sessionId: chatSessionId });
    const first = await client.runTurn({ type: "tutor_continue", sessionId: chatSessionId, inputMode: "voice", displayText: "Got it, carry on." });
    assert.equal(first.reply.ok, true);
    const tutorEntry = scriptedLog().find((entry) => entry.sessionId === chatSessionId)!;
    assert.match(tutorEntry.messageText, /^\[voice\] Let's start\.\n\n\(Tutor brief\./, "the first turn reads as \"Let's start.\"");
    assert.match(tutorEntry.messageText, /^Language: Kannada \(ಕನ್ನಡ\), chosen by the student in Settings, stage 1 of 3\.$/m);
    assert.match(tutorEntry.messageText, /^- Gloss once this session: /m);
    const messages = fs.readFileSync(path.join(folders.chatsFolder, fs.readdirSync(folders.chatsFolder).find((name) => fs.existsSync(path.join(folders.chatsFolder, name, "tutor-session.json")))!, "messages.jsonl"), "utf8");
    assert.match(messages.split("\n")[0], /"text":"Let's start\."/, "saved as the student's message too");

    const ordinaryChat = (await client.request({ type: "create_chat" })).chat.sessionId as string;
    await client.runTurn({ type: "send_message", sessionId: ordinaryChat, text: "what's a fraction?", inputMode: "typed", attachedScreenSets: [] });
    const ordinaryEntry = scriptedLog().find((entry) => entry.sessionId === ordinaryChat)!;
    assert.match(ordinaryEntry.messageText, /^\[typed\] what's a fraction\?\n\nLanguage: Kannada \(ಕನ್ನಡ\), chosen by the student in Settings, stage 1 of 3\. \[Metadata from the app; never mention it\.\]/);
    assert.doesNotMatch(ordinaryEntry.messageText, /Tutor brief/);

    await client.request({ type: "learner_set_language", explanationLanguage: "english" });
    await client.runTurn({ type: "send_message", sessionId: ordinaryChat, text: "and a decimal?", inputMode: "typed", attachedScreenSets: [] });
    const englishEntry = scriptedLog().filter((entry) => entry.sessionId === ordinaryChat).at(-1)!;
    assert.equal(englishEntry.messageText, "[typed] and a decimal?", "an English student's message is exactly as before");
  } finally {
    await client.close();
  }
});
