// The board's figures: reading the maths Claude writes, sampling it, drawing
// it inside its box, and living on a canvas like any other element (shown
// when the voice gets there, moved, erased, described). Every example in
// Claude's own instructions has to parse and draw.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseRange, parseRelation, parseNumber, parsePoints, sampleFunction, suggestedYRange, traceImplicit } from "../src/canvasExpressions.js";
import { latexOfCosine, latexOfSine } from "../src/canvasFigures.js";
import { parseCanvasMarker, parseDrawMarker, parseIntervals } from "../src/canvasMarkers.js";
import { CanvasStore, type CanvasTurnContext } from "../src/canvasStore.js";
import { latexForLabel, readableLabel, typesetMaths } from "../src/canvasTypesetting.js";
import { buildCompanionSystemPrompt } from "../src/companionPersona.js";
import * as prepPrompts from "../src/prep/prepPrompts.js";
import { layoutCanvas, rectsOverlap, type ElementSkeleton } from "../src/canvasLayout.js";

const valueAt = (expression: string, x: number): number | null => {
  const relation = parseRelation(expression);
  return relation?.kind === "function" ? relation.evaluate(x) : null;
};

test("maths is read the ways Claude writes it", () => {
  const cases: [string, number, number][] = [
    ["x^2 - 4x + 3", 2, -1],
    ["y = 2x + 1", 3, 7],
    ["f(x) = (x+1)(x-2)", 4, 10],
    ["\\frac{x^2}{2}", 4, 8],
    ["\\frac{1}{\\sqrt{x}}", 4, 0.5],
    ["x² − 1", 3, 8],
    ["sin 2x", Math.PI / 4, 1],
    ["sin^2(x) + cos^2(x)", 1.3, 1],
    ["\\sin x", Math.PI / 2, 1],
    ["ln(x)", Math.E, 1],
    ["e^x", 1, Math.E],
    ["e^{-x}", 0, 1],
    ["2\\cdot x", 4, 8],
    ["abs(x - 3)", 1, 2],
    ["√(x+5)", 4, 3],
  ];
  for (const [expression, x, expected] of cases) {
    const value = valueAt(expression, x);
    assert.ok(value !== null && Math.abs(value - expected) < 1e-9, `${expression} at ${x}: ${value}, not ${expected}`);
  }
  assert.equal(parseRelation("x = 3")?.kind, "vertical");
  assert.equal(parseRelation("x^2 + y^2 = 25")?.kind, "implicit");
  assert.equal(parseRelation("r = 1 + cos(theta)")?.kind, "polar");
  assert.equal(parseNumber("pi/2"), Math.PI / 2);
  assert.deepEqual(parseRange("-2pi..2pi"), { minimum: -2 * Math.PI, maximum: 2 * Math.PI });
  assert.equal(parseRange("5..1"), null);
  assert.equal(parsePoints("0,0 4,0 4,3")?.length, 3);
  assert.deepEqual(parsePoints("(0, 0) (sqrt(2), 1)")?.[1], { x: Math.SQRT2, y: 1 });
  assert.deepEqual(parsePoints("0,0 > 3,4"), [{ x: 0, y: 0 }, { x: 3, y: 4 }]);
});

test("nothing but maths gets through", () => {
  for (const hostile of ["import('fs')", "x; y = 2", "evaluate('1')", "createUnit('a')", "process", "[1,2,3]", "x -> x", "{a: 1}", "'text'", "a = b", "x = ", "", "x".repeat(400)]) {
    assert.equal(parseRelation(hostile), null, hostile);
  }
});

