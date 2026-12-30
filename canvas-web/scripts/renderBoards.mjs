// Draws boards in headless Chrome exactly as the app does: markers through
// the bridge's own parser and store (in a throwaway folder), its drawing
// through the built page. Used by checkCanvasFigures.mjs.
//
// COGNIFY_BRIDGE_BUILD and COGNIFY_CANVAS_DIST point at private builds.

import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const canvasWebDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDirectory = path.resolve(process.env.COGNIFY_CANVAS_DIST ?? path.join(canvasWebDirectory, "dist"));
export const bridgeBuildDirectory = path.resolve(process.env.COGNIFY_BRIDGE_BUILD ?? path.join(canvasWebDirectory, "../bridge/dist"));
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const { parseCanvasMarker, parseDrawMarker } = await import(path.join(bridgeBuildDirectory, "src/canvasMarkers.js"));
const { CanvasStore } = await import(path.join(bridgeBuildDirectory, "src/canvasStore.js"));

const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };

/**
 * What the bridge sends the app for each marker, in order; `problem` when one was dropped or ignored.
 * `pagePreset`: the page new boards get ("stage" while the chat is taught on the full-screen board).
 */
export async function runMarkers(markers, { pagePreset = "window" } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "cognify-boards-"));
  try {
    const store = new CanvasStore(async () => folder);
    await store.setPagePresetForNewBoards("chat", pagePreset);
    const context = { thisTurnScreenshots: new Map(), findScreenshot: async () => null, screenshotImagePath: async () => null, drawingCanvas: { number: null } };
    const changes = [];
    for (const marker of markers) {
      const isCanvas = marker.startsWith("[[canvas:");
      const parsed = isCanvas ? parseCanvasMarker(marker) : parseDrawMarker(marker);
      const outcome = !parsed ? { kind: "ignored", reason: "doesn't parse" } : isCanvas ? await store.applyCanvasMarker("chat", parsed, context) : await store.applyDrawMarker("chat", parsed, context);
      changes.push({ marker, problem: outcome.kind === "ignored" ? outcome.reason : null, skeletons: outcome.skeletons ?? [], revealIds: outcome.revealIds ?? [] });
    }
    return changes;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function openCanvasPage({ width = 1180, height = 800 } = {}) {
  const server = createServer(async (request, response) => {
    const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    try {
      const filePath = path.join(distDirectory, requestPath === "/" ? "index.html" : requestPath);
      const body = await readFile(filePath);
      response.writeHead(200, { "content-type": contentTypes[path.extname(filePath)] ?? "application/octet-stream" });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 2 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://localhost:${server.address().port}/index.html`);
  await page.waitForFunction(() => (window.cognifyCanvasMessages ?? []).some((message) => message.kind === "ready"), { timeout: 15000 });
  return { page, errors, close: async () => { await browser.close(); server.close(); } };
}

/** Shows a finished board, everything fitted in view. */
export async function showBoard(page, name, skeletons) {
  await page.evaluate((config) => window.cognifyCanvas.load(config), { canvasKey: `gallery#${name}`, mode: "board", theme: "dark", scene: null, skeletons });
  await new Promise((resolve) => setTimeout(resolve, 350));
  await page.evaluate(() => window.cognifyCanvas.fitContent(false));
  await new Promise((resolve) => setTimeout(resolve, 350));
}
