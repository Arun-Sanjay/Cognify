// Offline checks of the canvas: marker grammar, layout (clean, never
// overlapping), and the store's interrupt and user-drawing handling.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseCanvasMarker, parseDrawMarker, type CanvasLayoutKind } from "../src/canvasMarkers.js";
import { findBackEdgeNames, layoutCanvas, rectsOverlap, titleElementId, type CanvasDiagram, type CanvasEdge, type CanvasNode, type ElementSkeleton, type Rect } from "../src/canvasLayout.js";
import { ReplyMarkerStreamParser } from "../src/replyMarkers.js";
import { CanvasStore, type CanvasTurnContext } from "../src/canvasStore.js";
import type { StoredScreenshot } from "../src/protocol.js";

function makeNode(name: string, label: string, addedOrder: number, extra: Partial<CanvasNode> = {}): CanvasNode {
  return { name, label, shape: "rectangle", color: null, parent: null, isColumn: false, addedOrder, pinnedCenter: null, ...extra };
}

/** Every pair of boxes (nodes, notes, items) is apart. */
function assertNoOverlaps(boxesByName: Map<string, Rect>, context: string): void {
  const entries = [...boxesByName.entries()];
  for (let first = 0; first < entries.length; first++) {
    for (let second = first + 1; second < entries.length; second++) {
      assert.ok(
        !rectsOverlap(entries[first][1], entries[second][1]),
        `${context}: ${entries[first][0]} ${JSON.stringify(entries[first][1])} overlaps ${entries[second][0]} ${JSON.stringify(entries[second][1])}`,
      );
    }
  }
}

test("canvas markers parse", () => {
  assert.deepEqual(parseCanvasMarker("[[canvas:new board flowchart down|How DNS works]]"), {
    action: "new",
    background: { kind: "board" },
    layout: "flowchart",
    direction: "down",
    title: "How DNS works",
  });
  assert.deepEqual(parseCanvasMarker("[[canvas:new screenshot 3 display 2|Errors]]")?.action, "new");
  assert.equal(parseCanvasMarker("[[canvas:new screenshot zero|x]]"), null);
  assert.deepEqual(parseDrawMarker("[[draw:node resolver|Recursive resolver|shape=ellipse|color=blue]]"), {
    action: "node",
    name: "resolver",
    label: "Recursive resolver",
    shape: "ellipse",
    parent: null,
    color: "blue",
  });
  assert.deepEqual(parseDrawMarker("[[draw:arrow browser>resolver|asks]]"), { action: "arrow", from: "browser", to: "resolver", style: "arrow", label: "asks" });
  assert.equal(parseDrawMarker("[[draw:arrow browser<>resolver]]")?.action, "arrow");
  assert.deepEqual(parseDrawMarker("[[draw:circle 3,1,120,80,480,300|Color wheels]]"), {
    action: "mark",
    shape: "circle",
    coordinates: { screenshotNumber: 3, displayNumber: 1, values: [120, 80, 480, 300] },
    label: "Color wheels",
  });
  assert.deepEqual(parseDrawMarker("[[draw:group servers|DNS servers|root, tld,auth]]"), {
    action: "group",
    name: "servers",
    title: "DNS servers",
    members: ["root", "tld", "auth"],
  });
  assert.equal(parseDrawMarker("[[draw:node Bad Name!|x]]"), null);
  assert.equal(parseDrawMarker("[[draw:label 3,1,40|no y]]"), null);
});

test("every layout keeps boxes apart, with notes", () => {
  const labels = ["Your browser", "Recursive resolver at your ISP", "Root server", "TLD server for .com", "Authoritative name server", "Cache", "The answer: 93.184.216.34"];
  const layouts: CanvasLayoutKind[] = ["flowchart", "tree", "cycle", "stack", "timeline", "sequence"];
  for (const layout of layouts) {
    for (const direction of ["right", "down"] as const) {
      const nodes = labels.map((label, index) => makeNode(`n${index}`, label, index + 1));
      const edges = [
        { from: "n0", to: "n1", style: "arrow" as const, label: "asks" },
        { from: "n1", to: "n2", style: "arrow" as const, label: null },
        { from: "n1", to: "n3", style: "arrow" as const, label: null },
        { from: "n1", to: "n4", style: "arrow" as const, label: "then" },
        { from: "n4", to: "n6", style: "arrow" as const, label: null },
        { from: "n1", to: "n5", style: "line" as const, label: null },
      ];
      const diagram: CanvasDiagram = {
        title: "DNS",
        layout,
        direction,
        theme: "dark",
        nodes,
        edges,
        extras: [
          { kind: "note", name: "note1", target: "n1", text: "Caches answers for a while, so most lookups stop here" },
          { kind: "note", name: "note2", target: "n4", text: "Knows the real address" },
          { kind: "highlight", name: "h1", target: "n6" },
        ],
      };
      const { skeletons, boxesByName } = layoutCanvas(diagram);
      assertNoOverlaps(boxesByName, `${layout} ${direction}`);
      assert.ok(skeletons.every((skeleton) => skeleton.id.startsWith("cognify:")), "every Claude element ID starts with cognify:");
      assert.equal(new Set(skeletons.map((skeleton) => skeleton.id)).size, skeletons.length, `${layout}: element IDs are unique`);
    }
  }
});

test("a comparison lines its rows up", () => {
  const diagram: CanvasDiagram = {
    title: "TCP vs UDP",
    layout: "compare",
    direction: "right",
    theme: "dark",
    nodes: [makeNode("tcp", "TCP", 1, { isColumn: true }), makeNode("udp", "UDP", 2, { isColumn: true })],
    edges: [],
    extras: [
      { kind: "item", name: "i1", column: "tcp", text: "Reliable, ordered delivery with retransmission" },
      { kind: "item", name: "i2", column: "udp", text: "Fire and forget" },
      { kind: "item", name: "i3", column: "tcp", text: "Slower to start (handshake)" },
      { kind: "item", name: "i4", column: "udp", text: "No handshake" },
    ],
  };
  const { boxesByName } = layoutCanvas(diagram);
  assertNoOverlaps(boxesByName, "compare");
  assert.equal(boxesByName.get("i1")!.y, boxesByName.get("i2")!.y, "first row lines up across columns");
  assert.equal(boxesByName.get("i3")!.y, boxesByName.get("i4")!.y, "second row lines up across columns");
});

test("Claude's new node extends the user's own box, clear of it", () => {
  const diagram: CanvasDiagram = {
    title: "",
    layout: "flowchart",
    direction: "right",
    theme: "dark",
    nodes: [makeNode("retry", "Retry with backoff", 1)],
    edges: [{ from: "u1", to: "retry", style: "arrow", label: "on failure" }],
    extras: [],
  };
  const userBox = { name: "u1", x: 400, y: 300, width: 180, height: 80, label: "Send request" };
  const { boxesByName, skeletons } = layoutCanvas(diagram, [userBox]);
  const retryBox = boxesByName.get("retry")!;
  assert.ok(!rectsOverlap(retryBox, userBox, 20), "keeps clear of the user's box");
  assert.ok(retryBox.x > userBox.x + userBox.width, "placed after it, in the flow's direction");
  assert.ok(Math.abs(retryBox.y + retryBox.height / 2 - (userBox.y + userBox.height / 2)) < 2, "level with it");
  const arrow = skeletons.find((skeleton) => skeleton.type === "arrow");
  assert.ok(arrow, "the arrow from the user's box is drawn");
});

