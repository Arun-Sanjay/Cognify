// Each chat's canvases (Phase 5): drawings Claude builds while it explains,
// and the user's own additions.
//
// Layout inside a chat folder:
//   canvases/
//     .canvas-index.json            number → title, background, Claude's building blocks, the user's shape names
//     001 DNS resolution.excalidraw the scene, as plain Excalidraw JSON (opens in excalidraw.com and Obsidian)
//     001.png                       the scene as Claude last saw it rendered (sent with the next message when the user changed it)
//
// The bridge is the only writer. Claude changes a canvas through markers
// (canvasMarkers.ts), laid out by canvasLayout.ts; the app sends the scene
// back after every change (save_canvas), which is the record of what's
// actually on screen, the user's drawings included.
//
// Interrupts: elements Claude wrote but the voice never reached aren't drawn.
// At the start of the next turn, anything in Claude's model the app says it
// didn't draw is marked `hidden`: it keeps its place in the layout but isn't
// drawn until Claude writes its marker again ("let me carry on").
//
// The user's changes to Claude's elements (measured by the canvas page) are
// kept: an erased element is flagged `erasedByUser` (undo clears the flag;
// Claude writing it again brings it back), a dragged one stays where it was
// dropped, a relabel or a new color stays.

import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "./chatStore.js";
import { describeFigure, describePart, figureTakes, type FigurePart } from "./canvasFigures.js";
import type { CanvasBackgroundRequest, CanvasColorName, CanvasDirection, CanvasLayoutKind, CanvasMarker, DrawMarker } from "./canvasMarkers.js";
import {
  claudeElementId,
  claudeElementIdPrefix,
  defaultBoardPagePresetName,
  edgeName,
  isBoardPagePresetName,
  titleElementId,
  type BoardPagePresetName,
  type CanvasDiagram,
  type CanvasEdge,
  type CanvasExtra,
  type CanvasNode,
  type ElementSkeleton,
  type Rect,
  type UserShape,
  layoutCanvas,
  rectsOverlap,
} from "./canvasLayout.js";
import type { ScreenFrame, StoredScreenshot, StoredScreenshotDisplay } from "./protocol.js";

const canvasesFolderName = "canvases";
/** Over the live screen, labels keep below the menu bar. */
const liveMenuBarInset = 40;
const canvasIndexFileName = ".canvas-index.json";

export type StoredCanvasBackground =
  | { kind: "board" }
  /** Scene coordinates are that display image's pixels; the image sits at (0, 0). */
  | { kind: "screenshot"; screenshotNumber: number; displayNumber: number; imagePixelWidth: number; imagePixelHeight: number }
  /**
   * Over the real screen. Scene coordinates are global points with a top-left
   * origin: x as AppKit's, y measured down from the top of the main display.
   * Each display's overlay shows its own part of the scene.
   */
  | { kind: "live"; mainDisplayHeight: number };

/** Claude's building blocks and the bookkeeping around them. */
type DiagramElementState = {
  /** Written, but the voice never got there: keeps its place, isn't drawn. */
  hidden?: boolean;
  /** The user erased it on the canvas: left out of the drawing (and the layout). */
  erasedByUser?: boolean;
  /** Which user message it came after (the chat's count when it was written). */
  generation?: number;
};

export type StoredCanvas = {
  number: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  createdBy: "claude" | "user";
  background: StoredCanvasBackground;
  diagram: {
    layout: CanvasLayoutKind;
    direction: CanvasDirection;
    nodes: Array<CanvasNode & DiagramElementState>;
    edges: Array<CanvasEdge & DiagramElementState>;
    extras: Array<CanvasExtra & DiagramElementState>;
  };
  nextNodeOrder: number;
  nextExtraNumber: number;
  /** The user's shapes get short names Claude can use: Excalidraw element ID → "u1". */
  userElementNames: Record<string, string>;
  nextUserElementNumber: number;
  /** The user changed the scene since Claude last saw it: send Claude a picture with the next message. */
  changedByUserSinceClaudeLooked: boolean;
  sceneFileName: string;
  /** Parts of Claude's drawing the user erased that aren't building blocks (a note's pointer, a lifeline, the title): left out of every rebuild. */
  erasedDecorationIds?: string[];
  /** Notes, items, marks, highlights and titles the user dragged: their top-left, by element ID. */
  pinnedTopLefts?: Record<string, { x: number; y: number }>;
  /** The newest user change the app numbered and this canvas has applied (save_canvas.userChangeSequence). */
  lastUserChangeSequence?: number;
  /**
   * The page a lesson on this board is laid out on (canvasLayout.ts,
   * boardPagePresets). A board keeps the page it was made with, wherever
   * it's shown later; left out, it's the window's (every canvas made before
   * boards had a choice).
   */
  pagePreset?: BoardPagePresetName;
};

type CanvasIndexFile = {
  formatVersion: 1;
  canvases: StoredCanvas[];
  /** The canvas currently open in the app (shown, and described to Claude each turn). */
  activeCanvasNumber: number | null;
  /** How many user messages this chat's canvases have seen (see DiagramElementState.generation). */
  messageGeneration?: number;
  /** The page boards made in this chat from now on get (setPagePresetForNewBoards); left out, the window's. */
  pagePresetForNewBoards?: BoardPagePresetName;
};

/**
 * What the app had open and actually drew, sent with each message
 * (send_message.canvasState): the truth for "was this drawn?", because only
 * the app knows which of Claude's changes the voice reached.
 */
export type AppCanvasState = {
  openCanvasNumber: number | null;
  appliedClaudeElementIds: string[];
  /** Canvases the app showed since the last message (one Claude opened but the app never showed never appeared). */
  shownCanvasNumbers?: number[];
};

/** One thing the user did to Claude's elements, as the canvas page measured it (save_canvas.userChanges). */
export type CanvasUserChange =
  | { kind: "moved"; id: string; x: number; y: number; width: number; height: number; resized: boolean }
  | { kind: "erased"; id: string }
  | { kind: "restored"; id: string }
  | { kind: "relabeled"; id: string; text: string }
  | { kind: "restyled"; id: string; strokeColor: string; backgroundColor: string }
  | { kind: "clearedEverything" };

/** What reconcileHiddenElements found, for Claude's note. */
export type CanvasReconcileResult = {
  /** The open canvas's elements that weren't drawn, each named with what it shows: `server ("Server")`. */
  hiddenDescriptions: string[];
  /**
   * Canvases Claude opened in the last reply that never appeared (the voice
   * was cut off before). `isNew`: it was made in that reply (all of it is
   * held back); otherwise only what that reply drew on it, `hiddenDescriptions`.
   */
  neverShownCanvases: Array<{ number: number; title: string; isNew: boolean; hiddenDescriptions: string[] }>;
};

/** What the app needs to show a canvas. */
export type CanvasSummary = {
  number: number;
  title: string;
  background: StoredCanvasBackground & { imagePath?: string };
  theme: "dark" | "light";
  createdBy: "claude" | "user";
  updatedAt: string;
};

/** An Excalidraw scene as saved (elements, files) — kept as plain JSON. */
export type ExcalidrawScene = {
  elements: Array<Record<string, unknown>>;
  files?: Record<string, unknown>;
};

/** What a Claude marker did, for the bridge to tell the app. */
export type CanvasMarkerOutcome =
  | { kind: "opened"; canvas: CanvasSummary; scene: ExcalidrawScene | null; skeletons: ElementSkeleton[]; userChangesThrough: number }
  | { kind: "changed"; canvasNumber: number; skeletons: ElementSkeleton[]; revealIds: string[]; userChangesThrough: number }
  | { kind: "closed"; canvasNumber: number }
  | { kind: "ignored"; reason: string };

/** The turn a marker belongs to: which screenshots it may use. */
export type CanvasTurnContext = {
  /**
   * Screenshots taken or attached during this turn (live drawing needs one of
   * these; a mark on an older one counts only with the same geometry, see
   * findLiveMarkDisplay).
   */
  thisTurnScreenshots: Map<number, StoredScreenshot>;
  /** Any of the chat's screenshots (annotating an older one is fine). */
  findScreenshot: (screenshotNumber: number) => Promise<StoredScreenshot | null>;
  screenshotImagePath: (screenshot: StoredScreenshot, displayNumber: number) => Promise<string | null>;
  /**
   * The canvas this reply draws on: the one open when the turn started, then
   * whatever its own [[canvas:new/open/close]] markers say. The user opening
   * or closing a canvas mid-reply doesn't move Claude's pen.
   */
  drawingCanvas: { number: number | null };
};

export class CanvasStore {
  private readonly pendingOperationBySessionId = new Map<string, Promise<unknown>>();
  /**
   * Canvases Claude opened in the reply before the next message, and whether
   * that reply made them (in memory: after a relaunch nothing is pending).
   */
  private readonly canvasesOpenedByClaudeSinceLastMessage = new Map<string, Map<number, boolean>>();

  constructor(private readonly resolveChatFolderPath: (sessionId: string) => Promise<string>) {}

  // MARK: Reading

