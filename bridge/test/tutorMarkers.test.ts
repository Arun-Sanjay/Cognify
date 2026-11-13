// Offline checks of the tutor's reply markers, [[practice:…]] and [[hint:n]],
// and of their fit with the existing marker grammar (replyMarkers.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { ReplyMarkerStreamParser } from "../src/replyMarkers.js";
import {
  checkHintMarker,
  checkPracticeMarker,
  extractTutorMarkers,
  parseHintMarker,
  parsePracticeMarker,
  TutorReplyMarkers,
  tutorMarkerOpenings,
} from "../src/tutor/tutorMarkers.js";

test("practice markers name an item; spacing is tolerated, made-up shapes are not", () => {
  assert.deepEqual(parsePracticeMarker("[[practice:ALG.QUAD.FACTOR.i3]]"), { itemId: "ALG.QUAD.FACTOR.i3" });
  assert.deepEqual(parsePracticeMarker("[[practice: prep/lesson-2/q1 ]]"), { itemId: "prep/lesson-2/q1" });
  assert.equal(parsePracticeMarker("[[practice:]]"), null);
  assert.equal(parsePracticeMarker("[[practice:two words]]"), null);
  assert.equal(parsePracticeMarker("[[practice:ALG.QUAD|label]]"), null);
});

test("hint markers carry a level from 0 to 4", () => {
  assert.deepEqual(parseHintMarker("[[hint:2]]"), { level: 2 });
  assert.deepEqual(parseHintMarker("[[hint: level 4 ]]"), { level: 4 });
  assert.equal(parseHintMarker("[[hint:5]]"), null);
  assert.equal(parseHintMarker("[[hint:two]]"), null);
});

test("a practice card is honoured only for the item the engine put up, or the one already open", () => {
  const expected = { cardToShowItemId: "A.i2", openItemId: "A.i2" };
  assert.deepEqual(checkPracticeMarker({ itemId: "A.i2" }, expected), { accepted: true, itemId: "A.i2" });
  assert.deepEqual(checkPracticeMarker({ itemId: "A.i9" }, expected), { accepted: false, itemId: "A.i9", reason: "other-item" });
  assert.deepEqual(checkPracticeMarker({ itemId: "A.i2" }, { cardToShowItemId: null, openItemId: null }), { accepted: false, itemId: "A.i2", reason: "no-card-expected" });
  assert.equal(checkPracticeMarker({ itemId: "A.i1" }, { cardToShowItemId: null, openItemId: "A.i1" }).accepted, true, "bringing the open card back is fine");
});

test("a hint over the allowed level is flagged; with help off any hint is", () => {
  assert.equal(checkHintMarker({ level: 2 }, 2).overAllowed, false);
  assert.equal(checkHintMarker({ level: 3 }, 2).overAllowed, true);
  assert.equal(checkHintMarker({ level: 0 }, null).overAllowed, false);
  assert.equal(checkHintMarker({ level: 1 }, null).overAllowed, true);
});

test("one reply's markers are collected in order, with the highest hint it reported", () => {
  const markers = new TutorReplyMarkers();
  markers.add("practice", "[[practice:A.i1]]");
  markers.add("hint", "[[hint:1]]");
  markers.add("hint", "[[hint:3]]");
  markers.add("hint", "[[hint:nine]]");
  assert.deepEqual(markers.practiceItemIds, ["A.i1"]);
  assert.deepEqual(markers.reportedHintLevels, [1, 3]);
  assert.equal(markers.highestReportedHint, 3);
  assert.deepEqual(markers.malformed, ["[[hint:nine]]"]);
  assert.equal(new TutorReplyMarkers().highestReportedHint, null);
});

test("a whole reply's tutor markers are found and stripped", () => {
  const { text, markers } = extractTutorMarkers("Try this one. [[practice:A.i2]] Where would you start? [[hint:0]]");
  assert.equal(text, "Try this one.  Where would you start? ");
  assert.deepEqual(markers, [
    { name: "practice", raw: "[[practice:A.i2]]" },
    { name: "hint", raw: "[[hint:0]]" },
  ]);
});

test("the openings follow the marker grammar and don't collide with the existing markers", () => {
  const existingNames = ["point", "guide", "step", "canvas", "draw", "lesson"];
  for (const opening of tutorMarkerOpenings) {
    assert.match(opening.opening, /^\[\[[a-z]+:$/);
    assert.equal(opening.opening, `[[${opening.name}:`);
    assert.ok(!existingNames.includes(opening.name));
    assert.ok(!existingNames.some((name) => opening.opening.startsWith(`[[${name}`) || `[[${name}:`.startsWith(opening.opening)));
  }
});

test("wired into replyMarkers.ts (Phase 5 integration): the stream parser takes them out of the text as markers", () => {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed("Your turn. [[practice:A.i2]] Go. [[hint:0]]"), ...parser.finish()];
  assert.deepEqual(pieces, [
    { kind: "text", text: "Your turn. " },
    { kind: "marker", name: "practice", raw: "[[practice:A.i2]]" },
    { kind: "text", text: " Go. " },
    { kind: "marker", name: "hint", raw: "[[hint:0]]" },
  ]);
});
