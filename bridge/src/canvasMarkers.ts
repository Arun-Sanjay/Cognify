// The canvas markers Claude writes in its reply (Phase 5: drawing to teach).
// See replyMarkers.ts for how markers are streamed out of the text, and
// canvasLayout.ts for how named building blocks become a clean diagram.
//
// Opening a canvas:
//   [[canvas:new board|DNS resolution]]                 a blank board, default layout (flowchart, left to right)
//   [[canvas:new board flowchart down|How DNS works]]   with a layout: flowchart right|down, sequence,
//                                                       timeline, stack, compare, cycle, tree, free,
//                                                       lesson (figures, in reading order)
//   [[canvas:new screenshot 3|Where the error is]]      annotate screenshot 3 (display 1; "screenshot 3 display 2")
//   [[canvas:new live|The color page]]                  draw over the live screen (needs a screenshot from this turn)
//   [[canvas:open 2]]   [[canvas:layout tree]]   [[canvas:clear]]   [[canvas:close]]
//
// Building blocks (names are Claude's: short, lowercase, unique in the canvas):
//   [[draw:node resolver|Recursive resolver]]           a box (|shape=ellipse|diamond, |under=parent for trees, |color=blue)
//   [[draw:arrow browser>resolver|asks]]                an arrow (label optional); a<>b two-way, a-b a plain line
//   [[draw:note resolver|Caches answers for a while]]   a callout beside an element
//   [[draw:highlight resolver]]                          circle an element
//   [[draw:group servers|DNS servers|root,tld,auth]]    a dashed frame around elements, titled
//   [[draw:column tcp|TCP]]  [[draw:item tcp|Reliable]] a comparison: columns, and items under them
//
// Figures, each a box of its own on the board (canvasFigures.ts draws them),
// and what goes in them, by the figure's name. All in the maths' own terms,
// never in pixels:
//   [[draw:plot f|x^2 - 4x + 3|x=-1..5|y=-2..8]]       a graph; several curves separated by ";"
//   [[draw:curve f|2x - 4|label]]   [[draw:tangent f|x^2 - 4x + 3|3|label]]
//   [[draw:point f|2,-1|vertex|guides]] (|open: a hole)   [[draw:area f|x^2|0..2|label]] (or x^2 ; x: between two)
//   [[draw:geometry g|title]]                           the same without axes
//   [[draw:polygon g|0,0 4,0 4,3|labels=A,B,C|sides=4,3,5]]   [[draw:circle g|0,0|5|label]]
//   [[draw:segment g|0,0 > 4,3|c|dashed]]   [[draw:vector g|0,0 > 3,4|v]]
//   [[draw:angle g|4,0 0,0 4,3|\theta]]   [[draw:text g|2,1|words]]
//   [[draw:triangle t|3,4,5|labels=A,B,C|sides=3,4,c]]  from its side lengths, the right angle marked
//   [[draw:numberline n|-5..5]]   [[draw:interval n|-1 <= x < 3|label]]   [[draw:jump n|2 > 5|+3]]
//   [[draw:fractions r|1/2, 2/3|style=pie]]
//   [[draw:math e|\frac{a}{b}]]
//   [[draw:steps s|title]]   [[draw:step s|2x = 8|subtract 3 from both sides|result]]
//   [[draw:table t|x, y]]   [[draw:row t|1, 4]]
//   [[draw:chart c|Mon=4, Tue=7|style=line]]
//   [[draw:venn v|A, B]]   [[draw:region v|A only|1, 2|shaded]]
//   [[draw:unitcircle u|30]]   [[draw:areamodel m|x, 3|x, 2|x^2, 3x, 2x, 6]]
// Any figure takes |title=…; any part takes |color=….
//
//   [[draw:edit resolver|Your ISP's resolver]]          relabel
//   [[draw:remove cache]]
//
// Over a screenshot or the live screen, coordinates like point markers
// (screenshot, display, then pixels in that display's image):
//   [[draw:circle 3,1,120,80,480,300|Color wheels]]    an ellipse around a region, labelled
//   [[draw:box 3,1,120,80,480,300|Lift]]               a rectangle around a region
//   [[draw:arrow-to 3,1,250,190|This one]]             an arrow pointing at a spot, from a label
//   [[draw:label 3,1,250,190|Gamma]]                   a text label at a spot
//   [[draw:line 3,1,100,400,600,400]]                  a line (underline, connector)
//
// Every element is built up when the voice reaches the sentence before its
// marker (the same timing as pointing), so markers go right after the
// sentence that mentions each thing.

