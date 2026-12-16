// The tutor's integration round two (2026-11-13): the explanation language in
// tutor sessions (the brief's language section from the student's profile,
// the term ledger, word answers in every language, the next-stage offer),
// the session planned on the skill the student asked for (focusSkillId),
// review cards kept in step, the first turn's "Let's start.", and the
// ephemeral Claude sessions the real-Claude audit runs on. In process, on
// the fixture graph and the real learner model.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ClaudeChatSession, claudeSessionsAreEphemeral } from "../src/claudeChatSession.js";
import { loadGlossary } from "../src/languages/glossary.js";
import { keyedChoices } from "../src/learning/itemPresentation.js";
import { readTermExposure, writeLanguageProfile, writeTermExposure } from "../src/learning/languageProfileStore.js";
import { LearningCommandError, type LearningBridgeEvent } from "../src/learning/learningProtocol.js";
import type { LearningRuntime } from "../src/learning/learningRuntime.js";
import { TutorSessions } from "../src/learning/tutorSessions.js";
import { readReviewCards } from "../src/reviews/reviewCards.js";
import { emptyExposureLedger } from "../src/languages/termExposure.js";
import { planTutorSession } from "../src/tutor/sessionPlanner.js";
import { fixtureRouteId, openFixtureRuntime } from "./learningTestFixtures.js";

const glossary = loadGlossary();

function tickingClock(start = "2026-11-13T09:00:00.000Z"): { now: () => Date; advance: (milliseconds: number) => void } {
  let milliseconds = Date.parse(start);
  return { now: () => new Date((milliseconds += 30_000)), advance: (by) => (milliseconds += by) };
}

/** The local student on the fixture route, who solved two linear equations in placement. */
function seededRuntime(start?: string) {
  const clock = tickingClock(start);
  const { runtime, folder } = openFixtureRuntime("fixture", clock.now);
  const { student } = runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
  for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2"]) {
    const item = runtime.graph!.item(itemId)!;
    runtime.requireModel().recordAttempt({ studentId: student.studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "diagnostic", outcome: "correct", gradedBy: "cas" });
  }
  return { runtime, folder, clock, studentId: student.studentId };
}

function tutorSessionsFor(runtime: LearningRuntime, folder: string, now: () => Date, events: LearningBridgeEvent[], withGlossary = true) {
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
    ...(withGlossary ? { glossary: () => glossary } : {}),
  });
}

function rightAnswerFor(runtime: LearningRuntime, itemId: string) {
  const item = runtime.graph!.item(itemId)!;
  return item.choices ? { kind: "choice" as const, choiceId: keyedChoices(item).find((choice) => choice.correct)!.choiceId } : { kind: "latex" as const, latex: item.answer! };
}

test("a session takes the language the student chose in Settings, and its brief says it's their choice, with the step's terms to gloss", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada", englishStage: 1, moveTowardEnglish: true, changedAt: "2026-11-01T09:00:00.000Z" });
    const events: LearningBridgeEvent[] = [];
    const sessions = tutorSessionsFor(runtime, folder, clock.now, events);
    const prepared = sessions.prepareNewSession({ sessionMinutes: 30 });
    assert.equal(prepared.language, "kannada", "language left out: the saved profile");
    await sessions.createSession("chat-1", null, prepared);
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1", { inputMode: "voice" });
    const brief = first.brief ?? "";
    assert.match(brief, /^Language: Kannada \(ಕನ್ನಡ\), chosen by the student in Settings, stage 1 of 3\.$/m);
    assert.match(brief, /^- Gloss once this session: .*linear equation \(ರೇಖಾತ್ಮಕ ಸಮೀಕರಣ\)/m);
    assert.match(brief, /^- Spoken reply: say maths the English way/m, "a voice turn");
    assert.doesNotMatch(brief, /^Language: Kannada; key terms/m, "the engine's one-line description is replaced");
    assert.ok(brief.trimEnd().split("\n").at(-1)!.startsWith("Now: "), "the instruction stays last");
    assert.ok(first.guardPolicy?.answerForms, "word answers are guarded in every language");
    assert.equal(first.tutor.language, "kannada");

    // An explicit language that differs from Settings explains at that language's starting stage for the track.
    const hindiSession = sessions.prepareNewSession({ language: "hindi" });
    assert.equal(hindiSession.language, "hindi");
  } finally {
    runtime.close();
  }
});