  async listCanvases(sessionId: string): Promise<CanvasSummary[]> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    const index = await this.readIndex(sessionId);
    return Promise.all(index.canvases.map((canvas) => this.makeSummary(sessionId, canvas)));
  }

  async getActiveCanvas(sessionId: string): Promise<{ canvas: StoredCanvas; summary: CanvasSummary; scene: ExcalidrawScene | null } | null> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    const index = await this.readIndex(sessionId);
    const canvas = index.canvases.find((candidate) => candidate.number === index.activeCanvasNumber);
    if (!canvas) return null;
    return { canvas, summary: await this.makeSummary(sessionId, canvas), scene: await this.readScene(sessionId, canvas) };
  }

  async getCanvas(
    sessionId: string,
    canvasNumber: number,
  ): Promise<{ summary: CanvasSummary; scene: ExcalidrawScene | null; skeletons: ElementSkeleton[]; userChangesThrough: number } | null> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    const index = await this.readIndex(sessionId);
    const canvas = index.canvases.find((candidate) => candidate.number === canvasNumber);
    if (!canvas) return null;
    const scene = await this.readScene(sessionId, canvas);
    return { summary: await this.makeSummary(sessionId, canvas), scene, skeletons: this.skeletonsFor(canvas, scene), userChangesThrough: canvas.lastUserChangeSequence ?? 0 };
  }

  /** The canvas open now (after the turn's reconcile, the app's), or null. */
  async getActiveCanvasNumber(sessionId: string): Promise<number | null> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    return (await this.readIndex(sessionId)).activeCanvasNumber;
  }

  /** Every canvas in the chat, by number and title (for Claude's note). */
  async listCanvasTitles(sessionId: string): Promise<Array<{ number: number; title: string }>> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    return (await this.readIndex(sessionId)).canvases.map((canvas) => ({ number: canvas.number, title: canvas.title }));
  }

  /** The PNG the app last rendered, base64 (for Claude to see the user's changes). */
  async readSnapshot(sessionId: string, canvasNumber: number): Promise<string | null> {
    try {
      return (await fs.readFile(path.join(await this.canvasesFolderPath(sessionId), snapshotFileName(canvasNumber)))).toString("base64");
    } catch {
      return null;
    }
  }

  // MARK: Claude's markers

  applyCanvasMarker(sessionId: string, marker: CanvasMarker, turnContext: CanvasTurnContext): Promise<CanvasMarkerOutcome> {
    return this.change(sessionId, async (index, now) => {
      if (marker.action === "new") {
        const background = await this.resolveBackground(marker.background, turnContext);
        if (!background) return { kind: "ignored", reason: "no screenshot to draw on" };
        const canvasNumber = index.canvases.reduce((highest, canvas) => Math.max(highest, canvas.number), 0) + 1;
        const canvas: StoredCanvas = {
          number: canvasNumber,
          title: marker.title,
          createdAt: now,
          updatedAt: now,
          createdBy: "claude",
          background,
          diagram: {
            layout: marker.layout ?? (background.kind === "board" ? "flowchart" : "free"),
            direction: marker.direction ?? "right",
            nodes: [],
            edges: [],
            extras: [],
          },
          nextNodeOrder: 1,
          nextExtraNumber: 1,
          userElementNames: {},
          nextUserElementNumber: 1,
          changedByUserSinceClaudeLooked: false,
          sceneFileName: makeSceneFileName(canvasNumber, marker.title),
          ...pagePresetOfNewCanvas(index, background),
        };
        index.canvases.push(canvas);
        index.activeCanvasNumber = canvasNumber;
        turnContext.drawingCanvas.number = canvasNumber;
        this.noteOpenedByClaude(sessionId, canvasNumber, true);
        await this.writeScene(sessionId, canvas, { elements: [], files: {} });
        return { kind: "opened", canvas: await this.makeSummary(sessionId, canvas), scene: null, skeletons: [], userChangesThrough: 0 };
      }

      const targetCanvasNumber = marker.action === "open" ? marker.canvasNumber : turnContext.drawingCanvas.number;
      const activeCanvas = index.canvases.find((canvas) => canvas.number === targetCanvasNumber);
      if (!activeCanvas) return { kind: "ignored", reason: marker.action === "open" ? `no canvas ${marker.canvasNumber}` : "no canvas is open" };
      activeCanvas.updatedAt = now;
      const userChangesThrough = activeCanvas.lastUserChangeSequence ?? 0;
      switch (marker.action) {
        case "open": {
          index.activeCanvasNumber = activeCanvas.number;
          turnContext.drawingCanvas.number = activeCanvas.number;
          this.noteOpenedByClaude(sessionId, activeCanvas.number, false);
          const scene = await this.readScene(sessionId, activeCanvas);
          return { kind: "opened", canvas: await this.makeSummary(sessionId, activeCanvas), scene, skeletons: this.skeletonsFor(activeCanvas, scene), userChangesThrough };
        }
        case "layout":
          activeCanvas.diagram.layout = marker.layout;
          if (marker.direction) activeCanvas.diagram.direction = marker.direction;
          // Claude's elements go back into the new layout, even ones the user moved.
          for (const node of activeCanvas.diagram.nodes) node.pinnedCenter = null;
          activeCanvas.pinnedTopLefts = {};
          return { kind: "changed", canvasNumber: activeCanvas.number, skeletons: this.skeletonsFor(activeCanvas, await this.readScene(sessionId, activeCanvas)), revealIds: [], userChangesThrough };
        case "clear":
          activeCanvas.diagram.nodes = [];
          activeCanvas.diagram.edges = [];
          activeCanvas.diagram.extras = [];
          activeCanvas.erasedDecorationIds = [];
          activeCanvas.pinnedTopLefts = {};
          return { kind: "changed", canvasNumber: activeCanvas.number, skeletons: [], revealIds: [], userChangesThrough };
        case "close":
          // The app may have another canvas open by now (the user's choice): leave that one be.
          if (index.activeCanvasNumber === activeCanvas.number) index.activeCanvasNumber = null;
          turnContext.drawingCanvas.number = null;
          return { kind: "closed", canvasNumber: activeCanvas.number };
      }
    });
  }

  applyDrawMarker(sessionId: string, marker: DrawMarker, turnContext: CanvasTurnContext): Promise<CanvasMarkerOutcome> {
    return this.change(sessionId, async (index, now) => {
      const canvas = index.canvases.find((candidate) => candidate.number === turnContext.drawingCanvas.number);
      if (!canvas) return { kind: "ignored", reason: "no canvas is open (start one with [[canvas:new …]])" };
      const diagram = canvas.diagram;
      const generation = index.messageGeneration ?? 0;
      const revealIds: string[] = [];
      const reveal = (name: string) => revealIds.push(claudeElementId(name));
      /** Written again: drawn now (after an interrupt), or back after the user erased it. */
      const bringBack = (element: DiagramElementState, name: string) => {
        if (!element.hidden && !element.erasedByUser) return;
        element.hidden = false;
        element.erasedByUser = false;
        reveal(name);
      };

      /** Something in a figure. Written again, it's the one already there. */
      const addPart = (target: string, content: FigurePart, color: CanvasColorName | null) => {
        const written = JSON.stringify(content);
        const existing = diagram.extras.find((extra) => extra.kind === "part" && extra.target === target && JSON.stringify(extra.content) === written);
        if (existing) return bringBack(existing, existing.name);
        const name = `_f${canvas.nextExtraNumber++}`;
        diagram.extras.push({ kind: "part", name, target, content, color, generation });
        reveal(name);
      };

      switch (marker.action) {
        case "node":
        case "column": {
          const existingNode = diagram.nodes.find((node) => node.name === marker.name);
          const label = marker.action === "node" ? marker.label : marker.title;
          if (existingNode) {
            // Written again: a relabel, and (after an interrupt) the moment it's finally drawn.
            existingNode.label = label;
            existingNode.figure = undefined;
            if (marker.action === "node") {
              if (marker.shape) existingNode.shape = marker.shape;
              if (marker.color) existingNode.color = marker.color;
              if (marker.parent) existingNode.parent = marker.parent;
            }
            bringBack(existingNode, marker.name);
          } else {
            diagram.nodes.push({
              name: marker.name,
              label,
              shape: marker.action === "node" ? marker.shape ?? "rectangle" : "rectangle",
              color: marker.action === "node" ? marker.color : null,
              parent: marker.action === "node" ? marker.parent : null,
              isColumn: marker.action === "column",
              addedOrder: canvas.nextNodeOrder++,
              pinnedCenter: null,
              generation,
            });
            reveal(marker.name);
          }
          break;
        }
        case "figure": {
          // Figures need the board's own space; over a screenshot there's nowhere to put one.
          if (canvas.background.kind !== "board") return { kind: "ignored", reason: "figures are drawn on a board ([[canvas:new board lesson|…]])" };
          const label = marker.figure.title ?? describeFigure(marker.figure);
          const color = marker.figure.kind === "maths" ? marker.color : null;
          const existingNode = diagram.nodes.find((node) => node.name === marker.name);
          if (existingNode) {
            existingNode.label = label;
            existingNode.figure = marker.figure;
            if (color) existingNode.color = color;
            bringBack(existingNode, marker.name);
          } else {
            diagram.nodes.push({ name: marker.name, label, shape: "rectangle", color, parent: null, isColumn: false, addedOrder: canvas.nextNodeOrder++, pinnedCenter: null, generation, figure: marker.figure });
            reveal(marker.name);
          }
          for (const part of marker.parts) addPart(marker.name, part, marker.color);
          break;
        }
        case "part": {
          const figure = diagram.nodes.find((node) => node.name === marker.target)?.figure;
          if (!figure) return { kind: "ignored", reason: `no figure named ${marker.target}` };
          if (!figureTakes(figure, marker.part)) return { kind: "ignored", reason: `a ${marker.part.kind} doesn't go in ${marker.target} (${describeFigure(figure)})` };
          addPart(marker.target, marker.part, marker.color);
          break;
        }
        case "arrow": {
          const pairEdges = diagram.edges.filter((edge) => edge.from === marker.from && edge.to === marker.to);
          const hasSameLabel = (edge: CanvasEdge) => (edge.label ?? "").toLowerCase() === (marker.label ?? "").toLowerCase();
          // Written again (carrying on after an interrupt, or a relabel) is the
          // same arrow. A sequence carries several messages between the same
          // two (SYN, then ACK; or a SYN sent twice): there only the carry-on
          // after an interrupt (an undrawn message with that label) is the same
          // one, and anything else is a new message.
          // Named outright (a>b~2, as the canvas note lists a repeated message): that one.
          const namedEdgeName = marker.occurrence ? `${marker.from}>${marker.to}~${marker.occurrence}` : null;
          const isUndrawn = (candidate: CanvasEdge & DiagramElementState) => candidate.hidden === true || candidate.erasedByUser === true;
          let edge = namedEdgeName
            ? pairEdges.find((candidate) => edgeName(candidate) === namedEdgeName)
            : diagram.layout === "sequence"
              ? pairEdges.find((candidate) => isUndrawn(candidate) && hasSameLabel(candidate))
              : pairEdges.find(hasSameLabel) ?? pairEdges[0];
          if (edge) {
            if (marker.label) edge.label = marker.label;
            edge.style = marker.style;
            edge.hidden = false;
            edge.erasedByUser = false;
          } else {
            const usedNames = new Set(diagram.edges.map(edgeName));
            let name = `${marker.from}>${marker.to}`;
            for (let occurrence = 2; usedNames.has(name); occurrence++) name = `${marker.from}>${marker.to}~${occurrence}`;
            if (namedEdgeName && !usedNames.has(namedEdgeName) && diagram.layout === "sequence") name = namedEdgeName;
            edge = { from: marker.from, to: marker.to, style: marker.style, label: marker.label, name, generation };
            diagram.edges.push(edge);
          }
          revealIds.push(claudeElementId(edgeName(edge)));
          break;
        }
        case "note":
        case "highlight": {
          // The same highlight, or the same note written again, is the one
          // already there; a different note on the same element is a new one.
          const existingExtra = diagram.extras.find(
            (extra) =>
              extra.kind === marker.action &&
              "target" in extra &&
              extra.target === marker.target &&
              (marker.action === "highlight" || (extra.kind === "note" && extra.text.toLowerCase() === marker.text.toLowerCase())),
          );
          if (existingExtra) {
            existingExtra.hidden = false;
            existingExtra.erasedByUser = false;
            reveal(existingExtra.name);
            break;
          }
          // Bridge-made names start with "_", which Claude's never do.
          const name = `_${marker.action === "note" ? "n" : "h"}${canvas.nextExtraNumber++}`;
          diagram.extras.push(
            marker.action === "note"
              ? { kind: "note", name, target: marker.target, text: marker.text, generation }
              : { kind: "highlight", name, target: marker.target, generation },
          );
          reveal(name);
          break;
        }
        case "group": {
          const existingGroup = diagram.extras.find((extra) => extra.kind === "group" && extra.name === marker.name);
          if (existingGroup && existingGroup.kind === "group") {
            existingGroup.title = marker.title;
            existingGroup.members = marker.members;
            existingGroup.hidden = false;
            existingGroup.erasedByUser = false;
          } else {
            diagram.extras.push({ kind: "group", name: marker.name, title: marker.title, members: marker.members, generation });
          }
          reveal(marker.name);
          break;
        }
        case "item": {
          const existingItem = diagram.extras.find((extra) => extra.kind === "item" && extra.column === marker.column && extra.text.toLowerCase() === marker.text.toLowerCase());
          if (existingItem) {
            existingItem.hidden = false;
            existingItem.erasedByUser = false;
            reveal(existingItem.name);
            break;
          }
          const name = `_i${canvas.nextExtraNumber++}`;
          diagram.extras.push({ kind: "item", name, column: marker.column, text: marker.text, generation });
          reveal(name);
          break;
        }
        case "edit": {
          const node = diagram.nodes.find((candidate) => candidate.name === marker.name);
          const extra = diagram.extras.find((candidate) => candidate.name === marker.name);
          const edge = diagram.edges.find((candidate) => edgeName(candidate) === marker.name);
          if (node) {
            node.label = marker.label;
            if (node.figure) node.figure = { ...node.figure, title: marker.label };
          } else if (edge) edge.label = marker.label;
          else if (extra?.kind === "note") extra.text = marker.label;
          else if (extra?.kind === "item") extra.text = marker.label;
          else if (extra?.kind === "group") extra.title = marker.label;
          else if (extra?.kind === "mark") extra.label = marker.label;
          else return { kind: "ignored", reason: `nothing named ${marker.name}` };
          break;
        }
        case "remove": {
          if (!removeFromDiagram(canvas, marker.name)) return { kind: "ignored", reason: `nothing named ${marker.name}` };
          break;
        }
        case "mark": {
          const converted = await this.convertMarkCoordinates(canvas, marker, turnContext);
          if (!converted) return { kind: "ignored", reason: `${marker.shape} at screenshot ${marker.coordinates.screenshotNumber} display ${marker.coordinates.displayNumber} doesn't fit this canvas` };
          // The same mark written again (carrying on): same shape and label, about the same place.
          const tolerance = Math.max(converted.bounds?.width ?? 1000, converted.bounds?.height ?? 1000) * 0.03;
          const existingMark = diagram.extras.find(
            (extra) =>
              extra.kind === "mark" &&
              extra.shape === marker.shape &&
              (extra.label ?? "").toLowerCase() === (marker.label ?? "").toLowerCase() &&
              extra.values.length === converted.values.length &&
              extra.values.every((value, index) => Math.abs(value - converted.values[index]) <= tolerance),
          );
          if (existingMark) {
            existingMark.hidden = false;
            existingMark.erasedByUser = false;
            reveal(existingMark.name);
            break;
          }
          const name = `_m${canvas.nextExtraNumber++}`;
          diagram.extras.push({ kind: "mark", name, shape: marker.shape, values: converted.values, label: marker.label, bounds: converted.bounds, generation });
          reveal(name);
          break;
        }
      }
      canvas.updatedAt = now;
      const scene = await this.readScene(sessionId, canvas);
      return { kind: "changed", canvasNumber: canvas.number, skeletons: this.skeletonsFor(canvas, scene), revealIds, userChangesThrough: canvas.lastUserChangeSequence ?? 0 };
    });
  }

  private noteOpenedByClaude(sessionId: string, canvasNumber: number, isNew: boolean): void {
    if (!this.canvasesOpenedByClaudeSinceLastMessage.has(sessionId)) this.canvasesOpenedByClaudeSinceLastMessage.set(sessionId, new Map());
    const opened = this.canvasesOpenedByClaudeSinceLastMessage.get(sessionId)!;
    opened.set(canvasNumber, isNew || opened.get(canvasNumber) === true);
  }

  // MARK: The user's side

  /** A blank board the user opened themselves (the canvas button). */
  newUserCanvas(sessionId: string, title: string): Promise<CanvasSummary> {
    return this.change(sessionId, async (index, now) => {
      const canvasNumber = index.canvases.reduce((highest, canvas) => Math.max(highest, canvas.number), 0) + 1;
      const canvas: StoredCanvas = {
        number: canvasNumber,
        title,
        createdAt: now,
        updatedAt: now,
        createdBy: "user",
        background: { kind: "board" },
        diagram: { layout: "flowchart", direction: "right", nodes: [], edges: [], extras: [] },
        nextNodeOrder: 1,
        nextExtraNumber: 1,
        userElementNames: {},
        nextUserElementNumber: 1,
        changedByUserSinceClaudeLooked: false,
        sceneFileName: makeSceneFileName(canvasNumber, title),
        ...pagePresetOfNewCanvas(index, { kind: "board" }),
      };
      index.canvases.push(canvas);
      index.activeCanvasNumber = canvasNumber;
      await this.writeScene(sessionId, canvas, { elements: [], files: {} });
      return this.makeSummary(sessionId, canvas);
    });
  }

  /**
   * The page that boards made in this chat from now on are laid out on:
   * Claude's ([[canvas:new board …]], in a reply or a prepared lesson) and
   * the user's own alike. "stage" while the chat is taught on the full-screen
   * stage, "window" again when it's back in the window. Kept with the chat,
   * so it holds across a bridge restart; a board already made keeps the page
   * it was made with.
   */
  async setPagePresetForNewBoards(sessionId: string, pagePreset: BoardPagePresetName): Promise<void> {
    if (!isBoardPagePresetName(pagePreset)) throw new Error(`No board page called "${String(pagePreset)}"`);
    // Every message says which it is: the index is only written when that changes.
    if ((await this.getPagePresetForNewBoards(sessionId)) === pagePreset) return;
    return this.change(sessionId, async (index) => {
      // The window's is what a chat has when nothing is said: its index stays as it always was.
      if (pagePreset === defaultBoardPagePresetName) delete index.pagePresetForNewBoards;
      else index.pagePresetForNewBoards = pagePreset;
    });
  }

  /** The page a board made in this chat now would get. */
  async getPagePresetForNewBoards(sessionId: string): Promise<BoardPagePresetName> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    return pagePresetForNewBoardsIn(await this.readIndex(sessionId));
  }

  /** The app opened or closed a canvas. */
  setActiveCanvas(sessionId: string, canvasNumber: number | null): Promise<void> {
    return this.change(sessionId, async (index) => {
      index.activeCanvasNumber = canvasNumber !== null && index.canvases.some((canvas) => canvas.number === canvasNumber) ? canvasNumber : null;
    });
  }

  /**
   * The scene as it is on screen, after Claude's elements were drawn or the
   * user drew. Names the user's new shapes, applies what they did to
   * Claude's elements, and stores the PNG Claude will see next.
   * `userChangeSequence` is the app's number for these changes: every
   * canvas event says how far it has got (`userChangesThrough`), so the app
   * knows which of the user's changes Claude's next drawing already has.
   */
  saveScene(
    sessionId: string,
    canvasNumber: number,
    scene: ExcalidrawScene,
    snapshotPngBase64: string | null,
    changedByUser: boolean,
    userChanges: CanvasUserChange[] | null = null,
    userChangeSequence: number | null = null,
  ): Promise<void> {
    return this.change(sessionId, async (index) => {
      const canvas = index.canvases.find((candidate) => candidate.number === canvasNumber);
      if (!canvas) throw new Error(`No canvas ${canvasNumber}`);
      const liveElements = scene.elements.filter((element) => !element.isDeleted);
      for (const element of liveElements) {
        const elementId = String(element.id);
        if (elementId.startsWith(claudeElementIdPrefix) || element.containerId) continue;
        if (!canvas.userElementNames[elementId]) canvas.userElementNames[elementId] = `u${canvas.nextUserElementNumber++}`;
      }
      if (changedByUser) canvas.changedByUserSinceClaudeLooked = true;
      // Even in a report of Claude's drawing ("Clear everything" on a view with nothing drawn yet goes out with the next one).
      if (userChanges && userChanges.length > 0) applyUserChangesToClaudeElements(canvas, userChanges, index.messageGeneration ?? 0);
      if (userChangeSequence !== null && userChangeSequence > (canvas.lastUserChangeSequence ?? 0)) canvas.lastUserChangeSequence = userChangeSequence;
      canvas.updatedAt = new Date().toISOString();
      // The app sends only files added since its last report (a screenshot
      // goes once): keep the saved ones that elements still use.
      const savedScene = await this.readScene(sessionId, canvas);
      const usedFileIds = new Set(liveElements.map((element) => element.fileId).filter((fileId): fileId is string => typeof fileId === "string"));
      const mergedFiles = Object.fromEntries(
        Object.entries({ ...(savedScene?.files ?? {}), ...(scene.files ?? {}) }).filter(([fileId]) => usedFileIds.has(fileId)),
      );
      // Deleted elements (kept by the page for merging between views) aren't saved.
      await this.writeScene(sessionId, canvas, { elements: liveElements, files: mergedFiles });
      const snapshotPath = path.join(await this.canvasesFolderPath(sessionId), snapshotFileName(canvasNumber));
      if (snapshotPngBase64) {
        await fs.writeFile(snapshotPath, Buffer.from(snapshotPngBase64, "base64"));
      } else if (changedByUser) {
        // An old picture would show Claude a canvas that's gone (it was emptied, or the export failed).
        await fs.rm(snapshotPath, { force: true });
      }
    });
  }

  /**
   * At the start of a turn. The app says which canvas it has open and which
   * of Claude's elements it actually drew (`appCanvasState`), and the bridge
   * follows: the open canvas becomes the app's (after a relaunch or a chat
   * switch they could differ), and what Claude wrote but the user never saw
   * drawn (the voice was interrupted) becomes hidden, so Claude's next marker
   * doesn't draw it all at once. A canvas Claude opened in the last reply
   * that never appeared at all is hidden whole. Only what could be drawn
   * counts (an arrow to a box that's gone never will be). Without the app's
   * state (an older app), the saved scene is the fallback.
   */
  reconcileHiddenElements(sessionId: string, appCanvasState: AppCanvasState | null = null): Promise<CanvasReconcileResult> {
    return this.change(sessionId, async (index) => {
      // The reply that just ended wrote at this count (see DiagramElementState.generation).
      const lastReplyGeneration = index.messageGeneration ?? 0;
      index.messageGeneration = lastReplyGeneration + 1;
      const openedByClaude = this.canvasesOpenedByClaudeSinceLastMessage.get(sessionId) ?? new Map<number, boolean>();
      this.canvasesOpenedByClaudeSinceLastMessage.delete(sessionId);
      const neverShownCanvases: CanvasReconcileResult["neverShownCanvases"] = [];
      if (appCanvasState) {
        const shownNumbers = appCanvasState.shownCanvasNumbers ? new Set(appCanvasState.shownCanvasNumbers) : null;
        for (const [openedNumber, isNew] of openedByClaude) {
          const wasShown = shownNumbers
            ? shownNumbers.has(openedNumber)
            : appCanvasState.openCanvasNumber === openedNumber || index.activeCanvasNumber !== openedNumber;
          const openedCanvas = index.canvases.find((candidate) => candidate.number === openedNumber);
          if (wasShown || !openedCanvas || openedNumber === appCanvasState.openCanvasNumber) continue;
          // A canvas the user saw before keeps what they saw: only the last reply's drawing on it waits.
          const descriptions: string[] = [];
          const holdBack = (element: DiagramElementState, description: string) => {
            if (element.erasedByUser || (!isNew && element.generation !== lastReplyGeneration)) return;
            element.hidden = true;
            descriptions.push(description);
          };
          for (const node of openedCanvas.diagram.nodes) holdBack(node, `${node.name} ("${node.label}")`);
          for (const edge of openedCanvas.diagram.edges) holdBack(edge, `${edgeName(edge)}${edge.label ? ` ("${edge.label}")` : ""}`);
          for (const extra of openedCanvas.diagram.extras) holdBack(extra, `${extra.name} (${describeExtra(extra)})`);
          if (isNew || descriptions.length > 0) neverShownCanvases.push({ number: openedCanvas.number, title: openedCanvas.title, isNew, hiddenDescriptions: descriptions });
        }
        const appCanvasExists = appCanvasState.openCanvasNumber !== null && index.canvases.some((canvas) => canvas.number === appCanvasState.openCanvasNumber);
        index.activeCanvasNumber = appCanvasExists ? appCanvasState.openCanvasNumber : null;
      }
      const canvas = index.canvases.find((candidate) => candidate.number === index.activeCanvasNumber);
      if (!canvas) return { hiddenDescriptions: [], neverShownCanvases };
      const scene = await this.readScene(sessionId, canvas);
      const liveElements = (scene?.elements ?? []).filter((element) => !element.isDeleted);
      let drawnIds: Set<string>;
      if (appCanvasState) {
        drawnIds = new Set(appCanvasState.appliedClaudeElementIds);
      } else {
        if (!scene) return { hiddenDescriptions: [], neverShownCanvases };
        drawnIds = new Set(liveElements.map((element) => String(element.id)));
      }
      // What the layout would draw with nothing held back.
      const drawableIds = new Set(layoutCanvas(this.diagramFor(canvas, { includeHidden: true }), this.userShapesFrom(canvas, liveElements)).skeletons.map((skeleton) => skeleton.id));
      const hiddenDescriptions: string[] = [];
      const reconcile = (element: DiagramElementState, name: string, description: string) => {
        const elementId = claudeElementId(name);
        if (element.erasedByUser || !hasElement(drawableIds, elementId)) {
          element.hidden = false;
          return;
        }
        element.hidden = !hasElement(drawnIds, elementId);
        if (element.hidden) hiddenDescriptions.push(description);
      };
      for (const node of canvas.diagram.nodes) reconcile(node, node.name, `${node.name} ("${node.label}")`);
      for (const edge of canvas.diagram.edges) reconcile(edge, edgeName(edge), `${edgeName(edge)}${edge.label ? ` ("${edge.label}")` : ""}`);
      for (const extra of canvas.diagram.extras) reconcile(extra, extra.name, `${extra.name} (${describeExtra(extra)})`);
      return { hiddenDescriptions, neverShownCanvases };
    });
  }

  /** Claude saw the canvas (its description and picture went with a message). */
  markSeenByClaude(sessionId: string, canvasNumber: number): Promise<void> {
    return this.change(sessionId, async (index) => {
      const canvas = index.canvases.find((candidate) => candidate.number === canvasNumber);
      if (canvas) canvas.changedByUserSinceClaudeLooked = false;
    });
  }

  // MARK: Describing it to Claude

  /**
   * The canvas as Claude should think of it this turn: its elements by name,
   * the user's drawings as u1, u2…, and what wasn't drawn yet.
   */
  describeForClaude(
    canvas: StoredCanvas,
    scene: ExcalidrawScene | null,
    hiddenDescriptions: string[],
    options: { hasPicture: boolean; latestScreenshot?: StoredScreenshot | null } = { hasPicture: false },
  ): string {
    const liveElements = (scene?.elements ?? []).filter((element) => !element.isDeleted);
    // Over the live screen the scene is in screen points, but Claude's marks
    // use screenshot pixels: describe the user's drawings in the latest
    // screenshot's pixels, so Claude can relate them to what it sees.
    const describePosition = (x: number, y: number, width: number, height: number): string => {
      if (canvas.background.kind === "live" && options.latestScreenshot) {
        const mainDisplayHeight = canvas.background.mainDisplayHeight;
        const displayIndex = options.latestScreenshot.displays.findIndex((display) => {
          const displayTop = mainDisplayHeight - (display.frame.y + display.frame.height);
          return x >= display.frame.x && x < display.frame.x + display.frame.width && y >= displayTop && y < displayTop + display.frame.height;
        });
        const display = options.latestScreenshot.displays[displayIndex];
        if (display) {
          const displayTop = mainDisplayHeight - (display.frame.y + display.frame.height);
          const scaleX = display.pixelWidth / display.frame.width;
          const scaleY = display.pixelHeight / display.frame.height;
          return `on screenshot ${options.latestScreenshot.number} display ${displayIndex + 1} at x ${Math.round((x - display.frame.x) * scaleX)}, y ${Math.round((y - displayTop) * scaleY)} (pixels), ${Math.round(width * scaleX)}×${Math.round(height * scaleY)}`;
        }
      }
      return `at x ${Math.round(x)}, y ${Math.round(y)}, ${Math.round(width)}×${Math.round(height)}`;
    };
    const backgroundDescription =
      canvas.background.kind === "board"
        ? `a board, ${canvas.diagram.layout} layout${canvas.diagram.layout === "flowchart" ? (canvas.diagram.direction === "down" ? ", top to bottom" : ", left to right") : ""}`
        : canvas.background.kind === "screenshot"
          ? `drawn over screenshot ${canvas.background.screenshotNumber} (display ${canvas.background.displayNumber}); coordinates are that display image's pixels`
          : "drawn over the live screen";
    const lines = [`(Canvas ${canvas.number} "${canvas.title}" is open: ${backgroundDescription}. Metadata from the app, not something the user said.)`];

    // Only what's actually drawn (an arrow whose other end is gone isn't).
    const drawnIds = new Set(this.skeletonsFor(canvas, scene).map((skeleton) => skeleton.id));
    const visibleNodes = canvas.diagram.nodes.filter((node) => drawnIds.has(claudeElementId(node.name)));
    if (visibleNodes.length > 0) {
      lines.push(`Your elements: ${visibleNodes.map((node) => node.figure ? `${node.name} (${describeFigure(node.figure)}${node.figure.title ? `, titled "${node.figure.title}"` : ""})` : `${node.name} "${node.label}"${node.shape !== "rectangle" ? ` (${node.shape})` : ""}`).join(", ")}.`);
    }
    // By name: a second message between the same two in a sequence is a>b~2.
    const visibleEdges = canvas.diagram.edges.filter((edge) => drawnIds.has(claudeElementId(edgeName(edge))));
    if (visibleEdges.length > 0) {
      lines.push(`Your arrows: ${visibleEdges.map((edge) => `${edgeName(edge)}${edge.label ? ` "${edge.label}"` : ""}`).join(", ")}.`);
    }
    const visibleExtras = canvas.diagram.extras.filter((extra) => hasElement(drawnIds, claudeElementId(extra.name)));
    if (visibleExtras.length > 0) {
      lines.push(`Also: ${visibleExtras.map(describeExtra).join("; ")}.`);
    }
    const erasedNames = [
      ...canvas.diagram.nodes.filter((node) => node.erasedByUser).map((node) => node.name),
      ...canvas.diagram.edges.filter((edge) => edge.erasedByUser).map(edgeName),
      ...canvas.diagram.extras.filter((extra) => extra.erasedByUser).map((extra) => extra.name),
    ];
    if (erasedNames.length > 0) {
      lines.push(`The user erased ${erasedNames.slice(0, 24).join(", ")}${erasedNames.length > 24 ? "…" : ""}: leave them out unless they ask for them back (writing one again brings it back).`);
    }

    const userDescriptions: string[] = [];
    for (const element of liveElements) {
      const name = canvas.userElementNames[String(element.id)];
      if (!name) continue;
      const boundText = liveElements.find((candidate) => candidate.containerId === element.id && candidate.type === "text");
      const text = element.type === "text" ? String(element.text ?? "") : boundText ? String(boundText.text ?? "") : "";
      const box = describePosition(Number(element.x), Number(element.y), Number(element.width), Number(element.height));
      let description = `${name} ${describeElementType(String(element.type))}${text ? ` "${text.replace(/\s+/g, " ").slice(0, 60)}"` : ""} ${box}`;
      const startBinding = element.startBinding as { elementId?: string } | null | undefined;
      const endBinding = element.endBinding as { elementId?: string } | null | undefined;
      if (startBinding?.elementId || endBinding?.elementId) {
        const nameOf = (elementId: string | undefined) => (elementId ? canvas.userElementNames[elementId] ?? elementId.replace(claudeElementIdPrefix, "") : "nothing");
        description += `, from ${nameOf(startBinding?.elementId)} to ${nameOf(endBinding?.elementId)}`;
      }
      userDescriptions.push(description);
    }
    if (userDescriptions.length > 0) {
      lines.push(`The user's own drawings (you can connect arrows to them by name, e.g. [[draw:arrow ${Object.values(canvas.userElementNames)[0]}>yournode]]): ${userDescriptions.join("; ")}.`);
    }
    if (hiddenDescriptions.length > 0) {
      lines.push(`Not drawn yet, because the voice was interrupted before it got there: ${hiddenDescriptions.join(", ")}. Write their markers again (same names, same text) when you carry on, and they appear then.`);
    }
    if (canvas.changedByUserSinceClaudeLooked) {
      lines.push(
        !options.hasPicture
          ? "The user changed the canvas since you last saw it (no picture of it this time)."
          : canvas.background.kind === "live"
            ? "The user drew on their screen since you last saw it; the screenshot attached with this message shows their drawing on the screen."
            : "The user changed the canvas since you last saw it; a picture of it is attached.",
      );
    }
    return lines.join("\n");
  }

  // MARK: Obsidian

  /**
   * Writes the canvas into an Obsidian vault as an Excalidraw-plugin drawing
   * (`<vault>/<plugin folder>/<title>.excalidraw.md`), screenshot included.
   * Returns the file's path.
   */
  async exportToObsidian(sessionId: string, canvasNumber: number, vaultDirectory: string, chatTitle: string): Promise<string> {
    await this.pendingOperationBySessionId.get(sessionId)?.catch(() => {});
    const index = await this.readIndex(sessionId);
    const canvas = index.canvases.find((candidate) => candidate.number === canvasNumber);
    if (!canvas) throw new Error(`No canvas ${canvasNumber}`);
    const scene = (await this.readScene(sessionId, canvas)) ?? { elements: [], files: {} };
    const pluginFolderName = await readExcalidrawPluginFolder(vaultDirectory);
    const drawingFolderPath = path.join(vaultDirectory, pluginFolderName);
    await fs.mkdir(drawingFolderPath, { recursive: true });

    const baseName = sanitizeFileName(`${canvas.title} (${chatTitle})`) || `Cognify canvas ${canvasNumber}`;
    const embeddedFileLines: string[] = [];
    const files = (scene.files ?? {}) as Record<string, { mimeType?: string; dataURL?: string }>;
    for (const [fileId, file] of Object.entries(files)) {
      const dataMatch = /^data:([^;]+);base64,(.*)$/.exec(file.dataURL ?? "");
      if (!dataMatch) continue;
      const extension = dataMatch[1] === "image/png" ? "png" : dataMatch[1] === "image/svg+xml" ? "svg" : "jpg";
      // File IDs are the image's SHA-1 (the app makes them so; the plugin's
      // "Embedded Files" lines expect that). The name carries it, so two
      // drawings with the same title never overwrite each other's images.
      const imageFileName = `${baseName} ${fileId.slice(0, 10)}.${extension}`;
      await fs.writeFile(path.join(drawingFolderPath, imageFileName), Buffer.from(dataMatch[2], "base64"));
      embeddedFileLines.push(`${fileId}: [[${imageFileName}]]`);
    }
    const textLines = scene.elements
      .filter((element) => element.type === "text" && !element.isDeleted)
      .map((element) => `${String(element.text ?? "").replace(/\n/g, " ")} ^${String(element.id).replace(/[^a-zA-Z0-9-]/g, "")}`);
    // The plugin reads uncompressed JSON in a ```json block (it compresses on its next save).
    const drawingJson = JSON.stringify(
      { type: "excalidraw", version: 2, source: "https://cognify.local", elements: scene.elements, appState: { viewBackgroundColor: canvas.background.kind === "board" ? "#ffffff" : "#ffffff", gridSize: null }, files: {} },
      null,
      2,
    );
    const markdown = [
      "---",
      "",
      "excalidraw-plugin: parsed",
      "tags: [excalidraw]",
      "",
      "---",
      "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'",
      "",
      "",
      "# Excalidraw Data",
      "",
      "## Text Elements",
      ...textLines,
      "",
      ...(embeddedFileLines.length > 0 ? ["## Embedded Files", ...embeddedFileLines, ""] : []),
      "%%",
      "## Drawing",
      "```json",
      drawingJson,
      "```",
      "%%",
      "",
    ].join("\n");
    const drawingFilePath = await findUnusedFilePath(drawingFolderPath, baseName, ".excalidraw.md");
    await fs.writeFile(drawingFilePath, markdown);
    return drawingFilePath;
  }

  // MARK: Helpers

  /**
   * Claude's building blocks as the layout should see them: what the user
   * erased is gone (with the arrows, notes and items that hang on it);
   * hidden nodes keep their place (skeletonsFor leaves them out), other
   * hidden elements wait. With `includeHidden`, nothing waits.
   */
  diagramFor(canvas: StoredCanvas, options: { includeHidden?: boolean } = {}): CanvasDiagram {
    const erasedNodeNames = new Set(canvas.diagram.nodes.filter((node) => node.erasedByUser).map((node) => node.name));
    const hiddenNodeNames = options.includeHidden ? new Set<string>() : new Set(canvas.diagram.nodes.filter((node) => node.hidden).map((node) => node.name));
    const isWaiting = (element: DiagramElementState) => !options.includeHidden && element.hidden === true;
    const isGoneOrWaiting = (name: string | undefined) => name !== undefined && (erasedNodeNames.has(name) || hiddenNodeNames.has(name));
    const extras: CanvasExtra[] = [];
    for (const extra of canvas.diagram.extras) {
      if (extra.erasedByUser || isWaiting(extra)) continue;
      // A note or highlight on an element that isn't drawn yet waits with it; a column's items with their column.
      if ("target" in extra && isGoneOrWaiting(extra.target)) continue;
      if (extra.kind === "item" && isGoneOrWaiting(extra.column)) continue;
      if (extra.kind === "group") {
        // The frame goes around the members that are drawn.
        const members = extra.members.filter((member) => !isGoneOrWaiting(member));
        if (members.length > 0) extras.push({ ...extra, members });
        continue;
      }
      extras.push(extra);
    }
    return {
      title: canvas.title,
      layout: canvas.diagram.layout,
      direction: canvas.diagram.direction,
      theme: canvas.background.kind === "board" ? "dark" : "light",
      // A screenshot is shown fitted in a pane: marks are sized to the image.
      markScale: canvas.background.kind === "screenshot" ? Math.max(1, canvas.background.imagePixelWidth / 1100) : 1,
      nodes: canvas.diagram.nodes.filter((node) => !node.erasedByUser),
      edges: canvas.diagram.edges.filter((edge) => !edge.erasedByUser && !isWaiting(edge) && !erasedNodeNames.has(edge.from) && !erasedNodeNames.has(edge.to)),
      extras,
      pinnedTopLefts: canvas.pinnedTopLefts ?? {},
      ...(canvas.pagePreset ? { pagePreset: canvas.pagePreset } : {}),
    };
  }

  /** Claude's elements as skeletons, laid out around the user's shapes; hidden and erased ones left out. */
  skeletonsFor(canvas: StoredCanvas, scene: ExcalidrawScene | null): ElementSkeleton[] {
    const liveElements = (scene?.elements ?? []).filter((element) => !element.isDeleted);
    const { skeletons } = layoutCanvas(this.diagramFor(canvas), this.userShapesFrom(canvas, liveElements));
    const hiddenNodeNames = new Set(canvas.diagram.nodes.filter((node) => node.hidden && !node.erasedByUser).map((node) => node.name));
    const hiddenNodeIds = new Set([...hiddenNodeNames].map(claudeElementId));
    // Arrows to or from a node that isn't drawn yet wait with it (a sequence's messages aren't bound, so by name).
    const waitingEdgeIds = canvas.diagram.edges.filter((edge) => hiddenNodeNames.has(edge.from) || hiddenNodeNames.has(edge.to)).map((edge) => claudeElementId(edgeName(edge)));
    const erasedDecorationIds = canvas.erasedDecorationIds ?? [];
    // A hidden node's own parts (its label, lifeline, timeline tick) wait with it.
    const belongsTo = (elementId: string, ownerIds: Iterable<string>) => {
      for (const ownerId of ownerIds) if (elementId === ownerId || elementId.startsWith(`${ownerId}/`)) return true;
      return false;
    };
    const drawn = skeletons.filter((skeleton) => {
      if (belongsTo(skeleton.id, hiddenNodeIds) || belongsTo(skeleton.id, erasedDecorationIds) || belongsTo(skeleton.id, waitingEdgeIds)) return false;
      // An arrow whose end isn't drawn yet waits with it.
      const startId = (skeleton.start as { id?: string } | undefined)?.id;
      const endId = (skeleton.end as { id?: string } | undefined)?.id;
      return !(startId && hiddenNodeIds.has(startId)) && !(endId && hiddenNodeIds.has(endId));
    });
    // The title (and a timeline's axis) come with the drawing, never on their own.
    const isFurniture = (skeleton: ElementSkeleton) => skeleton.id === titleElementId || skeleton.id === claudeElementId("_timeline/axis");
    return drawn.every(isFurniture) ? [] : drawn;
  }

  /**
   * The user's shapes Claude can connect to. One drawn over Claude's
   * elements (a circle around a box, to ask about it) or freehand is an
   * annotation: Claude's drawing doesn't move out of its way.
   */
  private userShapesFrom(canvas: StoredCanvas, liveElements: Array<Record<string, unknown>>): UserShape[] {
    const rectOf = (element: Record<string, unknown>): Rect => ({
      x: Number(element.x),
      y: Number(element.y),
      width: Math.max(1, Number(element.width)),
      height: Math.max(1, Number(element.height)),
    });
    // Only Claude's boxes count (nodes, items, notes): not frames, highlights or titles, which reach past them.
    const boxIds = new Set([
      ...canvas.diagram.nodes.map((node) => claudeElementId(node.name)),
      ...canvas.diagram.extras.filter((extra) => extra.kind === "item" || extra.kind === "note").map((extra) => claudeElementId(extra.name)),
    ]);
    const claudeRects = liveElements.filter((element) => boxIds.has(String(element.id))).map(rectOf);
    // Drawn over a box (a circle around it, a stroke across it), or a word written right beside one ("why?").
    const marksUp = (rect: Rect, isText: boolean) =>
      claudeRects.some((claudeRect) => {
        const overlapWidth = Math.min(rect.x + rect.width, claudeRect.x + claudeRect.width) - Math.max(rect.x, claudeRect.x);
        const overlapHeight = Math.min(rect.y + rect.height, claudeRect.y + claudeRect.height) - Math.max(rect.y, claudeRect.y);
        const sharedArea = Math.max(0, overlapWidth) * Math.max(0, overlapHeight);
        const claudeCenter = { x: claudeRect.x + claudeRect.width / 2, y: claudeRect.y + claudeRect.height / 2 };
        const holdsCenter = claudeCenter.x > rect.x && claudeCenter.x < rect.x + rect.width && claudeCenter.y > rect.y && claudeCenter.y < rect.y + rect.height;
        return holdsCenter || sharedArea > 0.3 * claudeRect.width * claudeRect.height || (isText && rectsOverlap(rect, claudeRect, 40));
      });
    const shapes: UserShape[] = [];
    for (const element of liveElements) {
      const name = canvas.userElementNames[String(element.id)];
      if (!name || !["rectangle", "ellipse", "diamond", "text", "image", "freedraw"].includes(String(element.type))) continue;
      const boundText = liveElements.find((candidate) => candidate.containerId === element.id);
      const rect = rectOf(element);
      shapes.push({
        name,
        ...rect,
        label: boundText ? String(boundText.originalText ?? boundText.text ?? "") : element.type === "text" ? String(element.originalText ?? element.text ?? "") : null,
        isAnnotation: element.type === "freedraw" || marksUp(rect, element.type === "text"),
      });
    }
    return shapes;
  }

  private async resolveBackground(request: CanvasBackgroundRequest, turnContext: CanvasTurnContext): Promise<StoredCanvasBackground | null> {
    if (request.kind === "board") return { kind: "board" };
    if (request.kind === "screenshot") {
      const screenshot = await turnContext.findScreenshot(request.screenshotNumber);
      const display = screenshot?.displays[request.displayNumber - 1];
      if (!screenshot || !display) return null;
      return { kind: "screenshot", screenshotNumber: screenshot.number, displayNumber: request.displayNumber, imagePixelWidth: display.pixelWidth, imagePixelHeight: display.pixelHeight };
    }
    // Live: the fresh-screenshot rule. Coordinates come from a screenshot of this turn.
    const latestScreenshot = [...turnContext.thisTurnScreenshots.values()].sort((first, second) => second.number - first.number)[0];
    if (!latestScreenshot) return null;
    return { kind: "live", mainDisplayHeight: mainDisplayHeightOf(latestScreenshot) };
  }

  /**
   * A mark's screenshot pixels → this canvas's scene coordinates, with the
   * image or display it's on (its label stays inside), or null when it
   * doesn't belong on this canvas.
   */
  private async convertMarkCoordinates(
    canvas: StoredCanvas,
    marker: Extract<DrawMarker, { action: "mark" }>,
    turnContext: CanvasTurnContext,
  ): Promise<{ values: number[]; bounds: Rect } | null> {
    const { screenshotNumber, displayNumber, values } = marker.coordinates;
    if (canvas.background.kind === "screenshot") {
      if (screenshotNumber !== canvas.background.screenshotNumber || displayNumber !== canvas.background.displayNumber) return null;
      const { imagePixelWidth, imagePixelHeight } = canvas.background;
      const fitsImage = values.every((value, index) => value >= 0 && value <= (index % 2 === 0 ? imagePixelWidth : imagePixelHeight));
      return fitsImage ? { values, bounds: { x: 0, y: 0, width: imagePixelWidth, height: imagePixelHeight } } : null;
    }
    if (canvas.background.kind === "live") {
      const display = await this.findLiveMarkDisplay(screenshotNumber, displayNumber, turnContext);
      if (!display) return null;
      const mainDisplayHeight = canvas.background.mainDisplayHeight;
      const displayTop = mainDisplayHeight - (display.frame.y + display.frame.height);
      return {
        values: values.map((value, index) =>
          index % 2 === 0
            ? display.frame.x + (Math.min(Math.max(value, 0), display.pixelWidth) / display.pixelWidth) * display.frame.width
            : displayTop + (Math.min(Math.max(value, 0), display.pixelHeight) / display.pixelHeight) * display.frame.height,
        ),
        // Labels stay below the menu bar (about 37 pt on a notched MacBook; every display has one).
        bounds: { x: display.frame.x, y: displayTop + liveMenuBarInset, width: display.frame.width, height: display.frame.height - liveMenuBarInset },
      };
    }
    return null; // a board has no screenshot to point into
  }

  /**
   * The display a mark over the live screen is in: normally one of this
   * turn's screenshots (the fresh-screenshot rule: the screen may have
   * changed since an older one).
   *
   * A screenshot from earlier in the chat is accepted only when that display
   * has exactly the frame and pixel size of the same-numbered display in one
   * of this turn's screenshots. Then its pixels land on the same spot of the
   * live screen whichever of the two images Claude really measured. Why: in 3
   * of 16 replays of a long live drawing, Sonnet wrote every mark against
   * screenshot 1 from earlier in the chat instead of this turn's 5, and the
   * whole drawing was ignored. Same-numbered, because display 1 is whichever
   * display had the cursor: when that was another display back then, Claude
   * measured this turn's display 1 and the old number would put the mark on
   * the wrong screen.
   */
  private async findLiveMarkDisplay(
    screenshotNumber: number,
    displayNumber: number,
    turnContext: CanvasTurnContext,
  ): Promise<StoredScreenshotDisplay | null> {
    const thisTurnScreenshot = turnContext.thisTurnScreenshots.get(screenshotNumber);
    if (thisTurnScreenshot) return thisTurnScreenshot.displays[displayNumber - 1] ?? null;
    const olderDisplay = (await turnContext.findScreenshot(screenshotNumber))?.displays[displayNumber - 1];
    if (!olderDisplay) return null;
    for (const screenshot of turnContext.thisTurnScreenshots.values()) {
      const thisTurnDisplay = screenshot.displays[displayNumber - 1];
      if (thisTurnDisplay && displaysHaveSameGeometry(thisTurnDisplay, olderDisplay)) {
        console.error(
          `[canvas] accepted a live mark on screenshot ${screenshotNumber} display ${displayNumber}, which isn't from this turn: same geometry as screenshot ${screenshot.number}'s`,
        );
        return thisTurnDisplay;
      }
    }
    return null;
  }

  private async makeSummary(sessionId: string, canvas: StoredCanvas): Promise<CanvasSummary> {
    let imagePath: string | undefined;
    if (canvas.background.kind === "screenshot") {
      imagePath = (await this.screenshotImagePathFinder?.(sessionId, canvas.background.screenshotNumber, canvas.background.displayNumber)) ?? undefined;
    }
    return {
      number: canvas.number,
      title: canvas.title,
      background: { ...canvas.background, ...(imagePath ? { imagePath } : {}) },
      theme: canvas.background.kind === "board" ? "dark" : "light",
      createdBy: canvas.createdBy,
      updatedAt: canvas.updatedAt,
    };
  }

  /** Set by the bridge: finds a screenshot's image file for a summary. */
  screenshotImagePathFinder: ((sessionId: string, screenshotNumber: number, displayNumber: number) => Promise<string | null>) | null = null;

  private async canvasesFolderPath(sessionId: string): Promise<string> {
    const folderPath = path.join(await this.resolveChatFolderPath(sessionId), canvasesFolderName);
    await fs.mkdir(folderPath, { recursive: true });
    return folderPath;
  }

  private async readIndex(sessionId: string): Promise<CanvasIndexFile> {
    try {
      const index = JSON.parse(await fs.readFile(path.join(await this.canvasesFolderPath(sessionId), canvasIndexFileName), "utf8")) as CanvasIndexFile;
      if (index.formatVersion === 1 && Array.isArray(index.canvases)) return index;
    } catch (error) {
      if (!isFileNotFoundError(error)) console.error(`[canvas] index unreadable for ${sessionId}: ${String(error)}`);
    }
    return { formatVersion: 1, canvases: [], activeCanvasNumber: null };
  }

  private async readScene(sessionId: string, canvas: StoredCanvas): Promise<ExcalidrawScene | null> {
    try {
      const sceneFile = JSON.parse(await fs.readFile(path.join(await this.canvasesFolderPath(sessionId), canvas.sceneFileName), "utf8"));
      return { elements: Array.isArray(sceneFile.elements) ? sceneFile.elements : [], files: sceneFile.files ?? {} };
    } catch {
      return null;
    }
  }

  private async writeScene(sessionId: string, canvas: StoredCanvas, scene: ExcalidrawScene): Promise<void> {
    const sceneFile = {
      type: "excalidraw",
      version: 2,
      source: "https://cognify.local",
      elements: scene.elements,
      appState: { viewBackgroundColor: canvas.background.kind === "live" ? "transparent" : "#ffffff", gridSize: null },
      files: scene.files ?? {},
    };
    await writeJsonFileAtomically(path.join(await this.canvasesFolderPath(sessionId), canvas.sceneFileName), sceneFile);
  }

  /** One change at a time per chat, saved after it runs. */
  private change<Result>(sessionId: string, applyChange: (index: CanvasIndexFile, now: string) => Promise<Result>): Promise<Result> {
    const previousOperation = this.pendingOperationBySessionId.get(sessionId) ?? Promise.resolve();
    const thisOperation = previousOperation
      .catch(() => {})
      .then(async () => {
        const index = await this.readIndex(sessionId);
        const result = await applyChange(index, new Date().toISOString());
        await writeJsonFileAtomically(path.join(await this.canvasesFolderPath(sessionId), canvasIndexFileName), index);
        return result;
      });
    this.pendingOperationBySessionId.set(sessionId, thisOperation);
    return thisOperation;
  }
}

