// Turns a canvas's building blocks (Claude's named nodes, arrows, notes…)
// into positioned Excalidraw element skeletons, so diagrams come out clean
// every time: Claude names things, this file places them.
//
// The output is Excalidraw's "element skeleton" format; the canvas web app
// turns skeletons into full elements with Excalidraw's own
// convertToExcalidrawElements, which measures text and binds arrows.
//
// Layout runs again after every marker, on everything known so far. It is
// deterministic, keeps elements the user placed (or moved) where they are,
// and never overlaps two boxes (unit-tested in test/canvasLayout.test.ts).
// Every Claude element ID starts with "cognify:", which is how the web app
// tells Claude's elements from the user's.

import { buildFigure, wrapText, type BuiltFigure, type FigurePart, type FigureSpec, type NamedPart } from "./canvasFigures.js";
import type { CanvasColorName, CanvasDirection, CanvasEdgeStyle, CanvasLayoutKind, CanvasNodeShape } from "./canvasMarkers.js";
import { averageCharacterWidthRatio, boardColors, boardFontFamily, lineHeightRatio, toneColors, toneOrder } from "./canvasStyle.js";
import { readableLabel } from "./canvasTypesetting.js";

// MARK: - The model

export type CanvasNode = {
  name: string;
  label: string;
  shape: CanvasNodeShape;
  color: CanvasColorName | null;
  /** Tree layout: the node it hangs under. */
  parent: string | null;
  /** Compare layout: a column header (items hang under it). */
  isColumn: boolean;
  addedOrder: number;
  /** Where the user put it (they dragged it), in canvas coordinates; layout leaves it there. */
  pinnedCenter: { x: number; y: number } | null;
  /** The message count when the user dragged it: only nodes Claude adds after that line up next to it. */
  pinnedGeneration?: number;
  /** Colors the user gave it on the canvas (kept when Claude's drawing is rebuilt). */
  styleOverride?: { strokeColor: string; backgroundColor: string } | null;
  /** The size the user gave it (they resized it on the canvas). */
  sizeOverride?: { width: number; height: number } | null;
  /** Which of the user's messages it was drawn after (canvasStore counts them): older nodes stay put when a new part joins the user's shape. */
  generation?: number;
  /** A figure (a graph, worked steps, a number line…) drawn in this box instead of a label. */
  figure?: FigureSpec;
};

export type CanvasEdge = {
  from: string;
  to: string;
  style: CanvasEdgeStyle;
  label: string | null;
  /**
   * Its identity (element ID "cognify:<name>"): "a>b", or "a>b~2" for the
   * second message between the same two in a sequence diagram. Defaults to "a>b".
   */
  name?: string;
  /** The color the user gave it on the canvas. */
  styleOverride?: { strokeColor: string } | null;
  /** Which of the user's messages it was drawn after (see CanvasNode.generation). */
  generation?: number;
};

/** An arrow's name: its element ID without the prefix. */
export function edgeName(edge: CanvasEdge): string {
  return edge.name ?? `${edge.from}>${edge.to}`;
}

export type CanvasExtra =
  | { kind: "note"; name: string; target: string; text: string; styleOverride?: { strokeColor: string; backgroundColor: string } | null }
  | { kind: "highlight"; name: string; target: string }
  | { kind: "group"; name: string; title: string; members: string[] }
  | { kind: "item"; name: string; column: string; text: string }
  /** Something in a figure: a curve, a point, a step. */
  | { kind: "part"; name: string; target: string; content: FigurePart; color: CanvasColorName | null }
  /** An annotation at fixed canvas coordinates (over a screenshot or the live screen). */
  | {
      kind: "mark";
      name: string;
      shape: "circle" | "box" | "arrow-to" | "label" | "line";
      /** circle/box/line: x1,y1,x2,y2; arrow-to/label: x,y. Canvas coordinates. */
      values: number[];
      label: string | null;
      /** The image or display it's on, in canvas coordinates: its label stays inside. */
      bounds?: Rect | null;
    };

/**
 * One of the user's own shapes, which Claude's arrows can connect to (u1, u2…).
 * An annotation (a freehand stroke, or a shape drawn over Claude's
 * elements, like a circle around a box to ask about it) marks up the
 * drawing: Claude's elements don't slide out of its way.
 */
export type UserShape = { name: string; x: number; y: number; width: number; height: number; label: string | null; isAnnotation?: boolean };

export type CanvasDiagram = {
  title: string;
  layout: CanvasLayoutKind;
  direction: CanvasDirection;
  /** Board canvases are drawn in Excalidraw's dark theme; screenshot and live ones in light. */
  theme: "dark" | "light";
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  extras: CanvasExtra[];
  /**
   * How big annotations are drawn (marks over a screenshot or the screen).
   * 1 for the live screen (points); a 2000-pixel screenshot shown fitted in
   * a pane needs its labels and strokes larger, in proportion.
   */
  markScale?: number;
  /** Notes, items, marks, highlights and titles the user dragged: their top-left, by element ID. */
  pinnedTopLefts?: Record<string, { x: number; y: number }>;
  /** A lesson board's page (boardPagePresets); left out, the window's. Other layouts have no page. */
  pagePreset?: BoardPagePresetName;
};

/** An Excalidraw element skeleton (see Excalidraw's data/transform.ts). Kept loose on purpose. */
export type ElementSkeleton = Record<string, unknown> & { id: string; type: string; x: number; y: number };

export type Rect = { x: number; y: number; width: number; height: number };

export const claudeElementIdPrefix = "cognify:";
export function claudeElementId(name: string): string {
  return `${claudeElementIdPrefix}${name}`;
}

// MARK: - Look

const nodeFontSize = 19;
const smallFontSize = 15;
const titleFontSize = 28;
/** The room a board's title takes above the drawing. */
const titleSpaceAbove = titleFontSize * 2.2;

const nodeMinimumWidth = 150;
const nodeMaximumTextWidth = 220;
const nodePaddingX = 22;
const nodePaddingY = 16;
const rankGap = 110;
const siblingGap = 50;
const noteMaximumTextWidth = 200;

const strokeColor = boardColors.text;
/** Arrows and lines: quieter than the boxes they join. */
const connectorColor = boardColors.mutedText;
/** Marks over a screenshot or the live screen (never inverted). */
const annotationColor = "#e03131";

// MARK: - Text measuring (an estimate; the web app measures exactly)

export function estimateTextSize(text: string, fontSize: number, maximumWidth: number): { width: number; height: number; lineCount: number } {
  const characterWidth = fontSize * averageCharacterWidthRatio;
  const lines = text.split("\n").flatMap((line) => wrapText(line, fontSize, maximumWidth));
  const lineCount = Math.max(1, lines.length);
  const widestLineLength = Math.max(0, ...lines.map((line) => line.length));
  return {
    width: Math.min(maximumWidth, Math.max(characterWidth, widestLineLength * characterWidth)),
    height: lineCount * fontSize * lineHeightRatio,
    lineCount,
  };
}

/**
 * Broken into lines of about the same length (no word left alone on the
 * last one), at most as many as it takes.
 */
function balancedLines(text: string, fontSize: number, maximumWidth: number): string {
  const lineCount = wrapText(text, fontSize, maximumWidth).length;
  if (lineCount === 1) return text;
  let width = maximumWidth;
  while (width > 40 && wrapText(text, fontSize, width - 8).length === lineCount) width -= 8;
  return wrapText(text, fontSize, width).join("\n");
}

function wrappedNodeLabel(node: CanvasNode): string {
  return balancedLines(readableLabel(node.label), nodeFontSize, node.shape === "diamond" ? 130 : node.shape === "ellipse" ? 170 : nodeMaximumTextWidth);
}

/** A box as the layout sees it: a figure's size is known from drawing it. */
type MeasuredNode = CanvasNode & { figureSize?: { width: number; height: number } };

function nodeSize(node: MeasuredNode): { width: number; height: number } {
  if (node.figureSize) return { ...node.figureSize };
  if (node.sizeOverride && node.sizeOverride.width > 0 && node.sizeOverride.height > 0) return { ...node.sizeOverride };
  const textSize = estimateTextSize(wrappedNodeLabel(node), nodeFontSize, 10_000);
  let width = Math.max(nodeMinimumWidth, Math.ceil(textSize.width + 2 * nodePaddingX));
  let height = Math.ceil(textSize.height + 2 * nodePaddingY);
  // Excalidraw writes inside the largest box that fits an ellipse (1/√2 of it) or a diamond (half of it).
  if (node.shape === "ellipse") {
    width = Math.max(nodeMinimumWidth, Math.ceil(textSize.width * Math.SQRT2 + 36));
    height = Math.ceil(textSize.height * Math.SQRT2 + 32);
  } else if (node.shape === "diamond") {
    width = Math.max(nodeMinimumWidth + 30, Math.ceil(textSize.width * 2 + 48));
    height = Math.ceil(textSize.height * 2 + 36);
  }
  return { width, height };
}

// MARK: - Placing nodes

type PlacedNode = { node: CanvasNode; rect: Rect };

/**
 * Arrows that close a loop (b>a after a>b, or the last step back to the
 * first): they're ignored for ranking, so the order doesn't flip back and
 * forth, and drawn as arcs around the diagram instead of through it.
 * Taken in the order Claude wrote them: the first arrow of a loop is the forward one.
 */
export function findBackEdgeNames(nodes: CanvasNode[], edges: CanvasEdge[]): Set<string> {
  const nodeNames = new Set(nodes.map((node) => node.name));
  const forwardTargets = new Map<string, Set<string>>();
  const backEdgeNames = new Set<string>();
  const canReach = (start: string, goal: string): boolean => {
    const seen = new Set<string>();
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop()!;
      if (current === goal) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      pending.push(...(forwardTargets.get(current) ?? []));
    }
    return false;
  };
  for (const edge of edges) {
    if (edge.style === "line" || !nodeNames.has(edge.from) || !nodeNames.has(edge.to) || edge.from === edge.to) continue;
    if (canReach(edge.to, edge.from)) {
      backEdgeNames.add(edgeName(edge));
      continue;
    }
    if (!forwardTargets.has(edge.from)) forwardTargets.set(edge.from, new Set());
    forwardTargets.get(edge.from)!.add(edge.to);
  }
  return backEdgeNames;
}

