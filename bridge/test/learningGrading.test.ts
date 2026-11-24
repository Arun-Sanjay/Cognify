// Presenting items without their answers (learning/itemPresentation.ts) and
// grading answers with code only (learning/gradeAnswer.ts), on the compiled
// fixture graph's items.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompiledItem } from "../src/graph/compileGraph.js";
import { answerFeedbackFrom, feedbackLines, gradeAnswer } from "../src/learning/gradeAnswer.js";
import { answerFormatFor, hintGivesAnswerAway, keyedChoices, practiceHint, practiceHintLevels, presentItem, solutionStepMarkdown } from "../src/learning/itemPresentation.js";
import { LearningCommandError } from "../src/learning/learningProtocol.js";
import { LearningGraph } from "../src/learning/learningRuntime.js";
import { fixtureGraphContent } from "./learningTestFixtures.js";

const content = fixtureGraphContent();
const graph = new LearningGraph(content, content.contentHash);
const item = (itemId: string): CompiledItem => {
  const found = graph.item(itemId);
  assert.ok(found, `fixture item ${itemId}`);
  return found;
};
const misconception = (misconceptionId: string) => graph.misconception(misconceptionId);

/** Every object key anywhere in a value. */
function everyKey(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const element of value) everyKey(element, keys);
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      keys.add(key);
      everyKey(inner, keys);
    }
  }
  return keys;
}

test("a presented item carries nothing that gives its answer away", () => {
  for (const compiled of content.items) {
    const presented = presentItem(compiled);
    assert.deepEqual(Object.keys(presented).sort(), ["answerFormat", "choices", "difficulty", "gradedByCode", "hintLevels", "itemId", "kind", "promptMarkdown", "skillId"]);
    for (const choice of presented.choices ?? []) assert.deepEqual(Object.keys(choice).sort(), ["choiceId", "latex"]);
    const keys = everyKey(presented);
    for (const forbidden of ["answer", "verify", "solution", "misconception", "misconceptions", "purpose", "correct", "needsReview"]) {
      assert.equal(keys.has(forbidden), false, `${compiled.id} sends ${forbidden}`);
    }
    const text = JSON.stringify(presented);
    if (compiled.answer && !compiled.prompt.includes(compiled.answer)) assert.equal(text.includes(JSON.stringify(compiled.answer)), false, `${compiled.id} sends its answer`);
  }
});

test("mcq choices have stable ids and a fixed order that doesn't follow the authors' (correct first)", () => {
  const mcqs = content.items.filter((compiled) => compiled.kind === "mcq");
  assert.equal(mcqs.length, 3);
  for (const compiled of mcqs) {
    const once = presentItem(compiled).choices ?? [];
    const twice = presentItem(compiled).choices ?? [];
    assert.deepEqual(once, twice);
    assert.equal(new Set(once.map((choice) => choice.choiceId)).size, once.length);
    // Reordering the authored choices keeps every id and the shown order.
    const reordered = { ...compiled, choices: [...(compiled.choices ?? [])].reverse() };
    assert.deepEqual(presentItem(reordered).choices, once);
  }
  const correctPositions = mcqs.map((compiled) => keyedChoices(compiled).findIndex((choice) => choice.correct));
  assert.ok(correctPositions.some((position) => position !== 0), `correct choice always first: ${correctPositions}`);
});

test("answer formats follow the verify block", () => {
  assert.equal(answerFormatFor(item("ALG.LIN.SOLVE.I3")).kind, "choice");
  assert.equal(answerFormatFor(item("ALG.LIN.SOLVE.I1")).kind, "solutions");
  assert.equal(answerFormatFor(item("ALG.LIN.SOLVE.I2")).kind, "number");
  assert.equal(answerFormatFor(item("ALG.QUAD.STANDARD-FORM.I1")).kind, "equation");
  assert.equal(answerFormatFor(item("ALG.QUAD.STANDARD-FORM.I3")).kind, "expression");
  assert.equal(answerFormatFor(item("CALC.DIFF.POWER-RULE.I2")).kind, "expression");
  assert.equal(answerFormatFor({ ...item("ALG.LIN.SOLVE.I2"), kind: "worked", verify: { type: "manual" } }).kind, "working");
  // An example that is the item's own answer is dropped.
  assert.equal(answerFormatFor({ ...item("ALG.QUAD.STANDARD-FORM.I3"), answer: "3x^2 + 2x - 1" }).exampleLatex, null);
});