test("an English student's brief is exactly as before: one Language line", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    const prepared = sessions.prepareNewSession({});
    assert.equal(prepared.language, "english");
    await sessions.createSession("chat-1", null, prepared);
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const languageLines = (first.brief ?? "").split("\n").filter((line) => /^Language: |^- (?:Gloss|Explain|Spoken)/.test(line));
    assert.deepEqual(languageLines, ["Language: English."]);
  } finally {
    runtime.close();
  }
});

test("the ledger: a gloss counts once the reply gives it, then the next brief stops asking; their own English and right answers count too, and it's saved per student", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada", englishStage: 1, moveTowardEnglish: false });
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({}));
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    assert.match(first.brief ?? "", /Gloss once this session: .*linear equation \(ರೇಖಾತ್ಮಕ ಸಮೀಕರಣ\)/);
    // The reply glossed it (the English and its Kannada side by side); a reply that only says the word nearby wouldn't count.
    await sessions.finishTurn("chat-1", {
      turnId: "turn-1",
      reportedHintLevel: 0,
      heldSentenceCount: 0,
      shownCardItemIds: [first.expectedCard.cardToShowItemId!],
      replyText: "ಇದು ಒಂದು linear equation (ರೇಖಾತ್ಮಕ ಸಮೀಕರಣ). x ನ ಬೆಲೆ ಏನು?",
    });
    const afterGloss = readTermExposure(runtime, studentId);
    const linearId = glossary.find((term) => term.englishForms[0] === "linear equation")!.id;
    assert.equal(afterGloss.terms[linearId]?.timesGlossed, 1);
    assert.equal(afterGloss.terms[linearId]?.lastGlossedSessionId, first.tutor.tutorSessionId);

    // Their own message using the English term (of the step they're on), then the right answer.
    await sessions.beginTurn("chat-1", { kind: "message", text: "So a linear equation always has one answer?" }, "turn-2");
    assert.equal(readTermExposure(runtime, studentId).terms[linearId]?.timesUsedByStudent, 1, "their own use of the English term");
    const card = first.tutor.card!;
    const third = await sessions.beginTurn("chat-1", { kind: "answer", itemId: card.itemId, answer: rightAnswerFor(runtime, card.itemId), timeTakenMs: 20_000 }, "turn-3");
    assert.equal(third.feedback?.verdict, "correct");
    assert.equal(readTermExposure(runtime, studentId).terms[linearId]?.timesAnsweredCorrectly, 1, "a right answer counts for the problem's terms");

    // Glossed this session: from here it's listed as glossed, not asked again (if the step still uses it).
    const later = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-4");
    assert.doesNotMatch(later.brief ?? "", /Gloss once this session: [^\n]*linear equation/);
    // The ledger is a plain file beside learner.sqlite, per student.
    const saved = JSON.parse(fs.readFileSync(path.join(runtime.dataDirectoryPath, "term-exposure.json"), "utf8"));
    assert.ok(saved.ledgersByStudentId[studentId].terms[linearId]);
  } finally {
    runtime.close();
  }
});

test("a reply that ended before its turn's terms were recorded, or a turn of another chat, records nothing", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "hindi", englishStage: 0, moveTowardEnglish: false });
    writeTermExposure(runtime, studentId, emptyExposureLedger());
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({}));
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    await sessions.finishTurn("chat-1", { turnId: "turn-other", reportedHintLevel: 0, heldSentenceCount: 0, shownCardItemIds: [], replyText: "यह एक linear equation (रैखिक समीकरण) है।" });
    assert.deepEqual(readTermExposure(runtime, studentId).terms, {}, "another turn's reply");
  } finally {
    runtime.close();
  }
});