test("curves break where the function does, and stay in the window", () => {
  const window = { minimum: -4, maximum: 4 };
  const pieces = (expression: string, range = window) => {
    const relation = parseRelation(expression);
    assert.ok(relation?.kind === "function");
    return sampleFunction(relation.evaluate, range, window);
  };
  assert.equal(pieces("1/x").length, 2);
  assert.equal(pieces("tan(x)", { minimum: -Math.PI, maximum: Math.PI }).length, 3);
  assert.equal(pieces("x^3").length, 1);
  assert.equal(pieces("floor(x)").length, 8);
  const [root] = pieces("sqrt(x)");
  assert.ok(Math.abs(root[0].x) < 0.001 && Math.abs(root[0].y) < 0.05, "√x starts at the origin");
  for (const expression of ["1/x", "tan(x)", "e^x", "x^5", "1/(x-1)^2"]) {
    for (const point of pieces(expression).flat()) assert.ok(point.y >= -4 - 1e-9 && point.y <= 4 + 1e-9, `${expression} leaves the window at ${point.x}`);
  }
  const circle = parseRelation("x^2 + y^2 = 9");
  assert.ok(circle?.kind === "implicit");
  const traced = traceImplicit(circle.evaluate, window, window);
  assert.equal(traced.length, 1);
  assert.deepEqual(traced[0][0], traced[0].at(-1), "a circle closes");
  for (const point of traced[0]) assert.ok(Math.abs(Math.hypot(point.x, point.y) - 3) < 0.01);
  const spike = suggestedYRange([(x) => 1 / x], window);
  assert.ok(spike.maximum < 60, `1/x doesn't flatten everything: up to ${spike.maximum}`);
});

test("inequalities and intervals", () => {
  assert.deepEqual(parseIntervals("-1 <= x < 3"), [{ from: -1, to: 3, includesFrom: true, includesTo: false }]);
  assert.deepEqual(parseIntervals("5 > x >= 2"), [{ from: 2, to: 5, includesFrom: true, includesTo: false }]);
  assert.deepEqual(parseIntervals("x ≥ 2"), [{ from: 2, to: null, includesFrom: true, includesTo: false }]);
  assert.deepEqual(parseIntervals("x < -1 or x > 2")?.length, 2);
  assert.deepEqual(parseIntervals("(-inf, 4]"), [{ from: null, to: 4, includesFrom: false, includesTo: true }]);
  for (const nonsense of ["x", "3 < 4", "1 < x > 2", "[a, b]", "5 < x < 1"]) assert.equal(parseIntervals(nonsense), null, nonsense);
});

test("labels are typeset when they're maths and left alone when they're words", () => {
  for (const maths of ["x^2", "$\\alpha$", "\\theta", "a", "2x", "a + b", "x = 3", "(2, -1)", "f(x)", "1/2", "x ≤ 4"]) {
    const latex = latexForLabel(maths);
    assert.ok(latex !== null && typesetMaths(latex, 16, "#000"), maths);
  }
  for (const words of ["vertex", "Root server", "Ice-cream sales", "3 cm", "TCP/IP", "ಭಿನ್ನರಾಶಿ", "12", "4, 6, 8"]) assert.equal(latexForLabel(words), null, words);
  assert.equal(typesetMaths("\\frac{1", 16, "#000"), null);
  assert.equal(readableLabel("$x^2$ and \\frac{1}{2}"), "x² and 1/2");
  assert.equal(readableLabel("Plain words"), "Plain words");
});

test("the unit circle's values are exact", () => {
  for (const degrees of [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360, -30, -90]) {
    const numeric = (latex: string) => parseNumber(latex.replace(/\\sqrt\{(\d)\}/g, "sqrt($1)"))!;
    assert.ok(Math.abs(numeric(latexOfCosine(degrees)) - Math.cos((degrees * Math.PI) / 180)) < 1e-9, `cos ${degrees}`);
    assert.ok(Math.abs(numeric(latexOfSine(degrees)) - Math.sin((degrees * Math.PI) / 180)) < 1e-9, `sin ${degrees}`);
  }
  assert.equal(latexOfSine(20), "0.342");
});

// MARK: On a canvas

type Board = { store: CanvasStore; draw(marker: string): Promise<ElementSkeleton[]>; context: CanvasTurnContext; close(): Promise<void> };

async function openBoard(opening = "[[canvas:new board lesson|Test]]"): Promise<Board> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-figures-"));
  const store = new CanvasStore(async () => folder);
  const context: CanvasTurnContext = { thisTurnScreenshots: new Map(), findScreenshot: async () => null, screenshotImagePath: async () => null, drawingCanvas: { number: null } };
  const draw = async (marker: string) => {
    const outcome = marker.startsWith("[[canvas:") ? await store.applyCanvasMarker("chat", parseCanvasMarker(marker)!, context) : await store.applyDrawMarker("chat", parseDrawMarker(marker) ?? assert.fail(`${marker} doesn't parse`), context);
    if (outcome.kind === "ignored") assert.fail(`${marker}: ${outcome.reason}`);
    return outcome.kind === "closed" ? [] : outcome.skeletons;
  };
  await draw(opening);
  return { store, context, draw, close: () => fs.rm(folder, { recursive: true, force: true }) };
}

