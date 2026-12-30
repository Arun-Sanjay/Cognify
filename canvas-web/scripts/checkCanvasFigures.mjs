// The board's figures in a real browser, from the markers Claude writes
// (canvasGallery.mjs), with a picture of every board to look at.
//
//   npm run check:figures      (after npm run build here and in ../bridge)
//   COGNIFY_CANVAS_CHECK_OUTPUT=/some/folder npm run check:figures

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boards, longLesson } from "./canvasGallery.mjs";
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
// The view: a lesson is taught on a page that keeps its size, and a view the user takes is theirs.
const long = (await runMarkers(longLesson)).slice(1);
const view = () =>
  page.evaluate(() => {
    const { scrollX, scrollY, zoom, width, height } = window.cognifyCanvas.api.getAppState();
    return { scrollX, scrollY, zoom: zoom.value, width, height, controls: document.querySelector(".cognify-board-controls")?.innerText.replace(/\s+/g, " ") ?? "" };
  });
const draw = async (change, settle = 1000) => {
  await page.evaluate((update) => window.cognifyCanvas.applyClaudeElements(update), { skeletons: change.skeletons, revealIds: change.revealIds });
  await wait(settle);
};
const openEmpty = (key) => page.evaluate((canvasKey) => window.cognifyCanvas.load({ canvasKey, mode: "board", theme: "dark", scene: null, skeletons: [] }), key);
const panel = (name) =>
  page.evaluate((id) => {
    const { scrollX, scrollY, zoom } = window.cognifyCanvas.api.getAppState();
    const box = window.cognifyCanvas.getScene().elements.find((element) => element.id === id);
    return { x: (box.x + scrollX) * zoom.value, y: (box.y + scrollY) * zoom.value, width: box.width * zoom.value };
  }, `cognify:${name}`);
await openEmpty("view#1");
const zooms = new Set();
const places = new Set();
for (const change of long) {
  await draw(change, 60);
  const now = await view();
  if (change !== long[0]) zooms.add(now.zoom.toFixed(3));
}
await wait(1000);
for (const name of ["data", "plot2"]) {
  const box = await panel(name);
  places.add(`${name} ${box.x >= 0 && box.x + box.width <= (await view()).width}`);
}
record("a long lesson never zooms out", zooms.size === 1, `zoom ${[...zooms].join(", ")}`);
record("it turns to a fresh page instead", /Page 2 of 2/.test((await view()).controls) && places.has("plot2 true") && places.has("data false"), `${(await view()).controls}; ${[...places].join(", ")}`);
await page.screenshot({ path: path.join(outputDirectory, "view-second-page.png") });

await openEmpty("view#2");
const firstTable = long.findIndex((change) => /draw:math rules/.test(change.marker));
for (const change of long.slice(0, firstTable + 1)) await draw(change, 60);
await wait(900);
const { width: paneWidth } = await view();
await page.mouse.move(Math.min(220, paneWidth / 3), 220);
await page.keyboard.down("Control");
for (let notch = 0; notch < 6; notch++) await page.mouse.wheel({ deltaY: -60 });
await page.keyboard.up("Control");
await wait(300);
const zoomedIn = await view();
const tableBefore = await panel("data");
for (const change of long.slice(firstTable + 1)) await draw(change, 60);
await wait(1000);
const afterMore = await view();
const tableAfter = await panel("data");
record("zoomed in by the user, the board offers a way back", zoomedIn.controls.includes("Follow Cognify"), zoomedIn.controls);
record("and stays on what they're looking at while Cognify draws on", Math.abs(tableAfter.x - tableBefore.x) < 2 && Math.abs(tableAfter.y - tableBefore.y) < 2 && Math.abs(tableAfter.width - tableBefore.width) < 3, `${JSON.stringify(tableBefore)} → ${JSON.stringify(tableAfter)}, ${afterMore.controls}`);
await page.screenshot({ path: path.join(outputDirectory, "view-held.png") });
await page.click(".cognify-follow");
await wait(900);
const followed = await view();
record("Follow Cognify goes to the page being drawn on", !followed.controls.includes("Follow") && /Page 2 of 2/.test(followed.controls) && Math.abs(followed.zoom - Number([...zooms][0])) < 0.002, `${followed.controls}, zoom ${followed.zoom.toFixed(3)}`);
await page.click('.cognify-board-controls button[aria-label="Previous page"]');
await wait(900);
record("turning back a page stays there too", /Page 1 of 2.*Follow Cognify/.test((await view()).controls), (await view()).controls);
await page.setViewport({ width: 700, height: 620, deviceScaleFactor: 2 });
await wait(400);
await page.click(".cognify-follow");
await wait(900);
const narrow = await panel("plot2");
record("in a smaller pane the whole page still fits", narrow.x >= 0 && narrow.x + narrow.width <= 700, JSON.stringify(narrow));
await page.setViewport({ width: 1180, height: 800, deviceScaleFactor: 2 });
await wait(300);

