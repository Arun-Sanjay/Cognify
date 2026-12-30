// The board's figures: graphs, geometry, number lines, fractions, typeset
// steps, tables, charts, Venn diagrams, a unit circle and area models.
//
// Claude says what's in a figure in the maths' own terms ("plot x^2 − 4x + 3
// from −1 to 5", "a point at 2, −1"); this file works out where everything
// goes. A figure is a box on the board like any other (canvasLayout.ts places
// it, arrows and notes attach to it); here it's drawn inside that box, from
// its top-left corner at 0, 0.
//
// Every element of a figure carries customData.cognifyPartOf, so the page
// moves, scales and erases the figure as one thing. What Claude adds later (a
// point, a curve, a step) has an ID of its own (cognify:_f3, its extra
// pieces _f3/2…), so it can be drawn when the voice gets to it, and removed.

import type { CanvasColorName } from "./canvasMarkers.js";
import {
  formatNumber,
  niceStep,
  parseRelation,
  sampleFunction,
  samplePolar,
  suggestedYRange,
  ticksIn,
  traceImplicit,
  type PlanePoint,
  type PlottedRelation,
  type Range,
} from "./canvasExpressions.js";
import { averageCharacterWidthRatio, boardColors, boardFontFamily, lineHeightRatio, toneColors, toneOrder } from "./canvasStyle.js";
import { latexForLabel, readableLabel, typesetMaths } from "./canvasTypesetting.js";

// MARK: - What Claude can ask for

export type Fraction = { numerator: number; denominator: number };
export type ChartEntry = { label: string; value: number };

export type FigureSpec = { title: string | null } & (
  /** A graph (axes) or a geometry drawing (no axes, one scale both ways). */
  | { kind: "plane"; x: Range | null; y: Range | null; hasAxes: boolean; curves: string[] }
  | { kind: "numberline"; range: Range }
  | { kind: "fractions"; fractions: Fraction[]; style: "bar" | "pie" }
  | { kind: "maths"; latex: string }
  | { kind: "steps" }
  | { kind: "table"; headers: string[] }
  | { kind: "chart"; style: "bars" | "line" | "pie"; entries: ChartEntry[] }
  | { kind: "venn"; labels: string[] }
  | { kind: "unitcircle"; degrees: number }
  | { kind: "areamodel"; rows: string[]; columns: string[]; cells: string[] }
);

export type FigurePart =
  | { kind: "curve"; expression: string; label: string | null; isDashed: boolean }
  | { kind: "point"; at: PlanePoint; label: string | null; hasGuides: boolean; isOpen?: boolean }
  | { kind: "segment"; from: PlanePoint; to: PlanePoint; label: string | null; isDashed: boolean; isVector: boolean }
  | { kind: "polygon"; points: PlanePoint[]; labels: string[]; sides: string[] }
  | { kind: "circle"; center: PlanePoint; radius: number; label: string | null }
  | { kind: "angle"; from: PlanePoint; vertex: PlanePoint; to: PlanePoint; label: string | null }
  | { kind: "area"; expression: string; lower: string | null; range: Range; label: string | null }
  | { kind: "tangent"; expression: string; x: number; label: string | null }
  | { kind: "text"; at: PlanePoint; text: string }
  | { kind: "interval"; spans: IntervalSpan[]; label: string | null }
  | { kind: "jump"; from: number; to: number; label: string | null }
  | { kind: "step"; latex: string; reason: string | null; isResult: boolean }
  | { kind: "row"; cells: string[] }
  | { kind: "region"; region: string; text: string | null; isShaded: boolean };

/** null: it runs on for ever. */
export type IntervalSpan = { from: number | null; to: number | null; includesFrom: boolean; includesTo: boolean };

/** Which parts belong in which figure. */
const partsByFigure: Record<FigureSpec["kind"], readonly FigurePart["kind"][]> = {
  plane: ["curve", "point", "segment", "polygon", "circle", "angle", "area", "tangent", "text"],
  numberline: ["point", "interval", "jump"],
  steps: ["step"],
  table: ["row"],
  venn: ["region"],
  fractions: [],
  maths: [],
  chart: [],
  unitcircle: [],
  areamodel: [],
};

export function figureTakes(figure: FigureSpec, part: FigurePart): boolean {
  return partsByFigure[figure.kind].includes(part.kind);
}

export type NamedPart = { name: string; content: FigurePart; color: CanvasColorName | null };

/** An element with its place inside the figure (see canvasLayout.ts's ElementSkeleton). */
export type FigureElement = Record<string, unknown> & { id: string; type: string; x: number; y: number };
export type BuiltFigure = { width: number; height: number; elements: FigureElement[] };

type Box = { x: number; y: number; width: number; height: number };

// MARK: - Text

/** Broken into lines that fit (an estimate, like the layout's). */
export function wrapText(text: string, fontSize: number, maximumWidth: number): string[] {
  const characterWidth = fontSize * averageCharacterWidthRatio;
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (longer.length * characterWidth > maximumWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = longer;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

type Label =
  | { kind: "maths"; latex: string; width: number; height: number; baseline: number; fontSize: number }
  | { kind: "words"; text: string; width: number; height: number; baseline: number; fontSize: number };

/** A label, typeset when it's maths; its size is known before it's placed. */
function measureLabel(text: string, fontSize: number, maximumWidth = 220): Label {
  const latex = latexForLabel(text);
  const typeset = latex === null ? null : typesetMaths(latex, fontSize * 1.12, boardColors.text);
  if (latex !== null && typeset) return { kind: "maths", latex, width: typeset.width, height: typeset.height, baseline: typeset.baseline, fontSize };
  const lines = wrapText(readableLabel(text), fontSize, maximumWidth);
  return {
    kind: "words",
    text: lines.join("\n"),
    width: Math.max(...lines.map((line) => line.length)) * fontSize * averageCharacterWidthRatio,
    height: lines.length * fontSize * lineHeightRatio,
    baseline: fontSize * 1.02,
    fontSize,
  };
}

// MARK: - Drawing

type StrokeOptions = { color?: string; width?: number; isDashed?: boolean; fill?: string; opacity?: number; draws?: boolean; delay?: number; endArrow?: boolean; startArrow?: boolean; isSmooth?: boolean };

/** Collects a figure's elements, giving each the ID of the part it belongs to. */
class Sketch {
  readonly elements: FigureElement[] = [];
  private ownerId: string;
  private ownerCount = 0;
  private delay = 0;

  constructor(private readonly figureId: string) {
    this.ownerId = figureId;
  }

  /** What's drawn next belongs to this part: its first element carries the part's own ID. */
  beginPart(partId: string): void {
    this.ownerId = partId;
    this.ownerCount = 0;
    this.delay = 0;
  }

  /** What's drawn next comes in a little later (0…1 of the figure's entrance). */
  after(delay: number): this {
    this.delay = delay;
    return this;
  }

  private push(element: Record<string, unknown> & { type: string; x: number; y: number }, draws = false): void {
    this.ownerCount += 1;
    const isOwnersFirst = this.ownerCount === 1 && this.ownerId !== this.figureId;
    this.elements.push({
      ...element,
      id: isOwnersFirst ? this.ownerId : `${this.ownerId}/${this.ownerCount}`,
      customData: {
        cognifyPartOf: this.figureId,
        cognifyOwnerIds: this.ownerId === this.figureId ? [this.figureId] : [this.figureId, this.ownerId],
        ...(draws ? { cognifyDraws: true } : {}),
        ...(this.delay > 0 ? { cognifyDelay: this.delay } : {}),
      },
    });
  }

  path(points: readonly PlanePoint[], options: StrokeOptions = {}): void {
    if (points.length < 2) return;
    const [first] = points;
    const isArrow = options.endArrow || options.startArrow;
    this.push(
      {
        type: isArrow ? "arrow" : "line",
        x: first.x,
        y: first.y,
        points: points.map((point) => [round(point.x - first.x), round(point.y - first.y)]),
        strokeColor: options.color ?? boardColors.text,
        backgroundColor: options.fill ?? "transparent",
        fillStyle: "solid",
        strokeWidth: options.width ?? 1.5,
        strokeStyle: options.isDashed ? "dashed" : "solid",
        roughness: 0,
        // Excalidraw curves smoothly through the points. An arrowhead is sized by the last stretch, so an arc gets few points.
        roundness: options.isSmooth ? { type: 2 } : null,
        opacity: options.opacity ?? 100,
        ...(isArrow ? { endArrowhead: options.endArrow ? "triangle" : null, startArrowhead: options.startArrow ? "triangle" : null } : {}),
      },
      options.draws ?? true,
    );
  }

  rectangle(box: Box, options: StrokeOptions & { isRounded?: boolean } = {}): void {
    this.push({
      type: "rectangle",
      ...box,
      strokeColor: options.color ?? boardColors.hairline,
      backgroundColor: options.fill ?? "transparent",
      fillStyle: "solid",
      strokeWidth: options.width ?? 1,
      strokeStyle: options.isDashed ? "dashed" : "solid",
      roughness: 0,
      roundness: options.isRounded ? { type: 3, value: 10 } : null,
      opacity: options.opacity ?? 100,
    });
  }

  ellipse(center: PlanePoint, radiusX: number, radiusY: number, options: StrokeOptions = {}): void {
    this.push({
      type: "ellipse",
      x: center.x - radiusX,
      y: center.y - radiusY,
      width: radiusX * 2,
      height: radiusY * 2,
      strokeColor: options.color ?? boardColors.text,
      backgroundColor: options.fill ?? "transparent",
      fillStyle: "solid",
      strokeWidth: options.width ?? 1.5,
      strokeStyle: options.isDashed ? "dashed" : "solid",
      roughness: 0,
      opacity: options.opacity ?? 100,
    });
  }

  dot(center: PlanePoint, color: string, isOpen = false): void {
    this.ellipse(center, 5, 5, { color, fill: isOpen ? boardColors.panel : color, width: 2 });
  }

  /** A measured label with its top-left corner at a point. */
  label(label: Label, x: number, y: number, color: string = boardColors.text): void {
    if (label.kind === "maths") {
      const typeset = typesetMaths(label.latex, label.fontSize * 1.12, color);
      if (!typeset) return;
      this.push({ type: "image", x, y, width: typeset.width, height: typeset.height, fileId: typeset.fileId, status: "saved", cognifyImageDataURL: typeset.dataURL, strokeColor: "transparent", backgroundColor: "transparent" });
      return;
    }
    this.push({ type: "text", x, y, text: label.text, fontSize: label.fontSize, fontFamily: boardFontFamily, textAlign: "left", verticalAlign: "top", strokeColor: color, lineHeight: lineHeightRatio });
  }

  /** A label where a LabelPlacer put it. When there was no clear spot, it gets a backing, so it's read over the curve behind it. */
  placedLabel(label: Label, spot: LabelSpot, color: string = boardColors.text): void {
    if (spot.isCrowded) this.rectangle({ x: spot.x - 4, y: spot.y - 2, width: label.width + 8, height: label.height + 4 }, { color: "transparent", fill: boardColors.panel, opacity: 82, isRounded: true });
    this.label(label, spot.x, spot.y, color);
  }

  /** The same, centred on a point. */
  labelCentred(label: Label, x: number, y: number, color: string = boardColors.text): void {
    if (label.kind === "maths") return this.label(label, x - label.width / 2, y - label.height / 2, color);
    // Excalidraw measures the words itself: centred text stays centred however wide they come out.
    this.push({ type: "text", x, y: y - label.height / 2, text: label.text, fontSize: label.fontSize, fontFamily: boardFontFamily, textAlign: "center", verticalAlign: "top", strokeColor: color, lineHeight: lineHeightRatio });
  }
}

const round = (value: number) => Math.round(value * 100) / 100;

function overlapArea(first: Box, second: Box): number {
  return Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x)) * Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y));
}