const partOf = (skeleton: ElementSkeleton) => (skeleton.customData as { cognifyPartOf?: string } | undefined)?.cognifyPartOf;

/** Everything in a figure is inside its panel, with real numbers and IDs of its own. */
function assertWellDrawn(skeletons: ElementSkeleton[], context: string): void {
  assert.equal(new Set(skeletons.map((skeleton) => skeleton.id)).size, skeletons.length, `${context}: IDs repeat`);
  const byId = new Map(skeletons.map((skeleton) => [skeleton.id, skeleton]));
  for (const skeleton of skeletons) {
    const points = (skeleton.points as number[][] | undefined) ?? [[0, 0]];
    for (const value of [skeleton.x, skeleton.y, ...points.flat()]) assert.ok(Number.isFinite(value), `${context}: ${skeleton.id} isn't at a number`);
    const panel = byId.get(partOf(skeleton) ?? "");
    if (!panel) continue;
    const [left, top, right, bottom] = [panel.x, panel.y, panel.x + Number(panel.width), panel.y + Number(panel.height)];
    const corners = skeleton.width === undefined ? points.map((point) => [skeleton.x + point[0], skeleton.y + point[1]]) : [[skeleton.x, skeleton.y], [skeleton.x + Number(skeleton.width), skeleton.y + Number(skeleton.height)]];
    for (const [x, y] of corners) assert.ok(x >= left - 1 && x <= right + 1 && y >= top - 1 && y <= bottom + 1, `${context}: ${skeleton.id} (${skeleton.type}) leaves its panel`);
  }
}

test("every example in Claude's instructions parses and draws", async () => {
  const prepText = Object.values(prepPrompts).flatMap((value) => (typeof value === "function" ? [String(value)] : []));
  const prepSource = await fs.readFile(path.resolve(import.meta.dirname, "../../src/prep/prepPrompts.ts"), "utf8").catch(() => prepText.join("\n"));
  for (const [source, text] of [["persona", buildCompanionSystemPrompt()], ["prep", prepSource.replaceAll("\\\\", "\\")]] as const) {
    const markers = [...text.matchAll(/\[\[(?:canvas|draw):[^\n]*?\]\](?!\])/g)].map((match) => match[0]);
    const figureMarkers = markers.filter((marker) => {
      const parsed = parseDrawMarker(marker);
      return parsed?.action === "figure" || parsed?.action === "part" || /:(?:plot|curve|tangent|area|vector|triangle|geometry|polygon|segment|angle|text|numberline|interval|jump|fractions|steps?|math|table|row|chart|venn|region|unitcircle|areamodel|point) /.test(marker);
    });
    assert.ok(figureMarkers.length >= 24, `${source}: only ${figureMarkers.length} figure examples found`);
    const board = await openBoard();
    for (const marker of figureMarkers) assertWellDrawn(await board.draw(marker), `${source} ${marker}`);
    await board.close();
  }
});