/** Ranks for a layered layout: an arrow's target sits at least one rank after its source. */
function computeRanks(nodes: CanvasNode[], edges: CanvasEdge[]): Map<string, number> {
  const ranks = new Map<string, number>();
  const nodeNames = new Set(nodes.map((node) => node.name));
  const backEdgeNames = findBackEdgeNames(nodes, edges);
  const directedEdges = edges.filter(
    (edge) => edge.style !== "line" && nodeNames.has(edge.from) && nodeNames.has(edge.to) && edge.from !== edge.to && !backEdgeNames.has(edgeName(edge)),
  );
  const hasAnyEdge = new Set(directedEdges.flatMap((edge) => [edge.from, edge.to]));
  const orderedNodes = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);

  // A node with no arrows yet follows the node added before it: explanations
  // usually go in order, and its arrow usually arrives a sentence later.
  let previousRank = -1;
  for (const node of orderedNodes) {
    const initialRank = hasAnyEdge.has(node.name) ? 0 : previousRank + 1;
    ranks.set(node.name, Math.max(0, initialRank));
    previousRank = ranks.get(node.name)!;
  }
  // Longest path over the forward arrows (a DAG now, so this settles).
  for (let pass = 0; pass <= nodes.length; pass++) {
    let changed = false;
    for (const edge of directedEdges) {
      const requiredRank = ranks.get(edge.from)! + 1;
      if (requiredRank > ranks.get(edge.to)!) {
        ranks.set(edge.to, requiredRank);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return ranks;
}

/**
 * What feeds a later step from outside the flow (the rules a decision uses,
 * the knowledge a state needs): it starts nothing, so at the top with the
 * first step its arrow would run past, or through, everything in between.
 * It goes beside the step it feeds, as a textbook draws it. By target name.
 */
function findSideInputs(nodes: CanvasNode[], edges: CanvasEdge[], ranks: Map<string, number>): Map<string, CanvasNode[]> {
  const backEdgeNames = findBackEdgeNames(nodes, edges);
  const names = new Set(nodes.map((node) => node.name));
  const directed = edges.filter((edge) => edge.style !== "line" && edge.from !== edge.to && names.has(edge.from) && names.has(edge.to) && !backEdgeNames.has(edgeName(edge)));
  const inputsByTarget = new Map<string, CanvasNode[]>();
  for (const node of [...nodes].sort((first, second) => first.addedOrder - second.addedOrder)) {
    if (edges.some((edge) => edge.to === node.name && edge.from !== node.name)) continue;
    const targets = directed.filter((edge) => edge.from === node.name).map((edge) => edge.to).sort((first, second) => ranks.get(first)! - ranks.get(second)!);
    if (targets.length === 0 || ranks.get(targets[0])! < 2) continue;
    inputsByTarget.set(targets[0], [...(inputsByTarget.get(targets[0]) ?? []), node]);
  }
  return inputsByTarget;
}

function layoutLayered(allNodes: CanvasNode[], edges: CanvasEdge[], direction: CanvasDirection, groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  const ranks = computeRanks(allNodes, edges);
  const sideInputs = findSideInputs(allNodes, edges, ranks);
  const besideNames = new Set([...sideInputs.values()].flat().map((node) => node.name));
  const nodes = allNodes.filter((node) => !besideNames.has(node.name));
  const nodesByRank = new Map<number, CanvasNode[]>();
  for (const node of [...nodes].sort((first, second) => first.addedOrder - second.addedOrder)) {
    const rank = ranks.get(node.name)!;
    nodesByRank.set(rank, [...(nodesByRank.get(rank) ?? []), node]);
  }
  const sortedRanks = [...nodesByRank.keys()].sort((first, second) => first - second);

  // Fewer crossings: order each rank by the average position of its sources.
  const orderInRank = new Map<string, number>();
  for (const rank of sortedRanks) {
    const rankNodes = nodesByRank.get(rank)!;
    const barycenter = (node: CanvasNode) => {
      const sourcePositions = edges.filter((edge) => edge.to === node.name && orderInRank.has(edge.from)).map((edge) => orderInRank.get(edge.from)!);
      return sourcePositions.length > 0 ? sourcePositions.reduce((sum, value) => sum + value, 0) / sourcePositions.length : Number.POSITIVE_INFINITY;
    };
    rankNodes.sort((first, second) => {
      const difference = barycenter(first) - barycenter(second);
      return Number.isFinite(difference) && difference !== 0 ? difference : first.addedOrder - second.addedOrder;
    });
    // A group's members sit next to each other, so its frame holds only them.
    rankNodes.splice(0, rankNodes.length, ...keepGroupsTogether(rankNodes, (node) => node.name, groupIndexByNodeName));
    rankNodes.forEach((node, index) => orderInRank.set(node.name, index));
  }

  const sizes = new Map(allNodes.map((node) => [node.name, nodeSize(node)]));
  const placedNodes: PlacedNode[] = [];
  const mainLength = (node: CanvasNode) => (direction === "right" ? sizes.get(node.name)!.width : sizes.get(node.name)!.height);
  const sideInputGap = 24;
  /** How far a step's side inputs reach along the flow, one after another. */
  const sideInputsLength = (target: CanvasNode) => (sideInputs.get(target.name) ?? []).reduce((sum, input) => sum + mainLength(input) + sideInputGap, -sideInputGap);
  /** The middle of each rank's band, along the flow. */
  const bandMiddles = new Map<number, number>();
  // A group's frame reaches past its members (44 above, 22 below and to the
  // sides): where a group starts or ends, neighbours keep clear of it.
  const groupBoundaryGap = direction === "right" ? 84 : 64;
  // Main axis: one band per rank, as deep as its biggest node.
  let mainAxisPosition = 0;
  for (const rank of sortedRanks) {
    const rankNodes = nodesByRank.get(rank)!;
    const bandDepth = Math.max(...rankNodes.map((node) => Math.max(mainLength(node), sideInputsLength(node))));
    bandMiddles.set(rank, mainAxisPosition + bandDepth / 2);
    const crossLengths = rankNodes.map((node) => (direction === "right" ? sizes.get(node.name)!.height : sizes.get(node.name)!.width));
    const gapsAfter = rankNodes.map((node, index): number => {
      const nextNode = rankNodes[index + 1];
      if (!nextNode) return 0;
      return isGroupBoundary(groupIndexByNodeName, node.name, nextNode.name) ? groupBoundaryGap : siblingGap;
    });
    const totalCrossLength = crossLengths.reduce((sum, length) => sum + length, 0) + gapsAfter.reduce((sum, gap) => sum + gap, 0);
    let crossPosition = -totalCrossLength / 2;
    rankNodes.forEach((node, index) => {
      const size = sizes.get(node.name)!;
      const crossLength = crossLengths[index];
      const mainOffset = ((direction === "right" ? bandDepth - size.width : bandDepth - size.height) / 2);
      const rect =
        direction === "right"
          ? { x: mainAxisPosition + mainOffset, y: crossPosition, width: size.width, height: size.height }
          : { x: crossPosition, y: mainAxisPosition + mainOffset, width: size.width, height: size.height };
      placedNodes.push({ node, rect });
      crossPosition += crossLength + gapsAfter[index];
    });
    mainAxisPosition += bandDepth + rankGap;
  }

  // The side inputs, lined up in a lane beside the flow: to the left of a flow
  // going down, above one going right; on the other side when something in the
  // step's own rank is in the way.
  const crossStart = (rect: Rect) => (direction === "right" ? rect.y : rect.x);
  const crossEnd = (rect: Rect) => (direction === "right" ? rect.y + rect.height : rect.x + rect.width);
  const laneGap = direction === "right" ? 70 : 90;
  const flow = [...placedNodes];
  const placedByName = new Map(flow.map((placed) => [placed.node.name, placed.rect]));
  const lanes = [...sideInputs].map(([targetName, inputs]) => {
    const targetRect = placedByName.get(targetName)!;
    const neighbours = flow.filter((placed) => placed.node.name !== targetName && ranks.get(placed.node.name) === ranks.get(targetName)).map((placed) => placed.rect);
    const isBeforeBlocked = neighbours.some((rect) => crossStart(rect) < crossStart(targetRect));
    const isAfterBlocked = neighbours.some((rect) => crossStart(rect) > crossStart(targetRect));
    return { targetName, inputs, isBefore: !isBeforeBlocked || isAfterBlocked };
  });
  for (const isBefore of [true, false]) {
    const inLane = lanes.filter((lane) => lane.isBefore === isBefore);
    const laneRanks = new Set(inLane.map((lane) => ranks.get(lane.targetName)!));
    const besideRects = flow.filter((placed) => laneRanks.has(ranks.get(placed.node.name)!)).map((placed) => placed.rect);
    const laneEdge = isBefore ? Math.min(...besideRects.map(crossStart)) - laneGap : Math.max(...besideRects.map(crossEnd)) + laneGap;
    // Centred on one line, so the lane reads as a column of its own.
    const laneWidth = Math.max(0, ...inLane.flatMap((lane) => lane.inputs.map((input) => (direction === "right" ? sizes.get(input.name)!.height : sizes.get(input.name)!.width))));
    const laneMiddle = isBefore ? laneEdge - laneWidth / 2 : laneEdge + laneWidth / 2;
    for (const lane of inLane) {
      const target = flow.find((placed) => placed.node.name === lane.targetName)!.node;
      let position = bandMiddles.get(ranks.get(lane.targetName)!)! - sideInputsLength(target) / 2;
      for (const input of lane.inputs) {
        const size = sizes.get(input.name)!;
        const rect = direction === "right" ? { x: position, y: laneMiddle - size.height / 2, ...size } : { x: laneMiddle - size.width / 2, y: position, ...size };
        placedNodes.push({ node: input, rect });
        position += mainLength(input) + sideInputGap;
      }
    }
  }
  return placedNodes;
}

/** Two neighbours where a group frame starts or ends between them. */
function isGroupBoundary(groupIndexByNodeName: Map<string, number>, firstName: string, secondName: string): boolean {
  const firstGroup = groupIndexByNodeName.get(firstName);
  const secondGroup = groupIndexByNodeName.get(secondName);
  return firstGroup !== secondGroup && (firstGroup !== undefined || secondGroup !== undefined);
}

/** The same nodes, each group's members moved up next to its first member (order otherwise kept). */
function keepGroupsTogether<Item>(itemsInOrder: Item[], nameOf: (item: Item) => string, groupIndexByNodeName: Map<string, number>): Item[] {
  const ordered: Item[] = [];
  const emittedGroups = new Set<number>();
  for (const item of itemsInOrder) {
    const groupIndex = groupIndexByNodeName.get(nameOf(item));
    if (groupIndex === undefined) {
      ordered.push(item);
    } else if (!emittedGroups.has(groupIndex)) {
      emittedGroups.add(groupIndex);
      ordered.push(...itemsInOrder.filter((candidate) => groupIndexByNodeName.get(nameOf(candidate)) === groupIndex));
    }
  }
  return ordered;
}

function layoutTree(nodes: CanvasNode[], edges: CanvasEdge[], groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  // Parent: `under=`, or else the source of the first arrow into the node.
  const nodeNames = new Set(nodes.map((node) => node.name));
  const parentOf = new Map<string, string>();
  for (const node of nodes) {
    const arrowParent = edges.find((edge) => edge.to === node.name && nodeNames.has(edge.from) && edge.from !== node.name)?.from;
    const parent = node.parent && nodeNames.has(node.parent) ? node.parent : arrowParent;
    if (parent) parentOf.set(node.name, parent);
  }
  // Break any loop the arrows might make: walking up must end at a root.
  for (const node of nodes) {
    const seen = new Set<string>([node.name]);
    let current = parentOf.get(node.name);
    while (current) {
      if (seen.has(current)) {
        parentOf.delete(node.name);
        break;
      }
      seen.add(current);
      current = parentOf.get(current);
    }
  }
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const childrenOf = new Map<string, CanvasNode[]>();
  for (const node of ordered) {
    const parent = parentOf.get(node.name);
    if (parent) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node]);
  }
  // A group's members sit side by side under their parent, so its frame holds only them.
  for (const [parent, children] of childrenOf) childrenOf.set(parent, keepGroupsTogether(children, (node) => node.name, groupIndexByNodeName));
  const roots = keepGroupsTogether(ordered.filter((node) => !parentOf.has(node.name)), (node) => node.name, groupIndexByNodeName);
  const sizes = new Map(nodes.map((node) => [node.name, nodeSize(node)]));
  const gapBetween = (first: CanvasNode, second: CanvasNode) => (isGroupBoundary(groupIndexByNodeName, first.name, second.name) ? 64 : siblingGap);
  const totalGaps = (siblings: CanvasNode[]) => siblings.slice(1).reduce((sum, sibling, index) => sum + gapBetween(siblings[index], sibling), 0);

  // Each subtree is as wide as its children side by side (or itself).
  const subtreeWidths = new Map<string, number>();
  const measure = (node: CanvasNode): number => {
    const children = childrenOf.get(node.name) ?? [];
    const childrenWidth = children.reduce((sum, child) => sum + measure(child), 0) + totalGaps(children);
    const width = Math.max(sizes.get(node.name)!.width, childrenWidth);
    subtreeWidths.set(node.name, width);
    return width;
  };
  roots.forEach(measure);

  const levelHeight = Math.max(...nodes.map((node) => sizes.get(node.name)!.height)) + 90;
  const placedNodes: PlacedNode[] = [];
  const place = (node: CanvasNode, left: number, depth: number) => {
    const size = sizes.get(node.name)!;
    const subtreeWidth = subtreeWidths.get(node.name)!;
    placedNodes.push({ node, rect: { x: left + (subtreeWidth - size.width) / 2, y: depth * levelHeight, width: size.width, height: size.height } });
    const children = childrenOf.get(node.name) ?? [];
    const childrenWidth = children.reduce((sum, child) => sum + subtreeWidths.get(child.name)!, 0) + totalGaps(children);
    let childLeft = left + (subtreeWidth - childrenWidth) / 2;
    children.forEach((child, index) => {
      place(child, childLeft, depth + 1);
      const nextChild = children[index + 1];
      childLeft += subtreeWidths.get(child.name)! + (nextChild ? gapBetween(child, nextChild) : 0);
    });
  };
  let rootLeft = 0;
  roots.forEach((root, index) => {
    place(root, rootLeft, 0);
    const nextRoot = roots[index + 1];
    rootLeft += subtreeWidths.get(root.name)! + (nextRoot ? Math.max(siblingGap * 2, gapBetween(root, nextRoot)) : 0);
  });
  return placedNodes;
}

function layoutCycle(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  if (ordered.length === 1) return [{ node: ordered[0], rect: { x: 0, y: 0, ...sizes[0] } }];
  const largestDiagonal = Math.max(...sizes.map((size) => Math.hypot(size.width, size.height)));
  // Neighbours on the circle are at least one diagonal plus a gap apart.
  const radius = Math.max(180, ((largestDiagonal + siblingGap) * ordered.length) / (2 * Math.PI));
  return ordered.map((node, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / ordered.length;
    const centerX = radius * Math.cos(angle);
    const centerY = radius * Math.sin(angle);
    return { node, rect: { x: centerX - sizes[index].width / 2, y: centerY - sizes[index].height / 2, ...sizes[index] } };
  });
}

function layoutStack(nodes: CanvasNode[], groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  // A stack's order is its content (application above transport): never reordered.
  // A group whose layers aren't next to each other gets an outline per layer (step 7).
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const layerWidth = Math.max(360, ...sizes.map((size) => size.width));
  const indexesByGroup = new Map<number, number[]>();
  ordered.forEach((node, index) => {
    const groupIndex = groupIndexByNodeName.get(node.name);
    if (groupIndex !== undefined) indexesByGroup.set(groupIndex, [...(indexesByGroup.get(groupIndex) ?? []), index]);
  });
  const isContiguousGroup = (groupIndex: number | undefined) => {
    const indexes = groupIndex === undefined ? [] : indexesByGroup.get(groupIndex) ?? [];
    return indexes.length > 0 && indexes[indexes.length - 1] - indexes[0] === indexes.length - 1;
  };
  let top = 0;
  return ordered.map((node, index) => {
    const rect = { x: 0, y: top, width: layerWidth, height: sizes[index].height };
    const nextNode = ordered[index + 1];
    // Layers sit close; a group's frame (around layers next to each other) needs room above and below it.
    const startsOrEndsFrame =
      nextNode !== undefined &&
      isGroupBoundary(groupIndexByNodeName, node.name, nextNode.name) &&
      (isContiguousGroup(groupIndexByNodeName.get(node.name)) || isContiguousGroup(groupIndexByNodeName.get(nextNode.name)));
    top += sizes[index].height + (startsOrEndsFrame ? 80 : 14);
    return { node, rect };
  });
}

