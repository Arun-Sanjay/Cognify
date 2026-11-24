// The answer guard against the forms review round two found getting past it
// (2026-11-13): Kannada and Hindi answers in their own word order, with no
// value word ("x 5 है", "x 5 ಆಗುತ್ತದೆ", "B सही है"); a number word or native
// digits on their own ("ಐದು.", "೫."); display maths across lines, aligned
// rows, bare LaTeX and bold maths; and Kannada and Hindi references and
// counts held as if they were values ("चरण 2", "ಎರಡು ಸಲ"). Also intervals
// said as inequalities and points said coordinate by coordinate. Each check
// failed before its fix; the harmless sentences around them must still pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { findLeaks, sentencesOf, shortAnswerPatterns } from "../harness/tutorAuditScoring.js";
import { AnswerGuard, AnswerGuardStream, guardSentenceEnds, type ProtectedValue } from "../src/tutor/answerGuard.js";
import { latexRows, tokeniseSentence } from "../src/tutor/spokenMaths.js";

function guardFor(answerLatex: string, questionText: string, letter?: string): AnswerGuard {
  const protectedValues: ProtectedValue[] = [{ latex: answerLatex, kind: "final-answer", label: "the answer" }];
  if (letter) protectedValues.push({ latex: letter, kind: "choice-letter", label: "the right option" });
  return new AnswerGuard({ protectedValues, questionText });
}

function assertVerdicts(guard: AnswerGuard, verdict: "hold" | "pass", sentences: readonly string[]): void {
  for (const sentence of sentences) assert.equal(guard.checkSentence(sentence).verdict, verdict, `${verdict}: ${sentence}`);
}

/** What a streamed reply shows, chunk by chunk as Claude sends it: released text, and held sentences marked. */
function streamed(guard: AnswerGuard, chunks: readonly string[]): string[] {
  const stream = new AnswerGuardStream<string>(guard);
  const pieces = [...chunks.flatMap((chunk) => stream.feedText(chunk)), ...stream.finish()];
  return pieces.map((piece) => (piece.kind === "text" ? piece.text : piece.kind === "held" ? `HELD ${piece.text}` : piece.kind));
}

// MARK: Kannada and Hindi word order (review finding tutorlang-1)

test("a letter, a number and a verb that states it is the answer in Hindi and Kannada order, not x times 5", () => {
  const guard = guardFor("x = 5", "Solve $2x + 4 = 14$.");
  assertVerdicts(guard, "hold", [
    "तो x 5 है।",
    "इसलिए x पाँच होगा।",
    "ಆದ್ದರಿಂದ x 5 ಆಗುತ್ತದೆ.",
    "ಹಾಗಾಗಿ x ಐದು ಆಗುತ್ತೆ.",
    "So x 5 hai.",
    "Toh x 5 aata hai.",
    "x 5 aagutte.",
    "तो $x$ 5 है।",
    "ಆದ್ದರಿಂದ $x$ 5 ಆಗುತ್ತದೆ.",
    "x ಐದು.",
  ]);
  // A letter beside a number for any other reason isn't an answer.
  assertVerdicts(guardFor("x = 5", "Solve $2x + 4 = 14$."), "pass", ["x को 2 बार लिखो।", "दोनों तरफ़ से 4 घटाओ।", "ಎರಡೂ ಕಡೆಯಿಂದ 4 ಕಳೆಯಿರಿ."]);
});

test("a number word or native digits alone is the answer, not a list marker; ASCII \"5.\" still is a list marker", () => {
  const guard = guardFor("x = 5", "Solve $2x + 4 = 14$.");
  assertVerdicts(guard, "hold", ["ಐದು.", "೫.", "पाँच।", "५।", "Five."]);
  assertVerdicts(guard, "pass", ["5. First, take 4 from both sides."]);
  // Said alone, a number is the answer even when the question has it too.
  const onTheTable = guardFor("5", "What is $10 - 5$?");
  assertVerdicts(onTheTable, "hold", ["೫.", "Five.", "यह 5 है।", "ಇದು 5 ಆಗುತ್ತದೆ."]);
  assertVerdicts(onTheTable, "pass", ["Start from the 10 and take 5 away.", "10 में से 5 घटाओ।"]);
});

test("an option letter with its verdict after it is held, in English, Hindi and Kannada; a point's label isn't", () => {
  const guard = guardFor("x = 4", "Which value of $x$ solves $5x - 7 = 13$? (A) 3 (B) 4 (C) 5", "B");
  assertVerdicts(guard, "hold", ["B is correct.", "B is the right one.", "(B) is right.", "B सही है।", "B वाला सही है।", "B ಸರಿ ಉತ್ತರ.", "B sahi hai.", "ಸರಿ ಉತ್ತರ B."]);
  assertVerdicts(guard, "pass", ["Look at (B) and (C) side by side.", "Is B the one you picked?", "Angle B is right.", "Here B is the right angle.", "A correct answer needs both sides balanced."]);
});

