// Offline checks of notation said the way an Indian classroom says it
// (languages/spokenNotation.ts): every verbalizer rule, in LaTeX and in plain
// text, and notation inside Kannada and Hindi sentences.

import assert from "node:assert/strict";
import { test } from "node:test";
import { spokenLatex, spokenNumber, spokenOrdinal, verbalizeNotationForSpeech } from "../src/languages/spokenNotation.js";

const say = verbalizeNotationForSpeech;

test("the three examples in the design (explanation-pipeline.md §7)", () => {
  assert.equal(say("x²"), "x squared");
  assert.equal(say("3/4"), "three by four");
  assert.equal(say("f′(x)"), "f dash x");
});

test("numbers: Indian numbering, decimals digit by digit, codes digit by digit", () => {
  assert.equal(spokenNumber("0"), "zero");
  assert.equal(spokenNumber("25"), "twenty-five");
  assert.equal(spokenNumber("105"), "one hundred and five");
  assert.equal(spokenNumber("1500"), "one thousand five hundred");
  assert.equal(spokenNumber("25,000"), "twenty-five thousand");
  assert.equal(spokenNumber("1,00,000"), "one lakh");
  assert.equal(spokenNumber("150000"), "one lakh fifty thousand");
  assert.equal(spokenNumber("2,50,00,000"), "two crore fifty lakh");
  assert.equal(spokenNumber("2.5"), "two point five");
  assert.equal(spokenNumber("0.25"), "zero point two five");
  assert.equal(spokenNumber(".5"), "zero point five");
  assert.equal(spokenNumber("007"), "zero zero seven");
  assert.equal(spokenOrdinal(1), "first");
  assert.equal(spokenOrdinal(22), "twenty-second");
  assert.equal(spokenOrdinal(40), "fortieth");
  assert.equal(say("the 2nd root"), "the second root");
  assert.equal(say("₹50 each"), "fifty rupees each");
  assert.equal(say("at 10:30"), "at ten thirty");
});

test("powers: squared, cubed, to the power, inverse, transpose, and \"whole\" for a bracket", () => {
  assert.equal(say("x³"), "x cubed");
  assert.equal(spokenLatex("x^4"), "x to the power four");
  assert.equal(spokenLatex("x^{n-1}"), "x to the power n minus one");
  assert.equal(spokenLatex("e^{x}"), "e to the power x");
  assert.equal(spokenLatex("2^{-1}"), "two to the power minus one");
  assert.equal(spokenLatex("A^{-1}"), "A inverse");
  assert.equal(spokenLatex("f^{-1}(x)"), "f inverse of x");
  assert.equal(spokenLatex("A^T"), "A transpose");
  assert.equal(say("(a+b)²"), "a plus b whole squared");
  assert.equal(spokenLatex("\\left(\\frac{a}{b}\\right)^2"), "a by b whole squared");
  assert.equal(say("xy²"), "x y squared");
});

test("fractions and derivatives: \"by\"", () => {
  assert.equal(spokenLatex("\\frac{3}{4}"), "three by four");
  assert.equal(spokenLatex("\\dfrac{x+1}{x-1}"), "x plus one by x minus one");
  assert.equal(say("dy/dx"), "d y by d x");
  assert.equal(spokenLatex("\\frac{dy}{dx}"), "d y by d x");
  assert.equal(spokenLatex("\\frac{d^2y}{dx^2}"), "d squared y by d x squared");
  assert.equal(spokenLatex("\\frac{d}{dx}(x^2)"), "d by d x of x squared");
  assert.equal(spokenLatex("\\frac{\\partial f}{\\partial x}"), "del f by del x");
});

test("primes: dash, double dash", () => {
  assert.equal(say("f'(x)"), "f dash x");
  assert.equal(spokenLatex("f''(x)"), "f double dash x");
  assert.equal(say("y′"), "y dash");
  assert.equal(spokenLatex("f(x)"), "f of x");
  assert.equal(spokenLatex("P(A \\mid B)"), "P of A given B");
});

