// The answer's LaTeX as it leaves the page (src/mathfield/answerLatex.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { bracedAnswerLatex } from "../../src/mathfield/answerLatex.ts";

test("MathLive's compact single-digit fractions get their braces", () => {
  assert.equal(bracedAnswerLatex("\\frac12"), "\\frac{1}{2}");
  assert.equal(bracedAnswerLatex("x+\\dfrac34-\\tfrac56"), "x+\\dfrac{3}{4}-\\tfrac{5}{6}");
  assert.equal(bracedAnswerLatex("\\binom52"), "\\binom{5}{2}");
});

test("a digit after a compact fraction stays outside it, as TeX reads it", () => {
  assert.equal(bracedAnswerLatex("\\frac123"), "\\frac{1}{2}3");
});

test("compact roots get their braces", () => {
  assert.equal(bracedAnswerLatex("\\sqrt2"), "\\sqrt{2}");
  assert.equal(bracedAnswerLatex("3\\sqrt27"), "3\\sqrt{2}7");
});

test("already-braced LaTeX and everything else is left alone", () => {
  for (const latex of ["\\frac{x^2-1}{x-1}", "\\sqrt[3]{8}", "\\sqrt{x}", "x^2+x_1", "\\frac{1}{2}", "\\frac{12}{5}", "", "\\begin{pmatrix}1 & 2\\\\ 3 & 4\\end{pmatrix}"]) {
    assert.equal(bracedAnswerLatex(latex), latex);
  }
});