function layoutTimeline(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const step = Math.max(...sizes.map((size) => size.width)) + 40;
  // Events alternate above and below the axis (y = 0), so long labels have room.
  return ordered.map((node, index) => {
    const size = sizes[index];
    const centerX = index * step;
    const isAbove = index % 2 === 0;
    return { node, rect: { x: centerX - size.width / 2, y: isAbove ? -60 - size.height : 60, width: size.width, height: size.height } };
  });
}

function layoutSequence(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const columnWidth = Math.max(...sizes.map((size) => size.width)) + 80;
  return ordered.map((node, index) => ({
    node,
    rect: { x: index * columnWidth + (columnWidth - sizes[index].width) / 2, y: 0, width: sizes[index].width, height: sizes[index].height },
  }));
}

function layoutCompare(nodes: CanvasNode[], items: Extract<CanvasExtra, { kind: "item" }>[]): { placedNodes: PlacedNode[]; itemRects: Map<string, Rect> } {
  const columns = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const itemsByColumn = new Map(columns.map((column) => [column.name, items.filter((item) => item.column === column.name)]));
  const allTexts = [...columns.map((column) => column.label), ...items.map((item) => item.text)];
  const columnWidth = Math.max(200, ...allTexts.map((text) => estimateTextSize(text, smallFontSize, 240).width + 2 * nodePaddingX));
  const headerHeight = Math.max(...columns.map((column) => estimateTextSize(column.label, nodeFontSize, columnWidth - 2 * nodePaddingX).height)) + 2 * nodePaddingY;
  const rowCount = Math.max(0, ...columns.map((column) => itemsByColumn.get(column.name)!.length));
  // Rows line up across columns: each as tall as its tallest item.
  const rowHeights = Array.from({ length: rowCount }, (_, rowIndex) =>
    Math.max(
      40,
      ...columns.map((column) => {
        const item = itemsByColumn.get(column.name)![rowIndex];
        return item ? estimateTextSize(item.text, smallFontSize, columnWidth - 2 * nodePaddingX).height + 2 * 12 : 0;
      }),
    ),
  );
  const placedNodes: PlacedNode[] = [];
  const itemRects = new Map<string, Rect>();
  columns.forEach((column, columnIndex) => {
    const left = columnIndex * (columnWidth + 24);
    placedNodes.push({ node: column, rect: { x: left, y: 0, width: columnWidth, height: headerHeight } });
    let top = headerHeight + 12;
    itemsByColumn.get(column.name)!.forEach((item, rowIndex) => {
      itemRects.set(item.name, { x: left, y: top, width: columnWidth, height: rowHeights[rowIndex] });
      top += rowHeights[rowIndex] + 8;
    });
  });
  return { placedNodes, itemRects };
}

/**
 * A lesson board is a page of a fixed size, like a real whiteboard: the view
 * shows one whole page and never zooms out as more is drawn. When something
 * new doesn't fit, what's on the page gets a little smaller to make room
 * (the page's `scales`); when even that's too small to read, the lesson goes
 * on on a fresh page, at full size.
 *
 * The page's shape belongs to the board (a canvas keeps the one it was made
 * with, canvasStore.ts): a page is laid out for the place it's shown in, and
 * a board drawn for one place still reads in another, only with more margin.
 */
export type BoardPagePreset = {
  width: number;
  height: number;
  /**
   * From one page's left edge to the next's: wide enough that a neighbour
   * never shows beside the page, however wide the pane.
   */
  spacing: number;
  /** The sizes a page's figures are drawn at: the first while there's room, then down the list to make room. */
  scales: readonly number[];
  /**
   * Where the next figure goes while there's room for either. "down": under
   * the last one, the way a tall page is read. "across": beside it, so a wide
   * page is used across before it's used down, the picture and its working
   * side by side, and working that's still being written has a whole column
   * to grow in.
   */
  fillsFirst: "down" | "across";
};

export type BoardPagePresetName = "window" | "stage";

export const boardPagePresets: Record<BoardPagePresetName, BoardPagePreset> = {
  /** The full window's board pane, beside the conversation: taller than wide. */
  window: { width: 1120, height: 880, spacing: 2800, scales: [1, 0.9, 0.8, 0.72], fillsFirst: "down" },
  /**
   * The full-screen teaching stage: a 16:10 display with one slim bar along
   * the bottom (1512 × 982 points less a 72-point bar, and the page's own
   * margins, leaves 1468 × 838: 7 to 4). The page is the size of the
   * window's in area, so it holds as much, and that display shows it at
   * about 1.15 times its drawn size: a figure's 15-point labels are 17 points
   * on screen, and 14 at the smallest scale. It stops shrinking sooner than
   * the window's page (0.8, not 0.72): on a stage, a fresh page beats small writing.
   */
  stage: { width: 1280, height: 732, spacing: 2800, scales: [1, 0.9, 0.8], fillsFirst: "across" },
};

export const defaultBoardPagePresetName: BoardPagePresetName = "window";

export function isBoardPagePresetName(value: unknown): value is BoardPagePresetName {
  return typeof value === "string" && Object.hasOwn(boardPagePresets, value);
}

/** The page a board is laid out on. A name this build doesn't know (a canvas from a newer one) is the window's. */
export function boardPagePresetNamed(name: string | null | undefined): BoardPagePreset {
  return boardPagePresets[isBoardPagePresetName(name) ? name : defaultBoardPagePresetName];
}

const pageTopMargin = 8;
const figureGap = 32;

/** Which page a figure is on, as the canvas page is told (customData.cognifyPage). */
export type BoardPageFrame = Rect & { index: number };

function boardPageFrame(preset: BoardPagePreset, index: number): BoardPageFrame {
  return { index, x: index * preset.spacing, y: 0, width: preset.width, height: preset.height };
}

/** The page something at `rect` is on. */
function pageAround(preset: BoardPagePreset, rect: Rect): BoardPageFrame {
  return boardPageFrame(preset, Math.max(0, Math.round((rect.x + rect.width / 2 - preset.width / 2) / preset.spacing)));
}

/** The size of a note's box. */
function noteSizeFor(text: string): { width: number; height: number } {
  const textSize = estimateTextSize(balancedLines(readableLabel(text), smallFontSize, noteMaximumTextWidth), smallFontSize, 10_000);
  return { width: Math.ceil(textSize.width + 28), height: Math.ceil(textSize.height + 22) };
}

type LessonPlan = { placedNodes: PlacedNode[]; scaleByName: Map<string, number>; pageByName: Map<string, BoardPageFrame> };

/** A table or working still being written gets at least this much height, so it doesn't start somewhere it will outgrow. */
const roomToGrow: Partial<Record<FigureSpec["kind"], number>> = { table: 330, steps: 230 };

/**
 * A lesson's figures on its pages, in reading order. On a page that fills
 * down first: down a column, then the next column, then whatever room is left
 * under the earlier ones. On one that fills across first: side by side, then
 * under each in turn. Each figure is placed knowing only the ones before it,
 * so what's drawn keeps its column and its page as more is added; to make
 * room, a page only ever shrinks towards its corner. A figure the user
 * dragged away leaves its place empty, so nothing else jumps. `obstacles`:
 * the user's own shapes, which figures go around (and around the dragged
 * ones, where they are now).
 */
function layoutLesson(nodes: CanvasNode[], obstacles: Rect[], hasTitle: boolean, preset: BoardPagePreset): LessonPlan {
  const plan: LessonPlan = { placedNodes: [], scaleByName: new Map(), pageByName: new Map() };
  // The size the user gave something is the size it has, whatever the page does.
  const scaleOf = (node: CanvasNode, pageScale: number) => (node.sizeOverride ? 1 : pageScale);
  const sizeAt = (node: CanvasNode, pageScale: number) => {
    const natural = nodeSize(node);
    return { width: natural.width * scaleOf(node, pageScale), height: natural.height * scaleOf(node, pageScale) };
  };
  let page = boardPageFrame(preset, 0);
  let columns: CanvasNode[][] = [];
  let scale = preset.scales[0];

  /** Every figure's place with these columns at this size; null when something doesn't fit the page. */
  const arrange = (candidateColumns: CanvasNode[][], pageScale: number, newest: CanvasNode | null): PlacedNode[] | null => {
    const top = page.index === 0 && hasTitle ? titleSpaceAbove : pageTopMargin;
    const dragged = nodes
      .filter((node) => node.pinnedCenter)
      .map((node): Rect => {
        const size = sizeAt(node, pageScale);
        return { x: node.pinnedCenter!.x - size.width / 2, y: node.pinnedCenter!.y - size.height / 2, ...size };
      });
    const placed: PlacedNode[] = [];
    let x = page.x;
    for (const column of candidateColumns) {
      let y = top;
      let columnWidth = 0;
      for (const node of column) {
        const size = sizeAt(node, pageScale);
        const heightNeeded = node === newest ? Math.max(size.height, ((node.figure ? roomToGrow[node.figure.kind] : 0) ?? 0) * pageScale) : size.height;
        const blocks = node.pinnedCenter ? [] : [...obstacles, ...dragged];
        for (let block: Rect | undefined; (block = blocks.find((candidate) => rectsOverlap({ x, y, ...size }, candidate, 20))); ) y = block.y + block.height + 21;
        if (x + size.width > page.x + page.width || y + heightNeeded > page.height) return null;
        placed.push({ node, rect: { x, y, ...size } });
        y += size.height + figureGap * pageScale;
        columnWidth = Math.max(columnWidth, size.width);
      }
      x += columnWidth + figureGap * pageScale;
    }
    return placed;
  };
  const finishPage = (placed: PlacedNode[], pageScale: number) => {
    for (const entry of placed) {
      plan.placedNodes.push(entry);
      plan.scaleByName.set(entry.node.name, scaleOf(entry.node, pageScale));
      plan.pageByName.set(entry.node.name, page);
    }
    page = boardPageFrame(preset, page.index + 1);
    columns = [];
    scale = preset.scales[0];
  };
  /** Adds a figure to this page where it fits, at the largest size that has room for it. */
  const add = (node: CanvasNode): boolean => {
    const width = nodeSize(node).width;
    const under = (index: number) => columns.map((candidate, candidateIndex) => (candidateIndex === index ? [...candidate, node] : candidate));
    const underTheLast = columns.length > 0 ? [under(columns.length - 1)] : [];
    const inAColumnOfItsOwn = [...columns, [node]];
    // Under an earlier column only if it's no wider: the columns after it stay where they are.
    const underAnEarlierOne = columns.slice(0, -1).flatMap((column, index) => (width <= Math.max(...column.map((other) => nodeSize(other).width)) ? [under(index)] : []));
    const places = preset.fillsFirst === "across" ? [inAColumnOfItsOwn, ...underAnEarlierOne, ...underTheLast] : [...underTheLast, inAColumnOfItsOwn, ...underAnEarlierOne];
    for (const pageScale of preset.scales.filter((candidate) => candidate <= scale)) {
      const place = places.find((candidate) => arrange(candidate, pageScale, node));
      if (!place) continue;
      columns = place;
      scale = pageScale;
      return true;
    }
    return false;
  };
  for (const node of [...nodes].sort((first, second) => first.addedOrder - second.addedOrder)) {
    if (add(node)) continue;
    if (columns.length > 0) finishPage(arrange(columns, scale, null)!, scale);
    if (add(node)) continue;
    // Too big for a page of its own (or the user's drawing fills it): a page, sized to fit.
    const top = page.index === 0 && hasTitle ? titleSpaceAbove : pageTopMargin;
    const natural = nodeSize(node);
    const fitted = Math.min(1, page.width / natural.width, (page.height - top) / natural.height);
    finishPage([{ node, rect: { x: page.x, y: top, ...sizeAt(node, fitted) } }], fitted);
  }
  if (columns.length > 0) finishPage(arrange(columns, scale, null)!, scale);
  return plan;
}

/** Figures with no arrows between them aren't a flow: they're read in order, whatever layout the board was opened with. */
function effectiveLayout(diagram: CanvasDiagram): CanvasLayoutKind {
  if (diagram.layout !== "flowchart" || !diagram.nodes.some((node) => node.figure)) return diagram.layout;
  // A board with figures is always a lesson page, arrows or not: laid out as
  // a flowchart, figures joined by arrows ran down in one long column far past
  // the pane, and the view zoomed out until nothing could be read. On the page
  // each figure keeps its place, and the arrows run between them where they sit.
  return "lesson";
}

/** Draws every figure (at the size the user gave it), so the layout knows how much room each takes. */
function measureFigures(diagram: CanvasDiagram): { diagram: CanvasDiagram; figures: Map<string, BuiltFigure & { scale: number }> } {
  const figures = new Map<string, BuiltFigure & { scale: number }>();
  if (!diagram.nodes.some((node) => node.figure)) return { diagram, figures };
  const nodes = diagram.nodes.map((node): MeasuredNode => {
    if (!node.figure) return node;
    const parts = diagram.extras.flatMap((extra): NamedPart[] => (extra.kind === "part" && extra.target === node.name ? [{ name: extra.name, content: extra.content, color: extra.color }] : []));
    const built = buildFigure(claudeElementId(node.name), node.figure, parts, claudeElementId);
    // It keeps its shape: resized, it's the same picture bigger or smaller.
    const scale = node.sizeOverride ? Math.min(3, Math.max(0.4, node.sizeOverride.width / built.width)) : 1;
    figures.set(node.name, { ...built, scale });
    return { ...node, figureSize: { width: built.width * scale, height: built.height * scale } };
  });
  return { diagram: { ...diagram, nodes }, figures };
}

