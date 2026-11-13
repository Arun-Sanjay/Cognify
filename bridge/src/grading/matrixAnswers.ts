// Matrices and vectors in answers, and the linear algebra used to check them (mathjs).
//
// A matrix is pmatrix/bmatrix/vmatrix/array; a vector may also be a tuple "(1, 2, 3)", a
// column pmatrix, or "2\hat{i} + 3\hat{j} - \hat{k}". Entries may hold variables
// ("\begin{pmatrix} x & 1 \\ 2 & x \end{pmatrix}"); such a check is repeated at sample values.

import { det, eigs, multiply } from "mathjs";
import { unitVectorSymbols } from "./latexNotation.js";
import { numericValue, readLatex, substitute, type Expression, type MathJsonExpression, boxMathJson } from "./mathEngine.js";

export type SymbolicMatrix = Expression[][];
export type NumericMatrix = number[][];

export type MatrixReading = { ok: true; rows: SymbolicMatrix } | { ok: false; error: string };

/** Reads a matrix (or a vector, as a column) from LaTeX. */
export function readMatrix(latex: string): MatrixReading {
  const parsed = readLatex(latex);
  if (!parsed.ok) return parsed;
  return matrixFromExpression(parsed.expression);
}

export function matrixFromExpression(expression: Expression): MatrixReading {
  let json: MathJsonExpression = expression.json;
  if (Array.isArray(json) && json[0] === "Determinant") {
    return { ok: false, error: "is a determinant |…| (vmatrix), not a matrix; use pmatrix or bmatrix" };
  }
  const scaled = scalarTimesMatrix(json);
  if (scaled) return scaled;
  if (Array.isArray(json) && json[0] === "Matrix") json = json[1] as MathJsonExpression;
  if (Array.isArray(json) && json[0] === "List" && (json.slice(1) as MathJsonExpression[]).every((row) => Array.isArray(row) && row[0] === "List")) {
    const rows = (json.slice(1) as MathJsonExpression[][]).map((row) => row.slice(1).map((entry) => boxMathJson(entry)));
    const width = rows[0]?.length ?? 0;
    if (width === 0 || rows.some((row) => row.length !== width)) return { ok: false, error: "has rows of different lengths" };
    return { ok: true, rows };
  }
  const vector = vectorComponents(expression);
  if (vector) return { ok: true, rows: vector.map((component) => [component]) };
  return { ok: false, error: "isn't a matrix: write \\begin{pmatrix} … \\end{pmatrix}" };
}

// \frac{1}{5}\begin{pmatrix}…\end{pmatrix}, 2\begin{pmatrix}…\end{pmatrix}, −\begin{pmatrix}…\end{pmatrix}:
// a scalar times one matrix, read as the matrix with every entry multiplied out.
function scalarTimesMatrix(json: MathJsonExpression): MatrixReading | undefined {
  const isMatrix = (node: MathJsonExpression) => Array.isArray(node) && node[0] === "Matrix";
  let scalars: MathJsonExpression[];
  let matrix: MathJsonExpression;
  if (Array.isArray(json) && json[0] === "Negate" && isMatrix(json[1] as MathJsonExpression)) {
    scalars = [-1];
    matrix = json[1] as MathJsonExpression;
  } else if (Array.isArray(json) && json[0] === "Multiply") {
    const factors = json.slice(1) as MathJsonExpression[];
    const matrices = factors.filter(isMatrix);
    if (matrices.length !== 1) return undefined;
    scalars = factors.filter((factor) => !isMatrix(factor));
    if (scalars.some((factor) => JSON.stringify(factor).includes('"Matrix"'))) return undefined;
    matrix = matrices[0];
  } else return undefined;
  const inner = matrixFromExpression(boxMathJson(matrix));
  if (!inner.ok) return inner;
  return { ok: true, rows: inner.rows.map((row) => row.map((entry) => boxMathJson(["Multiply", ...scalars, entry.json] as MathJsonExpression))) };
}

// (1, 2, 3), [1, 2, 3], or a combination of \hat{i}, \hat{j}, \hat{k}.
function vectorComponents(expression: Expression): Expression[] | undefined {
  const json = expression.json;
  if (Array.isArray(json) && (json[0] === "Tuple" || json[0] === "List" || json[0] === "AngleBracket")) {
    return (json.slice(1) as MathJsonExpression[]).map((entry) => boxMathJson(entry));
  }
  const names = Object.values(unitVectorSymbols);
  const used = expression.unknowns.filter((name) => (names as readonly string[]).includes(name));
  if (used.length === 0) return undefined;
  const dimension = used.includes("khat") ? 3 : 2;
  const components: Expression[] = [];
  for (let axis = 0; axis < dimension; axis += 1) {
    const replacements: Record<string, number> = {};
    names.forEach((name, index) => (replacements[name] = index === axis ? 1 : 0));
    components.push(substitute(expression, replacements));
  }
  // Only a linear combination of the unit vectors is a vector: at i = j = k = 0 it must vanish.
  const atZero = numericValue(substitute(expression, { ihat: 0, jhat: 0, khat: 0 }));
  if (!atZero || Math.abs(atZero.re) > 1e-12 || Math.abs(atZero.im) > 1e-12) return undefined;
  return components;
}

