// Offline checks of the live lesson player (Phase 6) end to end with fakes:
// lesson turns are recorded instead of streamed, and the project store and
// prep runner are small in-test fakes shaped like projectStore.ts and
// prepRunner.ts. Also the narration helpers the player resumes with.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  findResumeSegmentIndex,
  lessonTextDeltas,
  mapNarrationSegments,
  spokenTextOf,
  splitNarrationIntoSegments,
} from "../src/lessons/lessonNarration.js";
import { LessonPlayer, parseLessonMarker, type LessonTurnRequest } from "../src/lessons/lessonPlayer.js";
import type { PrepRunner } from "../src/prep/prepRunner.js";
import type { ProjectStore } from "../src/projectStore.js";
import type { LearnerNote, Lesson, LessonProgress } from "../src/protocol.js";
import { validateLesson } from "../src/prep/lessonSchema.js";

const projectId = "p1";
const sessionId = "chat-1";

const conceptNarration =
  "Okay, so TCP starts slow on purpose. [[canvas:new board flowchart right|Slow start]] The sender begins with a tiny window, just one segment. [[draw:node one|One segment]] " +
  "Every ACK that comes back grows the window by one more segment. [[draw:node two|Two segments]] [[draw:arrow one>two|each ACK]] " +
  "So the window doubles every round trip, which is honestly pretty fast. [[draw:node four|Four, then eight]] [[draw:arrow two>four|doubles]] " +
  "It keeps doubling until it hits the threshold, or until a packet gets lost. [[draw:note four|Stops at ssthresh]]";

const walkthroughNarration =
  "Let's get Sync on, so your notes follow you around. First open Settings with command comma, then click Sync on the left. The rest are in the checklist next to you; tell me when you're done.";

function makeLesson(): Lesson {
  return {
    formatVersion: 1,
    lessonId: "lesson-tcp",
    projectId,
    folderName: "001 TCP congestion control",
    title: "TCP congestion control",
    taskType: "explain",
    request: "teach me TCP congestion control",
    focus: null,
    summary: "How TCP paces itself.",
    createdAt: "2026-11-08T10:00:00.000Z",
    preparedAt: "2026-11-08T10:30:00.000Z",
    units: [
      { unitId: "u1", type: "concept", title: "Slow start", sources: [{ materialId: "m1", title: "Kurose & Ross", pageNumber: 260, pageLabel: "p. 245" }], narration: conceptNarration },
      {
        unitId: "u2",
        type: "walkthrough",
        title: "Turn on Sync",
        sources: [],
        appName: "Obsidian",
        narration: walkthroughNarration,
        steps: [
          { text: "Open Settings with command comma", target: "Settings" },
          { text: "Click Sync in the sidebar", target: "Sync" },
          { text: "Turn on Sync for this vault", target: null },
        ],
      },
      {
        unitId: "u3",
        type: "check",
        title: "Check: slow start",
        sources: [],
        questions: [
          {
            questionId: "q1",
            question: "Okay, quick check. The window's at eight segments and every ACK comes back. Where is it after one more round trip?",
            idealAnswer: "Sixteen, because it doubles each round trip.",
            rubric: ["Sixteen segments", "It doubles each round trip"],
            hints: ["What does each ACK add?"],
            commonMistakes: ["Nine: adding one per round trip"],
            otherAngle: "Every ACK is a ticket for one more segment. Eight out, eight tickets back.",
          },
          {
            questionId: "q2",
            question: "And what stops the doubling?",
            idealAnswer: "Reaching ssthresh, or a loss.",
            rubric: ["The threshold or a loss"],
            hints: [],
            commonMistakes: [],
            otherAngle: "Think of a speed limit sign.",
          },
        ],
      },
      {
        unitId: "u4",
        type: "concept",
        title: "Fast recovery",
        sources: [],
        narration:
          "Now, when a loss does happen, TCP doesn't always start over. [[canvas:new board|Fast recovery]] Three duplicate ACKs mean the network still delivers packets. [[draw:node dup|Three dup ACKs]] So it halves the window and keeps going, instead of dropping back to one. [[draw:node half|Half the window]] [[draw:arrow dup>half|then]]",
      },
    ],
  };
}

