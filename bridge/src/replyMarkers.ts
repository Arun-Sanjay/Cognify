// Reply markers: invisible instructions Claude writes inside its reply.
//
//   [[point:…]]   point at a spot on screen (below)
//   [[guide:…]]   start a Quick Step Guide list    (grammar in guideMarkers.ts)
//   [[step:…]]    add, edit or remove a guide step
//   [[canvas:…]]  open, lay out or close a drawing   (grammar in canvasMarkers.ts)
//   [[draw:…]]    add a building block to the drawing
//   [[lesson:…]]  move a playing lesson on: passed, retry, struggle, resume, skip
//                 (grammar in lessons/lessonPlayer.ts; collected per reply and
//                 applied by the lesson player once the reply has ended)
//   [[practice:…]] put the tutor engine's problem card on screen, here in the
//                 reply (tutor sessions only; grammar in tutor/tutorMarkers.ts;
//                 only the item the engine chose is honoured)
//   [[hint:n]]    the hint level this reply used, 0–4 (tutor sessions only;
//                 checked against the level the engine allowed)
//
// The bridge strips every marker from the stream (never shown, spoken or
// saved) and acts on it at its place in the text. Markers replaced tool calls
// because Claude batched parallel tool calls and lost work between them; a
// marker sits inside the one continuous reply and can't be batched.
//
// Point markers: how Claude points while it talks.
//
// Claude writes its normal reply and puts a marker right after each sentence
// that mentions a spot on the user's screen:
//
//   The diagram on the right shows the loop. [[point:3,1,1420,245|Figure 2.1]] Sensors take in…
//                                                    │ │ │    │   └ label shown by the pointer
//                                                    │ │ └────┴ x, y in that display's image pixels
//                                                    │ └ display (1 = the cursor's)
//                                                    └ screenshot number (from this turn)
//
// The bridge strips markers from the stream (they're never shown, spoken or
// saved) and emits a point_at event at the marker's place in the text; the
// app moves the pointer when the voice reaches that place.
//
// Why not a tool: point_at used to be a tool, and Claude often batched several
// calls in parallel with no text between them. Only the first could be used,
// and the sentences meant to go between them were lost. A marker can't be
// batched: it sits inside the one continuous reply. (Clicky, the reference
// app, uses a single [POINT:x,y:label] tag at the end of a reply; markers are
// that idea, allowed after every sentence.)
//
// Repairs: two slips Claude makes in long live drawings are fixed here, so
// the mark is drawn instead of being read aloud (seen 2026-11-12 in Curzor):
//   [[box 5,1,925,230,1075,290|Start]]   → [[draw:box 5,1,925,230,1075,290|Start]]
//   [[[draw:box 5,1,880,700,1120,790|S6]]]  → [[draw:box 5,1,880,700,1120,790|S6]]
// Only screenshot marks (box, circle, line, label, arrow-to) are repaired
// without "draw:", and only when the repaired marker parses. A named block
// without "draw:" ([[node a|A]], [[remove a]], [[note x|y]]) is NOT repaired:
// those look exactly like wiki links. An Obsidian link [[note taking|notes]]
// would become a note on the canvas, and "[[remove duplicates]]" would delete
// something. A mark's shape (a verb, then "5,1,") never occurs in a link.

import { parseDrawMarker } from "./canvasMarkers.js";
import { tutorMarkerOpenings } from "./tutor/tutorMarkers.js";

export type PointMarker = {
  screenshotNumber: number;
  displayNumber: number;
  imageX: number;
  imageY: number;
  label: string;
};

/** A marker's kind is the word after "[[" ("draw" for a repaired [[box …]] mark). */
export type ReplyMarkerName = "point" | "guide" | "step" | "canvas" | "draw" | "lesson" | "practice" | "hint";

export type ReplyStreamPiece =
  | { kind: "text"; text: string }
  /**
   * A complete marker; parse it with parsePointMarker, parseGuideMarker,
   * parseCanvasMarker/parseDrawMarker or parseLessonMarker. A repaired one
   * comes as it should have been written ("[[draw:box …]]").
   */
  | { kind: "marker"; name: ReplyMarkerName; raw: string };