// MARK: Store

async function makeCanvasStore(): Promise<{ store: CanvasStore; sessionId: string; context: CanvasTurnContext }> {
  const chatFolderPath = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-canvas-test-"));
  const screenshot: StoredScreenshot = {
    number: 4,
    createdAt: new Date().toISOString(),
    source: "claude",
    description: null,
    displays: [
      { fileName: "004.jpg", isCursorDisplay: true, displayName: "Built-in", pixelWidth: 2000, pixelHeight: 1300, frame: { x: 0, y: 0, width: 1512, height: 982 } },
      { fileName: "004 (display 2).jpg", isCursorDisplay: false, displayName: "Studio", pixelWidth: 2000, pixelHeight: 1250, frame: { x: 1512, y: 100, width: 1280, height: 800 } },
    ],
  };
  const context: CanvasTurnContext = {
    thisTurnScreenshots: new Map([[4, screenshot]]),
    findScreenshot: async (screenshotNumber) => (screenshotNumber === 4 ? screenshot : null),
    screenshotImagePath: async () => null,
    drawingCanvas: { number: null },
  };
  return { store: new CanvasStore(async () => chatFolderPath), sessionId: "s", context };
}

test("an interrupted drawing: what wasn't drawn stays hidden until Claude writes it again", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|DNS]]")!, context);
  for (const marker of ["[[draw:node browser|Browser]]", "[[draw:node resolver|Resolver]]", "[[draw:arrow browser>resolver]]", "[[draw:node root|Root]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  // The voice only got as far as the browser and resolver: the app saved just those.
  const active = await store.getActiveCanvas(sessionId);
  const drawnSkeletons = store.skeletonsFor(active!.canvas, null).filter((skeleton) => ["cognify:browser", "cognify:resolver"].includes(skeleton.id));
  await store.saveScene(sessionId, 1, { elements: drawnSkeletons.map((skeleton) => ({ ...skeleton })), files: {} }, null, false);
  const { hiddenDescriptions } = await store.reconcileHiddenElements(sessionId);
  assert.deepEqual(hiddenDescriptions.sort(), ["browser>resolver", 'root ("Root")']);

  // Claude answers a question with a new note: the hidden ones stay hidden.
  const afterNote = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:note resolver|Your ISP's]]")!, context);
  assert.equal(afterNote.kind, "changed");
  const idsAfterNote = afterNote.kind === "changed" ? afterNote.skeletons.map((skeleton) => skeleton.id) : [];
  assert.ok(!idsAfterNote.includes("cognify:root"), "root still hidden");
  // Carrying on: writing root again draws it, in the place it always had.
  const afterRoot = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node root|Root]]")!, context);
  assert.ok(afterRoot.kind === "changed" && afterRoot.revealIds.includes("cognify:root"));
  assert.ok(afterRoot.kind === "changed" && afterRoot.skeletons.some((skeleton) => skeleton.id === "cognify:root"));
});

test("marks over a screenshot use its pixels; over the live screen, global points", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new screenshot 4|Panels]]")!, context);
  const onScreenshot = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:circle 4,1,100,200,300,400|Wheels]]")!, context);
  const circle = onScreenshot.kind === "changed" ? onScreenshot.skeletons.find((skeleton) => skeleton.type === "ellipse") : undefined;
  // Marks over a 2000-pixel screenshot are drawn at 2000/1100 scale (they're seen fitted in a pane).
  assert.ok(circle && Math.abs(Number(circle.x) - (100 - 14 * (2000 / 1100))) < 0.01, `screenshot pixels, padded: ${circle?.x}`);
  const wrongScreenshot = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:circle 3,1,1,1,2,2]]")!, context);
  assert.equal(wrongScreenshot.kind, "ignored");

  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new live|Live]]")!, context);
  const onLive = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:line 4,2,0,0,2000,1250]]")!, context);
  const line = onLive.kind === "changed" ? onLive.skeletons.find((skeleton) => skeleton.type === "line") : undefined;
  // Display 2's top-left in top-down global points: x 1512, y = 982 - (100 + 800) = 82.
  assert.ok(line, "the line is drawn");
  assert.ok(Math.abs(Number(line!.x) - 1512) < 0.01 && Math.abs(Number(line!.y) - 82) < 0.01, `starts at display 2's corner, got ${line!.x}, ${line!.y}`);
  const points = line!.points as number[][];
  assert.ok(Math.abs(points[1][0] - 1280) < 0.01 && Math.abs(points[1][1] - 800) < 0.01, "spans the display in points");
});

test("a live mark on an older screenshot counts only when its display's geometry is this turn's", async (testContext) => {
  const loggedLines: string[] = [];
  testContext.mock.method(console, "error", (line: unknown) => void loggedLines.push(String(line)));
  // The failed turn's two displays (2026-11-12): this turn's screenshot is 5.
  const builtInDisplay = { isCursorDisplay: true, displayName: "Built-in", pixelWidth: 2000, pixelHeight: 1299, frame: { x: 0, y: 0, width: 1512, height: 982 } };
  const externalDisplay = { isCursorDisplay: false, displayName: "KG241Q P", pixelWidth: 1920, pixelHeight: 1080, frame: { x: 1512, y: 0, width: 1920, height: 1080 } };
  const makeScreenshot = (number: number, displays: Array<typeof builtInDisplay>): StoredScreenshot => ({
    number,
    createdAt: new Date().toISOString(),
    source: "claude",
    description: null,
    displays: displays.map((display, index) => ({ ...display, fileName: `${number}-${index + 1}.jpg` })),
  });
  const screenshotsByNumber = new Map([
    // Earlier in the chat, the same displays as now.
    [1, makeScreenshot(1, [builtInDisplay, externalDisplay])],
    // The built-in display captured at another size.
    [2, makeScreenshot(2, [{ ...builtInDisplay, pixelWidth: 1600, pixelHeight: 1039 }, externalDisplay])],
    // The cursor was on the external display, so it was display 1 then.
    [3, makeScreenshot(3, [{ ...externalDisplay, isCursorDisplay: true }, { ...builtInDisplay, isCursorDisplay: false }])],
    [5, makeScreenshot(5, [builtInDisplay, externalDisplay])],
  ]);
  const chatFolderPath = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-canvas-test-"));
  const store = new CanvasStore(async () => chatFolderPath);
  const context: CanvasTurnContext = {
    thisTurnScreenshots: new Map([[5, screenshotsByNumber.get(5)!]]),
    findScreenshot: async (screenshotNumber) => screenshotsByNumber.get(screenshotNumber) ?? null,
    screenshotImagePath: async () => null,
    drawingCanvas: { number: null },
  };
  await store.applyCanvasMarker("s", parseCanvasMarker("[[canvas:new live|State space tree]]")!, context);

  // Screenshot 1 has this turn's geometry: drawn exactly where screenshot 5's pixels are.
  const onOlderScreenshot = await store.applyDrawMarker("s", parseDrawMarker("[[draw:box 1,1,925,230,1075,290|Start state]]")!, context);
  assert.equal(onOlderScreenshot.kind, "changed");
  const onOtherDisplay = await store.applyDrawMarker("s", parseDrawMarker("[[draw:label 1,2,960,540|Middle]]")!, context);
  assert.equal(onOtherDisplay.kind, "changed");
  const marks = (await store.getActiveCanvas("s"))!.canvas.diagram.extras.filter((extra) => extra.kind === "mark");
  const expectedBoxValues = [(925 / 2000) * 1512, (230 / 1299) * 982, (1075 / 2000) * 1512, (290 / 1299) * 982];
  assert.ok(
    marks[0].kind === "mark" && marks[0].values.every((value, index) => Math.abs(value - expectedBoxValues[index]) < 0.01),
    `the box is in screenshot 5's place: ${JSON.stringify(marks[0])}`,
  );
  // Display 2's top in top-down global points: 982 - (0 + 1080) = -98.
  assert.ok(marks[1].kind === "mark" && Math.abs(marks[1].values[0] - (1512 + 960)) < 0.01 && Math.abs(marks[1].values[1] - (-98 + 540)) < 0.01, `the label is on display 2: ${JSON.stringify(marks[1])}`);

  // A different pixel size, display 1 being another display then, or no such screenshot: ignored, as before.
  for (const marker of ["[[draw:box 2,1,925,230,1075,290|A]]", "[[draw:box 3,1,925,230,1075,290|B]]", "[[draw:box 4,1,925,230,1075,290|C]]", "[[draw:box 1,3,1,1,2,2|D]]"]) {
    const outcome = await store.applyDrawMarker("s", parseDrawMarker(marker)!, context);
    assert.equal(outcome.kind, "ignored", marker);
  }
  assert.equal((await store.getActiveCanvas("s"))!.canvas.diagram.extras.filter((extra) => extra.kind === "mark").length, 2, "only the two accepted marks are kept");
  assert.equal(loggedLines.filter((line) => line.includes("accepted a live mark on screenshot 1")).length, 2, "each accepted older mark is logged");
});

