// The maths Claude writes in a figure ("x^2 - 4x + 3", "y = sin(x)/x",
// "x^2 + y^2 = 25", "r = 1 + cos(theta)") → numbers to draw.
//
// Parsed with mathjs, but only numbers, a few names and a list of functions
// get through: a marker can plot a curve and nothing else. Anything that
// can't be read is null, and the figure says so instead of drawing it wrong.

import { parse, type MathNode } from "mathjs";

export type Range = { minimum: number; maximum: number };
export type PlanePoint = { x: number; y: number };

export type PlottedRelation =
  /** y = f(x) */
  | { kind: "function"; evaluate: (x: number) => number; latex: string }
  /** x = c */
  | { kind: "vertical"; x: number; latex: string }
  /** f(x, y) = 0: circles, ellipses, hyperbolas, anything written with both letters. */
  | { kind: "implicit"; evaluate: (x: number, y: number) => number; latex: string }
  /** r = f(θ) */
  | { kind: "polar"; evaluate: (theta: number) => number; latex: string };

const functionNames = new Set(["sin", "cos", "tan", "sec", "csc", "cot", "asin", "acos", "atan", "sinh", "cosh", "tanh", "log", "log10", "log2", "exp", "sqrt", "cbrt", "abs", "floor", "ceil", "sign"]);
const constantNames = new Set(["pi", "e"]);

/** LaTeX and everyday notation → what mathjs reads. */
export function plainExpression(written: string): string {
  let text = written.trim().replace(/^\$+|\$+$/g, "");
  text = text
    .replace(/[−–]/g, "-")
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/π/g, "pi")
    .replace(/θ/g, "theta")
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([a-z0-9]+)/gi, "sqrt($1)")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/\\left|\\right|\\,|\\;|\\!/g, "")
    .replace(/\\cdot|\\times/g, "*")
    .replace(/\\(pi|theta|sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|exp|ln|log)\b/g, " $1 ")
    .replace(/\\(arcsin|arccos|arctan)\b/g, (_, name: string) => ` a${name.slice(3)} `);
  // Innermost first, so nested fractions and roots come out whole.
  for (let pass = 0; pass < 8; pass++) {
    const before = text;
    text = text
      .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))")
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt($1)")
      .replace(/\^\s*\{([^{}]*)\}/g, "^($1)");
    if (text === before) break;
  }
  return text
    .replace(/\bln\b/g, "log")
    .replace(/\barc(sin|cos|tan)\b/g, "a$1")
    // sin^2(x), sin² x → (sin(x))^2
    .replace(/\b(sin|cos|tan|sec|csc|cot)\s*\^\s*(\d+)\s*\(([^()]*)\)/g, "($1($3))^$2")
    .replace(/\b(sin|cos|tan|sec|csc|cot)\s*\^\s*(\d+)\s*([a-z])\b/g, "($1($3))^$2")
    // sin x, sin 2x → sin(x), sin(2x)
    .replace(/\b(sin|cos|tan|sec|csc|cot|log|exp|sqrt)\s+(\d*(?:pi|theta|[a-z]))\b(?!\s*\()/g, "$1($2)")
    .replace(/\s+/g, " ")
    .trim();
}