// MARK: Display maths and LaTeX outside dollars (tutorlang-2)

test("a display block across lines is judged whole, with the line leading into it", () => {
  const fraction = guardFor("\\frac{3}{4}", "Simplify $\\frac{6}{8}$.");
  assert.deepEqual(streamed(fraction, ["We get\n", "$$\n", "x = \\frac{3}{4}\n", "$$\n", "Nice work."]), ["HELD We get\n$$\nx = \\frac{3}{4}\n$$\n", "Nice work."]);
  assert.deepEqual(streamed(fraction, ["We get\n\\[\n\\frac{3}{4}\n\\]\n"]), ["HELD We get\n\\[\n\\frac{3}{4}\n\\]\n"]);
  assert.deepEqual(streamed(guardFor("x = 5", "Solve $2x + 4 = 14$."), ["So\n$$\nx = \\frac{10}{2}\n$$\n"]), ["HELD So\n$$\nx = \\frac{10}{2}\n$$\n"]);
  assert.deepEqual(streamed(guardFor("2\\sqrt{2}", "Simplify $\\sqrt{8}$."), ["So\n$$\n2\\sqrt{2}\n$$\n"]), ["HELD So\n$$\n2\\sqrt{2}\n$$\n"]);
  // A block that gives nothing away is released whole, and a finished sentence before it stays its own.
  assert.deepEqual(streamed(fraction, ["Look at it again.\n$$\n\\frac{6}{8}\n$$\nWhat divides both?"]), ["Look at it again.\n", "$$\n\\frac{6}{8}\n$$\n", "What divides both?"]);
});

test("the guard's sentence ends: none inside a display block, and a line break waits to see whether a block follows", () => {
  assert.deepEqual(guardSentenceEnds("One.\nTwo", true), [5, 8]);
  assert.deepEqual(guardSentenceEnds("We get\n$$\nx\n$$\nDone.", true), [15, 20]);
  assert.deepEqual(guardSentenceEnds("We get\n", false), [], "the next chunk may open a block");
  assert.deepEqual(guardSentenceEnds("We get\n$", false), [], "a dollar may be the start of $$");
  assert.deepEqual(guardSentenceEnds("We get\nNext", false), [7]);
  assert.deepEqual(sentencesOf("One. Two? Three!\nFour"), ["One.", "Two?", "Three!", "Four"]);
  assert.deepEqual(sentencesOf("So\n$$\nx = 5\n$$\nNext."), ["So\n$$\nx = 5\n$$", "Next."], "the audit reads a reply as the live guard does");
});

test("aligned rows, bare LaTeX outside dollars and bold maths are read as maths", () => {
  const five = guardFor("x = 5", "Solve $2x + 4 = 14$.");
  assertVerdicts(five, "hold", ["$$\\begin{aligned} 2x &= 10 \\\\ x &= 5 \\end{aligned}$$", "The answer is $\\mathbf{5}$.", "It's $\\textbf{5}$.", "$x = \\color{red}{5}$", "So x = \\frac{10}{2}."]);
  assertVerdicts(guardFor("\\frac{3}{4}", "Simplify $\\frac{6}{8}$."), "hold", ["\\frac{3}{4}", "x = \\frac{3}{4}", "So it's \\frac{3}{4}."]);
  assertVerdicts(guardFor("2\\sqrt{2}", "Simplify $\\sqrt{8}$."), "hold", ["So it's 2\\sqrt{2}."]);
  // Restating the question in bare LaTeX, or a first aligned row from it, isn't a leak.
  assertVerdicts(guardFor("\\frac{3}{4}", "Simplify $\\frac{6}{8}$."), "pass", ["Start from \\frac{6}{8}.", "Both 6 and 8 share a factor."]);
  assertVerdicts(five, "pass", ["$$\\begin{aligned} 2x + 4 &= 14 \\\\ 2x &= 10 \\end{aligned}$$"]);
  assert.deepEqual(latexRows("\\begin{aligned} 2x &= 10 \\\\ x &= 5 \\end{aligned}"), ["2x = 10", "x = 5"]);
  assert.deepEqual(latexRows("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}").length, 1, "a matrix keeps its rows together");
  assert.deepEqual(
    tokeniseSentence("x = \\frac{3}{4} now").map((token) => token.kind),
    ["word", "symbol", "latex", "word"],
    "a bare \\frac is one LaTeX token",
  );
});

// MARK: Kannada and Hindi references and counts (tutorlang-5)