const conceptSheet = `# TCP congestion control: concept sheet\n\n## Key ideas\n\n- **Slow start** cwnd doubles each RTT [Kurose & Ross, p. 245](cite:m1?page=260).\n${"- filler line about congestion windows and thresholds.\n".repeat(60)}- The very last line of the sheet.\n`;

type PresentedRequest = LessonTurnRequest & { turnId: string };

async function makePlayerEnvironment(options: { presentDelayMilliseconds?: number } = {}) {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-lessons-test-"));
  const projectChatsDirectory = path.join(rootDirectory, "projects", "Computer Networks", "chats");
  const otherChatsDirectory = path.join(rootDirectory, "chats");
  const chatFolderPathOf = (requestedSessionId: string) =>
    path.join(requestedSessionId.startsWith("loose-") ? otherChatsDirectory : projectChatsDirectory, requestedSessionId);
  await fs.mkdir(chatFolderPathOf(sessionId), { recursive: true });
  await fs.mkdir(chatFolderPathOf("loose-chat"), { recursive: true });

  const learnerNotes: LearnerNote[] = [];
  const environment = {
    lesson: makeLesson(),
    learnerNotes,
    presentedRequests: [] as PresentedRequest[],
    progressEvents: [] as Array<LessonProgress | null>,
    chatFolderPath: chatFolderPathOf(sessionId),
    makePlayer: (): LessonPlayer => new LessonPlayer({ projectStore: fakeProjectStore, prepRunner: fakePrepRunner, chatFolderPath: async (requestedSessionId) => chatFolderPathOf(requestedSessionId), presentLessonTurn, emitProgress }),
  };
  const fakeProjectStore = {
    projectIdForChatFolder: (chatFolderPath: string) => (path.dirname(chatFolderPath) === projectChatsDirectory ? projectId : null),
    addLearnerNote: async (requestedProjectId: string, note: LearnerNote) => {
      assert.equal(requestedProjectId, projectId);
      learnerNotes.push(note);
    },
  } satisfies Pick<ProjectStore, "projectIdForChatFolder" | "addLearnerNote"> as unknown as ProjectStore;
  const fakePrepRunner = {
    getLesson: async (requestedProjectId: string, lessonId: string) => ({
      lesson: requestedProjectId === projectId && lessonId === environment.lesson.lessonId ? structuredClone(environment.lesson) : null,
      plan: null,
      job: null,
    }),
    readConceptSheet: async () => conceptSheet,
  } satisfies Pick<PrepRunner, "getLesson" | "readConceptSheet"> as unknown as PrepRunner;
  const presentLessonTurn = async (request: LessonTurnRequest) => {
    const turnId = `lesson-${environment.presentedRequests.length + 1}`;
    environment.presentedRequests.push({ ...request, turnId });
    if (options.presentDelayMilliseconds) await new Promise((resolve) => setTimeout(resolve, options.presentDelayMilliseconds));
    return turnId;
  };
  const emitProgress = (emittedSessionId: string, progress: LessonProgress | null) => {
    assert.equal(emittedSessionId, sessionId);
    environment.progressEvents.push(progress);
  };
  return environment;
}

/** Lets presentations come back and the chat's queue drain. */
async function settle(player: LessonPlayer): Promise<LessonProgress | null> {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
  return player.getProgress(sessionId);
}

function lastRequest(environment: { presentedRequests: PresentedRequest[] }): PresentedRequest {
  const request = environment.presentedRequests.at(-1);
  assert.ok(request, "a lesson turn was presented");
  return request;
}

async function writeCanvasIndex(chatFolderPath: string, activeCanvasNumber: number | null): Promise<void> {
  await fs.mkdir(path.join(chatFolderPath, "canvases"), { recursive: true });
  await fs.writeFile(
    path.join(chatFolderPath, "canvases", ".canvas-index.json"),
    JSON.stringify({ activeCanvasNumber, canvases: [{ number: 1, title: "Slow start", createdBy: "claude" }] }),
  );
}

// MARK: Playing a lesson

