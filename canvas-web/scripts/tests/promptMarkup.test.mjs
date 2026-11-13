// The question's Markdown-with-maths renderer (src/mathfield/promptMarkup.ts).
// Run: cd canvas-web && npm test   (Node runs the TypeScript directly)

import assert from "node:assert/strict";
import { test } from "node:test";
import { convertLatexToMarkup } from "mathlive";
import { escapeHTML, renderPromptMarkup } from "../../src/mathfield/promptMarkup.ts";

/** A stand-in for MathLive: shows which formulas were found, and how. */
const fakeMath = (latex, isDisplay) => `[${isDisplay ? "D" : "I"}:${latex}]`;
const render = (markdown) => renderPromptMarkup(markdown, fakeMath);

test("plain text is one paragraph, escaped", () => {
  assert.equal(render("Solve for x."), "<p>Solve for x.</p>");
  assert.equal(render(`<script>alert("hi")</script> & 'so on'`), "<p>&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt; &amp; &#39;so on&#39;</p>");
});

test("an empty prompt renders nothing", () => {
  assert.equal(render(""), "");
  assert.equal(render("  \n\n "), "");
});

test("inline maths with $…$ and \\(…\\)", () => {
  assert.equal(render("Solve $3x - 7 = 11$ for $x$."), '<p>Solve <span class="prompt-math">[I:3x - 7 = 11]</span> for <span class="prompt-math">[I:x]</span>.</p>');
  assert.equal(render("Find \\(\\frac{1}{2}\\) of 8."), '<p>Find <span class="prompt-math">[I:\\frac{1}{2}]</span> of 8.</p>');
});

test("display maths with $$…$$ and \\[…\\], across lines too", () => {
  assert.equal(render("Simplify\n$$\\frac{x^2-1}{x-1}$$"), '<p>Simplify<br><span class="prompt-display-math">[D:\\frac{x^2-1}{x-1}]</span></p>');
  assert.equal(render("\\[\n  a^2 + b^2 = c^2\n\\]"), '<p><span class="prompt-display-math">[D:a^2 + b^2 = c^2]</span></p>');
});

test("dollar amounts stay text (Pandoc's rule)", () => {
  assert.equal(render("A pen costs $5 and a book $10."), "<p>A pen costs $5 and a book $10.</p>");
  assert.equal(render("Pay $ 5 now"), "<p>Pay $ 5 now</p>");
  assert.equal(render("one $ alone"), "<p>one $ alone</p>");
  assert.equal(render("\\$5 off"), "<p>$5 off</p>");
});

test("a formula never runs over a blank line", () => {
  assert.equal(render("$x\n\ny$"), "<p>$x</p><p>y$</p>");
});

test("maths inside a formula keeps its own dollars and backslashes", () => {
  assert.equal(render("$\\text{cost in \\$}$"), '<p><span class="prompt-math">[I:\\text{cost in \\$}]</span></p>');
});

test("Markdown inside maths is left alone", () => {
  assert.equal(render("$a*b*c$ and $x_1 _2$"), '<p><span class="prompt-math">[I:a*b*c]</span> and <span class="prompt-math">[I:x_1 _2]</span></p>');
});

test("code spans keep their dollars and markup as text", () => {
  assert.equal(render("Type `$x^2$` or `<b>`"), "<p>Type <code>$x^2$</code> or <code>&lt;b&gt;</code></p>");
});

test("bold and italic", () => {
  assert.equal(render("**Simplify** the *whole* thing"), "<p><strong>Simplify</strong> the <em>whole</em> thing</p>");
  assert.equal(render("2*3*4 and a * b * c"), "<p>2*3*4 and a * b * c</p>");
  assert.equal(render("**$x$ only**"), '<p><strong><span class="prompt-math">[I:x]</span> only</strong></p>');
});

test("paragraphs and line breaks", () => {
  assert.equal(render("First line\nsecond line\n\nNew paragraph"), "<p>First line<br>second line</p><p>New paragraph</p>");
  assert.equal(render("Windows\r\nline ends"), "<p>Windows<br>line ends</p>");
});

test("bulleted and numbered lists", () => {
  assert.equal(render("Which are prime?\n- 7\n- 9\n* $11$"), '<p>Which are prime?</p><ul><li>7</li><li>9</li><li><span class="prompt-math">[I:11]</span></li></ul>');
  assert.equal(render("1. Expand\n2) Collect terms"), "<ol><li>Expand</li><li>Collect terms</li></ol>");
  assert.equal(render("3. Third\n4. Fourth"), '<ol start="3"><li>Third</li><li>Fourth</li></ol>');
  assert.equal(render("- one\n  more of one\nAfter"), "<ul><li>one<br>more of one</li></ul><p>After</p>");
});

test("a formula the renderer can't draw shows as code", () => {
  const failing = () => {
    throw new Error("bad LaTeX");
  };
  assert.equal(renderPromptMarkup("See $\\oops<{$", failing), '<p>See <span class="prompt-math"><code class="prompt-math-error">\\oops&lt;{</code></span></p>');
});

test("the renderer's private markers in the input can't smuggle HTML in", () => {
  assert.equal(render("\uE0000\uE001<b>"), "<p>0&lt;b&gt;</p>");
});

test("escapeHTML escapes the five characters", () => {
  assert.equal(escapeHTML(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});

test("with MathLive's real static renderer, a question renders to MathLive markup", () => {
  const html = renderPromptMarkup("Simplify $\\frac{x^2-1}{x-1}$.", (latex) => convertLatexToMarkup(latex));
  assert.match(html, /^<p>Simplify <span class="prompt-math"><span class="ML__latex">/);
  assert.match(html, /ML__mfrac/);
});
