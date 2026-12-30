// Cognify's canvas: Excalidraw, with its own UI hidden, driven by the Swift
// app (CanvasWebView.swift). One page serves every surface: a board in the
// full window or the island, a screenshot being annotated, and the
// transparent layer over the live screen (one web view per display).
//
// The app calls window.cognifyCanvas (see CanvasController); the page answers
// through the "cognifyCanvas" message handler (see hostBridge.ts).
//
// Claude's elements (IDs "cognify:…") come from the bridge's layout as
// skeletons and are rebuilt on every change; the user's elements are left
// alone. What the user does to Claude's elements (drags, erases, undo,
// relabels, recolors) is measured against a baseline (Claude's elements as
// the page last set them) and reported as change records. Until Claude's
// drawing includes a record (the app tracks that, see CanvasSession), every
// rebuild lays it over the skeletons, so a change Claude computed seconds
// earlier (it was waiting for the voice) never undoes what the user just did.

import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  getCommonBounds,
  reconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { ExcalidrawElement, OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { postToHost, type UserChangeRecord } from "./hostBridge";

/** Every Claude element ID starts with this (bridge/src/canvasLayout.ts). */
const claudeElementIdPrefix = "cognify:";
/** The screenshot under an annotation canvas: never one of Claude's (it's never replaced). */
const backgroundElementId = "cognify:_background";

export type CanvasMode = "board" | "screenshot" | "live";

/** What the app hands over to show a canvas. */
export type CanvasLoadConfig = {
  /** "<chat>#<canvas number>": every report carries it, so a late one is saved to the right canvas. */
  canvasKey: string;
  mode: CanvasMode;
  theme: "dark" | "light";
  scene: { elements: ExcalidrawElement[]; files?: BinaryFiles } | null;
  skeletons: ExcalidrawElementSkeleton[];
  /** The user's changes to Claude's elements that these skeletons don't include yet (the app keeps them per canvas). */
  userChanges?: UserChangeRecord[];
  /** Screenshot canvases: the image under the drawing, at its pixel size. `fileId` is its SHA-1 (what Obsidian's plugin expects). */
  backgroundImage?: { fileId: string; dataURL: string; mimeType: string; width: number; height: number };
  /** Live canvases: the part of the scene this display shows (top-left origin, points). */
  viewport?: { x: number; y: number; width: number; height: number };
};

type ToolName = "selection" | "freedraw" | "rectangle" | "ellipse" | "arrow" | "text" | "eraser" | "hand";

/** The appState part of updateScene (Excalidraw's own type is a strict Pick). */
type AppStateUpdate = NonNullable<Parameters<ExcalidrawImperativeAPI["updateScene"]>[0]["appState"]>;

/** What the page last set on one of Claude's elements, to tell the user's changes from its own. */
type ClaudeElementBaseline = {
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  backgroundColor: string;
  /** Bound or free text: its unwrapped text (originalText, not Excalidraw's soft-wrapped `text`). */
  text: string | null;
  containerId: string | null;
  /** Arrows and lines follow the boxes they connect: their own moves aren't the user's. */
  isLinear: boolean;
  /** In a figure (its panel's ID): it moves, scales and goes with the figure. */
  partOf: string | null;
};

/** The user's change records folded into what a rebuild must respect. */
type UserOverlay = {
  moved: Map<string, { x: number; y: number; width: number; height: number; resized: boolean }>;
  erasedIds: Set<string>;
  /** "Clear everything" (minus what undo brought back since). */
  erasedEverything: boolean;
  restoredSinceClear: Set<string>;
  /** Brought back by undo and not erased since: kept even when a queued change (computed before) lacks them. */
  restoredIds: Set<string>;
  relabeled: Map<string, string>;
  restyled: Map<string, { strokeColor: string; backgroundColor: string }>;
};

function foldUserChanges(records: readonly UserChangeRecord[]): UserOverlay {
  const overlay: UserOverlay = { moved: new Map(), erasedIds: new Set(), erasedEverything: false, restoredSinceClear: new Set(), restoredIds: new Set(), relabeled: new Map(), restyled: new Map() };
  for (const record of records) {
    switch (record.kind) {
      case "moved":
        overlay.moved.set(record.id, record);
        break;
      case "erased":
        overlay.erasedIds.add(record.id);
        overlay.restoredSinceClear.delete(record.id);
        overlay.restoredIds.delete(record.id);
        break;
      case "restored":
        overlay.erasedIds.delete(record.id);
        overlay.restoredIds.add(record.id);
        if (overlay.erasedEverything) overlay.restoredSinceClear.add(record.id);
        break;
      case "relabeled":
        overlay.relabeled.set(record.id, record.text);
        break;
      case "restyled":
        overlay.restyled.set(record.id, { strokeColor: record.strokeColor, backgroundColor: record.backgroundColor });
        break;
      case "clearedEverything":
        overlay.erasedEverything = true;
        overlay.restoredSinceClear.clear();
        overlay.restoredIds.clear();
        break;
    }
  }
  return overlay;
}

/**
 * Erased by the user, or gone with something they erased: a part of it (a
 * box's label, a note's pointer), text bound in it, or (by the layout's
 * owner tags) an arrow, note, highlight or item hanging on it.
 */
function isSkeletonErased(overlay: UserOverlay, skeleton: Record<string, unknown>): boolean {
  if (isErasedInOverlay(overlay, String(skeleton.id ?? ""))) return true;
  const containerId = skeleton.containerId;
  if (typeof containerId === "string" && isErasedInOverlay(overlay, containerId)) return true;
  const ownerIds = (skeleton.customData as { cognifyOwnerIds?: unknown } | undefined)?.cognifyOwnerIds;
  return Array.isArray(ownerIds) && ownerIds.some((ownerId) => typeof ownerId === "string" && isErasedInOverlay(overlay, ownerId));
}

/** Erased by the user (or a part of something they erased: a box's label, a note's pointer). */
function isErasedInOverlay(overlay: UserOverlay, elementId: string): boolean {
  const slashIndex = elementId.indexOf("/", claudeElementIdPrefix.length);
  const ownerId = slashIndex > 0 ? elementId.slice(0, slashIndex) : elementId;
  if (overlay.erasedEverything && !overlay.restoredSinceClear.has(elementId) && !overlay.restoredSinceClear.has(ownerId)) return true;
  if (overlay.erasedIds.has(elementId)) return true;
  for (const erasedId of overlay.erasedIds) if (elementId.startsWith(`${erasedId}/`)) return true;
  return false;
}

function isClaudeElement(element: { id: string }): boolean {
  return element.id.startsWith(claudeElementIdPrefix) && element.id !== backgroundElementId;
}

/** The figure an element is drawn in (bridge/src/canvasFigures.ts), by its panel's ID. */
function figureOf(element: { customData?: Record<string, unknown> | undefined }): string | null {
  const partOf = element.customData?.cognifyPartOf;
  return typeof partOf === "string" ? partOf : null;
}

/** A figure moved or resized as a whole: everything in it keeps its place in the picture. */
function moveWithFigure(skeleton: Record<string, unknown>, boxChanges: Map<string, { from: Rect; to: Rect }>): Record<string, unknown> {
  const change = boxChanges.get(figureOf(skeleton as { customData?: Record<string, unknown> }) ?? "");
  if (!change) return skeleton;
  const scale = change.from.width > 0 ? change.to.width / change.from.width : 1;
  const moved: Record<string, unknown> = { ...skeleton, x: change.to.x + (Number(skeleton.x) - change.from.x) * scale, y: change.to.y + (Number(skeleton.y) - change.from.y) * scale };
  if (scale === 1) return moved;
  for (const key of ["width", "height", "fontSize", "strokeWidth"]) if (typeof moved[key] === "number") moved[key] = (moved[key] as number) * scale;
  if (Array.isArray(moved.points)) moved.points = (moved.points as number[][]).map((point) => point.map((value) => value * scale));
  return moved;
}

/** The first part of a path, for a curve being drawn (by length, so the pen keeps an even pace). */
function partialPath(points: readonly (readonly [number, number])[], fraction: number): [number, number][] {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction;
  const drawn: [number, number][] = [[points[0][0], points[0][1]]];
  for (let index = 0; index < lengths.length; index++) {
    const share = lengths[index] > remaining ? remaining / lengths[index] : 1;
    drawn.push([points[index][0] + (points[index + 1][0] - points[index][0]) * share, points[index][1] + (points[index + 1][1] - points[index][1]) * share]);
    if (share < 1) break;
    remaining -= lengths[index];
  }
  return drawn;
}

/**
 * A new element partway through appearing: a curve draws itself, the rest
 * fades in. A figure's pieces can wait their turn (cognifyDelay), so axes
 * come before the curve and the curve before its label.
 */
function appearing(element: ExcalidrawElement, progress: number, containerDelay = 0): ExcalidrawElement {
  const { cognifyDraws, cognifyDelay } = (element.customData ?? {}) as { cognifyDraws?: boolean; cognifyDelay?: number };
  // A box's label waits with its box (a box an arrow leads to comes in after the arrow).
  const delay = cognifyDelay ?? containerDelay;
  const eased = easeOutCubic(Math.min(1, Math.max(0, (progress - delay) / (1 - delay))));
  if (eased >= 1) return element;
  const points = (element as { points?: readonly (readonly [number, number])[] }).points;
  if (cognifyDraws && points && element.backgroundColor === "transparent") {
    return { ...element, opacity: eased === 0 ? 0 : element.opacity, points: partialPath(points, Math.max(0.01, eased)) } as unknown as ExcalidrawElement;
  }
  return { ...element, opacity: Math.round(element.opacity * eased) } as ExcalidrawElement;
}

/** Changes when any live element is added, removed or edited (not on selection or scrolling). */
function sceneSignature(elements: readonly ExcalidrawElement[]): string {
  return elements
    .filter((element) => !element.isDeleted)
    .map((element) => `${element.id}:${element.version}`)
    .join("|");
}

/** The same, deleted elements included (for spotting an erase while Claude's change animates). */
function fullSignature(elements: readonly ExcalidrawElement[]): string {
  return elements.map((element) => `${element.id}:${element.version}:${element.isDeleted ? 1 : 0}`).join("|");
}

function textOf(element: ExcalidrawElement): string | null {
  if (element.type !== "text") return null;
  const textElement = element as unknown as { originalText?: string; text: string };
  return textElement.originalText ?? textElement.text;
}

type Point = { x: number; y: number };

type Rect = { x: number; y: number; width: number; height: number };

/** Where a point on (or in) a box goes when the box moves, or is resized: same place relative to it. */
function mapPointWithBox(point: Point, change: { from: Rect; to: Rect }): Point {
  const scaleX = change.from.width > 0 ? change.to.width / change.from.width : 1;
  const scaleY = change.from.height > 0 ? change.to.height / change.from.height : 1;
  return { x: change.to.x + (point.x - change.from.x) * scaleX, y: change.to.y + (point.y - change.from.y) * scaleY };
}

/**
 * A skeleton arrow or line on boxes the user moved or resized (bound, or
 * tagged by the layout: a note's pointer, a self-loop, a mark's arrow):
 * its ends stay where they were on those boxes, the points between follow
 * in proportion.
 */
function shiftBoundEnds(skeleton: Record<string, unknown>, boxChanges: Map<string, { from: Rect; to: Rect }>): Record<string, unknown> {
  if (boxChanges.size === 0 || !isLinearElement({ type: String(skeleton.type) })) return skeleton;
  const taggedEnds = (skeleton.customData as { cognifyEnds?: { start?: string; end?: string } } | undefined)?.cognifyEnds;
  const startId = String((skeleton.start as { id?: string } | undefined)?.id ?? taggedEnds?.start ?? "");
  const endId = String((skeleton.end as { id?: string } | undefined)?.id ?? taggedEnds?.end ?? "");
  const startChange = boxChanges.get(startId);
  const endChange = boxChanges.get(endId);
  if (!startChange && !endChange) return skeleton;
  const points = skeleton.points as number[][];
  const x = Number(skeleton.x);
  const y = Number(skeleton.y);
  const startPoint = { x: x + points[0][0], y: y + points[0][1] };
  const lastPoint = points[points.length - 1];
  const endPoint = { x: x + lastPoint[0], y: y + lastPoint[1] };
  const shiftOf = (point: Point, change: { from: Rect; to: Rect } | undefined): Point | undefined => {
    if (!change) return undefined;
    const mapped = mapPointWithBox(point, change);
    return { x: mapped.x - point.x, y: mapped.y - point.y };
  };
  return { ...skeleton, ...shiftLinearEnds(x, y, points, shiftOf(startPoint, startChange), shiftOf(endPoint, endChange)) };
}

/** Moves a linear element's first point by `startShift` and its last by `endShift`, the middle ones in proportion. */
function shiftLinearEnds(x: number, y: number, points: readonly (readonly number[])[], startShift: Point | undefined, endShift: Point | undefined): { x: number; y: number; points: [number, number][] } {
  const start = startShift ?? { x: 0, y: 0 };
  const end = endShift ?? { x: 0, y: 0 };
  const lastIndex = Math.max(1, points.length - 1);
  return {
    x: x + start.x,
    y: y + start.y,
    points: points.map((point, index) => {
      const fraction = index / lastIndex;
      // Relative to the moved origin, so the first point stays at 0,0.
      return [point[0] + (end.x - start.x) * fraction, point[1] + (end.y - start.y) * fraction] as [number, number];
    }),
  };
}

/**
 * Claude's layout moved some of its boxes: the user's arrows bound to them
 * follow (their bound end), and the user's text inside them moves along.
 * (updateScene never recomputes bindings by itself.)
 */
function followBoundUserElements(userElements: readonly ExcalidrawElement[], previousById: Map<string, ExcalidrawElement>, finalClaudeElements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  const shifts = new Map<string, Point>();
  // Figures that moved or were drawn smaller to make room: what the user wrote on one stays on it.
  const figureChanges: Array<{ from: Rect; to: Rect; scale: number }> = [];
  for (const finalElement of finalClaudeElements) {
    const previousElement = previousById.get(finalElement.id);
    if (!previousElement) continue;
    if (pageOf(finalElement)) {
      const scale = figureScale(finalElement) / figureScale(previousElement);
      if (Math.abs(finalElement.x - previousElement.x) > 0.5 || Math.abs(finalElement.y - previousElement.y) > 0.5 || Math.abs(scale - 1) > 0.001) {
        figureChanges.push({ from: rectOf(previousElement), to: rectOf(finalElement), scale });
      }
    }
    const shiftX = finalElement.x + finalElement.width / 2 - (previousElement.x + previousElement.width / 2);
    const shiftY = finalElement.y + finalElement.height / 2 - (previousElement.y + previousElement.height / 2);
    if (Math.abs(shiftX) > 0.5 || Math.abs(shiftY) > 0.5) shifts.set(finalElement.id, { x: shiftX, y: shiftY });
  }
  if (shifts.size === 0 && figureChanges.length === 0) return [...userElements];
  return userElements.map((element) => {
    if (element.isDeleted) return element;
    const linear = element as unknown as { points?: [number, number][]; startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null };
    if (linear.points && (linear.startBinding || linear.endBinding)) {
      const startShift = linear.startBinding ? shifts.get(linear.startBinding.elementId) : undefined;
      const endShift = linear.endBinding ? shifts.get(linear.endBinding.elementId) : undefined;
      if (!startShift && !endShift) return element;
      return { ...element, ...shiftLinearEnds(element.x, element.y, linear.points, startShift, endShift), version: element.version + 1 } as unknown as ExcalidrawElement;
    }
    const containerId = "containerId" in element ? (element.containerId as string | null) : null;
    const containerShift = containerId ? shifts.get(containerId) : undefined;
    if (containerShift) return { ...element, x: element.x + containerShift.x, y: element.y + containerShift.y, version: element.version + 1 } as ExcalidrawElement;
    const middle = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
    const change = figureChanges.find(({ from }) => middle.x >= from.x && middle.x <= from.x + from.width && middle.y >= from.y && middle.y <= from.y + from.height);
    if (!change) return element;
    const followed: Record<string, unknown> = {
      ...element,
      x: change.to.x + (element.x - change.from.x) * change.scale,
      y: change.to.y + (element.y - change.from.y) * change.scale,
      width: element.width * change.scale,
      height: element.height * change.scale,
      version: element.version + 1,
    };
    if (linear.points) followed.points = linear.points.map(([x, y]) => [x * change.scale, y * change.scale]);
    if (element.type === "text") followed.fontSize = element.fontSize * change.scale;
    return followed as unknown as ExcalidrawElement;
  });
}

// MARK: The view

/** The fixed page a lesson's figure is drawn on (bridge/src/canvasLayout.ts, boardPage); null for other diagrams. */
type BoardPage = Rect & { index: number };

function pageOf(element: { customData?: Record<string, unknown> | undefined }): BoardPage | null {
  const page = element.customData?.cognifyPage as BoardPage | undefined;
  return page && typeof page.index === "number" ? page : null;
}

/** How small a figure is drawn to fit its page (1: full size). */
function figureScale(element: { customData?: Record<string, unknown> | undefined }): number {
  const scale = element.customData?.cognifyScale;
  return typeof scale === "number" && scale > 0 ? scale : 1;
}

function rectOf(element: { x: number; y: number; width: number; height: number }): Rect {
  return { x: element.x, y: element.y, width: element.width, height: element.height };
}

/** What a diagram other than a lesson is first seen at; it grows in steps (diagramViewStep), so the view rarely moves. */
const diagramView = { width: 900, height: 700 };
const diagramViewStep = 1.25;
/** The space kept clear around the view, in screen points. */
const viewMargin = 22;
/** Under a lesson's page, room for the page buttons (kept even with one page, so the view doesn't change when a second comes). */
const pageControlsHeight = 50;

type Camera = { scrollX: number; scrollY: number; zoom: number };

/** What the board's own controls show (BoardControls). */
export type BoardViewState = { pageCount: number; shownPage: number; activePage: number; isHeldByUser: boolean };

function easeOutCubic(progress: number): number {
  return 1 - Math.pow(1 - progress, 3);
}

function initialModeFromURL(): CanvasMode {
  const requestedMode = new URLSearchParams(window.location.search).get("mode");
  return requestedMode === "live" || requestedMode === "screenshot" ? requestedMode : "board";
}

function isLinearElement(element: { type: string }): boolean {
  return element.type === "arrow" || element.type === "line";
}

/** Runs the canvas for the app: every public method here is called from Swift. */
class CanvasController {
  private canvasKey = "";
  private mode: CanvasMode;
  private theme: "dark" | "light";
  private viewport: CanvasLoadConfig["viewport"] = undefined;
  /** The live scene's signature after the page's own last change: anything else is the user. */
  private expectedSignature = "";
  private isAnimating = false;
  private animationToken = 0;
  /** Ends a running animation at once (its final frame); null when none runs. */
  private finishAnimationNow: (() => void) | null = null;
  private userSignatureAtAnimationStart = "";
  private userChangedDuringAnimation = false;
  private reportTimer: number | null = null;
  private pendingReportIsByUser = false;
  /** The newest report: each waits for the one before, so they reach the app in order. */
  private reportInFlight: Promise<void> | null = null;
  private lastReportedSignature = "";
  private isEditingText = false;
  private lastActiveTool = "selection";
  /** Files (the screenshot under an annotation) already sent; later reports carry only new ones. */
  private reportedFileIds = new Set<string>();
  private claudeBaseline = new Map<string, ClaudeElementBaseline>();
  /** The app's records for this canvas that Claude's drawing doesn't include yet. */
  private appUserChanges: UserChangeRecord[] = [];
  /** Records this page made that the app hasn't acknowledged yet (by report number). */
  private localUserChanges: Array<{ reportNumber: number; record: UserChangeRecord }> = [];
  /** Records for the next report. */
  private pendingUserChanges: UserChangeRecord[] = [];
  private nextReportNumber = 1;
  /** Claude's drawing as last given (load, or Claude's change): views rebuild Claude's elements from it. */
  private lastSkeletons: ExcalidrawElementSkeleton[] = [];
  /** The part of the board in view: a lesson's page, or the diagram's frame. Null: nothing drawn yet. */
  private view: Rect | null = null;
  /** The page Claude drew on last. */
  private activePage = 0;
  /** The user zoomed or moved the board: it stays where they put it until they ask to follow again. */
  private isViewHeldByUser = false;
  /** Where the page itself last put the camera: anywhere else is the user's doing. */
  private expectedCamera: Camera | null = null;
  /** The last few places the page put it: Excalidraw reports each a moment later. */
  private recentCameras: Camera[] = [];
  private cameraToken = 0;
  private viewportSize = { width: 0, height: 0 };
  /** The figure being drawn or added to: a soft ring shows where to look. */
  private focusedFigureId: string | null = null;
  private focusTimer: number | null = null;
  onViewStateChange: (state: BoardViewState) => void = () => {};
  onFocusChange: (rect: Rect | null) => void = () => {};

  constructor(
    private readonly api: ExcalidrawImperativeAPI,
    private readonly setTheme: (theme: "dark" | "light") => void,
    private readonly setMode: (mode: CanvasMode) => void,
  ) {
    this.mode = initialModeFromURL();
    this.theme = this.mode === "board" ? "dark" : "light";
  }

  load(config: CanvasLoadConfig): void {
    // The previous canvas's last state goes out first, under its own key: a
    // running animation ends (its report is scheduled), then anything waiting is sent.
    this.finishAnimationNow?.();
    if (this.reportTimer !== null) void this.reportScene();
    this.animationToken += 1;
    this.isAnimating = false;

    // The same canvas loaded again: this page's own changes still on their way to the app stay in force.
    const isSameCanvas = config.canvasKey === this.canvasKey;
    if (!isSameCanvas) {
      this.localUserChanges = [];
      this.isViewHeldByUser = false;
      this.view = null;
      this.activePage = 0;
      this.setFocus(null);
    }
    this.canvasKey = config.canvasKey;
    this.mode = config.mode;
    this.theme = config.theme;
    this.viewport = config.viewport;
    this.appUserChanges = config.userChanges ?? [];
    this.pendingUserChanges = [];
    this.lastSkeletons = config.skeletons;
    this.setTheme(config.theme);
    this.setMode(config.mode);

    const savedElements = restoreElements((config.scene?.elements ?? []) as ExcalidrawElement[], null).filter((element) => !element.isDeleted);
    const savedClaudeElements = new Map(savedElements.filter(isClaudeElement).map((element) => [element.id, element]));
    const userElements = savedElements.filter((element) => !isClaudeElement(element) && element.id !== backgroundElementId);
    let backgroundElements = savedElements.filter((element) => element.id === backgroundElementId);
    const files: BinaryFileData[] = Object.values(config.scene?.files ?? {});
    if (config.backgroundImage && backgroundElements.length === 0) {
      const { fileId, dataURL, mimeType, width, height } = config.backgroundImage;
      files.push({ id: fileId as BinaryFileData["id"], dataURL: dataURL as BinaryFileData["dataURL"], mimeType: mimeType as BinaryFileData["mimeType"], created: Date.now() });
      backgroundElements = convertToExcalidrawElements(
        [{ type: "image", id: backgroundElementId, x: 0, y: 0, width, height, fileId, locked: true, status: "saved" } as unknown as ExcalidrawElementSkeleton],
        { regenerateIds: false },
      );
    }
    if (files.length > 0) this.api.addFiles(files);
    const claudeElements = this.buildClaudeElements(config.skeletons, savedClaudeElements, userElements);
    // The user's arrows and text on Claude's boxes follow them if the layout moved them since the save.
    const followingUserElements = followBoundUserElements(userElements, savedClaudeElements, claudeElements);

    // Order: the screenshot at the bottom, Claude's drawing, the user's ink on top.
    this.api.updateScene({
      elements: [...backgroundElements, ...claudeElements, ...followingUserElements],
      appState: { ...this.modeAppState(), ...this.viewportAppState(), ...(isSameCanvas ? {} : { selectedElementIds: {}, selectedGroupIds: {} }) } as unknown as AppStateUpdate,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    this.api.setActiveTool({ type: "selection" });
    this.api.history.clear();
    this.resetClaudeBaseline(claudeElements);
    this.expectedSignature = sceneSignature(this.api.getSceneElements());
    this.lastReportedSignature = this.expectedSignature;
    this.reportedFileIds = new Set(Object.keys(config.scene?.files ?? {}));
    // The saved file is behind what's drawn (Claude drew while no view was open): save it now.
    const loadedClaudeIds = claudeElements.map((element) => element.id).sort().join("|");
    const savedClaudeIds = [...savedClaudeElements.keys()].sort().join("|");
    if (loadedClaudeIds !== savedClaudeIds || (config.backgroundImage && !config.scene?.files?.[config.backgroundImage.fileId])) this.scheduleSceneReport(false);
    if (config.mode !== "live" && !this.isViewHeldByUser) {
      this.activePage = this.pages().at(-1)?.index ?? 0;
      window.setTimeout(() => {
        if (!this.isViewHeldByUser) this.showActiveView(false);
      }, 30);
    }
    this.announceViewState();
  }

  /**
   * Claude's elements as they should be now: glide the moved ones, fade in
   * the new ones. `userChanges` replaces the app's records (the ones this
   * drawing doesn't include yet).
   */
  applyClaudeElements(update: { skeletons: ExcalidrawElementSkeleton[]; revealIds: string[]; animate?: boolean; userChanges?: UserChangeRecord[] }): void {
    this.finishAnimationNow?.();
    if (update.userChanges) this.appUserChanges = update.userChanges;
    this.lastSkeletons = update.skeletons;
    const currentClaudeElements = new Map(this.api.getSceneElements().filter(isClaudeElement).map((element) => [element.id, element]));
    const userElements = this.api.getSceneElements().filter((element) => !isClaudeElement(element));
    const finalClaudeElements = this.buildClaudeElements(update.skeletons, currentClaudeElements, userElements);
    const revealIds = new Set(update.revealIds);
    const isRevealed = (element: ExcalidrawElement) =>
      revealIds.has(element.id) ||
      revealIds.has(figureOf(element) ?? "") ||
      [...revealIds].some((revealId) => element.id.startsWith(`${revealId}/`)) ||
      ("containerId" in element && element.containerId !== null && revealIds.has(element.containerId)) ||
      (!currentClaudeElements.has(element.id) && revealIds.size === 0);
    const token = ++this.animationToken;
    // A curve takes a moment longer to draw than a box to appear.
    const draws = finalClaudeElements.some((element) => !currentClaudeElements.has(element.id) && element.customData?.cognifyDraws === true && isRevealed(element));
    const durationMilliseconds = update.animate === false ? 0 : draws ? 900 : 420;
    // Once an element has arrived it's the same object every frame, so Excalidraw redraws only what moves.
    const arrived = new Map<string, ExcalidrawElement>();
    const arrivedElement = (finalElement: ExcalidrawElement): ExcalidrawElement => {
      let element = arrived.get(finalElement.id);
      if (!element) {
        element = { ...finalElement, version: Math.max(currentClaudeElements.get(finalElement.id)?.version ?? 1, finalElement.version) + 1 } as ExcalidrawElement;
        arrived.set(finalElement.id, element);
      }
      return element;
    };
    const startedAt = performance.now();
    let frameNumber = 0;
    this.isAnimating = true;
    this.userChangedDuringAnimation = false;
    this.userSignatureAtAnimationStart = fullSignature(this.api.getSceneElementsIncludingDeleted().filter((element) => !isClaudeElement(element)));

    // The view goes to the page being drawn on as the drawing starts, the way
    // a teacher steps over to it. A view the user is holding stays on what
    // they're looking at, even when that figure is made smaller.
    this.followDrawing(finalClaudeElements, finalClaudeElements.filter(isRevealed));
    const heldFigure = this.isViewHeldByUser ? this.figureInMiddleOfView([...currentClaudeElements.values()]) : null;
    const heldCamera = heldFigure ? this.camera() : null;
    const heldToken = this.cameraToken;

    const drawFrame = (progress: number) => {
      const eased = easeOutCubic(progress);
      frameNumber += 1;
      // Something the user erased while this animates stays erased (its bound text too).
      const overlay = this.currentOverlay();
      const isGone = (element: ExcalidrawElement) =>
        isErasedInOverlay(overlay, element.id) || ("containerId" in element && typeof element.containerId === "string" && isErasedInOverlay(overlay, element.containerId));
      const frameClaudeElements = finalClaudeElements.filter((element) => !isGone(element)).map((finalElement) => {
        const previousElement = currentClaudeElements.get(finalElement.id);
        // Versions always rise, so Excalidraw redraws every frame.
        const version = Math.max(previousElement?.version ?? 1, finalElement.version) + frameNumber;
        if (progress >= 1) return { ...finalElement, version } as ExcalidrawElement;
        const isResized = previousElement && !isLinearElement(finalElement) && (Math.abs(previousElement.width - finalElement.width) > 0.5 || Math.abs(previousElement.height - finalElement.height) > 0.5);
        if (previousElement && (isResized || previousElement.x !== finalElement.x || previousElement.y !== finalElement.y)) {
          const glided: Record<string, unknown> = {
            ...finalElement,
            version,
            x: previousElement.x + (finalElement.x - previousElement.x) * eased,
            y: previousElement.y + (finalElement.y - previousElement.y) * eased,
          };
          if (isResized) {
            const between = (from: number, to: number) => from + (to - from) * eased;
            glided.width = between(previousElement.width, finalElement.width);
            glided.height = between(previousElement.height, finalElement.height);
            if (previousElement.type === "text" && finalElement.type === "text") glided.fontSize = between(previousElement.fontSize, finalElement.fontSize);
          }
          const previousPoints = (previousElement as { points?: readonly (readonly [number, number])[] }).points;
          const finalPoints = (finalElement as { points?: readonly (readonly [number, number])[] }).points;
          if (previousPoints && finalPoints && previousPoints.length === finalPoints.length) {
            glided.points = finalPoints.map((point, index) => [
              previousPoints[index][0] + (point[0] - previousPoints[index][0]) * eased,
              previousPoints[index][1] + (point[1] - previousPoints[index][1]) * eased,
            ]);
          }
          return glided as unknown as ExcalidrawElement;
        }
        if (!previousElement && isRevealed(finalElement)) {
          const containerId = "containerId" in finalElement ? (finalElement.containerId as string | null) : null;
          const containerDelay = containerId ? (finalClaudeElements.find((candidate) => candidate.id === containerId)?.customData?.cognifyDelay as number | undefined) ?? 0 : 0;
          const frame = appearing(finalElement, progress, containerDelay);
          if (frame !== finalElement) return { ...frame, version } as ExcalidrawElement;
        }
        return arrivedElement(finalElement);
      });
      // The user's elements are read fresh every frame: what they draw meanwhile stays.
      const otherElements = this.api.getSceneElementsIncludingDeleted().filter((element) => !isClaudeElement(element));
      // Changed since our last frame: that was the user.
      if (fullSignature(otherElements) !== this.userSignatureAtAnimationStart) this.userChangedDuringAnimation = true;
      const backgroundElements = otherElements.filter((element) => element.id === backgroundElementId);
      let otherUserElements: readonly ExcalidrawElement[] = otherElements.filter((element) => element.id !== backgroundElementId);
      // The last frame: the user's arrows and text on Claude's boxes follow the boxes that moved.
      if (progress >= 1) otherUserElements = followBoundUserElements(otherUserElements, currentClaudeElements, frameClaudeElements);
      let heldAppState: AppStateUpdate | undefined;
      const heldNow = heldFigure && this.isViewHeldByUser ? frameClaudeElements.find((element) => element.id === heldFigure.id) : undefined;
      const heldFinal = heldFigure ? finalClaudeElements.find((element) => element.id === heldFigure.id) : undefined;
      if (heldFigure && heldCamera && heldNow && heldFinal && heldToken === this.cameraToken) {
        const scale = 1 + (figureScale(heldFinal) / figureScale(heldFigure) - 1) * (progress >= 1 ? 1 : eased);
        const zoom = heldCamera.zoom / scale;
        // Its corner stays at the same spot on screen.
        const scrollX = ((heldFigure.x + heldCamera.scrollX) * heldCamera.zoom) / zoom - heldNow.x;
        const scrollY = ((heldFigure.y + heldCamera.scrollY) * heldCamera.zoom) / zoom - heldNow.y;
        this.noteCamera({ scrollX, scrollY, zoom });
        heldAppState = { scrollX, scrollY, zoom: { value: zoom } } as unknown as AppStateUpdate;
      }
      this.api.updateScene({ elements: [...backgroundElements, ...frameClaudeElements, ...otherUserElements], ...(heldAppState ? { appState: heldAppState } : {}), captureUpdate: CaptureUpdateAction.NEVER });
      // What our own frame did to the user's elements (Excalidraw re-indexes
      // them as Claude's elements come in, bumping their versions; the last
      // frame moves their bound arrows) isn't the user's doing: the next
      // comparison starts from here. (onChange runs after updateScene returns.)
      this.userSignatureAtAnimationStart = fullSignature(this.api.getSceneElementsIncludingDeleted().filter((element) => !isClaudeElement(element)));
    };

    const finish = () => {
      if (token !== this.animationToken || !this.isAnimating) return;
      drawFrame(1);
      this.isAnimating = false;
      this.finishAnimationNow = null;
      this.resetClaudeBaseline(this.api.getSceneElements().filter(isClaudeElement));
      this.expectedSignature = sceneSignature(this.api.getSceneElements());
      this.refreshFocus();
      this.announceViewState();
      this.scheduleSceneReport(this.userChangedDuringAnimation);
    };
    this.finishAnimationNow = finish;

    const step = (now: number) => {
      if (token !== this.animationToken || !this.isAnimating) return;
      const progress = durationMilliseconds === 0 ? 1 : Math.min(1, (now - startedAt) / durationMilliseconds);
      if (progress >= 1) return finish();
      drawFrame(progress);
      window.requestAnimationFrame(step);
    };
    // A hidden or occluded web view may never run animation frames: finish regardless.
    window.setTimeout(finish, durationMilliseconds + 250);
    if (durationMilliseconds === 0) finish();
    else window.requestAnimationFrame(step);
  }

  /**
   * Another view of this canvas changed it. The user's elements merge by
   * version (Excalidraw's own reconcile). Claude's don't: their versions
   * differ between views (each runs its own animation frames), so they're
   * rebuilt here from Claude's drawing through the user's changes, which the
   * app has just sent (setUserChanges) — an erase, a drag or Clear
   * everything in one view shows the same in every other.
   */
  mergeRemoteElements(update: { elements: ExcalidrawElement[]; files?: BinaryFiles }): void {
    this.finishAnimationNow?.();
    const files = Object.values(update.files ?? {});
    if (files.length > 0) this.api.addFiles(files as BinaryFileData[]);
    const localElements = this.api.getSceneElementsIncludingDeleted();
    const remoteOtherElements = restoreElements(update.elements, null).filter((element) => !isClaudeElement(element));
    const mergedOtherElements = reconcileElements(
      localElements.filter((element) => !isClaudeElement(element)) as OrderedExcalidrawElement[],
      remoteOtherElements as unknown as RemoteExcalidrawElement[],
      this.api.getAppState(),
    );
    const currentClaudeElements = new Map(localElements.filter((element) => isClaudeElement(element) && !element.isDeleted).map((element) => [element.id, element]));
    const backgroundElements = mergedOtherElements.filter((element) => element.id === backgroundElementId);
    const userElements = mergedOtherElements.filter((element) => element.id !== backgroundElementId);
    const claudeElements = this.buildClaudeElements(this.lastSkeletons, currentClaudeElements, userElements.filter((element) => !element.isDeleted));
    const followingUserElements = followBoundUserElements(userElements, currentClaudeElements, claudeElements);
    this.api.updateScene({ elements: [...backgroundElements, ...claudeElements, ...followingUserElements], captureUpdate: CaptureUpdateAction.NEVER });
    this.resetClaudeBaseline(this.api.getSceneElements().filter(isClaudeElement));
    this.expectedSignature = sceneSignature(this.api.getSceneElements());
    this.lastReportedSignature = this.expectedSignature;
  }

  /**
   * The app's records for this canvas (after it took in a report, or
   * dropped what Claude's drawing now includes). `acknowledgedReportNumber`:
   * this page's reports up to that one are in them.
   */
  setUserChanges(update: { canvasKey?: string; userChanges: UserChangeRecord[]; acknowledgedReportNumber?: number }): void {
    // For another canvas (a report that arrived after a switch): only the acknowledgement counts.
    if (update.canvasKey === undefined || update.canvasKey === this.canvasKey) this.appUserChanges = update.userChanges;
    const acknowledged = update.acknowledgedReportNumber;
    if (acknowledged !== undefined) this.localUserChanges = this.localUserChanges.filter((entry) => entry.reportNumber > acknowledged);
  }

  setTool(tool: ToolName): void {
    // Over the live screen a tool stays picked (Excalidraw would drop back to
    // select after each shape), so the layer keeps taking the pen until the
    // user puts it down.
    this.api.setActiveTool({ type: tool, locked: this.mode === "live" && tool !== "selection" && tool !== "hand" } as Parameters<ExcalidrawImperativeAPI["setActiveTool"]>[0]);
  }

  setStrokeColor(color: string): void {
    this.api.updateScene({ appState: { currentItemStrokeColor: color }, captureUpdate: CaptureUpdateAction.NEVER });
  }

  undo(): void {
    this.sendShortcut("z", false);
  }

  redo(): void {
    this.sendShortcut("z", true);
  }

  /**
   * Removes the user's drawings (and, with everything, Claude's too). The
   * screenshot stays. Removed elements are marked deleted (not dropped), so
   * other views of the canvas remove them too when they merge.
   */
  clear(everything: boolean): void {
    this.finishAnimationNow?.();
    const elements = this.api.getSceneElementsIncludingDeleted().map((element) => {
      const isKept = element.id === backgroundElementId || (!everything && isClaudeElement(element));
      if (isKept || element.isDeleted) return element;
      return { ...element, isDeleted: true, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) } as ExcalidrawElement;
    });
    this.api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    this.catchUpWithUserChange();
    // Reported even when nothing was drawn yet: what Claude hasn't drawn is cleared too.
    if (everything) this.recordUserChange({ kind: "clearedEverything" });
  }

  /** The scene now, for saving. */
  getScene(): { elements: readonly ExcalidrawElement[]; files: BinaryFiles } {
    return { elements: this.api.getSceneElements(), files: this.api.getFiles() };
  }

  /** The scene rendered to a PNG (base64), at most `maximumSide` pixels on its long side; "" when empty. */
  async exportPNG(maximumSide = 1600): Promise<string> {
    const allElements = this.api.getSceneElements().filter((element) => !element.isDeleted);
    if (allElements.length === 0) return "";
    // Of a lesson with several pages, the one in view: side by side they'd be too small to read.
    const pages = this.pages();
    const shownPage = this.shownPage();
    const nearestPage = (element: ExcalidrawElement) => pages.reduce((best, page) => (Math.abs(element.x + element.width / 2 - page.x - page.width / 2) < Math.abs(element.x + element.width / 2 - best.x - best.width / 2) ? page : best), pages[0]);
    const onShownPage = pages.length > 1 ? allElements.filter((element) => nearestPage(element).index === shownPage) : allElements;
    const elements = onShownPage.length > 0 ? onShownPage : allElements;
    const blob = await exportToBlob({
      elements,
      files: this.api.getFiles(),
      mimeType: "image/png",
      appState: {
        ...this.api.getAppState(),
        exportBackground: this.mode !== "live",
        exportWithDarkMode: this.theme === "dark",
        viewBackgroundColor: this.mode === "live" ? "transparent" : this.backgroundColor(),
      },
      exportPadding: 24,
      getDimensions: (width: number, height: number) => {
        const scale = Math.min(1, maximumSide / Math.max(width, height));
        return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
      },
    });
    const buffer = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < buffer.length; offset += 0x8000) {
      binary += String.fromCharCode(...buffer.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  }

  /** The fit button, and "Follow": back to where Cognify is drawing, and the view follows it again. */
  fitContent(animate: boolean): void {
    if (this.mode === "live") return;
    this.isViewHeldByUser = false;
    this.showActiveView(animate);
    this.announceViewState(this.activePage);
  }

  /** The user turns to a page. Away from the one being drawn on, the view stays there until they follow again. */
  showPage(index: number): void {
    const page = this.pages().find((candidate) => candidate.index === index);
    if (!page) return;
    this.isViewHeldByUser = index !== this.activePage;
    this.moveCamera(page, true);
    this.announceViewState(index);
  }

  /** Excalidraw's onScrollChange. Anything but the page's own move is the user zooming or panning. */
  handleScroll(scrollX: number, scrollY: number, zoom: number): void {
    if (this.mode === "live") return;
    this.refreshFocus();
    if (!this.expectedCamera || this.recentCameras.some((camera) => this.isAt({ scrollX, scrollY, zoom }, camera))) return;
    this.cameraToken += 1; // a move under way gives way to the user's hand
    this.noteCamera({ scrollX, scrollY, zoom });
    this.isViewHeldByUser = true;
    this.announceViewState();
  }

  /**
   * The app is about to send a message (or close the canvas): an animation
   * jumps to its end, anything not reported yet goes now, and only once
   * every report has been posted does the app hear "sceneFlushed".
   */
  async flushSceneReport(flushId?: number): Promise<void> {
    const canvasKey = this.canvasKey;
    this.finishAnimationNow?.();
    // A change Excalidraw hasn't told us about yet (its onChange comes after a render) goes too.
    this.catchUpWithUserChange();
    if (this.reportTimer !== null || this.pendingUserChanges.length > 0) await this.reportScene();
    else if (this.reportInFlight) await this.reportInFlight;
    // The app waits for this exact flush (its own number), not any.
    postToHost({ kind: "sceneFlushed", canvasKey, flushId: flushId ?? null });
  }

  /**
   * Notes a user change now, before Excalidraw's onChange (which runs after
   * its next render) would: the scene differs from what the page last set
   * or reported. onChange then finds nothing new.
   */
  private catchUpWithUserChange(): void {
    if (this.isAnimating) return;
    const signature = sceneSignature(this.api.getSceneElements());
    if (signature === this.expectedSignature || signature === this.lastReportedSignature) return;
    this.expectedSignature = signature;
    this.noteChangesToClaudeElements(this.api.getSceneElementsIncludingDeleted());
    this.scheduleSceneReport(true);
  }

  // MARK: Excalidraw's onChange

  handleChange(elements: readonly ExcalidrawElement[], appState: AppState): void {
    // Live: the scene is the screen, so it never scrolls or zooms.
    if (this.mode === "live" && this.viewport) {
      const expected = this.viewportAppState();
      if (appState.scrollX !== expected.scrollX || appState.scrollY !== expected.scrollY || appState.zoom.value !== 1) {
        window.setTimeout(() => this.api.updateScene({ appState: expected as unknown as AppStateUpdate, captureUpdate: CaptureUpdateAction.NEVER }), 0);
      }
    }
    // The pane changed size: the same part of the board, at the size that fits now.
    if (this.mode !== "live" && (appState.width !== this.viewportSize.width || appState.height !== this.viewportSize.height)) {
      this.viewportSize = { width: appState.width, height: appState.height };
      window.setTimeout(() => {
        if (this.view && !this.isViewHeldByUser) this.moveCamera(this.view, false);
        this.refreshFocus();
      }, 0);
    }
    const isEditingText = appState.editingTextElement !== null && appState.editingTextElement !== undefined;
    if (isEditingText !== this.isEditingText) {
      this.isEditingText = isEditingText;
      postToHost({ kind: "textEditingChanged", isEditing: isEditingText });
    }
    if (appState.activeTool.type !== this.lastActiveTool) {
      this.lastActiveTool = appState.activeTool.type;
      postToHost({ kind: "toolChanged", tool: appState.activeTool.type });
    }
    if (this.isAnimating) {
      // The user grabbed something (or is drawing) mid-animation: the change
      // jumps to its end, so the next frame doesn't snap their element back.
      if (appState.selectedElementsAreBeingDragged || appState.newElement !== null) {
        window.setTimeout(() => this.finishAnimationNow?.(), 0);
      }
      // Our own frames only touch Claude's elements; any change to the user's
      // (deleted ones included: an erase) is theirs.
      const userSignature = fullSignature(elements.filter((element) => !isClaudeElement(element)));
      if (userSignature !== this.userSignatureAtAnimationStart) {
        this.userChangedDuringAnimation = true;
        this.userSignatureAtAnimationStart = userSignature;
      }
      // Our frames never delete Claude's elements: a deleted one was erased by the user.
      const overlay = this.currentOverlay();
      for (const element of elements) {
        if (!isClaudeElement(element) || !element.isDeleted || ("containerId" in element && element.containerId) || isErasedInOverlay(overlay, element.id)) continue;
        this.recordUserChange({ kind: "erased", id: element.id });
        this.userChangedDuringAnimation = true;
        window.setTimeout(() => this.finishAnimationNow?.(), 0);
      }
      return;
    }
    const signature = sceneSignature(elements);
    if (signature === this.expectedSignature || signature === this.lastReportedSignature) return;
    this.expectedSignature = signature;
    this.noteChangesToClaudeElements(elements);
    this.scheduleSceneReport(true);
  }

  /**
   * Esc closes the canvas only when Excalidraw has nothing to do with it
   * (finishing an arrow, a text, a selection or a picked tool).
   */
  handleEscape(): boolean {
    if (this.isEditingText) return false;
    const appState = this.api.getAppState();
    const isBusy =
      appState.multiElement !== null ||
      appState.newElement !== null ||
      appState.editingLinearElement !== null ||
      Object.keys(appState.selectedElementIds).length > 0 ||
      appState.activeTool.type !== "selection";
    if (isBusy) return false;
    postToHost({ kind: "escapePressed" });
    return true;
  }

  // MARK: Helpers

  /** The user's changes Claude's drawing doesn't include yet: the app's, then this page's own. */
  private currentOverlay(): UserOverlay {
    return foldUserChanges([...this.appUserChanges, ...this.localUserChanges.map((entry) => entry.record)]);
  }

  private recordUserChange(record: UserChangeRecord): void {
    this.localUserChanges.push({ reportNumber: this.nextReportNumber, record });
    this.pendingUserChanges.push(record);
    this.scheduleSceneReport(true);
  }

  /**
   * Skeletons → elements, through the user's changes (what they erased
   * stays erased; what they moved, resized, relabeled or recolored stays
   * so; Claude's arrows on a moved box follow it), keeping what makes an
   * element feel like the same element: its hand-drawn wobble (seed), and
   * the user's arrows and text bound to it.
   */
  private buildClaudeElements(skeletons: ExcalidrawElementSkeleton[], previousById: Map<string, ExcalidrawElement>, userElements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
    const overlay = this.currentOverlay();
    const boxChanges = new Map<string, { from: Rect; to: Rect }>();
    const overlaidSkeletons = skeletons
      .filter((skeleton) => !isSkeletonErased(overlay, skeleton as unknown as Record<string, unknown>))
      .map((skeleton) => {
        const id = String((skeleton as { id?: string }).id ?? "");
        const withOverlay: Record<string, unknown> = { ...(skeleton as unknown as Record<string, unknown>) };
        const isLinear = isLinearElement({ type: String(withOverlay.type) });
        const relabeledText = overlay.relabeled.get(id);
        if (relabeledText !== undefined && withOverlay.label) withOverlay.label = { ...(withOverlay.label as Record<string, unknown>), text: relabeledText };
        if (relabeledText !== undefined && withOverlay.type === "text") withOverlay.text = relabeledText;
        const restyle = overlay.restyled.get(id);
        if (restyle) {
          withOverlay.strokeColor = restyle.strokeColor;
          if (!isLinear) withOverlay.backgroundColor = restyle.backgroundColor;
        }
        const droppedAt = overlay.moved.get(id);
        if (droppedAt && !isLinear) {
          const width = Number(withOverlay.width ?? 0);
          const height = Number(withOverlay.height ?? 0);
          const newWidth = droppedAt.resized ? droppedAt.width : width;
          const newHeight = droppedAt.resized ? droppedAt.height : height;
          // A figure keeps its shape however its corner was pulled.
          if (droppedAt.resized && (withOverlay.customData as { cognifyFigure?: boolean } | undefined)?.cognifyFigure && width > 0) droppedAt.height = height * (droppedAt.width / width);
          boxChanges.set(id, {
            from: { x: Number(withOverlay.x), y: Number(withOverlay.y), width, height },
            to: { x: droppedAt.x, y: droppedAt.y, width: newWidth, height: newHeight },
          });
          withOverlay.x = droppedAt.x;
          withOverlay.y = droppedAt.y;
          if (droppedAt.resized) {
            withOverlay.width = newWidth;
            withOverlay.height = newHeight;
          }
        }
        // An emptied label leaves its box without text.
        const label = withOverlay.label as { text?: string } | undefined;
        if (label && label.text === "") delete withOverlay.label;
        return withOverlay;
      })
      .map((skeleton) => shiftBoundEnds(moveWithFigure(skeleton, boxChanges), boxChanges))
      .map((skeleton) => this.withImageFile(skeleton) as unknown as ExcalidrawElementSkeleton);
    const userElementIds = new Set(userElements.map((element) => element.id));
    const converted = convertToExcalidrawElements(overlaidSkeletons, { regenerateIds: false });
    const built = converted.map((element) => {
      const previousElement = previousById.get(element.id);
      const userBindings = (previousElement?.boundElements ?? []).filter((binding) => userElementIds.has(binding.id));
      return {
        ...element,
        ...(previousElement ? { seed: previousElement.seed } : {}),
        boundElements: userBindings.length > 0 ? [...(element.boundElements ?? []), ...userBindings] : element.boundElements,
      } as ExcalidrawElement;
    });
    // Brought back by undo a moment ago, but this drawing was laid out before
    // the bridge heard: it stays as the undo left it (with its label).
    const builtIds = new Set(built.map((element) => element.id));
    const keptRestored = [...previousById.values()].filter((element) => {
      const ownerId = "containerId" in element && typeof element.containerId === "string" ? element.containerId : figureOf(element) ?? element.id;
      return overlay.restoredIds.has(ownerId) && !builtIds.has(ownerId) && !builtIds.has(element.id) && !element.isDeleted;
    });
    return [...built, ...keptRestored];
  }

  /** Typeset maths comes with its picture (bridge/src/canvasTypesetting.ts): Excalidraw keeps pictures apart from elements. */
  private withImageFile(skeleton: Record<string, unknown>): Record<string, unknown> {
    const { cognifyImageDataURL: dataURL, ...element } = skeleton;
    if (typeof dataURL !== "string") return skeleton;
    const fileId = String(element.fileId);
    if (!this.api.getFiles()[fileId]) {
      this.api.addFiles([{ id: fileId as BinaryFileData["id"], dataURL: dataURL as BinaryFileData["dataURL"], mimeType: "image/svg+xml" as BinaryFileData["mimeType"], created: Date.now() }]);
    }
    return element;
  }

  private resetClaudeBaseline(claudeElements: readonly ExcalidrawElement[]): void {
    this.claudeBaseline = new Map(
      claudeElements
        .filter((element) => !element.isDeleted)
        .map((element) => [
          element.id,
          {
            x: element.x,
            y: element.y,
            width: element.width,
            height: element.height,
            strokeColor: element.strokeColor,
            backgroundColor: element.backgroundColor,
            text: textOf(element),
            containerId: "containerId" in element ? (element.containerId as string | null) : null,
            isLinear: isLinearElement(element),
            partOf: figureOf(element),
          },
        ]),
    );
  }

  /**
   * The user's change: which of Claude's elements they moved, resized,
   * erased, restored (undo after an erase or a clear), relabeled or
   * recolored. Recorded for the next report, and laid over every rebuild
   * until Claude's drawing includes it.
   */
  private noteChangesToClaudeElements(elements: readonly ExcalidrawElement[]): void {
    const liveById = new Map(elements.filter((element) => !element.isDeleted).map((element) => [element.id, element]));
    for (const [elementId, baseline] of this.claudeBaseline) {
      const element = liveById.get(elementId);
      if (baseline.partOf) {
        // Its place, size and colours are the figure's. Erased on its own, it
        // counts when it's something Claude added (a curve, a point), not furniture.
        if (!element && liveById.has(baseline.partOf) && !elementId.includes("/")) this.recordUserChange({ kind: "erased", id: elementId });
        continue;
      }
      if (!element) {
        if (!baseline.containerId) {
          // The element itself was erased (its label goes with it).
          this.recordUserChange({ kind: "erased", id: elementId });
        } else if (liveById.has(baseline.containerId)) {
          // Only the label went (the user emptied it): an empty label, not an erased box.
          this.recordUserChange({ kind: "relabeled", id: baseline.containerId, text: "" });
        }
        continue;
      }
      const currentText = textOf(element);
      if (baseline.text !== null && currentText !== null && currentText !== baseline.text) {
        this.recordUserChange({ kind: "relabeled", id: baseline.containerId ?? elementId, text: currentText });
      }
      // A bound label's position and colors are its box's business.
      if (baseline.containerId) continue;
      // Arrows and lines follow their boxes: only boxes and text count as moved; text grows with its words, so only boxes count as resized.
      const resized = !baseline.isLinear && element.type !== "text" && (Math.abs(element.width - baseline.width) > 1 || Math.abs(element.height - baseline.height) > 1);
      if (!baseline.isLinear && (resized || Math.abs(element.x - baseline.x) > 1 || Math.abs(element.y - baseline.y) > 1)) {
        this.recordUserChange({ kind: "moved", id: elementId, x: element.x, y: element.y, width: element.width, height: element.height, resized });
      }
      if (element.strokeColor !== baseline.strokeColor || element.backgroundColor !== baseline.backgroundColor) {
        this.recordUserChange({ kind: "restyled", id: elementId, strokeColor: element.strokeColor, backgroundColor: element.backgroundColor });
      }
    }
    // A Claude element the page didn't put there came back by undo (after an
    // erase, or a clear); a label that came back is its box's text again.
    for (const element of liveById.values()) {
      if (!isClaudeElement(element) || this.claudeBaseline.has(element.id)) continue;
      if (figureOf(element) && element.id.includes("/")) continue;
      const containerId = "containerId" in element && typeof element.containerId === "string" ? element.containerId : null;
      if (!containerId) this.recordUserChange({ kind: "restored", id: element.id });
      else if (liveById.has(containerId) && this.claudeBaseline.has(containerId)) this.recordUserChange({ kind: "relabeled", id: containerId, text: textOf(element) ?? "" });
    }
    this.resetClaudeBaseline(elements.filter((element) => isClaudeElement(element) && !element.isDeleted));
  }

  /** Sends the scene to the app a moment after it settles (and its picture, when the user changed it). */
  private scheduleSceneReport(isByUser: boolean): void {
    this.pendingReportIsByUser = this.pendingReportIsByUser || isByUser;
    if (this.reportTimer !== null) window.clearTimeout(this.reportTimer);
    this.reportTimer = window.setTimeout(() => {
      // Never a mid-animation frame: the animation's end schedules the report again.
      if (this.isAnimating) {
        this.reportTimer = null;
        return;
      }
      void this.reportScene();
    }, 450);
  }

  private reportScene(): Promise<void> {
    if (this.reportTimer !== null) window.clearTimeout(this.reportTimer);
    this.reportTimer = null;
    // Everything is read now, synchronously, so a load() right after can't mix canvases.
    const canvasKey = this.canvasKey;
    const changedByUser = this.pendingReportIsByUser;
    this.pendingReportIsByUser = false;
    const elementsIncludingDeleted = this.api.getSceneElementsIncludingDeleted();
    const files = this.api.getFiles();
    this.lastReportedSignature = sceneSignature(this.api.getSceneElements());
    const newFiles = Object.fromEntries(Object.entries(files).filter(([fileId]) => !this.reportedFileIds.has(fileId)));
    Object.keys(newFiles).forEach((fileId) => this.reportedFileIds.add(fileId));
    const userChanges = this.pendingUserChanges;
    this.pendingUserChanges = [];
    const reportNumber = this.nextReportNumber++;
    const previousReport = this.reportInFlight;
    const pictureExport = changedByUser ? this.exportPNG().catch(() => "") : Promise.resolve("");
    const report = (async () => {
      const snapshotPngBase64 = await pictureExport;
      // In order: a slower earlier report never lands after a newer one.
      if (previousReport) await previousReport.catch(() => {});
      postToHost({ kind: "sceneChanged", canvasKey, elements: elementsIncludingDeleted, files: newFiles, changedByUser, snapshotPngBase64, userChanges, reportNumber });
    })();
    this.reportInFlight = report;
    void report.finally(() => {
      if (this.reportInFlight === report) this.reportInFlight = null;
    });
    return report;
  }

  private backgroundColor(): string {
    // Dark theme inverts the canvas (see styles.css), so white shows as Pro Black.
    if (this.mode === "live") return "transparent";
    return this.theme === "dark" ? "#ffffff" : "#0a0a0b";
  }

  private modeAppState(): Record<string, unknown> {
    return {
      viewBackgroundColor: this.backgroundColor(),
      currentItemStrokeColor: this.mode === "board" ? "#1e1e1e" : "#e03131",
      currentItemFontFamily: 5,
      currentItemRoughness: 1,
      zenModeEnabled: true,
    };
  }

  /** Live canvases: this display's part of the scene, at 1:1. Empty otherwise. */
  private viewportAppState(): { scrollX: number; scrollY: number; zoom: { value: number } } {
    if (this.mode !== "live" || !this.viewport) return {} as { scrollX: number; scrollY: number; zoom: { value: number } };
    return { scrollX: -this.viewport.x, scrollY: -this.viewport.y, zoom: { value: 1 } };
  }

  /** Where the camera is, or is about to be (Excalidraw applies a change a moment later). */
  private camera(): Camera {
    if (this.expectedCamera) return this.expectedCamera;
    const { scrollX, scrollY, zoom } = this.api.getAppState();
    return { scrollX, scrollY, zoom: zoom.value };
  }

  private noteCamera(camera: Camera): void {
    this.expectedCamera = camera;
    this.recentCameras = [...this.recentCameras.slice(-11), camera];
  }

  private isAt(first: Camera, second: Camera): boolean {
    return Math.abs(first.zoom - second.zoom) < 0.002 && Math.abs(first.scrollX - second.scrollX) * first.zoom < 1.5 && Math.abs(first.scrollY - second.scrollY) * first.zoom < 1.5;
  }

  /** A lesson's pages, in order; empty for other diagrams. */
  private pages(): BoardPage[] {
    const byIndex = new Map<number, BoardPage>();
    for (const element of this.api.getSceneElements()) {
      const page = pageOf(element);
      if (page) byIndex.set(page.index, page);
    }
    return [...byIndex.values()].sort((first, second) => first.index - second.index);
  }

  /** The page in the middle of the view. */
  private shownPage(): number {
    const pages = this.pages();
    if (pages.length === 0) return 0;
    const { scrollX, zoom } = this.camera();
    const middle = this.api.getAppState().width / zoom / 2 - scrollX;
    return pages.reduce((best, page) => (Math.abs(page.x + page.width / 2 - middle) < Math.abs(best.x + best.width / 2 - middle) ? page : best)).index;
  }

  private announceViewState(shownPage = this.shownPage()): void {
    this.onViewStateChange({ pageCount: this.mode === "board" ? this.pages().length : 0, shownPage, activePage: this.activePage, isHeldByUser: this.isViewHeldByUser && this.mode === "board" });
  }

  /**
   * The part of the board to show, for these elements: the whole page Claude
   * is on. A diagram has no page: its frame stays as it is until something
   * falls outside, and then grows by a step with room to spare, instead of
   * a little with every box.
   */
  private viewFor(elements: readonly ExcalidrawElement[], isCentred = false): Rect | null {
    const page = elements.map(pageOf).find((candidate) => candidate?.index === this.activePage) ?? null;
    if (page) return rectOf(page);
    const live = elements.filter((element) => !element.isDeleted);
    if (live.length === 0) return null;
    const [left, top, right, bottom] = getCommonBounds(live);
    const isInside = (view: Rect) => left >= view.x && top >= view.y && right <= view.x + view.width && bottom <= view.y + view.height;
    if (this.mode === "screenshot") {
      const padding = 0.06 * Math.max(right - left, bottom - top);
      return { x: left - padding, y: top - padding, width: right - left + 2 * padding, height: bottom - top + 2 * padding };
    }
    if (this.view && isInside(this.view)) return this.view;
    let { width, height } = diagramView;
    while (right - left > width * 0.94 || bottom - top > height * 0.94) {
      width *= diagramViewStep;
      height *= diagramViewStep;
    }
    // While it's being drawn, more room after it than before: diagrams grow right and down.
    return { x: left - (width - (right - left)) * (isCentred ? 0.5 : 0.35), y: top - (height - (bottom - top)) * (isCentred ? 0.5 : 0.3), width, height };
  }

  private showActiveView(animate: boolean): void {
    // Asked for afresh: the frame is worked out again around what's there.
    this.view = null;
    const view = this.viewFor(this.api.getSceneElements(), true);
    if (view) this.moveCamera(view, animate);
  }

  /** Claude is about to draw: which page it's on, and the view goes there unless the user is holding it. */
  private followDrawing(finalElements: readonly ExcalidrawElement[], revealed: readonly ExcalidrawElement[]): void {
    if (this.mode === "live") return;
    const byId = new Map(finalElements.map((element) => [element.id, element]));
    const figures = revealed.map((element) => {
      const ownerIds = (element.customData as { cognifyOwnerIds?: string[] } | undefined)?.cognifyOwnerIds ?? [];
      return [element.id, figureOf(element), ...ownerIds].map((id) => (id ? byId.get(id) : undefined)).find((candidate) => candidate && pageOf(candidate));
    });
    const figure = figures.filter((candidate) => candidate !== undefined).at(-1);
    if (figure) this.activePage = pageOf(figure)!.index;
    if (figure) this.setFocus(figure.id);
    if (this.isViewHeldByUser) return;
    const others = this.api.getSceneElements().filter((element) => !isClaudeElement(element));
    const view = this.viewFor([...finalElements, ...others]);
    if (!view) return;
    const isSameView = this.view && this.view.x === view.x && this.view.y === view.y && this.view.width === view.width && this.view.height === view.height;
    // The first thing on an empty board is simply there; after that, the view glides.
    if (!isSameView) this.moveCamera(view, this.view !== null, figure !== undefined);
  }

  /** Puts `view` in the middle of the pane, as large as it fits. */
  private moveCamera(view: Rect, animate: boolean, isPage = false): void {
    this.view = view;
    const token = ++this.cameraToken;
    const { width, height } = this.api.getAppState();
    if (width <= 0 || height <= 0) return; // handleChange comes back once the pane has a size
    const bottomMargin = this.pages().length > 0 || isPage ? pageControlsHeight : viewMargin;
    const zoom = Math.max(0.1, Math.min((width - 2 * viewMargin) / view.width, (height - viewMargin - bottomMargin) / view.height, 3));
    const target: Camera = { scrollX: width / zoom / 2 - view.x - view.width / 2, scrollY: (height + viewMargin - bottomMargin) / zoom / 2 - view.y - view.height / 2, zoom };
    const start = this.camera();
    const put = (camera: Camera) => {
      this.noteCamera(camera);
      this.api.updateScene({ appState: { scrollX: camera.scrollX, scrollY: camera.scrollY, zoom: { value: camera.zoom } } as unknown as AppStateUpdate, captureUpdate: CaptureUpdateAction.NEVER });
    };
    const arrive = () => {
      put(target);
      this.announceViewState();
    };
    if (!animate || this.isAt(start, target) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return arrive();
    const duration = 520;
    const startedAt = performance.now();
    // Between the two middles, so a zoom doesn't swing sideways.
    const middleOf = (camera: Camera) => ({ x: width / camera.zoom / 2 - camera.scrollX, y: height / camera.zoom / 2 - camera.scrollY });
    const from = middleOf(start);
    const to = middleOf(target);
    const step = (now: number) => {
      if (token !== this.cameraToken) return;
      const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
      if (progress >= 1) return arrive();
      const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
      const currentZoom = start.zoom * (target.zoom / start.zoom) ** eased;
      put({ zoom: currentZoom, scrollX: width / currentZoom / 2 - (from.x + (to.x - from.x) * eased), scrollY: height / currentZoom / 2 - (from.y + (to.y - from.y) * eased) });
      window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
    // A hidden web view may never run animation frames: it ends there regardless.
    window.setTimeout(() => {
      if (token === this.cameraToken && this.expectedCamera !== target) arrive();
    }, duration + 250);
  }

  /** The figure the user is looking at: the one in the middle of their view, or the nearest on screen. */
  private figureInMiddleOfView(elements: readonly ExcalidrawElement[]): ExcalidrawElement | null {
    const { width, height } = this.api.getAppState();
    const { scrollX, scrollY, zoom } = this.camera();
    const middle = { x: width / zoom / 2 - scrollX, y: height / zoom / 2 - scrollY };
    const distance = (element: ExcalidrawElement) =>
      Math.hypot(Math.max(element.x - middle.x, 0, middle.x - element.x - element.width), Math.max(element.y - middle.y, 0, middle.y - element.y - element.height));
    const nearest = elements.filter((element) => pageOf(element)).sort((first, second) => distance(first) - distance(second))[0];
    return nearest && distance(nearest) * zoom < Math.max(width, height) / 2 ? nearest : null;
  }

  private setFocus(figureId: string | null): void {
    if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
    this.focusTimer = null;
    this.focusedFigureId = figureId;
    if (figureId !== null) {
      this.focusTimer = window.setTimeout(() => this.setFocus(null), 3500);
    }
    this.refreshFocus();
  }

  /** The ring around the focused figure, in the pane's own points. */
  private refreshFocus(): void {
    const figure = this.focusedFigureId === null ? undefined : this.api.getSceneElements().find((element) => element.id === this.focusedFigureId);
    if (!figure || this.mode !== "board") return this.onFocusChange(null);
    const { scrollX, scrollY, zoom } = this.camera();
    this.onFocusChange({ x: (figure.x + scrollX) * zoom, y: (figure.y + scrollY) * zoom, width: figure.width * zoom, height: figure.height * zoom });
  }

  /**
   * Excalidraw handles its shortcuts (undo, redo) on its own container when
   * handleKeyboardGlobally is off, so the key event goes there.
   */
  private sendShortcut(key: string, withShift: boolean): void {
    this.finishAnimationNow?.();
    const container = document.querySelector(".excalidraw") ?? document.body;
    const keyboardEvent = new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, metaKey: true, ctrlKey: false, shiftKey: withShift, bubbles: true, cancelable: true });
    container.dispatchEvent(keyboardEvent);
  }
}

/** Excalidraw registers its fonts a moment after it starts, and they load from this page's own folder. */
async function boardFontsReady(): Promise<void> {
  const deadline = performance.now() + 2000;
  for (const family of ["Nunito", "Excalifont"]) {
    // load() on a family nobody has registered yet resolves with nothing, so wait until it gives faces back.
    while (performance.now() < deadline) {
      const faces = await document.fonts.load(`20px ${family}`, "Roots 123").catch(() => []);
      if (faces.length > 0) break;
      await new Promise((resolve) => window.setTimeout(resolve, 30));
    }
  }
}

declare global {
  interface Window {
    cognifyCanvas?: CanvasController;
  }
}

/**
 * At the foot of the board, only when there's something to say: the lesson's
 * pages, and a way back to Cognify's drawing after the user took the view.
 */
function BoardControls({ state, showPage, follow }: { state: BoardViewState; showPage: (index: number) => void; follow: () => void }) {
  const { pageCount, shownPage, isHeldByUser } = state;
  if (pageCount < 2 && !isHeldByUser) return null;
  return (
    <div className="cognify-board-controls">
      {pageCount > 1 && (
        <>
          <button type="button" aria-label="Previous page" disabled={shownPage === 0} onClick={() => showPage(shownPage - 1)}>
            ‹
          </button>
          <span aria-live="polite">
            Page {shownPage + 1} of {pageCount}
          </span>
          <button type="button" aria-label="Next page" disabled={shownPage >= pageCount - 1} onClick={() => showPage(shownPage + 1)}>
            ›
          </button>
        </>
      )}
      {isHeldByUser && (
        <button type="button" className="cognify-follow" onClick={follow}>
          Follow Cognify
        </button>
      )}
    </div>
  );
}

export function CanvasApp() {
  const initialMode = initialModeFromURL();
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">(initialMode === "board" ? "dark" : "light");
  const [mode, setMode] = useState<CanvasMode>(initialMode);
  const controllerRef = useRef<CanvasController | null>(null);
  const focusRingRef = useRef<HTMLDivElement | null>(null);
  const [viewState, setViewState] = useState<BoardViewState>({ pageCount: 0, shownPage: 0, activePage: 0, isHeldByUser: false });

  useEffect(() => {
    if (!excalidrawAPI || controllerRef.current) return;
    const controller = new CanvasController(excalidrawAPI, setTheme, setMode);
    controllerRef.current = controller;
    window.cognifyCanvas = controller;
    controller.onViewStateChange = (state) => setViewState((current) => (JSON.stringify(current) === JSON.stringify(state) ? current : state));
    controller.onFocusChange = (rect) => {
      const ring = focusRingRef.current;
      if (!ring) return;
      ring.style.opacity = rect ? "1" : "0";
      if (rect) Object.assign(ring.style, { left: `${rect.x - 3}px`, top: `${rect.y - 3}px`, width: `${rect.width + 6}px`, height: `${rect.height + 6}px` });
    };
    // Claude's labels are measured as they're made: the font has to be there first (with a limit, so a board always opens).
    void boardFontsReady().then(() => postToHost({ kind: "ready" }));
  }, [excalidrawAPI]);

  useEffect(() => {
    // Capture phase, before Excalidraw: Esc closes the canvas only when Excalidraw has nothing to finish.
    const handleKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key === "Escape") controllerRef.current?.handleEscape();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  const handleChange = useCallback((elements: readonly ExcalidrawElement[], appState: AppState) => {
    controllerRef.current?.handleChange(elements, appState);
  }, []);

  const handleScroll = useCallback((scrollX: number, scrollY: number, zoom: AppState["zoom"]) => {
    controllerRef.current?.handleScroll(scrollX, scrollY, zoom.value);
  }, []);

  // The first frame already has the right background (a live layer is transparent from the start).
  const initialBackground = initialMode === "live" ? "transparent" : initialMode === "board" ? "#ffffff" : "#0a0a0b";
  return (
    <div className={`cognify-canvas cognify-mode-${mode}`}>
      <Excalidraw
        excalidrawAPI={setExcalidrawAPI}
        theme={theme}
        onChange={handleChange}
        onScrollChange={handleScroll}
        zenModeEnabled
        gridModeEnabled={false}
        detectScroll={false}
        handleKeyboardGlobally={false}
        UIOptions={{
          canvasActions: { changeViewBackgroundColor: false, clearCanvas: false, export: false, loadScene: false, saveAsImage: false, saveToActiveFile: false, toggleTheme: false },
          tools: { image: false },
        }}
        initialData={{ appState: { viewBackgroundColor: initialBackground, currentItemFontFamily: 5 } as unknown as AppState }}
      />
      <div ref={focusRingRef} className="cognify-focus-ring" aria-hidden="true" />
      <BoardControls state={viewState} showPage={(index) => controllerRef.current?.showPage(index)} follow={() => controllerRef.current?.fitContent(true)} />
    </div>
  );
}