/** A figure's panel and everything in it, at its place on the board. */
function makeFigureSkeletons(placed: PlacedNode, figure: BuiltFigure & { scale: number }): ElementSkeleton[] {
  const { node, rect } = placed;
  const { scale } = figure;
  const id = claudeElementId(node.name);
  // A formula on its own needs no box around it.
  const isBare = node.figure?.kind === "maths" && !node.figure.title && !node.color;
  const panel: ElementSkeleton = {
    id,
    type: "rectangle",
    ...rect,
    strokeColor: node.styleOverride?.strokeColor ?? (isBare ? "transparent" : node.color ? toneColors[node.color].strong : boardColors.hairline),
    backgroundColor: node.styleOverride?.backgroundColor ?? (isBare ? "transparent" : node.color ? toneColors[node.color].fill : boardColors.panel),
    fillStyle: "solid",
    strokeWidth: 1,
    roughness: 0,
    roundness: { type: 3, value: 14 },
    groupIds: [`${id}/group`],
    customData: { cognifyFigure: true },
  };
  const contents = figure.elements.map((element): ElementSkeleton => {
    const scaled: ElementSkeleton = { ...element, x: rect.x + element.x * scale, y: rect.y + element.y * scale, groupIds: [`${id}/group`] };
    if (scale === 1) return scaled;
    for (const key of ["width", "height", "fontSize", "strokeWidth"]) if (typeof scaled[key] === "number") scaled[key] = (scaled[key] as number) * scale;
    if (Array.isArray(scaled.points)) scaled.points = (scaled.points as number[][]).map((point) => point.map((value) => value * scale));
    return scaled;
  });
  return [panel, ...contents];
}

// MARK: - Geometry helpers

export function rectsOverlap(first: Rect, second: Rect, margin = 0): boolean {
  return (
    first.x < second.x + second.width + margin &&
    second.x < first.x + first.width + margin &&
    first.y < second.y + second.height + margin &&
    second.y < first.y + first.height + margin
  );
}