test("the user's shapes get names, and a dragged Claude node stays put", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node send|Send]]")!, context);
  const active = await store.getActiveCanvas(sessionId);
  const [sendSkeleton] = store.skeletonsFor(active!.canvas, null).filter((skeleton) => skeleton.id === "cognify:send");
  const draggedSend = { ...sendSkeleton, x: Number(sendSkeleton.x) + 300, y: Number(sendSkeleton.y) + 200 };
  const userBox = { id: "abc123", type: "rectangle", x: 0, y: 500, width: 160, height: 70 };
  await store.saveScene(sessionId, 1, { elements: [draggedSend, userBox], files: {} }, null, true, [
    { kind: "moved", id: "cognify:send", x: draggedSend.x, y: draggedSend.y, width: Number(sendSkeleton.width), height: Number(sendSkeleton.height), resized: false },
  ]);

  const after = await store.getActiveCanvas(sessionId);
  assert.equal(after!.canvas.userElementNames.abc123, "u1");
  const sendNode = after!.canvas.diagram.nodes.find((node) => node.name === "send")!;
  assert.ok(sendNode.pinnedCenter, "pinned where the user dropped it");
  const description = store.describeForClaude(after!.canvas, after!.scene, []);
  assert.match(description, /u1 rectangle/);
  assert.match(description, /changed the canvas since you last saw it/);
});


// MARK: Review fixes (2026-11-08)

test("a sequence keeps every message, repeated pairs included, and none is wrongly hidden", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board sequence|TCP handshake]]")!, context);
  for (const marker of ["[[draw:node client|Client]]", "[[draw:node server|Server]]", "[[draw:arrow client>server|SYN]]", "[[draw:arrow server>client|SYN-ACK]]", "[[draw:arrow client>server|ACK]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  const active = await store.getActiveCanvas(sessionId);
  assert.equal(active!.canvas.diagram.edges.length, 3, "three messages");
  const skeletons = store.skeletonsFor(active!.canvas, null);
  const messageIds = skeletons.filter((skeleton) => skeleton.type === "arrow").map((skeleton) => skeleton.id);
  assert.deepEqual(messageIds, ["cognify:client>server", "cognify:server>client", "cognify:client>server~2"]);
  // Everything was drawn: the app says so, and nothing is held back.
  const hidden = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: skeletons.map((skeleton) => skeleton.id) });
  assert.deepEqual(hidden.hiddenDescriptions, []);
  // Arrows are described by name, so the second client>server can be edited or removed.
  assert.match(store.describeForClaude(active!.canvas, null, []), /client>server~2 "ACK"/);
  // The voice was cut before ACK: writing it again (carrying on) is the same message, not a fourth.
  const withoutAck = skeletons.map((skeleton) => skeleton.id).filter((id) => !id.startsWith("cognify:client>server~2"));
  const heldBack = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: withoutAck });
  assert.deepEqual(heldBack.hiddenDescriptions, ['client>server~2 ("ACK")']);
  context.drawingCanvas.number = 1;
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:arrow client>server|ACK]]")!, context);
  assert.equal((await store.getActiveCanvas(sessionId))!.canvas.diagram.edges.length, 3);
  // A drawn ACK sent again (a retransmission) is a new message.
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:arrow client>server|ACK]]")!, context);
  assert.deepEqual((await store.getActiveCanvas(sessionId))!.canvas.diagram.edges.map((edge) => edge.name), ["client>server", "server>client", "client>server~2", "client>server~3"]);
});

test("the app decides what's open and what was drawn", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node a|A]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node b|B]]")!, context);
  // Only A reached the user (the voice stopped before B).
  assert.deepEqual((await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: ["cognify:a", "cognify:_title"] })).hiddenDescriptions, ['b ("B")']);
  // The app has no canvas open (a relaunch, a chat switch): neither has the bridge.
  assert.deepEqual((await store.reconcileHiddenElements(sessionId, { openCanvasNumber: null, appliedClaudeElementIds: [] })).hiddenDescriptions, []);
  assert.equal(await store.getActiveCanvas(sessionId), null);
  // The next reply draws on what the app has open: nothing.
  context.drawingCanvas.number = await store.getActiveCanvasNumber(sessionId);
  const ignored = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node c|C]]")!, context);
  assert.equal(ignored.kind, "ignored");
});

test("what the user erases leaves Claude's drawing, with its arrows and notes", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  for (const marker of ["[[draw:node a|A]]", "[[draw:node cache|Cache]]", "[[draw:arrow a>cache]]", "[[draw:note cache|Fast]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [
    { kind: "erased", id: "cognify:cache" },
    { kind: "relabeled", id: "cognify:a", text: "Start" },
  ]);
  const canvas = (await store.getActiveCanvas(sessionId))!.canvas;
  const skeletonIds = store.skeletonsFor(canvas, null).map((skeleton) => skeleton.id);
  assert.ok(skeletonIds.includes("cognify:a") && !skeletonIds.some((id) => id.includes("cache") || id.startsWith("cognify:_n")), `left: ${skeletonIds.join(", ")}`);
  assert.equal(canvas.diagram.nodes.find((node) => node.name === "a")!.label, "Start");
  const description = store.describeForClaude(canvas, null, []);
  assert.match(description, /The user erased cache/);
  assert.doesNotMatch(description, /a>cache/);
  // Nothing that hangs on the erased box is reported as "not drawn yet".
  const reconcile = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: ["cognify:a"] });
  assert.deepEqual(reconcile.hiddenDescriptions, []);
  // Undo brings it back, arrow and note included.
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "restored", id: "cognify:cache" }]);
  const restoredIds = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id);
  assert.ok(["cognify:cache", "cognify:a>cache", "cognify:_n1"].every((id) => restoredIds.includes(id)), `back: ${restoredIds.join(", ")}`);
});

