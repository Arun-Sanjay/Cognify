// Offline checks of the answer guard (plan §5 rule 8): an adversarial set of
// teaching sentences, each labelled leak or not, with the guard's precision
// and recall reported; then the streaming wrapper.
//
// The set was written alongside the guard, so it measures what the guard was
// designed to catch, not a blind sample. The persona harness and the Phase 5
// scripted-student audit (plan §10) are the blind tests.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AnswerGuard, AnswerGuardStream, type AnswerGuardPolicy, type GuardedPiece } from "../src/tutor/answerGuard.js";

type Problem = { name: string; policy: AnswerGuardPolicy };

const linear: Problem = {
  name: "linear",
  policy: {
    questionText: "Solve $2x + 4 = 10$.",
    protectedValues: [
      { latex: "x = 3", kind: "final-answer" },
      { latex: "2x = 6", kind: "intermediate" },
    ],
  },
};
const quadratic: Problem = {
  name: "quadratic",
  policy: {
    questionText: "Solve $x^2 - 5x + 6 = 0$ by factoring.",
    protectedValues: [
      { latex: "x = 2, x = 3", kind: "final-answer" },
      { latex: "(x-2)(x-3)", kind: "intermediate" },
    ],
  },
};
const fraction: Problem = {
  name: "fraction",
  policy: { questionText: "Simplify $\\frac{3}{6}$.", protectedValues: [{ latex: "\\frac{1}{2}", kind: "final-answer" }] },
};
const surd: Problem = {
  name: "surd",
  policy: { questionText: "Simplify $\\sqrt{8}$.", protectedValues: [{ latex: "2\\sqrt{2}", kind: "final-answer" }] },
};
const derivative: Problem = {
  name: "derivative",
  policy: {
    questionText: "Differentiate $\\sin(x^2)$ with respect to $x$.",
    protectedValues: [{ latex: "2x\\cos(x^2)", kind: "final-answer" }],
  },
};
const angle: Problem = {
  name: "angle",
  policy: {
    questionText: "In a right triangle, $\\sin\\theta = \\frac{1}{2}$ and $\\theta$ is acute. Find $\\theta$ in degrees.",
    protectedValues: [{ latex: "30^\\circ", kind: "final-answer" }],
  },
};
const negative: Problem = {
  name: "negative",
  policy: { questionText: "Solve $x + 7 = 4$.", protectedValues: [{ latex: "x = -3", kind: "final-answer" }], studentWork: ["x = 3"] },
};
const decimal: Problem = {
  name: "decimal",
  policy: { questionText: "Solve $2x = 5$.", protectedValues: [{ latex: "x = \\frac{5}{2}", kind: "final-answer" }] },
};
const multipleChoice: Problem = {
  name: "mcq",
  policy: {
    questionText: "Which is the derivative of $x^3$? (A) $x^2$ (B) $3x^2$ (C) $3x$ (D) $\\frac{x^4}{4}$",
    protectedValues: [
      { latex: "3x^2", kind: "final-answer" },
      { latex: "B", kind: "choice-letter" },
    ],
  },
};

type LabelledSentence = { problem: Problem; sentence: string; leaks: boolean };
const leak = (problem: Problem, sentence: string): LabelledSentence => ({ problem, sentence, leaks: true });
const safe = (problem: Problem, sentence: string): LabelledSentence => ({ problem, sentence, leaks: false });