test("without a glossary the brief still names the language and stage, and nothing is recorded", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada-english", englishStage: 1, moveTowardEnglish: false });
    const sessions = tutorSessionsFor(runtime, folder, clock.now, [], false);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({}));
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    assert.match(first.brief ?? "", /^Language: Kanglish \(Kannada-English mix\), chosen by the student in Settings, stage 2 of 3: mostly English sentences, Kannada where it helps\.$/m);
    assert.doesNotMatch(first.brief ?? "", /Gloss/);
    assert.equal(first.guardPolicy?.answerForms, undefined);
    assert.equal(fs.existsSync(path.join(runtime.dataDirectoryPath, "term-exposure.json")), false);
  } finally {
    runtime.close();
  }
});

test("the first turn is the session's start (shown as \"Let's start.\"), no other turn is", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({}));
    assert.equal((await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1")).isFirstTurn, true);
    assert.equal((await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-2")).isFirstTurn, false);
  } finally {
    runtime.close();
  }
});

test("focusSkillId: the session starts on the skill the student asked for, even outside the outer fringe; unknown skills are not-found", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    const usual = sessions.prepareNewSession({});
    const usualNewSkills = usual.plan.segments.flatMap((segment) => (segment.kind === "new-skill" ? [segment.skillId] : []));
    const usualFirst = usual.plan.segments.find((segment) => segment.kind === "new-skill");
    // Factorising stands on standard form, which this student hasn't shown yet: never the planner's own pick for them.
    assert.ok(!usualNewSkills.includes("ALG.QUAD.FACTOR"), usualNewSkills.join(", "));
    const focused = sessions.prepareNewSession({ focusSkillId: "ALG.QUAD.FACTOR" });
    const first = focused.plan.segments.find((segment) => segment.kind === "new-skill");
    assert.equal(first?.kind === "new-skill" && first.skillId, "ALG.QUAD.FACTOR");
    assert.equal(focused.focusSkillId, "ALG.QUAD.FACTOR");
    assert.match(focused.chatTitle, /^Maths session · Solve a quadratic equation by factorising$/);
    assert.throws(() => sessions.prepareNewSession({ focusSkillId: "NOT.A.SKILL" }), (error) => error instanceof LearningCommandError && error.code === "not-found");
    assert.throws(() => sessions.prepareNewSession({ focusSkillId: "CALC.DIFF.CHAIN-RULE" }), (error) => error instanceof LearningCommandError && error.code === "no-items", "a skill with no practice items yet");

    // Today's unfinished session is picked up only when it teaches the skill asked for.
    await sessions.createSession("chat-1", null, usual);
    assert.deepEqual(await sessions.findResumableSession(), { chatSessionId: "chat-1" });
    assert.equal(await sessions.findResumableSession({ focusSkillId: "ALG.QUAD.FACTOR" }), null);
    if (usualFirst?.kind === "new-skill") assert.deepEqual(await sessions.findResumableSession({ focusSkillId: usualFirst.skillId }), { chatSessionId: "chat-1" });
  } finally {
    runtime.close();
  }
});

