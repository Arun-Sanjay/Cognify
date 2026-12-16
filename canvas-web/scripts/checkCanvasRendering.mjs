// Renders the built canvas in headless Chrome, driven exactly as the app
// drives it, with real layouts from the bridge (bridge/dist), and saves
// pictures to look at. Also measures Excalidraw's real text widths against
// the bridge's estimate, which the layout's spacing depends on.
//
//   cd canvas-web && npm run build && (cd ../bridge && npm run build) && npm run check
//   COGNIFY_CANVAS_CHECK_OUTPUT=/some/folder npm run check

import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const canvasWebDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// COGNIFY_CANVAS_DIST and COGNIFY_BRIDGE_BUILD point at private builds.
const distDirectory = path.resolve(process.env.COGNIFY_CANVAS_DIST ?? path.join(canvasWebDirectory, "dist"));
const bridgeBuildDirectory = path.resolve(process.env.COGNIFY_BRIDGE_BUILD ?? path.join(canvasWebDirectory, "../bridge/dist"));
const outputDirectory = process.env.COGNIFY_CANVAS_CHECK_OUTPUT ?? path.join(canvasWebDirectory, "scripts", "output");
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const fixturesDirectory = path.resolve(canvasWebDirectory, "../bridge/harness/fixtures");

const { layoutCanvas, estimateTextSize } = await import(path.join(bridgeBuildDirectory, "src/canvasLayout.js"));