// The user's ink on a figure stays on it when the figure is made smaller.
await openEmpty("view#3");
const beforeShrink = long.slice(0, firstTable + 1);
for (const change of beforeShrink) await draw(change, 40);
await wait(900);
const inkOn = await page.evaluate(() => {
  const api = window.cognifyCanvas;
  const table = api.getScene().elements.find((element) => element.id === "cognify:data");
  const ink = { id: "ink", type: "ellipse", x: table.x + 100, y: table.y + 100, width: 60, height: 30, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 7, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: null };
  api.api.updateScene({ elements: [...api.api.getSceneElements(), ink] });
  return { width: table.width };
});
for (const change of long.slice(firstTable + 1)) await draw(change, 40);
await wait(900);
const inkAfter = await page.evaluate(() => {
  const elements = window.cognifyCanvas.getScene().elements;
  const table = elements.find((element) => element.id === "cognify:data");
  const ink = elements.find((element) => element.id === "ink");
  return { tableWidth: table.width, dx: ink.x - table.x, dy: ink.y - table.y, width: ink.width };
});
const shrunk = inkAfter.tableWidth / inkOn.width;
record("the user's ink on a figure shrinks and stays with it", shrunk < 0.95 && Math.abs(inkAfter.dx - 100 * shrunk) < 1 && Math.abs(inkAfter.dy - 100 * shrunk) < 1 && Math.abs(inkAfter.width - 60 * shrunk) < 1, `${shrunk.toFixed(2)}× ${JSON.stringify(inkAfter)}`);

// Teach on the Board: the full-screen stage (a 1512 × 982 display less its 72-point bar) and the wide page its boards get.
const stagePane = { width: 1512, height: 910 };
await page.setViewport({ ...stagePane, deviceScaleFactor: 2 });
await wait(400);
const pageOnScreen = () =>
  page.evaluate(() => {
    const { scrollX, scrollY, zoom } = window.cognifyCanvas.api.getAppState();
    const pages = window.cognifyCanvas.getScene().elements.map((element) => element.customData?.cognifyPage).filter(Boolean);
    const shown = pages.sort((first, second) => second.index - first.index)[0];
    return shown ? { index: shown.index, width: shown.width, height: shown.height, left: (shown.x + scrollX) * zoom.value, top: (shown.y + scrollY) * zoom.value, right: (shown.x + shown.width + scrollX) * zoom.value, bottom: (shown.y + shown.height + scrollY) * zoom.value, zoom: zoom.value } : null;
  });
const stageLesson = (await runMarkers(longLesson, { pagePreset: "stage" })).slice(1);
const stagePages = new Set(stageLesson.flatMap((change) => change.skeletons.map((skeleton) => skeleton.customData?.cognifyPage).filter(Boolean).map((shown) => `${shown.width}×${shown.height}`)));
record("a board made on the stage has the stage's wide page", stagePages.size === 1 && stagePages.has("1280×732"), [...stagePages].join(", "));
await openEmpty("stage#1");
const stageZooms = new Set();
for (const change of stageLesson) {
  await draw(change, 60);
  if (change !== stageLesson[0]) stageZooms.add((await view()).zoom.toFixed(3));
}
await wait(1000);
const expectedStageZoom = Math.min((stagePane.width - 44) / 1280, (stagePane.height - 22 - 50) / 732);
const stageShown = await pageOnScreen();
record("the stage's page fills the full-screen pane at one zoom", stageZooms.size === 1 && Math.abs(Number([...stageZooms][0]) - expectedStageZoom) < 0.01, `zoom ${[...stageZooms].join(", ")}, expected ${expectedStageZoom.toFixed(3)}`);
record("and all of it is on screen", stageShown && stageShown.left >= 0 && stageShown.top >= 0 && stageShown.right <= stagePane.width && stageShown.bottom <= stagePane.height, JSON.stringify(stageShown));
await page.screenshot({ path: path.join(outputDirectory, "stage-long-lesson.png") });
await openEmpty("stage#2");
const stageStart = stageLesson.slice(0, stageLesson.findIndex((change) => /draw:math rules/.test(change.marker)) + 1);
for (const change of stageStart) await draw(change, 60);
await wait(900);
const [stageTable, stageRules] = [await panel("data"), await panel("rules")];
record("on the wide page the next figure goes beside the first", stageRules.x >= stageTable.x + stageTable.width, `${JSON.stringify(stageTable)} then ${JSON.stringify(stageRules)}`);
await page.screenshot({ path: path.join(outputDirectory, "stage-first-page.png") });
for (const board of boards.filter((candidate) => candidate.markers[0].includes("board lesson")).slice(0, 3)) {
  await openEmpty(`stage-${board.name}`);
  for (const change of await runMarkers(board.markers, { pagePreset: "stage" })) await draw(change, 40);
  await wait(900);
  await page.screenshot({ path: path.join(outputDirectory, `stage-${board.name}.png`) });
}
// A board made in the window keeps its page on the stage, only with more margin.
await openEmpty("stage#window-board");
for (const change of long) await draw(change, 40);
await wait(900);
const windowBoardOnStage = await pageOnScreen();
record("a window board shown on the stage still fits whole", windowBoardOnStage && windowBoardOnStage.width === 1120 && windowBoardOnStage.left >= 0 && windowBoardOnStage.top >= 0 && windowBoardOnStage.right <= stagePane.width && windowBoardOnStage.bottom <= stagePane.height, JSON.stringify(windowBoardOnStage));
await page.setViewport({ width: 1180, height: 800, deviceScaleFactor: 2 });
await wait(300);

record("no errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));

await close();
console.log(`\n${failures === 0 ? "All figure checks passed" : `${failures} failed`}. Pictures: ${outputDirectory}`);
process.exit(failures === 0 ? 0 : 1);