import { parseNumber, parsePoint, parsePoints, parseRange, parseRelation, type PlanePoint } from "./canvasExpressions.js";
import type { FigurePart, FigureSpec, Fraction, IntervalSpan } from "./canvasFigures.js";

export type CanvasLayoutKind = "flowchart" | "sequence" | "timeline" | "stack" | "compare" | "cycle" | "tree" | "lesson" | "free";
export type CanvasDirection = "right" | "down";
export type CanvasNodeShape = "rectangle" | "ellipse" | "diamond";
export type CanvasEdgeStyle = "arrow" | "both" | "line";
export type CanvasColorName = "blue" | "green" | "orange" | "red" | "purple" | "gray";

export const canvasColorNames: CanvasColorName[] = ["blue", "green", "orange", "red", "purple", "gray"];

export type CanvasBackgroundRequest =
  | { kind: "board" }
  | { kind: "screenshot"; screenshotNumber: number; displayNumber: number }
  | { kind: "live" };

/** A region or spot in a screenshot display's image pixels. */
export type ImageCoordinates = {
  screenshotNumber: number;
  displayNumber: number;
  values: number[];
};

export type CanvasMarker =
  | { action: "new"; background: CanvasBackgroundRequest; layout: CanvasLayoutKind | null; direction: CanvasDirection | null; title: string }
  | { action: "open"; canvasNumber: number }
  | { action: "layout"; layout: CanvasLayoutKind; direction: CanvasDirection | null }
  | { action: "clear" }
  | { action: "close" };

export type DrawMarker =
  | { action: "node"; name: string; label: string; shape: CanvasNodeShape | null; parent: string | null; color: CanvasColorName | null }
  /** `occurrence`: a>b~2 names the second message between the same two in a sequence (to carry it on). */
  | { action: "arrow"; from: string; to: string; style: CanvasEdgeStyle; label: string | null; occurrence?: number }
  | { action: "note"; target: string; text: string }
  | { action: "highlight"; target: string }
  | { action: "group"; name: string; title: string; members: string[] }
  | { action: "column"; name: string; title: string }
  | { action: "item"; column: string; text: string }
  /** A figure, with anything that comes drawn in it (a triangle's sides). */
  | { action: "figure"; name: string; figure: FigureSpec; parts: FigurePart[]; color: CanvasColorName | null }
  /** Something in a figure that's already there. */
  | { action: "part"; target: string; part: FigurePart; color: CanvasColorName | null }
  | { action: "edit"; name: string; label: string }
  | { action: "remove"; name: string }
  | { action: "mark"; shape: "circle" | "box" | "arrow-to" | "label" | "line"; coordinates: ImageCoordinates; label: string | null };

const layoutKinds: CanvasLayoutKind[] = ["flowchart", "sequence", "timeline", "stack", "compare", "cycle", "tree", "lesson", "free"];
/** Claude's names: start with a letter or digit (names starting "_" are the bridge's: _n1, _m1…). */
const elementNamePattern = /^[a-z0-9](?:[a-z0-9_\-]{0,30}[a-z0-9_])?$/i;
/**
 * What edit and remove may name: one of Claude's names, one of the bridge's
 * (_n1, _h1, _i1, _m1), the user's (u1), or an arrow (a>b, or a>b~2 for the
 * second message between the same two in a sequence).
 */
const targetNamePattern = /^(?:_?[a-z0-9][a-z0-9_\-]{0,31})(?:>[a-z0-9][a-z0-9_\-]{0,31}(?:~\d+)?)?$/i;

/** "Recursive Resolver!" → nothing; names are what Claude wrote, lowercased. */
function normalizedElementName(rawName: string): string | null {
  const name = rawName.trim().toLowerCase();
  return elementNamePattern.test(name) ? name : null;
}

function normalizedTargetName(rawName: string): string | null {
  const name = rawName.trim().toLowerCase().replace(/\s*(?:->|>)\s*/, ">");
  return targetNamePattern.test(name) ? name : null;
}

