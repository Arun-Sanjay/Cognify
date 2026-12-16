// The board's figures in a real browser, from the markers Claude writes
// (canvasGallery.mjs), with a picture of every board to look at.
//
//   npm run check:figures      (after npm run build here and in ../bridge)
//   COGNIFY_CANVAS_CHECK_OUTPUT=/some/folder npm run check:figures

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boards } from "./canvasGallery.mjs";
import { openCanvasPage, runMarkers, showBoard } from "./renderBoards.mjs";

const outputDirectory = process.env.COGNIFY_CANVAS_CHECK_OUTPUT ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "output");
await mkdir(outputDirectory, { recursive: true });
let failures = 0;
function record(name, passed, detail = "") {
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const { page, errors, close } = await openCanvasPage();

/** The scene as Excalidraw really measured it. */
const sceneBoxes = () =>
  page.evaluate(() =>
    window.cognifyCanvas.getScene().elements.map((element) => {
      const points = element.points ?? [];
      const xs = points.length > 0 ? points.map((point) => element.x + point[0]) : [element.x, element.x + element.width];
      const ys = points.length > 0 ? points.map((point) => element.y + point[1]) : [element.y, element.y + element.height];
      return { id: element.id, type: element.type, text: element.text, opacity: element.opacity, partOf: element.customData?.cognifyPartOf ?? null, fileId: element.fileId ?? null, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    }),
  );

for (const board of boards) {
  const changes = await runMarkers(board.markers);
  const problems = changes.filter((change) => change.problem).map((change) => `${change.marker}: ${change.problem}`);
  await showBoard(page, board.name, changes.at(-1).skeletons);
  await page.screenshot({ path: path.join(outputDirectory, `figure-${board.name}.png`) });
  const boxes = await sceneBoxes();
  const panels = new Map(boxes.filter((box) => box.type === "rectangle").map((box) => [box.id, box]));
  for (const box of boxes) {
    const panel = panels.get(box.partOf);
    if (panel && (box.left < panel.left - 2 || box.right > panel.right + 2 || box.top < panel.top - 2 || box.bottom > panel.bottom + 2)) problems.push(`${box.id} "${box.text ?? box.type}" leaves its box`);
  }
  const labels = boxes.filter((box) => box.partOf && (box.type === "text" || box.type === "image"));
  labels.forEach((first, index) =>
    labels.slice(index + 1).forEach((second) => {
      const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
      const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
      if (first.partOf === second.partOf && width > 3 && height > 4) problems.push(`"${first.text ?? first.id}" and "${second.text ?? second.id}" overlap by ${width.toFixed(0)}×${height.toFixed(0)}`);
    }),
  );
  record(`${board.name}: every marker draws, nothing leaves its box or covers another label`, problems.length === 0, problems.slice(0, 4).join("; ") || `${boxes.length} elements`);
}

// Built up as Claude talks: each change animates, and ends exactly where the finished board is.
const lesson = await runMarkers(boards[0].markers);
await page.evaluate((config) => window.cognifyCanvas.load(config), { canvasKey: "build#1", mode: "board", theme: "dark", scene: null, skeletons: [] });
let slowestFrame = 0;
let sawPartialCurve = false;
for (const change of lesson.slice(1)) {
  const frames = await page.evaluate(
    (update) =>
      new Promise((resolve) => {
        const result = { longestFrame: 0, partial: false };
        const curve = update.skeletons.filter((skeleton) => skeleton.type === "line" && (skeleton.points?.length ?? 0) > 20).map((skeleton) => [skeleton.id, skeleton.points.length]);
        const lengths = new Map(curve);
        window.cognifyCanvas.applyClaudeElements(update);
        const startedAt = performance.now();
        let last = startedAt;
        const step = (now) => {
          result.longestFrame = Math.max(result.longestFrame, now - last);
          last = now;
          if (window.cognifyCanvas.getScene().elements.some((element) => lengths.has(element.id) && element.points.length < lengths.get(element.id) - 2)) result.partial = true;
          if (now - startedAt < 1250) requestAnimationFrame(step);
          else resolve(result);
        };
        requestAnimationFrame(step);
      }),
    { skeletons: change.skeletons, revealIds: change.revealIds },
  );
  slowestFrame = Math.max(slowestFrame, frames.longestFrame);
  sawPartialCurve ||= frames.partial;
}
const built = await sceneBoxes();
record("built up marker by marker, the board ends complete", built.length >= lesson.at(-1).skeletons.length && built.every((box) => box.opacity > 0), `${built.length} elements`);
record("curves draw themselves", sawPartialCurve);
record("the build-up stays smooth", slowestFrame < 140, `longest frame ${slowestFrame.toFixed(0)} ms`);

// The user's hands: a figure moves, scales and goes as one thing.
const dragFigure = async (from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await wait(700);
};
const triangle = (await runMarkers(["[[canvas:new board lesson|Drag me]]", "[[draw:triangle t|3,4,5|labels=A,B,C]]"])).at(-1);
await showBoard(page, "drag", triangle.skeletons);
const onScreen = await page.evaluate(() => {
  const panel = window.cognifyCanvas.getScene().elements.find((element) => element.id === "cognify:t");
  const state = window.cognifyCanvas.api.getAppState();
  return { x: (panel.x + 14 + state.scrollX) * state.zoom.value, y: (panel.y + 14 + state.scrollY) * state.zoom.value, left: panel.x, top: panel.y, zoom: state.zoom.value };
});
await page.evaluate(() => (window.cognifyCanvasMessages = []));
await dragFigure(onScreen, { x: onScreen.x + 120, y: onScreen.y + 60 });
const moved = await page.evaluate(() => ({
  boxes: window.cognifyCanvas.getScene().elements.map((element) => ({ id: element.id, x: element.x, y: element.y })),
  changes: window.cognifyCanvasMessages.filter((message) => message.kind === "sceneChanged").flatMap((message) => message.userChanges),
}));
const shiftOf = (id) => {
  const before = triangle.skeletons.find((skeleton) => skeleton.id === id);
  const after = moved.boxes.find((box) => box.id === id);
  return { x: after.x - before.x, y: after.y - before.y };
};
const panelShift = shiftOf("cognify:t");
const shape = triangle.skeletons.find((skeleton) => skeleton.id === "cognify:_f1");
const shapeShift = shiftOf(shape.id);
record("dragged, everything in a figure moves with it", Math.abs(panelShift.x * onScreen.zoom - 120) < 6 && Math.abs(panelShift.x - shapeShift.x) < 0.5 && Math.abs(panelShift.y - shapeShift.y) < 0.5, JSON.stringify(panelShift));
record("and only the figure is reported as moved", moved.changes.length > 0 && moved.changes.every((change) => change.id === "cognify:t" && change.kind === "moved"), `${moved.changes.length} records`);

// Claude adds to it before the bridge has heard about the drag: it's drawn where the user put it.
await page.evaluate((skeletons) => window.cognifyCanvas.applyClaudeElements({ skeletons, revealIds: [] }), triangle.skeletons);
await wait(700);
const kept = await page.evaluate((id) => {
  const element = window.cognifyCanvas.getScene().elements.find((candidate) => candidate.id === id);
  return { x: element.x, y: element.y };
}, shape.id);
record("a change Claude made meanwhile keeps it there, contents too", Math.abs(kept.x - shape.x - panelShift.x) < 0.5, JSON.stringify(kept));

await page.evaluate(() => (window.cognifyCanvasMessages = []));
await page.keyboard.press("Backspace");
await wait(700);
const erased = await page.evaluate(() => ({ left: window.cognifyCanvas.getScene().elements.filter((element) => element.id.startsWith("cognify:t") || element.id.startsWith("cognify:_f")).length, changes: window.cognifyCanvasMessages.filter((message) => message.kind === "sceneChanged").flatMap((message) => message.userChanges) }));
record("erased, it goes whole", erased.left === 0 && erased.changes.length === 1 && erased.changes[0].kind === "erased", JSON.stringify(erased));
await page.evaluate(() => window.cognifyCanvas.undo());
await wait(700);
record("undo brings it all back", (await page.evaluate(() => window.cognifyCanvas.getScene().elements.filter((element) => element.customData?.cognifyPartOf === "cognify:t").length)) >= 5);

// What Claude sees, and what's saved.
await showBoard(page, "export", lesson.at(-1).skeletons);
const exported = await page.evaluate(() => window.cognifyCanvas.exportPNG(1400));
await writeFile(path.join(outputDirectory, "figure-export.png"), Buffer.from(exported, "base64"));
record("the picture for Claude has the figures in it", exported.length > 40_000, `${Math.round(exported.length / 1024)} KB base64`);
const saved = await page.evaluate(() => {
  const scene = window.cognifyCanvas.getScene();
  const used = scene.elements.filter((element) => element.type === "image").map((element) => element.fileId);
  return { used: used.length, missing: used.filter((fileId) => !scene.files[fileId]).length, leftover: scene.elements.filter((element) => "cognifyImageDataURL" in element).length };
});
record("every typeset formula is saved with the board", saved.used > 5 && saved.missing === 0 && saved.leftover === 0, JSON.stringify(saved));
record("no errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));

await close();
console.log(`\n${failures === 0 ? "All figure checks passed" : `${failures} failed`}. Pictures: ${outputDirectory}`);
process.exit(failures === 0 ? 0 : 1);