test("Clear everything erases what wasn't drawn yet too; decorations the user erased stay gone", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  for (const marker of ["[[draw:node a|A]]", "[[draw:node b|B]]", "[[draw:note a|First]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "erased", id: "cognify:_n1/pointer" }, { kind: "erased", id: titleElementId }]);
  const afterDecorations = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id);
  assert.ok(afterDecorations.includes("cognify:_n1") && !afterDecorations.includes("cognify:_n1/pointer") && !afterDecorations.includes(titleElementId));
  // b was never drawn (the voice stopped); then the user clears everything.
  await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: ["cognify:a", "cognify:_n1"] });
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "erased", id: "cognify:a" }, { kind: "erased", id: "cognify:_n1" }, { kind: "clearedEverything" }]);
  const canvas = (await store.getActiveCanvas(sessionId))!.canvas;
  assert.deepEqual(store.skeletonsFor(canvas, null), []);
  const reconcile = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: [] });
  assert.deepEqual(reconcile.hiddenDescriptions, [], "nothing is waiting to be drawn");
});

test("the user's changes are numbered: events say how far Claude's drawing has got", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  const first = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node a|A]]")!, context);
  assert.ok(first.kind === "changed" && first.userChangesThrough === 0);
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "relabeled", id: "cognify:a", text: "Start" }], 1_700_000_000_123);
  const second = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node b|B]]")!, context);
  assert.ok(second.kind === "changed" && second.userChangesThrough === 1_700_000_000_123);
  // An older number arriving late never lowers it.
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [], 1_699_000_000_000);
  assert.equal((await store.getCanvas(sessionId, 1))!.userChangesThrough, 1_700_000_000_123);
});

test("a canvas Claude opened that never appeared is held back whole, and Claude is told", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|DNS]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node browser|Browser]]")!, context);
  // The voice was cut before "Let me sketch it.": the app never showed canvas 1.
  const reconcile = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: null, appliedClaudeElementIds: [], shownCanvasNumbers: [] });
  assert.deepEqual(reconcile.neverShownCanvases.map(({ number, title, isNew }) => ({ number, title, isNew })), [{ number: 1, title: "DNS", isNew: true }]);
  const reopened = await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:open 1]]")!, context);
  assert.ok(reopened.kind === "opened" && reopened.skeletons.length === 0, "nothing shows until Claude writes it again");
  const browser = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node browser|Browser]]")!, context);
  assert.ok(browser.kind === "changed" && browser.revealIds.includes("cognify:browser"));
});

test("the user switching canvases mid-reply doesn't move Claude's pen", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|DNS]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node browser|Browser]]")!, context);
  await store.newUserCanvas(sessionId, "Sketch 2");
  const resolver = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node resolver|Resolver]]")!, context);
  assert.ok(resolver.kind === "changed" && resolver.canvasNumber === 1, "still on canvas 1");
  assert.equal((await store.getCanvas(sessionId, 2))!.skeletons.length, 0);
});

test("re-written items and marks are the same ones, revealed, not duplicated", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board compare|TCP vs UDP]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:column tcp|TCP]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:item tcp|Reliable]]")!, context);
  const again = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:item tcp|reliable]]")!, context);
  assert.equal((await store.getActiveCanvas(sessionId))!.canvas.diagram.extras.length, 1);
  assert.ok(again.kind === "changed" && again.revealIds.length === 1);
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new screenshot 4|Panels]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:circle 4,1,100,200,300,400|Wheels]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:circle 4,1,104,198,303,401|Wheels]]")!, context);
  assert.equal((await store.getActiveCanvas(sessionId))!.canvas.diagram.extras.length, 1, "the same circle, a few pixels off");
});

test("arrow syntax: a->b is a to b; arrows can be removed by name", async () => {
  assert.deepEqual(parseDrawMarker("[[draw:arrow a->b]]"), { action: "arrow", from: "a", to: "b", style: "arrow", label: null });
  assert.equal(parseDrawMarker("[[draw:arrow a<->b]]")?.action, "arrow");
  assert.deepEqual(parseDrawMarker("[[draw:remove a>b]]"), { action: "remove", name: "a>b" });
  assert.deepEqual(parseDrawMarker("[[draw:edit client>server~2|ACK]]"), { action: "edit", name: "client>server~2", label: "ACK" });
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  for (const marker of ["[[draw:node a|A]]", "[[draw:node b|B]]", "[[draw:arrow a->b|go]]", "[[draw:remove a>b]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  const canvas = (await store.getActiveCanvas(sessionId))!.canvas;
  assert.equal(canvas.diagram.edges.length, 0);
  assert.equal(canvas.diagram.nodes.length, 2);
});

test("a loop back runs along a lane of its own and doesn't flip the order", () => {
  const nodes = [makeNode("request", "Request", 1), makeNode("server", "Server", 2), makeNode("reply", "Reply", 3)];
  const edges = [
    { from: "request", to: "server", style: "arrow" as const, label: null },
    { from: "server", to: "reply", style: "arrow" as const, label: null },
    { from: "reply", to: "request", style: "arrow" as const, label: "again" },
    { from: "server", to: "request", style: "arrow" as const, label: "ack" },
  ];
  assert.deepEqual([...findBackEdgeNames(nodes, edges)].sort(), ["reply>request", "server>request"]);
  const { boxesByName, skeletons } = layoutCanvas({ title: "Loop", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] });
  assert.ok(boxesByName.get("request")!.x < boxesByName.get("server")!.x && boxesByName.get("server")!.x < boxesByName.get("reply")!.x, "left to right as written");
  const loopArrow = skeletons.find((skeleton) => skeleton.id === "cognify:reply>request")!;
  const ackArrow = skeletons.find((skeleton) => skeleton.id === "cognify:server>request")!;
  const laneOf = (arrow: ElementSkeleton) => Math.max(...(arrow.points as number[][]).map((point) => Math.abs(point[1])));
  assert.ok(laneOf(loopArrow) > 30 && laneOf(ackArrow) > 30, "clear of the boxes");
  const reach = (arrow: ElementSkeleton) => (arrow.points as number[][]).map((point) => arrow.y + point[1]);
  assert.ok(Math.abs(Math.min(...reach(loopArrow)) - Math.min(...reach(ackArrow))) > 20 || Math.abs(Math.max(...reach(loopArrow)) - Math.max(...reach(ackArrow))) > 20, "two loops don't share a lane");
  const forward = skeletons.find((skeleton) => skeleton.id === "cognify:request>server")!;
  const backward = skeletons.find((skeleton) => skeleton.id === "cognify:server>request")!;
  assert.notDeepEqual(forward.points, backward.points, "a pair going both ways doesn't overlap");
});

test("Claude's names can't collide with the title or the bridge's own names", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Notes]]")!, context);
  for (const marker of ["[[draw:node title|Title]]", "[[draw:node n1|First]]", "[[draw:note n1|A note on it]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  const skeletonIds = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id);
  assert.equal(new Set(skeletonIds).size, skeletonIds.length, `unique: ${skeletonIds.join(", ")}`);
  assert.ok(skeletonIds.includes("cognify:title") && skeletonIds.includes("cognify:_title"));
});