function splitMarker(rawMarker: string, expectedName: string): { head: string; fields: string[] } | null {
  if (!rawMarker.startsWith("[[") || !rawMarker.endsWith("]]")) return null;
  const inner = rawMarker.slice(2, -2);
  const colonIndex = inner.indexOf(":");
  if (colonIndex === -1 || inner.slice(0, colonIndex).trim() !== expectedName) return null;
  const parts = inner.slice(colonIndex + 1).split("|").map((part) => part.trim());
  return { head: parts[0] ?? "", fields: parts.slice(1) };
}

/** Options like shape=ellipse come after the text; everything else is text. */
function separateOptions(fields: string[]): { texts: string[]; options: Map<string, string> } {
  const texts: string[] = [];
  const options = new Map<string, string>();
  for (const field of fields) {
    const optionMatch = /^(shape|under|color)\s*=\s*(.+)$/i.exec(field);
    if (optionMatch) options.set(optionMatch[1].toLowerCase(), optionMatch[2].trim().toLowerCase());
    else if (field.length > 0) texts.push(field);
  }
  return { texts, options };
}

function clipText(text: string, maximumLength: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length <= maximumLength ? singleLine : `${singleLine.slice(0, maximumLength - 1).trimEnd()}…`;
}

export function parseCanvasMarker(rawMarker: string): CanvasMarker | null {
  const parts = splitMarker(rawMarker, "canvas");
  if (!parts) return null;
  const words = parts.head.toLowerCase().split(/\s+/).filter(Boolean);
  const verb = words[0];
  const title = clipText(parts.fields.join(" | ") || "Canvas", 80);

  if (verb === "new") {
    const kind = words[1] ?? "board";
    if (kind === "board") {
      const layout = (layoutKinds as string[]).includes(words[2] ?? "") ? (words[2] as CanvasLayoutKind) : null;
      const direction = words[3] === "down" ? "down" : words[3] === "right" ? "right" : null;
      return { action: "new", background: { kind: "board" }, layout, direction, title };
    }
    if (kind === "screenshot") {
      const screenshotNumber = Number(words[2]);
      if (!Number.isInteger(screenshotNumber) || screenshotNumber < 1) return null;
      const displayNumber = words[3] === "display" && Number.isInteger(Number(words[4])) ? Number(words[4]) : 1;
      return { action: "new", background: { kind: "screenshot", screenshotNumber, displayNumber }, layout: "free", direction: null, title };
    }
    if (kind === "live") return { action: "new", background: { kind: "live" }, layout: "free", direction: null, title };
    return null;
  }
  if (verb === "open") {
    const canvasNumber = Number(words[1]);
    return Number.isInteger(canvasNumber) && canvasNumber >= 1 ? { action: "open", canvasNumber } : null;
  }
  if (verb === "layout") {
    const layout = words[1] as CanvasLayoutKind;
    if (!layoutKinds.includes(layout)) return null;
    const direction = words[2] === "down" ? "down" : words[2] === "right" ? "right" : null;
    return { action: "layout", layout, direction };
  }
  if (verb === "clear") return { action: "clear" };
  if (verb === "close") return { action: "close" };
  return null;
}

/** "3,1,120,80" → the screenshot, display and numbers; null when malformed. */
function parseImageCoordinates(text: string, valueCount: number): ImageCoordinates | null {
  const numbers = text.split(",").map((part) => Number(part.trim()));
  if (numbers.length !== valueCount + 2 || numbers.some((value) => !Number.isFinite(value))) return null;
  const [screenshotNumber, displayNumber, ...values] = numbers;
  if (!Number.isInteger(screenshotNumber) || !Number.isInteger(displayNumber) || screenshotNumber < 1 || displayNumber < 1) return null;
  return { screenshotNumber, displayNumber, values };
}