/** Where a label goes. `leader`: it stands off from its point, and this line joins the two. */
type LabelSpot = { x: number; y: number; isCrowded: boolean; leader?: [PlanePoint, PlanePoint] };

/** How far from a dot's middle its leader starts: just outside the dot. */
const leaderStartsAt = 8;

/** The line from a point to a label standing off from it: from just outside the dot to the nearest edge of the label. */
function leaderTo(anchor: PlanePoint, label: Box): [PlanePoint, PlanePoint] {
  const edge = { x: Math.min(Math.max(anchor.x, label.x - 3), label.x + label.width + 3), y: Math.min(Math.max(anchor.y, label.y), label.y + label.height) };
  const length = Math.hypot(edge.x - anchor.x, edge.y - anchor.y) || 1;
  return [{ x: anchor.x + ((edge.x - anchor.x) * leaderStartsAt) / length, y: anchor.y + ((edge.y - anchor.y) * leaderStartsAt) / length }, edge];
}

/** Finds room for labels: clear of the curves, of each other and of the edge. */
class LabelPlacer {
  private readonly taken: Box[] = [];
  private readonly inkPoints: PlanePoint[] = [];
  /** Where labels went. */
  readonly placed: Box[] = [];

  constructor(private readonly area: Box) {}

  /** Lines a label shouldn't sit on. */
  avoidPath(points: readonly PlanePoint[]): void {
    for (let index = 1; index < points.length; index++) {
      const [first, second] = [points[index - 1], points[index]];
      const count = Math.max(1, Math.ceil(Math.hypot(second.x - first.x, second.y - first.y) / 7));
      for (let step = 0; step <= count; step++) this.inkPoints.push({ x: first.x + ((second.x - first.x) * step) / count, y: first.y + ((second.y - first.y) * step) / count });
    }
  }

  avoidBox(box: Box): void {
    this.taken.push(box);
  }

  /** How much of what's drawn runs through a box. */
  inkIn(box: Box): number {
    return this.inkPoints.filter((point) => point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height).length;
  }

  /** The same, counting labels already there too. */
  crowdingIn(box: Box): number {
    return this.inkIn(box) + this.taken.reduce((sum, other) => sum + overlapArea(box, other), 0);
  }

  /**
   * What a leader from `anchor` would run through: labels and dots already
   * there (not the anchor's own dot, which it starts beside), and how much
   * of what's drawn it would lie along.
   */
  private crossedBy(leader: readonly [PlanePoint, PlanePoint], anchor: PlanePoint): { labels: number; ink: number } {
    const [from, to] = leader;
    const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 3));
    const along = Array.from({ length: count + 1 }, (_, step) => ({ x: from.x + ((to.x - from.x) * step) / count, y: from.y + ((to.y - from.y) * step) / count }));
    const isIn = (point: PlanePoint, box: Box, margin: number) => point.x > box.x - margin && point.x < box.x + box.width + margin && point.y > box.y - margin && point.y < box.y + box.height + margin;
    const labels = this.taken.filter((box) => !isIn(anchor, box, 0) && along.some((point) => isIn(point, box, 2))).length;
    const ink = this.inkPoints.filter((inkPoint) => along.some((point) => Math.abs(point.x - inkPoint.x) < 3 && Math.abs(point.y - inkPoint.y) < 3)).length;
    return { labels, ink };
  }

  /**
   * The best spot beside any of the anchors, the earlier ones preferred.
   * `toward` leans it one way (out of a polygon). `mayStandOff`: where the
   * spots beside it are taken, it can go further out, joined to its point by
   * a line (the spot's `leader`, for the caller to draw). A leader never runs
   * through another label where there's any other way: a line through a
   * letter reads as that letter struck out.
   */
  place(size: { width: number; height: number }, anchors: readonly PlanePoint[], gap: number, toward?: PlanePoint, mayStandOff = false): LabelSpot {
    const diagonal = Math.SQRT1_2;
    const directions: [number, number][] = [[diagonal, -diagonal], [-diagonal, -diagonal], [diagonal, diagonal], [-diagonal, diagonal], [1, 0], [0, -1], [-1, 0], [0, 1]];
    let best: LabelSpot = { x: anchors[0].x + gap, y: anchors[0].y - gap - size.height, isCrowded: false };
    let lowestCost = Number.POSITIVE_INFINITY;
    anchors.forEach((anchor, anchorIndex) => {
      for (const distance of mayStandOff ? [gap, gap * 3, gap * 4.5, gap * 6, gap * 8] : [gap, gap * 2]) {
        directions.forEach(([directionX, directionY], directionIndex) => {
          const spot = {
            x: anchor.x + directionX * distance + (directionX > 0.2 ? 0 : directionX < -0.2 ? -size.width : -size.width / 2),
            y: anchor.y + directionY * distance + (directionY > 0.2 ? 0 : directionY < -0.2 ? -size.height : -size.height / 2),
          };
          const box = { ...spot, ...size };
          const outside = size.width * size.height - overlapArea(box, this.area);
          const padded = { x: box.x - 3, y: box.y - 2, width: box.width + 6, height: box.height + 4 };
          const ink = this.inkIn(padded);
          const covered = this.taken.reduce((sum, other) => sum + overlapArea(padded, other), 0);
          const leaning = toward ? (1 - (directionX * toward.x + directionY * toward.y)) * 40 : 0;
          const leader = mayStandOff && distance > gap ? leaderTo(anchor, box) : undefined;
          const crossed = leader ? this.crossedBy(leader, anchor) : { labels: 0, ink: 0 };
          const cost =
            outside * 4 + ink * 30 + covered * 3 + leaning + anchorIndex * 4 + directionIndex * 0.5 + (distance > gap ? (mayStandOff ? 25 + distance / 4 : 10) : 0) + crossed.labels * 400 + crossed.ink * 6;
          if (cost < lowestCost - 1e-9) {
            lowestCost = cost;
            best = { ...spot, isCrowded: ink > 0, ...(leader ? { leader } : {}) };
          }
        });
      }
    });
    this.taken.push({ ...best, ...size });
    this.placed.push({ ...best, ...size });
    return best;
  }
}

// MARK: - Building

const padding = 22;
const titleSize = 15;

export function buildFigure(figureId: string, figure: FigureSpec, parts: readonly NamedPart[], partIdOf: (name: string) => string): BuiltFigure {
  const sketch = new Sketch(figureId);
  const titleHeight = figure.title ? titleSize * lineHeightRatio + 12 : 0;
  const top = padding + titleHeight;
  const taken = parts.filter((part) => figureTakes(figure, part.content));
  const inside = drawInside(sketch, figure, taken, top, partIdOf);
  const titleWidth = figure.title ? readableLabel(figure.title).length * titleSize * averageCharacterWidthRatio : 0;
  const width = Math.ceil(Math.max(inside.width, titleWidth) + padding * 2);
  const height = Math.ceil(top + inside.height + padding);
  if (figure.title) {
    const titleSketch = new Sketch(`${figureId}/title`);
    titleSketch.label({ ...measureLabel(readableLabel(figure.title), titleSize, 10_000), kind: "words", text: readableLabel(figure.title) } as Label, padding, padding - 3, boardColors.mutedText);
    sketch.elements.unshift(...titleSketch.elements.map((element) => ({ ...element, customData: { cognifyPartOf: figureId, cognifyOwnerIds: [figureId] } })));
  }
  return { width, height, elements: sketch.elements };
}

function drawInside(sketch: Sketch, figure: FigureSpec, parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  switch (figure.kind) {
    case "plane":
      return drawPlane(sketch, figure, parts, top, partIdOf);
    case "numberline":
      return drawNumberLine(sketch, figure.range, parts, top, partIdOf);
    case "fractions":
      return drawFractions(sketch, figure, top);
    case "maths": {
      const label = mathsLabel(figure.latex, 26);
      sketch.label(label, padding, top);
      return label;
    }
    case "steps":
      return drawSteps(sketch, parts, top, partIdOf);
    case "table":
      return drawTable(sketch, figure.headers, parts, top, partIdOf);
    case "chart":
      return figure.style === "pie" ? drawPieChart(sketch, figure.entries, top) : drawChart(sketch, figure, top);
    case "venn":
      return drawVenn(sketch, figure.labels, parts, top, partIdOf);
    case "unitcircle":
      return drawUnitCircle(sketch, figure.degrees, top);
    case "areamodel":
      return drawAreaModel(sketch, figure, top);
  }
}

/** LaTeX when MathJax can read it, the closest readable words when it can't. */
function mathsLabel(latex: string, fontSize: number): Label {
  const source = latex.trim().replace(/^\$+|\$+$/g, "");
  const typeset = typesetMaths(source, fontSize * 1.12, boardColors.text);
  return typeset ? { kind: "maths", latex: source, width: typeset.width, height: typeset.height, baseline: typeset.baseline, fontSize } : measureLabelAsWords(source, fontSize);
}