test("an mcq is graded by the answer key; a distractor brings its misconception, an unknown choice is refused", () => {
  const mcq = item("ALG.LIN.SOLVE.I3");
  const choices = keyedChoices(mcq);
  const correct = choices.find((choice) => choice.correct);
  const signChange = choices.find((choice) => choice.misconceptionId === "MIS.ALG.LIN.SOLVE.SIGN-CHANGE");
  assert.ok(correct && signChange);

  const right = gradeAnswer(mcq, { kind: "choice", choiceId: correct.choiceId }, { misconception });
  assert.equal(right.verdict, "correct");
  assert.deepEqual(right.evidence, { outcome: "correct", gradedCorrectness: 1, gradedBy: "answer-key", misconceptionIds: [] });
  assert.equal(right.feedbackMarkdown, feedbackLines.correct);

  const wrong = gradeAnswer(mcq, { kind: "choice", choiceId: signChange.choiceId }, { misconception });
  assert.equal(wrong.verdict, "incorrect");
  assert.deepEqual(wrong.evidence?.misconceptionIds, ["MIS.ALG.LIN.SOLVE.SIGN-CHANGE"]);
  assert.equal(wrong.misconception?.misconceptionId, "MIS.ALG.LIN.SOLVE.SIGN-CHANGE");
  assert.ok((wrong.misconception?.text ?? "").length > 0);
  assert.equal(wrong.chosenChoiceId, signChange.choiceId);
  assert.equal(wrong.feedbackMarkdown.includes("4"), false, "the line doesn't give the answer away");
  assert.equal(wrong.solution.correctChoiceId, correct.choiceId);

  assert.throws(() => gradeAnswer(mcq, { kind: "choice", choiceId: "choice-nope" }), (error: unknown) => error instanceof LearningCommandError && error.code === "invalid-request");
  assert.throws(() => gradeAnswer(item("ALG.LIN.SOLVE.I1"), { kind: "choice", choiceId: correct.choiceId }), LearningCommandError);
});

test("an mcq answered in maths instead is checked by the CAS, and a typed distractor still names its misconception", () => {
  const mcq = item("ALG.LIN.SOLVE.I3");
  const typedRight = gradeAnswer(mcq, { kind: "latex", latex: "4" });
  assert.equal(typedRight.verdict, "correct");
  assert.equal(typedRight.evidence?.gradedBy, "cas");
  const typedDistractor = gradeAnswer(mcq, { kind: "latex", latex: "\\frac{6}{5}" }, { misconception });
  assert.equal(typedDistractor.verdict, "incorrect");
  assert.deepEqual(typedDistractor.evidence?.misconceptionIds, ["MIS.ALG.LIN.SOLVE.SIGN-CHANGE"]);
});

test("typed answers are graded by the verify block", () => {
  const solutions = item("ALG.LIN.SOLVE.I1");
  assert.equal(gradeAnswer(solutions, { kind: "latex", latex: "x = 5" }).verdict, "correct");
  assert.equal(gradeAnswer(solutions, { kind: "latex", latex: "x=5" }).evidence?.gradedBy, "cas");
  const wrong = gradeAnswer(solutions, { kind: "latex", latex: "x = 4" });
  assert.equal(wrong.verdict, "incorrect");
  assert.deepEqual(wrong.evidence, { outcome: "incorrect", gradedCorrectness: 0, gradedBy: "cas", misconceptionIds: [] });
  assert.equal(wrong.feedbackMarkdown.includes("5"), false);

  const factor = item("ALG.QUAD.FACTOR.I1");
  assert.equal(gradeAnswer(factor, { kind: "latex", latex: "x = 3, x = 2" }).verdict, "correct");
  assert.equal(gradeAnswer(factor, { kind: "latex", latex: "x = 2" }).verdict, "incorrect");

  const expand = item("ALG.QUAD.STANDARD-FORM.I3");
  assert.equal(gradeAnswer(expand, { kind: "latex", latex: "x^2-8x+16" }).verdict, "correct");
  assert.equal(gradeAnswer(expand, { kind: "latex", latex: "x^2+16" }).verdict, "incorrect");

  const derivative = item("CALC.DIFF.POWER-RULE.I2");
  assert.equal(gradeAnswer(derivative, { kind: "latex", latex: "-\\frac{4}{x^{3}}" }).verdict, "correct");
});