function boundsOf(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function center(rect: Rect): { x: number; y: number } {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Whether a straight line passes through a box (or close by). */
function isLineThrough(start: { x: number; y: number }, end: { x: number; y: number }, rect: Rect): boolean {
  const steps = Math.max(2, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 8));
  for (let step = 0; step <= steps; step++) {
    const x = start.x + ((end.x - start.x) * step) / steps;
    const y = start.y + ((end.y - start.y) * step) / steps;
    if (x > rect.x - 4 && x < rect.x + rect.width + 4 && y > rect.y - 4 && y < rect.y + rect.height + 4) return true;
  }
  return false;
}

/** Where the line from the rect's center towards `toward` leaves the rect (or ellipse). */
function borderPoint(rect: Rect, shape: CanvasNodeShape, toward: { x: number; y: number }): { x: number; y: number } {
  const rectCenter = center(rect);
  const deltaX = toward.x - rectCenter.x;
  const deltaY = toward.y - rectCenter.y;
  if (deltaX === 0 && deltaY === 0) return rectCenter;
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  let scale: number;
  if (shape === "ellipse") {
    scale = 1 / Math.sqrt((deltaX * deltaX) / (halfWidth * halfWidth) + (deltaY * deltaY) / (halfHeight * halfHeight));
  } else if (shape === "diamond") {
    scale = 1 / (Math.abs(deltaX) / halfWidth + Math.abs(deltaY) / halfHeight);
  } else {
    scale = Math.min(halfWidth / Math.abs(deltaX || 1e-9), halfHeight / Math.abs(deltaY || 1e-9));
  }
  return { x: rectCenter.x + deltaX * scale, y: rectCenter.y + deltaY * scale };
}

// MARK: - The diagram

export type LaidOutCanvas = {
  skeletons: ElementSkeleton[];
  /** Box of every node, note and item, by element name (for tests and descriptions). */
  boxesByName: Map<string, Rect>;
};

/** Reserved element IDs (Claude's names can't start with "_", so these never collide). */
export const titleElementId = `${claudeElementIdPrefix}_title`;

/**
 * Lays out the whole diagram. `userShapes` are the user's own shapes: Claude's
 * arrows may connect to them, and Claude's nodes keep clear of them.
 */
export function layoutCanvas(requestedDiagram: CanvasDiagram, userShapes: UserShape[] = []): LaidOutCanvas {
  const { diagram: measuredDiagram, figures } = measureFigures(requestedDiagram);
  const diagram: CanvasDiagram = { ...measuredDiagram, layout: effectiveLayout(measuredDiagram) };
  const skeletons: ElementSkeleton[] = [];
  const boxesByName = new Map<string, Rect>();
  const isAnnotationCanvas = diagram.layout === "free";
  const pinnedTopLefts = diagram.pinnedTopLefts ?? {};
  const items = diagram.extras.filter((extra): extra is Extract<CanvasExtra, { kind: "item" }> => extra.kind === "item");
  const groups = diagram.extras.filter((extra): extra is Extract<CanvasExtra, { kind: "group" }> => extra.kind === "group");
  const groupIndexByNodeName = new Map<string, number>();
  groups.forEach((group, groupIndex) => group.members.forEach((member) => groupIndexByNodeName.has(member) || groupIndexByNodeName.set(member, groupIndex)));
  const userShapeRects = new Map(userShapes.map((shape) => [shape.name, { x: shape.x, y: shape.y, width: shape.width, height: shape.height }]));

  // 1. Place the nodes with the canvas's layout. A new part joined to one of
  //    the user's shapes while Claude's earlier drawing stays (see
  //    findDetachedNewParts) is laid out on its own, to go next to that shape.
  const detachedParts = findDetachedNewParts(diagram, new Set(userShapeRects.keys()));
  const detachedNames = new Set(detachedParts.flatMap((part) => [...part]));
  const mainNodes = diagram.nodes.filter((node) => !detachedNames.has(node.name));
  let placedNodes: PlacedNode[];
  let itemRects = new Map<string, Rect>();
  /** A lesson board's pages (nothing for the other layouts). */
  let lesson: LessonPlan | null = null;
  const pagePreset = boardPagePresetNamed(diagram.pagePreset);
  switch (diagram.layout) {
    case "tree":
      placedNodes = layoutTree(mainNodes, diagram.edges, groupIndexByNodeName);
      break;
    case "cycle":
      placedNodes = layoutCycle(mainNodes);
      break;
    case "stack":
      placedNodes = layoutStack(mainNodes, groupIndexByNodeName);
      break;
    case "timeline":
      placedNodes = layoutTimeline(mainNodes);
      break;
    case "sequence":
      placedNodes = layoutSequence(mainNodes);
      break;
    case "compare":
      ({ placedNodes, itemRects } = layoutCompare(mainNodes, items));
      break;
    case "lesson": {
      lesson = layoutLesson(mainNodes, userShapes.filter((shape) => !shape.isAnnotation).map((shape) => userShapeRects.get(shape.name)!), Boolean(diagram.title), pagePreset);
      placedNodes = lesson.placedNodes;
      for (const [name, scale] of lesson.scaleByName) {
        const figure = figures.get(name);
        if (figure) figure.scale *= scale;
      }
      break;
    }
    case "free":
    case "flowchart":
      placedNodes = layoutLayered(mainNodes, diagram.edges, diagram.direction, groupIndexByNodeName);
      break;
  }
  const detachedPlacedParts = detachedParts.map((part) =>
    layoutLayered(diagram.nodes.filter((node) => part.has(node.name)), diagram.edges, diagram.direction, groupIndexByNodeName),
  );
  placedNodes = [...placedNodes, ...detachedPlacedParts.flat()];

  // 2. Nodes the user dragged stay where they put them (a comparison
  //    column's items go with its header).
  const pinnedNodes = placedNodes.filter((placed) => placed.node.pinnedCenter);
  const pinnedItemRects: Rect[] = [];
  // Where the layout would have put them: the rest stays where it was when one is dragged away.
  const pinnedLayoutRects = pinnedNodes.map((placed) => placed.rect);
  for (const placed of pinnedNodes) {
    const pinnedCenter = placed.node.pinnedCenter!;
    const pinnedRect = { ...placed.rect, x: pinnedCenter.x - placed.rect.width / 2, y: pinnedCenter.y - placed.rect.height / 2 };
    for (const item of items) {
      const itemRect = item.column === placed.node.name ? itemRects.get(item.name) : undefined;
      if (!itemRect) continue;
      const movedItemRect = { ...itemRect, x: itemRect.x + pinnedRect.x - placed.rect.x, y: itemRect.y + pinnedRect.y - placed.rect.y };
      itemRects.set(item.name, movedItemRect);
      pinnedItemRects.push(movedItemRect);
    }
    placed.rect = pinnedRect;
  }

  // 3. The rest moves in connected pieces. A piece joined to one of the
  //    user's shapes (or a pinned node) goes next to it: "add the retry path
  //    here" extends their drawing. Every other piece keeps the default spot
  //    under the title. Each piece slides along until it's clear of the
  //    user's shapes (not their annotations) and of the pieces placed before it.
  //    Layouts with a shape of their own (a stack, a comparison, a timeline,
  //    a sequence, a cycle) move as one piece, so they're never torn apart.
  //    A lesson's figures are already in their places on its pages.
  const freeNodes = placedNodes.filter((placed) => !placed.node.pinnedCenter && !lesson?.pageByName.has(placed.node.name));
  const anchorRects = new Map<string, Rect>([...pinnedNodes.map((placed): [string, Rect] => [placed.node.name, placed.rect]), ...userShapeRects]);
  const keepsItsShape = ["stack", "compare", "timeline", "sequence", "cycle"].includes(diagram.layout);
  const pieces = [
    ...splitIntoConnectedPieces(freeNodes.filter((placed) => !detachedNames.has(placed.node.name)), diagram.edges, itemRects, items, keepsItsShape),
    ...detachedParts.flatMap((part) => splitIntoConnectedPieces(freeNodes.filter((placed) => part.has(placed.node.name)), diagram.edges, itemRects, items, true)),
  ];
  const anchoredPieces: Array<{ piece: DiagramPiece; candidateOffsets: Array<{ offsetX: number; offsetY: number }> }> = [];
  const defaultPieces: DiagramPiece[] = [];
  for (const piece of pieces) {
    const candidateOffsets = findAnchorOffsets(diagram, piece.nodes, anchorRects, pinnedNodes);
    if (candidateOffsets.length > 0) anchoredPieces.push({ piece, candidateOffsets });
    else defaultPieces.push(piece);
  }
  const titleSpace = isAnnotationCanvas ? 0 : titleSpaceAbove;
  const defaultBounds = boundsOf([...defaultPieces.flatMap((piece) => piece.rects), ...(defaultPieces.length > 0 ? pinnedLayoutRects : [])]);
  const placedRects: Rect[] = [
    ...pinnedNodes.map((placed) => placed.rect),
    ...pinnedItemRects,
    ...(lesson?.placedNodes.filter((placed) => !placed.node.pinnedCenter).map((placed) => placed.rect) ?? []),
    ...userShapes.filter((shape) => !shape.isAnnotation).map((shape) => userShapeRects.get(shape.name)!),
  ];
  const placePiece = (piece: DiagramPiece, initialOffsetX: number, initialOffsetY: number) => {
    let offsetX = initialOffsetX;
    let offsetY = initialOffsetY;
    const shifted = (rect: Rect) => ({ ...rect, x: rect.x + offsetX, y: rect.y + offsetY });
    for (let attempt = 0; attempt < 60; attempt++) {
      const collides = piece.rects.some((rect) => placedRects.some((obstacle) => rectsOverlap(shifted(rect), obstacle, 30)));
      if (!collides) break;
      if (diagram.direction === "down") offsetY += 60;
      else offsetX += 60;
    }
    for (const placed of piece.nodes) placed.rect = shifted(placed.rect);
    for (const itemName of piece.itemNames) itemRects.set(itemName, shifted(itemRects.get(itemName)!));
    placedRects.push(...piece.nodes.map((placed) => placed.rect), ...piece.itemNames.map((itemName) => itemRects.get(itemName)!));
  };
  // The main drawing first, then what joins the user's shapes: the first
  // spot around the shape that's clear (after it, below, above, before),
  // else sliding on from the first.
  for (const piece of defaultPieces) placePiece(piece, defaultBounds ? -defaultBounds.x : 0, defaultBounds ? -defaultBounds.y + titleSpace : 0);
  for (const { piece, candidateOffsets } of anchoredPieces) {
    const clearOffset = candidateOffsets.find(({ offsetX, offsetY }) =>
      piece.rects.every((rect) => placedRects.every((obstacle) => !rectsOverlap({ ...rect, x: rect.x + offsetX, y: rect.y + offsetY }, obstacle, 30))),
    );
    const offset = clearOffset ?? candidateOffsets[0];
    placePiece(piece, offset.offsetX, offset.offsetY);
  }
  // Items the user dragged stay where they put them.
  for (const [itemName, rect] of itemRects) {
    const pinned = pinnedTopLefts[claudeElementId(itemName)];
    if (pinned) itemRects.set(itemName, { ...rect, x: pinned.x, y: pinned.y });
  }

  // 4. Nodes and comparison items.
  const placedByName = new Map(placedNodes.map((placed) => [placed.node.name, placed]));
  for (const placed of placedNodes) {
    boxesByName.set(placed.node.name, placed.rect);
    const figure = figures.get(placed.node.name);
    const nodeSkeletons = figure ? makeFigureSkeletons(placed, figure) : [makeNodeSkeleton(placed, diagram, lesson?.scaleByName.get(placed.node.name) ?? 1)];
    // The page the view shows while this is being drawn (a dragged figure: the page it was dragged on).
    if (lesson) nodeSkeletons[0].customData = { ...(nodeSkeletons[0].customData as Record<string, unknown> | undefined), cognifyPage: pageAround(pagePreset, placed.rect), cognifyScale: figure?.scale ?? lesson.scaleByName.get(placed.node.name) ?? 1 };
    // Like a hand at a board: the arrow from the box before draws first, then
    // this box comes in at its end (only what's new animates on the page).
    if (!figure && diagram.edges.some((edge) => edge.to === placed.node.name && edge.from !== edge.to && edge.style !== "line")) {
      nodeSkeletons[0].customData = { ...(nodeSkeletons[0].customData as Record<string, unknown> | undefined), cognifyDelay: 0.55 };
    }
    skeletons.push(...nodeSkeletons);
  }
  for (const [itemName, rect] of itemRects) {
    const item = items.find((candidate) => candidate.name === itemName)!;
    boxesByName.set(itemName, rect);
    skeletons.push({
      id: claudeElementId(itemName),
      type: "rectangle",
      ...rect,
      strokeColor: boardColors.hairline,
      backgroundColor: boardColors.panel,
      strokeWidth: 1,
      fillStyle: "solid",
      roughness: 0,
      roundness: { type: 3, value: 14 },
      // The label's color is set: it would otherwise take the box's light outline.
      label: { id: claudeElementId(`${itemName}/label`), text: readableLabel(item.text), fontSize: smallFontSize, fontFamily: boardFontFamily, strokeColor },
      customData: { cognifyOwnerIds: [claudeElementId(item.column)] },
    });
  }

  // 5. Sequence diagrams: lifelines, and messages going down in order. Timelines: the axis.
  if (diagram.layout === "sequence") {
    skeletons.push(...makeSequenceElements(diagram, placedByName));
  } else if (diagram.layout === "timeline") {
    skeletons.push(...makeTimelineAxis(placedNodes));
  }

  // 6. Arrows between nodes (and the user's shapes). In a tree, a node hung
  //    `under=` a parent gets its connecting line even without an arrow.
  const impliedTreeEdges: CanvasEdge[] =
    diagram.layout === "tree"
      ? diagram.nodes
          .filter((node) => node.parent && placedByName.has(node.parent) && !diagram.edges.some((edge) => (edge.from === node.parent && edge.to === node.name) || (edge.to === node.parent && edge.from === node.name)))
          .map((node) => ({ from: node.parent!, to: node.name, style: "line" as const, label: null, name: `${node.parent}>${node.name}` }))
      : [];
  if (diagram.layout !== "sequence") {
    const allEdges = [...diagram.edges, ...impliedTreeEdges];
    const backEdgeNames = diagram.layout === "flowchart" || diagram.layout === "free" ? findBackEdgeNames(diagram.nodes, diagram.edges) : new Set<string>();
    const edgeNames = new Set(allEdges.map(edgeName));
    const boxRects = [
      ...placedNodes.map((placed): [string, Rect] => [placed.node.name, placed.rect]),
      ...[...itemRects].map(([itemName, rect]): [string, Rect] => [itemName, rect]),
      ...userShapes.filter((shape) => !shape.isAnnotation).map((shape): [string, Rect] => [shape.name, userShapeRects.get(shape.name)!]),
    ];
    const usedLanes: UsedLane[] = [];
    for (const edge of allEdges) {
      const fromRect = placedByName.get(edge.from)?.rect ?? userShapeRects.get(edge.from);
      const toRect = placedByName.get(edge.to)?.rect ?? userShapeRects.get(edge.to);
      if (!fromRect || !toRect) continue; // waits for its other end
      const fromShape = placedByName.get(edge.from)?.node.shape ?? "rectangle";
      const toShape = placedByName.get(edge.to)?.node.shape ?? "rectangle";
      // How far the arrow bows off the straight line: a loop back arcs around
      // the diagram (clear of the boxes in between); a pair going both ways
      // (request, response) bows apart.
      let bow = 0;
      if (diagram.layout === "cycle") bow = 0.18;
      else if (backEdgeNames.has(edgeName(edge))) bow = 0.38;
      else if (edgeNames.has(`${edge.to}>${edge.from}`)) bow = 0.12;
      const isSelfLoop = edge.from === edge.to;
      // An arrow past several steps never runs through one: it bends around.
      if (bow === 0 && !isSelfLoop && boxRects.some(([name, rect]) => name !== edge.from && name !== edge.to && isLineThrough(borderPoint(fromRect, fromShape, center(toRect)), borderPoint(toRect, toShape, center(fromRect)), rect))) bow = 0.3;
      const obstacles = bow >= 0.3 || isSelfLoop ? boxRects.filter(([name]) => name !== edge.from && name !== edge.to).map(([, rect]) => rect) : [];
      const arc = diagram.layout === "cycle" && !isSelfLoop ? cycleArc(fromRect, toRect, placedNodes.map((placed) => placed.rect)) : null;
      const arrowSkeleton = makeArrowSkeleton(edge, fromRect, fromShape, toRect, toShape, bow, placedByName.has(edge.from), placedByName.has(edge.to), obstacles, diagram.direction, usedLanes);
      if (arc) Object.assign(arrowSkeleton, { x: arc[0].x, y: arc[0].y, points: arc.map((point) => [point.x - arc[0].x, point.y - arc[0].y]) });
      // Which of Claude's boxes it hangs on: the page drops it with them when the user erases one.
      const ownerIds = [edge.from, edge.to].filter((name) => placedByName.has(name)).map(claudeElementId);
      // A new arrow draws itself out from where it starts, like a pen (the page
      // animates only what's new), and a box it leads to comes in after it.
      arrowSkeleton.customData = { ...(arrowSkeleton.customData as Record<string, unknown> | undefined), cognifyOwnerIds: ownerIds, ...(isSelfLoop || arc ? {} : { cognifyDraws: true }) };
      skeletons.push(arrowSkeleton);
    }
  }

  // 7. Group frames, then highlights, then notes: a note goes to the first
  //    free spot beside its target, clear of boxes, arrows, lines and frames.
  const groupFrameIds = new Set<string>();
  const otherBoxRects = (memberNames: Set<string>) => [
    ...placedNodes.filter((placed) => !memberNames.has(placed.node.name)).map((placed) => placed.rect),
    ...[...itemRects.values()],
  ];
  for (const group of groups) {
    const members = group.members
      .map((member) => ({ member, rect: boxesByName.get(member) ?? userShapeRects.get(member) }))
      .filter((entry): entry is { member: string; rect: Rect } => entry.rect !== undefined);
    const memberBounds = boundsOf(members.map((entry) => entry.rect));
    if (!memberBounds) continue;
    const padding = 22;
    const frame = { x: memberBounds.x - padding, y: memberBounds.y - padding - 22, width: memberBounds.width + 2 * padding, height: memberBounds.height + 2 * padding + 22 };
    const memberNames = new Set(members.map((entry) => entry.member));
    const frameStyle = { strokeColor: boardColors.faint, backgroundColor: "transparent", strokeStyle: "dashed", strokeWidth: 1, roughness: 0, roundness: { type: 3, value: 14 } };
    let titleTopLeft: { x: number; y: number };
    if (!otherBoxRects(memberNames).some((rect) => rectsOverlap(frame, rect))) {
      groupFrameIds.add(claudeElementId(group.name));
      // A frame the user dragged stays where they put it (at the size its members need).
      const pinnedFrame = pinnedTopLefts[claudeElementId(group.name)];
      const placedFrame = pinnedFrame ? { ...frame, x: pinnedFrame.x, y: pinnedFrame.y } : frame;
      skeletons.unshift({ id: claudeElementId(group.name), type: "rectangle", ...placedFrame, ...frameStyle });
      titleTopLeft = { x: placedFrame.x + 12, y: placedFrame.y + 6 };
    } else {
      // Its members are apart, with other boxes between them (different
      // ranks of a flowchart): one frame would take those in too. Each
      // member gets its own dashed outline instead, the title over the first.
      const outlinePadding = 12;
      members.forEach(({ member, rect }) => {
        // Every outline is a part of the group (cognify:<group> is only ever the single frame).
        const outlineId = claudeElementId(`${group.name}/outline-${member}`);
        groupFrameIds.add(outlineId);
        const pinnedOutline = pinnedTopLefts[outlineId];
        skeletons.unshift({
          id: outlineId,
          type: "rectangle",
          x: pinnedOutline?.x ?? rect.x - outlinePadding,
          y: pinnedOutline?.y ?? rect.y - outlinePadding,
          width: rect.width + 2 * outlinePadding,
          height: rect.height + 2 * outlinePadding,
          ...frameStyle,
        });
      });
      const firstRect = [...members].sort((first, second) => first.rect.y - second.rect.y || first.rect.x - second.rect.x)[0].rect;
      titleTopLeft = { x: firstRect.x - outlinePadding + 4, y: firstRect.y - outlinePadding - smallFontSize * 1.6 };
    }
    skeletons.push({
      id: claudeElementId(`${group.name}/title`),
      type: "text",
      ...(pinnedTopLefts[claudeElementId(`${group.name}/title`)] ?? titleTopLeft),
      text: group.title,
      fontSize: smallFontSize,
      fontFamily: boardFontFamily,
      strokeColor: boardColors.mutedText,
    });
  }
  for (const extra of diagram.extras) {
    if (extra.kind !== "highlight") continue;
    const targetRect = boxesByName.get(extra.target) ?? userShapeRects.get(extra.target);
    if (!targetRect) continue;
    const padding = 8;
    const pinned = pinnedTopLefts[claudeElementId(extra.name)];
    skeletons.push({
      id: claudeElementId(extra.name),
      type: "rectangle",
      x: pinned?.x ?? targetRect.x - padding,
      y: pinned?.y ?? targetRect.y - padding,
      width: targetRect.width + padding * 2,
      height: targetRect.height + padding * 2,
      strokeColor: toneColors.orange.strong,
      backgroundColor: "transparent",
      strokeWidth: 3,
      roughness: 0,
      roundness: { type: 3, value: 14 },
      customData: { cognifyOwnerIds: placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [] },
    });
  }

  // 8. Title, above everything (frames included).
  const contentBounds = boundsOf(obstacleRectsFromSkeletons(skeletons, groupFrameIds, true));
  if (!isAnnotationCanvas && diagram.title && contentBounds) {
    const pinned = pinnedTopLefts[titleElementId];
    skeletons.push({
      id: titleElementId,
      type: "text",
      x: pinned?.x ?? (lesson ? 0 : contentBounds.x),
      y: pinned?.y ?? (lesson ? pageTopMargin : contentBounds.y - titleFontSize * 1.9),
      text: diagram.title,
      fontSize: titleFontSize,
      fontFamily: boardFontFamily,
      strokeColor,
    });
  }

  const occupiedRects = [...obstacleRectsFromSkeletons(skeletons, groupFrameIds, false), ...userShapeRects.values()];
  for (const extra of diagram.extras) {
    if (extra.kind === "note") {
      const targetRect = boxesByName.get(extra.target) ?? userShapeRects.get(extra.target);
      if (!targetRect) continue;
      const noteSize = noteSizeFor(extra.text);
      const pinned = pinnedTopLefts[claudeElementId(extra.name)];
      const noteRect = pinned ? { x: pinned.x, y: pinned.y, ...noteSize } : findFreeSpotBeside(targetRect, noteSize, occupiedRects, diagram.direction, lesson ? pageAround(pagePreset, targetRect) : null);
      occupiedRects.push(noteRect);
      boxesByName.set(extra.name, noteRect);
      skeletons.push({
        id: claudeElementId(extra.name),
        type: "rectangle",
        ...noteRect,
        strokeColor: extra.styleOverride?.strokeColor ?? "transparent",
        backgroundColor: extra.styleOverride?.backgroundColor ?? toneColors.orange.fill,
        fillStyle: "solid",
        strokeWidth: 1,
        roughness: 0,
        roundness: { type: 3, value: 14 },
        label: { id: claudeElementId(`${extra.name}/label`), text: balancedLines(readableLabel(extra.text), smallFontSize, noteMaximumTextWidth), fontSize: smallFontSize, fontFamily: boardFontFamily, strokeColor },
        customData: { cognifyOwnerIds: placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [] },
      });
      const fromPoint = borderPoint(noteRect, "rectangle", center(targetRect));
      const toPoint = borderPoint(targetRect, placedByName.get(extra.target)?.node.shape ?? "rectangle", center(noteRect));
      skeletons.push({
        id: claudeElementId(`${extra.name}/pointer`),
        type: "arrow",
        x: fromPoint.x,
        y: fromPoint.y,
        points: [[0, 0], [toPoint.x - fromPoint.x, toPoint.y - fromPoint.y]],
        strokeColor: extra.styleOverride?.strokeColor ?? toneColors.orange.strong,
        strokeWidth: 1.5,
        endArrowhead: null,
        roughness: 0,
        // Unbound, so the page moves its ends itself: the start with the note, the end with its target.
        customData: {
          cognifyOwnerIds: [claudeElementId(extra.name), ...(placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [])],
          cognifyEnds: { start: claudeElementId(extra.name), ...(placedByName.has(extra.target) ? { end: claudeElementId(extra.target) } : {}) },
        },
      });
    } else if (extra.kind === "mark") {
      skeletons.push(...makeMarkSkeletons(extra, diagram.markScale ?? 1, pinnedTopLefts));
    }
  }
  return { skeletons, boxesByName };
}

type DiagramPiece = { nodes: PlacedNode[]; itemNames: string[]; rects: Rect[] };

/**
 * New nodes joined to one of the user's shapes, when they also connect to
 * Claude's drawing from an earlier message: "add a retry path from my box
 * to the client". The earlier drawing stays where it is (moving it would
 * leave the user's own arrows and references behind); only the new part,
 * laid out on its own, goes next to the user's shape. A part that's all
 * new is laid out on its own too, so it never shifts the main drawing's ranks.
 * Flowcharts only: the other layouts have a fixed shape.
 */
function findDetachedNewParts(diagram: CanvasDiagram, userShapeNames: Set<string>): Array<Set<string>> {
  if (diagram.layout !== "flowchart" && diagram.layout !== "free") return [];
  const nodeByName = new Map(diagram.nodes.map((node) => [node.name, node]));
  const neighbours = new Map<string, string[]>();
  for (const edge of diagram.edges) {
    if (!nodeByName.has(edge.from) || !nodeByName.has(edge.to) || edge.from === edge.to) continue;
    neighbours.set(edge.from, [...(neighbours.get(edge.from) ?? []), edge.to]);
    neighbours.set(edge.to, [...(neighbours.get(edge.to) ?? []), edge.from]);
  }
  const collect = (start: string, canEnter: (name: string) => boolean): Set<string> => {
    const found = new Set<string>([start]);
    const pending = [start];
    while (pending.length > 0) {
      for (const neighbour of neighbours.get(pending.pop()!) ?? []) {
        if (found.has(neighbour) || !canEnter(neighbour)) continue;
        found.add(neighbour);
        pending.push(neighbour);
      }
    }
    return found;
  };
  const parts: Array<Set<string>> = [];
  const taken = new Set<string>();
  for (const edge of diagram.edges) {
    const userEnd = userShapeNames.has(edge.from) ? edge.from : userShapeNames.has(edge.to) ? edge.to : null;
    if (!userEnd) continue;
    const claudeEnd = userEnd === edge.from ? edge.to : edge.from;
    if (!nodeByName.has(claudeEnd) || taken.has(claudeEnd)) continue;
    const edgeGeneration = edge.generation ?? 0;
    const isNew = (name: string) => {
      const node = nodeByName.get(name)!;
      return (node.generation ?? 0) >= edgeGeneration && !node.pinnedCenter;
    };
    if (!isNew(claudeEnd)) continue;
    // Laid out on its own even when it's all new, so it never takes a rank in the main drawing.
    const newPart = collect(claudeEnd, isNew);
    newPart.forEach((name) => taken.add(name));
    parts.push(newPart);
  }
  return parts;
}

/**
 * The free nodes, split into pieces joined by arrows (a comparison's items
 * go with their column). With `asOnePiece`, they all move together.
 */
function splitIntoConnectedPieces(
  freeNodes: PlacedNode[],
  edges: CanvasEdge[],
  itemRects: Map<string, Rect>,
  items: Extract<CanvasExtra, { kind: "item" }>[],
  asOnePiece = false,
): DiagramPiece[] {
  if (freeNodes.length === 0) return [];
  const parentOf = new Map(freeNodes.map((placed) => [placed.node.name, placed.node.name]));
  const findRoot = (name: string): string => {
    let current = name;
    while (parentOf.get(current) !== current) current = parentOf.get(current)!;
    return current;
  };
  if (asOnePiece) {
    for (const placed of freeNodes) parentOf.set(findRoot(placed.node.name), findRoot(freeNodes[0].node.name));
  }
  for (const edge of edges) {
    if (parentOf.has(edge.from) && parentOf.has(edge.to) && findRoot(edge.from) !== findRoot(edge.to)) parentOf.set(findRoot(edge.from), findRoot(edge.to));
  }
  // Nodes with no arrows at all stay with the main body (they're the diagram's steps still to be joined).
  const connectedNames = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  const mainRoot = freeNodes.find((placed) => connectedNames.has(placed.node.name)) ?? freeNodes[0];
  const piecesByRoot = new Map<string, DiagramPiece>();
  for (const placed of freeNodes) {
    const root = connectedNames.has(placed.node.name) || !mainRoot ? findRoot(placed.node.name) : findRoot(mainRoot.node.name);
    if (!piecesByRoot.has(root)) piecesByRoot.set(root, { nodes: [], itemNames: [], rects: [] });
    piecesByRoot.get(root)!.nodes.push(placed);
  }
  for (const piece of piecesByRoot.values()) {
    const nodeNames = new Set(piece.nodes.map((placed) => placed.node.name));
    piece.itemNames = items.filter((item) => nodeNames.has(item.column) && itemRects.has(item.name)).map((item) => item.name);
    piece.rects = [...piece.nodes.map((placed) => placed.rect), ...piece.itemNames.map((itemName) => itemRects.get(itemName)!)];
  }
  return [...piecesByRoot.values()];
}

/**
 * When a piece's node is connected to one of the user's shapes (or a node
 * the user dragged), the piece goes so that node sits next to it: "add the
 * retry path here" extends their drawing. Returns the spots to try, in
 * order (after the shape in the layout direction, below or right of it,
 * above or left, before it); none when the piece isn't joined to anything.
 * Not for an arrow newer than the node it reaches (the user's box was
 * connected to Claude's existing drawing: that stays put), nor a dragged
 * node the piece is older than (dragging one box doesn't pull the rest along).
 */
function findAnchorOffsets(diagram: CanvasDiagram, pieceNodes: PlacedNode[], fixedRects: Map<string, Rect>, pinnedNodes: PlacedNode[]): Array<{ offsetX: number; offsetY: number }> {
  const pieceByName = new Map(pieceNodes.map((placed) => [placed.node.name, placed]));
  const pinnedByName = new Map(pinnedNodes.map((placed) => [placed.node.name, placed.node]));
  for (const edge of diagram.edges) {
    const [fixedName, freeName, freeIsAfter] = fixedRects.has(edge.from) && pieceByName.has(edge.to)
      ? [edge.from, edge.to, true]
      : fixedRects.has(edge.to) && pieceByName.has(edge.from)
        ? [edge.to, edge.from, false]
        : [null, null, false];
    if (!fixedName || !freeName) continue;
    const freeNode = pieceByName.get(freeName)!.node;
    if ((freeNode.generation ?? 0) < (edge.generation ?? 0)) continue;
    const pinnedNode = pinnedByName.get(fixedName);
    if (pinnedNode && (pinnedNode.pinnedGeneration === undefined || (freeNode.generation ?? 0) <= pinnedNode.pinnedGeneration)) continue;
    const fixedRect = fixedRects.get(fixedName)!;
    const freeRect = pieceByName.get(freeName)!.rect;
    const centeredX = fixedRect.x + (fixedRect.width - freeRect.width) / 2;
    const centeredY = fixedRect.y + (fixedRect.height - freeRect.height) / 2;
    const rightOf = fixedRect.x + fixedRect.width + rankGap;
    const leftOf = fixedRect.x - rankGap - freeRect.width;
    const below = fixedRect.y + fixedRect.height + rankGap;
    const above = fixedRect.y - rankGap - freeRect.height;
    const spots =
      diagram.direction === "right"
        ? [
            { x: freeIsAfter ? rightOf : leftOf, y: centeredY },
            { x: centeredX, y: below },
            { x: centeredX, y: above },
            { x: freeIsAfter ? leftOf : rightOf, y: centeredY },
          ]
        : [
            { x: centeredX, y: freeIsAfter ? below : above },
            { x: rightOf, y: centeredY },
            { x: leftOf, y: centeredY },
            { x: centeredX, y: freeIsAfter ? above : below },
          ];
    return spots.map((spot) => ({ offsetX: spot.x - freeRect.x, offsetY: spot.y - freeRect.y }));
  }
  return [];
}

/**
 * What a note must keep clear of, from the skeletons drawn so far: boxes as
 * boxes, a group frame as its four edges (a note can sit inside it), arrows
 * and lines as a string of small squares along them, text as its estimated box.
 * With `asWhole`, frames count as whole boxes (for the title's position).
 */
function obstacleRectsFromSkeletons(skeletons: ElementSkeleton[], groupFrameIds: Set<string>, asWhole: boolean): Rect[] {
  const rects: Rect[] = [];
  for (const skeleton of skeletons) {
    // What's inside a figure is behind its panel, which counts.
    if ((skeleton.customData as { cognifyPartOf?: string } | undefined)?.cognifyPartOf) continue;
    const x = Number(skeleton.x);
    const y = Number(skeleton.y);
    if (skeleton.type === "arrow" || skeleton.type === "line") {
      const points = (skeleton.points as number[][] | undefined) ?? [];
      for (let index = 1; index < points.length; index++) {
        const [startX, startY] = points[index - 1];
        const [endX, endY] = points[index];
        const length = Math.hypot(endX - startX, endY - startY);
        for (let travelled = 0; travelled <= length; travelled += 18) {
          const fraction = length === 0 ? 0 : travelled / length;
          rects.push({ x: x + startX + (endX - startX) * fraction - 8, y: y + startY + (endY - startY) * fraction - 8, width: 16, height: 16 });
        }
      }
    } else if (skeleton.type === "text") {
      const textSize = estimateTextSize(String(skeleton.text ?? ""), Number(skeleton.fontSize ?? smallFontSize), 10_000);
      rects.push({ x, y, width: textSize.width, height: textSize.height });
    } else if (skeleton.width !== undefined && skeleton.height !== undefined) {
      const width = Number(skeleton.width);
      const height = Number(skeleton.height);
      if (groupFrameIds.has(skeleton.id) && !asWhole) {
        const edge = 10;
        rects.push({ x, y, width, height: edge }, { x, y: y + height - edge, width, height: edge }, { x, y, width: edge, height }, { x: x + width - edge, y, width: edge, height });
      } else {
        rects.push({ x, y, width, height });
      }
    }
  }
  return rects;
}

/** A spot for a note next to its target: below, above, right, left (in that order for a left-to-right flow), then further out. */
function findFreeSpotBeside(targetRect: Rect, size: { width: number; height: number }, occupiedRects: Rect[], direction: CanvasDirection, page: Rect | null = null): Rect {
  const gap = 34;
  const candidates = (distance: number): Rect[] => {
    const right = { x: targetRect.x + targetRect.width + distance, y: targetRect.y + (targetRect.height - size.height) / 2, ...size };
    const below = { x: targetRect.x + (targetRect.width - size.width) / 2, y: targetRect.y + targetRect.height + distance, ...size };
    const left = { x: targetRect.x - distance - size.width, y: targetRect.y + (targetRect.height - size.height) / 2, ...size };
    const above = { x: targetRect.x + (targetRect.width - size.width) / 2, y: targetRect.y - distance - size.height, ...size };
    // In a left-to-right flow the next node is to the right, so try below first.
    return direction === "right" ? [below, above, right, left] : [right, left, below, above];
  };
  // On a lesson's page: right beside it, else the nearest clear spot on the page.
  if (page) {
    const isClear = (rect: Rect) =>
      rect.x >= page.x && rect.y >= page.y && rect.x + rect.width <= page.x + page.width && rect.y + rect.height <= page.y + page.height && !occupiedRects.some((other) => rectsOverlap(rect, other, 8));
    const beside = [gap, gap / 2].flatMap(candidates).find(isClear);
    if (beside) return beside;
    const target = center(targetRect);
    let nearest: { rect: Rect; distance: number } | null = null;
    for (let y = page.y + 8; y + size.height <= page.y + page.height; y += 16) {
      for (let x = page.x; x + size.width <= page.x + page.width; x += 16) {
        const rect = { x, y, ...size };
        const gapX = Math.max(targetRect.x - x - size.width, x - targetRect.x - targetRect.width, 0);
        const gapY = Math.max(targetRect.y - y - size.height, y - targetRect.y - targetRect.height, 0);
        // Beside it counts most; then level with its middle.
        const distance = Math.hypot(gapX, gapY) + 0.1 * Math.hypot(x + size.width / 2 - target.x, y + size.height / 2 - target.y);
        if ((!nearest || distance < nearest.distance) && isClear(rect)) nearest = { rect, distance };
      }
    }
    if (nearest) return nearest.rect;
  }
  for (let distance = gap; distance < gap + 800; distance += 30) {
    const freeSpot = candidates(distance).find((candidate) => !occupiedRects.some((rect) => rectsOverlap(candidate, rect, 10)));
    if (freeSpot) return freeSpot;
  }
  return candidates(gap + 830)[0];
}

/**
 * The colour a box gets when Claude names none: the steps of a cycle, the
 * events of a timeline, the columns of a comparison each their own, a tree's
 * branches each theirs. A flowchart stays plain, so the colour Claude does
 * give one box means something; once any box has one, the rest stay plain.
 */
function colorByPlace(node: CanvasNode, diagram: CanvasDiagram): CanvasColorName | null {
  if (diagram.nodes.some((candidate) => candidate.color)) return null;
  const tones = toneOrder.slice(0, 5);
  const ordered = [...diagram.nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  if (["compare", "cycle", "timeline", "stack", "sequence"].includes(diagram.layout)) return tones[ordered.indexOf(node) % tones.length];
  if (diagram.layout !== "tree") return null;
  const parentOf = (candidate: CanvasNode) =>
    ordered.find((other) => other !== candidate && (other.name === candidate.parent || (!candidate.parent && diagram.edges.some((edge) => edge.from === other.name && edge.to === candidate.name))));
  // Up to the branch just under the root; the root itself comes first.
  let branch = node;
  for (let step = 0; step < ordered.length; step++) {
    const parent = parentOf(branch);
    if (!parent) return tones[0];
    if (!parentOf(parent)) return tones[1 + (ordered.filter((other) => parentOf(other) === parent).indexOf(branch) % (tones.length - 1))];
    branch = parent;
  }
  return null;
}

/** Around the circle a cycle's boxes sit on, from the edge of one to the edge of the next; null when the user moved one off it. */
function cycleArc(fromRect: Rect, toRect: Rect, boxes: Rect[]): { x: number; y: number }[] | null {
  const centers = boxes.map(center);
  const middle = { x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length, y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length };
  const [from, to] = [center(fromRect), center(toRect)];
  const radius = Math.hypot(from.x - middle.x, from.y - middle.y);
  if (boxes.length < 3 || centers.some((point) => Math.abs(Math.hypot(point.x - middle.x, point.y - middle.y) - radius) > 2)) return null;
  const start = Math.atan2(from.y - middle.y, from.x - middle.x);
  let sweep = Math.atan2(to.y - middle.y, to.x - middle.x) - start;
  while (sweep <= -Math.PI) sweep += 2 * Math.PI;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  const points = Array.from({ length: 121 }, (_, index) => ({ x: middle.x + radius * Math.cos(start + (sweep * index) / 120), y: middle.y + radius * Math.sin(start + (sweep * index) / 120) }));
  const gap = 5;
  const isIn = (point: { x: number; y: number }, rect: Rect) => point.x > rect.x - gap && point.x < rect.x + rect.width + gap && point.y > rect.y - gap && point.y < rect.y + rect.height + gap;
  const visible = points.filter((point) => !isIn(point, fromRect) && !isIn(point, toRect));
  return visible.length >= 8 ? Array.from({ length: 5 }, (_, index) => visible[Math.round((index * (visible.length - 1)) / 4)]) : null;
}

function makeNodeSkeleton(placed: PlacedNode, diagram: CanvasDiagram, scale = 1): ElementSkeleton {
  const { node, rect } = placed;
  const color = node.color ?? colorByPlace(node, diagram);
  const tone = color ? toneColors[color] : null;
  return {
    id: claudeElementId(node.name),
    type: node.shape,
    ...rect,
    strokeColor: node.styleOverride?.strokeColor ?? (tone ? tone.strong : boardColors.faint),
    backgroundColor: node.styleOverride?.backgroundColor ?? (tone ? tone.fill : boardColors.card),
    fillStyle: "solid",
    strokeWidth: 1.5,
    roughness: 0,
    ...(node.shape === "rectangle" ? { roundness: { type: 3, value: 14 } } : { roundness: { type: 2 } }),
    label: { id: claudeElementId(`${node.name}/label`), text: wrappedNodeLabel(node), fontSize: nodeFontSize * scale, fontFamily: boardFontFamily, strokeColor },
  };
}

/**
 * An arrow from one box's border to another's. `bow` (a fraction of its
 * length) curves it through a point off the straight line: a loop back
 * arcs around the boxes between, and a pair going both ways bows apart.
 */
function makeArrowSkeleton(
  edge: CanvasEdge,
  fromRect: Rect,
  fromShape: CanvasNodeShape,
  toRect: Rect,
  toShape: CanvasNodeShape,
  bow: number,
  bindsStart: boolean,
  bindsEnd: boolean,
  obstacles: Rect[] = [],
  direction: CanvasDirection = "right",
  usedLanes: UsedLane[] = [],
): ElementSkeleton {
  const name = edgeName(edge);
  const arrowheads = edge.style === "both" ? { startArrowhead: "triangle", endArrowhead: "triangle" } : edge.style === "arrow" ? { endArrowhead: "triangle" } : {};
  const label = edge.label ? { label: { id: claudeElementId(`${name}/label`), text: readableLabel(edge.label), fontSize: smallFontSize, fontFamily: boardFontFamily, strokeColor } } : {};
  if (edge.from === edge.to) {
    // A loop on one box ("retry"): out of one side and back in, on the
    // first side with room (away from the flow first), its label outside.
    const loopReach = 58;
    const sides: Array<"top" | "bottom" | "right" | "left"> = direction === "down" ? ["right", "left", "top", "bottom"] : ["top", "bottom", "right", "left"];
    const roomFor = (side: "top" | "bottom" | "right" | "left"): Rect =>
      side === "top"
        ? { x: fromRect.x, y: fromRect.y - loopReach - 30, width: fromRect.width, height: loopReach + 30 }
        : side === "bottom"
          ? { x: fromRect.x, y: fromRect.y + fromRect.height, width: fromRect.width, height: loopReach + 30 }
          : side === "right"
            ? { x: fromRect.x + fromRect.width, y: fromRect.y, width: loopReach + 60, height: fromRect.height }
            : { x: fromRect.x - loopReach - 60, y: fromRect.y, width: loopReach + 60, height: fromRect.height };
    const side = sides.find((candidate) => !obstacles.some((obstacle) => rectsOverlap(roomFor(candidate), obstacle, 4))) ?? sides[0];
    const isHorizontalSide = side === "top" || side === "bottom";
    const spanStart = isHorizontalSide ? fromRect.x + fromRect.width * 0.3 : fromRect.y + fromRect.height * 0.25;
    const span = (isHorizontalSide ? fromRect.width : fromRect.height) * (isHorizontalSide ? 0.4 : 0.5);
    const outward = side === "top" || side === "left" ? -loopReach : loopReach;
    const origin =
      side === "top" ? { x: spanStart, y: fromRect.y - 2 }
        : side === "bottom" ? { x: spanStart, y: fromRect.y + fromRect.height + 2 }
          : side === "right" ? { x: fromRect.x + fromRect.width + 2, y: spanStart }
            : { x: fromRect.x - 2, y: spanStart };
    return {
      id: claudeElementId(name),
      type: edge.style === "line" ? "line" : "arrow",
      ...origin,
      points: isHorizontalSide ? [[0, 0], [span / 2, outward], [span, 0]] : [[0, 0], [outward, span / 2], [0, span]],
      strokeColor: edge.styleOverride?.strokeColor ?? connectorColor,
      strokeWidth: 2,
      roughness: 0,
      roundness: { type: 2 },
      ...arrowheads,
      ...label,
      // Unbound: the page moves it with its box.
      customData: { cognifyEnds: { start: claudeElementId(edge.from), end: claudeElementId(edge.to) } },
    };
  }
  let start = borderPoint(fromRect, fromShape, center(toRect));
  let end = borderPoint(toRect, toShape, center(fromRect));
  let points: number[][] = [[0, 0]];
  let isCurve = bow !== 0;
  const lane = bow >= 0.3 ? routeAroundBoxes(fromRect, toRect, obstacles, direction, usedLanes, edge.label) : null;
  if (lane && lane.crossings === 0) {
    // Out of the side, along the boxes and back in: clear of the arrows between them.
    usedLanes.push(lane.used);
    const route = withRoundCorners(lane.route);
    start = route[0];
    end = route[route.length - 1];
    points = route.slice(0, -1).map((point) => [point.x - start.x, point.y - start.y]);
    isCurve = false;
  } else if (bow !== 0) {
    const arc = chooseArcMiddle(start, end, bow, obstacles);
    if (arc.crossings > 0 && lane) {
      // No single bow clears the boxes in between: go around all of them.
      const { route } = lane;
      start = route[0];
      end = route[route.length - 1];
      points = route.slice(0, -1).map((point) => [point.x - start.x, point.y - start.y]);
    } else {
      points.push([arc.middle.x - start.x, arc.middle.y - start.y]);
    }
  }
  points.push([end.x - start.x, end.y - start.y]);
  return {
    id: claudeElementId(name),
    type: edge.style === "line" ? "line" : "arrow",
    x: start.x,
    y: start.y,
    points,
    strokeColor: edge.styleOverride?.strokeColor ?? connectorColor,
    strokeWidth: 2,
    roughness: 0,
    ...(isCurve ? { roundness: { type: 2 } } : {}),
    ...arrowheads,
    ...(bindsStart ? { start: { id: claudeElementId(edge.from) } } : {}),
    ...(bindsEnd ? { end: { id: claudeElementId(edge.to) } } : {}),
    ...label,
  };
}

/**
 * The point a curved arrow passes through. On the arrow's left by default
 * (a loop back in a left-to-right flow arcs above); for a loop back, the
 * first of both sides and growing bows whose curve clears every box in
 * between, or else the one that crosses the fewest.
 */
function chooseArcMiddle(start: { x: number; y: number }, end: { x: number; y: number }, bow: number, obstacles: Rect[]): { middle: { x: number; y: number }; crossings: number } {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const baseDistance = Math.max(bow >= 0.3 ? 70 : 24, length * bow);
  const perpendicularX = (end.y - start.y) / length;
  const perpendicularY = -(end.x - start.x) / length;
  const middleAt = (distance: number, side: number) => ({
    x: (start.x + end.x) / 2 + perpendicularX * distance * side,
    y: (start.y + end.y) / 2 + perpendicularY * distance * side,
  });
  if (obstacles.length === 0) return { middle: middleAt(baseDistance, 1), crossings: 0 };
  // Excalidraw draws a smooth curve through the three points; a quadratic
  // through the same middle point is close enough to test against boxes.
  const crossings = (middle: { x: number; y: number }) => {
    const controlX = 2 * middle.x - (start.x + end.x) / 2;
    const controlY = 2 * middle.y - (start.y + end.y) / 2;
    let count = 0;
    for (const obstacle of obstacles) {
      const inflated = { x: obstacle.x - 10, y: obstacle.y - 10, width: obstacle.width + 20, height: obstacle.height + 20 };
      for (let step = 0.06; step <= 0.94; step += 0.04) {
        const remaining = 1 - step;
        const pointX = remaining * remaining * start.x + 2 * remaining * step * controlX + step * step * end.x;
        const pointY = remaining * remaining * start.y + 2 * remaining * step * controlY + step * step * end.y;
        if (pointX > inflated.x && pointX < inflated.x + inflated.width && pointY > inflated.y && pointY < inflated.y + inflated.height) {
          count += 1;
          break;
        }
      }
    }
    return count;
  };
  let bestMiddle = middleAt(baseDistance, 1);
  let fewestCrossings = Number.POSITIVE_INFINITY;
  for (const factor of [1, 1.5, 2.1, 2.9, 4]) {
    for (const side of [1, -1]) {
      const middle = middleAt(baseDistance * factor, side);
      const count = crossings(middle);
      if (count === 0) return { middle, crossings: 0 };
      if (count < fewestCrossings) {
        fewestCrossings = count;
        bestMiddle = middle;
      }
    }
  }
  return { middle: bestMiddle, crossings: fewestCrossings };
}

/** A lane an arrow already runs along: its side of the flow, and the stretch it covers. */
type UsedLane = { isAbove: boolean; start: number; end: number };

/** A route's square corners, rounded: straight stretches with a short arc at each turn. */
function withRoundCorners(route: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const rounded = [route[0]];
  for (let index = 1; index < route.length - 1; index++) {
    const [before, corner, after] = [route[index - 1], route[index], route[index + 1]];
    const lengthIn = Math.hypot(corner.x - before.x, corner.y - before.y);
    const lengthOut = Math.hypot(after.x - corner.x, after.y - corner.y);
    const radius = Math.min(18, lengthIn / 2, lengthOut / 2);
    const from = { x: corner.x + ((before.x - corner.x) * radius) / (lengthIn || 1), y: corner.y + ((before.y - corner.y) * radius) / (lengthIn || 1) };
    const to = { x: corner.x + ((after.x - corner.x) * radius) / (lengthOut || 1), y: corner.y + ((after.y - corner.y) * radius) / (lengthOut || 1) };
    for (const along of [0, 0.25, 0.5, 0.75, 1]) {
      const rest = 1 - along;
      rounded.push({ x: rest * rest * from.x + 2 * rest * along * corner.x + along * along * to.x, y: rest * rest * from.y + 2 * rest * along * corner.y + along * along * to.y });
    }
  }
  return [...rounded, route[route.length - 1]];
}

/**
 * A loop back, or an arrow past several steps: out of the source's side,
 * along a lane past every box between the two, and back into the target. Left
 * to right the lane runs above (or below) the boxes; top to bottom, beside
 * them. The side with fewer boxes in the way wins, then the shorter way
 * round. Arrows that share a side each get a lane of their own.
 */
function routeAroundBoxes(fromRect: Rect, toRect: Rect, obstacles: Rect[], direction: CanvasDirection, usedLanes: UsedLane[] = [], label: string | null = null): { route: Array<{ x: number; y: number }>; crossings: number; used: UsedLane } {
  // Past a group's frame (22), and far enough for the arrow's own label to clear it.
  const labelSize = label ? estimateTextSize(readableLabel(label), smallFontSize, 10_000) : { width: 0, height: 0 };
  const laneGap = 40 + (direction === "right" ? labelSize.height : labelSize.width) / 2;
  const stretch = direction === "right" ? { start: Math.min(fromRect.x, toRect.x), end: Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width) } : { start: Math.min(fromRect.y, toRect.y), end: Math.max(fromRect.y + fromRect.height, toRect.y + toRect.height) };
  const sharing = (isAbove: boolean) => usedLanes.filter((used) => used.isAbove === isAbove && used.start < stretch.end && used.end > stretch.start).length;
  const spanned = (rect: Rect) =>
    direction === "right"
      ? rect.x + rect.width > Math.min(fromRect.x, toRect.x) && rect.x < Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width)
      : rect.y + rect.height > Math.min(fromRect.y, toRect.y) && rect.y < Math.max(fromRect.y + fromRect.height, toRect.y + toRect.height);
  const between = [fromRect, toRect, ...obstacles.filter(spanned)];
  const candidates =
    direction === "right"
      ? [
          { lane: Math.min(...between.map((rect) => rect.y)) - laneGap, isAbove: true },
          { lane: Math.max(...between.map((rect) => rect.y + rect.height)) + laneGap, isAbove: false },
        ]
      : [
          { lane: Math.max(...between.map((rect) => rect.x + rect.width)) + laneGap, isAbove: false },
          { lane: Math.min(...between.map((rect) => rect.x)) - laneGap, isAbove: true },
        ];
  const routeFor = ({ lane: nearestLane, isAbove }: { lane: number; isAbove: boolean }) => {
    const others = sharing(isAbove);
    const lane = nearestLane + (isAbove ? -1 : 1) * 30 * others;
    // Ends a little apart too, so two arrowheads never land on one spot.
    const nudge = 14 * others;
    if (direction === "right") {
      const startPoint = { x: fromRect.x + fromRect.width / 2 - Math.min(nudge, fromRect.width / 3), y: isAbove ? fromRect.y : fromRect.y + fromRect.height };
      const endPoint = { x: toRect.x + toRect.width / 2 + Math.min(nudge, toRect.width / 3), y: isAbove ? toRect.y : toRect.y + toRect.height };
      return [startPoint, { x: startPoint.x, y: lane }, { x: endPoint.x, y: lane }, endPoint];
    }
    const startPoint = { x: isAbove ? fromRect.x : fromRect.x + fromRect.width, y: fromRect.y + fromRect.height / 2 - Math.min(nudge, fromRect.height / 3) };
    const endPoint = { x: isAbove ? toRect.x : toRect.x + toRect.width, y: toRect.y + toRect.height / 2 + Math.min(nudge, toRect.height / 3) };
    return [startPoint, { x: lane, y: startPoint.y }, { x: lane, y: endPoint.y }, endPoint];
  };
  const crossingsOf = (route: Array<{ x: number; y: number }>) =>
    obstacles.filter((obstacle) =>
      route.slice(1).some((point, index) => {
        const previous = route[index];
        for (let step = 0; step <= 1; step += 0.05) {
          const x = previous.x + (point.x - previous.x) * step;
          const y = previous.y + (point.y - previous.y) * step;
          if (x > obstacle.x && x < obstacle.x + obstacle.width && y > obstacle.y && y < obstacle.y + obstacle.height) return true;
        }
        return false;
      }),
    ).length;
  const lengthOf = (route: Array<{ x: number; y: number }>) => route.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - route[index].x, point.y - route[index].y), 0);
  const routes = candidates.map((candidate) => {
    const route = routeFor(candidate);
    return { route, crossings: crossingsOf(route), length: lengthOf(route), used: { isAbove: candidate.isAbove, ...stretch } };
  });
  return routes.reduce((best, route) => (route.crossings < best.crossings || (route.crossings === best.crossings && route.length < best.length - 1) ? route : best), routes[0]);
}