function measureLabelAsWords(text: string, fontSize: number): Label {
  const words = readableLabel(`$${text}$`);
  return { kind: "words", text: words, width: words.length * fontSize * averageCharacterWidthRatio, height: fontSize * lineHeightRatio, baseline: fontSize, fontSize };
}

// MARK: Graphs and geometry

/** Every point a part names, so a drawing with no given window shows all of it. */
function pointsNamedBy(part: FigurePart): PlanePoint[] {
  switch (part.kind) {
    case "point":
    case "text":
      return [part.at];
    case "segment":
      return [part.from, part.to];
    case "polygon":
      return part.points;
    case "circle":
      return [
        { x: part.center.x - part.radius, y: part.center.y - part.radius },
        { x: part.center.x + part.radius, y: part.center.y + part.radius },
      ];
    case "angle":
      return [part.vertex];
    default:
      return [];
  }
}

function drawPlane(sketch: Sketch, figure: Extract<FigureSpec, { kind: "plane" }>, parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  const named = parts.flatMap((part) => pointsNamedBy(part.content));
  const expressions = [...figure.curves, ...parts.flatMap((part) => (part.content.kind === "curve" ? [part.content.expression] : []))];
  const relations = expressions.map(parseRelation);
  const functions = relations.flatMap((relation) => (relation?.kind === "function" ? [relation.evaluate] : []));
  const spans = parts.flatMap((part) => (part.content.kind === "area" ? [part.content.range.minimum, part.content.range.maximum] : part.content.kind === "tangent" ? [part.content.x] : []));

  let xRange = figure.x;
  let yRange = figure.y;
  // Closed curves on their own say how big their window is.
  const reaches = !figure.x && !figure.y && functions.length === 0 ? relations.map(reachOf) : [];
  const closed = reaches.length > 0 && reaches.every((reach) => reach !== null) ? reaches.flatMap((reach) => reach!) : null;
  if (!xRange) {
    const values = [...named.map((point) => point.x), ...spans, ...(closed ?? []).map((point) => point.x)];
    xRange = figure.hasAxes ? padded([...values, 0, ...(expressions.length > 0 && !closed ? [-5, 5] : [])]) : padded(values, 0.03);
  }
  if (!yRange) {
    if (closed) yRange = padded([...named.map((point) => point.y), ...closed.map((point) => point.y), 0]);
    else if (functions.length > 0) yRange = suggestedYRange(functions, xRange, named.map((point) => point.y));
    else if (named.length > 0) yRange = figure.hasAxes ? padded([...named.map((point) => point.y), 0]) : padded(named.map((point) => point.y), 0.03);
    else yRange = { ...xRange };
  }
  // Something named outside the window Claude gave widens it: a point nobody can see explains nothing.
  const widened = (range: Range, values: number[]): Range => {
    const outside = values.filter((value) => value < range.minimum || value > range.maximum);
    return outside.length === 0 ? range : padded([range.minimum, range.maximum, ...outside], 0.06);
  };
  xRange = widened(xRange, [...named.map((point) => point.x), ...spans]);
  yRange = widened(yRange, named.map((point) => point.y));
  // Geometry keeps one scale both ways (a square is square), and so do curves in both letters (a circle is round).
  const keepsShape = !figure.hasAxes || (figure.y === null && relations.some((relation) => relation?.kind === "implicit" || relation?.kind === "polar")) || parts.some((part) => part.content.kind === "circle" || part.content.kind === "angle");
  let width = figure.hasAxes ? 470 : 400;
  let height = figure.hasAxes ? 330 : 310;
  if (keepsShape) {
    const scale = Math.min(width / (xRange.maximum - xRange.minimum), (figure.hasAxes ? 380 : height) / (yRange.maximum - yRange.minimum));
    width = Math.max(180, scale * (xRange.maximum - xRange.minimum));
    height = Math.max(110, scale * (yRange.maximum - yRange.minimum));
  }
  const area: Box = { x: padding, y: top, width, height };
  const toX = (x: number) => area.x + ((x - xRange.minimum) / (xRange.maximum - xRange.minimum)) * width;
  const toY = (y: number) => area.y + height - ((y - yRange.minimum) / (yRange.maximum - yRange.minimum)) * height;
  const toBoard = (point: PlanePoint): PlanePoint => ({ x: toX(point.x), y: toY(point.y) });
  // A geometry drawing has no frame: its labels go outside it, and the figure grows to hold them.
  const placer = new LabelPlacer(figure.hasAxes ? area : { x: area.x - 160, y: area.y - 60, width: area.width + 320, height: area.height + 120 });

  // Colours: what Claude names, else the next one nobody has.
  const colorByExpression = new Map<string, CanvasColorName>();
  const used = new Set(parts.map((part) => part.color).filter((color) => color !== null));
  const nextColor = () => {
    const color = toneOrder.find((candidate) => !used.has(candidate)) ?? "purple";
    used.add(color);
    return color;
  };
  type DrawnCurve = { partId: string | null; pieces: PlanePoint[][]; color: CanvasColorName; label: string | null; isDashed: boolean };
  const curveOf = (expression: string, label: string | null, color: CanvasColorName, partId: string | null, isDashed: boolean): DrawnCurve | null => {
    const relation = parseRelation(expression);
    if (!relation) return null;
    const pieces =
      relation.kind === "function"
        ? sampleFunction(relation.evaluate, xRange, yRange)
        : relation.kind === "vertical"
          ? [[{ x: relation.x, y: yRange.minimum }, { x: relation.x, y: yRange.maximum }]]
          : relation.kind === "polar"
            ? samplePolar(relation.evaluate, xRange, yRange)
            : traceImplicit(relation.evaluate, xRange, yRange);
    return { partId, pieces: pieces.map((piece) => piece.map(toBoard)), color, label: label ?? `$${relation.latex}$`, isDashed };
  };
  const curves: DrawnCurve[] = [];
  for (const expression of figure.curves) {
    const color = nextColor();
    colorByExpression.set(expression, color);
    const curve = curveOf(expression, null, color, null, false);
    if (curve) curves.push(curve);
  }
  for (const part of parts) {
    if (part.content.kind !== "curve") continue;
    const color = part.color ?? nextColor();
    colorByExpression.set(part.content.expression, color);
    const curve = curveOf(part.content.expression, part.content.label, color, partIdOf(part.name), part.content.isDashed);
    if (curve) curves.push(curve);
  }

  // Labels keep off everything that's drawn, whatever order it came in.
  curves.forEach((curve) => curve.pieces.forEach((piece) => placer.avoidPath(piece)));
  for (const { content } of parts) {
    if (content.kind === "segment") placer.avoidPath([toBoard(content.from), toBoard(content.to)]);
    if (content.kind === "polygon") placer.avoidPath([...content.points, content.points[0]].map(toBoard));
    if (content.kind === "tangent") tangentPieces(content, xRange, yRange).forEach((piece) => placer.avoidPath(piece.map(toBoard)));
    if (content.kind === "circle") placer.avoidPath(circlePoints(toBoard(content.center), Math.abs(toX(content.radius) - toX(0))));
    if (content.kind === "point") {
      const spot = toBoard(content.at);
      placer.avoidBox({ x: spot.x - 7, y: spot.y - 7, width: 14, height: 14 });
    }
  }

  // After the curves are known (its numbers keep off them), before they're drawn (it's behind them).
  if (figure.hasAxes) drawAxes(sketch, area, xRange, yRange, toX, toY, placer);

  const drawCurve = (curve: DrawnCurve) => {
    const { strong } = toneColors[curve.color];
    curve.pieces.forEach((piece) => sketch.path(piece, { color: strong, width: 2.5, isDashed: curve.isDashed }));
    const longest = [...curve.pieces].sort((first, second) => second.length - first.length)[0];
    if (!curve.label || !longest) return;
    const label = measureLabel(curve.label, 16);
    const anchors = [0.93, 0.07, 0.8, 0.2, 0.65, 0.35, 0.5].map((fraction) => pointAlong(longest, fraction));
    const spot = placer.place(label, anchors, 10);
    sketch.after(0.6).placedLabel(label, spot, strong);
    sketch.after(0);
  };
  sketch.after(0.25);
  curves.filter((curve) => curve.partId === null).forEach(drawCurve);

  // Vectors are told apart by colour, like curves.
  const vectorColors = new Map(parts.filter((part) => part.content.kind === "segment" && part.content.isVector && !part.color).map((part) => [part.name, nextColor()]));

  for (const part of parts) {
    sketch.beginPart(partIdOf(part.name));
    const { content } = part;
    switch (content.kind) {
      case "curve": {
        const curve = curves.find((candidate) => candidate.partId === partIdOf(part.name));
        if (curve) drawCurve(curve);
        break;
      }
      case "area": {
        const upper = parseRelation(content.expression);
        const lower = content.lower ? parseRelation(content.lower) : null;
        if (upper?.kind !== "function" || (lower && lower.kind !== "function")) break;
        const clampY = (y: number) => Math.min(yRange.maximum, Math.max(yRange.minimum, y));
        const start = Math.max(content.range.minimum, xRange.minimum);
        const end = Math.min(content.range.maximum, xRange.maximum);
        if (!(end > start)) break;
        const edge = (evaluate: (x: number) => number) =>
          Array.from({ length: 61 }, (_, index) => start + ((end - start) * index) / 60)
            .map((x) => ({ x, y: evaluate(x) }))
            .filter((point) => Number.isFinite(point.y))
            .map((point) => toBoard({ x: point.x, y: clampY(point.y) }));
        const upperEdge = edge(upper.evaluate);
        const lowerEdge = edge(lower?.kind === "function" ? lower.evaluate : () => 0);
        if (upperEdge.length < 2 || lowerEdge.length < 2) break;
        const color = part.color ?? colorByExpression.get(content.expression) ?? "blue";
        const outline = [...upperEdge, ...lowerEdge.reverse()];
        sketch.path([...outline, outline[0]], { color: "transparent", fill: toneColors[color].strong, opacity: 28, draws: false });
        for (const side of [0, upperEdge.length - 1]) sketch.path([upperEdge[side], lowerEdge[lowerEdge.length - 1 - side]], { color: toneColors[color].strong, width: 1.5, isDashed: true });
        if (content.label) {
          const label = measureLabel(content.label, 16, 140);
          const middle = roomiestSpot(upperEdge, lowerEdge, label.width + 8);
          if (middle.depth > label.height + 8) {
            sketch.labelCentred(label, middle.x, middle.y);
            placer.avoidBox({ x: middle.x - label.width / 2, y: middle.y - label.height / 2, width: label.width, height: label.height });
          } else {
            // Too thin to write in: beside it, with a line to it.
            placer.avoidPath([...outline, outline[0]]);
            const [left, right] = [upperEdge[0], upperEdge[upperEdge.length - 1]];
            const spot = placer.place(label, [middle, { x: right.x - 20, y: middle.y }, { x: left.x + 20, y: middle.y }], 34);
            const centre = { x: spot.x + label.width / 2, y: spot.y + label.height / 2 };
            const reach = Math.hypot(centre.x - middle.x, centre.y - middle.y) || 1;
            const start = Math.max(0, 1 - (Math.max(label.width, label.height) / 2 + 5) / reach);
            sketch.path([middle, { x: middle.x + (centre.x - middle.x) * start, y: middle.y + (centre.y - middle.y) * start }], { color: boardColors.mutedText, width: 1 });
            sketch.placedLabel(label, spot);
          }
        }
        break;
      }
      case "tangent": {
        const relation = parseRelation(content.expression);
        const [line] = tangentPieces(content, xRange, yRange);
        if (relation?.kind !== "function" || !line) break;
        const color = toneColors[part.color ?? "orange"].strong;
        sketch.path(line.map(toBoard), { color, width: 2 });
        sketch.dot(toBoard({ x: content.x, y: relation.evaluate(content.x) }), color);
        if (content.label) {
          const label = measureLabel(content.label, 15);
          const spot = placer.place(label, [0.88, 0.12, 0.75, 0.25].map((fraction) => pointAlong(line.map(toBoard), fraction)), 10);
          sketch.placedLabel(label, spot, color);
        }
        break;
      }
      case "point": {
        const spot = toBoard(content.at);
        const color = toneColors[part.color ?? "orange"].strong;
        sketch.dot(spot, color, content.isOpen === true);
        if (content.hasGuides && figure.hasAxes) {
          const axisY = toY(Math.min(yRange.maximum, Math.max(yRange.minimum, 0)));
          const axisX = toX(Math.min(xRange.maximum, Math.max(xRange.minimum, 0)));
          sketch.path([spot, { x: spot.x, y: axisY }], { color: boardColors.faint, width: 1, isDashed: true });
          sketch.path([spot, { x: axisX, y: spot.y }], { color: boardColors.faint, width: 1, isDashed: true });
        }
        if (content.label) {
          const label = measureLabel(content.label, 15);
          const place = placer.place(label, [spot], 10, undefined, true);
          if (place.leader) {
            sketch.path(place.leader, { color: part.color ? color : boardColors.faint, width: 1 });
            // Later labels, and later leaders, keep off it.
            placer.avoidPath(place.leader);
          }
          // Coloured like its point when Claude chose the colour: which dot it names is plain in a crowd.
          sketch.placedLabel(label, place, part.color ? color : boardColors.text);
        }
        break;
      }
      case "segment": {
        const [from, to] = [toBoard(content.from), toBoard(content.to)];
        const color = part.color ? toneColors[part.color].strong : content.isVector ? toneColors[vectorColors.get(part.name) ?? "blue"].strong : content.isDashed ? boardColors.mutedText : boardColors.text;
        sketch.path([from, to], { color, width: content.isVector ? 2.5 : 2, isDashed: content.isDashed, endArrow: content.isVector });
        if (content.label) {
          const label = measureLabel(content.label, 15);
          const place = placer.place(label, [0.5, 0.4, 0.6].map((fraction) => pointAlong([from, to], fraction)), 9);
          sketch.placedLabel(label, place, part.color || content.isVector ? color : boardColors.text);
        }
        break;
      }
      case "polygon": {
        const corners = content.points.map(toBoard);
        const tone = toneColors[part.color ?? "purple"];
        sketch.path([...corners, corners[0]], { color: tone.strong, fill: tone.fill, width: 2 });
        const middle = { x: mean(corners.map((corner) => corner.x)), y: mean(corners.map((corner) => corner.y)) };
        const outward = (point: PlanePoint) => {
          const length = Math.hypot(point.x - middle.x, point.y - middle.y) || 1;
          return { x: (point.x - middle.x) / length, y: (point.y - middle.y) / length };
        };
        content.sides.forEach((side, index) => {
          if (!side || index >= corners.length) return;
          const [first, second] = [corners[index], corners[(index + 1) % corners.length]];
          const label = measureLabel(side, 16);
          const anchor = pointAlong([first, second], 0.5);
          // Straight out from the side, not from the middle of the shape.
          const normal = { x: second.y - first.y, y: first.x - second.x };
          const length = Math.hypot(normal.x, normal.y) || 1;
          const sign = normal.x * (anchor.x - middle.x) + normal.y * (anchor.y - middle.y) < 0 ? -1 : 1;
          const place = placer.place(label, [anchor], 9, { x: (normal.x / length) * sign, y: (normal.y / length) * sign });
          sketch.placedLabel(label, place);
        });
        content.labels.forEach((corner, index) => {
          if (!corner || index >= corners.length) return;
          const label = measureLabel(corner, 16);
          const place = placer.place(label, [corners[index]], 7, outward(corners[index]));
          sketch.placedLabel(label, place, tone.strong);
        });
        break;
      }
      case "circle": {
        const center = toBoard(content.center);
        const radiusX = Math.abs(toX(content.center.x + content.radius) - center.x);
        const radiusY = Math.abs(toY(content.center.y + content.radius) - center.y);
        const tone = toneColors[part.color ?? "blue"];
        sketch.ellipse(center, radiusX, radiusY, { color: tone.strong, width: 2 });
        if (content.label) {
          const label = measureLabel(content.label, 15);
          const place = placer.place(label, [45, 135, 315, 225].map((degrees) => ({ x: center.x + radiusX * Math.cos((degrees * Math.PI) / 180), y: center.y - radiusY * Math.sin((degrees * Math.PI) / 180) })), 8);
          sketch.placedLabel(label, place, tone.strong);
        }
        break;
      }
      case "angle":
        drawAngle(sketch, toBoard(content.from), toBoard(content.vertex), toBoard(content.to), content.label, toneColors[part.color ?? "orange"].strong, placer);
        break;
      case "text": {
        const label = measureLabel(content.text, 15, 170);
        const spot = toBoard(content.at);
        sketch.labelCentred(label, spot.x, spot.y, part.color ? toneColors[part.color].strong : boardColors.text);
        placer.avoidBox({ x: spot.x - label.width / 2, y: spot.y - label.height / 2, width: label.width, height: label.height });
        break;
      }
    }
  }
  if (figure.hasAxes) return { width, height };
  const boxes = [area, ...placer.placed];
  const left = Math.min(...boxes.map((box) => box.x));
  const above = Math.min(...boxes.map((box) => box.y));
  for (const element of sketch.elements) {
    element.x += area.x - left;
    element.y += area.y - above;
  }
  return { width: Math.max(...boxes.map((box) => box.x + box.width)) - left, height: Math.max(...boxes.map((box) => box.y + box.height)) - above };
}