/** The page a chat's new boards get: what it was last told, the window's until then (or if the file names one this build doesn't know). */
function pagePresetForNewBoardsIn(index: CanvasIndexFile): BoardPagePresetName {
  return isBoardPagePresetName(index.pagePresetForNewBoards) ? index.pagePresetForNewBoards : defaultBoardPagePresetName;
}

/**
 * What a canvas being made records about its page. Only a board has pages,
 * and the window's page is what a canvas without a record has, so nothing is
 * written for it: canvases made the way they always were are stored the way
 * they always were.
 */
function pagePresetOfNewCanvas(index: CanvasIndexFile, background: StoredCanvasBackground): { pagePreset?: BoardPagePresetName } {
  const pagePreset = pagePresetForNewBoardsIn(index);
  return background.kind === "board" && pagePreset !== defaultBoardPagePresetName ? { pagePreset } : {};
}

/** A Claude element ID → the building block it is (or belongs to). */
function resolveClaudeElement(
  canvas: StoredCanvas,
  elementId: string,
):
  | { kind: "title" }
  | { kind: "node"; node: StoredCanvas["diagram"]["nodes"][number] }
  | { kind: "edge"; edge: StoredCanvas["diagram"]["edges"][number] }
  | { kind: "extra"; extra: StoredCanvas["diagram"]["extras"][number] }
  | { kind: "part"; ownerName: string; part: string }
  | null {
  if (!elementId.startsWith(claudeElementIdPrefix)) return null;
  if (elementId === titleElementId) return { kind: "title" };
  const name = elementId.slice(claudeElementIdPrefix.length);
  const node = canvas.diagram.nodes.find((candidate) => candidate.name === name);
  if (node) return { kind: "node", node };
  const edge = canvas.diagram.edges.find((candidate) => edgeName(candidate) === name);
  if (edge) return { kind: "edge", edge };
  const extra = canvas.diagram.extras.find((candidate) => candidate.name === name);
  if (extra) return { kind: "extra", extra };
  const slashIndex = name.indexOf("/");
  return slashIndex > 0 ? { kind: "part", ownerName: name.slice(0, slashIndex), part: name.slice(slashIndex + 1) } : null;
}

