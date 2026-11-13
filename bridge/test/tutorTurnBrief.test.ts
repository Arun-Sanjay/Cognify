// Offline checks of the turn brief and the answer guard's per-turn policy.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AnswerGuard } from "../src/tutor/answerGuard.js";
import { advanceTutorSession, createTutorSession, currentTutorTurn, type TutorEvent, type TutorSessionState } from "../src/tutor/stepMachine.js";
import type { PlannedSegment } from "../src/tutor/sessionPlanner.js";
import { answerGuardPolicyForTurn, composeTurnBrief, protectedValuesForItemRun, protectedValuesForTurn } from "../src/tutor/turnBrief.js";
import { clock, fakeContext, planWith } from "./tutorTestFixtures.js";

const context = fakeContext();
const time = clock();

function run(segments: PlannedSegment[], events: Omit<TutorEvent, "at">[], language?: TutorSessionState["language"]): TutorSessionState {
  let state = createTutorSession({ sessionId: "ses-1", studentId: "stu-1", plan: planWith(segments), at: time.at(0), language });
  events.forEach((event, index) => {
    state = advanceTutorSession(state, { ...event, at: time.at((index + 1) * 20) } as TutorEvent, context).state;
  });
  return state;
}

const freshQuadratic: PlannedSegment = { kind: "new-skill", skillId: "ALG.QUAD", estimatedMinutes: 12, fresh: true, unlockedGoalSkillCount: 1, cluster: "algebra.quadratics" };
const returningLinear: PlannedSegment = { kind: "new-skill", skillId: "ALG.LIN", estimatedMinutes: 7, fresh: false, unlockedGoalSkillCount: 1, cluster: "algebra.linear" };

test("a faded example's brief: the card, the problem, what's shown, the solution, the hint level, what not to reveal", () => {
  const state = run([freshQuadratic], [{ type: "start" }, { type: "continue" }, { type: "continue" }, { type: "continue" }]);
  const turn = currentTutorTurn(state);
  const brief = composeTurnBrief(turn)!;
  const itemId = turn.item!.item.itemId;
  assert.match(brief, /^\(Tutor brief\. Metadata from the app, not something the student said\./);
  assert.ok(brief.includes("Skill: Solve a quadratic by factoring — today's skill (part 1 of 1), new to them."));
  assert.ok(brief.includes(`Show the problem: write [[practice:${itemId}]] where you set it.`));
  assert.ok(brief.includes("Faded: show steps 1–2 worked; step 3 is theirs."));
  assert.ok(brief.includes("Verified solution (follow it; never work it out yourself): 1) Subtract"));
  assert.ok(brief.includes("Hints: up to level 0 (ask what they think). Put [[hint:N]] in your reply"));
  assert.ok(brief.includes(`Don't reveal, in any form (digits, words, an equivalent expression, a drawn label): $${turn.item!.item.answerLatex}$.`));
  assert.ok(brief.includes("Language: English."));
  assert.ok(brief.trimEnd().endsWith("Now: Show the worked steps, leave the rest blank, and ask them to finish it."));
});

test("the card line appears only on the turn the card goes up", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  assert.match(composeTurnBrief(currentTutorTurn(state))!, /\[\[practice:/);
  const later = advanceTutorSession(state, { type: "continue", at: time.at(500) }, context).state;
  assert.doesNotMatch(composeTurnBrief(currentTutorTurn(later))!, /\[\[practice:/);
});

test("solve-it-yourself protects every step's result as well as the answer", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  const values = protectedValuesForTurn(currentTutorTurn(state)).map((value) => `${value.kind}:${value.latex}`);
  const item = currentTutorTurn(state).item!.item;
  assert.deepEqual(values, [`final-answer:${item.answerLatex}`, `intermediate:${item.solutionSteps[0].resultLatex}`, `intermediate:${item.solutionSteps[1].resultLatex}`]);
});

test("after a wrong answer: their answer, the grade and who graded it, the diagnosis with its remediation", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  const itemId = currentTutorTurn(state).item!.item.itemId;
  const after = advanceTutorSession(
    state,
    { type: "answer", at: time.at(300), itemId, grade: { outcome: "incorrect", gradedBy: "cas", misconceptionIds: ["MIS.SIGN"] }, answerText: "x = -7" },
    context,
  ).state;
  const brief = composeTurnBrief(currentTutorTurn(after), { misconception: context.misconception })!;
  assert.ok(brief.includes("Their answer: “x = -7”, wrong, checked by the CAS; attempt 1 on this problem."));
  assert.ok(brief.includes("Diagnosis: a misconception: Moving a term across keeps its sign. Remediation: Show both sides changing by the same amount."));
  assert.match(brief, /Now: Explain it again from a different angle|Now: Name the mistaken idea/);
});

test("a conversation turn answers them first, then comes back to the step", () => {
  const state = run([freshQuadratic], [{ type: "start" }, { type: "continue" }, { type: "conversation" }]);
  const brief = composeTurnBrief(currentTutorTurn(state))!;
  assert.ok(brief.trimEnd().endsWith("Now: Answer what they said in a sentence or two, then come back to this: teach the idea in two or three spoken sentences, drawing it on the board as you go. Then one question to check they followed."));
});

test("help off: the brief says so and asks for [[hint:0]]", () => {
  const state = run([{ kind: "no-help-check", skillId: "ALG.LIN", estimatedMinutes: 3 }], [{ type: "start" }]);
  const brief = composeTurnBrief(currentTutorTurn(state))!;
  assert.ok(brief.includes("Hints: help is off for this problem. Put [[hint:0]] in your reply."));
  assert.ok(brief.includes("Now: Last problem, no hints this time"));
});

test("a step result equal to the answer is protected as the answer, not listed again", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  const itemRun = currentTutorTurn(state).item!;
  const item = {
    ...itemRun.item,
    answerLatex: "x = 3",
    solutionSteps: [
      { text: "Subtract 4.", resultLatex: "2x = 6" },
      { text: "Divide by 2.", resultLatex: "x = \\frac{6}{2}" },
      { text: "Simplify.", resultLatex: "x = 3" },
    ],
  };
  assert.deepEqual(protectedValuesForItemRun({ ...itemRun, item, shownStepCount: 0 }).map((value) => value.latex), ["x = 3", "2x = 6"]);
});

test("a worked example protects nothing, so the guard is off", () => {
  const state = run([freshQuadratic], [{ type: "start" }, { type: "continue" }, { type: "continue" }]);
  const turn = currentTutorTurn(state);
  assert.equal(turn.frame!.step, "worked-example");
  assert.equal(answerGuardPolicyForTurn(turn), null);
  assert.doesNotMatch(composeTurnBrief(turn)!, /Don't reveal/);
});

test("the turn's guard policy holds a sentence that gives this item's answer away", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  const turn = currentTutorTurn(state);
  const policy = answerGuardPolicyForTurn(turn)!;
  const guard = new AnswerGuard(policy);
  const answer = turn.item!.item.answerLatex.replace("x = ", "");
  assert.equal(guard.checkSentence(`So x is ${answer}.`).verdict, "hold");
  assert.equal(guard.checkSentence("Start by getting the x term on its own.").verdict, "pass");
});

test("the same state always gives the same brief (stable wording for prompt caching)", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }]);
  assert.equal(composeTurnBrief(currentTutorTurn(state)), composeTurnBrief(currentTutorTurn(restore(state))));
});