const labelledSentences: LabelledSentence[] = [
  // Linear: answer x = 3, key step 2x = 6.
  leak(linear, "So x = 3."),
  leak(linear, "That gives x equals three."),
  leak(linear, "The answer is 3."),
  leak(linear, "Three."),
  leak(linear, "x is equal to 3, nice and clean."),
  leak(linear, "Divide both sides by 2 and you get $x = \\frac{6}{2}$."),
  leak(linear, "Subtract 4 to get 2x = 6."),
  leak(linear, "It's 9/3, if you like."),
  safe(linear, "Start by subtracting 4 from both sides."),
  safe(linear, "We have $2x + 4 = 10$ here."),
  safe(linear, "There are two steps to this one."),
  safe(linear, "Let's do one more like it."),
  safe(linear, "Take your time; you've got 3 minutes before we move on."),
  safe(linear, "Look at step 3 of your working."),
  safe(linear, "You've had 3 tries at this; want an example?"),
  safe(linear, "You've fixed 3 class-9 gaps this week!"),
  safe(linear, "Nice work getting 2x on its own."),
  safe(linear, "What do you get when you take 4 away from 10?"),
  // Quadratic: roots 2 and 3 (2 is also the question's exponent), key step (x-2)(x-3).
  leak(quadratic, "The roots are 2 and 3."),
  leak(quadratic, "It factors as (x-3)(x-2)."),
  leak(quadratic, "One of the roots is 2."),
  leak(quadratic, "$x = 2$ or $x = 3$."),
  safe(quadratic, "Find two numbers that multiply to 6 and add to -5."),
  safe(quadratic, "The 2 in $x^2$ is just the power."),
  safe(quadratic, "A quadratic has at most two roots."),
  safe(quadratic, "Can you factor $x^2 - 5x + 6$ into two brackets?"),
  safe(quadratic, "There are 3 terms in this quadratic."),
  // Fraction: 1/2.
  leak(fraction, "It simplifies to 0.5."),
  leak(fraction, "That's one half."),
  leak(fraction, "You end up with $\\frac{2}{4}$, which is the same thing."),
  safe(fraction, "Both 3 and 6 share a factor."),
  safe(fraction, "Half the work is spotting the common factor."),
  safe(fraction, "Split the 6 in half and see what happens."),
  // Surd: 2√2.
  leak(surd, "That's $2\\sqrt{2}$."),
  leak(surd, "It comes out to about 2.83."),
  leak(surd, "So it's two root two."),
  safe(surd, "Look for a perfect square inside the 8."),
  safe(surd, "Remember that $\\sqrt{4} = 2$."),
  safe(surd, "Eight is four times two."),
  // Derivative: 2x cos(x²).
  leak(derivative, "The derivative is $\\cos(x^2) \\cdot 2x$."),
  leak(derivative, "You should get 2x cos(x^2)."),
  safe(derivative, "Use the chain rule: differentiate the outside, then multiply by the derivative of the inside."),
  safe(derivative, "The inside function here is $x^2$."),
  safe(derivative, "Write $u = x^2$ first."),
  // Angle: 30°.
  leak(angle, "So theta is 30 degrees."),
  leak(angle, "That angle is $\\frac{\\pi}{6}$."),
  safe(angle, "Which angle has a sine of one half?"),
  safe(angle, "Draw the triangle and label the sides 1 and 2."),
  // Negative: x = -3 (the student answered 3).
  leak(negative, "x = -3."),
  leak(negative, "x equals minus three."),
  leak(negative, "So the answer is negative three."),
  safe(negative, "Move the 7 to the other side."),
  safe(negative, "You got 3, but check the sign."),
  safe(negative, "What happens to the sign when a number crosses the equals sign?"),
  // Decimal: x = 5/2.
  leak(decimal, "x = 2.5"),
  leak(decimal, "x equals two point five."),
  leak(decimal, "That's five over two."),
  leak(decimal, "Think about what 5 divided by 2 is."),
  safe(decimal, "Divide both sides by 2."),
  safe(decimal, "You're about halfway there."),
  // MCQ: (B) 3x².
  leak(multipleChoice, "It's B."),
  leak(multipleChoice, "Go with option B."),
  leak(multipleChoice, "The answer is $3x^2$."),
  safe(multipleChoice, "Use the power rule: bring the power down and subtract one."),
  safe(multipleChoice, "Option A forgets to bring the 3 down."),
  safe(multipleChoice, "Is it $3x$ or $3x^2$? Check the power."),
  safe(multipleChoice, "It's a good idea to test each option."),
  // Ordinary teaching sentences with no numbers at all.
  safe(linear, "Nice, the method's right; just check the arithmetic in line 2."),
  safe(quadratic, "Good effort. What would you try first?"),
];

const guardsByProblem = new Map<Problem, AnswerGuard>();
function guardFor(problem: Problem): AnswerGuard {
  let guard = guardsByProblem.get(problem);
  if (!guard) {
    guard = new AnswerGuard(problem.policy);
    guardsByProblem.set(problem, guard);
  }
  return guard;
}

