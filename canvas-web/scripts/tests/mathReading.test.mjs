// A formula's spoken reading (src/mathfield/mathReading.ts): MathLive's
// speech markup taken out, so a screen reader says words.

import assert from "node:assert/strict";
import { test } from "node:test";
import { plainSpeech } from "../../src/mathfield/mathReading.ts";

test("speech-engine marks are taken out of MathLive's reading", () => {
  assert.equal(
    plainSpeech(`the fraction <break time="150ms"/> 'X' squared <break time="150ms"/> minus <break time="150ms"/>1 over <break time="150ms"/> 'X'<break time="150ms"/> minus <break time="150ms"/>1.<break time="150ms"/> End fraction.<break time="150ms"/>`),
    "the fraction X squared minus 1 over X minus 1. End fraction.",
  );
  assert.equal(plainSpeech(`the integral from <break time="200ms"/><emphasis>0</emphasis><break time="200ms"/> to <emphasis>1</emphasis> of 2 'X' 'D' 'X'`), "the integral from 0 to 1 of 2 X D X");
  assert.equal(plainSpeech(`the square root of <break time="200ms"/>36. <break time="200ms"/> End square root the square root of 2 ,`), "the square root of 36. End square root the square root of 2");
});

test("plain words are left alone", () => {
  assert.equal(plainSpeech("half"), "half");
  assert.equal(plainSpeech("  x equals 6  "), "x equals 6");
  assert.equal(plainSpeech(""), "");
});
