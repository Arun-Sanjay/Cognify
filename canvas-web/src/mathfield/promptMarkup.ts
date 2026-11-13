// The question above the maths field, and the page's feedback text: a small
// Markdown with maths in it, turned into HTML.
//
// Supported, because questions and feedback need no more:
//   - maths: $…$ and \(…\) inline, $$…$$ and \[…\] on their own (any of them
//     may span lines); \$ is a dollar sign;
//   - paragraphs (a blank line), a line break where the text has one;
//   - **bold**, *italic*, `code`;
//   - lists: "- ", "* " or "+ " for bullets, "1. " or "1) " for numbers.
// Everything else is text: HTML in the input is escaped, never inserted, so
// a question can't run script in a page that can message the app.
//
// A $ only opens inline maths when a non-space follows it and a closing $
// comes before a blank line that has a non-space before it and no digit after
// it (Pandoc's rule), so "costs $5 and $10" stays text.
//
// Pure: the maths itself is drawn by the `renderMath` the caller passes
// (MathLive's static renderer in the page, a stand-in in the tests).

/** Draws one formula as HTML. `isDisplay`: on its own line, in display style. Throwing shows the LaTeX as code. */
export type MathRenderer = (latex: string, isDisplay: boolean) => string;

export function renderPromptMarkup(markdown: string, renderMath: MathRenderer): string {
  const protectedPieces: string[] = [];
  const protect = (html: string) => {
    protectedPieces.push(html);
    return `${placeholderStart}${protectedPieces.length - 1}${placeholderEnd}`;
  };
  // Private-use characters mark the pieces taken out; strip any already there.
  const source = markdown.replace(/\r\n?/g, "\n").replace(placeholderCharacters, "");
  const textWithPlaceholders = extractMathAndCode(source, renderMath, protect);
  const blocksHTML = renderBlocks(textWithPlaceholders);
  return blocksHTML.replace(placeholderPattern, (_match, index: string) => protectedPieces[Number(index)] ?? "");
}

const placeholderStart = "";
const placeholderEnd = "";
const placeholderCharacters = /[]/g;
const placeholderPattern = /(\d+)/g;

export function escapeHTML(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

// MARK: Maths and code spans

/**
 * Walks the text once, replacing each formula and code span with a
 * placeholder for its finished HTML. Done before any Markdown, so a * or _
 * inside maths is never read as emphasis, and a $ inside code stays a $.
 */
function extractMathAndCode(text: string, renderMath: MathRenderer, protect: (html: string) => string): string {
  let output = "";
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    const next = text[index + 1];

    if (character === "\\" && next === "$") {
      output += protect("$");
      index += 2;
      continue;
    }
    if (character === "`") {
      const closing = text.indexOf("`", index + 1);
      if (closing > index + 1) {
        output += protect(`<code>${escapeHTML(text.slice(index + 1, closing))}</code>`);
        index = closing + 1;
        continue;
      }
    }
    if (character === "\\" && (next === "(" || next === "[")) {
      const closingDelimiter = next === "(" ? "\\)" : "\\]";
      const closing = text.indexOf(closingDelimiter, index + 2);
      if (closing > index + 2) {
        output += protect(renderFormula(text.slice(index + 2, closing), next === "[", renderMath));
        index = closing + 2;
        continue;
      }
    }
    if (character === "$" && next === "$") {
      const closing = text.indexOf("$$", index + 2);
      if (closing > index + 2) {
        output += protect(renderFormula(text.slice(index + 2, closing), true, renderMath));
        index = closing + 2;
        continue;
      }
    }
    if (character === "$" && next !== "$") {
      const closing = findInlineMathClosing(text, index);
      if (closing !== null) {
        output += protect(renderFormula(text.slice(index + 1, closing), false, renderMath));
        index = closing + 1;
        continue;
      }
    }
    output += character;
    index += 1;
  }
  return output;
}

/** Where the $ closing the inline formula opened at `openingIndex` is, or null if it isn't maths. */
function findInlineMathClosing(text: string, openingIndex: number): number | null {
  const first = text[openingIndex + 1];
  if (first === undefined || /\s/.test(first)) return null;
  for (let index = openingIndex + 1; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\") {
      index += 1; // \$ and \\ inside maths are the formula's own
      continue;
    }
    if (character === "\n" && text[index + 1] === "\n") return null; // a blank line ends the paragraph
    if (character !== "$") continue;
    const before = text[index - 1];
    const after = text[index + 1];
    if (before !== undefined && /\s/.test(before)) continue;
    if (after !== undefined && /\d/.test(after)) continue;
    return index > openingIndex + 1 ? index : null;
  }
  return null;
}

function renderFormula(latex: string, isDisplay: boolean, renderMath: MathRenderer): string {
  const trimmed = latex.trim();
  let html: string;
  try {
    html = renderMath(trimmed, isDisplay);
  } catch {
    html = `<code class="prompt-math-error">${escapeHTML(trimmed)}</code>`;
  }
  return isDisplay ? `<span class="prompt-display-math">${html}</span>` : `<span class="prompt-math">${html}</span>`;
}

// MARK: Blocks

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; isOrdered: boolean; startNumber: number; items: string[] };

const bulletPattern = /^\s{0,3}[-*+]\s+(.*)$/;
const numberedPattern = /^\s{0,3}(\d{1,9})[.)]\s+(.*)$/;

function renderBlocks(text: string): string {
  const blocks: Block[] = [];
  // After a blank line (and at the start) the next line begins a new block.
  let continuesLastBlock = false;
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      continuesLastBlock = false;
      continue;
    }
    const last = continuesLastBlock ? blocks[blocks.length - 1] : undefined;
    const bullet = bulletPattern.exec(line);
    const numbered = bullet ? null : numberedPattern.exec(line);
    if (bullet || numbered) {
      const isOrdered = numbered !== null;
      const itemText = numbered ? numbered[2] : bullet![1];
      if (last?.kind === "list" && last.isOrdered === isOrdered) {
        last.items.push(itemText);
      } else {
        blocks.push({ kind: "list", isOrdered, startNumber: numbered ? Number(numbered[1]) : 1, items: [itemText] });
      }
    } else if (last?.kind === "list" && /^\s{2,}/.test(line)) {
      // An indented line carries on the item above.
      last.items[last.items.length - 1] += `\n${line.trim()}`;
    } else if (last?.kind === "paragraph") {
      last.lines.push(line.trim());
    } else {
      blocks.push({ kind: "paragraph", lines: [line.trim()] });
    }
    continuesLastBlock = true;
  }

  return blocks
    .map((block) => {
      if (block.kind === "paragraph") return `<p>${block.lines.map(renderInline).join("<br>")}</p>`;
      const tag = block.isOrdered ? "ol" : "ul";
      const start = block.isOrdered && block.startNumber !== 1 ? ` start="${block.startNumber}"` : "";
      const items = block.items.map((item) => `<li>${item.split("\n").map(renderInline).join("<br>")}</li>`).join("");
      return `<${tag}${start}>${items}</${tag}>`;
    })
    .join("");
}

// MARK: Inline

/** Escapes the text, then **bold** and *italic* (maths and code are already placeholders). */
function renderInline(text: string): string {
  return escapeHTML(text)
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, "$1<em>$2</em>");
}