/**
 * What the user did to Claude's elements, in order: a dragged node stays
 * where it was dropped (at the size they gave it), a dragged note, item,
 * mark or title too; an erased building block is flagged (its arrows and
 * notes go with it), an erased decoration (a pointer, a lifeline, the
 * title) is left out; undo brings either back; relabels and colors stay.
 * "Clear everything" erases all of it, undrawn parts included.
 */
function applyUserChangesToClaudeElements(canvas: StoredCanvas, changes: CanvasUserChange[], generation: number): void {
  const addDecoration = (elementId: string) => {
    canvas.erasedDecorationIds = [...new Set([...(canvas.erasedDecorationIds ?? []), elementId])];
  };
  for (const change of changes) {
    if (change.kind === "clearedEverything") {
      // The user wiped Claude's drawing: what they did to it goes too, so a
      // fresh drawing on this canvas starts clean (its title comes with it).
      for (const element of [...canvas.diagram.nodes, ...canvas.diagram.edges, ...canvas.diagram.extras]) {
        element.erasedByUser = true;
        element.hidden = false;
      }
      for (const node of canvas.diagram.nodes) {
        node.pinnedCenter = null;
        node.sizeOverride = null;
        node.styleOverride = null;
      }
      canvas.pinnedTopLefts = {};
      canvas.erasedDecorationIds = [];
      continue;
    }
    if (!change.id.startsWith(claudeElementIdPrefix)) continue;
    // Not a building block or a part of one (a tree's connecting line, say): a decoration.
    const resolved = resolveClaudeElement(canvas, change.id) ?? { kind: "part" as const, ownerName: "", part: change.id };
    switch (change.kind) {
      case "moved":
        if (resolved.kind === "node") {
          resolved.node.pinnedCenter = { x: change.x + change.width / 2, y: change.y + change.height / 2 };
          resolved.node.pinnedGeneration = generation;
          if (change.resized) resolved.node.sizeOverride = { width: Math.round(change.width), height: Math.round(change.height) };
        } else if (resolved.kind !== "edge") {
          canvas.pinnedTopLefts = { ...(canvas.pinnedTopLefts ?? {}), [change.id]: { x: change.x, y: change.y } };
        }
        break;
      case "erased":
        if (resolved.kind === "node" || resolved.kind === "edge" || resolved.kind === "extra") {
          const element = resolved.kind === "node" ? resolved.node : resolved.kind === "edge" ? resolved.edge : resolved.extra;
          element.erasedByUser = true;
          element.hidden = false;
        } else {
          addDecoration(change.id);
        }
        break;
      case "restored":
        if (resolved.kind === "node") resolved.node.erasedByUser = false;
        else if (resolved.kind === "edge") resolved.edge.erasedByUser = false;
        else if (resolved.kind === "extra") resolved.extra.erasedByUser = false;
        canvas.erasedDecorationIds = (canvas.erasedDecorationIds ?? []).filter((decorationId) => decorationId !== change.id);
        break;
      case "relabeled": {
        // The layout breaks long labels into lines; the label itself is one.
        const text = change.text.replace(/[ \t]*\n[ \t]*/g, " ");
        if (resolved.kind === "title") {
          canvas.title = text.trim() || canvas.title;
          break;
        }
        // A part's text (a group's title, a mark's label box) belongs to its owner.
        const owner = resolved.kind === "part" ? resolveClaudeElement(canvas, claudeElementId(resolved.ownerName)) : resolved;
        if (!owner) break;
        if (owner.kind === "node") owner.node.label = text;
        else if (owner.kind === "edge") owner.edge.label = text.trim() ? text : null;
        else if (owner.kind === "extra") {
          const extra = owner.extra;
          if (extra.kind === "note" || extra.kind === "item") extra.text = text;
          else if (extra.kind === "group") extra.title = text;
          else if (extra.kind === "mark") extra.label = text.trim() ? text : null;
        }
        break;
      }
      case "restyled":
        if (resolved.kind === "node") resolved.node.styleOverride = { strokeColor: change.strokeColor, backgroundColor: change.backgroundColor };
        else if (resolved.kind === "edge") resolved.edge.styleOverride = { strokeColor: change.strokeColor };
        else if (resolved.kind === "extra" && resolved.extra.kind === "note") resolved.extra.styleOverride = { strokeColor: change.strokeColor, backgroundColor: change.backgroundColor };
        break;
    }
  }
}