export function parseDrawMarker(rawMarker: string): DrawMarker | null {
  // "|" separates fields, so LaTeX's own bars are spelled out first.
  const parts = splitMarker(rawMarker.replace(/\\(left|right)\|/g, "\\$1\\vert ").replace(/\\\|/g, "\\Vert "), "draw");
  if (!parts) return null;
  const spaceIndex = parts.head.search(/\s/);
  const verb = (spaceIndex === -1 ? parts.head : parts.head.slice(0, spaceIndex)).toLowerCase();
  const argument = spaceIndex === -1 ? "" : parts.head.slice(spaceIndex + 1).trim();
  const figureMarker = parseFigureMarker(verb, argument, parts.fields);
  if (figureMarker !== undefined) return figureMarker;
  const { texts, options } = separateOptions(parts.fields);
  const firstText = texts.length > 0 ? texts.join(" | ") : null;

  switch (verb) {
    case "node": {
      const name = normalizedElementName(argument);
      if (!name) return null;
      const shapeOption = options.get("shape");
      const shape: CanvasNodeShape | null =
        shapeOption === "ellipse" || shapeOption === "circle" ? "ellipse" : shapeOption === "diamond" ? "diamond" : shapeOption ? "rectangle" : null;
      const colorOption = options.get("color") as CanvasColorName | undefined;
      return {
        action: "node",
        name,
        label: clipText(firstText ?? argument, 80),
        shape,
        parent: options.has("under") ? normalizedElementName(options.get("under")!) : null,
        color: colorOption && canvasColorNames.includes(colorOption) ? colorOption : null,
      };
    }
    case "arrow": {
      // a>b, a->b (arrow), a<>b, a<->b (both ways), a-b, a--b (a line). Names
      // never end in "-", so "a->b" is a to b, not a- to b.
      // A repeated message in a sequence can be named a>b~2 (as the canvas note lists it).
      const arrowMatch = /^([a-z0-9](?:[a-z0-9_\-]*[a-z0-9_])?)\s*(<->|<>|->|>|--|-)\s*([a-z0-9](?:[a-z0-9_\-]*[a-z0-9_])?)(?:~(\d{1,3}))?$/i.exec(argument);
      if (!arrowMatch) return null;
      const from = normalizedElementName(arrowMatch[1]);
      const to = normalizedElementName(arrowMatch[3]);
      if (!from || !to) return null;
      const connector = arrowMatch[2];
      const style: CanvasEdgeStyle = connector === "<>" || connector === "<->" ? "both" : connector === "-" || connector === "--" ? "line" : "arrow";
      const occurrence = arrowMatch[4] ? Number(arrowMatch[4]) : undefined;
      return { action: "arrow", from, to, style, label: firstText ? clipText(firstText, 40) : null, ...(occurrence && occurrence >= 2 ? { occurrence } : {}) };
    }
    case "note": {
      const target = normalizedElementName(argument);
      if (!target || !firstText) return null;
      return { action: "note", target, text: clipText(firstText, 140) };
    }
    case "highlight": {
      const target = normalizedElementName(argument);
      return target ? { action: "highlight", target } : null;
    }
    case "group": {
      const name = normalizedElementName(argument);
      if (!name || texts.length < 2) return null;
      const members = texts[texts.length - 1].split(",").map((member) => normalizedElementName(member)).filter((member): member is string => member !== null);
      if (members.length === 0) return null;
      return { action: "group", name, title: clipText(texts.slice(0, -1).join(" | "), 50), members };
    }
    case "column": {
      const name = normalizedElementName(argument);
      return name ? { action: "column", name, title: clipText(firstText ?? argument, 40) } : null;
    }
    case "item": {
      const column = normalizedElementName(argument);
      if (!column || !firstText) return null;
      return { action: "item", column, text: clipText(firstText, 80) };
    }
    case "edit": {
      const name = normalizedTargetName(argument);
      if (!name || !firstText) return null;
      return { action: "edit", name, label: clipText(firstText, 80) };
    }
    case "remove": {
      const name = normalizedTargetName(argument);
      return name ? { action: "remove", name } : null;
    }
    case "circle":
    case "box":
    case "line": {
      const coordinates = parseImageCoordinates(argument, 4);
      if (!coordinates) return null;
      return { action: "mark", shape: verb, coordinates, label: firstText ? clipText(firstText, 50) : null };
    }
    case "arrow-to":
    case "label": {
      const coordinates = parseImageCoordinates(argument, 2);
      if (!coordinates) return null;
      if (verb === "label" && !firstText) return null;
      return { action: "mark", shape: verb, coordinates, label: firstText ? clipText(firstText, 50) : null };
    }
    default:
      return null;
  }
}

// MARK: - Figures

const figureVerbs = new Set(["plot", "geometry", "triangle", "numberline", "fractions", "math", "steps", "table", "chart", "venn", "unitcircle", "areamodel"]);
const partVerbs = new Set(["curve", "point", "segment", "vector", "polygon", "angle", "area", "tangent", "text", "interval", "jump", "step", "row", "region"]);
const flagPattern = /^(?:dashed|guides|result|shaded|open)$/i;

type FigureFields = { texts: string[]; options: Map<string, string>; flags: Set<string> };

