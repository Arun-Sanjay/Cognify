// Offline checks of sentence splitting with । and ॥ (languages/sentences.ts),
// in mixed scripts, streaming and whole.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sentenceBoundaryPattern, sentenceEndOffsets, splitSentences } from "../src/languages/sentences.js";

test("Hindi ends a sentence with । or ॥; Kannada and English with a full stop", () => {
  assert.deepEqual(splitSentences("यह भिन्न है। अब हर देखो॥ ठीक?"), ["यह भिन्न है।", "अब हर देखो॥", "ठीक?"]);
  assert.deepEqual(splitSentences("ಇದು ಭಿನ್ನರಾಶಿ. ಈಗ ಛೇದ ನೋಡಿ."), ["ಇದು ಭಿನ್ನರಾಶಿ.", "ಈಗ ಛೇದ ನೋಡಿ."]);
});

test("mixed scripts in one reply", () => {
  assert.deepEqual(splitSentences("यह भिन्न है। Next, x = 2.5 here. ಸರಿ, ಈಗ ಛೇದ (denominator) ನೋಡಿ! Done…  OK"), [
    "यह भिन्न है।",
    "Next, x = 2.5 here.",
    "ಸರಿ, ಈಗ ಛೇದ (denominator) ನೋಡಿ!",
    "Done…",
    "OK",
  ]);
});

test("not an end: a decimal point, an abbreviation with no space after its stop, a danda with no space yet", () => {
  assert.deepEqual(splitSentences("x = 2.5 है।"), ["x = 2.5 है।"]);
  assert.deepEqual(splitSentences("ಲ.ಸಾ.ಅ 12 ಆಗಿದೆ."), ["ಲ.ಸಾ.ಅ 12 ಆಗಿದೆ."]);
  assert.deepEqual(splitSentences("पहला।दूसरा"), ["पहला।दूसरा"], "as in the app: a boundary needs whitespace after it");
});

test("closing quotes and brackets stay with their sentence; line breaks end one", () => {
  assert.deepEqual(splitSentences("उसने कहा \"हर 4 है।\" फिर देखो।"), ["उसने कहा \"हर 4 है।\"", "फिर देखो।"]);
  assert.deepEqual(splitSentences("(यह उत्तर है।) अगला"), ["(यह उत्तर है।)", "अगला"]);
  assert.deepEqual(splitSentences("first line\nदूसरी पंक्ति\n\nತೃತೀಯ"), ["first line", "दूसरी पंक्ति", "ತೃತೀಯ"]);
});

test("streaming: only complete sentences are released until the reply ends", () => {
  const text = "उत्तर ढाई है। अब अगला";
  assert.deepEqual(sentenceEndOffsets(text), [text.indexOf("अब")]);
  assert.deepEqual(sentenceEndOffsets(text, true), [text.indexOf("अब"), text.length]);
  assert.deepEqual(sentenceEndOffsets("still going"), []);
  assert.deepEqual(sentenceEndOffsets("done. ", true), [6], "nothing but whitespace after the last end");
  // The slices put back together are the text, so markers keep their offsets.
  const ends = sentenceEndOffsets(text, true);
  assert.equal(ends.map((end, index) => text.slice(index === 0 ? 0 : ends[index - 1], end)).join(""), text);
});

test("the boundary is the app's SpokenSentenceSplitter's, so the guard judges the sentences the voice speaks", (context) => {
  const swiftFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "Cognify", "SpokenReplyTextFilter.swift");
  const swift = fs.existsSync(swiftFile) ? fs.readFileSync(swiftFile, "utf8") : "";
  const swiftPattern = /enum SpokenSentenceSplitter[\s\S]*?NSRegularExpression\(pattern: #"([^"]+(?:"[^#][^"]*)*)"#\)/.exec(swift)?.[1];
  if (!swiftPattern) {
    context.skip("SpokenSentenceSplitter isn't in SpokenReplyTextFilter.swift (yet)");
    return;
  }
  assert.equal(sentenceBoundaryPattern.source, swiftPattern);
});