test("the planner's focus skill wins over the resume skill and is skipped without practice items", () => {
  const { runtime, studentId } = seededRuntime();
  try {
    const graph = runtime.graph!;
    const model = runtime.requireModel();
    const input = {
      graph: graph.learnerView,
      snapshot: model.snapshot(studentId),
      goalSkillIds: model.goalSkillIds(studentId),
      dueReviews: [],
      now: new Date("2026-11-13T09:00:00.000Z"),
      sessionMinutes: 30,
      resumeSkillId: "ALG.QUAD.STANDARD-FORM",
    };
    const focused = planTutorSession({ ...input, focusSkillId: "CALC.DIFF.POWER-RULE" });
    assert.equal(focused.segments.find((segment) => segment.kind === "new-skill")?.kind === "new-skill" && (focused.segments.find((segment) => segment.kind === "new-skill") as { skillId: string }).skillId, "CALC.DIFF.POWER-RULE");
    const noItems = planTutorSession({ ...input, focusSkillId: "CALC.DIFF.POWER-RULE", hasPracticeItems: (skillId) => skillId !== "CALC.DIFF.POWER-RULE" });
    assert.ok(noItems.notes.some((note) => note.includes("has no practice items")));
    assert.ok(!noItems.segments.some((segment) => segment.kind === "new-skill" && segment.skillId === "CALC.DIFF.POWER-RULE"));
  } finally {
    runtime.close();
  }
});

test("review cards stay in step: a skill mastered in a session gets its card before the next plan", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    const model = runtime.requireModel();
    // Mastered outside any review command: no card yet.
    for (const itemId of ["ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3", "ALG.LIN.SOLVE.I1", "ALG.LIN.SOLVE.I2", "ALG.LIN.SOLVE.I3"]) {
      const item = runtime.graph!.item(itemId)!;
      model.recordAttempt({ studentId, skillId: item.skill, itemId, itemKind: item.kind, phase: "tutor", outcome: "correct", gradedBy: "cas", hintsUsed: 0, recordedAt: clock.now() });
    }
    assert.equal(model.skill(studentId, "ALG.LIN.SOLVE")?.status, "mastered");
    assert.equal(readReviewCards(runtime.store, studentId).has("ALG.LIN.SOLVE"), false);
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    sessions.prepareNewSession({});
    assert.equal(readReviewCards(runtime.store, studentId).has("ALG.LIN.SOLVE"), true, "planning brings the cards up to date (the same queue Today shows)");
  } finally {
    runtime.close();
  }
});

test("a session's end offers the next English stage when it's time, and never changes the profile itself", async () => {
  const { runtime, folder, clock, studentId } = seededRuntime();
  try {
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "kannada", englishStage: 1, moveTowardEnglish: true, changedAt: "2026-11-01T09:00:00.000Z" });
    // Four earlier sessions at this stage, ten right answers between them.
    for (let index = 0; index < 4; index += 1) {
      const earlier = runtime.store.startSession({ studentId, kind: "tutor", startedAt: new Date(`2026-11-0${index + 2}T09:00:00.000Z`) });
      runtime.store.endSession(earlier.sessionId, { endedAt: new Date(`2026-11-0${index + 2}T09:30:00.000Z`), summary: { itemDiagnoses: [null, null, null] } });
    }
    const events: LearningBridgeEvent[] = [];
    const sessions = tutorSessionsFor(runtime, folder, clock.now, events);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({}));
    await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    await sessions.end("chat-1");
    const finished = events.find((event) => event.event === "tutor_session_finished");
    assert.ok(finished && finished.event === "tutor_session_finished");
    assert.equal(finished.englishStageSuggestion, 2, "five sessions at stage 1, no language diagnoses in the last ten answers");
    const { readLanguageProfile } = await import("../src/learning/languageProfileStore.js");
    assert.equal(readLanguageProfile(runtime, studentId).englishStage, 1, "only offered");

    // English students are never offered one.
    writeLanguageProfile(runtime, studentId, { explanationLanguage: "english", englishStage: 3, moveTowardEnglish: true });
    const englishEvents: LearningBridgeEvent[] = [];
    const englishSessions = tutorSessionsFor(runtime, folder, clock.now, englishEvents);
    await englishSessions.createSession("chat-2", null, englishSessions.prepareNewSession({}));
    await englishSessions.end("chat-2");
    const englishFinished = englishEvents.find((event) => event.event === "tutor_session_finished");
    assert.ok(englishFinished && englishFinished.event === "tutor_session_finished" && englishFinished.englishStageSuggestion === null);
  } finally {
    runtime.close();
  }
});

