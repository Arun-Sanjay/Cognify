// The tutor's reply markers (plan §6.4), in the grammar of replyMarkers.ts:
//
//   [[practice:ALG.QUAD.FACTOR.i3]]   put this item's card on screen, here in the reply
//   [[hint:2]]                         the hint level this reply used (0–4)
//
// Like every marker they are stripped from the stream (never shown, spoken
// or saved). The engine chooses the item (Claude never makes one up): the
// turn brief names it, and a practice marker naming any other item is
// refused. A hint marker is Claude's own report of the help it gave, checked
// against the level the ladder allowed; going over is logged and the next
// brief says so (stepMachine.ts "hint-reported").
//
// Wiring (Phase 5 integration, done): replyMarkers.ts's `markerOpenings`
// include `tutorMarkerOpenings` and `ReplyMarkerName` has "practice" | "hint";
// main.ts applies them in a tutor chat (learning/tutorSessions.ts) and drops
// them, logged, anywhere else. Still to do in Swift: the two words in
// MarkerShapedTextSpeechFilter's marker words, so a half-written one is never
// read aloud either.

import { isHintLevel, type HintLevel } from "./tutorTypes.js";

export type TutorMarkerName = "practice" | "hint";

/** Same shape as replyMarkers.ts `MarkerOpening` (name, opening, maximumLength), to be added to its list. */
export const tutorMarkerOpenings: readonly { name: TutorMarkerName; opening: string; maximumLength: number }[] = Object.freeze([
  // An item ID is short; past this, "[[practice:" wasn't a marker after all.
  { name: "practice", opening: "[[practice:", maximumLength: 140 },
  { name: "hint", opening: "[[hint:", maximumLength: 24 },
]);

export type PracticeMarker = { itemId: string };
export type HintMarker = { level: HintLevel };

/** Item IDs as the graph and prep write them: letters, digits, dots, dashes, underscores, slashes, colons. */
const practiceMarkerPattern = /^\[\[practice:\s*([A-Za-z0-9][A-Za-z0-9._/:-]{0,119}?)\s*\]\]$/;
/** "[[hint:2]]"; "[[hint: level 2]]" is tolerated. */
const hintMarkerPattern = /^\[\[hint:\s*(?:level\s*)?(\d)\s*\]\]$/i;

export function parsePracticeMarker(rawMarker: string): PracticeMarker | null {
  const match = practiceMarkerPattern.exec(rawMarker.trim());
  return match ? { itemId: match[1] } : null;
}

export function parseHintMarker(rawMarker: string): HintMarker | null {
  const match = hintMarkerPattern.exec(rawMarker.trim());
  if (!match) return null;
  const level = Number(match[1]);
  return isHintLevel(level) ? { level } : null;
}

export type PracticeMarkerCheck =
  | { accepted: true; itemId: string }
  | { accepted: false; itemId: string; reason: "no-card-expected" | "other-item" };

/**
 * A practice marker is honoured only for the item the engine put up this
 * turn (TutorTurn.cardToShowItemId), or the item already open (Claude may
 * bring its card back). Anything else is an item Claude chose itself.
 */
export function checkPracticeMarker(marker: PracticeMarker, expected: { cardToShowItemId: string | null; openItemId: string | null }): PracticeMarkerCheck {
  if (marker.itemId === expected.cardToShowItemId || marker.itemId === expected.openItemId) return { accepted: true, itemId: marker.itemId };
  if (expected.cardToShowItemId === null && expected.openItemId === null) return { accepted: false, itemId: marker.itemId, reason: "no-card-expected" };
  return { accepted: false, itemId: marker.itemId, reason: "other-item" };
}

export type HintMarkerCheck = { level: HintLevel; allowedLevel: HintLevel | null; overAllowed: boolean };

/** Over the allowed level (or any hint while help is off) is a violation the engine logs. */
export function checkHintMarker(marker: HintMarker, allowedLevel: HintLevel | null): HintMarkerCheck {
  const overAllowed = allowedLevel === null ? marker.level > 0 : marker.level > allowedLevel;
  return { level: marker.level, allowedLevel, overAllowed };
}

/** What one reply's tutor markers said, collected in order. */
export class TutorReplyMarkers {
  readonly practiceItemIds: string[] = [];
  readonly reportedHintLevels: HintLevel[] = [];
  /** Markers that opened like ours but didn't parse (logged; never shown). */
  readonly malformed: string[] = [];

  /** Feeds one complete marker of ours; returns what it was, or null when it didn't parse. */
  add(name: TutorMarkerName, rawMarker: string): PracticeMarker | HintMarker | null {
    if (name === "practice") {
      const marker = parsePracticeMarker(rawMarker);
      if (marker) this.practiceItemIds.push(marker.itemId);
      else this.malformed.push(rawMarker);
      return marker;
    }
    const marker = parseHintMarker(rawMarker);
    if (marker) this.reportedHintLevels.push(marker.level);
    else this.malformed.push(rawMarker);
    return marker;
  }

  /** The most help the reply says it gave (null when it reported none). */
  get highestReportedHint(): HintLevel | null {
    return this.reportedHintLevels.length === 0 ? null : (Math.max(...this.reportedHintLevels) as HintLevel);
  }
}

/**
 * The tutor markers in a finished text, and the text without them: for
 * places that see a whole reply at once (the harness, a saved transcript).
 * The live stream goes through ReplyMarkerStreamParser instead.
 */
export function extractTutorMarkers(text: string): { text: string; markers: { name: TutorMarkerName; raw: string }[] } {
  const markers: { name: TutorMarkerName; raw: string }[] = [];
  const stripped = text.replace(/\[\[(practice|hint):[^\]\n]{0,140}\]\]/g, (raw: string, name: TutorMarkerName) => {
    markers.push({ name, raw });
    return "";
  });
  return { text: stripped, markers };
}