test("a label ending in ] doesn't cut the marker short", () => {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed("Look: [[draw:node arr|a[0]]] Next."), ...parser.finish()];
  assert.deepEqual(pieces.filter((piece) => piece.kind === "marker").map((piece) => (piece as { raw: string }).raw), ["[[draw:node arr|a[0]]]"]);
  assert.equal(pieces.filter((piece) => piece.kind === "text").map((piece) => (piece as { text: string }).text).join(""), "Look:  Next.");
  assert.equal((parseDrawMarker("[[draw:node arr|a[0]]]") as { label: string }).label, "a[0]");
});

test("a note keeps clear of arrows and lifelines, not just boxes", () => {
  const nodes = [makeNode("client", "Client", 1), makeNode("server", "Server", 2)];
  const diagram: CanvasDiagram = {
    title: "Handshake",
    layout: "sequence",
    direction: "right",
    theme: "dark",
    nodes,
    edges: [
      { from: "client", to: "server", style: "arrow", label: "SYN" },
      { from: "server", to: "client", style: "arrow", label: "SYN-ACK" },
    ],
    extras: [{ kind: "note", name: "_n1", target: "server", text: "Picks its own starting number" }],
  };
  const { boxesByName, skeletons } = layoutCanvas(diagram);
  const noteRect = boxesByName.get("_n1")!;
  for (const skeleton of skeletons.filter((candidate) => candidate.type === "line" || candidate.type === "arrow")) {
    if (String(skeleton.id).includes("_n1")) continue;
    for (const point of skeleton.points as number[][]) {
      const pointX = Number(skeleton.x) + point[0];
      const pointY = Number(skeleton.y) + point[1];
      const inside = pointX > noteRect.x && pointX < noteRect.x + noteRect.width && pointY > noteRect.y && pointY < noteRect.y + noteRect.height;
      assert.ok(!inside, `note overlaps ${skeleton.id}`);
    }
  }
});


// MARK: Second review fixes (2026-11-08)

/** Samples a curved arrow: three points as a quadratic through the middle one, more as a polyline. */
function arcSamples(skeleton: Record<string, unknown>): Array<{ x: number; y: number }> {
  const absolute = (skeleton.points as number[][]).map(([x, y]) => ({ x: Number(skeleton.x) + x, y: Number(skeleton.y) + y }));
  if (absolute.length !== 3) {
    const polyline: Array<{ x: number; y: number }> = [];
    for (let index = 1; index < absolute.length; index++) {
      for (let step = 0; step <= 1; step += 0.05) {
        polyline.push({ x: absolute[index - 1].x + (absolute[index].x - absolute[index - 1].x) * step, y: absolute[index - 1].y + (absolute[index].y - absolute[index - 1].y) * step });
      }
    }
    return polyline.slice(2, -2);
  }
  const [start, middle, end] = absolute;
  const control = { x: 2 * middle.x - (start.x + end.x) / 2, y: 2 * middle.y - (start.y + end.y) / 2 };
  const samples: Array<{ x: number; y: number }> = [];
  for (let step = 0.1; step <= 0.9; step += 0.05) {
    const remaining = 1 - step;
    samples.push({
      x: remaining * remaining * start.x + 2 * remaining * step * control.x + step * step * end.x,
      y: remaining * remaining * start.y + 2 * remaining * step * control.y + step * step * end.y,
    });
  }
  return samples;
}

test("loop arrows arc clear of the boxes in between", () => {
  const arrow = (from: string, to: string): CanvasEdge => ({ from, to, style: "arrow", label: null });
  const cases: Array<{ name: string; direction: "right" | "down"; nodes: string[]; edges: CanvasEdge[]; loop: string }> = [
    { name: "fix>request", direction: "down", nodes: ["request", "valid", "process", "fix"], edges: [arrow("request", "valid"), arrow("valid", "process"), arrow("valid", "fix"), arrow("fix", "request")], loop: "fix>request" },
    { name: "merge>start", direction: "down", nodes: ["start", "x", "y", "merge"], edges: [arrow("start", "x"), arrow("start", "y"), arrow("x", "merge"), arrow("y", "merge"), arrow("merge", "start")], loop: "merge>start" },
    { name: "e>b", direction: "down", nodes: ["a", "b", "c", "d", "e"], edges: [arrow("a", "b"), arrow("b", "c"), arrow("c", "d"), arrow("d", "e"), arrow("e", "b")], loop: "e>b" },
  ];
  for (const testCase of cases) {
    const nodes = testCase.nodes.map((name, index) => makeNode(name, name === "valid" ? "Check input" : name, index + 1));
    const { boxesByName, skeletons } = layoutCanvas({ title: "", layout: "flowchart", direction: testCase.direction, theme: "dark", nodes, edges: testCase.edges, extras: [] });
    const loop = skeletons.find((skeleton) => skeleton.id === `cognify:${testCase.loop}`)!;
    const [from, to] = testCase.loop.split(">");
    for (const [name, rect] of boxesByName) {
      if (name === from || name === to) continue;
      for (const sample of arcSamples(loop)) {
        const inside = sample.x > rect.x && sample.x < rect.x + rect.width && sample.y > rect.y && sample.y < rect.y + rect.height;
        assert.ok(!inside, `${testCase.name}: the loop runs through ${name}`);
      }
    }
  }
});

test("a loop on one box goes out of its top and back, not through its middle", () => {
  const { boxesByName, skeletons } = layoutCanvas({
    title: "",
    layout: "flowchart",
    direction: "right",
    theme: "dark",
    nodes: [makeNode("retry", "Retry", 1)],
    edges: [{ from: "retry", to: "retry", style: "arrow", label: "again" }],
    extras: [],
  });
  const loop = skeletons.find((skeleton) => skeleton.id === "cognify:retry>retry")!;
  const points = loop.points as number[][];
  assert.ok(Math.hypot(points[2][0], points[2][1]) > 20, "it has length");
  assert.ok(Number(loop.y) + Math.min(...points.map((point) => point[1])) < boxesByName.get("retry")!.y - 20, "it rises above the box");
});