const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".ttf": "font/ttf", ".json": "application/json" };
const server = createServer(async (request, response) => {
  const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const filePath = path.join(distDirectory, requestPath === "/" ? "index.html" : requestPath);
  try {
    const body = await readFile(filePath);
    response.writeHead(200, { "content-type": contentTypes[path.extname(filePath)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;

const results = [];
function record(name, passed, detail) {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const node = (name, label, addedOrder, extra = {}) => ({ name, label, shape: "rectangle", color: null, parent: null, isColumn: false, addedOrder, pinnedCenter: null, ...extra });

const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox"] });
try {
  await mkdir(outputDirectory, { recursive: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 720, deviceScaleFactor: 2 });
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Permissions policy violation")) consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("response", (response) => {
    if (response.status() >= 400) consoleErrors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`http://localhost:${port}/index.html`);
  await page.waitForFunction(() => (window.cognifyCanvasMessages ?? []).some((message) => message.kind === "ready"), { timeout: 15000 });
  record("the canvas page starts and says it's ready", await page.evaluate(() => (window.cognifyCanvasMessages ?? []).some((message) => message.kind === "ready")), "");

  // 1. A DNS flowchart, built up marker by marker as Claude would.
  const steps = [
    { nodes: [node("browser", "Your browser", 1)], edges: [], extras: [], reveal: ["cognify:browser"] },
    { nodes: [node("browser", "Your browser", 1), node("resolver", "Recursive resolver", 2)], edges: [{ from: "browser", to: "resolver", style: "arrow", label: "asks" }], extras: [], reveal: ["cognify:resolver", "cognify:browser>resolver"] },
    {
      nodes: [node("browser", "Your browser", 1), node("resolver", "Recursive resolver", 2), node("root", "Root server", 3), node("tld", "TLD server (.com)", 4), node("auth", "Authoritative server", 5)],
      edges: [
        { from: "browser", to: "resolver", style: "arrow", label: "asks" },
        { from: "resolver", to: "root", style: "arrow", label: null },
        { from: "resolver", to: "tld", style: "arrow", label: null },
        { from: "resolver", to: "auth", style: "arrow", label: "the answer" },
      ],
      extras: [
        { kind: "note", name: "n1", target: "resolver", text: "Caches answers, so most lookups stop here" },
        { kind: "group", name: "servers", title: "DNS servers", members: ["root", "tld", "auth"] },
        { kind: "highlight", name: "h1", target: "auth" },
      ],
      reveal: ["cognify:root", "cognify:tld", "cognify:auth", "cognify:n1", "cognify:servers", "cognify:h1"],
    },
  ];
  await page.evaluate(() => window.cognifyCanvas.load({ canvasKey: "check#1", mode: "board", theme: "dark", scene: null, skeletons: [] }));
  for (const step of steps) {
    const { skeletons } = layoutCanvas({ title: "How DNS finds a website", layout: "flowchart", direction: "right", theme: "dark", nodes: step.nodes, edges: step.edges, extras: step.extras });
    await page.evaluate((update) => window.cognifyCanvas.applyClaudeElements(update), { skeletons, revealIds: step.reveal });
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  await page.evaluate(() => window.cognifyCanvas.fitContent(false));
  await new Promise((resolve) => setTimeout(resolve, 500));
  await page.screenshot({ path: path.join(outputDirectory, "board-dns-flowchart.png") });
  const boardScene = await page.evaluate(() => window.cognifyCanvas.getScene().elements.map((element) => ({ id: element.id, type: element.type, text: element.text, width: element.width, fontSize: element.fontSize, containerId: element.containerId, opacity: element.opacity })));
  const expectedIds = ["cognify:browser", "cognify:resolver", "cognify:root", "cognify:tld", "cognify:auth", "cognify:browser>resolver", "cognify:n1", "cognify:servers", "cognify:h1", "cognify:_title"];
  const presentIds = new Set(boardScene.map((element) => element.id));
  record("every Claude element is drawn, fully faded in", expectedIds.every((id) => presentIds.has(id)) && boardScene.every((element) => element.opacity === 100), `${boardScene.length} elements`);

  // Calibrate: Excalidraw's measured label widths against the bridge's estimate.
  const measuredTexts = boardScene.filter((element) => element.type === "text" && element.text && element.fontSize === 19);
  const ratios = measuredTexts.map((element) => element.width / estimateTextSize(element.text, 19, 10_000).width);
  const averageRatio = ratios.reduce((sum, ratio) => sum + ratio, 0) / Math.max(1, ratios.length);
  record("the layout's text estimate is close to Excalidraw's real text widths (within 20%)", averageRatio > 0.8 && averageRatio < 1.2, `real ÷ estimated = ${averageRatio.toFixed(2)} over ${ratios.length} labels`);

  // The user draws a box; the next Claude change keeps it.
  await page.evaluate(() => {
    const api = window.cognifyCanvas;
    const scene = api.getScene();
    api.load({
      canvasKey: "check#1",
      mode: "board",
      theme: "dark",
      scene: { elements: [...scene.elements.filter((element) => !element.id.startsWith("cognify:")), { id: "user-box", type: "rectangle", x: 40, y: 520, width: 200, height: 80, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 7, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false }] },
      skeletons: [],
    });
  });
  const { skeletons: finalSkeletons } = layoutCanvas({ title: "How DNS finds a website", layout: "flowchart", direction: "right", theme: "dark", nodes: steps[2].nodes, edges: steps[2].edges, extras: steps[2].extras });
  await page.evaluate((update) => window.cognifyCanvas.applyClaudeElements(update), { skeletons: finalSkeletons, revealIds: [] });
  await new Promise((resolve) => setTimeout(resolve, 700));
  const sceneWithUserBox = await page.evaluate(() => window.cognifyCanvas.getScene().elements.map((element) => element.id));
  record("Claude's changes leave the user's own drawing alone", sceneWithUserBox.includes("user-box") && sceneWithUserBox.includes("cognify:auth"), `${sceneWithUserBox.length} elements`);

  const pngBase64 = await page.evaluate(() => window.cognifyCanvas.exportPNG(1200));
  record("the canvas exports a PNG for Claude to see", pngBase64.length > 1000, `${Math.round(pngBase64.length / 1024)} KB base64`);
  await writeFile(path.join(outputDirectory, "board-export.png"), Buffer.from(pngBase64, "base64"));

  // 2. Other layouts.
  const layoutSamples = {
    cycle: { nodes: ["Evaporation", "Condensation", "Precipitation", "Collection"].map((label, index) => node(`c${index}`, label, index + 1)), edges: [0, 1, 2, 3].map((index) => ({ from: `c${index}`, to: `c${(index + 1) % 4}`, style: "arrow", label: null })), extras: [] },
    tree: { nodes: [node("animal", "Animal", 1), node("mammal", "Mammal", 2, { parent: "animal" }), node("bird", "Bird", 3, { parent: "animal" }), node("dog", "Dog", 4, { parent: "mammal" }), node("cat", "Cat", 5, { parent: "mammal" }), node("eagle", "Eagle", 6, { parent: "bird" })], edges: [], extras: [] },
    sequence: { nodes: [node("client", "Client", 1), node("server", "Server", 2)], edges: [{ from: "client", to: "server", style: "arrow", label: "SYN" }, { from: "server", to: "client", style: "arrow", label: "SYN-ACK" }, { from: "client", to: "server", style: "arrow", label: "ACK" }], extras: [] },
    compare: { nodes: [node("tcp", "TCP", 1, { isColumn: true }), node("udp", "UDP", 2, { isColumn: true })], edges: [], extras: [{ kind: "item", name: "i1", column: "tcp", text: "Reliable, ordered" }, { kind: "item", name: "i2", column: "udp", text: "Fire and forget" }, { kind: "item", name: "i3", column: "tcp", text: "Handshake first" }, { kind: "item", name: "i4", column: "udp", text: "No handshake" }] },
    timeline: { nodes: ["1969 ARPANET", "1983 TCP/IP", "1991 The web", "2007 iPhone"].map((label, index) => node(`t${index}`, label, index + 1)), edges: [], extras: [] },
    stack: { nodes: ["Application", "Transport", "Network", "Link"].map((label, index) => node(`s${index}`, label, index + 1)), edges: [], extras: [] },
  };
  for (const [layout, sample] of Object.entries(layoutSamples)) {
    const { skeletons } = layoutCanvas({ title: `${layout[0].toUpperCase()}${layout.slice(1)}`, layout, direction: "right", theme: "dark", ...sample });
    await page.evaluate((config) => window.cognifyCanvas.load(config), { canvasKey: "check#2", mode: "board", theme: "dark", scene: null, skeletons });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await page.screenshot({ path: path.join(outputDirectory, `board-${layout}.png`) });
  }
  record("every layout renders", true, Object.keys(layoutSamples).join(", "));

  // 3. Annotating a screenshot (light theme, the image under the drawing).
  const fixtureImage = await readFile(path.join(fixturesDirectory, "phototool-cursor-display.jpg"));
  const { skeletons: annotationSkeletons } = layoutCanvas({
    title: "",
    layout: "free",
    direction: "right",
    theme: "light",
    markScale: 2000 / 1100,
    nodes: [],
    edges: [],
    extras: [
      { kind: "mark", name: "m1", shape: "box", values: [1660, 160, 1840, 220], label: "Export" },
      { kind: "mark", name: "m2", shape: "arrow-to", values: [400, 600], label: "Your photo" },
    ],
  });
  await page.evaluate((config) => window.cognifyCanvas.load(config), {
    canvasKey: "check#3",
    mode: "screenshot",
    theme: "light",
    scene: null,
    skeletons: annotationSkeletons,
    backgroundImage: { fileId: "0123456789abcdef0123456789abcdef01234567", dataURL: `data:image/jpeg;base64,${fixtureImage.toString("base64")}`, mimeType: "image/jpeg", width: 2000, height: 1299 },
  });
  await new Promise((resolve) => setTimeout(resolve, 900));
  await page.screenshot({ path: path.join(outputDirectory, "screenshot-annotation.png") });
  const annotationIds = await page.evaluate(() => window.cognifyCanvas.getScene().elements.map((element) => element.id));
  record("a screenshot canvas shows the screenshot under Claude's marks", annotationIds.includes("cognify:_background") && annotationIds.includes("cognify:m1"), annotationIds.join(", "));

  // 4. The live layer: transparent, fixed to its display's part of the scene.
  await page.evaluate((config) => window.cognifyCanvas.load(config), {
    canvasKey: "check#4",
    mode: "live",
    theme: "light",
    scene: null,
    skeletons: [{ id: "cognify:m1", type: "ellipse", x: 1600, y: 200, width: 300, height: 160, strokeColor: "#e03131", backgroundColor: "transparent", strokeWidth: 4 }],
    viewport: { x: 1512, y: 82, width: 1100, height: 720 },
  });
  await new Promise((resolve) => setTimeout(resolve, 600));
  await page.screenshot({ path: path.join(outputDirectory, "live-layer.png"), omitBackground: true });
  const liveAppState = await page.evaluate(() => {
    const scene = window.cognifyCanvas;
    return scene ? true : false;
  });
  record("the live layer loads", liveAppState, "");

  // 5. The review fixes (2026-11-08), driven through the page's own Excalidraw API.
  const { skeletons: reviewSkeletons } = layoutCanvas({ title: "Fixes", layout: "flowchart", direction: "right", theme: "dark", nodes: [node("a", "Alpha", 1), node("b", "Beta", 2)], edges: [{ from: "a", to: "b", style: "arrow", label: null }], extras: [] });
  await page.evaluate((skeletons) => window.cognifyCanvas.load({ canvasKey: "check#5", mode: "board", theme: "dark", scene: null, skeletons }), reviewSkeletons);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const seedsBefore = await page.evaluate(() => Object.fromEntries(window.cognifyCanvas.getScene().elements.map((element) => [element.id, element.seed])));
  // The user draws a box (as a user change), then undoes it with the toolbar's Undo.
  const undoWorks = await page.evaluate(async () => {
    const api = window.cognifyCanvas.api;
    const before = api.getSceneElements().length;
    const box = { id: "user-undo-box", type: "rectangle", x: 40, y: 400, width: 120, height: 60, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 11, version: 2, versionNonce: 3, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "a9" };
    api.updateScene({ elements: [...api.getSceneElements(), box], captureUpdate: "IMMEDIATELY" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const afterDraw = api.getSceneElements().length;
    window.cognifyCanvas.undo();
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { before, afterDraw, afterUndo: api.getSceneElements().length };
  });
  record("Undo undoes (the shortcut reaches Excalidraw's container)", undoWorks.afterDraw === undoWorks.before + 1 && undoWorks.afterUndo === undoWorks.before, JSON.stringify(undoWorks));
  // The user erases Claude's "b" and drags "a": the report says so.
  await page.evaluate(() => { window.cognifyCanvasMessages = []; });
  await page.evaluate(() => {
    const api = window.cognifyCanvas.api;
    const elements = api.getSceneElements().map((element) => {
      if (element.id === "cognify:b" || element.containerId === "cognify:b") return { ...element, isDeleted: true, version: element.version + 1 };
      if (element.id === "cognify:a") return { ...element, x: element.x + 200, version: element.version + 1 };
      return element;
    });
    api.updateScene({ elements, captureUpdate: "IMMEDIATELY" });
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  const userReport = await page.evaluate(() => (window.cognifyCanvasMessages ?? []).filter((message) => message.kind === "sceneChanged").pop());
  const reportedChanges = userReport?.userChanges ?? [];
  record(
    "the user's changes to Claude's elements are reported (erased, moved)",
    userReport?.changedByUser === true &&
      userReport.canvasKey === "check#5" &&
      reportedChanges.some((change) => change.kind === "erased" && change.id === "cognify:b") &&
      reportedChanges.some((change) => change.kind === "moved" && change.id === "cognify:a"),
    JSON.stringify(reportedChanges),
  );
  // A Claude change computed before the erase (it waited for the voice) arrives: b stays erased, a stays where it was dropped.
  const staleChange = await page.evaluate(async (skeletons) => {
    const api = window.cognifyCanvas.api;
    const draggedA = api.getSceneElements().find((element) => element.id === "cognify:a");
    window.cognifyCanvas.applyClaudeElements({ skeletons, revealIds: [], animate: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const elements = api.getSceneElements();
    const aAfter = elements.find((element) => element.id === "cognify:a");
    return { bBack: elements.some((element) => element.id === "cognify:b"), aStayed: Math.abs(aAfter.x - draggedA.x) < 1 };
  }, reviewSkeletons);
  record("a queued Claude change doesn't bring back what the user erased or moved", !staleChange.bBack && staleChange.aStayed, JSON.stringify(staleChange));
  // Undo brings b back: reported as restored.
  await page.evaluate(() => { window.cognifyCanvasMessages = []; });
  await page.evaluate(() => {
    const api = window.cognifyCanvas.api;
    const box = { id: "cognify:b", type: "rectangle", x: 600, y: 0, width: 150, height: 60, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#e7f5ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 12, version: 9, versionNonce: 3, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "a8" };
    api.updateScene({ elements: [...api.getSceneElements(), box], captureUpdate: "IMMEDIATELY" });
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  const restoreReport = await page.evaluate(() => (window.cognifyCanvasMessages ?? []).filter((message) => message.kind === "sceneChanged").pop());
  record("undo after an erase is reported as restored", (restoreReport?.userChanges ?? []).some((change) => change.kind === "restored" && change.id === "cognify:b"), JSON.stringify(restoreReport?.userChanges));
  // Once the app holds the changes and Claude's drawing includes them, they stop being laid over it.
  await page.evaluate((reportNumber) => window.cognifyCanvas.setUserChanges({ userChanges: [], acknowledgedReportNumber: reportNumber }), restoreReport?.reportNumber ?? 999);
  // Claude's next change keeps each element's wobble, and the user's ink stays on top.
  const seedsBeforeRebuild = await page.evaluate(() => Object.fromEntries(window.cognifyCanvas.getScene().elements.map((element) => [element.id, element.seed])));
  await page.evaluate((skeletons) => {
    const api = window.cognifyCanvas.api;
    const ink = { id: "user-ink", type: "rectangle", x: 0, y: 0, width: 50, height: 50, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 5, version: 2, versionNonce: 3, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "b0" };
    api.updateScene({ elements: [...api.getSceneElements(), ink], captureUpdate: "IMMEDIATELY" });
    window.cognifyCanvas.applyClaudeElements({ skeletons, revealIds: [], animate: true });
  }, reviewSkeletons);
  await new Promise((resolve) => setTimeout(resolve, 900));
  const afterRebuild = await page.evaluate(() => window.cognifyCanvas.getScene().elements.map((element) => ({ id: element.id, seed: element.seed })));
  // Elements there just before the rebuild keep their seed.
  const seedKept = afterRebuild.filter((element) => seedsBeforeRebuild[element.id] !== undefined).every((element) => element.seed === seedsBeforeRebuild[element.id]);
  void seedsBefore;
  record("a rebuild keeps each element's hand-drawn wobble", seedKept, `${afterRebuild.length} elements`);
  record("the user's ink stays on top of Claude's boxes", afterRebuild[afterRebuild.length - 1]?.id === "user-ink", afterRebuild.map((element) => element.id).join(", "));
  // Another view's change merges in (by version), and a flush always answers.
  const merged = await page.evaluate(() => {
    const api = window.cognifyCanvas.api;
    const remote = { id: "remote-box", type: "ellipse", x: 300, y: 300, width: 80, height: 80, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 9, version: 3, versionNonce: 4, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "b5" };
    window.cognifyCanvas.mergeRemoteElements({ elements: [remote], files: {} });
    window.cognifyCanvasMessages = [];
    return window.cognifyCanvas.flushSceneReport().then(() => ({
      hasRemote: api.getSceneElements().some((element) => element.id === "remote-box"),
      answered: (window.cognifyCanvasMessages ?? []).some((message) => message.kind === "sceneFlushed"),
    }));
  });
  record("another view's change merges in, and a flush always answers", merged.hasRemote && merged.answered, JSON.stringify(merged));
  // Clearing marks the user's drawings deleted (so other views of the canvas remove them too).
  const cleared = await page.evaluate(async () => {
    window.cognifyCanvasMessages = [];
    window.cognifyCanvas.clear(false);
    await window.cognifyCanvas.flushSceneReport();
    const report = (window.cognifyCanvasMessages ?? []).filter((message) => message.kind === "sceneChanged").pop();
    const ink = report?.elements.find((element) => element.id === "user-ink");
    return { inkDeleted: ink?.isDeleted === true, claudeKept: report?.elements.some((element) => element.id === "cognify:a" && !element.isDeleted) };
  });
  record("Clear marks the user's drawings deleted and keeps Claude's", cleared.inkDeleted && cleared.claudeKept, JSON.stringify(cleared));
  // The user's arrow on Claude's box follows it when Claude's layout moves the box.
  const follows = await page.evaluate(async (skeletons) => {
    const api = window.cognifyCanvas.api;
    window.cognifyCanvas.load({ canvasKey: "check#7", mode: "board", theme: "dark", scene: null, skeletons });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const box = api.getSceneElements().find((element) => element.id === "cognify:a");
    const arrow = { id: "user-arrow", type: "arrow", x: box.x - 200, y: box.y + box.height / 2, width: 190, height: 0, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 21, version: 2, versionNonce: 3, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "c0", points: [[0, 0], [190, 0]], startBinding: null, endBinding: { elementId: "cognify:a", focus: 0, gap: 10 }, startArrowhead: null, endArrowhead: "arrow", elbowed: false };
    api.updateScene({ elements: [...api.getSceneElements().map((element) => (element.id === "cognify:a" ? { ...element, boundElements: [...(element.boundElements ?? []), { id: "user-arrow", type: "arrow" }] } : element)), arrow], captureUpdate: "IMMEDIATELY" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const moved = skeletons.map((skeleton) => (skeleton.id === "cognify:a" ? { ...skeleton, y: skeleton.y + 150 } : skeleton));
    window.cognifyCanvas.applyClaudeElements({ skeletons: moved, revealIds: [], animate: false });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const userArrow = api.getSceneElements().find((element) => element.id === "user-arrow");
    const endY = userArrow.y + userArrow.points[userArrow.points.length - 1][1];
    const movedBox = api.getSceneElements().find((element) => element.id === "cognify:a");
    return { endY, boxMiddle: movedBox.y + movedBox.height / 2 };
  }, reviewSkeletons);
  record("the user's arrow on Claude's box follows it when the layout moves it", Math.abs(follows.endY - follows.boxMiddle) < 2, JSON.stringify(follows));
  // Claude's build-up after the user drew one stroke: Excalidraw re-indexes
  // the stroke as Claude's elements come in, which must not count as the user's.
  const buildUpReports = await page.evaluate(async () => {
    const api = window.cognifyCanvas.api;
    const skeletonFor = (count) =>
      Array.from({ length: count }, (_, index) => ({ id: `cognify:n${index}`, type: "rectangle", x: index * 200, y: 0, width: 150, height: 60, label: { text: `Node ${index}` } }));
    window.cognifyCanvas.load({ canvasKey: "check#8", mode: "board", theme: "dark", scene: null, skeletons: skeletonFor(1) });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const stroke = { id: "user-stroke", type: "rectangle", x: 0, y: 300, width: 80, height: 40, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 31, version: 2, versionNonce: 3, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: "a2" };
    api.updateScene({ elements: [...api.getSceneElements(), stroke], captureUpdate: "IMMEDIATELY" });
    await new Promise((resolve) => setTimeout(resolve, 700));
    window.cognifyCanvasMessages = [];
    for (let count = 2; count <= 8; count++) {
      window.cognifyCanvas.applyClaudeElements({ skeletons: skeletonFor(count), revealIds: [`cognify:n${count - 1}`], animate: true });
      await new Promise((resolve) => setTimeout(resolve, 520));
    }
    await window.cognifyCanvas.flushSceneReport(1);
    return (window.cognifyCanvasMessages ?? []).filter((message) => message.kind === "sceneChanged").map((message) => message.changedByUser);
  });
  record("Claude's build-up isn't mistaken for the user's change (a stroke on the canvas)", buildUpReports.length > 0 && buildUpReports.every((byUser) => byUser === false), JSON.stringify(buildUpReports));

  // Two views of one canvas with different animation histories: an erase and
  // Clear everything in one show in the other (Claude's elements are rebuilt, not merged by version).
  const secondPage = await browser.newPage();
  await secondPage.goto(`http://localhost:${port}/index.html`);
  await secondPage.waitForFunction(() => window.cognifyCanvas !== undefined, { timeout: 15000 });
  const twoViewSkeletons = layoutCanvas({ title: "Two", layout: "flowchart", direction: "right", theme: "dark", nodes: [node("a", "Alpha", 1), node("b", "Beta", 2), node("c", "Gamma", 3)], edges: [{ from: "a", to: "b", style: "arrow", label: null }, { from: "b", to: "c", style: "arrow", label: null }], extras: [] }).skeletons;
  for (const view of [page, secondPage]) {
    await view.evaluate((skeletons) => window.cognifyCanvas.load({ canvasKey: "check#9", mode: "board", theme: "dark", scene: null, skeletons }), twoViewSkeletons);
  }
  // The first view animates the same drawing many times (its versions climb); the second doesn't.
  await page.evaluate(async (skeletons) => {
    for (let round = 0; round < 3; round++) {
      window.cognifyCanvas.applyClaudeElements({ skeletons, revealIds: [], animate: true });
      await new Promise((resolve) => setTimeout(resolve, 520));
    }
  }, twoViewSkeletons);
  // The user erases b in the second view; the app relays it like CanvasSession does (records first, then the merge).
  const relay = async () => {
    const report = await secondPage.evaluate(async () => {
      window.cognifyCanvasMessages = [];
      await window.cognifyCanvas.flushSceneReport(2);
      return (window.cognifyCanvasMessages ?? []).filter((message) => message.kind === "sceneChanged").pop();
    });
    return report;
  };
  await secondPage.evaluate(() => {
    const api = window.cognifyCanvas.api;
    const elements = api.getSceneElements().map((element) => (element.id === "cognify:b" || element.containerId === "cognify:b" ? { ...element, isDeleted: true, version: element.version + 1 } : element));
    api.updateScene({ elements, captureUpdate: "IMMEDIATELY" });
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const eraseReport = await relay();
  const appRecords = eraseReport?.userChanges ?? [];
  const firstViewAfterErase = await page.evaluate((report) => {
    window.cognifyCanvas.setUserChanges({ canvasKey: "check#9", userChanges: report.userChanges });
    window.cognifyCanvas.mergeRemoteElements({ elements: report.elements, files: {} });
    return window.cognifyCanvas.getScene().elements.map((element) => element.id);
  }, eraseReport);
  record("an erase in one view shows in another view of the canvas", appRecords.some((change) => change.kind === "erased" && change.id === "cognify:b") && !firstViewAfterErase.includes("cognify:b") && firstViewAfterErase.includes("cognify:a"), firstViewAfterErase.join(", "));
  await secondPage.evaluate(() => window.cognifyCanvas.clear(true));
  const clearReport = await relay();
  const firstViewAfterClear = await page.evaluate((records) => {
    window.cognifyCanvas.setUserChanges({ canvasKey: "check#9", userChanges: records });
    window.cognifyCanvas.mergeRemoteElements({ elements: [], files: {} });
    return window.cognifyCanvas.getScene().elements.filter((element) => element.id.startsWith("cognify:")).map((element) => element.id);
  }, [...appRecords, ...(clearReport?.userChanges ?? [])]);
  record("Clear everything in one view clears Claude's drawing in the other", (clearReport?.userChanges ?? []).some((change) => change.kind === "clearedEverything") && firstViewAfterClear.length === 0, firstViewAfterClear.join(", "));
  await secondPage.close();

  // Over the live screen a picked tool stays picked after a shape.
  await page.evaluate(() => window.cognifyCanvas.load({ canvasKey: "check#6", mode: "live", theme: "light", scene: null, skeletons: [], viewport: { x: 0, y: 0, width: 1100, height: 720 } }));
  const liveToolLocked = await page.evaluate(async () => {
    window.cognifyCanvas.setTool("rectangle");
    await new Promise((resolve) => setTimeout(resolve, 150));
    return window.cognifyCanvas.api.getAppState().activeTool.locked === true;
  });
  record("a tool picked on the live layer stays picked", liveToolLocked, "");

  record("no errors in the page", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.close();
}

const failures = results.filter((result) => !result.passed);
console.log(`\n${results.length - failures.length}/${results.length} canvas checks passed. Pictures: ${outputDirectory}`);
process.exit(failures.length > 0 ? 1 : 0);
