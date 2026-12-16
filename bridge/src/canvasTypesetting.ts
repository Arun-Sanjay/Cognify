// Real maths on the board: LaTeX → an SVG picture (MathJax, its letters as
// outlines, so it needs no font and exports cleanly), with its exact size for
// the layout. The page shows it as an Excalidraw image.

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { boardFontFamily, lineHeightRatio } from "./canvasStyle.js";

export type TypesetMaths = {
  /** Excalidraw's file id: the same picture is the same file. */
  fileId: string;
  dataURL: string;
  width: number;
  height: number;
  /** How far its baseline is below its top. */
  baseline: number;
};

type MathConverter = (latex: string) => string;
let converter: MathConverter | null = null;

/** MathJax is loaded on first use (about 50 ms): most chats never draw maths. */
function mathConverter(): MathConverter {
  if (converter) return converter;
  const require = createRequire(import.meta.url);
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { mathjax } = require("mathjax-full/js/mathjax.js");
  const { TeX } = require("mathjax-full/js/input/tex.js");
  const { SVG } = require("mathjax-full/js/output/svg.js");
  const { liteAdaptor } = require("mathjax-full/js/adaptors/liteAdaptor.js");
  const { RegisterHTMLHandler } = require("mathjax-full/js/handlers/html.js");
  require("mathjax-full/js/input/tex/AllPackages.js");
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const document = mathjax.document("", {
    InputJax: new TeX({
      packages: ["base", "ams", "cancel", "boldsymbol"],
      formatError: (_jax: unknown, error: Error) => {
        throw error;
      },
    }),
    OutputJax: new SVG({ fontCache: "none" }),
  });
  converter = (latex) => adaptor.innerHTML(document.convert(latex, { display: true }));
  return converter;
}

const typesetCache = new Map<string, TypesetMaths | null>();
const cacheLimit = 800;

/** The picture of some LaTeX at a font size, or null when MathJax can't read it. */
export function typesetMaths(latex: string, fontSize: number, color: string): TypesetMaths | null {
  const key = `${fontSize}|${color}|${latex}`;
  const cached = typesetCache.get(key);
  if (cached !== undefined) return cached;
  const result = makeTypesetMaths(latex, fontSize, color);
  if (typesetCache.size >= cacheLimit) typesetCache.delete(typesetCache.keys().next().value!);
  typesetCache.set(key, result);
  return result;
}