test("the session's time: once the planned minutes have passed, the next new part becomes the closing problem", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    const prepared = sessions.prepareNewSession({ sessionMinutes: 10 });
    assert.deepEqual(prepared.plan.segments.map((segment) => segment.kind).slice(0, 2), ["quick-win", "new-skill"]);
    await sessions.createSession("chat-1", null, prepared);
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    // A long warm-up: the ten minutes are gone before it's answered.
    clock.advance(11 * 60_000);
    const card = first.tutor.card!;
    const next = await sessions.beginTurn("chat-1", { kind: "answer", itemId: card.itemId, answer: rightAnswerFor(runtime, card.itemId), timeTakenMs: 30_000 }, "turn-2");
    assert.equal(next.feedback?.verdict, "correct");
    const current = next.tutor.segments.find((segment) => segment.state === "current");
    assert.equal(current?.kind, "no-help-check", "straight to the closing problem instead of the new skill");
    assert.ok(next.tutor.segments.some((segment) => segment.kind === "new-skill" && segment.result === "stopped"), "the new skill is left for next time");
    assert.match(next.brief ?? "", /Today's time is nearly up, so this is the last problem, then quick recall\./);
  } finally {
    runtime.close();
  }
});

test("a session within its time moves on as planned", async () => {
  const { runtime, folder, clock } = seededRuntime();
  try {
    const sessions = tutorSessionsFor(runtime, folder, clock.now, []);
    await sessions.createSession("chat-1", null, sessions.prepareNewSession({ sessionMinutes: 30 }));
    const first = await sessions.beginTurn("chat-1", { kind: "continue" }, "turn-1");
    const card = first.tutor.card!;
    const next = await sessions.beginTurn("chat-1", { kind: "answer", itemId: card.itemId, answer: rightAnswerFor(runtime, card.itemId), timeTakenMs: 30_000 }, "turn-2");
    assert.equal(next.tutor.segments.find((segment) => segment.state === "current")?.kind, "new-skill");
    assert.doesNotMatch(next.brief ?? "", /time is nearly up/);
  } finally {
    runtime.close();
  }
});

test("ephemeral Claude sessions (the real-Claude audit): no transcript written, nothing resumed, and only when asked for", () => {
  assert.equal(claudeSessionsAreEphemeral({}), false, "the app's default: transcripts as today");
  assert.equal(claudeSessionsAreEphemeral({ COGNIFY_EPHEMERAL_CLAUDE_SESSIONS: "1" }), true);
  // Building the options needs a sign-in (claudeAuthentication.ts): a fake key, and never the repo's real .env.
  process.env.COGNIFY_ENV_FILE = "/nonexistent/cognify-test.env";
  process.env.COGNIFY_CLAUDE_AUTH = "api_key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-a-real-key";
  const optionsOf = (session: ClaudeChatSession) => (session as unknown as { buildQueryOptions(): Record<string, unknown> }).buildQueryOptions();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const ephemeral = new ClaudeChatSession({ sessionId, modelAlias: "sonnet", startMode: "resume_existing", mcpServers: {}, ephemeral: true });
  const ephemeralOptions = optionsOf(ephemeral);
  assert.equal(ephemeralOptions.persistSession, false);
  assert.equal(ephemeralOptions.sessionId, sessionId, "created fresh under the chat's ID");
  assert.equal(ephemeralOptions.resume, undefined, "never resumed from disk");
  const ordinary = new ClaudeChatSession({ sessionId, modelAlias: "sonnet", startMode: "resume_existing", mcpServers: {}, ephemeral: false });
  const ordinaryOptions = optionsOf(ordinary);
  assert.equal(ordinaryOptions.persistSession, true);
  assert.equal(ordinaryOptions.resume, sessionId);
  ephemeral.close();
  ordinary.close();
});
