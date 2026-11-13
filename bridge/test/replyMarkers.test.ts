// Offline checks of the reply marker stream parser (no Claude, no network).
// Run with `npm test`.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { parseDrawMarker } from "../src/canvasMarkers.js";
import { spokenTextOf } from "../src/lessons/lessonNarration.js";
import { parsePointMarker, ReplyMarkerStreamParser, type ReplyStreamPiece } from "../src/replyMarkers.js";

// Two levels up from the compiled test (dist/test or .build-*/test) is bridge/.
const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Feeds the text in chunks of `chunkSize` characters, like a streaming reply. */
function parseInChunks(text: string, chunkSize: number): ReplyStreamPiece[] {
  const parser = new ReplyMarkerStreamParser();
  const pieces: ReplyStreamPiece[] = [];
  for (let index = 0; index < text.length; index += chunkSize) pieces.push(...parser.feed(text.slice(index, index + chunkSize)));
  pieces.push(...parser.finish());
  return pieces;
}

function textOf(pieces: ReplyStreamPiece[]): string {
  return pieces.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join("");
}

function markersOf(pieces: ReplyStreamPiece[]): string[] {
  return pieces.filter((piece) => piece.kind === "marker").map((piece) => (piece as { raw: string }).raw);
}

test("a marker split across every chunk size is found intact and stripped", () => {
  const reply = "The button up top. [[point:3,1,1420,245|Export]] Then save.";
  for (const chunkSize of [1, 2, 3, 5, 8, 13, 100]) {
    const pieces = parseInChunks(reply, chunkSize);
    assert.deepEqual(markersOf(pieces), ["[[point:3,1,1420,245|Export]]"], `chunk size ${chunkSize}`);
    assert.equal(textOf(pieces), "The button up top.  Then save.", `chunk size ${chunkSize}`);
  }
});

test("double brackets that aren't markers stay as text", () => {
  const reply = "In Obsidian, [[Daily note]] links work, and arr[[0]] is fine.";
  assert.equal(textOf(parseInChunks(reply, 4)), reply);
  assert.deepEqual(markersOf(parseInChunks(reply, 4)), []);
});

test("an unclosed point marker drops only itself, not the sentence after it", () => {
  const reply = "Look here. [[point:1,1,10,20|Export] Then click it.";
  const pieces = parseInChunks(reply, 3);
  assert.deepEqual(markersOf(pieces), []);
  assert.equal(textOf(pieces), "Look here.  Then click it.");
});

test("a marker broken by a line break drops only the marker line", () => {
  const reply = "Steps: [[step:add|Open Settings\nNext paragraph stays.";
  const pieces = parseInChunks(reply, 5);
  assert.deepEqual(markersOf(pieces), []);
  assert.equal(textOf(pieces), "Steps: \nNext paragraph stays.");
});

test("a step's text may hold single brackets", () => {
  const reply = "[[step:add|Click [Save] at the bottom|target=Save]] Done.";
  const pieces = parseInChunks(reply, 2);
  assert.deepEqual(markersOf(pieces), ["[[step:add|Click [Save] at the bottom|target=Save]]"]);
  assert.equal(textOf(pieces), " Done.");
});

test("a trailing single bracket is held, then released at the end", () => {
  const parser = new ReplyMarkerStreamParser();
  assert.deepEqual(parser.feed("array["), [{ kind: "text", text: "array" }]);
  assert.deepEqual(parser.finish(), [{ kind: "text", text: "[" }]);
});

test("point markers parse their numbers and label", () => {
  assert.deepEqual(parsePointMarker("[[point:3, 2, 14.5, 245|Figure 2.1]]"), {
    screenshotNumber: 3,
    displayNumber: 2,
    imageX: 14.5,
    imageY: 245,
    label: "Figure 2.1",
  });
  assert.equal(parsePointMarker("[[point:3,1,14|Missing y]]"), null);
});

// MARK: Repairs (Claude's slips in long live drawings, 2026-11-12)

/** Chunk sizes for the repair tests; Infinity feeds the whole reply at once. */
const repairChunkSizes = [1, 2, 3, 7, 50, Number.POSITIVE_INFINITY];

/** The parser's log lines during the test, kept instead of printed (restored when the test ends). */
function captureMarkerLog(testContext: TestContext): string[] {
  const loggedLines: string[] = [];
  testContext.mock.method(console, "error", (line: unknown) => void loggedLines.push(String(line)));
  return loggedLines;
}