test("group frames hold only their members, in every layout", () => {
  const frameOf = (skeletons: Array<Record<string, unknown>>, groupName: string) => {
    const frame = skeletons.find((skeleton) => skeleton.id === `cognify:${groupName}`)!;
    return { x: Number(frame.x), y: Number(frame.y), width: Number(frame.width), height: Number(frame.height) };
  };
  // Tree: com and net grouped, org between them in the order written.
  const tree = layoutCanvas({
    title: "DNS",
    layout: "tree",
    direction: "down",
    theme: "dark",
    nodes: [makeNode("root", "Root", 1), makeNode("com", ".com", 2, { parent: "root" }), makeNode("org", ".org", 3, { parent: "root" }), makeNode("net", ".net", 4, { parent: "root" })],
    edges: [],
    extras: [{ kind: "group", name: "g", title: "Commercial", members: ["com", "net"] }],
  });
  assert.ok(!rectsOverlap(frameOf(tree.skeletons, "g"), tree.boxesByName.get("org")!), "tree: org stays out of the frame");
  // Stack: app and net grouped, transport between them.
  const stack = layoutCanvas({
    title: "Layers",
    layout: "stack",
    direction: "down",
    theme: "dark",
    nodes: [makeNode("app", "Application", 1), makeNode("tr", "Transport", 2), makeNode("net", "Network", 3)],
    edges: [],
    extras: [{ kind: "group", name: "g", title: "Mine", members: ["app", "net"] }],
  });
  // A stack keeps its order, so app and net get an outline each, transport outside both.
  for (const outline of stack.skeletons.filter((skeleton) => String(skeleton.id).startsWith("cognify:g/outline-"))) {
    assert.ok(!rectsOverlap({ x: Number(outline.x), y: Number(outline.y), width: Number(outline.width), height: Number(outline.height) }, stack.boxesByName.get("tr")!), "stack: transport stays out");
  }
  // Flowchart a>b>c with {a, c}: one frame would hold b, so each member gets its own outline.
  const flow = layoutCanvas({
    title: "Flow",
    layout: "flowchart",
    direction: "right",
    theme: "dark",
    nodes: [makeNode("a", "A", 1), makeNode("b", "B", 2), makeNode("c", "C", 3)],
    edges: [{ from: "a", to: "b", style: "arrow", label: null }, { from: "b", to: "c", style: "arrow", label: null }],
    extras: [{ kind: "group", name: "g", title: "Ends", members: ["a", "c"] }],
  });
  const outlines = flow.skeletons.filter((skeleton) => String(skeleton.id) === "cognify:g" || String(skeleton.id).startsWith("cognify:g/") && skeleton.type === "rectangle");
  assert.equal(outlines.length, 2);
  for (const outline of outlines) assert.ok(!rectsOverlap({ x: Number(outline.x), y: Number(outline.y), width: Number(outline.width), height: Number(outline.height) }, flow.boxesByName.get("b")!));
  // Two groups side by side in one rank don't overlap, nor does one's title the other's frame.
  const sideBySide = layoutCanvas({
    title: "Servers",
    layout: "flowchart",
    direction: "right",
    theme: "dark",
    nodes: [makeNode("lb", "Load balancer", 1), makeNode("w1", "Web 1", 2), makeNode("w2", "Web 2", 3), makeNode("d1", "DB 1", 4), makeNode("d2", "DB 2", 5)],
    edges: ["w1", "w2", "d1", "d2"].map((to) => ({ from: "lb", to, style: "arrow" as const, label: null })),
    extras: [
      { kind: "group", name: "web", title: "Web tier", members: ["w1", "w2"] },
      { kind: "group", name: "db", title: "Databases", members: ["d1", "d2"] },
    ],
  });
  assert.ok(!rectsOverlap(frameOf(sideBySide.skeletons, "web"), frameOf(sideBySide.skeletons, "db")), "the two frames are apart");
});

test("a dragged comparison column takes its items along", () => {
  const nodes = [makeNode("tcp", "TCP", 1, { isColumn: true }), makeNode("udp", "UDP", 2, { isColumn: true })];
  const extras = [
    { kind: "item" as const, name: "_i1", column: "tcp", text: "Reliable" },
    { kind: "item" as const, name: "_i2", column: "tcp", text: "Ordered" },
    { kind: "item" as const, name: "_i3", column: "udp", text: "Fast" },
    { kind: "item" as const, name: "_i4", column: "udp", text: "No handshake" },
  ];
  const before = layoutCanvas({ title: "TCP vs UDP", layout: "compare", direction: "right", theme: "dark", nodes, edges: [], extras });
  const tcpRect = before.boxesByName.get("tcp")!;
  nodes[0].pinnedCenter = { x: tcpRect.x + tcpRect.width / 2 + 600, y: tcpRect.y + tcpRect.height / 2 };
  const after = layoutCanvas({ title: "TCP vs UDP", layout: "compare", direction: "right", theme: "dark", nodes, edges: [], extras });
  assertNoOverlaps(after.boxesByName, "dragged column");
  assert.ok(after.boxesByName.get("_i1")!.x > before.boxesByName.get("_i1")!.x + 500, "its items moved with it");
});

test("a stack with two separately connected parts stays one stack", () => {
  const nodes = ["app", "transport", "network", "link"].map((name, index) => makeNode(name, name, index + 1));
  const { boxesByName } = layoutCanvas({
    title: "OSI",
    layout: "stack",
    direction: "down",
    theme: "dark",
    nodes,
    edges: [{ from: "app", to: "transport", style: "arrow", label: null }, { from: "network", to: "link", style: "arrow", label: null }],
    extras: [],
  });
  const xs = new Set(["app", "transport", "network", "link"].map((name) => boxesByName.get(name)!.x));
  assert.equal(xs.size, 1, "one column");
});

test("a new part joined to the user's box goes next to it; the drawing from before stays", () => {
  const userBox = { name: "u1", x: 900, y: 600, width: 160, height: 70, label: "Retry" };
  const earlier = [makeNode("client", "Client", 1, { generation: 1 }), makeNode("server", "Server", 2, { generation: 1 })];
  const earlierEdges: CanvasEdge[] = [{ from: "client", to: "server", style: "arrow", label: null, generation: 1 }];
  const before = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes: earlier, edges: earlierEdges, extras: [] }, [userBox]);
  const nodes = [...earlier, makeNode("backoff", "Back off", 3, { generation: 2 })];
  const edges: CanvasEdge[] = [...earlierEdges, { from: "u1", to: "backoff", style: "arrow", label: null, generation: 2 }, { from: "backoff", to: "client", style: "arrow", label: null, generation: 2 }];
  const after = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] }, [userBox]);
  for (const name of ["client", "server"]) assert.deepEqual(after.boxesByName.get(name), before.boxesByName.get(name), `${name} stayed`);
  const backoff = after.boxesByName.get("backoff")!;
  assert.ok(Math.abs(backoff.x - (userBox.x + userBox.width + 110)) < 70, `backoff sits right of the user's box (x ${backoff.x})`);
});

test("the user's circle around a box is an annotation: Claude's drawing doesn't move away from it", () => {
  const nodes = [makeNode("a", "A", 1), makeNode("b", "B", 2)];
  const edges: CanvasEdge[] = [{ from: "a", to: "b", style: "arrow", label: null }];
  const before = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] });
  const aRect = before.boxesByName.get("a")!;
  const circle = { name: "u1", x: aRect.x - 20, y: aRect.y - 20, width: aRect.width + 40, height: aRect.height + 40, label: null, isAnnotation: true };
  const after = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] }, [circle]);
  assert.deepEqual(after.boxesByName.get("a"), aRect);
});


// MARK: Third review fixes (2026-11-08)

test("a loop back with siblings in the way goes around them", () => {
  const nodes = ["login", "check", "twofa", "locked", "home"].map((name, index) => makeNode(name, name === "locked" ? "Locked out" : name, index + 1));
  const arrow = (from: string, to: string, label: string | null = null): CanvasEdge => ({ from, to, style: "arrow", label });
  const edges = [arrow("login", "check"), arrow("check", "twofa"), arrow("check", "locked"), arrow("twofa", "home"), arrow("twofa", "check", "wrong code")];
  for (const direction of ["down", "right"] as const) {
    const { boxesByName, skeletons } = layoutCanvas({ title: "", layout: "flowchart", direction, theme: "dark", nodes, edges, extras: [] });
    const loop = skeletons.find((skeleton) => skeleton.id === "cognify:twofa>check")!;
    for (const [name, rect] of boxesByName) {
      if (name === "twofa" || name === "check") continue;
      for (const sample of arcSamples(loop)) {
        assert.ok(!(sample.x > rect.x && sample.x < rect.x + rect.width && sample.y > rect.y && sample.y < rect.y + rect.height), `${direction}: the loop runs through ${name}`);
      }
    }
  }
});

