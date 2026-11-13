// Offline checks of the placement test run against the learner model and its
// database (learner/placementSession.ts): two sittings with a restart between
// them, the held-out answer never touching the model, the test agreeing with
// the model after every answer, and the refusals. Temp databases only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { learnerModelParameters } from "../src/learner/learnerParameters.js";
import { LearnerModel } from "../src/learner/learnerModel.js";
import { LearnerStore } from "../src/learner/learnerStore.js";
import { createPlacementItemBank, placementParameters, parsePlacementProgress, type PlacementQuestion } from "../src/learner/placement.js";
import { PlacementSession, seedFromIdentifier } from "../src/learner/placementSession.js";
import type { AttemptOutcome } from "../src/learner/learnerTypes.js";
import { lateralEntryGraph, lateralEntryRouteId, steppingClock, temporaryDatabasePath } from "./learnerTestFixtures.js";

const modelParameters = learnerModelParameters({ placementPropagation: { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 } });
const rules = placementParameters({
  maxQuestions: 30,
  shortlistSize: 15,
  classifiedShareToStop: 0.85,
  minimumInformationGainBits: 0.05,
  informationGainStopAfterQuestions: 15,
  maxSameStrandInARow: 2,
  clusterLevel: { maxQuestions: 2, shortlistSize: 15 },
  selection: "information-gain",
  heldOutQuestion: true,
});

const graph = lateralEntryGraph();
const itemBank = createPlacementItemBank(
  graph.skills().flatMap((skill) => [1, 2, 3].map((number) => ({ itemId: `${skill.skillId}#${number}`, skillId: skill.skillId, itemKind: "numeric" as const }))),
);

/** A model on a database file; opening the same file again is the app restarting. */
function openModel(databasePath: string, now = steppingClock()) {
  const store = new LearnerStore(databasePath, { now });
  return { store, model: new LearnerModel({ store, graph, parameters: modelParameters, now }), now };
}

/** Knows the class 6–8 skills, not the rest. */
function answerFor(question: PlacementQuestion): { outcome: AttemptOutcome; gradedBy: "cas" | "none" } {
  return graph.skill(question.skillId)!.grade <= 8 ? { outcome: "correct", gradedBy: "cas" } : { outcome: "dont-know", gradedBy: "none" };
}