/**
 * Takes an element out of Claude's drawing: a node with its arrows, notes and
 * highlight (and out of any group), an arrow by name ("a>b"), or a note,
 * highlight, item, mark or group. Returns false when nothing had that name.
 */
function removeFromDiagram(canvas: StoredCanvas, name: string): boolean {
  const diagram = canvas.diagram;
  const countBefore = diagram.nodes.length + diagram.edges.length + diagram.extras.length;
  const isNode = diagram.nodes.some((node) => node.name === name);
  diagram.nodes = diagram.nodes.filter((node) => node.name !== name);
  diagram.edges = diagram.edges.filter((edge) => edgeName(edge) !== name && (!isNode || (edge.from !== name && edge.to !== name)));
  diagram.extras = diagram.extras
    .filter((extra) => extra.name !== name && !(isNode && "target" in extra && extra.target === name) && !(isNode && extra.kind === "item" && extra.column === name))
    .map((extra) => (extra.kind === "group" && isNode ? { ...extra, members: extra.members.filter((member) => member !== name) } : extra))
    .filter((extra) => extra.kind !== "group" || extra.members.length > 0);
  return diagram.nodes.length + diagram.edges.length + diagram.extras.length !== countBefore;
}

/** The element is drawn (a group in separate outlines counts by any of them). */
function hasElement(elementIds: Set<string>, elementId: string): boolean {
  if (elementIds.has(elementId)) return true;
  for (const candidate of elementIds) if (candidate.startsWith(`${elementId}/outline-`)) return true;
  return false;
}