type MarkerOpening = {
  name: ReplyMarkerName;
  opening: string;
  maximumLength: number;
  /** A screenshot mark written without "draw:" ([[box 5,1,…]]): repaired when it parses (see the top of the file). */
  isMarkWithoutDrawPrefix?: true;
};

/** The drawing verbs that take screenshot pixels; the only ones repaired without "draw:". */
const markVerbsRepairedWithoutDrawPrefix = ["box", "circle", "line", "label", "arrow-to"];

const markerOpenings: MarkerOpening[] = [
  // A point marker is short; past this, "[[point:" wasn't a marker after all.
  { name: "point", opening: "[[point:", maximumLength: 160 },
  // Guide markers carry a step's text.
  { name: "guide", opening: "[[guide:", maximumLength: 400 },
  { name: "step", opening: "[[step:", maximumLength: 800 },
  // Canvas markers (canvasMarkers.ts): a title, or a label and a few numbers.
  { name: "canvas", opening: "[[canvas:", maximumLength: 300 },
  { name: "draw", opening: "[[draw:", maximumLength: 900 },
  // Lesson markers (Phase 6): a struggle carries a concept and a sentence or two.
  { name: "lesson", opening: "[[lesson:", maximumLength: 600 },
  // Tutor markers (Phase 5): an item ID, or a hint level.
  ...tutorMarkerOpenings.map(({ name, opening, maximumLength }): MarkerOpening => ({ name, opening, maximumLength })),
  // Screenshot marks without "draw:". On 2026-11-12 Sonnet wrote all 15 marks
  // of a live drawing this way; nothing was drawn and the coordinates were
  // read aloud.
  ...markVerbsRepairedWithoutDrawPrefix.map(
    (verb): MarkerOpening => ({ name: "draw", opening: `[[${verb} `, maximumLength: 600, isMarkWithoutDrawPrefix: true }),
  ),
];
const markerClosing = "]]";

/** What follows "[[box " in a mark: the screenshot number, a comma, the display number, a comma. */
const markShapeAfterVerbPattern = /^ *\d+ *, *\d+ *,/;
/** The start of that shape, not complete yet ("", "5", "5,", "5, 1"): wait for more of the stream. */
const markShapeAfterVerbStartPattern = /^ *(?:\d+ *(?:, *(?:\d+ *)?)?)?$/;

/**
 * Whether text after a prefix-less opening ("[[line ") is a mark: "mark"
 * ("5,1,…"), "text" ("integrals]]", "maker", a wiki link), or "undecided"
 * when the stream hasn't said yet ("5, 1"). Deciding this early keeps a wiki
 * link like [[label maker]] from being held back.
 */
function classifyTextAfterMarkVerb(textAfterVerb: string): "mark" | "text" | "undecided" {
  if (markShapeAfterVerbPattern.test(textAfterVerb)) return "mark";
  return markShapeAfterVerbStartPattern.test(textAfterVerb) ? "undecided" : "text";
}

/**
 * "[[[draw:box …|S6]]]": the "]" that matches an extra "[" goes too. A
 * label's own bracket stays: "[[[draw:node arr|a[0]]]" keeps all three, as
 * "[[draw:node arr|a[0]]]" does (its "[" is unclosed in the body, so it needs
 * a third "]").
 */
function withoutExtraClosingBracket(rawMarker: string): string {
  if (!rawMarker.endsWith("]]]")) return rawMarker;
  const markerBody = rawMarker.replace(/\]+$/, "").slice(2);
  const closingBracketRunLength = rawMarker.length - 2 - markerBody.length;
  const unclosedBracketsInBody = Math.max(0, (markerBody.match(/\[/g) ?? []).length - (markerBody.match(/\]/g) ?? []).length);
  return closingBracketRunLength > markerClosing.length + unclosedBracketsInBody ? rawMarker.slice(0, -1) : rawMarker;
}
const markerPattern = /^\[\[point:\s*(\d+)\s*,\s*(\d+)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\|\s*([^\]]{1,40}?)\s*\]\]$/;

export function parsePointMarker(rawMarker: string): PointMarker | null {
  const match = markerPattern.exec(rawMarker);
  if (!match) return null;
  return {
    screenshotNumber: Number(match[1]),
    displayNumber: Number(match[2]),
    imageX: Number(match[3]),
    imageY: Number(match[4]),
    label: match[5],
  };
}