test("odd but legal figures stay inside their boxes", async () => {
  const boards = [
    ["[[draw:plot p|1000x^2|x=-3..3]]", "[[draw:point p|2,4000|high up]]", "[[draw:tangent p|1000x^2|2]]"],
    ["[[draw:plot p|0.001x|x=0..0.01]]"],
    ["[[draw:plot p|ln(x)|x=-5..5]]", "[[draw:area p|ln(x)|1..3|A]]", "[[draw:tangent p|ln(x)|-2|nowhere]]"],
    ["[[draw:plot p|x=100..200]]", "[[draw:point p|500,500|outside]]"],
    ["[[draw:plot p|5]]", "[[draw:curve p|x = 2]]"],
    ["[[draw:geometry g|]]"],
    ["[[draw:geometry g|A very long title that goes on past the drawing itself]]", "[[draw:polygon g|0,0 1,0 0.5,20|labels=A,B,C|sides=a long side label,another long one,third]]"],
    ["[[draw:triangle t|1,1,1]]"],
    ["[[draw:numberline n|0..1]]", "[[draw:point n|0.25|1/4]]", "[[draw:interval n|x > 0.5]]"],
    ["[[draw:numberline n|-100..100]]", "[[draw:jump n|-80 > 90]]"],
    ["[[draw:fractions f|0/5, 24/24, 7/3, 1/1]]"],
    ["[[draw:fractions f|0/5, 24/24, 7/3, 1/1|style=pie]]"],
    ["[[draw:chart c|A=-5, B=3, C=0]]"],
    ["[[draw:chart c|A=0|style=pie]]"],
    ["[[draw:chart c|A=0.02, B=0.05|style=line]]"],
    ["[[draw:table t|one]]", "[[draw:row t|a, b, c, d]]"],
    ["[[draw:steps s|]]", "[[draw:step s|\\begin{aligned}x &= 1\\\\y &= 2\\end{aligned}]]", "[[draw:step s|not \\real latex {|why]]", "[[draw:step s|Just words here]]"],
    ["[[draw:unitcircle u|0]]", "[[draw:unitcircle v|270]]", "[[draw:unitcircle w|-45]]"],
    ["[[draw:areamodel m|x|y]]"],
    ["[[draw:venn v|A, B, C]]", "[[draw:region v|A & B|3|shaded]]", "[[draw:region v|neither|9]]"],
  ];
  for (const markers of boards) {
    const board = await openBoard();
    for (const marker of markers) {
      // "x=100..200" alone is a window, so this plot has no curve: still a graph.
      assertWellDrawn(await board.draw(marker), marker);
    }
    await board.close();
  }
});

test("what can't be drawn is refused, not drawn wrong", () => {
  for (const marker of [
    "[[draw:plot f|banana]]",
    "[[draw:triangle t|1,2,9]]",
    "[[draw:triangle t|3,4]]",
    "[[draw:fractions f|1/0]]",
    "[[draw:fractions f|99/2]]",
    "[[draw:numberline n|five]]",
    "[[draw:interval n|somewhere]]",
    "[[draw:chart c|A, B]]",
    "[[draw:venn v|A]]",
    "[[draw:vector f|0,0]]",
    "[[draw:unitcircle u|lots]]",
    "[[draw:point|1,2]]",
  ]) assert.equal(parseDrawMarker(marker), null, marker);
  // With numbers it's still a mark on a screenshot.
  assert.equal(parseDrawMarker("[[draw:circle 3,1,120,80,480,300|Wheels]]")?.action, "mark");
  assert.equal(parseDrawMarker("[[draw:circle g|0,0|5]]")?.action, "part");
  // LaTeX's own bars don't split the marker.
  const step = parseDrawMarker("[[draw:step s|\\left|x\\right| = 3|size only]]");
  assert.ok(step?.action === "part" && step.part.kind === "step" && step.part.reason === "size only");
});

test("a figure's pieces arrive one by one, can be taken out, and go with it", async () => {
  const board = await openBoard();
  await board.draw("[[draw:plot f|x^2|x=-2..2]]");
  const withPoint = await board.draw("[[draw:point f|1,1|here]]");
  const pointId = withPoint.find((skeleton) => skeleton.id.startsWith("cognify:_f"))!.id;
  assert.equal(partOf(withPoint.find((skeleton) => skeleton.id === pointId)!), "cognify:f");
  // Written again, it's the same point.
  assert.equal((await board.draw("[[draw:point f|1,1|here]]")).length, withPoint.length);
  const stored = (await board.store.getActiveCanvas("chat"))!;
  const description = board.store.describeForClaude(stored.canvas, stored.scene, []);
  assert.match(description, /f \(a graph of x\^2, x −2 to 2\)/);
  assert.match(description, /in f: point \(1, 1\) "here" \(_f1\)/);
  const withoutPoint = await board.draw(`[[draw:remove ${pointId.replace("cognify:", "")}]]`);
  assert.ok(!withoutPoint.some((skeleton) => skeleton.id.startsWith(pointId)));
  await board.draw("[[draw:point f|0,0]]");
  assert.deepEqual(await board.draw("[[draw:remove f]]"), [], "its points go with it");
  await board.close();
});