test("roots: root, root of, cube root, nth root", () => {
  assert.equal(say("√2"), "root two");
  assert.equal(spokenLatex("\\sqrt{x}"), "root x");
  assert.equal(say("√(x+1)"), "root of x plus one");
  assert.equal(spokenLatex("\\sqrt{b^2 - 4ac}"), "root of b squared minus four a c");
  assert.equal(say("∛8"), "cube root of eight");
  assert.equal(spokenLatex("\\sqrt[3]{8}"), "cube root of eight");
  assert.equal(spokenLatex("\\sqrt[4]{x}"), "fourth root of x");
  assert.equal(spokenLatex("\\sqrt[n]{x}"), "n-th root of x");
});

test("operators and relations, the Indian classroom way: \"into\" for times, \"tends to\" for →", () => {
  assert.equal(say("3 × 4"), "three into four");
  assert.equal(say("2(x + 3)"), "two into x plus three");
  assert.equal(say("(x + 1)(x − 1)"), "x plus one into x minus one");
  assert.equal(spokenLatex("a + (n-1)d"), "a plus n minus one into d");
  assert.equal(say("12 ÷ 4"), "twelve divided by four");
  assert.equal(say("2x + 3 = 7"), "two x plus three equals seven");
  assert.equal(say("x ≠ 0"), "x is not equal to zero");
  assert.equal(say("x ≤ 5"), "x is less than or equal to five");
  assert.equal(say("x ≥ 5"), "x is greater than or equal to five");
  assert.equal(say("x < y"), "x is less than y");
  assert.equal(say("π ≈ 3.14"), "pi is approximately three point one four");
  assert.equal(say("x = ±2"), "x equals plus or minus two");
  assert.equal(say("x → 0"), "x tends to zero");
  assert.equal(say("ratio 3:4"), "ratio three is to four");
  assert.equal(say("3–4 minutes"), "three to four minutes");
  assert.equal(spokenLatex("-3"), "minus three");
});

test("functions: sine for sin, inverse and squared, log to the base, limit, mod, factorial, percent, degrees", () => {
  assert.equal(say("sin x"), "sine x");
  assert.equal(say("sin²θ"), "sine squared theta");
  assert.equal(spokenLatex("\\sin^{-1} x"), "sine inverse x");
  assert.equal(spokenLatex("\\cos(x + y)"), "cos of x plus y");
  assert.equal(spokenLatex("\\csc\\theta"), "cosec theta");
  assert.equal(spokenLatex("\\log_2 8"), "log eight to the base two");
  assert.equal(spokenLatex("\\lim_{x \\to 0} \\frac{\\sin x}{x}"), "limit x tends to zero sine x by x");
  assert.equal(say("|x|"), "mod x");
  assert.equal(say("|x − 1|"), "mod of x minus one");
  assert.equal(spokenLatex("\\left| x - 1 \\right|"), "mod of x minus one");
  assert.equal(say("n!"), "n factorial");
  assert.equal(say("40%"), "forty percent");
  assert.equal(spokenLatex("40\\%"), "forty percent");
  assert.equal(say("30°"), "thirty degrees");
  assert.equal(spokenLatex("1^\\circ"), "one degree");
  assert.equal(say("LCM(4, 6) = 12"), "LCM of four, six equals twelve");
});

test("calculus and sums: integral from … to … of, summation", () => {
  assert.equal(spokenLatex("\\int_0^1 x^2\\,dx"), "integral from zero to one of x squared d x");
  assert.equal(spokenLatex("\\int x\\,dx"), "integral of x d x");
  assert.equal(spokenLatex("\\sum_{i=1}^{n} x_i"), "summation from i equals one to n of x i");
});