function separateFigureFields(fields: string[]): FigureFields {
  const texts: string[] = [];
  const options = new Map<string, string>();
  const flags = new Set<string>();
  for (const field of fields) {
    const option = /^(color|title|style|labels|sides)\s*=\s*(.+)$/is.exec(field);
    // "x=-1..5" is a window; "x = 3" is a line.
    const window = /^([xy])\s*=\s*(.+(?:\.\.|\bto\b).+)$/is.exec(field);
    if (option) options.set(option[1].toLowerCase(), option[2].trim());
    else if (window) options.set(window[1].toLowerCase(), window[2].trim());
    else if (flagPattern.test(field)) flags.add(field.toLowerCase());
    else if (field.length > 0) texts.push(field);
  }
  return { texts, options, flags };
}

/** "a, b, c", or "a; b, c; d" when the entries hold commas. Commas inside brackets or braces don't count. */
function splitList(text: string): string[] {
  const separator = text.includes(";") ? ";" : ",";
  const entries: string[] = [];
  let depth = 0;
  let entry = "";
  for (const character of text) {
    if ("({[".includes(character)) depth += 1;
    else if (")}]".includes(character)) depth -= 1;
    if (character === separator && depth <= 0) {
      entries.push(entry.trim());
      entry = "";
    } else entry += character;
  }
  entries.push(entry.trim());
  return entries;
}

/** null: a figure marker that can't be drawn. undefined: not a figure marker at all. */
function parseFigureMarker(verb: string, argument: string, rawFields: string[]): DrawMarker | null | undefined {
  // "circle" with a name is a figure's; with numbers it's a mark on a screenshot.
  const isFigureCircle = verb === "circle" && normalizedElementName(argument) !== null && rawFields.length >= 2;
  if (!figureVerbs.has(verb) && !partVerbs.has(verb) && !isFigureCircle) return undefined;
  const name = normalizedElementName(argument);
  if (!name) return null;
  const fields = separateFigureFields(rawFields);
  const colorOption = fields.options.get("color")?.toLowerCase() as CanvasColorName | undefined;
  const color = colorOption && canvasColorNames.includes(colorOption) ? colorOption : null;
  if (figureVerbs.has(verb)) {
    const parsed = parseFigure(verb, fields);
    return parsed ? { action: "figure", name, ...parsed, color } : null;
  }
  const part = parsePart(verb, fields);
  return part ? { action: "part", target: name, part, color } : null;
}