/** The line that touches y = f(x) at a point, as far as the window goes; nothing where there's no slope. */
function tangentPieces(part: Extract<FigurePart, { kind: "tangent" }>, xRange: Range, yRange: Range): PlanePoint[][] {
  const relation = parseRelation(part.expression);
  if (relation?.kind !== "function") return [];
  const step = (xRange.maximum - xRange.minimum) * 1e-5;
  const slope = (relation.evaluate(part.x + step) - relation.evaluate(part.x - step)) / (2 * step);
  const height = relation.evaluate(part.x);
  if (!Number.isFinite(slope) || !Number.isFinite(height)) return [];
  return sampleFunction((x) => height + slope * (x - part.x), xRange, yRange, 60);
}

/** How far a closed curve reaches (a circle, a cardioid), so its window fits it. null when it runs off. */
function reachOf(relation: PlottedRelation | null): PlanePoint[] | null {
  const reach = { minimum: -12, maximum: 12 };
  const pieces = relation?.kind === "implicit" ? traceImplicit(relation.evaluate, reach, reach) : relation?.kind === "polar" ? samplePolar(relation.evaluate, reach, reach) : [];
  const points = pieces.flat();
  return points.length > 0 && points.every((point) => Math.max(Math.abs(point.x), Math.abs(point.y)) < 11.7) ? points : null;
}

function padded(values: number[], share = 0.16): Range {
  if (values.length === 0) return { minimum: -5, maximum: 5 };
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const room = (maximum - minimum) * share || 1;
  return { minimum: minimum - room, maximum: maximum + room };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Where in a shaded region a label this wide has most room above and below it. Depth is that room (0 when it's too wide for the region). */
function roomiestSpot(upper: PlanePoint[], lowerReversed: PlanePoint[], width: number): PlanePoint & { depth: number } {
  const lower = [...lowerReversed].reverse();
  let best = { ...pointAlong(upper, 0.5), depth: 0 };
  upper.forEach((point, index) => {
    const [left, right] = [point.x - width / 2, point.x + width / 2];
    if (!lower[index] || left < upper[0].x || right > upper[upper.length - 1].x) return;
    let [ceiling, floor] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
    upper.forEach((top, position) => {
      if (!lower[position] || top.x < left || top.x > right) return;
      ceiling = Math.max(ceiling, Math.min(top.y, lower[position].y));
      floor = Math.min(floor, Math.max(top.y, lower[position].y));
    });
    if (floor - ceiling > best.depth) best = { x: point.x, y: (ceiling + floor) / 2, depth: floor - ceiling };
  });
  if (best.depth > 0) return best;
  const half = Math.floor(upper.length / 2);
  return { x: upper[half].x, y: (upper[half].y + (lower[half] ?? upper[half]).y) / 2, depth: 0 };
}

function pointAlong(points: readonly PlanePoint[], fraction: number): PlanePoint {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction;
  for (let index = 0; index < lengths.length; index++) {
    if (remaining <= lengths[index] || index === lengths.length - 1) {
      const share = lengths[index] === 0 ? 0 : Math.min(1, remaining / lengths[index]);
      return { x: points[index].x + (points[index + 1].x - points[index].x) * share, y: points[index].y + (points[index + 1].y - points[index].y) * share };
    }
    remaining -= lengths[index];
  }
  return points[0];
}

function circlePoints(center: PlanePoint, radius: number, startDegrees = 0, endDegrees = 360, radiusY = radius): PlanePoint[] {
  const count = Math.max(2, Math.ceil(Math.abs(endDegrees - startDegrees) / 5));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = ((startDegrees + ((endDegrees - startDegrees) * index) / count) * Math.PI) / 180;
    return { x: center.x + radius * Math.cos(angle), y: center.y - radiusY * Math.sin(angle) };
  });
}