/**
 * Where a marker that can't be completed ends, or null if it may still be fine.
 * Only looks before `closingIndex` (-1: no closing yet).
 */
function findBrokenMarkerEnd(candidate: string, markerName: ReplyMarkerName, closingIndex: number): number | null {
  const searchEnd = closingIndex === -1 ? candidate.length : closingIndex;
  const lineBreakIndex = candidate.indexOf("\n");
  if (lineBreakIndex !== -1 && lineBreakIndex < searchEnd) return lineBreakIndex;
  if (markerName === "point") {
    const loneBracketIndex = candidate.indexOf("]");
    if (loneBracketIndex !== -1 && loneBracketIndex < searchEnd && loneBracketIndex + 1 < candidate.length && candidate[loneBracketIndex + 1] !== "]") {
      return loneBracketIndex + 1;
    }
  }
  return null;
}

/**
 * "[[draw:step s|2^3 = 8|three 2s]|result]": one of the two closing brackets
 * ended up before a field. Put back at the end, if that makes a marker.
 */
function mendStrayBracket(line: string): string | null {
  const written = line.trimEnd();
  if (!/\](?=\|)/.test(written) || !/[^\]]\]$/.test(written)) return null;
  const mended = `${written.replace(/\](?=\|)/, "")}]`;
  return parseDrawMarker(mended) ? mended : null;
}

/**
 * Splits streamed reply text into text and markers, in order. Text passes
 * through at once; only something that could be the start of a marker is
 * held until it's complete (or clearly isn't one).
 */
export class ReplyMarkerStreamParser {
  private pendingText = "";

  feed(textDelta: string): ReplyStreamPiece[] {
    this.pendingText += textDelta;
    return this.drain(false);
  }

  /** At the end of the reply: whatever is still held back is plain text. */
  finish(): ReplyStreamPiece[] {
    return this.drain(true);
  }