test("I don't know is c = 0 graded by nobody; empty and unreadable answers are never recorded", () => {
  const solutions = item("ALG.LIN.SOLVE.I1");
  const dontKnow = gradeAnswer(solutions, { kind: "dont-know" });
  assert.deepEqual(dontKnow.evidence, { outcome: "dont-know", gradedCorrectness: 0, gradedBy: "none", misconceptionIds: [] });
  assert.equal(dontKnow.feedbackMarkdown, feedbackLines.dontKnow);

  const empty = gradeAnswer(solutions, { kind: "latex", latex: "   " });
  assert.equal(empty.verdict, "unreadable");
  assert.equal(empty.evidence, null);
  assert.equal(empty.feedbackMarkdown, feedbackLines.empty);

  const garbled = gradeAnswer(item("ALG.QUAD.STANDARD-FORM.I3"), { kind: "latex", latex: "\\frac{" });
  assert.equal(garbled.evidence, null);
  assert.equal(garbled.verdict, "unreadable");

  const worked = gradeAnswer({ ...solutions, kind: "worked", verify: { type: "manual" } }, { kind: "latex", latex: "x = 5" });
  assert.equal(worked.verdict, "cannot-grade");
  assert.equal(worked.evidence, null);
});

test("the answer is said only when the attempt is over", () => {
  const solutions = item("ALG.LIN.SOLVE.I1");
  const revealed = gradeAnswer(solutions, { kind: "latex", latex: "x = 4" }, { revealAnswer: true });
  assert.match(revealed.feedbackMarkdown, /The answer is \$x = 5\$\./);
  // Over: no "have another look" (nothing is left to look at again), the answer, then the worked solution.
  assert.equal(revealed.feedbackMarkdown, "Not quite. The answer is $x = 5$. Here's how it goes.");
  assert.equal(gradeAnswer(solutions, { kind: "latex", latex: "x = 4" }).feedbackMarkdown, feedbackLines.incorrect);
  const mcq = item("ALG.LIN.SOLVE.I3");
  const distractor = keyedChoices(mcq).find((choice) => !choice.correct && choice.misconceptionId)!;
  assert.equal(
    gradeAnswer(mcq, { kind: "choice", choiceId: distractor.choiceId }, { revealAnswer: true, misconception }).feedbackMarkdown,
    "Not quite: that's a common mix-up. The answer is $4$. Here's how it goes.",
  );
  const hidden = answerFeedbackFrom(solutions.id, gradeAnswer(solutions, { kind: "latex", latex: "x = 4" }), { includeSolution: false, recorded: true });
  assert.equal(hidden.solution, null);
  assert.equal(hidden.recorded, true);
  const shown = answerFeedbackFrom(solutions.id, revealed, { includeSolution: true, recorded: true });
  assert.deepEqual(shown.solution, { answerLatex: "x = 5", correctChoiceId: null, stepsMarkdown: ["$3x = 15$", "$x = 5$"] });
});