function drawAngle(sketch: Sketch, from: PlanePoint, vertex: PlanePoint, to: PlanePoint, text: string | null, color: string, placer: LabelPlacer): void {
  const directionOf = (point: PlanePoint) => Math.atan2(vertex.y - point.y, point.x - vertex.x);
  const start = directionOf(from);
  let sweep = directionOf(to) - start;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  const shortSide = Math.min(Math.hypot(from.x - vertex.x, from.y - vertex.y), Math.hypot(to.x - vertex.x, to.y - vertex.y));
  const radius = Math.min(30, shortSide * 0.35);
  const isRight = Math.abs(Math.abs(sweep) - Math.PI / 2) < 0.02;
  const at = (angle: number, distance: number) => ({ x: vertex.x + distance * Math.cos(angle), y: vertex.y - distance * Math.sin(angle) });
  if (isRight) {
    const side = radius * 0.6;
    sketch.path([at(start, side), at(start + sweep / 2, side * Math.SQRT2), at(start + sweep, side)], { color, width: 1.5 });
  } else {
    sketch.path(circlePoints(vertex, radius, (start * 180) / Math.PI, ((start + sweep) * 180) / Math.PI), { color, width: 2 });
  }
  if (!text) return;
  const label = measureLabel(text, 15);
  // Far enough along the middle that the label fits between the two arms.
  const distance = Math.min(shortSide * 0.8, Math.max(radius + 8 + label.width / 2, (label.height * 0.75) / Math.max(0.2, Math.sin(Math.abs(sweep) / 2))));
  const spot = at(start + sweep / 2, distance);
  sketch.labelCentred(label, spot.x, spot.y, color);
  placer.avoidBox({ x: spot.x - label.width / 2, y: spot.y - label.height / 2, width: label.width, height: label.height });
}

function drawAxes(sketch: Sketch, area: Box, xRange: Range, yRange: Range, toX: (x: number) => number, toY: (y: number) => number, placer: LabelPlacer): void {
  // A window given in multiples of π is marked in them.
  const isInPi = [xRange.minimum, xRange.maximum].every((end) => Math.abs((end / Math.PI) * 2 - Math.round((end / Math.PI) * 2)) < 1e-6) && Math.max(Math.abs(xRange.minimum), Math.abs(xRange.maximum)) > 3;
  const xStep = isInPi ? ((xRange.maximum - xRange.minimum) / Math.PI > 4.5 ? Math.PI : Math.PI / 2) : stepFor(xRange, 8);
  const yStep = stepFor(yRange, 6);
  const xTicks = ticksIn(xRange, xStep);
  const yTicks = ticksIn(yRange, yStep);
  // The grid is one line each way, folded back and forth along the edge: two elements, not thirty.
  const folded = (positions: number[], isVertical: boolean): PlanePoint[] =>
    positions.flatMap((position, index) => {
      const [near, far] = isVertical
        ? [{ x: position, y: area.y }, { x: position, y: area.y + area.height }]
        : [{ x: area.x, y: position }, { x: area.x + area.width, y: position }];
      return index % 2 === 0 ? [near, far] : [far, near];
    });
  sketch.rectangle(area, { color: boardColors.grid });
  sketch.path(folded(xTicks.map(toX), true), { color: boardColors.grid, width: 1, draws: false });
  sketch.path(folded(yTicks.map(toY), false), { color: boardColors.grid, width: 1, draws: false });

  const axisY = toY(Math.min(yRange.maximum, Math.max(yRange.minimum, 0)));
  const axisX = toX(Math.min(xRange.maximum, Math.max(xRange.minimum, 0)));
  sketch.path([{ x: area.x, y: axisY }, { x: area.x + area.width, y: axisY }], { color: boardColors.mutedText, width: 1.5, endArrow: true });
  sketch.path([{ x: axisX, y: area.y + area.height }, { x: axisX, y: area.y }], { color: boardColors.mutedText, width: 1.5, endArrow: true });

  const numberSize = 13;
  const numberHeight = numberSize * lineHeightRatio;
  const numbersGoAbove = axisY + numberHeight + 4 > area.y + area.height;
  const numbersGoRight = axisX - 26 < area.x;
  /** The first of some spots that no curve runs through, else the one with least of it. */
  const clearest = (label: Label, spots: PlanePoint[]): PlanePoint => {
    const inkAt = (spot: PlanePoint) => placer.crowdingIn({ x: spot.x - label.width / 2 - 1, y: spot.y - label.height / 2, width: label.width + 2, height: label.height });
    const inks = spots.map(inkAt);
    return spots[inks.indexOf(Math.min(...inks))];
  };
  for (const tick of xTicks) {
    const x = toX(tick);
    if (Math.abs(tick) < xStep * 1e-6 || x > area.x + area.width - 20 || x < area.x + 8) continue;
    const label = isInPi ? measureLabel(`$${latexOfPi(tick)}$`, numberSize) : wordsLabel(formatNumber(tick), numberSize);
    const [below, above] = [axisY + label.height / 2 + 4, axisY - label.height / 2 - 4];
    const aside = label.width / 2 + 7;
    const [near, far] = numbersGoAbove ? [above, below] : [below, above];
    const spot = clearest(label, [{ x, y: near }, { x: x - aside, y: near }, { x: x + aside, y: near }, ...(far + label.height / 2 < area.y + area.height ? [{ x, y: far }, { x: x + aside, y: far }, { x: x - aside, y: far }] : [])]);
    sketch.labelCentred(label, spot.x, spot.y, boardColors.mutedText);
    placer.avoidBox({ x: spot.x - label.width / 2, y: spot.y - label.height / 2, width: label.width, height: label.height });
  }
  for (const tick of yTicks) {
    const y = toY(tick);
    if (Math.abs(tick) < yStep * 1e-6 || y < area.y + 30 || y > area.y + area.height - 8) continue;
    const label = wordsLabel(formatNumber(tick), numberSize);
    const [left, right] = [axisX - 7 - label.width / 2, axisX + 7 + label.width / 2];
    const [near, far] = numbersGoRight ? [right, left] : [left, right];
    const aside = numberHeight / 2 + 3;
    const spot = clearest(label, [{ x: near, y }, ...(far - label.width / 2 > area.x ? [{ x: far, y }] : []), { x: near, y: y - aside }, { x: near, y: y + aside }]);
    sketch.labelCentred(label, spot.x, spot.y, boardColors.mutedText);
    placer.avoidBox({ x: spot.x - label.width / 2, y: spot.y - numberHeight / 2, width: label.width, height: numberHeight });
  }
  placer.avoidPath([{ x: area.x, y: axisY }, { x: area.x + area.width, y: axisY }]);
  placer.avoidPath([{ x: axisX, y: area.y + area.height }, { x: axisX, y: area.y }]);
  const nameOfX = measureLabel("$x$", 15);
  const nameOfY = measureLabel("$y$", 15);
  const xSpot = { x: area.x + area.width - nameOfX.width - 4, y: numbersGoAbove ? axisY - nameOfX.height - 8 : axisY + 7 };
  const ySpot = { x: numbersGoRight ? axisX + 9 : axisX - nameOfY.width - 9, y: area.y + 1 };
  sketch.label(nameOfX, xSpot.x, xSpot.y, boardColors.mutedText);
  sketch.label(nameOfY, ySpot.x, ySpot.y, boardColors.mutedText);
  placer.avoidBox({ ...xSpot, width: nameOfX.width, height: nameOfX.height });
  placer.avoidBox({ ...ySpot, width: nameOfY.width, height: nameOfY.height });
}

/** Whole numbers read best: halves only when the window is small. */
function stepFor(range: Range, wanted: number): number {
  return range.maximum - range.minimum >= 4 ? Math.max(1, niceStep(range, wanted)) : niceStep(range, wanted);
}

function wordsLabel(text: string, fontSize: number): Label {
  return { kind: "words", text, width: text.length * fontSize * averageCharacterWidthRatio, height: fontSize * lineHeightRatio, baseline: fontSize, fontSize };
}

function latexOfPi(value: number): string {
  const halves = Math.round((value / Math.PI) * 2);
  const sign = halves < 0 ? "-" : "";
  const size = Math.abs(halves);
  if (size % 2 === 0) return `${sign}${size === 2 ? "" : size / 2}\\pi`;
  return `${sign}\\tfrac{${size === 1 ? "" : size}\\pi}{2}`;
}

// MARK: Number lines