test("two sittings with a restart between them: the progress is saved with each answer and the test carries on", () => {
  const databasePath = temporaryDatabasePath();
  const first = openModel(databasePath);
  first.model.enrollStudent({ studentId: "RV-01", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = PlacementSession.start({ model: first.model, itemBank, studentId: "RV-01", parameters: rules, seed: 5, now: first.now });

  for (let count = 0; count < 2; count += 1) {
    const question = session.nextQuestion()!;
    session.answer({ itemId: question.itemId, ...answerFor(question) });
  }
  const shownBeforeTheBreak = session.nextQuestion()!;
  session.pause();
  const saved = parsePlacementProgress(first.store.getPlacement(session.placementId)!.result);
  assert.equal(saved.answers.length, 2);
  assert.equal(saved.sittings[0].endedAt !== null, true);
  first.store.close();

  // The app restarts: a new store and model on the same file.
  const second = openModel(databasePath, steppingClock("2026-11-14T09:00:00.000Z"));
  assert.equal(PlacementSession.resumablePlacement(second.model, "RV-01")?.placementId, session.placementId);
  const resumed = PlacementSession.resume({ model: second.model, itemBank, placementId: session.placementId, now: second.now });
  const again = resumed.nextQuestion()!;
  assert.deepEqual({ ...again, sitting: 1 }, shownBeforeTheBreak);
  assert.equal(again.sitting, 2);

  let result = null;
  for (let question: PlacementQuestion | undefined = again; question; question = resumed.nextQuestion()) {
    result = resumed.answer({ itemId: question.itemId, ...answerFor(question) }).result ?? result;
  }
  assert.ok(result, "the last answer finishes the placement");
  assert.equal(resumed.finished, true);

  const placement = second.store.getPlacement(session.placementId)!;
  assert.equal(placement.status, "finished");
  const stored = placement.result as typeof result;
  assert.deepEqual(stored, result);
  assert.equal(stored!.sittings, 2);
  assert.ok(stored!.knownSkillIds.includes("ARITH.FRAC"));
  assert.ok(stored!.unknownSkillIds.includes("BE.PARTIAL"));
  // Two placement sessions with this placement's ID, both closed.
  const sessions = second.store.listSessions("RV-01");
  assert.deepEqual(sessions.map((entry) => [entry.kind, entry.placementId, entry.endedAt !== null]), [
    ["placement", session.placementId, true],
    ["placement", session.placementId, true],
  ]);
  // Every answer is an evidence row in its sitting's session; exactly one is held out, and it is the last.
  const evidence = second.store.listEvidence("RV-01");
  assert.equal(evidence.length, stored!.questionsAsked);
  assert.deepEqual(evidence.map((row) => row.phase).filter((phase) => phase === "held-out"), ["held-out"]);
  assert.equal(evidence.at(-1)!.phase, "held-out");
  assert.deepEqual([...new Set(evidence.map((row) => row.sessionId))], sessions.map((entry) => entry.sessionId));
  second.store.close();
});

test("the held-out answer is logged with its prediction and never changes the model", () => {
  const { store, model, now } = openModel(temporaryDatabasePath());
  model.enrollStudent({ studentId: "RV-02", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = PlacementSession.start({ model, itemBank, studentId: "RV-02", parameters: placementParameters({ ...rules, maxQuestions: 4 }), seed: 9, now });
  let question = session.nextQuestion()!;
  while (question.purpose !== "held-out") {
    session.answer({ itemId: question.itemId, ...answerFor(question) });
    question = session.nextQuestion()!;
  }
  const before = model.snapshot("RV-02");
  const { attempt, result } = session.answer({ itemId: question.itemId, outcome: "correct", gradedBy: "cas" });
  assert.equal(attempt.update, "none");
  assert.equal(attempt.evidence.phase, "held-out");
  assert.equal(attempt.pPredBefore, question.pPredBefore);
  const after = model.snapshot("RV-02");
  for (const [skillId, row] of before) assert.equal(after.get(skillId)!.probability, row.probability, skillId);
  assert.equal(result!.heldOut!.skillId, question.skillId);
  assert.equal(result!.answers.filter((answer) => answer.skillId === question.skillId && answer.purpose !== "held-out").length, 0);
  store.close();
});

test("the test and the learner model agree on every prediction", () => {
  const { store, model, now } = openModel(temporaryDatabasePath());
  model.enrollStudent({ studentId: "RV-03", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = PlacementSession.start({ model, itemBank, studentId: "RV-03", parameters: rules, seed: 2, now });
  let count = 0;
  for (let question = session.nextQuestion(); question; question = session.nextQuestion()) {
    const { attempt, answer } = session.answer({ itemId: question.itemId, ...(count % 3 === 0 ? { outcome: "incorrect" as const, gradedBy: "cas" as const } : answerFor(question)) });
    assert.ok(Math.abs(attempt.pPredBefore - question.pPredBefore) < 1e-12, `question ${question.questionNumber}`);
    assert.equal(answer.evidenceId, attempt.evidence.evidenceId);
    count += 1;
  }
  // The result's classes are the model's.
  const result = session.result!;
  const snapshot = model.snapshot("RV-03");
  for (const skillId of result.knownSkillIds) assert.equal(snapshot.get(skillId)!.knowledge, "known");
  for (const skillId of result.unknownSkillIds) assert.equal(snapshot.get(skillId)!.knowledge, "unknown");
  store.close();
});

test("refusals: an answer to another question, resuming a finished placement, a changed route", () => {
  const { store, model, now } = openModel(temporaryDatabasePath());
  model.enrollStudent({ studentId: "RV-04", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = PlacementSession.start({ model, itemBank, studentId: "RV-04", parameters: placementParameters({ ...rules, maxQuestions: 2 }), seed: 4, now });
  assert.throws(() => session.answer({ itemId: "ALG.EXPR#1", outcome: "correct", gradedBy: "cas" }), /no placement question is waiting/);
  const question = session.nextQuestion()!;
  const other = question.itemId === "ALG.EXPR#1" ? "ALG.EXPR#2" : "ALG.EXPR#1";
  assert.throws(() => session.answer({ itemId: other, outcome: "correct", gradedBy: "cas" }), /question on screen is/);
  assert.equal(store.listEvidence("RV-04").length, 0);
  // A bad grade is refused by the model, and nothing is written.
  assert.throws(() => session.answer({ itemId: question.itemId, outcome: "dont-know", gradedBy: "cas" }), /gradedBy is "none" exactly/);
  assert.equal(store.listEvidence("RV-04").length, 0);
  assert.equal(parsePlacementProgress(store.getPlacement(session.placementId)!.result).answers.length, 0);

  for (let next: PlacementQuestion | undefined = question; next; next = session.nextQuestion()) session.answer({ itemId: next.itemId, ...answerFor(next) });
  assert.throws(() => PlacementSession.resume({ model, itemBank, placementId: session.placementId, now }), /already finished/);

  const unfinished = PlacementSession.start({ model, itemBank, studentId: "RV-04", parameters: rules, seed: 4, now });
  unfinished.pause();
  model.changeRoute("RV-04", { track: "diploma-to-engineering", routeId: null });
  assert.throws(() => PlacementSession.resume({ model, itemBank, placementId: unfinished.placementId, now }), /route changed/);
  store.close();
});

test("abandoning keeps the answers as evidence and marks the placement abandoned", () => {
  const { store, model, now } = openModel(temporaryDatabasePath());
  model.enrollStudent({ studentId: "RV-05", track: "diploma-to-engineering", routeId: lateralEntryRouteId });
  const session = PlacementSession.start({ model, itemBank, studentId: "RV-05", parameters: rules, now });
  const question = session.nextQuestion()!;
  session.answer({ itemId: question.itemId, outcome: "correct", gradedBy: "cas" });
  session.abandon();
  const placement = store.getPlacement(session.placementId)!;
  assert.equal(placement.status, "abandoned");
  assert.equal(parsePlacementProgress(placement.result).answers.length, 1);
  assert.equal(store.listEvidence("RV-05").length, 1);
  assert.equal(PlacementSession.resumablePlacement(model, "RV-05"), undefined);
  // Without a seed the placement's own ID fixes it, so its held-out choice survives a restart.
  assert.equal(parsePlacementProgress(placement.result).seed, seedFromIdentifier(session.placementId));
  store.close();
});
