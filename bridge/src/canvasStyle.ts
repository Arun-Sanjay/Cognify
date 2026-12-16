// The board's look, in one place (canvasLayout.ts and canvasFigures.ts draw
// with it): crisp lines, Nunito, and Cognify's own colours.
//
// Boards are shown through Excalidraw's dark theme, which inverts every
// colour (canvas-web/src/styles.css: invert(96%) hue-rotate(180deg)). So what's
// stored here is the light-theme colour that comes out as the one named in the
// comment; the same drawing stays readable in Obsidian and on excalidraw.com.

import type { CanvasColorName } from "./canvasMarkers.js";

/** Excalidraw's font numbers: Nunito. (The user's own text stays in Excalidraw's hand-drawn font.) */
export const boardFontFamily = 6;
/** Nunito's average character width as a fraction of the font size (measured by canvas-web's check:canvas). */
export const averageCharacterWidthRatio = 0.51;
export const lineHeightRatio = 1.35;

export const boardColors = {
  /** #F5F5F7 */
  text: "#000003",
  /** #A3A3AD */
  mutedText: "#575762",
  /** #6D6D78 */
  faint: "#92929e",
  /** #34343D */
  hairline: "#d0d0da",
  /** #24242B */
  grid: "#e2e2ea",
  /** #131318, a figure's panel */
  panel: "#f5f5fb",
  /** #1C1C24, a plain box */
  card: "#eaeaf2",
} as const;

/** A colour's strong tone (lines, curves, accents) and its deep tone (fills behind light text). */
export const toneColors: Record<CanvasColorName, { strong: string; fill: string }> = {
  blue: { strong: "#3367d4", fill: "#d7e3ff" },
  green: { strong: "#007466", fill: "#c0e2d9" },
  orange: { strong: "#9f3c00", fill: "#e9d9c9" },
  red: { strong: "#fe5656", fill: "#fddcde" },
  purple: { strong: "#a062ff", fill: "#e9deff" },
  gray: { strong: "#72727f", fill: "#e3e3ec" },
};

/** The order colours are given out in when Claude names none. */
export const toneOrder: CanvasColorName[] = ["purple", "blue", "orange", "green", "red", "gray"];