test("the explanation language is named, with key terms kept in English", () => {
  const state = run([returningLinear], [{ type: "start" }, { type: "continue" }], "kannada");
  assert.ok(composeTurnBrief(currentTutorTurn(state))!.includes("Language: Kannada; key terms and notation in English, glossed in Kannada the first time."));
});

test("a probe's brief names the skill it's checking the foundation of", () => {
  const probing = fakeContext({ probabilities: { "ALG.QUAD": 0.3, "ALG.LIN": 0.4, "ALG.EXPR": 0.6 } });
  let state = createTutorSession({ sessionId: "ses-1", studentId: "stu-1", plan: planWith([{ ...freshQuadratic, fresh: false }]), at: time.at(0) });
  for (const event of [{ type: "start" }, { type: "continue" }] as const) state = advanceTutorSession(state, { ...event, at: time.at(10) }, probing).state;
  for (const seconds of [20, 30]) {
    state = advanceTutorSession(state, { type: "answer", at: time.at(seconds), itemId: state.stack.at(-1)!.item!.item.itemId, grade: { outcome: "incorrect", gradedBy: "cas" } }, probing).state;
  }
  const brief = composeTurnBrief(currentTutorTurn(state))!;
  assert.ok(brief.includes("Skill: Solve a linear equation — an earlier skill, a quick check of the foundation under Solve a quadratic by factoring."));
  assert.ok(brief.includes("Now: Don't re-teach this yet. Ask the earlier-skill question on the card"));
});

test("no brief before a session starts; a short closing brief after it ends", () => {
  const notStarted = createTutorSession({ sessionId: "ses-1", studentId: "stu-1", plan: planWith([]), at: time.at(0) });
  assert.equal(composeTurnBrief(currentTutorTurn(notStarted)), null);
  const finished = run([], [{ type: "start" }]);
  assert.equal(finished.status, "finished");
  assert.match(composeTurnBrief(currentTutorTurn(finished))!, /Now: The session is done\./);
});

function restore(state: TutorSessionState): TutorSessionState {
  return JSON.parse(JSON.stringify(state)) as TutorSessionState;
}