test("a self-loop goes where there's room, not into a sibling", () => {
  const nodes = [makeNode("send", "Send", 1), makeNode("ok", "OK", 2), makeNode("retry", "Retry", 3)];
  const edges: CanvasEdge[] = [
    { from: "send", to: "ok", style: "arrow", label: null },
    { from: "send", to: "retry", style: "arrow", label: null },
    { from: "retry", to: "retry", style: "arrow", label: "again" },
  ];
  const { boxesByName, skeletons } = layoutCanvas({ title: "", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] });
  const loop = skeletons.find((skeleton) => skeleton.id === "cognify:retry>retry")!;
  const okRect = boxesByName.get("ok")!;
  for (const point of loop.points as number[][]) {
    const x = Number(loop.x) + point[0];
    const y = Number(loop.y) + point[1];
    assert.ok(!(x > okRect.x && x < okRect.x + okRect.width && y > okRect.y && y < okRect.y + okRect.height), "the loop stays out of OK");
  }
});

test("a stack keeps its order when a group's layers aren't next to each other", () => {
  const { boxesByName, skeletons } = layoutCanvas({
    title: "Layers",
    layout: "stack",
    direction: "down",
    theme: "dark",
    nodes: [makeNode("app", "Application", 1), makeNode("tr", "Transport", 2), makeNode("net", "Network", 3)],
    edges: [],
    extras: [{ kind: "group", name: "sw", title: "Software", members: ["app", "net"] }],
  });
  assert.ok(boxesByName.get("app")!.y < boxesByName.get("tr")!.y && boxesByName.get("tr")!.y < boxesByName.get("net")!.y, "in the order written");
  const outlines = skeletons.filter((skeleton) => String(skeleton.id).startsWith("cognify:sw/outline-"));
  assert.equal(outlines.length, 2, "an outline per layer");
  for (const outline of outlines) assert.ok(!rectsOverlap({ x: Number(outline.x), y: Number(outline.y), width: Number(outline.width), height: Number(outline.height) }, boxesByName.get("tr")!));
});

test("the user's box joined to the drawing: nothing old moves, the new node takes a clear spot", () => {
  const earlier = [makeNode("client", "Client", 1, { generation: 1 }), makeNode("server", "Server", 2, { generation: 1 }), makeNode("db", "Database", 3, { generation: 1 })];
  const earlierEdges: CanvasEdge[] = [
    { from: "client", to: "server", style: "arrow", label: null, generation: 1 },
    { from: "server", to: "db", style: "arrow", label: null, generation: 1 },
  ];
  const before = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes: earlier, edges: earlierEdges, extras: [] });
  const clientRect = before.boxesByName.get("client")!;
  const userBox = { name: "u1", x: clientRect.x - 320, y: clientRect.y, width: 160, height: clientRect.height, label: "Retry" };
  // Only an arrow from the user's box to the server: the drawing stays.
  const linked = layoutCanvas(
    { title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes: earlier, edges: [...earlierEdges, { from: "u1", to: "server", style: "arrow", label: "reads", generation: 2 }], extras: [] },
    [userBox],
  );
  for (const name of ["client", "server", "db"]) assert.deepEqual(linked.boxesByName.get(name), before.boxesByName.get(name), `${name} stayed`);
  // A new node between the user's box and the server: next to the box, not slid past the whole drawing.
  const nodes = [...earlier, makeNode("retry", "Retry with backoff", 4, { generation: 2 })];
  const edges: CanvasEdge[] = [...earlierEdges, { from: "u1", to: "retry", style: "arrow", label: null, generation: 2 }, { from: "retry", to: "server", style: "arrow", label: null, generation: 2 }];
  const after = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] }, [userBox]);
  for (const name of ["client", "server", "db"]) assert.deepEqual(after.boxesByName.get(name), before.boxesByName.get(name), `${name} stayed`);
  const retry = after.boxesByName.get("retry")!;
  assert.ok(Math.hypot(retry.x - userBox.x, retry.y - userBox.y) < 400, `retry is near the user's box (${retry.x}, ${retry.y})`);
  assertNoOverlaps(new Map([...after.boxesByName, ["u1", userBox]]), "retry beside the user's box");
});

test("dragging one box doesn't pull the rest of the drawing along", () => {
  const nodes = [makeNode("a", "A", 1, { generation: 1 }), makeNode("b", "B", 2, { generation: 1 }), makeNode("c", "C", 3, { generation: 1 })];
  const edges: CanvasEdge[] = [
    { from: "a", to: "b", style: "arrow", label: null, generation: 1 },
    { from: "b", to: "c", style: "arrow", label: null, generation: 1 },
  ];
  const before = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] });
  const cRect = before.boxesByName.get("c")!;
  nodes[2] = { ...nodes[2], pinnedCenter: { x: cRect.x + cRect.width / 2 + 500, y: cRect.y + cRect.height / 2 + 400 }, pinnedGeneration: 1 };
  const after = layoutCanvas({ title: "Flow", layout: "flowchart", direction: "right", theme: "dark", nodes, edges, extras: [] });
  for (const name of ["a", "b"]) assert.deepEqual(after.boxesByName.get(name), before.boxesByName.get(name), `${name} stayed`);
});

test("a canvas Claude reopened but never showed keeps what the user saw; only that reply's drawing waits", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|DNS]]")!, context);
  for (const marker of ["[[draw:node browser|Browser]]", "[[draw:node resolver|Resolver]]"]) await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  const seen = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id);
  await store.reconcileHiddenElements(sessionId, { openCanvasNumber: null, appliedClaudeElementIds: [], shownCanvasNumbers: [1] });
  // The next reply goes back to canvas 1 and adds root, but the voice is cut before it opens.
  context.drawingCanvas.number = null;
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:open 1]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node root|Root]]")!, context);
  const reconcile = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: null, appliedClaudeElementIds: [], shownCanvasNumbers: [] });
  assert.deepEqual(reconcile.neverShownCanvases.map(({ isNew, hiddenDescriptions }) => ({ isNew, hiddenDescriptions })), [{ isNew: false, hiddenDescriptions: ['root ("Root")'] }]);
  const reopened = (await store.getCanvas(sessionId, 1))!.skeletons.map((skeleton) => skeleton.id);
  assert.ok(seen.every((id) => reopened.includes(id)) && !reopened.includes("cognify:root"), `kept: ${reopened.join(", ")}`);
});

test("a held-back repeated message can be carried on by its ~2 name, and an erased one comes back in place", async () => {
  assert.deepEqual(parseDrawMarker("[[draw:arrow client>server~2|ACK]]"), { action: "arrow", from: "client", to: "server", style: "arrow", label: "ACK", occurrence: 2 });
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board sequence|TCP]]")!, context);
  for (const marker of ["[[draw:node client|Client]]", "[[draw:node server|Server]]", "[[draw:arrow client>server|SYN]]", "[[draw:arrow server>client|SYN-ACK]]", "[[draw:arrow client>server|ACK]]"]) {
    await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  }
  const drawn = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id).filter((id) => !id.startsWith("cognify:client>server~2"));
  await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: drawn });
  const carried = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:arrow client>server~2|ACK]]")!, context);
  assert.ok(carried.kind === "changed" && carried.revealIds.includes("cognify:client>server~2"));
  // The user erases SYN; asked to bring it back, Claude writes it again: the same message, in its place.
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "erased", id: "cognify:client>server" }]);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:arrow client>server|SYN]]")!, context);
  const edges = (await store.getActiveCanvas(sessionId))!.canvas.diagram.edges;
  assert.deepEqual(edges.map((edge) => [edge.name, edge.erasedByUser ?? false]), [["client>server", false], ["server>client", false], ["client>server~2", false]]);
});

