// The maths keyboard's keys (src/mathfield/answerKeyboardLayout.ts): every
// key is valid LaTeX for MathLive, the rows fill the grid, and the keyboard
// has what the plan asks for (fractions, powers, roots, π, trig, ln/log,
// matrices, ±, ≤ ≥).

import assert from "node:assert/strict";
import { test } from "node:test";
import { convertLatexToMarkup, validateLatex } from "mathlive";
import { allAnswerKeys, answerKeyboardColumnCount, answerKeyboardRows, insertAsStandaloneLatex } from "../../src/mathfield/answerKeyboardLayout.ts";

test("every key either inserts or runs a command, never both", () => {
  for (const key of allAnswerKeys) {
    assert.equal((key.insert === undefined) !== (key.command === undefined), true, key.id);
  }
});

test("key ids are unique, and every key has words for its tooltip and VoiceOver", () => {
  const ids = allAnswerKeys.map((key) => key.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const key of allAnswerKeys) assert.ok(key.title.trim().length > 1, key.id);
});

test("every insert is LaTeX MathLive accepts, with its boxes filled in or empty", () => {
  for (const key of allAnswerKeys.filter((key) => key.insert !== undefined)) {
    const latex = insertAsStandaloneLatex(key.insert);
    assert.doesNotMatch(latex, /#[@0?]/, key.id);
    assert.deepEqual(validateLatex(latex), [], `${key.id}: ${latex}`);
    assert.ok(convertLatexToMarkup(latex).includes("ML__latex"), key.id);
  }
});

test("every drawn label is LaTeX MathLive accepts", () => {
  for (const key of allAnswerKeys.filter((key) => !key.labelIsText)) {
    assert.deepEqual(validateLatex(key.label), [], `${key.id}: ${key.label}`);
  }
});

test("every row fills the keyboard's grid exactly", () => {
  for (const [rowIndex, row] of answerKeyboardRows.entries()) {
    const columns = row.reduce((sum, key) => sum + (key.columnSpan ?? 1), 0);
    assert.equal(columns, answerKeyboardColumnCount, `row ${rowIndex + 1}`);
  }
});

test("the keyboard has what students who don't know LaTeX need", () => {
  const inserts = allAnswerKeys.map((key) => key.insert ?? "").join(" ");
  for (const needed of ["\\frac", "^{", "^2", "\\sqrt{", "\\sqrt[", "\\pi", "\\sin", "\\cos", "\\tan", "\\ln", "\\log", "pmatrix", "vmatrix", "\\pm", "\\le", "\\ge"]) {
    assert.ok(inserts.includes(needed), `missing ${needed}`);
  }
  const commands = allAnswerKeys.map((key) => key.command).filter(Boolean);
  for (const needed of ["addRowAfter", "addColumnAfter", "deleteBackward", "moveToPreviousChar", "moveToNextChar"]) {
    assert.ok(commands.includes(needed), `missing ${needed}`);
  }
});

test("insertAsStandaloneLatex turns every argument mark into an empty box", () => {
  assert.equal(insertAsStandaloneLatex("\\frac{#@}{#?}"), "\\frac{\\placeholder{}}{\\placeholder{}}");
  assert.equal(insertAsStandaloneLatex("\\sqrt{#0}"), "\\sqrt{\\placeholder{}}");
});
