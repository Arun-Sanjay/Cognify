// The maths answer page: a question (Markdown with maths) over a MathLive
// field, a Check button, the compact maths keyboard, and "I don't know".
// The Swift app drives it through receive(command) and hears back through
// the poster (protocol.ts for both directions).
//
// The page never grades: it shows what the app says (showFeedback). It only
// refuses to submit an empty answer or one with an empty box left in it,
// because neither can be graded.

import { MathfieldElement, convertLatexToMarkup, convertLatexToSpeakableText } from "mathlive";
import { buildAnswerKeyboard } from "./answerKeyboard.ts";
import { bracedAnswerLatex } from "./answerLatex.ts";
import { escapeHTML, renderPromptMarkup } from "./promptMarkup.ts";
import { MATH_FIELD_PROTOCOL_VERSION, parseHostCommand, type FeedbackResult, type HostCommand, type PageMessage, type PageOptions } from "./protocol.ts";

const keyboardPreferenceKey = "cognify.mathField.keyboardOpen";

export class MathFieldPage {
  private readonly root: HTMLElement;
  private readonly promptElement: HTMLElement;
  private readonly fieldWell: HTMLElement;
  readonly field: MathfieldElement;
  private readonly keyboardToggle: HTMLButtonElement;
  private readonly checkButton: HTMLButtonElement;
  private readonly noteElement: HTMLElement;
  private readonly feedbackElement: HTMLElement;
  private readonly keyboard: HTMLElement;
  private readonly dontKnowButton: HTMLButtonElement;

  private readonly options: PageOptions;
  private readonly post: (message: PageMessage) => void;
  private isDisabled = false;
  /** The result the field is tinted with (null once the answer is edited). */
  private tintedResult: FeedbackResult | null = null;
  /** The answer as last reported or set by the app: an input event with the same LaTeX isn't news. */
  private lastKnownLatex = "";
  private isFocused = false;
  private lastPostedHeight = -1;

  constructor(container: HTMLElement, options: PageOptions, post: (message: PageMessage) => void) {
    this.options = options;
    this.post = post;
    this.root = element("main", "mf-page");
    this.root.classList.toggle("is-embedded", options.isEmbedded);

    this.promptElement = element("section", "mf-prompt");
    this.promptElement.setAttribute("aria-label", "Question");
    this.promptElement.hidden = true;

    this.field = new MathfieldElement();
    this.field.className = "mf-field";
    this.field.setAttribute("aria-label", "Your answer");
    this.field.mathVirtualKeyboardPolicy = "manual";
    this.field.placeholder = "\\text{Your answer}";

    this.keyboardToggle = button("mf-keyboard-toggle", "", "Maths keyboard");
    this.keyboardToggle.innerHTML = keyboardIconSVG;
    this.keyboardToggle.setAttribute("aria-pressed", "false");

    this.fieldWell = element("div", "mf-field-well");
    this.fieldWell.append(this.field, this.keyboardToggle);

    this.checkButton = button("mf-check", "Check", "Check your answer (Return)");
    const answerRow = element("div", "mf-answer-row");
    answerRow.append(this.fieldWell, this.checkButton);

    this.noteElement = element("p", "mf-note");
    this.noteElement.setAttribute("role", "status");
    this.noteElement.hidden = true;

    this.feedbackElement = element("div", "mf-feedback");
    this.feedbackElement.setAttribute("role", "status");
    this.feedbackElement.hidden = true;

    this.keyboard = buildAnswerKeyboard(this.field);
    this.keyboard.hidden = true;

    this.dontKnowButton = button("mf-dont-know", "I don't know", "Show me how instead");
    const footer = element("div", "mf-footer");
    footer.append(this.dontKnowButton);

    this.root.append(this.promptElement, answerRow, this.noteElement, this.feedbackElement, this.keyboard, footer);
    container.append(this.root);

    this.wireEvents();
    this.setKeyboardOpen(readKeyboardPreference(), { remembers: false });
  }

  /** Posts ready (with the first height) and starts reporting height changes. */
  start(): void {
    this.post({ kind: "ready", protocolVersion: MATH_FIELD_PROTOCOL_VERSION, height: this.contentHeight() });
    this.lastPostedHeight = this.contentHeight();
    new ResizeObserver(() => this.reportHeightIfChanged()).observe(this.root);
  }

  /** window.cognifyMathField.receive: one command from the app. */
  receive(input: unknown): { ok: true } | { ok: false; error: string } {
    const parsed = parseHostCommand(input);
    if (!parsed.ok) {
      console.error(`[cognify-mathfield] refused a command: ${parsed.error}`, input);
      return parsed;
    }
    this.perform(parsed.command);
    return { ok: true };
  }