function makeTypesetMaths(latex: string, fontSize: number, color: string): TypesetMaths | null {
  if (latex.trim().length === 0 || latex.length > 800) return null;
  let svg: string;
  try {
    svg = mathConverter()(latex);
  } catch {
    return null;
  }
  // viewBox="left top width height", in thousandths of an em; y runs down and the baseline is at 0.
  const viewBox = /viewBox="(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)"/.exec(svg)?.slice(1).map(Number);
  if (!viewBox || !(viewBox[2] > 0) || !(viewBox[3] > 0)) return null;
  // A little room all round: strokes and italics reach past MathJax's box.
  const margin = 40;
  const [left, top, width, height] = [viewBox[0] - margin, viewBox[1] - margin, viewBox[2] + 2 * margin, viewBox[3] + 2 * margin];
  const scale = fontSize / 1000;
  const size = { width: width * scale, height: height * scale };
  // Its own size is three times what's drawn, so it stays sharp when zoomed in.
  const picture = svg
    .replace(/<svg [^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" width="${(size.width * 3).toFixed(1)}" height="${(size.height * 3).toFixed(1)}" viewBox="${left} ${top} ${width} ${height}">`)
    .replace(/currentColor/g, color)
    .replace(/ data-(?:mml-node|c|latex|variant|mjx-texclass)="[^"]*"/g, "");
  return {
    fileId: createHash("sha1").update(picture).digest("hex"),
    dataURL: `data:image/svg+xml;base64,${Buffer.from(picture).toString("base64")}`,
    ...size,
    baseline: -top * scale,
  };
}

/**
 * A label is maths when it says so ($…$), when it has LaTeX in it, or when it
 * can't be anything else (x^2, a_n, 2x + 1 = 5, a lone letter). "Base" and
 * "3 cm" are words.
 */
export function latexForLabel(label: string): string | null {
  const text = label.trim();
  if (/\$[^$]+\$/.test(text)) {
    const pieces = text.split(/(\$[^$]+\$)/).filter((piece) => piece.length > 0);
    return pieces.map((piece) => (piece.startsWith("$") && piece.endsWith("$") && piece.length > 2 ? piece.slice(1, -1) : `\\text{${piece.replace(/[\\{}$%#&_^~]/g, "")}}`)).join("");
  }
  // Words among the symbols stay words ("Area = \int x^2 dx").
  if (/\\[a-zA-Z]+/.test(text)) return text.replace(/(?<![\\a-zA-Z{])[a-zA-Z]{3,}(?![a-zA-Z}])/g, (word) => `\\text{${word}}`);
  const hasWord = /[a-z]{3,}/i.test(text.replace(/\b(?:sin|cos|tan|sec|csc|cot|log|lim|theta|pi)\b/g, ""));
  if (hasWord || /[^\x20-\x7eθπαβγφ°−≤≥≠±×·√²³]/.test(text)) return null;
  const isMathsShaped = /^\(\s*[^()]+,\s*[^()]+\)$|^[a-zA-Z]'?\([a-z0-9]\)/.test(text) || /[\^_=<>≤≥≠±×·√²³θπαβγφ]/.test(text) || /^[a-zA-Z]'?$/.test(text) || /^-?\d*[a-z]$/.test(text) || /^-?\d+\/\d+$/.test(text) || /\d[a-z]\b.*[+\-−]|[+\-−].*\d?[a-z]\b/.test(text);
  return isMathsShaped ? latexFromPlainMaths(text) : null;
}

/** "x^2 - 4x" , "1/2", "θ = 30°" → LaTeX. */
export function latexFromPlainMaths(text: string): string {
  return text
    .replace(/−/g, "-")
    .replace(/(?<![\w)])(\d+|[a-z])\/(\d+|[a-z])(?![\w(])/g, "\\frac{$1}{$2}")
    .replace(/\^\(([^()]*)\)/g, "^{$1}")
    .replace(/\^(-?\w{2,}|-\w)/g, "^{$1}")
    .replace(/_(\w{2,})/g, "_{$1}")
    .replace(/\bsqrt\(([^()]*)\)/g, "\\sqrt{$1}")
    .replace(/√\(?([a-z0-9]+)\)?/g, "\\sqrt{$1}")
    .replace(/\b(sin|cos|tan|sec|csc|cot|log|ln|lim|theta|pi)\b/g, "\\$1 ")
    .replace(/<=/g, "\\le ")
    .replace(/>=/g, "\\ge ")
    .replace(/\*/g, "\\cdot ")
    .replace(/°/g, "^\\circ ")
    .replace(/[θπαβγφ≤≥≠±×·²³]/g, (symbol) => symbolLatex[symbol]);
}

const symbolLatex: Record<string, string> = {
  θ: "\\theta ", π: "\\pi ", α: "\\alpha ", β: "\\beta ", γ: "\\gamma ", φ: "\\varphi ",
  "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "±": "\\pm ", "×": "\\times ", "·": "\\cdot ", "²": "^2", "³": "^3",
};

/** Maths in a box's own label or a note, which Excalidraw draws as text: "$x^2$" → "x²", "\frac{1}{2}" → "1/2". */
export function readableLabel(written: string): string {
  // A minus sign, not a hyphen, before a number.
  const label = written.replace(/(^|[\s(=<>])-(?=\d)/g, "$1−");
  if (!/[$\\^]/.test(label)) return label;
  let text = label.replace(/\$/g, "");
  for (let pass = 0; pass < 4; pass++) {
    text = text
      .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, top: string, bottom: string) => `${bracketed(top)}/${bracketed(bottom)}`)
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, body: string) => `√${bracketed(body)}`)
      .replace(/\\(?:text|mathrm|mathbf|operatorname)\s*\{([^{}]*)\}/g, "$1");
  }
  return text
    .replace(/\^\{?(-?[0-9n+]+)\}?/g, (whole, power: string) => ([...power].every((character) => character in superscripts) ? [...power].map((character) => superscripts[character]).join("") : whole))
    .replace(/\\([a-zA-Z]+)/g, (_, name: string) => commandSymbols[name] ?? name)
    .replace(/\\[,;! ]/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const bracketed = (text: string) => (/^[\w.√]+$/.test(text.trim()) ? text.trim() : `(${text.trim()})`);
const superscripts: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺", n: "ⁿ" };
const commandSymbols: Record<string, string> = {
  times: "×", cdot: "·", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", infty: "∞", to: "→", rightarrow: "→", Rightarrow: "⇒",
  pi: "π", theta: "θ", alpha: "α", beta: "β", gamma: "γ", lambda: "λ", mu: "μ", sigma: "σ", Delta: "Δ", Sigma: "Σ", sum: "Σ", int: "∫", partial: "∂", angle: "∠", circ: "°", degree: "°", left: "", right: "", quad: " ",
};

export const boardText = { fontFamily: boardFontFamily, lineHeight: lineHeightRatio };