test("a lesson plays its units in order: a concept, a walkthrough that waits for the steps, a check that waits for right answers", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  assert.deepEqual(validateLesson(environment.lesson), []);

  const startedProgress = await player.startLesson(sessionId, projectId, "lesson-tcp");
  assert.equal(startedProgress.state, "presenting");
  assert.equal(startedProgress.unitCount, 4);
  assert.equal(startedProgress.lessonFolderName, "001 TCP congestion control");
  assert.deepEqual(environment.presentedRequests.map((request) => [request.unitId, request.text]), [["u1", conceptNarration]]);
  const savedProgress = JSON.parse(await fs.readFile(path.join(environment.chatFolderPath, "lesson-progress.json"), "utf8")) as LessonProgress;
  assert.equal(savedProgress.state, "presenting");

  // The concept was heard: the walkthrough plays next, guide first.
  await player.turnPresented(sessionId, "lesson-1");
  let progress = await settle(player);
  assert.deepEqual(progress?.completedUnitIds, ["u1"]);
  assert.equal(progress?.currentUnitIndex, 1);
  assert.equal(progress?.state, "presenting");
  assert.equal(
    lastRequest(environment).text,
    "[[guide:new|Turn on Sync]][[step:add|Open Settings with command comma|target=Settings]][[step:add|Click Sync in the sidebar|target=Sync]][[step:add|Turn on Sync for this vault]]" + walkthroughNarration,
  );

  // The walkthrough was heard: the lesson waits while they do the steps.
  await player.turnPresented(sessionId, "lesson-2");
  progress = await settle(player);
  assert.equal(progress?.state, "paused");
  assert.equal(progress?.currentUnitIndex, 2);
  assert.deepEqual(progress?.completedUnitIds, ["u1", "u2"]);
  assert.equal(environment.presentedRequests.length, 2);
  const stepsNote = await player.describeLessonForClaude(sessionId);
  assert.ok(stepsNote?.includes(`they're doing the steps of "Turn on Sync" in Obsidian`));
  assert.ok(stepsNote?.includes("When they say they're done, or to carry on, write [[lesson:resume]]"));

  // "Done!" → Claude writes [[lesson:resume]] → the check asks its first question.
  await player.applyLessonMarkers(sessionId, [{ action: "resume" }]);
  progress = await settle(player);
  assert.equal(progress?.state, "presenting");
  assert.deepEqual([lastRequest(environment).unitId, lastRequest(environment).text], ["u3", environment.lesson.units[2].type === "check" ? environment.lesson.units[2].questions[0].question : ""]);
  await player.turnPresented(sessionId, "lesson-3");
  progress = await settle(player);
  assert.equal(progress?.state, "waiting_for_answer");

  const checkNote = await player.describeLessonForClaude(sessionId);
  for (const expected of ["just asked them question 1 of 2", "Where is it after one more round trip?", "Sixteen segments", "Every ACK is a ticket", "[[lesson:passed]]", "[[lesson:retry]]", "Wrong answers to this question so far: 0."]) {
    assert.ok(checkNote?.includes(expected), expected);
  }

  // A wrong answer: Claude names the struggle and asks again.
  await player.applyLessonMarkers(sessionId, [{ action: "struggle", concept: "slow start", note: "added one per round trip" }, { action: "retry" }]);
  progress = await settle(player);
  assert.equal(progress?.attemptsOnCurrentQuestion, 1);
  assert.equal(progress?.state, "waiting_for_answer");
  assert.deepEqual(environment.learnerNotes.map((note) => [note.concept, note.note, note.unitTitle, note.lessonId]), [["slow start", "added one per round trip", "Check: slow start", "lesson-tcp"]]);
  assert.ok((await player.describeLessonForClaude(sessionId))?.includes("Wrong answers to this question so far: 1."));

  // Wrong again, and Claude forgot the struggle marker: it's noted anyway.
  await player.applyLessonMarkers(sessionId, [{ action: "retry" }]);
  progress = await settle(player);
  assert.equal(progress?.attemptsOnCurrentQuestion, 2);
  assert.equal(environment.learnerNotes.length, 2);
  assert.equal(environment.learnerNotes[1].concept, "slow start");
  assert.match(environment.learnerNotes[1].note, /^Answered "Okay, quick check\..*" wrong \(attempt 2\)\.$/);
  assert.equal(environment.presentedRequests.length, 3, "Claude asks again itself; the player doesn't");

  // Right: the next question.
  await player.applyLessonMarkers(sessionId, [{ action: "passed" }]);
  progress = await settle(player);
  assert.equal(progress?.currentQuestionIndex, 1);
  assert.equal(progress?.attemptsOnCurrentQuestion, 0);
  assert.equal(lastRequest(environment).text, "And what stops the doubling?");
  await player.turnPresented(sessionId, "lesson-4");
  await settle(player);

  // Right again: the check is done, the last concept plays, and then the lesson is finished.
  await player.applyLessonMarkers(sessionId, [{ action: "passed" }]);
  progress = await settle(player);
  assert.equal(progress?.currentUnitIndex, 3);
  assert.deepEqual(progress?.completedUnitIds, ["u1", "u2", "u3"]);
  assert.equal(lastRequest(environment).unitId, "u4");
  await player.turnPresented(sessionId, "lesson-5");
  progress = await settle(player);
  assert.equal(progress?.state, "finished");
  assert.deepEqual(progress?.completedUnitIds, ["u1", "u2", "u3", "u4"]);
  assert.ok((await player.describeLessonForClaude(sessionId))?.includes("they finished the lesson"));
  // Markers after the end change nothing.
  await player.applyLessonMarkers(sessionId, [{ action: "skip" }]);
  assert.equal((await settle(player))?.state, "finished");
  assert.equal(environment.progressEvents.at(-1)?.state, "finished");

  assert.equal(await player.control(sessionId, "stop"), null);
  assert.equal(await player.getProgress(sessionId), null);
  assert.equal(await player.describeLessonForClaude(sessionId), null);
  assert.equal(environment.progressEvents.at(-1), null);
  await assert.rejects(fs.access(path.join(environment.chatFolderPath, "lesson-progress.json")));
});