/** A safe, compiled expression in the named variables; null when it isn't one. */
function compileExpression(text: string, variables: readonly string[]): { evaluate: (values: Record<string, number>) => number; node: MathNode; uses: Set<string> } | null {
  // One expression: no lists, strings, blocks or assignments.
  if (text.length === 0 || text.length > 240 || /[;:,[\]{}'"=]/.test(text)) return null;
  let node: MathNode;
  try {
    node = parse(text);
  } catch {
    return null;
  }
  const uses = new Set<string>();
  let isSafe = true;
  node.traverse((visited, _path, parent) => {
    switch (visited.type) {
      case "ConstantNode":
        if (typeof (visited as unknown as { value: unknown }).value !== "number") isSafe = false;
        break;
      case "SymbolNode": {
        const name = (visited as unknown as { name: string }).name;
        if (parent?.type === "FunctionNode" && (parent as unknown as { fn: unknown }).fn === visited) {
          if (!functionNames.has(name)) isSafe = false;
        } else if (variables.includes(name)) uses.add(name);
        else if (!constantNames.has(name)) isSafe = false;
        break;
      }
      case "OperatorNode":
        if (!["+", "-", "*", "/", "^"].includes((visited as unknown as { op: string }).op)) isSafe = false;
        break;
      case "ParenthesisNode":
      case "FunctionNode":
        break;
      default:
        isSafe = false;
    }
  });
  if (!isSafe) return null;
  const compiled = node.compile();
  return {
    node,
    uses,
    evaluate: (values) => {
      try {
        const value: unknown = compiled.evaluate({ ...values });
        // sqrt(-1) is a complex number to mathjs; on a real graph there's no point there.
        return typeof value === "number" ? value : Number.NaN;
      } catch {
        return Number.NaN;
      }
    },
  };
}

/** A number as Claude writes one: "3", "-1.5", "pi/2", "\frac{1}{2}", "sqrt(2)". */
export function parseNumber(written: string): number | null {
  const value = compileExpression(plainExpression(written), [])?.evaluate({});
  return value !== undefined && Number.isFinite(value) ? value : null;
}

/** "-1..5", "-1 to 5", "0..2pi" */
export function parseRange(written: string): Range | null {
  const parts = written.split(/\.\.|\bto\b/i);
  if (parts.length !== 2) return null;
  const minimum = parseNumber(parts[0]);
  const maximum = parseNumber(parts[1]);
  return minimum !== null && maximum !== null && maximum > minimum ? { minimum, maximum } : null;
}

/** "2, -1" or "(2, -1)" */
export function parsePoint(written: string): PlanePoint | null {
  const trimmed = written.trim().replace(/^\((.*)\)$/s, "$1");
  // The comma outside any brackets splits the two.
  let depth = 0;
  for (let index = 0; index < trimmed.length; index++) {
    if (trimmed[index] === "(") depth += 1;
    else if (trimmed[index] === ")") depth -= 1;
    else if (trimmed[index] === "," && depth === 0) {
      const x = parseNumber(trimmed.slice(0, index));
      const y = parseNumber(trimmed.slice(index + 1));
      return x !== null && y !== null ? { x, y } : null;
    }
  }
  return null;
}

/** "0,0 4,0 4,3", "(0,0) (4,0) (4,3)" */
export function parsePoints(written: string): PlanePoint[] | null {
  const pieces = written.includes("(") ? written.match(/\((?:[^()]|\([^()]*\))*\)/g) : written.trim().split(/\s*;\s*|\s*>\s*|\s+(?=-?[\d.])/);
  const points = (pieces ?? []).map(parsePoint);
  return points.length > 0 && points.every((point): point is PlanePoint => point !== null) ? points : null;
}

function latexOf(node: MathNode): string {
  return node
    .toTex({ parenthesis: "auto", implicit: "hide" })
    .replace(/~/g, "")
    .replace(/\\cdot\s*/g, "\\,")
    .replace(/\\mathrm\{([a-z])\}/g, "$1")
    .replace(/\{\s*([a-z0-9])\}/gi, "{$1}")
    .trim();
}

/** What Claude asked to plot, or null when it isn't something that can be drawn. */
export function parseRelation(written: string): PlottedRelation | null {
  const text = plainExpression(written);
  const sides = text.split("=").map((side) => side.trim());
  if (sides.length > 2 || sides.some((side) => side.length === 0)) return null;
  const isNamedFunction = (side: string) => /^(?:y|[a-z]'*\s*\(\s*x\s*\))$/i.test(side);
  const functionOf = (body: string, prefix: string): PlottedRelation | null => {
    const compiled = compileExpression(body, ["x"]);
    return compiled ? { kind: "function", evaluate: (x) => compiled.evaluate({ x }), latex: `${prefix}${latexOf(compiled.node)}` } : null;
  };
  if (sides.length === 1) return functionOf(sides[0], "y = ") ?? null;
  const [left, right] = sides;
  if (isNamedFunction(left)) {
    const asFunction = functionOf(right, `${left} = `);
    if (asFunction) return asFunction;
  }
  if (/^r$/i.test(left)) {
    const compiled = compileExpression(right, ["theta"]);
    return compiled ? { kind: "polar", evaluate: (theta) => compiled.evaluate({ theta }), latex: `r = ${latexOf(compiled.node)}` } : null;
  }
  if (/^x$/i.test(left)) {
    const value = parseNumber(right);
    if (value !== null) return { kind: "vertical", x: value, latex: `x = ${latexOf(parse(right))}` };
  }
  const leftSide = compileExpression(left, ["x", "y"]);
  const rightSide = compileExpression(right, ["x", "y"]);
  if (!leftSide || !rightSide || (leftSide.uses.size === 0 && rightSide.uses.size === 0)) return null;
  return {
    kind: "implicit",
    evaluate: (x, y) => leftSide.evaluate({ x, y }) - rightSide.evaluate({ x, y }),
    latex: `${latexOf(leftSide.node)} = ${latexOf(rightSide.node)}`,
  };
}

// MARK: - Sampling

/**
 * y = f(x) as the pieces that can be drawn: split where the function jumps
 * or isn't defined (1/x at 0, tan x), and cut exactly at the window's edge.
 */
export function sampleFunction(evaluate: (x: number) => number, xRange: Range, yRange: Range, sampleCount = 360): PlanePoint[][] {
  const height = yRange.maximum - yRange.minimum;
  const step = (xRange.maximum - xRange.minimum) / sampleCount;
  const isInside = (y: number) => y >= yRange.minimum && y <= yRange.maximum;
  const pieces: PlanePoint[][] = [];
  let piece: PlanePoint[] = [];
  const finishPiece = () => {
    if (piece.length > 1) pieces.push(piece);
    piece = [];
  };
  let previous: PlanePoint | null = null;
  for (let index = 0; index <= sampleCount; index++) {
    const x = index === sampleCount ? xRange.maximum : xRange.minimum + index * step;
    const y = evaluate(x);
    const current = Number.isFinite(y) ? { x, y } : null;
    if (previous && current && isJump(evaluate, previous, current, height)) {
      finishPiece();
      previous = null;
    }
    if (current && isInside(current.y)) {
      if (previous && !isInside(previous.y)) piece.push(edgeCrossing(previous, current, yRange));
      else if (!previous && index > 0 && !Number.isFinite(evaluate(x - step))) {
        // The curve starts between two samples (√x at 0): find where.
        const start = domainEdge(evaluate, x - step, x);
        if (start && isInside(start.y) && x - start.x > step * 0.01 && Math.abs(start.y - current.y) < height * 0.2) piece.push(start);
      }
      piece.push(current);
    } else {
      if (previous && current && isInside(previous.y)) piece.push(edgeCrossing(previous, current, yRange));
      finishPiece();
    }
    previous = current;
  }
  finishPiece();
  return pieces.map((points) => simplifyPolyline(points, (xRange.maximum - xRange.minimum) / 2400, height / 2400));
}

/** A break, not a steep climb: halving the gap doesn't halve the difference. */
function isJump(evaluate: (x: number) => number, first: PlanePoint, second: PlanePoint, height: number): boolean {
  if (Math.abs(second.y - first.y) < height * 0.03) return false;
  let left = first;
  let right = second;
  for (let round = 0; round < 14; round++) {
    const x = (left.x + right.x) / 2;
    const y = evaluate(x);
    if (!Number.isFinite(y)) return true;
    const middle = { x, y };
    if (Math.abs(middle.y - left.y) > Math.abs(right.y - middle.y)) right = middle;
    else left = middle;
  }
  return Math.abs(right.y - left.y) > Math.abs(second.y - first.y) * 0.3;
}

function edgeCrossing(first: PlanePoint, second: PlanePoint, yRange: Range): PlanePoint {
  const outside = first.y < yRange.minimum || first.y > yRange.maximum ? first : second;
  const edge = outside.y > yRange.maximum ? yRange.maximum : yRange.minimum;
  const fraction = (edge - first.y) / (second.y - first.y || 1);
  return { x: first.x + (second.x - first.x) * fraction, y: edge };
}

function domainEdge(evaluate: (x: number) => number, undefinedX: number, definedX: number): PlanePoint | null {
  let outside = undefinedX;
  let inside = definedX;
  for (let round = 0; round < 24; round++) {
    const middle = (outside + inside) / 2;
    if (Number.isFinite(evaluate(middle))) inside = middle;
    else outside = middle;
  }
  const y = evaluate(inside);
  return Number.isFinite(y) ? { x: inside, y } : null;
}

export function samplePolar(evaluate: (theta: number) => number, xRange: Range, yRange: Range): PlanePoint[][] {
  const points: (PlanePoint | null)[] = [];
  for (let index = 0; index <= 720; index++) {
    const theta = (index / 720) * 2 * Math.PI;
    const radius = evaluate(theta);
    const point = { x: radius * Math.cos(theta), y: radius * Math.sin(theta) };
    const isDrawn = Number.isFinite(radius) && point.x >= xRange.minimum && point.x <= xRange.maximum && point.y >= yRange.minimum && point.y <= yRange.maximum;
    points.push(isDrawn ? point : null);
  }
  const pieces: PlanePoint[][] = [[]];
  for (const point of points) {
    if (point) pieces[pieces.length - 1].push(point);
    else if (pieces[pieces.length - 1].length > 0) pieces.push([]);
  }
  return pieces.filter((piece) => piece.length > 1).map((piece) => simplifyPolyline(piece, (xRange.maximum - xRange.minimum) / 900, (yRange.maximum - yRange.minimum) / 900));
}

/** f(x, y) = 0 traced on a grid (marching squares), its segments joined into curves. */
export function traceImplicit(evaluate: (x: number, y: number) => number, xRange: Range, yRange: Range, cells = 110): PlanePoint[][] {
  const stepX = (xRange.maximum - xRange.minimum) / cells;
  const stepY = (yRange.maximum - yRange.minimum) / cells;
  // Nudged off round numbers, so a curve through grid corners isn't missed.
  const xAt = (column: number) => xRange.minimum + (column + 0.0137) * stepX;
  const yAt = (row: number) => yRange.minimum + (row + 0.0171) * stepY;
  const values = Array.from({ length: cells + 1 }, (_, row) => Array.from({ length: cells + 1 }, (_, column) => evaluate(xAt(column), yAt(row))));
  /** Crossings by grid edge, so neighbouring cells share the same point. */
  const pointByEdge = new Map<string, PlanePoint>();
  const neighbours = new Map<string, string[]>();
  const crossing = (firstRow: number, firstColumn: number, secondRow: number, secondColumn: number): string | null => {
    const first = values[firstRow][firstColumn];
    const second = values[secondRow][secondColumn];
    if (!Number.isFinite(first) || !Number.isFinite(second) || first > 0 === second > 0) return null;
    const key = `${firstRow},${firstColumn},${secondRow},${secondColumn}`;
    if (!pointByEdge.has(key)) {
      const fraction = first / (first - second);
      pointByEdge.set(key, { x: xAt(firstColumn + (secondColumn - firstColumn) * fraction), y: yAt(firstRow + (secondRow - firstRow) * fraction) });
    }
    return key;
  };
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const edges = [
        crossing(row, column, row, column + 1),
        crossing(row, column + 1, row + 1, column + 1),
        crossing(row + 1, column, row + 1, column + 1),
        crossing(row, column, row + 1, column),
      ].filter((edge): edge is string => edge !== null);
      for (let index = 0; index + 1 < edges.length; index += 2) {
        neighbours.set(edges[index], [...(neighbours.get(edges[index]) ?? []), edges[index + 1]]);
        neighbours.set(edges[index + 1], [...(neighbours.get(edges[index + 1]) ?? []), edges[index]]);
      }
    }
  }
  const visited = new Set<string>();
  const pieces: PlanePoint[][] = [];
  const walk = (start: string) => {
    const path: string[] = [];
    let current: string | undefined = start;
    while (current && !visited.has(current)) {
      visited.add(current);
      path.push(current);
      current = (neighbours.get(current) ?? []).find((next) => !visited.has(next));
    }
    const isLoop = path.length > 2 && (neighbours.get(path[path.length - 1]) ?? []).includes(start);
    const points = path.map((key) => pointByEdge.get(key)!);
    if (isLoop) points.push(points[0]);
    if (points.length > 1) pieces.push(points);
  };
  // Open curves from their ends first, then the closed ones.
  for (const [key, linked] of neighbours) if (linked.length === 1) walk(key);
  for (const key of neighbours.keys()) if (!visited.has(key)) walk(key);
  return pieces.map((piece) => simplifyPolyline(piece, stepX / 12, stepY / 12));
}

/** Fewer points, the same curve: a point goes when it's within a tolerance of the line between its neighbours (Douglas–Peucker). */
export function simplifyPolyline(points: PlanePoint[], toleranceX: number, toleranceY: number): PlanePoint[] {
  if (points.length < 3) return points;
  const isKept = new Uint8Array(points.length);
  isKept[0] = isKept[points.length - 1] = 1;
  const pending: [number, number][] = [[0, points.length - 1]];
  // A closed curve has no line between its ends: split it at its far side first.
  if (points[0].x === points[points.length - 1].x && points[0].y === points[points.length - 1].y) {
    const half = Math.floor(points.length / 2);
    isKept[half] = 1;
    pending.splice(0, 1, [0, half], [half, points.length - 1]);
  }
  while (pending.length > 0) {
    const [start, end] = pending.pop()!;
    let farthest = 0;
    let farthestIndex = -1;
    const deltaX = (points[end].x - points[start].x) / toleranceX;
    const deltaY = (points[end].y - points[start].y) / toleranceY;
    const length = Math.hypot(deltaX, deltaY) || 1;
    for (let index = start + 1; index < end; index++) {
      const offsetX = (points[index].x - points[start].x) / toleranceX;
      const offsetY = (points[index].y - points[start].y) / toleranceY;
      const distance = Math.abs(offsetX * deltaY - offsetY * deltaX) / length;
      if (distance > farthest) {
        farthest = distance;
        farthestIndex = index;
      }
    }
    if (farthest > 1 && farthestIndex > 0) {
      isKept[farthestIndex] = 1;
      pending.push([start, farthestIndex], [farthestIndex, end]);
    }
  }
  return points.filter((_, index) => isKept[index] === 1);
}

/** A y window that shows the curve's shape without letting 1/x or e^x flatten everything else. */
export function suggestedYRange(evaluators: readonly ((x: number) => number)[], xRange: Range, include: readonly number[] = []): Range {
  const values: number[] = [];
  for (const evaluate of evaluators) {
    for (let index = 0; index <= 200; index++) {
      const y = evaluate(xRange.minimum + ((xRange.maximum - xRange.minimum) * index) / 200);
      if (Number.isFinite(y)) values.push(y);
    }
  }
  values.sort((first, second) => first - second);
  const quantile = (fraction: number) => values[Math.round(fraction * (values.length - 1))];
  let minimum = values.length > 0 ? quantile(0) : -1;
  let maximum = values.length > 0 ? quantile(1) : 1;
  if (values.length > 0) {
    // Only when the ends run away (an asymptote) are they cut.
    const middle = Math.max(quantile(0.9) - quantile(0.1), 1e-6);
    if (maximum - quantile(0.9) > 3 * middle) maximum = quantile(0.9) + middle;
    if (quantile(0.1) - minimum > 3 * middle) minimum = quantile(0.1) - middle;
  }
  minimum = Math.min(minimum, ...include, 0);
  maximum = Math.max(maximum, ...include, 0);
  if (maximum - minimum < 1e-6) return { minimum: minimum - 1, maximum: maximum + 1 };
  const padding = (maximum - minimum) * 0.1;
  return { minimum: minimum - padding, maximum: maximum + padding };
}

/** Round steps (1, 2 or 5 × 10ⁿ), about `wanted` of them. */
export function niceStep(range: Range, wanted: number): number {
  const rough = (range.maximum - range.minimum) / wanted;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const leading = rough / magnitude;
  return (leading < 1.5 ? 1 : leading < 3.5 ? 2 : leading < 7.5 ? 5 : 10) * magnitude;
}

export function ticksIn(range: Range, step: number): number[] {
  const ticks: number[] = [];
  for (let index = Math.ceil(range.minimum / step - 1e-9); index * step <= range.maximum + step * 1e-9; index++) ticks.push(index * step);
  return ticks;
}

/** "0.3", "−2", "1200": as short as it's exact, with a real minus sign. */
export function formatNumber(value: number, digits = 4): string {
  const rounded = Number(value.toFixed(digits));
  return String(rounded === 0 ? 0 : rounded).replace("-", "−");
}