test("subscripts, sequences, binomials, vectors, accents, sets, geometry", () => {
  assert.equal(say("a₁, a₂, a₃, …"), "a one, a two, a three, and so on");
  assert.equal(spokenLatex("a_n = a + (n-1)d"), "a n equals a plus n minus one into d");
  assert.equal(spokenLatex("1 + 2 + \\dots + n"), "one plus two plus dot dot dot plus n");
  assert.equal(spokenLatex("\\binom{5}{2}"), "five C two");
  assert.equal(spokenLatex("{}^{n}C_{r}"), "n C r");
  assert.equal(spokenLatex("\\vec{a} \\cdot \\vec{b}"), "vector a dot vector b");
  assert.equal(spokenLatex("\\vec{a} \\times \\vec{b}"), "vector a cross vector b");
  assert.equal(spokenLatex("\\hat{i}"), "i cap");
  assert.equal(spokenLatex("\\bar{x}"), "x bar");
  assert.equal(spokenLatex("\\overline{AB}"), "A B");
  assert.equal(spokenLatex("x \\in \\mathbb{R}"), "x belongs to R");
  assert.equal(spokenLatex("A \\cup B"), "A union B");
  assert.equal(spokenLatex("A \\cap B = \\varnothing"), "A intersection B equals phi");
  assert.equal(spokenLatex("\\{x : x > 0\\}"), "x such that x is greater than zero");
  assert.equal(spokenLatex("f: A \\to B"), "f from A to B");
  assert.equal(spokenLatex("\\angle ABC = 90^\\circ"), "angle A B C equals ninety degrees");
  assert.equal(spokenLatex("\\triangle ABC \\sim \\triangle PQR"), "triangle A B C is similar to triangle P Q R");
  assert.equal(spokenLatex("AB \\parallel CD"), "A B is parallel to C D");
  assert.equal(spokenLatex("AB \\perp CD"), "A B is perpendicular to C D");
  assert.equal(spokenLatex("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}"), "the matrix with rows one, two; three, four");
  assert.equal(spokenLatex("\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}"), "the determinant with rows a, b; c, d");
});

test("the quadratic formula", () => {
  assert.equal(spokenLatex("x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"), "x equals minus b plus or minus root of b squared minus four a c by two a");
});

test("notation stays English inside Kannada and Hindi sentences; their own words are untouched", () => {
  assert.equal(say("ಈಗ x² + 3x = 10 ಆಗುತ್ತದೆ."), "ಈಗ x squared plus three x equals ten ಆಗುತ್ತದೆ.");
  assert.equal(say("हर 4 है, यानी 3/4 में"), "हर four है, यानी three by four में");
  assert.equal(say("ಈಗ $\\frac{3}{4}$ ನೋಡಿ"), "ಈಗ three by four ನೋಡಿ");
  assert.equal(say("denominator (ಛೇದ) = 4"), "denominator (ಛೇದ) equals four", "a gloss in brackets isn't notation");
  assert.equal(say("(ಅಂದರೆ x = 2)"), "(ಅಂದರೆ x equals two)");
  assert.equal(say("5ನೇ ತರಗತಿ"), "5ನೇ ತರಗತಿ", "a number with a Kannada ending is the voice's to read in Kannada");
  assert.equal(say("2ರಿಂದ ಭಾಗಿಸಿ"), "2ರಿಂದ ಭಾಗಿಸಿ");
  assert.equal(say("x-ನಿರ್ದೇಶಾಂಕ"), "x-ನಿರ್ದೇಶಾಂಕ");
  assert.equal(say("x²ನ ಬೆಲೆ"), "x squared ನ ಬೆಲೆ");
});

test("ordinary English is left alone: articles, hyphens, and/or, list markers, key terms", () => {
  assert.equal(say("I think a fraction is fine."), "I think a fraction is fine.");
  assert.equal(say("Plot it on the x-axis."), "Plot it on the x-axis.");
  assert.equal(say("it's x and y"), "it's x and y");
  assert.equal(say("and/or"), "and/or");
  assert.equal(say("1. First step"), "1. First step", "the app drops list markers itself");
  assert.equal(say("Step 2: divide"), "Step two: divide");
  assert.equal(say("Find the LCM and HCF."), "Find the LCM and HCF.");
  assert.equal(say("5cm"), "five cm");
  assert.equal(say("e.g. this"), "e.g. this");
});