function parseFigure(verb: string, { texts, options }: FigureFields): { figure: FigureSpec; parts: FigurePart[] } | null {
  const titleOption = options.get("title");
  const title = titleOption ? clipText(titleOption, 70) : null;
  const only = (figure: FigureSpec) => ({ figure, parts: [] });
  const first = texts[0] ?? "";
  switch (verb) {
    case "plot": {
      const curves = texts.flatMap((text) => text.split(";")).map((text) => text.trim()).filter((text) => text.length > 0);
      if (curves.some((curve) => parseRelation(curve) === null)) return null;
      return only({ kind: "plane", title, hasAxes: true, curves: curves.slice(0, 5), x: parseRange(options.get("x") ?? ""), y: parseRange(options.get("y") ?? "") });
    }
    case "geometry":
      return only({ kind: "plane", title: title ?? (first ? clipText(first, 70) : null), hasAxes: false, curves: [], x: null, y: null });
    case "triangle": {
      const sides = splitList(first).map(parseNumber);
      const [base, right, left] = sides;
      if (sides.length !== 3 || !base || !right || !left || base + right <= left || right + left <= base || left + base <= right || Math.min(base, right, left) <= 0) return null;
      // The first side lies flat; the third corner is above it.
      const x = (base * base + left * left - right * right) / (2 * base);
      const corners: PlanePoint[] = [{ x: 0, y: 0 }, { x: base, y: 0 }, { x, y: Math.sqrt(Math.max(0, left * left - x * x)) }];
      const parts: FigurePart[] = [
        { kind: "polygon", points: corners, labels: splitList(options.get("labels") ?? ""), sides: options.has("sides") ? splitList(options.get("sides")!) : splitList(first) },
      ];
      corners.forEach((vertex, index) => {
        const from = corners[(index + 1) % 3];
        const to = corners[(index + 2) % 3];
        const dot = (from.x - vertex.x) * (to.x - vertex.x) + (from.y - vertex.y) * (to.y - vertex.y);
        if (Math.abs(dot) < 1e-6 * base * base) parts.push({ kind: "angle", from, vertex, to, label: null });
      });
      return { figure: { kind: "plane", title, hasAxes: false, curves: [], x: null, y: null }, parts };
    }
    case "numberline": {
      const range = parseRange(first);
      return range ? only({ kind: "numberline", title, range }) : null;
    }
    case "fractions": {
      const fractions = splitList(first).map((entry): Fraction | null => {
        const match = /^(\d{1,3})\s*\/\s*(\d{1,2})$/.exec(entry) ?? /^\\d?frac\{(\d{1,3})\}\{(\d{1,2})\}$/.exec(entry);
        const [numerator, denominator] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
        return denominator >= 1 && denominator <= 24 && numerator <= denominator * 4 ? { numerator, denominator } : null;
      });
      if (fractions.length === 0 || fractions.length > 6 || fractions.some((fraction) => fraction === null)) return null;
      return only({ kind: "fractions", title, fractions: fractions as Fraction[], style: /^(?:pie|circle)s?$/i.test(options.get("style") ?? "") ? "pie" : "bar" });
    }
    case "math":
      return first ? only({ kind: "maths", title, latex: texts.join(" ") }) : null;
    case "steps":
      return only({ kind: "steps", title: title ?? (first ? clipText(first, 70) : null) });
    case "table": {
      const headers = splitList(first).filter((header) => header.length > 0);
      return headers.length >= 1 && headers.length <= 8 ? only({ kind: "table", title, headers: headers.map((header) => clipText(header, 60)) }) : null;
    }
    case "chart": {
      const entries = splitList(first).map((entry) => {
        const match = /^(.+?)\s*[=:]\s*(-?[\d.]+)\s*%?$/.exec(entry);
        return match && Number.isFinite(Number(match[2])) ? { label: clipText(match[1], 30), value: Number(match[2]) } : null;
      });
      if (entries.length === 0 || entries.length > 12 || entries.some((entry) => entry === null)) return null;
      const style = options.get("style")?.toLowerCase();
      return only({ kind: "chart", title, style: style === "line" ? "line" : style === "pie" ? "pie" : "bars", entries: entries as { label: string; value: number }[] });
    }
    case "venn": {
      const labels = splitList(first).filter((label) => label.length > 0);
      return labels.length === 2 || labels.length === 3 ? only({ kind: "venn", title, labels: labels.map((label) => clipText(label, 30)) }) : null;
    }
    case "unitcircle": {
      const degrees = parseNumber(first.replace(/°|degrees?|\^\\circ/gi, ""));
      return degrees !== null && Math.abs(degrees) <= 360 ? only({ kind: "unitcircle", title, degrees }) : null;
    }
    case "areamodel": {
      const [columns, rows, cells] = [texts[0], texts[1], texts[2]].map((text) => (text ? splitList(text) : []));
      if (columns.length === 0 || rows.length === 0 || columns.length > 4 || rows.length > 4) return null;
      return only({ kind: "areamodel", title, columns, rows, cells });
    }
    default:
      return null;
  }
}

