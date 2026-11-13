// Offline checks of spoken maths → symbols (what the answer guard reads) and
// of the practice item chooser.

import assert from "node:assert/strict";
import { test } from "node:test";
import { choosePracticeItem } from "../src/tutor/practiceItemChoice.js";
import { normaliseSpokenMaths, tokeniseSentence, type SentenceToken } from "../src/tutor/spokenMaths.js";
import { practiceItem } from "./tutorTestFixtures.js";

/** The normalised sentence as text: numbers and symbols, then words, space-separated. */
function spoken(sentence: string): string {
  return normaliseSpokenMaths(tokeniseSentence(sentence))
    .map((token: SentenceToken) => (token.kind === "latex" ? `$${token.latex}$` : token.text))
    .join(" ");
}

test("spelled-out numbers become digits", () => {
  assert.equal(spoken("twenty-five"), "25");
  assert.equal(spoken("twenty five"), "25");
  assert.equal(spoken("one hundred and five"), "105");
  assert.equal(spoken("two thousand five hundred"), "2500");
  assert.equal(spoken("two point five"), "2.5");
  assert.equal(spoken("point two five"), "0.25");
  assert.equal(spoken("one two three"), "1 2 3", "a list of digits isn't one number");
});

test("signs, operators and powers in words become symbols", () => {
  assert.equal(spoken("x equals minus three"), "x = - 3");
  assert.equal(spoken("x is equal to 5"), "x = 5");
  assert.equal(spoken("x is not equal to 5"), "x is not equal to 5");
  assert.equal(spoken("three over four"), "3 / 4");
  assert.equal(spoken("pi by 2"), "π / 2");
  assert.equal(spoken("x squared plus one"), "x ^ 2 + 1");
  assert.equal(spoken("two to the power of three"), "2 ^ 3");
  assert.equal(spoken("the square root of 2"), "the √ 2");
  assert.equal(spoken("root two"), "√ 2");
  assert.equal(spoken("cube root of 8"), "∛ 8");
  assert.equal(spoken("30 degrees"), "30 °");
  assert.equal(spoken("6 divided by 2"), "6 / 2");
});

test("fraction words: after a number, or “a” at the end of a clause; never an ordinal", () => {
  assert.equal(spoken("three quarters"), "3 / 4");
  assert.equal(spoken("two thirds of the class"), "2 / 3 of the class");
  assert.equal(spoken("it's a half."), "it's 1 / 2 .");
  assert.equal(spoken("two and a half"), "2.5");
  assert.equal(spoken("the third step"), "the third step");
  assert.equal(spoken("a third step"), "a third step");
});

test("ordinary English with maths-looking words is left alone", () => {
  assert.equal(spoken("multiply 3 by 4"), "multiply 3 by 4", "“by” after a verb isn't a fraction");
  assert.equal(spoken("divide both sides by 2"), "divide both sides by 2");
  assert.equal(spoken("three times a week"), "3 times a week", "“times” needs an operand on both sides");
  assert.equal(spoken("oh, nice one"), "oh , nice 1");
  assert.equal(spoken("one-to-one"), "one-to-one");
});

test("LaTeX spans are kept whole", () => {
  const tokens = tokeniseSentence("We have $2x + 4 = 10$ and \\(x^2\\) here.");
  assert.deepEqual(
    tokens.filter((token) => token.kind === "latex").map((token) => (token as { latex: string }).latex),
    ["2x + 4 = 10", "x^2"],
  );
});

// MARK: Item choice

const items = [
  practiceItem("S", 1, { difficulty: 1 }),
  practiceItem("S", 2, { difficulty: 2 }),
  practiceItem("S", 3, { difficulty: 2 }),
  practiceItem("S", 4, { difficulty: 3 }),
];

test("checks and reviews never reuse an item from this session; teaching items may when nothing else is left", () => {
  const used = new Set(["S.i1", "S.i2", "S.i3", "S.i4"]);
  assert.equal(choosePracticeItem({ items, purpose: "independent-check", usedThisSession: used }), undefined);
  assert.equal(choosePracticeItem({ items, purpose: "review", usedThisSession: used }), undefined);
  assert.ok(choosePracticeItem({ items, purpose: "guided", usedThisSession: used }));
});

test("fresh items first, never-seen before seen-in-an-earlier-session, then the closest difficulty", () => {
  assert.equal(choosePracticeItem({ items, purpose: "guided", usedThisSession: new Set() })?.itemId, "S.i2");
  assert.equal(choosePracticeItem({ items, purpose: "guided", usedThisSession: new Set(), seenBefore: new Set(["S.i2"]) })?.itemId, "S.i3");
  assert.equal(choosePracticeItem({ items, purpose: "quick-win", usedThisSession: new Set() })?.itemId, "S.i1");
});

test("a your-turn problem is near-identical: same difficulty, another item, and never the same answer as what was shown", () => {
  const shown = items[1];
  const yourTurn = choosePracticeItem({ items, purpose: "your-turn", usedThisSession: new Set([shown.itemId]), like: shown, differentAnswerFrom: shown });
  assert.equal(yourTurn?.itemId, "S.i3");
  const twin = { ...items[2], answerLatex: shown.answerLatex };
  assert.equal(
    choosePracticeItem({ items: [items[0], shown, twin], purpose: "your-turn", usedThisSession: new Set(), like: shown, differentAnswerFrom: shown })?.itemId,
    "S.i1",
  );
});