/** All free variables used in the entries of some matrices. */
export function matrixVariables(matrices: readonly SymbolicMatrix[]): string[] {
  const names = new Set<string>();
  for (const matrix of matrices) for (const row of matrix) for (const entry of row) for (const name of entry.unknowns) names.add(name);
  return [...names].sort();
}

/** The matrix's entries as numbers at `values` of its variables, or undefined if an entry isn't a real number. */
export function evaluateMatrix(matrix: SymbolicMatrix, values: Readonly<Record<string, number>>): NumericMatrix | undefined {
  const rows: NumericMatrix = [];
  for (const row of matrix) {
    const numericRow: number[] = [];
    for (const entry of row) {
      const value = numericValue(Object.keys(values).length > 0 ? substitute(entry, values) : entry);
      if (!value || Math.abs(value.im) > 1e-12 * Math.max(1, Math.abs(value.re))) return undefined;
      numericRow.push(value.re);
    }
    rows.push(numericRow);
  }
  return rows;
}

export function isSquare(matrix: NumericMatrix): boolean {
  return matrix.length > 0 && matrix.every((row) => row.length === matrix.length);
}

export function dimensions(matrix: NumericMatrix | SymbolicMatrix): string {
  return `${matrix.length}×${matrix[0]?.length ?? 0}`;
}

export function determinant(matrix: NumericMatrix): number {
  return det(matrix) as number;
}

export function matrixProduct(first: NumericMatrix, second: NumericMatrix): NumericMatrix | undefined {
  if ((first[0]?.length ?? 0) !== second.length) return undefined;
  return multiply(first, second) as NumericMatrix;
}

export function transpose(matrix: NumericMatrix): NumericMatrix {
  return matrix[0].map((_, column) => matrix.map((row) => row[column]));
}

export function identity(size: number): NumericMatrix {
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => (row === column ? 1 : 0)));
}

/** The adjugate (transpose of the cofactor matrix); defined for singular matrices too. */
export function adjugate(matrix: NumericMatrix): NumericMatrix {
  const size = matrix.length;
  if (size === 1) return [[1]];
  const cofactors = matrix.map((row, rowIndex) =>
    row.map((_, columnIndex) => {
      const minor = matrix.filter((_, r) => r !== rowIndex).map((minorRow) => minorRow.filter((_, c) => c !== columnIndex));
      return ((rowIndex + columnIndex) % 2 === 0 ? 1 : -1) * determinant(minor);
    }),
  );
  return transpose(cofactors);
}

/** Rank by Gaussian elimination with partial pivoting (mathjs has no rank). */
export function rank(matrix: NumericMatrix): number {
  const rows = matrix.map((row) => [...row]);
  const scale = Math.max(1, ...rows.flat().map(Math.abs));
  const tolerance = 1e-9 * scale;
  let rankFound = 0;
  const columnCount = rows[0]?.length ?? 0;
  for (let column = 0; column < columnCount && rankFound < rows.length; column += 1) {
    let pivot = rankFound;
    for (let row = rankFound + 1; row < rows.length; row += 1) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) <= tolerance) continue;
    [rows[rankFound], rows[pivot]] = [rows[pivot], rows[rankFound]];
    for (let row = rankFound + 1; row < rows.length; row += 1) {
      const factor = rows[row][column] / rows[rankFound][column];
      for (let entry = column; entry < columnCount; entry += 1) rows[row][entry] -= factor * rows[rankFound][entry];
    }
    rankFound += 1;
  }
  return rankFound;
}

/** Eigenvalues (real or complex) by mathjs. */
export function eigenvalues(matrix: NumericMatrix): Array<{ re: number; im: number }> {
  const result = eigs(matrix);
  const values = result.values as unknown;
  const list = Array.isArray(values) ? values : ((values as { toArray(): unknown[] }).toArray?.() ?? []);
  return list.map((value: unknown) => {
    if (typeof value === "number") return { re: value, im: 0 };
    const complexValue = value as { re: number; im: number };
    return { re: complexValue.re, im: complexValue.im };
  });
}

export function matricesMatch(first: NumericMatrix, second: NumericMatrix, relativeTolerance = 1e-9): boolean {
  if (first.length !== second.length || first.some((row, index) => row.length !== second[index].length)) return false;
  const scale = Math.max(1, ...first.flat().map(Math.abs), ...second.flat().map(Math.abs));
  return first.every((row, rowIndex) => row.every((value, columnIndex) => Math.abs(value - second[rowIndex][columnIndex]) <= relativeTolerance * scale));
}

/** A matrix written for messages: [[1, 2], [3, 4]]. */
export function formatMatrix(matrix: NumericMatrix): string {
  return `[${matrix.map((row) => `[${row.map((value) => String(Number(value.toPrecision(6)))).join(", ")}]`).join(", ")}]`;
}

/** A column or row matrix as a flat list of components; undefined for a true matrix. */
export function asVector(matrix: NumericMatrix): number[] | undefined {
  if (matrix.every((row) => row.length === 1)) return matrix.map((row) => row[0]);
  if (matrix.length === 1) return matrix[0];
  return undefined;
}
