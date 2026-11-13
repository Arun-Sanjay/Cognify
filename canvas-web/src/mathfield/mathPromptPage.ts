// The prompt-only page (mathfield.html?promptOnly=1): maths drawn by
// MathLive's static renderer with no answer field, Check, keyboard or
// "I don't know". Two uses:
//
//   setPrompt    a question (Markdown with $…$ maths) on its own, as tall as
//                its content (ready and heightChanged say how tall), in the
//                answer field's look: near-white New York on a transparent page.
//   renderMath   one formula alone in black on the transparent page, for the
//                app to photograph: MathPromptView.swift keeps one hidden web
//                view on this page and turns each formula into a picture it
//                sets in native text (a choice list of five would otherwise
//                need five web views). mathRendered says where the formula
//                is; the app trims the picture to the ink.
//
// The answer field's commands are refused here, and renderMath is refused
// by the answer field's page (protocol.ts).

import { convertLatexToMarkup, validateLatex } from "mathlive";
import { renderMathForReading, spokenTextOf } from "./mathReading.ts";
import { renderPromptMarkup } from "./promptMarkup.ts";
import { MATH_FIELD_PROTOCOL_VERSION, parseHostCommand, promptOnlyCommandKinds, refuseCommand, type HostCommand, type PageMessage, type PageOptions } from "./protocol.ts";

type RenderMathCommand = Extract<HostCommand, { kind: "renderMath" }>;

/** Room the photographed rect keeps round a formula's box, in em: ink (an integral's top, an italic f) can overhang the box. */
const formulaRoom = { horizontal: 0.4, vertical: 0.6 };

/** Formulas drawn before the page says it's ready, so MathLive's main fonts are loaded by the first renderMath. */
const warmUpLatex = "x^2+\\frac{1}{2}-\\sqrt{3}\\le\\pi\\int_0^1\\mathbf{v}\\,\\mathrm{d}t";

export class MathPromptPage {
  private readonly root: HTMLElement;
  private readonly promptElement: HTMLElement;
  /** Where renderMath draws, fixed at the page's top left (out of the prompt's flow). */
  private readonly stage: HTMLElement;
  private readonly post: (message: PageMessage) => void;
  private lastPostedHeight = -1;
  /** renderMath commands run one after another: each waits for the fonts, then is measured. */
  private renderQueue: Promise<void> = Promise.resolve();

  constructor(container: HTMLElement, _options: PageOptions, post: (message: PageMessage) => void) {
    this.post = post;
    this.root = element("main", "mf-page is-prompt-only");

    this.promptElement = element("section", "mf-prompt");
    this.promptElement.setAttribute("aria-label", "Question");
    this.promptElement.hidden = true;

    this.stage = element("div", "mp-stage");
    this.stage.setAttribute("aria-hidden", "true");

    this.root.append(this.promptElement);
    container.append(this.root, this.stage);
  }

  /** Loads the fonts with a warm-up formula, then posts ready (with the first height) and reports height changes. */
  async start(): Promise<void> {
    this.stage.innerHTML = convertLatexToMarkup(warmUpLatex, { defaultMode: "math" });
    await fontsSettled(this.stage);
    this.stage.innerHTML = "";
    this.post({ kind: "ready", protocolVersion: MATH_FIELD_PROTOCOL_VERSION, height: this.contentHeight() });
    this.lastPostedHeight = this.contentHeight();
    new ResizeObserver(() => this.reportHeightIfChanged()).observe(this.root);
  }

  /** window.cognifyMathField.receive: one command from the app. */
  receive(input: unknown): { ok: true } | { ok: false; error: string } {
    const parsed = parseHostCommand(input);
    if (!parsed.ok) return refuseCommand(parsed.error, input);
    const command = parsed.command;
    if (!promptOnlyCommandKinds.includes(command.kind)) {
      return refuseCommand(`${command.kind} needs the answer field: this page is prompt-only (?promptOnly=1)`, input);
    }
    if (command.kind === "setPrompt") this.setPrompt(command.markdown);
    if (command.kind === "renderMath") this.enqueueRender(command);
    return { ok: true };
  }

  // MARK: A question on its own

  setPrompt(markdown: string | null): void {
    const text = markdown?.trim() ?? "";
    this.promptElement.innerHTML = text ? renderPromptMarkup(text, renderMathForReading) : "";
    this.promptElement.hidden = text === "";
  }

  // MARK: One formula for the app

  private enqueueRender(command: RenderMathCommand): void {
    this.renderQueue = this.renderQueue.then(() => this.render(command));
  }

  private async render(command: RenderMathCommand): Promise<void> {
    const { requestId, latex, isDisplay, fontSize } = command;
    const errors = validateLatex(latex);
    if (errors.length > 0) {
      const first = errors[0];
      this.post({ kind: "mathFailed", requestId, error: `MathLive can't read it: ${first.code}${first.arg ? ` (${first.arg})` : ""}` });
      return;
    }
    let markup: string;
    try {
      markup = convertLatexToMarkup(latex, { defaultMode: isDisplay ? "math" : "inline-math" });
    } catch (error) {
      this.post({ kind: "mathFailed", requestId, error: `MathLive couldn't draw it: ${String(error)}` });
      return;
    }
    this.stage.style.fontSize = `${fontSize}px`;
    // The probe is an empty inline block on the formula's line: its top is the baseline.
    this.stage.innerHTML = `<span class="mp-baseline-probe"></span>${markup}`;
    await fontsSettled(this.stage);

    const formula = this.stage.querySelector(".ML__latex") ?? this.stage;
    const box = formula.getBoundingClientRect();
    const baselineY = this.stage.querySelector(".mp-baseline-probe")!.getBoundingClientRect().top;
    const stageBox = this.stage.getBoundingClientRect();
    // Room round the box for overhanging ink, kept inside the stage (its padding is at least this much).
    const left = Math.max(stageBox.left, Math.floor(box.left - formulaRoom.horizontal * fontSize));
    const top = Math.max(stageBox.top, Math.floor(Math.min(box.top, baselineY) - formulaRoom.vertical * fontSize));
    const right = Math.min(stageBox.right, Math.ceil(box.right + formulaRoom.horizontal * fontSize));
    const bottom = Math.min(stageBox.bottom, Math.ceil(Math.max(box.bottom, baselineY) + formulaRoom.vertical * fontSize));
    this.post({
      kind: "mathRendered",
      requestId,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      baseline: Math.round((baselineY - top) * 100) / 100,
      spokenText: spokenTextOf(latex),
    });
  }

  // MARK: Height

  private contentHeight(): number {
    return Math.ceil(this.root.getBoundingClientRect().height);
  }

  private reportHeightIfChanged(): void {
    const height = this.contentHeight();
    if (height === this.lastPostedHeight) return;
    this.lastPostedHeight = height;
    this.post({ kind: "heightChanged", height });
  }
}

/**
 * Waits until the fonts `element` uses have loaded. Reading its height lays
 * it out, which is what starts a font loading; document.fonts.ready then
 * waits for every load in flight. (No animation frame: a hidden web view
 * may not draw any.)
 */
async function fontsSettled(element: HTMLElement): Promise<void> {
  void element.offsetHeight;
  await document.fonts.ready;
  void element.offsetHeight;
}

function element(tagName: string, className: string): HTMLElement {
  const created = document.createElement(tagName);
  created.className = className;
  return created;
}
