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

export type PointMarker = {
  screenshotNumber: number;
  displayNumber: number;
  imageX: number;
  imageY: number;
  label: string;
};

/** A marker's kind is the word after "[[". */
export type ReplyMarkerName = "point" | "guide" | "step" | "canvas" | "draw" | "lesson";

export type ReplyStreamPiece =
  | { kind: "text"; text: string }
  /** A complete marker; parse it with parsePointMarker, parseGuideMarker, parseCanvasMarker/parseDrawMarker or parseLessonMarker. */
  | { kind: "marker"; name: ReplyMarkerName; raw: string };

const markerOpenings: Array<{ name: ReplyMarkerName; opening: string; maximumLength: number }> = [
  // A point marker is short; past this, "[[point:" wasn't a marker after all.
  { name: "point", opening: "[[point:", maximumLength: 160 },
  // Guide markers carry a step's text.
  { name: "guide", opening: "[[guide:", maximumLength: 400 },
  { name: "step", opening: "[[step:", maximumLength: 800 },
  // Canvas markers (canvasMarkers.ts): a title, or a label and a few numbers.
  { name: "canvas", opening: "[[canvas:", maximumLength: 300 },
  { name: "draw", opening: "[[draw:", maximumLength: 600 },
  // Lesson markers (Phase 6): a struggle carries a concept and a sentence or two.
  { name: "lesson", opening: "[[lesson:", maximumLength: 600 },
];
const markerClosing = "]]";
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
      const matchedOpening = markerOpenings.find(({ opening }) => candidate.startsWith(opening));
      const couldBecomeMarker = matchedOpening !== undefined || markerOpenings.some(({ opening }) => opening.startsWith(candidate));
      if (!couldBecomeMarker) {
        // "[[" that isn't a marker (code, wiki-style links): plain text.
        emitText("[[");
        this.pendingText = candidate.slice(2);
        continue;
      }

      const closingIndex = candidate.indexOf(markerClosing);
      const maximumLength = matchedOpening?.maximumLength ?? 160;
      // A marker is one line, and a point marker's label can't hold "]", so a
      // line break (or, in a point marker, a lone "]") before the closing
      // means Claude never finished it. Drop just the broken marker and keep
      // the text after it; holding on would swallow the next sentence.
      if (matchedOpening) {
        const brokenMarkerEndIndex = findBrokenMarkerEnd(candidate, matchedOpening.name, closingIndex);
        if (brokenMarkerEndIndex !== null) {
          console.error(`[marker] dropped a broken marker: ${candidate.slice(0, brokenMarkerEndIndex).slice(0, 120)}`);
          this.pendingText = candidate.slice(brokenMarkerEndIndex);
          continue;
        }
      }
      if (closingIndex === -1) {
        if (isEndOfReply || candidate.length > maximumLength) {
          // Never completed: drop an obvious marker attempt (logged), keep anything else as text.
          if (matchedOpening) console.error(`[marker] dropped an unfinished marker: ${candidate.slice(0, 120)}`);
          else emitText(candidate);
          this.pendingText = "";
          break;
        }
        this.pendingText = candidate; // wait for more
        break;
      }
      if (!matchedOpening) {
        // "[[p]]": closed before it could match an opening, so not a marker.
        emitText("[[");
        this.pendingText = candidate.slice(2);
        continue;
      }

      // A label ending in "]" ("a[0]") puts a third bracket before the closing
      // pair: the marker ends at the last "]" of the run, not the first two.
      let markerEndIndex = closingIndex + markerClosing.length;
      while (candidate[markerEndIndex] === "]") markerEndIndex += 1;
      if (markerEndIndex === candidate.length && !isEndOfReply && candidate[markerEndIndex - 1] === "]") {
        this.pendingText = candidate; // the run of "]" may go on in the next delta
        break;
      }
      const rawMarker = candidate.slice(0, markerEndIndex);
      pieces.push({ kind: "marker", name: matchedOpening.name, raw: rawMarker });
      this.pendingText = candidate.slice(rawMarker.length);
    }
    return pieces;
  }
}