test("push-to-talk mid-narration pauses at what was heard; playing again carries on from the first sentence not heard to its end", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  const segments = mapNarrationSegments(conceptNarration);
  const fullSpokenText = spokenTextOf(conceptNarration);

  // Cut off five characters into the third sentence.
  const firstHeardCount = segments[2].spokenStart + 5;
  await player.turnInterrupted(sessionId, "lesson-1", firstHeardCount);
  let progress = await settle(player);
  assert.equal(progress?.state, "paused");
  assert.equal(progress?.heardCharacterCount, firstHeardCount);
  const pausedNote = await player.describeLessonForClaude(sessionId);
  assert.ok(pausedNote?.includes(`What they heard of this unit before it stopped`));
  assert.ok(pausedNote?.includes(fullSpokenText.slice(0, firstHeardCount).trim()));
  assert.ok(pausedNote?.includes("then end with a quick offer to carry on with it"));
  assert.ok(pausedNote?.includes("Kurose & Ross, p. 245 (m1, page 260)"), "the unit's sources");
  assert.ok(pausedNote?.includes("## Key ideas") && pausedNote.includes("…"), "the concept sheet's start");
  assert.ok(!pausedNote?.includes("The very last line of the sheet."), "only about 2000 characters of it");

  // The board is still open: the rest of the narration, from the cut-off sentence, and nothing to reopen.
  await writeCanvasIndex(environment.chatFolderPath, 1);
  await player.control(sessionId, "play");
  let request = lastRequest(environment);
  assert.equal(request.text, conceptNarration.slice(segments[2].rawStart));
  assert.ok(request.text.startsWith("Every ACK that comes back"));
  assert.equal(spokenTextOf(request.text), fullSpokenText.slice(segments[2].spokenStart));

  // Reports about the earlier turn are ignored; this turn's count is from its own start.
  await player.turnInterrupted(sessionId, "lesson-1", 999);
  await player.turnInterrupted(sessionId, "lesson-2", 0); // the cancel, before the app knows what was heard
  assert.equal((await settle(player))?.heardCharacterCount, segments[2].spokenStart);
  const heardInSecondTurn = segments[3].spokenStart - segments[2].spokenStart + 3;
  await player.turnInterrupted(sessionId, "lesson-2", heardInSecondTurn); // the real count, with the next message
  progress = await settle(player);
  assert.equal(progress?.heardCharacterCount, segments[2].spokenStart + heardInSecondTurn);

  // The board was closed meanwhile: it's reopened first.
  await writeCanvasIndex(environment.chatFolderPath, null);
  await player.applyLessonMarkers(sessionId, [{ action: "resume" }]);
  request = lastRequest(environment);
  assert.equal(request.text, `[[canvas:open 1]]${conceptNarration.slice(segments[3].rawStart)}`);

  // No board at all any more (a new chat folder state): it's drawn again, up to where they were, then the rest builds in step.
  await fs.rm(path.join(environment.chatFolderPath, "canvases"), { recursive: true });
  await player.turnInterrupted(sessionId, request.turnId, 0);
  await player.control(sessionId, "play");
  request = lastRequest(environment);
  assert.equal(
    request.text,
    "[[canvas:new board flowchart right|Slow start]][[draw:node one|One segment]][[draw:node two|Two segments]][[draw:arrow one>two|each ACK]]" + conceptNarration.slice(segments[3].rawStart),
  );

  // Heard to the very end before the cut: the unit is done, and the walkthrough plays.
  await player.turnInterrupted(sessionId, request.turnId, fullSpokenText.length);
  await player.control(sessionId, "play");
  progress = await settle(player);
  assert.deepEqual(progress?.completedUnitIds, ["u1"]);
  assert.equal(lastRequest(environment).unitId, "u2");
});