test("cut off before the voice reached it, a piece waits and comes back when it's written again", async () => {
  const board = await openBoard();
  const drawn = await board.draw("[[draw:steps s|Solve]]");
  await board.draw("[[draw:step s|2x = 8|subtract 3]]");
  const { hiddenDescriptions } = await board.store.reconcileHiddenElements("chat", { openCanvasNumber: 1, appliedClaudeElementIds: drawn.map((skeleton) => skeleton.id), shownCanvasNumbers: [1] });
  assert.equal(hiddenDescriptions.length, 1);
  assert.match(hiddenDescriptions[0], /step 2x = 8/);
  board.context.drawingCanvas.number = 1;
  const shown = (await board.store.getCanvas("chat", 1))!.skeletons;
  assert.ok(!shown.some((skeleton) => skeleton.id.startsWith("cognify:_f")));
  assert.ok((await board.draw("[[draw:step s|2x = 8|subtract 3]]")).some((skeleton) => skeleton.id === "cognify:_f1"));
  await board.close();
});

test("dragged and pulled bigger, a figure is the same picture somewhere else", async () => {
  const board = await openBoard();
  const before = await board.draw("[[draw:plot f|x^2|x=-2..2]]");
  const panel = before.find((skeleton) => skeleton.id === "cognify:f")!;
  const width = Number(panel.width);
  const height = Number(panel.height);
  await board.store.saveScene("chat", 1, { elements: [] }, null, true, [{ kind: "moved", id: "cognify:f", x: 500, y: 300, width: width * 1.5, height: height * 1.5, resized: true }], 1);
  const after = (await board.store.getCanvas("chat", 1))!.skeletons;
  assertWellDrawn(after, "scaled");
  const movedPanel = after.find((skeleton) => skeleton.id === "cognify:f")!;
  assert.ok(Math.abs(movedPanel.x - 500) < 1 && Math.abs(Number(movedPanel.width) - width * 1.5) < 2);
  const placeOf = (skeletons: ElementSkeleton[], box: ElementSkeleton) => skeletons.filter((skeleton) => partOf(skeleton)).map((skeleton) => (skeleton.x - box.x) / Number(box.width));
  placeOf(after, movedPanel).forEach((place, index) => assert.ok(Math.abs(place - placeOf(before, panel)[index]) < 0.01));
  await board.close();
});

test("figures sit clear of each other, in order, and only on a board", async () => {
  const board = await openBoard("[[canvas:new board|No layout named]]");
  let skeletons: ElementSkeleton[] = [];
  for (const marker of ["[[draw:plot a|x]]", "[[draw:plot b|x^2]]", "[[draw:plot c|x^3]]", "[[draw:fractions d|1/2]]", "[[draw:node n|A plain box]]"]) skeletons = await board.draw(marker);
  const boxes = ["a", "b", "c", "d", "n"].map((name) => skeletons.find((skeleton) => skeleton.id === `cognify:${name}`)!);
  boxes.forEach((first, index) => boxes.slice(index + 1).forEach((second) => {
    const apart = first.x + Number(first.width) <= second.x || second.x + Number(second.width) <= first.x || first.y + Number(first.height) <= second.y || second.y + Number(second.height) <= first.y;
    assert.ok(apart, `${first.id} and ${second.id} overlap`);
  }));
  assert.ok(boxes[1].y > boxes[0].y && boxes[1].x === boxes[0].x, "the second graph is under the first");
  const outcome = await board.store.applyDrawMarker("chat", parseDrawMarker("[[draw:step a|x = 1]]")!, board.context);
  assert.ok(outcome.kind === "ignored" && /doesn't go in a/.test(outcome.reason));
  await board.close();
});

test("a closing bracket in the wrong place is mended, so a step isn't lost", async () => {
  const { ReplyMarkerStreamParser } = await import("../src/replyMarkers.js");
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed("So.\n[[draw:step s|2^3 = 8|three 2s]|res"), ...parser.feed("ult]\nAnd on."), ...parser.finish()];
  const marker = pieces.find((piece) => piece.kind === "marker");
  assert.ok(marker?.kind === "marker" && marker.raw === "[[draw:step s|2^3 = 8|three 2s|result]]");
  assert.equal(pieces.filter((piece) => piece.kind === "text").map((piece) => (piece.kind === "text" ? piece.text : "")).join(""), "So.\n\nAnd on.");
});