function describeExtra(extra: CanvasExtra): string {
  switch (extra.kind) {
    case "note":
      return `note ${extra.name} on ${extra.target}: "${extra.text}"`;
    case "highlight":
      return `${extra.target} is circled (${extra.name})`;
    case "group":
      return `group ${extra.name} "${extra.title}" around ${extra.members.join(", ")}`;
    case "item":
      return `item ${extra.name} under ${extra.column}: "${extra.text}"`;
    case "part":
      return `in ${extra.target}: ${describePart(extra.content)} (${extra.name})`;
    case "mark":
      return `${extra.shape} ${extra.name}${extra.label ? ` "${extra.label}"` : ""}`;
  }
}

function describeElementType(type: string): string {
  return type === "freedraw" ? "freehand drawing" : type === "text" ? "text" : type;
}

/** The main display's height (the one at the origin), from a screenshot's display frames. */
/** The same frame on the screen and the same image size, so the same pixel is the same point. */
function displaysHaveSameGeometry(firstDisplay: StoredScreenshotDisplay, secondDisplay: StoredScreenshotDisplay): boolean {
  return (
    firstDisplay.pixelWidth === secondDisplay.pixelWidth &&
    firstDisplay.pixelHeight === secondDisplay.pixelHeight &&
    firstDisplay.frame.x === secondDisplay.frame.x &&
    firstDisplay.frame.y === secondDisplay.frame.y &&
    firstDisplay.frame.width === secondDisplay.frame.width &&
    firstDisplay.frame.height === secondDisplay.frame.height
  );
}