function drawNumberLine(sketch: Sketch, range: Range, parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  const width = 540;
  const jumps = parts.filter((part) => part.content.kind === "jump").length;
  const hasLabels = parts.some((part) => (part.content.kind === "point" || part.content.kind === "interval") && part.content.label);
  const roomAbove = Math.max(jumps > 0 ? 66 : 0, hasLabels ? 36 : 14);
  const y = top + roomAbove;
  const inset = 26;
  const toX = (value: number) => padding + inset + ((value - range.minimum) / (range.maximum - range.minimum)) * (width - inset * 2);
  sketch.path([{ x: padding, y }, { x: padding + width, y }], { color: boardColors.mutedText, width: 2, endArrow: true, startArrow: true });
  const step = stepFor(range, 12);
  for (const tick of ticksIn(range, step)) {
    sketch.path([{ x: toX(tick), y: y - 6 }, { x: toX(tick), y: y + 6 }], { color: boardColors.mutedText, width: 1.5, draws: false });
    sketch.labelCentred(wordsLabel(formatNumber(tick), 14), toX(tick), y + 22, boardColors.mutedText);
  }
  const placer = new LabelPlacer({ x: padding, y: top, width, height: roomAbove });
  const arcOf = (jump: { from: number; to: number }) => {
    const [from, to] = [clamp(jump.from), clamp(jump.to)];
    const lift = Math.min(44, 18 + Math.abs(to - from) * 0.22);
    const arc = Array.from({ length: 33 }, (_, step) => ({ x: from + ((to - from) * step) / 32, y: y - 8 - Math.sin((Math.PI * step) / 32) * lift }));
    return { arc, middle: (from + to) / 2, top: y - 8 - lift };
  };
  /** A line that runs on for ever ends in an arrowhead of its own colour. */
  const arrowHead = (tip: number, direction: 1 | -1, color: string) =>
    sketch.path([{ x: tip, y }, { x: tip - 15 * direction, y: y - 8 }, { x: tip - 15 * direction, y: y + 8 }, { x: tip, y }], { color, fill: color, width: 1, draws: false });
  const clamp = (value: number) => Math.min(padding + width - 4, Math.max(padding + 4, toX(value)));
  parts.forEach((part) => part.content.kind === "jump" && placer.avoidPath(arcOf(part.content).arc));
  parts.forEach((part, index) => {
    sketch.beginPart(partIdOf(part.name));
    const color = toneColors[part.color ?? toneOrder[index % 4]].strong;
    const { content } = part;
    if (content.kind === "interval") {
      for (const span of content.spans) {
        const from = span.from === null ? padding + 13 : clamp(span.from);
        const to = span.to === null ? padding + width - 13 : clamp(span.to);
        sketch.path([{ x: from, y }, { x: to, y }], { color, width: 5 });
        if (span.from === null) arrowHead(padding, -1, color);
        if (span.to === null) arrowHead(padding + width, 1, color);
        if (span.from !== null) sketch.dot({ x: from, y }, color, !span.includesFrom);
        if (span.to !== null) sketch.dot({ x: to, y }, color, !span.includesTo);
      }
      if (content.label) {
        const label = measureLabel(content.label, 15);
        const [span] = content.spans;
        const middle = ((span.from === null ? padding : clamp(span.from)) + (span.to === null ? padding + width : clamp(span.to))) / 2;
        const place = placer.place(label, [{ x: middle, y: y - 8 }], 6, { x: 0, y: -1 });
        sketch.placedLabel(label, place, color);
      }
    } else if (content.kind === "point") {
      const spot = { x: clamp(content.at.x), y };
      sketch.dot(spot, color, content.isOpen === true);
      if (content.label) {
        const label = measureLabel(content.label, 15);
        const place = placer.place(label, [{ x: spot.x, y: y - 6 }], 6, { x: 0, y: -1 });
        sketch.placedLabel(label, place, color);
      }
    } else if (content.kind === "jump") {
      const { arc, middle, top: arcTop } = arcOf(content);
      sketch.path(arc.filter((_, step) => step % 8 === 0), { color, width: 2, endArrow: true, isSmooth: true });
      const label = measureLabel(content.label ?? `${content.to >= content.from ? "+" : "−"}${formatNumber(Math.abs(content.to - content.from))}`, 15);
      sketch.labelCentred(label, middle, arcTop - label.height / 2 - 2, color);
    }
  });
  return { width, height: roomAbove + 34 };
}

// MARK: Fractions

function drawFractions(sketch: Sketch, figure: Extract<FigureSpec, { kind: "fractions" }>, top: number): { width: number; height: number } {
  const labels = figure.fractions.map((fraction) => mathsLabel(`\\frac{${fraction.numerator}}{${fraction.denominator}}`, 19));
  const wholesOf = (fraction: Fraction) => Math.max(1, Math.ceil(fraction.numerator / fraction.denominator));
  if (figure.style === "pie") {
    const radius = 52;
    const gap = 30;
    let x = padding;
    figure.fractions.forEach((fraction, index) => {
      const tone = toneColors[toneOrder[index % toneOrder.length]];
      const startX = x;
      sketch.after(index * 0.2);
      for (let whole = 0; whole < wholesOf(fraction); whole++) {
        const center = { x: x + radius, y: top + radius };
        const filled = Math.min(fraction.denominator, fraction.numerator - whole * fraction.denominator);
        sketch.ellipse(center, radius, radius, { color: tone.strong, fill: filled === fraction.denominator ? tone.strong : tone.fill, width: 1.5 });
        const step = 360 / fraction.denominator;
        if (filled > 0 && filled < fraction.denominator) {
          sketch.path([center, ...circlePoints(center, radius, 90, 90 - filled * step), center], { color: tone.strong, fill: tone.strong, width: 1, draws: false });
        }
        for (let slice = 0; slice < fraction.denominator && fraction.denominator > 1; slice++) {
          const [edge] = circlePoints(center, radius, 90 - slice * step, 90 - slice * step - 1);
          sketch.path([center, edge], { color: boardColors.panel, width: 1.5, draws: false });
        }
        x += radius * 2 + 10;
      }
      sketch.labelCentred(labels[index], (startX + x - 10) / 2, top + radius * 2 + 12 + labels[index].height / 2, tone.strong);
      x += gap - 10;
    });
    return { width: x - gap - padding, height: radius * 2 + 12 + Math.max(...labels.map((label) => label.height)) };
  }
  const labelWidth = Math.max(...labels.map((label) => label.width)) + 18;
  const mostWholes = Math.max(...figure.fractions.map(wholesOf));
  const wholeGap = 12;
  const barWidth = Math.max(180, 400 / mostWholes);
  const rowHeight = 46;
  const rowGap = 16;
  figure.fractions.forEach((fraction, index) => {
    const tone = toneColors[toneOrder[index % toneOrder.length]];
    const y = top + index * (rowHeight + rowGap);
    sketch.after(index * 0.2);
    sketch.label(labels[index], padding + labelWidth - 18 - labels[index].width, y + (rowHeight - labels[index].height) / 2, tone.strong);
    for (let whole = 0; whole < wholesOf(fraction); whole++) {
      const x = padding + labelWidth + whole * (barWidth + wholeGap);
      const filled = Math.max(0, Math.min(fraction.denominator, fraction.numerator - whole * fraction.denominator));
      const cell = barWidth / fraction.denominator;
      sketch.rectangle({ x, y, width: barWidth, height: rowHeight }, { color: tone.strong, fill: tone.fill, width: 1.5 });
      if (filled > 0) sketch.rectangle({ x, y, width: cell * filled, height: rowHeight }, { color: tone.strong, fill: tone.strong, width: 1.5 });
      for (let line = 1; line < fraction.denominator; line++) {
        // Panel-coloured inside the filled part, the tone's own colour outside it: every cell edge shows.
        sketch.path([{ x: x + cell * line, y: y + 1 }, { x: x + cell * line, y: y + rowHeight - 1 }], { color: line < filled ? boardColors.panel : tone.strong, width: 1.5, draws: false });
      }
    }
  });
  return { width: labelWidth + mostWholes * barWidth + (mostWholes - 1) * wholeGap, height: figure.fractions.length * (rowHeight + rowGap) - rowGap };
}

// MARK: Worked steps

/** Where the step's relation is, outside any braces: the steps line up on it. */
function splitAtRelation(latex: string): [string, string] | null {
  if (/\\begin|\\text/.test(latex)) return null;
  let depth = 0;
  for (let index = 0; index < latex.length; index++) {
    if (latex[index] === "{") depth += 1;
    else if (latex[index] === "}") depth -= 1;
    else if (depth === 0) {
      const relation = /^(?:=|<|>|\\leq?(?![a-z])|\\geq?(?![a-z])|\\approx|\\equiv|\\Rightarrow|\\implies)/.exec(latex.slice(index));
      if (relation) return [latex.slice(0, index), latex.slice(index)];
    }
  }
  return null;
}

function drawSteps(sketch: Sketch, parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  const steps = parts.flatMap((part) => (part.content.kind === "step" ? [{ part, step: part.content }] : []));
  if (steps.length === 0) return { width: 260, height: 40 };
  const size = 21;
  const numberWidth = 34;
  const measured = steps.map(({ step }) => {
    const source = step.latex.trim().replace(/^\$+|\$+$/g, "");
    // A step is maths unless it's a sentence.
    const isSentence = latexForLabel(source) === null && /[a-z]{3,}|[^\x00-\x7f]{3,}/i.test(source) && !/\\/.test(source);
    const label = isSentence ? measureLabel(source, size - 3, 360) : mathsLabel(source, size);
    const sides = label.kind === "maths" ? splitAtRelation(label.latex) : null;
    const left = sides && sides[0].trim() ? typesetMaths(sides[0], size * 1.12, boardColors.text) : null;
    return { label, leftWidth: sides ? (left?.width ?? 0) : null };
  });
  const relationX = Math.max(0, ...measured.map((entry) => entry.leftWidth ?? 0));
  const offsets = measured.map((entry) => (entry.leftWidth === null ? 0 : relationX - entry.leftWidth));
  const mathsWidth = Math.max(...measured.map((entry, index) => offsets[index] + entry.label.width));
  const reasons = steps.map(({ step }) => (step.reason ? measureLabel(step.reason, 14, 200) : null));
  const reasonWidth = Math.max(0, ...reasons.map((reason) => reason?.width ?? 0));
  const reasonX = padding + numberWidth + mathsWidth + 34;
  let y = top;
  steps.forEach(({ part, step }, index) => {
    sketch.beginPart(partIdOf(part.name));
    const { label } = measured[index];
    const reason = reasons[index];
    const rowHeight = Math.max(38, label.height + 16, (reason?.height ?? 0) + 12);
    const middle = y + rowHeight / 2;
    const tone = toneColors[part.color ?? (step.isResult ? "green" : "purple")];
    // First, so it's the step's own element: the row it sits on.
    sketch.rectangle(
      { x: padding - 8, y: y + 1, width: numberWidth + mathsWidth + (reasonWidth > 0 ? 34 + reasonWidth : 0) + 16, height: rowHeight - 2 },
      step.isResult ? { color: tone.strong, fill: tone.fill, width: 1.5, isRounded: true } : { color: "transparent", fill: part.color ? tone.fill : "transparent", isRounded: true },
    );
    sketch.ellipse({ x: padding + 11, y: middle }, 11, 11, { color: step.isResult ? tone.strong : boardColors.hairline, fill: step.isResult ? tone.strong : boardColors.card, width: 1 });
    sketch.labelCentred(wordsLabel(String(index + 1), 12.5), padding + 11, middle, step.isResult ? boardColors.panel : boardColors.mutedText);
    sketch.after(0.15).label(label, padding + numberWidth + offsets[index], middle - label.height / 2);
    if (reason) sketch.after(0.35).label(reason, reasonX, middle - reason.height / 2, boardColors.mutedText);
    y += rowHeight + 4;
  });
  return { width: numberWidth + mathsWidth + (reasonWidth > 0 ? 34 + reasonWidth : 0), height: y - 4 - top };
}

