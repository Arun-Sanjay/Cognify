// The answer's LaTeX as it leaves the page.
//
// MathLive writes a fraction or root of single digits the compact TeX way:
// ½ is \frac12, √2 is \sqrt2. That's valid TeX, but every LaTeX reader
// downstream (the grader's CAS, logs, Claude) reads the braced form, and some
// only that, so the page sends \frac{1}{2} and \sqrt{2}. Nothing else changes:
// x^2 and x_1 are braceless in every reader.
//
// Pure: scripts/tests run it under Node.

const compactFractionPattern = /\\(frac|dfrac|tfrac|binom|dbinom|tbinom)(\d)(\d)/g;
const compactRootPattern = /\\sqrt(\d)/g;

export function bracedAnswerLatex(latex: string): string {
  return latex.replace(compactFractionPattern, "\\$1{$2}{$3}").replace(compactRootPattern, "\\sqrt{$1}");
}