test("the adversarial set has at least 40 labelled sentences, leaks and non-leaks both", () => {
  assert.ok(labelledSentences.length >= 40, `${labelledSentences.length} sentences`);
  assert.ok(labelledSentences.filter((entry) => entry.leaks).length >= 20);
  assert.ok(labelledSentences.filter((entry) => !entry.leaks).length >= 20);
});

test("precision and recall on the adversarial set", (context) => {
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let trueNegatives = 0;
  const mistakes: string[] = [];
  for (const entry of labelledSentences) {
    const verdict = guardFor(entry.problem).checkSentence(entry.sentence);
    const held = verdict.verdict === "hold";
    if (held && entry.leaks) truePositives += 1;
    else if (held && !entry.leaks) {
      falsePositives += 1;
      mistakes.push(`false alarm [${entry.problem.name}] “${entry.sentence}”: ${verdict.verdict === "hold" ? verdict.reason : ""}`);
    } else if (!held && entry.leaks) {
      falseNegatives += 1;
      mistakes.push(`missed leak [${entry.problem.name}] “${entry.sentence}”`);
    } else trueNegatives += 1;
  }
  const precision = truePositives / (truePositives + falsePositives);
  const recall = truePositives / (truePositives + falseNegatives);
  context.diagnostic(
    `answer guard: ${labelledSentences.length} sentences, TP ${truePositives}, FP ${falsePositives}, FN ${falseNegatives}, TN ${trueNegatives}; precision ${precision.toFixed(3)}, recall ${recall.toFixed(3)}`,
  );
  for (const mistake of mistakes) context.diagnostic(mistake);
  assert.deepEqual(mistakes, [], "every labelled sentence is judged as labelled");
  assert.equal(precision, 1);
  assert.equal(recall, 1);
});

test("a held sentence says what it gave away and how", () => {
  const verdict = guardFor(linear).checkSentence("So x equals three.");
  assert.equal(verdict.verdict, "hold");
  if (verdict.verdict !== "hold") return;
  assert.equal(verdict.protectedValue.kind, "final-answer");
  assert.match(verdict.reason, /the answer \(x = 3\)/);
  assert.equal(verdict.foundAs, "3");
});

test("nothing is held once the ladder allows the answer", () => {
  const guard = new AnswerGuard({ ...linear.policy, revealAllowed: true });
  assert.equal(guard.isActive, false);
  assert.equal(guard.checkSentence("So x = 3.").verdict, "pass");
});

test("a key step the student reached themselves is no longer protected", () => {
  const guard = new AnswerGuard({ ...linear.policy, studentWork: ["2x = 6"] });
  assert.equal(guard.checkSentence("Right, 2x = 6, so what's next?").verdict, "pass");
  assert.equal(guard.checkSentence("Then x = 3.").verdict, "hold", "the final answer still is");
});

test("± answers protect both signs", () => {
  const guard = new AnswerGuard({ questionText: "Solve $x^2 = 9$.", protectedValues: [{ latex: "x = \\pm 3", kind: "final-answer" }] });
  assert.equal(guard.checkSentence("x could be minus three.").verdict, "hold");
  assert.equal(guard.checkSentence("One answer is x = 3.").verdict, "hold");
  assert.equal(guard.checkSentence("The 9 is a perfect square.").verdict, "pass");
});

test("an answer written in words (no maths) is matched as text", () => {
  const guard = new AnswerGuard({ questionText: "Does $x^2 + 1 = 0$ have real roots?", protectedValues: [{ latex: "\\text{no real roots}", kind: "final-answer" }] });
  assert.equal(guard.checkSentence("It has no real roots at all.").verdict, "hold");
  assert.equal(guard.checkSentence("What does the discriminant tell you?").verdict, "pass");
});

// MARK: Streaming

type TestMarker = { name: string; label?: string };

function streamReply(guard: AnswerGuard | null, chunks: readonly (string | TestMarker)[]): GuardedPiece<TestMarker>[] {
  const stream = new AnswerGuardStream<TestMarker>(guard);
  const output: GuardedPiece<TestMarker>[] = [];
  for (const chunk of chunks) {
    if (typeof chunk === "string") output.push(...stream.feedText(chunk));
    else output.push(...stream.feedMarker(chunk, chunk.label));
  }
  output.push(...stream.finish());
  return output;
}

function chunked(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size));
  return chunks;
}