  private perform(command: HostCommand): void {
    switch (command.kind) {
      case "setPrompt":
        this.setPrompt(command.markdown);
        break;
      case "setValue":
        this.field.value = command.latex;
        // MathLive may tidy the LaTeX it was given; what it reads back is what isn't news.
        this.lastKnownLatex = this.field.getValue("latex");
        this.hideNote();
        break;
      case "focus":
        if (!this.isDisabled) this.field.focus();
        break;
      case "clear":
        this.lastKnownLatex = "";
        this.field.value = "";
        this.hideNote();
        this.setFeedback(null, "");
        break;
      case "setDisabled":
        this.setDisabled(command.disabled);
        break;
      case "showFeedback":
        this.setFeedback(command.result, command.text);
        break;
    }
  }

  // MARK: Showing things

  setPrompt(markdown: string | null): void {
    const text = markdown?.trim() ?? "";
    this.promptElement.innerHTML = text ? renderPromptMarkup(text, renderMathForReading) : "";
    this.promptElement.hidden = text === "";
  }

  private setDisabled(disabled: boolean): void {
    this.isDisabled = disabled;
    this.field.readOnly = disabled;
    this.root.classList.toggle("is-disabled", disabled);
    for (const control of this.root.querySelectorAll("button")) control.disabled = disabled;
    if (disabled) this.hideNote();
  }

  private setFeedback(result: FeedbackResult | null, text: string): void {
    this.setTint(result);
    // Embedded, the app shows the words itself (PracticeCardView); the tint stays here.
    const showsText = result !== null && text.trim() !== "" && !this.options.isEmbedded;
    this.feedbackElement.hidden = !showsText;
    this.feedbackElement.className = result ? `mf-feedback is-${result}` : "mf-feedback";
    this.feedbackElement.innerHTML = showsText
      ? `<span class="mf-feedback-symbol" aria-hidden="true">${feedbackSymbolSVG[result!]}</span><div class="mf-feedback-text"><span class="mf-sr-only">${feedbackSpokenTitle[result!]}: </span>${renderPromptMarkup(text, renderMathForReading)}</div>`
      : "";
  }

  private setTint(result: FeedbackResult | null): void {
    this.tintedResult = result;
    for (const name of ["correct", "almost", "wrong"]) this.fieldWell.classList.toggle(`has-feedback-${name}`, result === name);
  }

  private showNote(text: string): void {
    this.noteElement.textContent = text;
    this.noteElement.hidden = false;
  }

  private hideNote(): void {
    this.noteElement.hidden = true;
  }

  private setKeyboardOpen(isOpen: boolean, options: { remembers: boolean }): void {
    this.keyboard.hidden = !isOpen;
    this.keyboardToggle.setAttribute("aria-pressed", String(isOpen));
    this.keyboardToggle.classList.toggle("is-on", isOpen);
    if (options.remembers) rememberKeyboardPreference(isOpen);
  }

  // MARK: The student

  private wireEvents(): void {
    // Return submits (MathLive asks first with a cancellable beforeinput;
    // WebKit drops inputType, so MathLive copies it into data).
    this.field.addEventListener("beforeinput", (event) => {
      const inputEvent = event as InputEvent;
      if ((inputEvent.inputType || inputEvent.data) !== "insertLineBreak") return;
      event.preventDefault();
      this.submit();
    });
    this.field.addEventListener("input", () => this.answerDidChange());
    this.field.addEventListener("focus", () => this.setFocused(true));
    this.field.addEventListener("blur", () => this.setFocused(false));

    // Buttons never take the focus from the field, so the caret stays put.
    for (const control of [this.keyboardToggle, this.checkButton, this.dontKnowButton]) {
      control.addEventListener("pointerdown", (event) => event.preventDefault());
      control.addEventListener("mousedown", (event) => event.preventDefault());
    }
    this.checkButton.addEventListener("click", () => this.submit());
    this.keyboardToggle.addEventListener("click", () => {
      this.setKeyboardOpen(this.keyboard.hidden, { remembers: true });
      this.field.focus();
    });
    this.dontKnowButton.addEventListener("click", () => {
      if (!this.isDisabled) this.post({ kind: "dontKnow" });
    });

    if (!this.options.logsMessages) {
      // WebKit's own menu (Reload, Inspect…) means nothing to a student. MathLive's menu is off too.
      this.field.menuItems = [];
      document.addEventListener("contextmenu", (event) => event.preventDefault());
    }
  }