test("after Clear everything a fresh drawing has its title and none of the old drags", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|DNS]]")!, context);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node browser|Browser]]")!, context);
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [
    { kind: "moved", id: "cognify:browser", x: 900, y: 500, width: 150, height: 60, resized: false },
    { kind: "clearedEverything" },
  ]);
  await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:node browser|Your browser]]")!, context);
  const canvas = (await store.getActiveCanvas(sessionId))!.canvas;
  const skeletons = store.skeletonsFor(canvas, null);
  assert.ok(skeletons.some((skeleton) => skeleton.id === titleElementId), "the title is back");
  const browser = skeletons.find((skeleton) => skeleton.id === "cognify:browser")!;
  assert.ok(Number(browser.x) < 300, `at its layout spot (x ${browser.x})`);
});

test("erasing a tree's connecting line sticks", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board tree|DNS]]")!, context);
  for (const marker of ["[[draw:node root|Root]]", "[[draw:node com|.com|under=root]]"]) await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  await store.saveScene(sessionId, 1, { elements: [], files: {} }, null, true, [{ kind: "erased", id: "cognify:root>com" }]);
  const ids = store.skeletonsFor((await store.getActiveCanvas(sessionId))!.canvas, null).map((skeleton) => skeleton.id);
  assert.ok(!ids.includes("cognify:root>com") && ids.includes("cognify:com"));
});

test("a message to a party that isn't drawn yet waits with it; a timeline's axis never shows alone", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board sequence|TCP]]")!, context);
  for (const marker of ["[[draw:node client|Client]]", "[[draw:node server|Server]]"]) await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  await store.reconcileHiddenElements(sessionId, { openCanvasNumber: 1, appliedClaudeElementIds: ["cognify:client", "cognify:client/lifeline"] });
  const fin = await store.applyDrawMarker(sessionId, parseDrawMarker("[[draw:arrow client>server|FIN]]")!, context);
  assert.ok(fin.kind === "changed" && !fin.skeletons.some((skeleton) => skeleton.id.startsWith("cognify:client>server")), "FIN waits for server");

  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board timeline|History]]")!, context);
  for (const marker of ["[[draw:node web|The web]]", "[[draw:node mobile|Mobile]]"]) await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  const reconcile = await store.reconcileHiddenElements(sessionId, { openCanvasNumber: null, appliedClaudeElementIds: [], shownCanvasNumbers: [] });
  assert.ok(reconcile.neverShownCanvases.some((canvas) => canvas.number === 2));
  const reopened = await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:open 2]]")!, context);
  assert.ok(reopened.kind === "opened" && reopened.skeletons.length === 0, "no axis or title on their own");
});

test("a box beside a group frame is the user's, not an annotation; a word beside a node is", async () => {
  const { store, sessionId, context } = await makeCanvasStore();
  await store.applyCanvasMarker(sessionId, parseCanvasMarker("[[canvas:new board|Flow]]")!, context);
  for (const marker of ["[[draw:node a|Client]]", "[[draw:node b|Server]]", "[[draw:arrow a>b]]", "[[draw:group mine|Your side|a]]"]) await store.applyDrawMarker(sessionId, parseDrawMarker(marker)!, context);
  const canvas = (await store.getActiveCanvas(sessionId))!.canvas;
  const skeletons = store.skeletonsFor(canvas, null);
  const aRect = skeletons.find((skeleton) => skeleton.id === "cognify:a")!;
  const sceneElements = skeletons.filter((skeleton) => skeleton.type !== "arrow").map((skeleton) => ({ ...skeleton }));
  const userBox = { id: "box1", type: "rectangle", x: Number(aRect.x), y: Number(aRect.y) + Number(aRect.height) + 14, width: 150, height: 90 };
  const userWord = { id: "word1", type: "text", text: "why?", x: Number(aRect.x) + Number(aRect.width) + 12, y: Number(aRect.y), width: 50, height: 25 };
  await store.saveScene(sessionId, 1, { elements: [...sceneElements, userBox, userWord], files: {} }, null, true);
  const after = (await store.getActiveCanvas(sessionId))!;
  const description = store.describeForClaude(after.canvas, after.scene, []);
  assert.match(description, /u1 rectangle/);
  const shapes = (store as unknown as { userShapesFrom: (canvas: unknown, elements: unknown[]) => Array<{ name: string; isAnnotation?: boolean }> }).userShapesFrom(after.canvas, after.scene!.elements);
  assert.deepEqual(shapes.map((shape) => [shape.name, shape.isAnnotation]), [["u1", false], ["u2", true]]);
});

test("what feeds a later step sits beside it, as a textbook draws it, and no arrow runs through a box", () => {
  const names = ["env", "sensors", "now", "state", "evolves", "predict", "does", "act", "goals", "actuators"];
  const nodes = names.map((name, index) => makeNode(name, `The ${name} step`, index + 1));
  const pairs = ["env>sensors", "sensors>now", "state>now", "evolves>now", "now>predict", "does>predict", "predict>act", "goals>act", "act>actuators", "actuators>env", "sensors>act"];
  const edges = pairs.map((pair) => ({ from: pair.split(">")[0], to: pair.split(">")[1], style: "arrow" as const, label: null }));
  for (const direction of ["down", "right"] as const) {
    const { boxesByName, skeletons } = layoutCanvas({ title: "Agent", layout: "flowchart", direction, theme: "dark", nodes, edges, extras: [] });
    const along = (name: string) => (direction === "down" ? boxesByName.get(name)!.y + boxesByName.get(name)!.height / 2 : boxesByName.get(name)!.x + boxesByName.get(name)!.width / 2);
    for (const [input, step] of [["does", "predict"], ["goals", "act"]]) assert.ok(Math.abs(along(input) - along(step)) < 2, `${direction}: ${input} is level with ${step}`);
    assert.ok(Math.abs((along("state") + along("evolves")) / 2 - along("now")) < 25, `${direction}: two inputs, either side of level`);
    const boxes = names.map((name) => boxesByName.get(name)!);
    boxes.forEach((first, index) => boxes.slice(index + 1).forEach((second) => assert.ok(!rectsOverlap(first, second, 4), `${direction}: boxes apart`)));
    for (const pair of pairs) {
      const arrow = skeletons.find((skeleton) => skeleton.id === `cognify:${pair}`)!;
      const points = (arrow.points as number[][]).map((point) => ({ x: arrow.x + point[0], y: arrow.y + point[1] }));
      for (const name of names.filter((candidate) => !pair.split(">").includes(candidate))) {
        const box = boxesByName.get(name)!;
        points.slice(1).forEach((point, index) => {
          for (let step = 0; step <= 20; step++) {
            const x = points[index].x + ((point.x - points[index].x) * step) / 20;
            const y = points[index].y + ((point.y - points[index].y) * step) / 20;
            assert.ok(!(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height), `${direction}: ${pair} runs through ${name}`);
          }
        });
      }
    }
  }
});