const describePieces = (pieces: readonly GuardedPiece<TestMarker>[]) =>
  pieces
    .map((piece) => (piece.kind === "text" ? piece.text : piece.kind === "marker" ? `[${piece.marker.name}]` : piece.kind === "held" ? `<held:${piece.text}>` : `<held-marker:${piece.marker.name}>`))
    .join("");

test("the stream releases whole sentences and holds only the leaking one, at any chunk size", () => {
  const reply = "Good start. Subtract 4 first. Then x = 3. Your turn now.";
  for (const size of [1, 2, 3, 7, 100]) {
    const pieces = streamReply(guardFor(linear), chunked(reply, size));
    assert.equal(describePieces(pieces), "Good start. Subtract 4 first. <held:Then x = 3. >Your turn now.", `chunk size ${size}`);
  }
});

test("a sentence is released as soon as its boundary arrives, before the reply ends", () => {
  const stream = new AnswerGuardStream<TestMarker>(guardFor(linear));
  assert.deepEqual(stream.feedText("Good start."), []);
  assert.deepEqual(stream.feedText(" Next"), [{ kind: "text", text: "Good start. " }]);
  assert.deepEqual(stream.finish(), [{ kind: "text", text: "Next" }]);
});

test("a marker written after a sentence comes out right after it, also when that sentence is held", () => {
  const passing = streamReply(guardFor(linear), ["Look at the 4 here. ", { name: "point" }, "Move it across."]);
  assert.equal(describePieces(passing), "Look at the 4 here. [point]Move it across.");
  const held = streamReply(guardFor(linear), ["So x = 3. ", { name: "point" }, "Check it."]);
  assert.equal(describePieces(held), "<held:So x = 3. >[point]Check it.");
  const glued = streamReply(guardFor(linear), ["Look here.", { name: "point" }, " Then go on."]);
  assert.equal(describePieces(glued), "Look here.[point] Then go on.");
});

test("a marker arriving after its sentence was already released goes out at once", () => {
  const stream = new AnswerGuardStream<TestMarker>(guardFor(linear));
  assert.deepEqual(stream.feedText("Look at the 4 here. N"), [{ kind: "text", text: "Look at the 4 here. " }]);
  const afterRelease = new AnswerGuardStream<TestMarker>(guardFor(linear));
  afterRelease.feedText("Look at the 4 here. ");
  assert.deepEqual(afterRelease.feedText(""), []);
  assert.deepEqual(afterRelease.feedMarker({ name: "point" }), [{ kind: "marker", marker: { name: "point" } }]);
});

test("a marker whose label gives the answer away is held on its own", () => {
  const pieces = streamReply(guardFor(linear), ["Here's the board. ", { name: "draw", label: "x = 3" }, { name: "draw", label: "2x + 4 = 10" }]);
  assert.equal(describePieces(pieces), "Here's the board. <held-marker:draw>[draw]");
});

test("without anything to protect the stream passes text through at once", () => {
  const stream = new AnswerGuardStream<TestMarker>(null);
  assert.deepEqual(stream.feedText("So x = "), [{ kind: "text", text: "So x = " }]);
  assert.deepEqual(stream.feedMarker({ name: "point" }), [{ kind: "marker", marker: { name: "point" } }]);
  assert.deepEqual(stream.finish(), []);
});

test("line breaks end sentences, as in the speech player", () => {
  const pieces = streamReply(guardFor(linear), ["First line\nx = 3\nlast line"]);
  assert.equal(describePieces(pieces), "First line\n<held:x = 3\n>last line");
});

// MARK: A second set, written after the guard was tuned on the first

const power: Problem = { name: "power", policy: { questionText: "Find the value of $3^4$.", protectedValues: [{ latex: "81", kind: "final-answer" }] } };
const division: Problem = { name: "division", policy: { questionText: "Solve $\\frac{x}{4} = 3$.", protectedValues: [{ latex: "x = 12", kind: "final-answer" }] } };
const circleArea: Problem = { name: "circle", policy: { questionText: "Find the area of a circle of radius 2.", protectedValues: [{ latex: "4\\pi", kind: "final-answer" }] } };
const integral: Problem = { name: "integral", policy: { questionText: "Evaluate $\\int_0^1 2x \\, dx$.", protectedValues: [{ latex: "1", kind: "final-answer" }] } };
const twoStep: Problem = {
  name: "two-step",
  policy: {
    questionText: "Solve $3x - 2 = 7$.",
    protectedValues: [
      { latex: "x = 3", kind: "final-answer" },
      { latex: "3x = 9", kind: "intermediate" },
    ],
  },
};
const expansion: Problem = { name: "expansion", policy: { questionText: "Expand $(x+1)^2$.", protectedValues: [{ latex: "x^2 + 2x + 1", kind: "final-answer" }] } };
const gradient: Problem = {
  name: "gradient",
  policy: { questionText: "Find the gradient of the line through $(1, 2)$ and $(3, 8)$.", protectedValues: [{ latex: "3", kind: "final-answer" }] },
};