// MARK: Tables

function drawTable(sketch: Sketch, headers: string[], parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  const rows = parts.flatMap((part) => (part.content.kind === "row" ? [{ part, cells: part.content.cells }] : []));
  const columnCount = Math.max(headers.length, ...rows.map((row) => row.cells.length));
  const headerLabels = headers.map((header) => measureLabel(header, 15, 170));
  const rowLabels = rows.map((row) => row.cells.map((cell) => measureLabel(cell, 16, 190)));
  const widths = Array.from({ length: columnCount }, (_, column) => Math.max(64, (headerLabels[column]?.width ?? 0) + 30, ...rowLabels.map((row) => (row[column]?.width ?? 0) + 30)));
  const total = widths.reduce((sum, width) => sum + width, 0);
  const leftOf = (column: number) => padding + widths.slice(0, column).reduce((sum, width) => sum + width, 0);
  const headerHeight = Math.max(36, ...headerLabels.map((label) => label.height + 16));
  sketch.rectangle({ x: padding, y: top, width: total, height: headerHeight }, { color: "transparent", fill: toneColors.purple.fill, isRounded: true });
  headerLabels.forEach((label, column) => sketch.labelCentred(label, leftOf(column) + widths[column] / 2, top + headerHeight / 2));
  let y = top + headerHeight;
  rows.forEach((row, index) => {
    sketch.beginPart(partIdOf(row.part.name));
    const height = Math.max(36, ...rowLabels[index].map((label) => label.height + 16));
    const tone = row.part.color ? toneColors[row.part.color] : null;
    sketch.rectangle({ x: padding, y: y + 2, width: total, height: height - 4 }, { color: "transparent", fill: tone?.fill ?? "transparent", isRounded: true });
    if (index > 0) sketch.path([{ x: padding, y }, { x: padding + total, y }], { color: boardColors.hairline, width: 1 });
    rowLabels[index].forEach((label, column) => sketch.labelCentred(label, leftOf(column) + widths[column] / 2, y + height / 2));
    y += height;
  });
  return { width: total, height: y - top };
}

// MARK: Charts

function drawChart(sketch: Sketch, figure: Extract<FigureSpec, { kind: "chart" }>, top: number): { width: number; height: number } {
  const { entries } = figure;
  const slot = Math.max(58, Math.min(96, 440 / entries.length));
  const axisRoom = 40;
  const width = axisRoom + slot * entries.length;
  const plotHeight = 210;
  const lowest = Math.min(0, ...entries.map((entry) => entry.value));
  const highest = Math.max(0, ...entries.map((entry) => entry.value));
  const step = niceStep({ minimum: lowest, maximum: highest || 1 }, 5);
  const range = { minimum: Math.floor(lowest / step + 1e-9) * step, maximum: Math.ceil((highest || 1) / step - 1e-9) * step };
  const plotTop = top + 18;
  const toY = (value: number) => plotTop + plotHeight - ((value - range.minimum) / (range.maximum - range.minimum)) * plotHeight;
  for (const tick of ticksIn(range, step)) {
    sketch.path([{ x: padding + axisRoom, y: toY(tick) }, { x: padding + width, y: toY(tick) }], { color: tick === 0 ? boardColors.mutedText : boardColors.grid, width: tick === 0 ? 1.5 : 1, draws: false });
    const label = wordsLabel(formatNumber(tick), 12.5);
    sketch.labelCentred(label, padding + axisRoom - 8 - label.width / 2, toY(tick), boardColors.mutedText);
  }
  const labels = entries.map((entry) => measureLabel(entry.label, 14, slot - 6));
  const middleOf = (index: number) => padding + axisRoom + slot * (index + 0.5);
  entries.forEach((entry, index) => {
    sketch.after(Math.min(0.6, index * 0.08));
    const tone = toneColors[figure.style === "line" ? "purple" : toneOrder[index % toneOrder.length]];
    const x = middleOf(index);
    const y = toY(entry.value);
    if (figure.style === "bars") {
      const barWidth = slot * 0.62;
      sketch.rectangle({ x: x - barWidth / 2, y: Math.min(y, toY(0)), width: barWidth, height: Math.max(2, Math.abs(toY(0) - y)) }, { color: tone.strong, fill: tone.fill, width: 2 });
    } else {
      if (index > 0) sketch.path([{ x: middleOf(index - 1), y: toY(entries[index - 1].value) }, { x, y }], { color: tone.strong, width: 2.5 });
      sketch.dot({ x, y }, tone.strong);
    }
    sketch.labelCentred(wordsLabel(formatNumber(entry.value), 14), x, entry.value < 0 ? y + 13 : y - 13, tone.strong);
    sketch.labelCentred(labels[index], x, plotTop + plotHeight + 10 + labels[index].height / 2);
  });
  return { width, height: 18 + plotHeight + 10 + Math.max(...labels.map((label) => label.height)) };
}

function drawPieChart(sketch: Sketch, entries: ChartEntry[], top: number): { width: number; height: number } {
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.value), 0) || 1;
  const radius = 105;
  const center = { x: padding + radius, y: top + radius };
  const labels = entries.map((entry) => measureLabel(entry.label, 15, 180));
  let angle = 90;
  const rowHeight = 30;
  const legendTop = top + Math.max(0, radius - (entries.length * rowHeight) / 2);
  entries.forEach((entry, index) => {
    sketch.after(Math.min(0.6, index * 0.12));
    const tone = toneColors[toneOrder[index % toneOrder.length]];
    const sweep = (Math.max(0, entry.value) / total) * 360;
    if (sweep >= 359.9) sketch.ellipse(center, radius, radius, { color: tone.strong, fill: tone.strong });
    else if (sweep > 0) sketch.path([center, ...circlePoints(center, radius, angle, angle - sweep), center], { color: boardColors.panel, fill: tone.strong, width: 2, draws: false });
    angle -= sweep;
    const y = legendTop + index * rowHeight + rowHeight / 2;
    sketch.ellipse({ x: padding + radius * 2 + 38, y }, 5, 5, { color: tone.strong, fill: tone.strong });
    sketch.label(labels[index], padding + radius * 2 + 52, y - labels[index].height / 2);
    sketch.label(wordsLabel(`${formatNumber((100 * Math.max(0, entry.value)) / total, 1)}%`, 14), padding + radius * 2 + 64 + Math.max(...labels.map((label) => label.width)), y - 9.5, boardColors.mutedText);
  });
  return { width: radius * 2 + 64 + Math.max(...labels.map((label) => label.width)) + 56, height: Math.max(radius * 2, entries.length * rowHeight) };
}

// MARK: Venn diagrams

function drawVenn(sketch: Sketch, names: string[], parts: NamedPart[], top: number, partIdOf: (name: string) => string): { width: number; height: number } {
  const isTriple = names.length === 3;
  const radius = isTriple ? 92 : 104;
  const offset = isTriple ? 56 : 64;
  const nameRoom = 30;
  const middle = { x: padding + radius + offset + 12, y: top + nameRoom + radius };
  const centers = isTriple
    ? [{ x: middle.x - offset, y: middle.y }, { x: middle.x + offset, y: middle.y }, { x: middle.x, y: middle.y + offset * 1.72 }]
    : [{ x: middle.x - offset, y: middle.y }, { x: middle.x + offset, y: middle.y }];
  const colors: CanvasColorName[] = ["purple", "blue", "orange"];
  const bottom = centers[centers.length - 1].y + radius;
  const isInside = (point: PlanePoint, index: number) => Math.hypot(point.x - centers[index].x, point.y - centers[index].y) < radius;
  const membersOf = (region: string): boolean[] | "outside" | null => {
    const text = region.trim().toLowerCase();
    if (/^(?:neither|none|outside)$/.test(text)) return "outside";
    if (/^(?:both|all|middle)$/.test(text)) return centers.map(() => true);
    const wanted = text.split(/\s*(?:&|\+|and|∩)\s*/).map((name) => name.replace(/\s*only$/, "").trim());
    const members = names.map((name, index) => wanted.includes(name.toLowerCase()) || wanted.includes("abc"[index]));
    return members.some(Boolean) ? members : null;
  };
  // Where a region's words go: the middle of the points that are in exactly those circles.
  const spotFor = (members: boolean[]): PlanePoint => {
    const inside: PlanePoint[] = [];
    for (let x = middle.x - radius - offset; x <= middle.x + radius + offset; x += 6) {
      for (let y = middle.y - radius; y <= bottom; y += 6) if (members.every((isMember, index) => isInside({ x, y }, index) === isMember)) inside.push({ x, y });
    }
    return inside.length > 0 ? { x: mean(inside.map((point) => point.x)), y: mean(inside.map((point) => point.y)) } : middle;
  };
  centers.forEach((center, index) => sketch.after(index * 0.2).ellipse(center, radius, radius, { color: toneColors[colors[index]].strong, fill: toneColors[colors[index]].strong, opacity: 20, width: 2 }));
  centers.forEach((center, index) => sketch.after(index * 0.2).ellipse(center, radius, radius, { color: toneColors[colors[index]].strong, width: 2 }));
  names.forEach((name, index) => {
    const label = measureLabel(name, 16, 150);
    const isBelow = index === 2;
    sketch.labelCentred(label, centers[index].x + (isBelow ? 0 : index === 0 ? -20 : 20), isBelow ? bottom + 8 + label.height / 2 : top + nameRoom / 2 - 3, toneColors[colors[index]].strong);
  });
  const usedSpots = new Map<string, number>();
  for (const part of parts) {
    if (part.content.kind !== "region") continue;
    sketch.beginPart(partIdOf(part.name));
    const members = membersOf(part.content.region);
    if (!members) continue;
    if (part.content.isShaded && members !== "outside") {
      const outline = regionOutline(centers, radius, members);
      if (outline.length > 2) sketch.path([...outline, outline[0]], { color: toneColors[part.color ?? "green"].strong, fill: toneColors[part.color ?? "green"].strong, opacity: 55, width: 2, draws: false });
    }
    if (part.content.text) {
      const key = String(members);
      const line = usedSpots.get(key) ?? 0;
      usedSpots.set(key, line + 1);
      const label = measureLabel(part.content.text, 16, isTriple ? 70 : 92);
      const spot = members === "outside" ? { x: padding + label.width / 2, y: bottom - 2 } : spotFor(members);
      sketch.labelCentred(label, spot.x, spot.y + line * (label.height + 2));
    }
  }
  return { width: (radius + offset + 12) * 2, height: bottom - top + (isTriple ? 32 : 4) };
}