test("a walkthrough resumed partway keeps the guide on screen, or puts it back", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  await player.control(sessionId, "jump", 1);
  let request = lastRequest(environment);
  assert.ok(request.text.startsWith("[[guide:new|Turn on Sync]]"));

  const segments = mapNarrationSegments(walkthroughNarration);
  await player.turnInterrupted(sessionId, request.turnId, segments[1].spokenStart + 4);
  await fs.writeFile(path.join(environment.chatFolderPath, "guide.json"), JSON.stringify({ version: 1, current: { title: "Turn on Sync" }, replaced: [] }));
  await player.control(sessionId, "play");
  request = lastRequest(environment);
  assert.equal(request.text, walkthroughNarration.slice(segments[1].rawStart), "the guide is still there: no new one");

  await player.turnInterrupted(sessionId, request.turnId, 2);
  await fs.rm(path.join(environment.chatFolderPath, "guide.json"));
  await player.control(sessionId, "play");
  request = lastRequest(environment);
  assert.ok(request.text.startsWith("[[guide:new|Turn on Sync]][[step:add|Open Settings with command comma|target=Settings]]"));
  assert.ok(request.text.endsWith(walkthroughNarration.slice(segments[1].rawStart)));
});

test("progress survives a restart: the lesson comes back paused at the same unit", async () => {
  const environment = await makePlayerEnvironment();
  const firstPlayer = environment.makePlayer();
  await firstPlayer.startLesson(sessionId, projectId, "lesson-tcp");
  await firstPlayer.turnPresented(sessionId, "lesson-1");
  const progressBeforeQuit = await settle(firstPlayer);
  assert.equal(progressBeforeQuit?.state, "presenting");
  assert.equal(progressBeforeQuit?.currentUnitIndex, 1);

  const secondPlayer = environment.makePlayer();
  const progressAfterRelaunch = await secondPlayer.getProgress(sessionId);
  assert.equal(progressAfterRelaunch?.state, "paused", "the turn that was playing is gone");
  assert.equal(progressAfterRelaunch?.currentUnitIndex, 1);
  assert.deepEqual(progressAfterRelaunch?.completedUnitIds, ["u1"]);
  await secondPlayer.control(sessionId, "play");
  assert.equal(lastRequest(environment).unitId, "u2");
  assert.ok(lastRequest(environment).text.startsWith("[[guide:new|Turn on Sync]]"));
});

test("a turn's report that arrives before presentLessonTurn returns is kept until its ID is known", async () => {
  const environment = await makePlayerEnvironment({ presentDelayMilliseconds: 30 });
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  // The app played it (no voice) and answered before main.ts returned the turn ID.
  await player.turnPresented(sessionId, "lesson-1");
  assert.equal(environment.presentedRequests.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 60));
  const progress = await settle(player);
  assert.equal(progress?.currentUnitIndex, 1);
  assert.equal(lastRequest(environment).unitId, "u2");
});