function mainDisplayHeightOf(screenshot: StoredScreenshot): number {
  const mainDisplay = screenshot.displays.find((display) => display.frame.x === 0 && display.frame.y === 0);
  if (mainDisplay) return mainDisplay.frame.height;
  return Math.max(...screenshot.displays.map((display: { frame: ScreenFrame }) => display.frame.y + display.frame.height));
}

function snapshotFileName(canvasNumber: number): string {
  return `${String(canvasNumber).padStart(3, "0")}.png`;
}

function makeSceneFileName(canvasNumber: number, title: string): string {
  const safeTitle = sanitizeFileName(title);
  return `${String(canvasNumber).padStart(3, "0")}${safeTitle ? ` ${safeTitle}` : ""}.excalidraw`;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\/\\:*?"<>|#%{}$!'`@=+^~\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 70).trim();
}

async function readExcalidrawPluginFolder(vaultDirectory: string): Promise<string> {
  try {
    const pluginSettings = JSON.parse(await fs.readFile(path.join(vaultDirectory, ".obsidian", "plugins", "obsidian-excalidraw-plugin", "data.json"), "utf8"));
    if (typeof pluginSettings.folder === "string" && pluginSettings.folder.trim()) return pluginSettings.folder.trim();
  } catch {
    // No plugin settings: the plugin's own default.
  }
  return "Excalidraw";
}

async function findUnusedFilePath(directory: string, baseName: string, extension: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const candidatePath = path.join(directory, `${baseName}${attempt === 1 ? "" : ` ${attempt}`}${extension}`);
    try {
      await fs.access(candidatePath);
    } catch {
      return candidatePath;
    }
  }
}