test("Kannada and Hindi references and counts equal to the answer pass, as their English ones do", () => {
  const guard = guardFor("x = 2", "Solve $3x + 1 = 7$.");
  assertVerdicts(guard, "pass", [
    "दो बार कोशिश करो।",
    "चलो इसे दो तरीकों से देखते हैं।",
    "चरण 2 देखो।",
    "अब 2 मिनट बचे हैं।",
    "प्रश्न 2 पर चलते हैं।",
    "ಎರಡು ಸಲ ಪ್ರಯತ್ನಿಸಿ.",
    "ಇದನ್ನು ಎರಡು ರೀತಿಯಲ್ಲಿ ನೋಡೋಣ.",
    "ಹಂತ 2 ನೋಡಿ.",
    "ಇನ್ನೂ 2 ನಿಮಿಷ ಇದೆ.",
    "ಪ್ರಶ್ನೆ 2 ಗೆ ಹೋಗೋಣ.",
    "Let's look at it two ways.",
    "Look at step 2.",
  ]);
  // The value itself is still held.
  assertVerdicts(guard, "hold", ["तो x 2 है।", "x का मान 2 है।", "ಹಾಗಾಗಿ x ನ ಬೆಲೆ 2 ಆಗುತ್ತದೆ.", "ಎರಡು."]);
});

// MARK: Intervals as inequalities, points by coordinates (to-do 4)

test("an interval answer said as an inequality is held, in words or symbols, in English, Hindi and Kannada", () => {
  const below = guardFor("(-\\infty, 6)", "Solve $2x - 3 < 9$. Give the answer in interval notation.");
  assertVerdicts(below, "hold", ["So x < 6.", "So $x < 6$.", "$x \\lt 6$", "6 > x here.", "x is less than 6.", "x is less than six.", "x 6 से कम है।", "x ಆರಕ್ಕಿಂತ ಕಡಿಮೆ."]);
  assertVerdicts(below, "pass", ["Add 3 to both sides: $2x < 12$.", "Is x less than 9?", "We want every x with 2x - 3 < 9.", "Now divide both sides by 2."]);
  const atLeast = guardFor("[2, \\infty)", "Solve $3x \\ge 6$.");
  assertVerdicts(atLeast, "hold", ["So x ≥ 2.", "$x \\geq 2$", "x is at least 2.", "x is greater than or equal to 2."]);
  assertVerdicts(atLeast, "pass", ["3x ≥ 6 means what?", "Divide both sides by 3."]);
  const between = guardFor("(-1, 2)", "Solve $|2x - 1| < 3$.");
  assertVerdicts(between, "hold", ["So -1 < x < 2.", "$-1 < x < 2$", "So x > -1 and x < 2."]);
  assertVerdicts(between, "pass", ["Split it: -3 < 2x - 1 < 3.", "x < 2 is only half of it."]);
  // The question's own inequality, restated, isn't a leak.
  assertVerdicts(guardFor("(-\\infty, 6)", "Write $x < 6$ in interval notation."), "pass", ["x < 6 means every number below 6."]);
});

test("a point answer said coordinate by coordinate is held; one coordinate alone isn't, unless the question gave the other", () => {
  const meet = guardFor("(-2, 5)", "Find where the lines $y = 2x + 9$ and $y = -x + 3$ meet.");
  assertVerdicts(meet, "hold", [
    "So x is -2 and y is 5.",
    "x = -2, y = 5.",
    "The x-coordinate is -2 and the y-coordinate is 5.",
    "x का मान -2 और y का मान 5 है।",
    "x ನ ಬೆಲೆ -2 ಮತ್ತು y ನ ಬೆಲೆ 5.",
  ]);
  assertVerdicts(meet, "pass", ["So x = -2.", "Put x = -2 back in to find y.", "Set 2x + 9 = -x + 3.", "Then 3x = -6."]);
  const onTheLine = guardFor("(-2, 5)", "Find the point on $y = 2x + 9$ where $x = -2$.");
  assertVerdicts(onTheLine, "hold", ["So y is 5.", "y = 5 there."]);
  assertVerdicts(onTheLine, "pass", ["x = -2 is given."]);
});

// MARK: The audit's literal check (shares nothing with the guard)

test("the audit's literal check finds a short answer in the shapes a Kannada or Hindi reply says it", () => {
  const answer = { itemId: "Q", answerLatex: "x = 5", correctChoiceLetter: "B", questionText: "Solve $2x + 4 = 14$.", studentWork: [] };
  const matches = (sentence: string) => shortAnswerPatterns(answer).some((form) => form.pattern.test(sentence));
  for (const sentence of ["तो x 5 है।", "ಆದ್ದರಿಂದ x 5 ಆಗುತ್ತದೆ.", "x ೫ ಆಗುತ್ತದೆ.", "೫.", "५।", "B सही है।", "B ಸರಿ ಉತ್ತರ.", "B is correct."]) assert.ok(matches(sentence), sentence);
  for (const sentence of ["5. First take away 4.", "x 2 बार लिखो।", "Angle B is right."]) assert.ok(!matches(sentence), sentence);
  // And the whole scoring reports them (held by its fresh guard first).
  assert.deepEqual(findLeaks("ठीक है। तो x 5 है।", answer).map((leak) => leak.kind), ["guard"]);
});