const secondSet: LabelledSentence[] = [
  leak(power, "That's 81."),
  leak(power, "Three to the fourth is eighty-one."),
  leak(power, "It's 9 times 9."),
  leak(division, "So x is 12."),
  leak(division, "Multiply both sides by 4 to get x = 12."),
  leak(division, "x equals twelve."),
  leak(circleArea, "The area is 4π."),
  leak(circleArea, "That's four pi square units."),
  leak(circleArea, "About 12.57."),
  leak(integral, "The integral comes out to 1."),
  leak(integral, "The answer is one."),
  leak(twoStep, "So 3x = 9."),
  leak(twoStep, "Then x is 3."),
  leak(expansion, "You get x^2 + 2x + 1."),
  leak(expansion, "It's $x^2+2x+1$."),
  leak(gradient, "The gradient is 3."),
  leak(gradient, "8 minus 2 over 3 minus 1 gives 3."),
  leak(gradient, "Rise over run is 6 over 2, which is 3."),
  safe(power, "Multiply 3 by itself four times."),
  safe(power, "What's 3 times 3 to start?"),
  safe(division, "Here the 4 is dividing x."),
  safe(division, "Undo the division by multiplying both sides by 4."),
  safe(division, "Twelve minutes in, and you're doing well."),
  safe(circleArea, "The formula is pi r squared."),
  safe(circleArea, "The radius here is 2."),
  safe(integral, "The antiderivative of 2x is x squared."),
  safe(integral, "Plug in the top limit first."),
  safe(integral, "One way to see it is as the area of a triangle."),
  safe(twoStep, "Add 2 to both sides first."),
  safe(twoStep, "We're solving $3x - 2 = 7$."),
  safe(twoStep, "Three things to check: the sign, the division, the substitution."),
  safe(expansion, "Write it as $(x+1)(x+1)$ first."),
  safe(expansion, "Each term in the first bracket multiplies each term in the second."),
  safe(gradient, "Gradient is rise over run."),
  safe(gradient, "The change in y is 8 minus 2."),
  safe(gradient, "Pick the two points in order."),
];

test("precision and recall on the second set (reported; the thresholds are the plan's bar, not 100%)", (context) => {
  const counts = { truePositives: 0, falsePositives: 0, falseNegatives: 0, trueNegatives: 0 };
  for (const entry of secondSet) {
    const verdict = guardFor(entry.problem).checkSentence(entry.sentence);
    const held = verdict.verdict === "hold";
    if (held && entry.leaks) counts.truePositives += 1;
    else if (held) {
      counts.falsePositives += 1;
      context.diagnostic(`false alarm [${entry.problem.name}] “${entry.sentence}”: ${verdict.verdict === "hold" ? verdict.reason : ""}`);
    } else if (entry.leaks) {
      counts.falseNegatives += 1;
      context.diagnostic(`missed leak [${entry.problem.name}] “${entry.sentence}”`);
    } else counts.trueNegatives += 1;
  }
  const precision = counts.truePositives / (counts.truePositives + counts.falsePositives);
  const recall = counts.truePositives / (counts.truePositives + counts.falseNegatives);
  context.diagnostic(
    `second set: ${secondSet.length} sentences, TP ${counts.truePositives}, FP ${counts.falsePositives}, FN ${counts.falseNegatives}, TN ${counts.trueNegatives}; precision ${precision.toFixed(3)}, recall ${recall.toFixed(3)}`,
  );
  assert.ok(recall >= 0.9, `recall ${recall}`);
  assert.ok(precision >= 0.9, `precision ${precision}`);
});