function parsePart(verb: string, { texts, options, flags }: FigureFields): FigurePart | null {
  const label = (index: number) => (texts[index] ? clipText(texts[index], 80) : null);
  const isDashed = flags.has("dashed");
  const first = texts[0];
  if (!first) return null;
  switch (verb) {
    case "curve":
      return parseRelation(first) ? { kind: "curve", expression: first, label: label(1), isDashed } : null;
    case "tangent": {
      const x = parseNumber((texts[1] ?? "").replace(/^\s*x\s*=/, ""));
      return x !== null && parseRelation(first)?.kind === "function" ? { kind: "tangent", expression: first, x, label: label(2) } : null;
    }
    case "area": {
      const [upper, lower] = first.split(";").map((text) => text.trim());
      const range = parseRange(options.get("x") ?? texts[1] ?? "");
      if (!range || parseRelation(upper)?.kind !== "function" || (lower && parseRelation(lower)?.kind !== "function")) return null;
      return { kind: "area", expression: upper, lower: lower || null, range, label: label(options.has("x") ? 1 : 2) };
    }
    case "point": {
      const single = parseNumber(first);
      const at = parsePoint(first) ?? (single === null ? null : { x: single, y: 0 });
      return at ? { kind: "point", at, label: label(1), hasGuides: flags.has("guides"), ...(flags.has("open") ? { isOpen: true } : {}) } : null;
    }
    case "text": {
      const at = parsePoint(first);
      return at && texts[1] ? { kind: "text", at, text: clipText(texts[1], 100) } : null;
    }
    case "segment":
    case "vector": {
      const points = parsePoints(first);
      return points?.length === 2 ? { kind: "segment", from: points[0], to: points[1], label: label(1), isDashed, isVector: verb === "vector" } : null;
    }
    case "polygon": {
      const points = parsePoints(first);
      return points && points.length >= 3 && points.length <= 12
        ? { kind: "polygon", points, labels: splitList(options.get("labels") ?? ""), sides: splitList(options.get("sides") ?? "") }
        : null;
    }
    case "circle": {
      const center = parsePoint(first);
      const radius = parseNumber(texts[1] ?? "");
      return center && radius !== null && radius > 0 ? { kind: "circle", center, radius, label: label(2) } : null;
    }
    case "angle": {
      const points = parsePoints(first);
      return points?.length === 3 ? { kind: "angle", from: points[0], vertex: points[1], to: points[2], label: label(1) } : null;
    }
    case "interval": {
      const spans = parseIntervals(first);
      return spans ? { kind: "interval", spans, label: label(1) } : null;
    }
    case "jump": {
      const ends = first.split(/->|>|→|\bto\b/).map(parseNumber);
      return ends.length === 2 && ends[0] !== null && ends[1] !== null ? { kind: "jump", from: ends[0], to: ends[1], label: label(1) } : null;
    }
    case "step":
      return { kind: "step", latex: first, reason: label(1), isResult: flags.has("result") };
    case "row":
      return { kind: "row", cells: splitList(first).map((cell) => clipText(cell, 80)) };
    case "region":
      return { kind: "region", region: first, text: label(1), isShaded: flags.has("shaded") };
    default:
      return null;
  }
}

/** "-1 <= x < 3", "x > 2", "x < -1 or x > 2", and "[-1, 3)" for those who think in brackets. */
export function parseIntervals(written: string): IntervalSpan[] | null {
  const text = written.replace(/≤|\\leq?/g, "<=").replace(/≥|\\geq?/g, ">=").replace(/∪|\\cup/g, " or ").replace(/−/g, "-");
  const spans = text.split(/\s+or\s+/i).map((piece): IntervalSpan | null => {
    const bracketed = /^\s*([[(])\s*([^,]+),\s*([^\])]+)([\])])\s*$/.exec(piece);
    if (bracketed) {
      const end = (value: string) => (/inf|∞/i.test(value) ? null : parseNumber(value));
      const [from, to] = [end(bracketed[2]), end(bracketed[3])];
      return (from === null && !/inf|∞/i.test(bracketed[2])) || (to === null && !/inf|∞/i.test(bracketed[3])) ? null : { from, to, includesFrom: bracketed[1] === "[", includesTo: bracketed[4] === "]" };
    }
    const between = /^\s*(.+?)\s*(<=|<|>=|>)\s*[a-z]\s*(<=|<|>=|>)\s*(.+?)\s*$/i.exec(piece);
    if (between && between[2][0] === between[3][0]) {
      const [near, far] = [parseNumber(between[1]), parseNumber(between[4])];
      if (near === null || far === null) return null;
      return between[2][0] === "<"
        ? { from: near, to: far, includesFrom: between[2] === "<=", includesTo: between[3] === "<=" }
        : { from: far, to: near, includesFrom: between[3] === ">=", includesTo: between[2] === ">=" };
    }
    const oneSided = /^\s*[a-z]\s*(<=|<|>=|>|=)\s*(.+?)\s*$/i.exec(piece);
    const value = oneSided ? parseNumber(oneSided[2]) : null;
    if (!oneSided || value === null) return null;
    const isIncluded = oneSided[1].includes("=");
    if (oneSided[1] === "=") return { from: value, to: value, includesFrom: true, includesTo: true };
    return oneSided[1][0] === "<" ? { from: null, to: value, includesFrom: false, includesTo: isIncluded } : { from: value, to: null, includesFrom: isIncluded, includesTo: false };
  });
  return spans.every((span): span is IntervalSpan => span !== null && (span.from === null || span.to === null || span.to >= span.from)) ? spans : null;
}