  private drain(isEndOfReply: boolean): ReplyStreamPiece[] {
    const pieces: ReplyStreamPiece[] = [];
    const emitText = (text: string) => {
      if (text.length === 0) return;
      const lastPiece = pieces[pieces.length - 1];
      if (lastPiece?.kind === "text") lastPiece.text += text;
      else pieces.push({ kind: "text", text });
    };

    while (this.pendingText.length > 0) {
      const openingIndex = this.pendingText.indexOf("[[");
      if (openingIndex === -1) {
        // Hold a trailing "[" in case the next delta makes it "[[".
        const holdsBracket = !isEndOfReply && this.pendingText.endsWith("[");
        emitText(holdsBracket ? this.pendingText.slice(0, -1) : this.pendingText);
        this.pendingText = holdsBracket ? "[" : "";
        break;
      }

      emitText(this.pendingText.slice(0, openingIndex));
      const candidate = this.pendingText.slice(openingIndex);
      // "[[[draw:…": one bracket too many (1 of 16 replays of a long live
      // drawing lost a mark this way). The marker is read without it. The
      // extra bracket stays in pendingText while the marker streams in, so
      // it's still known on the next delta.
      const hasExtraOpeningBracket = candidate.startsWith("[[[");
      const markerCandidate = hasExtraOpeningBracket ? candidate.slice(1) : candidate;
      /** Not a marker after all ("[[Daily note]]", "arr[[0]]", "[[line integrals]]"): its brackets are text, read on after them. */
      const releaseOpeningAsText = () => {
        if (hasExtraOpeningBracket) {
          // Only the first "[" is text for sure; the rest is read again ("[[[[draw:…" still finds its marker).
          emitText("[");
          this.pendingText = markerCandidate;
        } else {
          emitText("[[");
          this.pendingText = candidate.slice(2);
        }
      };

      const matchedOpening = markerOpenings.find(({ opening }) => markerCandidate.startsWith(opening));
      const couldBecomeMarker = matchedOpening !== undefined || markerOpenings.some(({ opening }) => opening.startsWith(markerCandidate));
      if (!couldBecomeMarker) {
        // "[[" that isn't a marker (code, wiki-style links): plain text.
        releaseOpeningAsText();
        continue;
      }
      if (matchedOpening?.isMarkWithoutDrawPrefix) {
        // "[[line " could be a mark or prose ("[[line integrals]]"): decide from what follows the verb.
        const shapeVerdict = classifyTextAfterMarkVerb(markerCandidate.slice(matchedOpening.opening.length));
        if (shapeVerdict === "text" || (shapeVerdict === "undecided" && isEndOfReply)) {
          releaseOpeningAsText();
          continue;
        }
        if (shapeVerdict === "undecided") {
          this.pendingText = candidate; // wait for more
          break;
        }
        // A mark attempt: from here on it is read like any marker, and never shown or spoken.
      }

      const closingIndex = markerCandidate.indexOf(markerClosing);
      const maximumLength = matchedOpening?.maximumLength ?? 160;
      // A marker is one line, and a point marker's label can't hold "]", so a
      // line break (or, in a point marker, a lone "]") before the closing
      // means Claude never finished it. Drop just the broken marker and keep
      // the text after it; holding on would swallow the next sentence.
      if (matchedOpening) {
        const brokenMarkerEndIndex = findBrokenMarkerEnd(markerCandidate, matchedOpening.name, closingIndex);
        if (brokenMarkerEndIndex !== null) {
          const mendedMarker = matchedOpening.name === "draw" ? mendStrayBracket(markerCandidate.slice(0, brokenMarkerEndIndex)) : null;
          if (mendedMarker) {
            console.error(`[marker] mended a drawing marker with a stray bracket: ${mendedMarker.slice(0, 120)}`);
            pieces.push({ kind: "marker", name: "draw", raw: mendedMarker });
            this.pendingText = markerCandidate.slice(brokenMarkerEndIndex);
            continue;
          }
          console.error(`[marker] dropped a broken marker: ${markerCandidate.slice(0, brokenMarkerEndIndex).slice(0, 120)}`);
          this.pendingText = markerCandidate.slice(brokenMarkerEndIndex);
          continue;
        }
      }
      if (closingIndex === -1) {
        if (isEndOfReply || markerCandidate.length > maximumLength) {
          // Never completed: drop an obvious marker attempt (logged), keep anything else as text.
          if (matchedOpening) console.error(`[marker] dropped an unfinished marker: ${markerCandidate.slice(0, 120)}`);
          else emitText(candidate);
          this.pendingText = "";
          break;
        }
        this.pendingText = candidate; // wait for more
        break;
      }
      if (!matchedOpening) {
        // "[[p]]": closed before it could match an opening, so not a marker.
        releaseOpeningAsText();
        continue;
      }

      // A label ending in "]" ("a[0]") puts a third bracket before the closing
      // pair: the marker ends at the last "]" of the run, not the first two.
      let markerEndIndex = closingIndex + markerClosing.length;
      while (markerCandidate[markerEndIndex] === "]") markerEndIndex += 1;
      if (markerEndIndex === markerCandidate.length && !isEndOfReply && markerCandidate[markerEndIndex - 1] === "]") {
        this.pendingText = candidate; // the run of "]" may go on in the next delta
        break;
      }
      let rawMarker = markerCandidate.slice(0, markerEndIndex);
      this.pendingText = markerCandidate.slice(markerEndIndex);
      if (hasExtraOpeningBracket) {
        rawMarker = withoutExtraClosingBracket(rawMarker);
        console.error(`[marker] repaired a marker written with an extra "[": ${rawMarker.slice(0, 80)}`);
      }
      if (matchedOpening.isMarkWithoutDrawPrefix) {
        const repairedMarker = `[[draw:${rawMarker.slice(2)}`;
        if (parseDrawMarker(repairedMarker)) {
          console.error(`[marker] repaired a drawing marker written without "draw:": ${rawMarker.slice(0, 80)}`);
          pieces.push({ kind: "marker", name: "draw", raw: repairedMarker });
        } else {
          // It has a mark's shape ("[[box 5,1,10]]"), so it's no prose: dropped, never shown or spoken.
          console.error(`[marker] dropped a malformed drawing marker written without "draw:": ${rawMarker.slice(0, 120)}`);
        }
        continue;
      }
      pieces.push({ kind: "marker", name: matchedOpening.name, raw: rawMarker });
    }
    return pieces;
  }
}