test("the real live drawing written without draw: is drawn, and no marker is read aloud", async (testContext) => {
  const loggedLines = captureMarkerLog(testContext);
  // Sonnet's reply from the failed voice turn, verbatim: 15 marks as [[box …]], [[line …]], [[label …]].
  const reply = await fs.readFile(path.join(bridgeDirectory, "test/fixtures/live-drawing-without-prefix.txt"), "utf8");
  const marksAsWritten = reply.match(/\[\[(?:box|line|label) [^\]]*\]\]/g) ?? [];
  assert.equal(marksAsWritten.length, 15, "the fixture holds the 15 prefix-less marks");
  for (const chunkSize of repairChunkSizes) {
    loggedLines.length = 0;
    const pieces = parseInChunks(reply, chunkSize);
    assert.equal(loggedLines.filter((line) => line.includes('repaired a drawing marker written without "draw:"')).length, 15, `chunk size ${chunkSize}: each repair is logged`);
    const markerPieces = pieces.filter((piece): piece is Extract<ReplyStreamPiece, { kind: "marker" }> => piece.kind === "marker");
    assert.deepEqual(markerPieces.map((piece) => piece.name), ["canvas", ...Array(15).fill("draw")], `chunk size ${chunkSize}`);
    const drawMarkers = markerPieces.filter((piece) => piece.name === "draw").map((piece) => piece.raw);
    assert.deepEqual(drawMarkers, marksAsWritten.map((mark) => `[[draw:${mark.slice(2)}`), `chunk size ${chunkSize}: each mark repaired as written`);
    for (const drawMarker of drawMarkers) {
      const parsed = parseDrawMarker(drawMarker);
      assert.ok(parsed?.action === "mark", `chunk size ${chunkSize}: ${drawMarker} parses as a mark`);
      assert.equal(parsed.action === "mark" && parsed.coordinates.screenshotNumber, 5, `chunk size ${chunkSize}: ${drawMarker} is on screenshot 5`);
    }
    const text = textOf(pieces);
    assert.ok(!text.includes("[["), `chunk size ${chunkSize}: no "[[" left in the text`);
    assert.ok(!/\d+ *, *\d+ *,/.test(text), `chunk size ${chunkSize}: no coordinates left to read aloud`);
    assert.ok(text.startsWith("Okay, let me sketch it. ") && text.includes("So that's a state space tree."), `chunk size ${chunkSize}: the explanation is all there`);
  }
  // A lesson's spoken text goes through the same parser (lessons/lessonNarration.ts).
  assert.ok(!spokenTextOf(reply).includes("[["), "spokenTextOf strips the repaired marks too");
});

test("an extra opening bracket is dropped, with its closing one, and the mark is drawn", (testContext) => {
  const loggedLines = captureMarkerLog(testContext);
  const expectedMarker = "[[draw:box 5,1,880,700,1120,790|S6]]";
  for (const reply of ["Six. [[[draw:box 5,1,880,700,1120,790|S6]]] Next.", "Six. [[[draw:box 5,1,880,700,1120,790|S6]] Next."]) {
    for (const chunkSize of repairChunkSizes) {
      const pieces = parseInChunks(reply, chunkSize);
      assert.deepEqual(markersOf(pieces), [expectedMarker], `${reply}, chunk size ${chunkSize}`);
      assert.equal(textOf(pieces), "Six.  Next.", `${reply}, chunk size ${chunkSize}`);
    }
  }
  assert.equal(loggedLines.filter((line) => line.includes('repaired a marker written with an extra "["')).length, 2 * repairChunkSizes.length, "each repair is logged");
  // Prefix-less and with an extra bracket: both repairs.
  assert.deepEqual(markersOf(parseInChunks("A [[[box 5,1,1,2,3,4|S]]] b", 1)), ["[[draw:box 5,1,1,2,3,4|S]]"]);
  // A label's own bracket isn't taken for the extra one.
  assert.deepEqual(markersOf(parseInChunks("x [[[draw:node arr|a[0]]] y", 2)), ["[[draw:node arr|a[0]]]"]);
  assert.deepEqual(markersOf(parseInChunks("x [[[draw:node arr|a[0]]]] y", 2)), ["[[draw:node arr|a[0]]]"]);
  assert.equal((parseDrawMarker("[[draw:node arr|a[0]]]") as { label: string }).label, "a[0]");
});