test("next, previous and jump move between units; a replayed concept rebuilds its own board; stop ends the lesson", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");

  // Playing: next plays the next unit, and the old turn's late report is ignored.
  let progress = await player.control(sessionId, "next");
  assert.equal(progress?.currentUnitIndex, 1);
  assert.equal(progress?.state, "presenting");
  assert.equal(lastRequest(environment).unitId, "u2");
  await player.turnPresented(sessionId, "lesson-1");
  progress = await settle(player);
  assert.equal(progress?.currentUnitIndex, 1);
  assert.deepEqual(progress?.completedUnitIds, [], "skipping isn't completing");

  // Paused: moving stays paused.
  assert.equal((await player.control(sessionId, "pause"))?.state, "paused");
  progress = await player.control(sessionId, "next");
  assert.deepEqual([progress?.currentUnitIndex, progress?.state], [2, "paused"]);
  progress = await player.control(sessionId, "previous");
  assert.deepEqual([progress?.currentUnitIndex, progress?.state], [1, "paused"]);
  assert.equal(environment.presentedRequests.length, 2);
  await assert.rejects(player.control(sessionId, "jump", 9), /units 1 to 4/);
  await assert.rejects(player.control(sessionId, "jump"), /no unit index/);

  // The chat still has the unit's board: replaying it reopens and clears it, and builds it again in step.
  await writeCanvasIndex(environment.chatFolderPath, null);
  await player.control(sessionId, "jump", 0);
  await player.control(sessionId, "play");
  const replay = lastRequest(environment);
  assert.ok(replay.text.startsWith("[[canvas:open 1]][[canvas:clear]][[canvas:layout flowchart right]]Okay, so TCP starts slow on purpose. The sender"));
  assert.ok(!replay.text.includes("[[canvas:new"));
  assert.equal(spokenTextOf(replay.text), spokenTextOf(conceptNarration));

  assert.equal(await player.control(sessionId, "stop"), null);
  await assert.rejects(player.control(sessionId, "play"), /No lesson is playing/);
  assert.equal(await player.control(sessionId, "pause"), null);
});

test("skip moves on from any unit; passed and retry only count in a check; a struggle alone is just noted", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  await player.applyLessonMarkers(sessionId, [{ action: "passed" }]);
  await player.applyLessonMarkers(sessionId, [{ action: "retry" }]);
  let progress = await settle(player);
  assert.deepEqual([progress?.currentUnitIndex, progress?.attemptsOnCurrentQuestion], [0, 0]);
  assert.equal(environment.presentedRequests.length, 1);

  await player.applyLessonMarkers(sessionId, [{ action: "struggle", concept: "cwnd", note: "mixed it up with rwnd" }]);
  progress = await settle(player);
  assert.equal(progress?.currentUnitIndex, 0);
  assert.equal(environment.learnerNotes.length, 1);

  await player.applyLessonMarkers(sessionId, [{ action: "skip" }]);
  progress = await settle(player);
  assert.equal(progress?.currentUnitIndex, 1);
  assert.equal(lastRequest(environment).unitId, "u2");
  assert.deepEqual(progress?.completedUnitIds, []);
});

test("a finished lesson plays again from the top; a paused check asks its question again", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  await player.control(sessionId, "jump", 2);
  assert.equal(lastRequest(environment).unitId, "u3");
  // Cut off while asking: asked again in full.
  await player.turnInterrupted(sessionId, lastRequest(environment).turnId, 20);
  let progress = await settle(player);
  assert.deepEqual([progress?.state, progress?.heardCharacterCount], ["paused", 0]);
  assert.ok((await player.describeLessonForClaude(sessionId))?.includes("The lesson is paused at a check"));
  await player.control(sessionId, "play");
  assert.equal(lastRequest(environment).text, environment.lesson.units[2].type === "check" ? environment.lesson.units[2].questions[0].question : "");

  await player.control(sessionId, "jump", 3);
  await player.turnPresented(sessionId, lastRequest(environment).turnId);
  progress = await settle(player);
  assert.equal(progress?.state, "finished");
  progress = await player.control(sessionId, "play");
  assert.deepEqual([progress?.state, progress?.currentUnitIndex, progress?.completedUnitIds], ["presenting", 0, []]);
  assert.equal(lastRequest(environment).unitId, "u1");
});