/** Lifelines under each party, and one horizontal message per arrow, going down in the order written. */
function makeSequenceElements(diagram: CanvasDiagram, placedByName: Map<string, PlacedNode>): ElementSkeleton[] {
  const skeletons: ElementSkeleton[] = [];
  const messages = diagram.edges.filter((edge) => placedByName.has(edge.from) && placedByName.has(edge.to));
  const headerBottom = Math.max(0, ...[...placedByName.values()].map((placed) => placed.rect.y + placed.rect.height));
  const messageSpacing = 64;
  const lifelineBottom = headerBottom + 50 + Math.max(1, messages.length) * messageSpacing;
  for (const placed of placedByName.values()) {
    const lifelineX = placed.rect.x + placed.rect.width / 2;
    skeletons.push({
      id: claudeElementId(`${placed.node.name}/lifeline`),
      type: "line",
      x: lifelineX,
      y: placed.rect.y + placed.rect.height,
      points: [[0, 0], [0, lifelineBottom - (placed.rect.y + placed.rect.height)]],
      strokeColor: boardColors.faint,
      strokeStyle: "dashed",
      roughness: 0,
    });
  }
  // Each message needs its own element: the store names repeats a>b~2, and
  // any repeat that still shares a name (written straight to the layout) gets one here.
  const usedNames = new Set<string>();
  messages.forEach((edge, index) => {
    let name = edgeName(edge);
    for (let occurrence = 2; usedNames.has(name); occurrence++) name = `${edgeName(edge)}~${occurrence}`;
    usedNames.add(name);
    const fromX = center(placedByName.get(edge.from)!.rect).x;
    const toX = center(placedByName.get(edge.to)!.rect).x;
    const y = headerBottom + 50 + index * messageSpacing;
    const isSelfMessage = edge.from === edge.to;
    skeletons.push({
      id: claudeElementId(name),
      type: "arrow",
      x: fromX,
      y,
      points: isSelfMessage ? [[0, 0], [60, 0], [60, 28], [4, 28]] : [[0, 0], [toX - fromX, 0]],
      strokeColor: edge.styleOverride?.strokeColor ?? connectorColor,
      strokeWidth: 2,
      roughness: 0,
      endArrowhead: edge.style === "line" ? null : "triangle",
      ...(edge.style === "both" ? { startArrowhead: "triangle" } : {}),
      ...(edge.label ? { label: { id: claudeElementId(`${name}/label`), text: readableLabel(edge.label), fontSize: smallFontSize, fontFamily: boardFontFamily, strokeColor } } : {}),
    });
  });
  return skeletons;
}

