// A formula drawn for reading: MathLive's static markup, labelled with
// MathLive's spoken reading so a screen reader says the maths, not the
// LaTeX. Shared by the answer field's page (the question and the feedback)
// and the prompt-only page (a question on its own).

import { convertLatexToMarkup, convertLatexToSpeakableText } from "mathlive";
import { escapeHTML } from "./promptMarkup.ts";

/** One formula as HTML. `isDisplay`: on its own line, in display style. Throws for LaTeX MathLive can't draw. */
export function renderMathForReading(latex: string, isDisplay: boolean): string {
  const markup = convertLatexToMarkup(latex, { defaultMode: isDisplay ? "math" : "inline-math" });
  return `<span role="img" aria-label="${escapeHTML(spokenTextOf(latex))}">${markup}</span>`;
}

/** MathLive's reading of a formula ("x squared minus 1"); the LaTeX itself if it has none. */
export function spokenTextOf(latex: string): string {
  try {
    return plainSpeech(convertLatexToSpeakableText(latex)) || latex;
  } catch {
    return latex;
  }
}

/**
 * MathLive's reading as words. It marks the reading up for speech engines
 * (<break time="150ms"/>, <emphasis>, letters in quotes: 'X') and, with no
 * markup style set, forgets to take the marks out again (0.111.4); a screen
 * reader would read them aloud.
 */
export function plainSpeech(text: string): string {
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/'([^'\s])'/g, "$1")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,.;:!?]){2,}/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/^[,.;:]\s*|\s*,$/g, "");
}