test("a lesson only plays in a chat of its project, and only once it's prepared", async () => {
  const environment = await makePlayerEnvironment();
  const player = environment.makePlayer();
  await assert.rejects(player.startLesson("loose-chat", projectId, "lesson-tcp"), /isn't in a project/);
  await assert.rejects(player.startLesson(sessionId, "p2", "lesson-tcp"), /different project/);
  await assert.rejects(player.startLesson(sessionId, projectId, "no-such-lesson"), /doesn't exist/);
  environment.lesson.preparedAt = null;
  await assert.rejects(player.startLesson(sessionId, projectId, "lesson-tcp"), /isn't ready yet/);
  assert.equal(environment.presentedRequests.length, 0);
});

test("a presentation that fails leaves the lesson paused, not stuck playing", async () => {
  const environment = await makePlayerEnvironment();
  let shouldFail = true;
  const player = new LessonPlayer({
    projectStore: { projectIdForChatFolder: () => projectId, addLearnerNote: async () => {} } as unknown as ProjectStore,
    prepRunner: { getLesson: async () => ({ lesson: structuredClone(environment.lesson), plan: null, job: null }), readConceptSheet: async () => null } as unknown as PrepRunner,
    chatFolderPath: async () => environment.chatFolderPath,
    presentLessonTurn: async () => {
      if (shouldFail) throw new Error("No chat chat-1");
      return "lesson-ok";
    },
    emitProgress: () => {},
  });
  await player.startLesson(sessionId, projectId, "lesson-tcp");
  assert.equal((await settle(player))?.state, "paused");
  shouldFail = false;
  assert.equal((await player.control(sessionId, "play"))?.state, "presenting");
});

// MARK: Markers and narration

test("lesson markers parse", () => {
  assert.deepEqual(parseLessonMarker("[[lesson:passed]]"), { action: "passed" });
  assert.deepEqual(parseLessonMarker("[[lesson:retry|from the water-tank angle]]"), { action: "retry" });
  assert.deepEqual(parseLessonMarker("[[lesson: Resume ]]"), { action: "resume" });
  assert.deepEqual(parseLessonMarker("[[lesson:skip]]"), { action: "skip" });
  assert.deepEqual(parseLessonMarker("[[lesson:struggle|slow start|thought ssthresh halves cwnd]]"), { action: "struggle", concept: "slow start", note: "thought ssthresh halves cwnd" });
  assert.deepEqual(parseLessonMarker("[[lesson:struggle|slow start]]"), { action: "struggle", concept: "slow start", note: "" });
  assert.equal(parseLessonMarker("[[lesson:struggle]]"), null);
  assert.equal(parseLessonMarker("[[lesson:dance]]"), null);
  assert.equal(parseLessonMarker("[[guide:new|x]]"), null);
  assert.equal(parseLessonMarker("lesson:passed"), null);
});

test("narration splits into sentences with their markers, and its spoken text is what the reply stream shows", () => {
  const narration = "First thing. [[canvas:new board|X]] Second, with a marker inside [[draw:node a|A]] it. Third?\nFourth line [[draw:node b|B]]";
  const segments = splitNarrationIntoSegments(narration);
  assert.deepEqual(
    segments.map((segment) => narration.slice(segment.rawStart, segment.rawEnd)),
    ["First thing. [[canvas:new board|X]] ", "Second, with a marker inside [[draw:node a|A]] it. ", "Third?\n", "Fourth line [[draw:node b|B]]"],
  );
  assert.equal(spokenTextOf(narration), "First thing. Second, with a marker inside it. Third?\nFourth line ");
  assert.equal(lessonTextDeltas(narration).join(""), narration);
  assert.ok(lessonTextDeltas(narration).every((delta) => (delta.match(/\[\[/g) ?? []).length === (delta.match(/\]\]/g) ?? []).length), "no marker is split");
  // A decimal point or a version number isn't a sentence end.
  assert.equal(splitNarrationIntoSegments("It's 3.5 times faster. Then 2.0 came out.").length, 2);

  const mapped = mapNarrationSegments(narration);
  assert.deepEqual(mapped.map((segment) => segment.spokenStart), [0, 13, 46, 53]);
  assert.equal(findResumeSegmentIndex(mapped, 0), 0);
  assert.equal(findResumeSegmentIndex(mapped, 5), 0, "cut off inside the first sentence: from its start");
  assert.equal(findResumeSegmentIndex(mapped, 12), 1, "heard to its end: the next one");
  assert.equal(findResumeSegmentIndex(mapped, 30), 1);
  assert.equal(findResumeSegmentIndex(mapped, 500), null, "everything heard");
});