function makeTimelineAxis(placedNodes: PlacedNode[]): ElementSkeleton[] {
  if (placedNodes.length === 0) return [];
  // Events alternate above (even) and below (odd) the axis; the axis runs between the rows.
  const aboveNodes = placedNodes.filter((_, index) => index % 2 === 0);
  const belowNodes = placedNodes.filter((_, index) => index % 2 === 1);
  const aboveBottom = Math.max(...aboveNodes.map((placed) => placed.rect.y + placed.rect.height));
  const axisY = belowNodes.length > 0 ? (aboveBottom + Math.min(...belowNodes.map((placed) => placed.rect.y))) / 2 : aboveBottom + 60;
  const centers = placedNodes.map((placed) => center(placed.rect).x);
  const minX = Math.min(...centers) - 80;
  const maxX = Math.max(...centers) + 80;
  const skeletons: ElementSkeleton[] = [
    { id: claudeElementId("_timeline/axis"), type: "arrow", x: minX, y: axisY, points: [[0, 0], [maxX - minX, 0]], strokeColor: connectorColor, strokeWidth: 2, roughness: 0, endArrowhead: "triangle" },
  ];
  for (const placed of placedNodes) {
    const isAboveAxis = placed.rect.y + placed.rect.height <= axisY;
    const tickStartY = isAboveAxis ? placed.rect.y + placed.rect.height : axisY;
    const tickEndY = isAboveAxis ? axisY : placed.rect.y;
    skeletons.push({
      id: claudeElementId(`${placed.node.name}/tick`),
      type: "line",
      x: center(placed.rect).x,
      y: tickStartY,
      points: [[0, 0], [0, tickEndY - tickStartY]],
      strokeColor: boardColors.faint,
      roughness: 0,
    });
  }
  return skeletons;
}