test("a hint that writes the answer out gives it away, even below the worked solution (from the real graph's items)", () => {
  const withAnswer = (answer: string) => ({ id: "X.I1", answer, choices: undefined });
  const lower = (markdown: string) => ({ markdown, isFullSolution: false });
  const cases: [string, string, boolean][] = [
    ["k = 2", "Start like this: No solution needs $\\frac{k}{6} = \\frac{3}{9}$, that is $9k - 18 = 0$, so $k = 2$.", true],
    ["49", "Start like this: $D = b^2 - 4ac = (-3)^2 - 4(2)(-5) = 9 + 40 = 49$", true],
    ["x = 6, y = 3", "Start like this: Add the equations: $2x = 12$, so $x = 6$.", true],
    ["y = 2x - 6", "Start like this: $y - 0 = 2(x - 3)$, so $y = 2x - 6$.", true],
    ["(5, 2)", "Start like this: $P = \\left(\\frac{2 \\cdot 7 + 1}{3}, \\frac{8 - 2}{3}\\right) = (5, 2)$", true],
    ["9\\pi", "Start like this: $V = \\pi\\displaystyle\\int_0^3 x^2\\,dx = 9\\pi$.", true],
    ["5", "3. $k = 5$", true],
    ["x = 5", "$x = \\frac{15}{3} = 5$", true],
    // The arithmetic is still the student's, and a step on the way isn't the answer.
    ["1", "Start like this: Substitute in brackets: $p(-2) = 2(-2)^3 - 5(-2) + 7$.", false],
    ["x = 5", "Start like this: $3x = 15$", false],
    ["x = 5", "Start like this: $x = 50 - 45k$", false],
    ["5", "Start like this: $15k = 75$", false],
    ["x = 1, y = -2, z = 3", "Start like this: Eliminate $z$: (1) + (3) gives $2x + 3y = -4$.", false],
  ];
  for (const [answer, markdown, expected] of cases) assert.equal(hintGivesAnswerAway(withAnswer(answer), lower(markdown)), expected, `${answer} in ${markdown}`);
  assert.equal(hintGivesAnswerAway(withAnswer("5"), { markdown: "1. $3x = 15$", isFullSolution: true }), true, "the worked solution always does");
  // An mcq's answer is its correct choice.
  const mcq = item("ALG.LIN.SOLVE.I3");
  assert.equal(hintGivesAnswerAway(mcq, lower("Start like this: $5x = 20$, so $x = 4$")), true);
  assert.equal(hintGivesAnswerAway(mcq, lower("Start like this: $5x = 20$")), false);
});

test("the practice hint ladder climbs from the idea to the worked solution, from the item's own steps", () => {
  const twoSteps = item("ALG.LIN.SOLVE.I1");
  assert.deepEqual(practiceHintLevels(twoSteps), [1, 2, 4]);
  const skill = graph.skill(twoSteps.skill);
  assert.match(practiceHint(twoSteps, skill, 1)?.markdown ?? "", /This uses \*\*/);
  assert.equal(practiceHint(twoSteps, skill, 2)?.markdown, "Start like this: $3x = 15$");
  assert.equal(practiceHint(twoSteps, skill, 3), null, "with two steps, 'most of the way' would be the answer");
  const full = practiceHint(twoSteps, skill, 4);
  assert.equal(full?.isFullSolution, true);
  assert.match(full?.markdown ?? "", /\*\*Answer:\*\* \$x = 5\$/);

  const threeSteps = item("ALG.LIN.SOLVE.I2");
  assert.deepEqual(practiceHintLevels(threeSteps), [1, 2, 3, 4]);
  assert.equal(practiceHint(threeSteps, graph.skill(threeSteps.skill), 3)?.markdown, "1. $30 + 15k = 105$\n2. $15k = 75$");
  assert.equal(solutionStepMarkdown("The sign chart is $+$"), "The sign chart is $+$");
  // The fixture's lower rungs never state their answers; the worked solution always does.
  for (const fixtureItem of content.items) {
    for (const level of practiceHintLevels(fixtureItem)) {
      const hint = practiceHint(fixtureItem, graph.skill(fixtureItem.skill), level)!;
      assert.equal(hintGivesAnswerAway(fixtureItem, hint), level === 4, `${fixtureItem.id} level ${level}`);
    }
  }
  assert.equal(solutionStepMarkdown("x = 2 or x = 3"), "$x = 2 or x = 3$");
  assert.equal(solutionStepMarkdown("Subtract three from both sides"), "Subtract three from both sides");
});
