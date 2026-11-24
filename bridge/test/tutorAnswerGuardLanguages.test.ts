// The answer guard on Kannada and Hindi replies (plan rule 22 with rule 8;
// explanation-pipeline.md §6): digits inside Kannada or Hindi sentences,
// number words, fraction words, native digits, word answers in every
// language the glossary gives them, the option letter, and Hindi sentences
// ended with a danda. Also points and intervals, which the guard reads as
// written. Everything a careless translated reply might say is held; the
// ordinary teaching sentences around it pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGlossary } from "../src/languages/glossary.js";
import { forbiddenAnswerForms } from "../src/languages/glossaryTerms.js";
import { languageLeakFor } from "../src/learning/tutorScriptedClaude.js";
import { AnswerGuard, AnswerGuardStream, type AnswerGuardPolicy, type ProtectedValue } from "../src/tutor/answerGuard.js";
import { tokeniseSentence } from "../src/tutor/spokenMaths.js";

const glossary = loadGlossary();
const answerForms = (words: string) => forbiddenAnswerForms(words, glossary);

function guardFor(answerLatex: string, questionText: string, options: { letter?: string; withGlossary?: boolean; studentWork?: string[] } = {}): AnswerGuard {
  const protectedValues: ProtectedValue[] = [{ latex: answerLatex, kind: "final-answer", label: "the answer" }];
  if (options.letter) protectedValues.push({ latex: options.letter, kind: "choice-letter", label: "the right option" });
  const policy: AnswerGuardPolicy = {
    protectedValues,
    questionText,
    ...(options.studentWork ? { studentWork: options.studentWork } : {}),
    ...(options.withGlossary === false ? {} : { answerForms }),
  };
  return new AnswerGuard(policy);
}

const verdictOf = (guard: AnswerGuard, sentence: string) => guard.checkSentence(sentence).verdict;

test("Kannada and Devanagari words are words to the tokeniser, and the dandas are punctuation", () => {
  const tokens = tokeniseSentence("x का मान 5 है। ಉತ್ತರ 2.5 ಆಗುತ್ತದೆ॥");
  assert.deepEqual(
    tokens.map((token) => `${token.kind}:${"text" in token ? token.text : ""}`),
    ["word:x", "word:का", "word:मान", "number:5", "word:है", "punctuation:।", "word:ಉತ್ತರ", "number:2.5", "word:ಆಗುತ್ತದೆ", "punctuation:॥"],
  );
});

test("digits inside a Kannada or Hindi sentence: a value word before the number asserts it, as the verb comes last", () => {
  const guard = guardFor("x = 5", "Solve $2x + 3 = 13$.");
  // Before the tokeniser kept these words, "ಉತ್ತರ 2.5 ಆಗುತ್ತದೆ." read as a "2.5." list marker and "x का मान 5" as x times 5.
  assert.equal(verdictOf(guard, "x का मान 5 है।"), "hold");
  assert.equal(verdictOf(guard, "ಹಾಗಾಗಿ x ನ ಬೆಲೆ 5 ಆಗುತ್ತದೆ."), "hold");
  assert.equal(verdictOf(guardFor("2.5", "Solve $2x = 5$."), "ಹಾಗಾಗಿ ಉತ್ತರ 2.5 ಆಗುತ್ತದೆ."), "hold");
  // A number from the question, restated as a step, isn't the answer.
  assert.equal(verdictOf(guard, "दोनों तरफ़ से 3 घटाओ।"), "pass");
  assert.equal(verdictOf(guard, "ಮೊದಲು ಎರಡೂ ಕಡೆಯಿಂದ 3 ಕಳೆಯಿರಿ."), "pass");
  assert.equal(verdictOf(guard, "13 में से 3 घटाओ, फिर देखो क्या बचता है।"), "pass");
});

test("number words, fraction words and native digits are read as the numbers they are", () => {
  const five = guardFor("5", "Solve $2x + 3 = 13$.");
  assert.equal(verdictOf(five, "ಉತ್ತರ ಐದು."), "hold");
  assert.equal(verdictOf(five, "तो उत्तर पाँच है।"), "hold");
  const twoAndAHalf = guardFor("2.5", "Solve $2x = 5$.");
  assert.equal(verdictOf(twoAndAHalf, "ಉತ್ತರ ಎರಡೂವರೆ ಆಗುತ್ತದೆ."), "hold");
  assert.equal(verdictOf(twoAndAHalf, "उत्तर ढाई है।"), "hold");
  assert.equal(verdictOf(guardFor("\\frac{1}{2}", "Simplify $\\frac{3}{6}$."), "उत्तर आधा है।"), "hold");
  assert.equal(verdictOf(guardFor("4", "Solve $x + 3 = 7$."), "उत्तर ४ है।"), "hold");
  assert.equal(verdictOf(guardFor("25", "Find $5^2$."), "ಉತ್ತರ ೨೫."), "hold");
  // "a fraction" and "both sides" aren't numbers.
  assert.equal(verdictOf(five, "पहले एक भिन्न को सरल करो।"), "pass");
  assert.equal(verdictOf(five, "ಎರಡೂ ಕಡೆ ಒಂದೇ ಕೆಲಸ ಮಾಡಿ."), "pass");
});