/** Marks over a screenshot or the live screen, sized by `scale`, labels kept inside the mark's bounds. */
function makeMarkSkeletons(mark: Extract<CanvasExtra, { kind: "mark" }>, scale: number, pinnedTopLefts: Record<string, { x: number; y: number }> = {}): ElementSkeleton[] {
  const id = claudeElementId(mark.name);
  /** The user dragged it: it stays where they put it. */
  const keepPinned = (skeleton: ElementSkeleton) => {
    const pinned = pinnedTopLefts[skeleton.id];
    if (pinned) {
      skeleton.x = pinned.x;
      skeleton.y = pinned.y;
    }
    return skeleton;
  };
  const fontSize = Math.round(nodeFontSize * scale);
  const strokeWidth = Math.max(2, Math.round(4 * scale * 10) / 10);
  const bounds = mark.bounds ?? null;
  const labelBox = (text: string, anchorX: number, anchorY: number): ElementSkeleton => {
    const textSize = estimateTextSize(text, fontSize, 260 * scale);
    const width = Math.ceil(textSize.width + 24 * scale);
    const height = Math.ceil(textSize.height + 14 * scale);
    return {
      id: `${id}/label`,
      type: "rectangle",
      x: anchorX,
      y: anchorY,
      width,
      height,
      strokeColor: annotationColor,
      backgroundColor: "#ffffff",
      fillStyle: "solid",
      strokeWidth: Math.max(2, strokeWidth / 2),
      roughness: 0,
      roundness: { type: 3, value: 14 },
      label: { id: `${id}/label-text`, text, fontSize, fontFamily: boardFontFamily, strokeColor: annotationColor },
    };
  };
  /** Moves a label back inside the mark's image or display. */
  const keepInside = (label: ElementSkeleton) => {
    if (!bounds) return label;
    const width = Number(label.width);
    const height = Number(label.height);
    label.x = Math.min(Math.max(Number(label.x), bounds.x + 4), bounds.x + bounds.width - width - 4);
    label.y = Math.min(Math.max(Number(label.y), bounds.y + 4), bounds.y + bounds.height - height - 4);
    return label;
  };
  const [first, second, third, fourth] = mark.values;
  switch (mark.shape) {
    case "circle":
    case "box": {
      const rect = { x: Math.min(first, third), y: Math.min(second, fourth), width: Math.abs(third - first), height: Math.abs(fourth - second) };
      const padding = (mark.shape === "circle" ? 14 : 6) * scale;
      const outline: ElementSkeleton = {
        id,
        type: mark.shape === "circle" ? "ellipse" : "rectangle",
        x: rect.x - padding,
        y: rect.y - padding,
        width: rect.width + 2 * padding,
        height: rect.height + 2 * padding,
        strokeColor: annotationColor,
        backgroundColor: "transparent",
        strokeWidth,
        roughness: 0,
      };
      if (!mark.label) return [keepPinned(outline)];
      const label = labelBox(mark.label, rect.x - padding, rect.y - padding);
      // Just above the outline; else just below it; else beside it (right,
      // then left); inside its top edge only when nothing else fits. (Inside
      // would cover what's circled, e.g. a button under the menu bar.)
      const labelWidth = Number(label.width);
      const labelHeight = Number(label.height);
      const area = bounds ?? { x: Number.NEGATIVE_INFINITY, y: 0, width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY };
      const fits = (x: number, y: number) => x >= area.x && y >= area.y && x + labelWidth <= area.x + area.width && y + labelHeight <= area.y + area.height;
      const outlineRight = rect.x + rect.width + padding;
      const outlineBottom = rect.y + rect.height + padding;
      const spots = [
        { x: rect.x - padding, y: rect.y - padding - labelHeight - 8 * scale },
        { x: rect.x - padding, y: outlineBottom + 8 * scale },
        { x: outlineRight + 8 * scale, y: rect.y - padding },
        { x: rect.x - padding - labelWidth - 8 * scale, y: rect.y - padding },
      ];
      const spot = spots.find((candidate) => fits(candidate.x, candidate.y)) ?? { x: rect.x - padding, y: rect.y + 4 * scale };
      label.x = spot.x;
      label.y = spot.y;
      return [keepPinned(outline), keepPinned(keepInside(label))];
    }
    case "arrow-to": {
      // The label sits up and to the left of the spot (or wherever there's room), the arrow runs from it to the spot.
      const labelSkeleton = labelBox(mark.label ?? "Here", first - 190 * scale, second - 120 * scale);
      const minimumX = bounds?.x ?? 0;
      const minimumY = bounds?.y ?? 0;
      if (Number(labelSkeleton.x) < minimumX) labelSkeleton.x = first + 70 * scale;
      if (Number(labelSkeleton.y) < minimumY) labelSkeleton.y = second + 70 * scale;
      keepPinned(keepInside(labelSkeleton));
      const labelRect = { x: Number(labelSkeleton.x), y: Number(labelSkeleton.y), width: Number(labelSkeleton.width), height: Number(labelSkeleton.height) };
      const fromPoint = borderPoint(labelRect, "rectangle", { x: first, y: second });
      return [
        labelSkeleton,
        {
          id,
          type: "arrow",
          x: fromPoint.x,
          y: fromPoint.y,
          points: [[0, 0], [first - fromPoint.x, second - fromPoint.y]],
          strokeColor: annotationColor,
          strokeWidth,
          roughness: 0,
          endArrowhead: "triangle",
          // Its start follows the label box when the user drags it.
          customData: { cognifyEnds: { start: `${id}/label` } },
        },
      ];
    }
    case "label":
      return [keepPinned(keepInside({ ...labelBox(mark.label ?? "", first, second), id }))];
    case "line":
      return [{ id, type: "line", x: first, y: second, points: [[0, 0], [third - first, fourth - second]], strokeColor: annotationColor, strokeWidth, roughness: 0 }];
  }
}