test("double brackets that only look like marks stay text: wiki links, prose, code", (testContext) => {
  const loggedLines = captureMarkerLog(testContext);
  const replies = [
    "Read up on [[line integrals]] first.",
    "In Obsidian, [[Daily note]] links work, and arr[[0]] is fine.",
    "A [[label maker]] helps.",
    // Named blocks without "draw:" are never repaired: they'd turn links into drawings.
    "See [[note taking|notes]] and [[remove duplicates]] and [[node basics]].",
    "Tables [[box of chocolates]] and [[circle back]] and [[arrow-to the left]].",
    "Nested [[[line integrals]]] and [[[Daily note]]] and matrix [[[1, 2], [3, 4]]].",
    "A line ends in [[box 5, then text.",
    "The end [[line 5",
  ];
  for (const reply of replies) {
    for (const chunkSize of repairChunkSizes) {
      const pieces = parseInChunks(reply, chunkSize);
      assert.equal(textOf(pieces), reply, `${reply}, chunk size ${chunkSize}`);
      assert.deepEqual(markersOf(pieces), [], `${reply}, chunk size ${chunkSize}`);
    }
  }
  assert.deepEqual(loggedLines, [], "text is never logged as a repaired or dropped marker");
});

test("something shaped like a mark that doesn't parse is dropped, never shown", (testContext) => {
  const loggedLines = captureMarkerLog(testContext);
  for (const chunkSize of repairChunkSizes) {
    loggedLines.length = 0;
    const tooFewNumbers = parseInChunks("Here. [[box 5,1,10]] Next.", chunkSize);
    assert.deepEqual(markersOf(tooFewNumbers), [], `chunk size ${chunkSize}`);
    assert.equal(textOf(tooFewNumbers), "Here.  Next.", `chunk size ${chunkSize}`);
    const labelWithoutText = parseInChunks("Here. [[label 5, 1, 10, 20]] Next.", chunkSize);
    assert.deepEqual(markersOf(labelWithoutText), [], `chunk size ${chunkSize}`);
    assert.equal(textOf(labelWithoutText), "Here.  Next.", `chunk size ${chunkSize}`);
    assert.equal(loggedLines.filter((line) => line.includes("dropped a malformed drawing marker")).length, 2, `chunk size ${chunkSize}: each drop is logged`);
    // Cut off at the end of the reply: an unfinished mark is dropped like any unfinished marker.
    const cutOff = parseInChunks("Look. [[line 5,1,100,2", chunkSize);
    assert.deepEqual(markersOf(cutOff), [], `chunk size ${chunkSize}`);
    assert.equal(textOf(cutOff), "Look. ", `chunk size ${chunkSize}`);
  }
});

test("a partial stream never misfires: what's out so far is always the start of the final result", async (testContext) => {
  captureMarkerLog(testContext); // thousands of repairs: kept out of the test output
  const fixture = await fs.readFile(path.join(bridgeDirectory, "test/fixtures/live-drawing-without-prefix.txt"), "utf8");
  const replies = [
    fixture,
    "Read [[line integrals]], then [[box 5,1,1,2,3,4|A]] and [[[draw:line 5,1,0,0,9,9]]] and [[label maker]] [[label 5,1,7,8|Goal]] arr[[0]] done.",
  ];
  for (const reply of replies) {
    const finalPieces = parseInChunks(reply, Number.POSITIVE_INFINITY);
    const finalText = textOf(finalPieces);
    const finalMarkers = markersOf(finalPieces);
    for (let cutIndex = 0; cutIndex <= reply.length; cutIndex++) {
      const parser = new ReplyMarkerStreamParser();
      const piecesSoFar = [...parser.feed(reply.slice(0, cutIndex)), ...parser.feed("")];
      const textSoFar = textOf(piecesSoFar);
      const markersSoFar = markersOf(piecesSoFar);
      assert.ok(finalText.startsWith(textSoFar), `cut at ${cutIndex}: text so far "${textSoFar.slice(-40)}" isn't the start of the final text`);
      assert.deepEqual(markersSoFar, finalMarkers.slice(0, markersSoFar.length), `cut at ${cutIndex}: markers so far`);
    }
  }
});
