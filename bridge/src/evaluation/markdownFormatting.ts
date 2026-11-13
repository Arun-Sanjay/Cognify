// Number and table formatting shared by the evaluation's Markdown reports,
// so every table in the course report rounds the same way (APA-style: p to
// three decimals and "< .001", effect sizes to two, percentages to one).

import type { ConfidenceInterval } from "./stats.js";

export function formatNumber(value: number | null | undefined, decimals: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  // Avoid printing "-0.00" for a value that rounds to zero.
  const rounded = Number(value.toFixed(decimals));
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(decimals);
}

/** With an explicit "+" on positive values, for differences (ASCII minus, so numbers paste into a spreadsheet). */
export function formatSigned(value: number | null | undefined, decimals: number): string {
  const text = formatNumber(value, decimals);
  if (text === "—" || text.startsWith("-") || Number(text) === 0) return text;
  return `+${text}`;
}

export function formatPValue(pValue: number | null | undefined): string {
  if (pValue === null || pValue === undefined || !Number.isFinite(pValue)) return "—";
  if (pValue < 0.001) return "< .001";
  return pValue.toFixed(3).replace(/^0/, "");
}

/** "= .034" or "< .001", to follow a "p". */
export function formatPRelation(pValue: number | null | undefined): string {
  const text = formatPValue(pValue);
  return text.startsWith("<") || text === "—" ? text : `= ${text}`;
}

export function formatInterval(interval: Pick<ConfidenceInterval, "lower" | "upper"> | null | undefined, decimals: number): string {
  if (!interval) return "—";
  return `[${formatNumber(interval.lower, decimals)}, ${formatNumber(interval.upper, decimals)}]`;
}

export function formatPercentLevel(confidenceLevel: number): string {
  return `${formatNumber(confidenceLevel * 100, Number.isInteger(confidenceLevel * 100) ? 0 : 1)}%`;
}

/** A GitHub-flavoured Markdown table; cells are escaped so a "|" in a topic name can't break the row. */
export function markdownTable(header: readonly string[], rows: readonly (readonly string[])[], alignRight: readonly boolean[] = []): string {
  const escape = (cell: string): string => cell.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const separator = header.map((_, index) => (alignRight[index] ? "---:" : "---"));
  return [header, separator, ...rows].map((row) => `| ${row.map(escape).join(" | ")} |`).join("\n");
}