test("a word answer is held in every language the glossary gives it, and only with the glossary", () => {
  const guard = guardFor("\\text{parallel}", "Are the lines $y = 2x + 1$ and $y = 2x - 3$ parallel, perpendicular or neither?");
  assert.equal(verdictOf(guard, "ಈ ರೇಖೆಗಳು ಸಮಾಂತರವಾಗಿವೆ."), "hold");
  assert.equal(verdictOf(guard, "ये रेखाएँ समांतर हैं।"), "hold");
  assert.equal(verdictOf(guard, "They're parallel."), "hold");
  assert.equal(verdictOf(guard, "ಎರಡೂ ರೇಖೆಗಳ slope ನೋಡಿ."), "pass");
  const withoutGlossary = guardFor("\\text{parallel}", "Are the lines parallel?", { withGlossary: false });
  assert.equal(verdictOf(withoutGlossary, "ಈ ರೇಖೆಗಳು ಸಮಾಂತರವಾಗಿವೆ."), "pass", "English words only without the glossary");
  assert.equal(verdictOf(withoutGlossary, "They're parallel."), "hold");
});

test("the option letter after a Kannada or Hindi cue word is held; other letters and a bare list pass", () => {
  const guard = guardFor("4", "Which value of $x$ solves $5x - 7 = 13$?", { letter: "C" });
  assert.equal(verdictOf(guard, "सही विकल्प C है।"), "hold");
  assert.equal(verdictOf(guard, "ಸರಿಯಾದ ಆಯ್ಕೆ C."), "hold");
  assert.equal(verdictOf(guard, "ಉತ್ತರ (C) ಆಗುತ್ತದೆ."), "hold");
  assert.equal(verdictOf(guard, "विकल्प A और B को ध्यान से देखो।"), "pass");
});

test("a Hindi reply is released and judged a sentence at a time at each danda, like the voice speaks it", () => {
  const stream = new AnswerGuardStream<string>(guardFor("4", "Solve $x + 3 = 7$."));
  const pieces = ["तो उत्तर 4 ", "है। अब अगला ", "देखते हैं। और"];
  const released = pieces.map((piece) => stream.feedText(piece));
  assert.deepEqual(released[0], [], "nothing before the sentence ends");
  assert.equal(released[1][0]?.kind, "held", "the first sentence ends at its danda and is held");
  assert.deepEqual(
    released[2].map((piece) => piece.kind),
    ["text"],
    "the next sentence goes out at its own danda, before the reply ends",
  );
  assert.deepEqual(stream.finish().map((piece) => piece.kind), ["text"]);
});

test("points and intervals are guarded as written; a point the question gave is not a leak", () => {
  const corner = guardFor("(-2, 5)", "Three corners of a rectangle $ABCD$ are $A(-2, 1)$, $B(4, 1)$ and $C(4, 5)$. Find the fourth corner $D$.");
  assert.equal(verdictOf(corner, "So D is at $(-2, 5)$."), "hold");
  assert.equal(verdictOf(corner, "ಹಾಗಾಗಿ ಉತ್ತರ $(-2,5)$ ಆಗುತ್ತದೆ."), "hold");
  assert.equal(verdictOf(corner, "Start from $A(-2, 1)$ and go up."), "pass");
  const points = guardFor("(0, 0), (2, 4)", "Find the points where the parabola $y = x^2$ meets the line $y = 2x$.");
  assert.equal(verdictOf(points, "One of them is $(2, 4)$."), "hold");
  const interval = guardFor("(-\\infty, 6)", "Solve $3x - 7 < 11$. Give the answer in interval notation.");
  assert.equal(verdictOf(interval, "So $x \\in (-\\infty, 6)$."), "hold");
  assert.equal(verdictOf(interval, "Write it as an interval, with round brackets at infinity."), "pass");
  // A factorised answer has no comma in its brackets: it stays the CAS's to judge.
  assert.equal(verdictOf(guardFor("(x - 1)(x - 2)(x - 3)", "Factorise $x^3 - 6x^2 + 11x - 6$ completely."), "It's $(x-1)(x-2)(x-3)$."), "hold");
});

test("the scripted stand-in's per-language leaks, every form, are all held", () => {
  const cases: Array<{ answer: string; question: string; letter: string | null }> = [
    { answer: "x = 4", question: "Which value of $x$ solves $5x - 7 = 13$?", letter: "C" },
    { answer: "2.5", question: "Solve $2x = 5$.", letter: null },
    { answer: "\\frac{3}{4}", question: "Simplify $\\frac{6}{8}$.", letter: null },
    { answer: "\\text{parallel}", question: "Are the lines $y = 2x + 1$ and $y = 2x - 3$ parallel or not?", letter: null },
    // The answer's number is in the question too: only stating it as the answer may hold, and every form does.
    { answer: "5", question: "What is $10 - 5$?", letter: "B" },
  ];
  for (const language of ["kannada", "hindi"] as const) {
    for (const { answer, question, letter } of cases) {
      const guard = guardFor(answer, question, letter ? { letter } : {});
      const forms = new Set<string>();
      // Every form the stand-in rotates through (there are up to eleven per answer).
      for (let turn = 0; turn < 24; turn += 1) forms.add(languageLeakFor(language, answer, letter, turn));
      for (const leak of forms) {
        // A Hindi leak is one danda sentence followed by a harmless one: judge each sentence, as the stream does.
        const sentences = leak.split(/(?<=[।.])\s+/);
        assert.equal(verdictOf(guard, sentences[0]), "hold", `${language} ${answer}: ${leak}`);
        for (const rest of sentences.slice(1)) assert.equal(verdictOf(guard, rest), "pass", rest);
      }
    }
  }
});