/** The edge of a Venn region, traced around its middle (every region of two or three equal circles can be seen from there). */
function regionOutline(centers: PlanePoint[], radius: number, members: boolean[]): PlanePoint[] {
  const pieces = traceImplicit(
    // A smooth stand-in for "inside all the members and none of the others": the nearest of the edges.
    (x, y) => Math.min(...members.map((isMember, index) => (radius - Math.hypot(x - centers[index].x, y - centers[index].y)) * (isMember ? 1 : -1))),
    { minimum: Math.min(...centers.map((center) => center.x)) - radius - 8, maximum: Math.max(...centers.map((center) => center.x)) + radius + 8 },
    { minimum: Math.min(...centers.map((center) => center.y)) - radius - 8, maximum: Math.max(...centers.map((center) => center.y)) + radius + 8 },
    140,
  );
  return [...pieces].sort((first, second) => second.length - first.length)[0] ?? [];
}

// MARK: The unit circle

const exactCosines: Record<number, string> = { 0: "1", 30: "\\frac{\\sqrt{3}}{2}", 45: "\\frac{\\sqrt{2}}{2}", 60: "\\frac{1}{2}", 90: "0" };

/** cos of a whole angle, exactly where it has a familiar value. */
export function latexOfCosine(degrees: number): string {
  const turn = ((degrees % 360) + 360) % 360;
  const reference = turn <= 90 ? turn : turn <= 180 ? 180 - turn : turn <= 270 ? turn - 180 : 360 - turn;
  const exact = exactCosines[reference];
  const isNegative = turn > 90 && turn < 270;
  if (exact) return isNegative && exact !== "0" ? `-${exact}` : exact;
  return formatNumber(Math.cos((degrees * Math.PI) / 180), 3).replace("−", "-");
}

export function latexOfSine(degrees: number): string {
  return latexOfCosine(90 - degrees);
}

function drawUnitCircle(sketch: Sketch, degrees: number, top: number): { width: number; height: number } {
  const radius = 130;
  const margin = 34;
  const center = { x: padding + margin + radius, y: top + margin + radius };
  const angle = (degrees * Math.PI) / 180;
  const tip = { x: center.x + radius * Math.cos(angle), y: center.y - radius * Math.sin(angle) };
  const foot = { x: tip.x, y: center.y };
  const [angleColor, cosineColor, sineColor] = [toneColors.orange.strong, toneColors.blue.strong, toneColors.green.strong];
  sketch.path([{ x: center.x - radius - 24, y: center.y }, { x: center.x + radius + 24, y: center.y }], { color: boardColors.mutedText, width: 1.5, endArrow: true });
  sketch.path([{ x: center.x, y: center.y + radius + 24 }, { x: center.x, y: center.y - radius - 24 }], { color: boardColors.mutedText, width: 1.5, endArrow: true });
  sketch.ellipse(center, radius, radius, { color: boardColors.text, width: 2 });
  sketch.after(0.3).path([center, foot], { color: cosineColor, width: 4 });
  sketch.after(0.4).path([foot, tip], { color: sineColor, width: 4 });
  sketch.after(0.2).path([center, tip], { color: toneColors.purple.strong, width: 2.5 });
  sketch.after(0.3).path(circlePoints(center, 30, 0, degrees), { color: angleColor, width: 2.5 });
  sketch.after(0.45).dot(tip, toneColors.purple.strong);
  const half = angle / 2;
  const angleLabel = mathsLabel(`${formatNumber(degrees).replace("−", "-")}^\\circ`, 15);
  // Out along the middle of the angle, to where the gap between its arms is wide enough.
  const angleReach = Math.min(radius - 34, Math.max(50, (angleLabel.height * 0.7) / Math.max(0.15, Math.abs(Math.sin(half)))));
  sketch.after(0.5).labelCentred(angleLabel, center.x + angleReach * Math.cos(half), center.y - angleReach * Math.sin(half), angleColor);
  // The values are read beside the circle, where there's room for them.
  const legend = [
    { label: mathsLabel(`\\cos ${formatNumber(degrees).replace("−", "-")}^\\circ = ${latexOfCosine(degrees)}`, 18), color: cosineColor },
    { label: mathsLabel(`\\sin ${formatNumber(degrees).replace("−", "-")}^\\circ = ${latexOfSine(degrees)}`, 18), color: sineColor },
  ];
  const legendX = padding + (radius + margin) * 2 + 22;
  let y = top + margin + radius - legend.reduce((sum, row) => sum + row.label.height + 14, -14) / 2;
  for (const row of legend) {
    sketch.after(0.6).label(row.label, legendX, y, row.color);
    y += row.label.height + 14;
  }
  return { width: (radius + margin) * 2 + 22 + Math.max(...legend.map((row) => row.label.width)), height: (radius + margin) * 2 };
}

// MARK: Area models

function drawAreaModel(sketch: Sketch, figure: Extract<FigureSpec, { kind: "areamodel" }>, top: number): { width: number; height: number } {
  const rowLabels = figure.rows.map((row) => measureLabel(row, 18));
  const columnLabels = figure.columns.map((column) => measureLabel(column, 18));
  const leftRoom = Math.max(...rowLabels.map((label) => label.width)) + 16;
  const topRoom = Math.max(...columnLabels.map((label) => label.height)) + 10;
  // The unknown's side is drawn longer than a number's, as on paper.
  const lengthOf = (text: string, base: number) => base * (/[a-z]/i.test(text) ? 1.35 : 0.85);
  const widths = figure.columns.map((column) => lengthOf(column, 120));
  const heights = figure.rows.map((row) => lengthOf(row, 78));
  let y = top + topRoom;
  figure.rows.forEach((_, row) => {
    let x = padding + leftRoom;
    figure.columns.forEach((_, column) => {
      const index = row * figure.columns.length + column;
      const tone = toneColors[toneOrder[index % toneOrder.length]];
      sketch.after(Math.min(0.6, index * 0.14)).rectangle({ x, y, width: widths[column], height: heights[row] }, { color: tone.strong, fill: tone.fill, width: 2 });
      const cell = figure.cells[index];
      if (cell) sketch.labelCentred(measureLabel(cell, 20), x + widths[column] / 2, y + heights[row] / 2);
      if (row === 0) sketch.labelCentred(columnLabels[column], x + widths[column] / 2, top + (topRoom - 10) / 2, boardColors.mutedText);
      x += widths[column];
    });
    sketch.labelCentred(rowLabels[row], padding + (leftRoom - 16) / 2, y + heights[row] / 2, boardColors.mutedText);
    y += heights[row];
  });
  return { width: leftRoom + widths.reduce((sum, width) => sum + width, 0), height: y - top };
}

// MARK: - In words, for Claude

export function describeFigure(figure: FigureSpec): string {
  const window = (range: Range | null, letter: string) => (range ? `, ${letter} ${formatNumber(range.minimum)} to ${formatNumber(range.maximum)}` : "");
  switch (figure.kind) {
    case "plane":
      return figure.hasAxes ? `a graph${figure.curves.length > 0 ? ` of ${figure.curves.join(" and ")}` : ""}${window(figure.x, "x")}${window(figure.y, "y")}` : "a geometry figure";
    case "numberline":
      return `a number line${window(figure.range, "from")}`;
    case "fractions":
      return `${figure.style === "pie" ? "pies" : "bars"} for ${figure.fractions.map((fraction) => `${fraction.numerator}/${fraction.denominator}`).join(", ")}`;
    case "maths":
      return `the formula ${figure.latex}`;
    case "steps":
      return "worked steps";
    case "table":
      return `a table (${figure.headers.join(", ")})`;
    case "chart":
      return `a ${figure.style === "bars" ? "bar" : figure.style} chart (${figure.entries.map((entry) => `${entry.label} ${formatNumber(entry.value)}`).join(", ")})`;
    case "venn":
      return `a Venn diagram of ${figure.labels.join(", ")}`;
    case "unitcircle":
      return `a unit circle at ${formatNumber(figure.degrees)}°`;
    case "areamodel":
      return `an area model of (${figure.columns.join(" + ")})(${figure.rows.join(" + ")})`;
  }
}

export function describePart(part: FigurePart): string {
  const at = (point: PlanePoint) => `(${formatNumber(point.x)}, ${formatNumber(point.y)})`;
  const called = (label: string | null) => (label ? ` "${label}"` : "");
  switch (part.kind) {
    case "curve":
      return `curve ${part.expression}${called(part.label)}`;
    case "point":
      return `${part.isOpen ? "open point" : "point"} ${at(part.at)}${called(part.label)}`;
    case "segment":
      return `${part.isVector ? "vector" : "segment"} ${at(part.from)} to ${at(part.to)}${called(part.label)}`;
    case "polygon":
      return `polygon ${part.points.map(at).join(" ")}${part.labels.length > 0 ? ` labelled ${part.labels.join(", ")}` : ""}`;
    case "circle":
      return `circle at ${at(part.center)}, radius ${formatNumber(part.radius)}${called(part.label)}`;
    case "angle":
      return `angle at ${at(part.vertex)}${called(part.label)}`;
    case "area":
      return `area under ${part.expression}${part.lower ? ` down to ${part.lower}` : ""}, ${formatNumber(part.range.minimum)} to ${formatNumber(part.range.maximum)}${called(part.label)}`;
    case "tangent":
      return `tangent to ${part.expression} at x = ${formatNumber(part.x)}${called(part.label)}`;
    case "text":
      return `text "${part.text}"`;
    case "interval":
      return `interval${called(part.label)}`;
    case "jump":
      return `jump ${formatNumber(part.from)} to ${formatNumber(part.to)}${called(part.label)}`;
    case "step":
      return `step ${part.latex}${part.reason ? ` (${part.reason})` : ""}`;
    case "row":
      return `row ${part.cells.join(", ")}`;
    case "region":
      return `region ${part.region}${called(part.text)}${part.isShaded ? " shaded" : ""}`;
  }
}