test("a lesson board is a page of a fixed size: what's drawn keeps its place, shrinks a little, and then a fresh page starts", async () => {
  const board = await openBoard();
  type Placed = { name: string; page: { index: number; x: number; y: number; width: number; height: number }; scale: number; x: number; y: number; width: number; height: number };
  const placed = (skeletons: ElementSkeleton[]): Placed[] =>
    skeletons.flatMap((skeleton) => {
      const data = skeleton.customData as { cognifyPage?: Placed["page"]; cognifyScale?: number } | undefined;
      return data?.cognifyPage ? [{ name: skeleton.id, page: data.cognifyPage, scale: data.cognifyScale ?? 1, x: skeleton.x, y: skeleton.y, width: Number(skeleton.width), height: Number(skeleton.height) }] : [];
    });
  const markers: string[] = [];
  for (let index = 1; index <= 5; index++) {
    markers.push(`[[draw:table t${index}|point, distance one, distance two, cluster|title=Round ${index}]]`, ...["A, 1, 2, 1", "B, 3, 4, 2", "C, 5, 6, 1", "D, 7, 8, 2", "E, 9, 1, 1"].map((row) => `[[draw:row t${index}|${row}]]`));
    markers.push(`[[draw:plot p${index}|x^2|x=-3..3]]`, `[[draw:steps s${index}|Round ${index}]]`, `[[draw:step s${index}|x = ${index}|the mean]]`);
  }
  let before: Placed[] = [];
  let pageCount = 0;
  for (const marker of markers) {
    const now = placed(await board.draw(marker));
    for (const figure of now) {
      const { page } = figure;
      assert.deepEqual([page.width, page.height, page.y], [1120, 880, 0], "every page is the same size");
      assert.ok(figure.x >= page.x && figure.y >= page.y && figure.x + figure.width <= page.x + page.width + 0.01 && figure.y + figure.height <= page.y + page.height + 0.01, `${figure.name} is on its page`);
      assert.ok(figure.scale >= 0.72, `${figure.name} is still readable`);
    }
    for (const earlier of before) {
      const later = now.find((figure) => figure.name === earlier.name)!;
      if (marker.includes(` ${earlier.name.slice("cognify:".length)}|`)) continue; // still being written
      assert.equal(later.page.index, earlier.page.index, `${marker}: ${earlier.name} stays on its page`);
      assert.ok(later.scale <= earlier.scale, "nothing grows back");
      if (later.scale === earlier.scale) assert.ok(Math.abs(later.x - earlier.x) < 0.01 && Math.abs(later.y - earlier.y) < 0.01, `${marker}: ${earlier.name} doesn't move`);
    }
    pageCount = Math.max(pageCount, ...now.map((figure) => figure.page.index + 1));
    before = now;
  }
  assert.ok(pageCount >= 2 && pageCount <= 5, `${pageCount} pages for 15 figures`);
  const withNote = placed(await board.draw("[[draw:note p1|The lowest point is at zero]]"));
  assert.deepEqual(withNote, before, "a note added later moves no figure");
  await board.close();
});

test("figures go around what the user drew, and a dragged one leaves the rest alone", async () => {
  const node = (name: string, order: number, pinnedCenter: { x: number; y: number } | null = null) => ({ name, label: "", shape: "rectangle" as const, color: null, parent: null, isColumn: false, addedOrder: order, pinnedCenter, figure: { kind: "plane" as const, title: null, x: parseRange("-2..2"), y: null, hasAxes: true, curves: ["x"] } });
  const diagram = (nodes: ReturnType<typeof node>[]) => ({ title: "T", layout: "lesson" as const, direction: "right" as const, theme: "dark" as const, nodes, edges: [], extras: [] });
  const first = layoutCanvas(diagram([node("a", 1), node("b", 2)]));
  const sketch = { name: "u1", x: 20, y: 500, width: 200, height: 120, label: null };
  const around = layoutCanvas(diagram([node("a", 1), node("b", 2)]), [sketch]);
  for (const name of ["a", "b"]) assert.ok(!rectsOverlap(around.boxesByName.get(name)!, sketch), `${name} is clear of the user's drawing`);
  const dragged = layoutCanvas(diagram([node("a", 1, { x: 850, y: 600 }), node("b", 2)]));
  assert.deepEqual(dragged.boxesByName.get("b"), first.boxesByName.get("b"), "the other figure stays where it was");
});