  private answerDidChange(): void {
    const latex = this.field.getValue("latex");
    if (latex === this.lastKnownLatex) return;
    this.lastKnownLatex = latex;
    this.hideNote();
    // An edited answer is no longer the one that was checked, so the field
    // loses its colour. The words stay until the app changes them: they're
    // what the student reads while fixing the answer.
    if (this.tintedResult !== null) this.setTint(null);
    this.post({ kind: "valueChanged", latex: bracedAnswerLatex(latex), ...this.asciiMathPart(), isEmpty: latex.trim() === "" });
  }

  private submit(): void {
    if (this.isDisabled) return;
    const latex = this.field.getValue("latex").trim();
    if (latex === "") {
      this.showNote("Type an answer first.");
      this.field.focus();
      return;
    }
    if (/\\placeholder\b/.test(latex)) {
      this.showNote("Fill in the empty box first.");
      this.field.position = 0;
      this.field.executeCommand("moveToNextPlaceholder");
      this.field.focus();
      return;
    }
    this.hideNote();
    this.post({ kind: "submit", latex: bracedAnswerLatex(latex), ...this.asciiMathPart() });
  }

  private setFocused(isFocused: boolean): void {
    if (isFocused === this.isFocused) return;
    this.isFocused = isFocused;
    this.root.classList.toggle("is-focused", isFocused);
    this.post({ kind: "focusChanged", isFocused });
  }

  /** MathLive's ASCIIMath reading of the answer, when it has one (a second form for the grader and logs). */
  private asciiMathPart(): { asciiMath?: string } {
    try {
      const asciiMath = this.field.getValue("ascii-math").trim();
      return asciiMath ? { asciiMath } : {};
    } catch {
      return {};
    }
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

// MARK: Rendering maths for reading

/** A formula in the question or feedback: MathLive's static markup, read aloud as words. */
function renderMathForReading(latex: string, isDisplay: boolean): string {
  const markup = convertLatexToMarkup(latex, { defaultMode: isDisplay ? "math" : "inline-math" });
  let spoken = latex;
  try {
    spoken = convertLatexToSpeakableText(latex) || latex;
  } catch {
    // Screen readers get the LaTeX itself.
  }
  return `<span role="img" aria-label="${escapeHTML(spoken)}">${markup}</span>`;
}

// MARK: Small helpers

function element(tagName: string, className: string): HTMLElement {
  const created = document.createElement(tagName);
  created.className = className;
  return created;
}

function button(className: string, text: string, title: string): HTMLButtonElement {
  const created = document.createElement("button");
  created.type = "button";
  created.className = className;
  created.textContent = text;
  created.title = title;
  if (!text) created.setAttribute("aria-label", title);
  return created;
}

/** Whether the student left the keyboard open last time (it starts closed). */
function readKeyboardPreference(): boolean {
  try {
    return window.localStorage.getItem(keyboardPreferenceKey) === "1";
  } catch {
    return false;
  }
}

function rememberKeyboardPreference(isOpen: boolean): void {
  try {
    window.localStorage.setItem(keyboardPreferenceKey, isOpen ? "1" : "0");
  } catch {
    // No storage (a private context): the keyboard just starts closed next time.
  }
}

const keyboardIconSVG = `<svg viewBox="0 0 20 14" width="18" height="13" aria-hidden="true"><rect x="0.75" y="0.75" width="18.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><g fill="currentColor"><rect x="3.5" y="3.5" width="2" height="2" rx="0.5"/><rect x="7" y="3.5" width="2" height="2" rx="0.5"/><rect x="10.5" y="3.5" width="2" height="2" rx="0.5"/><rect x="14" y="3.5" width="2" height="2" rx="0.5"/><rect x="5" y="8.5" width="10" height="2" rx="1"/></g></svg>`;

const feedbackSymbolSVG: Record<FeedbackResult, string> = {
  correct: `<svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="8" fill="currentColor"/><path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#0B0B0F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  almost: `<svg viewBox="0 0 16 16" width="15" height="15"><path d="M8 1.2a4.9 4.9 0 0 0-2.9 8.8c.5.4.8 1 .8 1.6v.4h4.2v-.4c0-.6.3-1.2.8-1.6A4.9 4.9 0 0 0 8 1.2z" fill="currentColor"/><rect x="5.9" y="12.9" width="4.2" height="1.6" rx="0.8" fill="currentColor"/></svg>`,
  wrong: `<svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="8" fill="currentColor"/><path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" fill="none" stroke="#0B0B0F" stroke-width="1.8" stroke-linecap="round"/></svg>`,
};

/** As CognifyMeaning's accessibility names in the app. */
const feedbackSpokenTitle: Record<FeedbackResult, string> = { correct: "Correct", almost: "Almost", wrong: "Not quite" };
