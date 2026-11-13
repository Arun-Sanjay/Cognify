// The maths answer field's message protocol with the Swift app
// (MathAnswerField.swift). Tiny and versioned: every message the page posts
// carries `v`, the page's `ready` names the version, and a command from the
// app with another `v` is refused rather than half-understood.
//
// Page → app: posted to the "cognifyMathField" message handler (hostBridge.ts).
// App → page: window.cognifyMathField.receive(command), which answers
// { ok: true } or { ok: false, error } so the app can log a bad call.
//
// Two pages speak it. The answer field (the default) takes every command
// but renderMath. The prompt-only page (?promptOnly=1, mathPromptPage.ts)
// has no field: it takes setPrompt, to draw a question on its own, and
// renderMath, which draws one formula for the app to photograph
// (MathPromptView.swift draws maths as pictures of MathLive's rendering).
// Each page refuses the other's commands with a reason.
//
// Pure: no DOM, so the checks in scripts/tests run it under plain Node.

export const MATH_FIELD_PROTOCOL_VERSION = 1;

/** How an answer was graded (the grading is the app's; the page only shows it). */
export type FeedbackResult = "correct" | "almost" | "wrong";

export const feedbackResults: readonly FeedbackResult[] = ["correct", "almost", "wrong"];

/** What the page tells the app. `v` is added by the bridge when posting. */
export type PageMessage =
  /** The page is set up and takes commands. `height` is its content height in CSS px (= points). */
  | { kind: "ready"; protocolVersion: number; height: number }
  /**
   * The student changed the answer (not sent for the app's own setValue or
   * clear). `latex` is MathLive's, with single-digit fractions and roots
   * braced (\frac{1}{2}, not \frac12: answerLatex.ts); `asciiMath` is
   * MathLive's reading of it, when it has one.
   */
  | { kind: "valueChanged"; latex: string; asciiMath?: string; isEmpty: boolean }
  /** Return or Check, with an answer that has no empty boxes left (LaTeX as in valueChanged). */
  | { kind: "submit"; latex: string; asciiMath?: string }
  /** The page's own "I don't know" button (hidden when embedded: the app draws its own). */
  | { kind: "dontKnow" }
  /** The content height changed (a tall fraction, the keyboard opening): size the web view to it. */
  | { kind: "heightChanged"; height: number }
  /** The field gained or lost the keyboard focus (a panel must be key while it has it). */
  | { kind: "focusChanged"; isFocused: boolean }
  /**
   * Prompt-only page: renderMath's formula is drawn and stays drawn until
   * the next renderMath. The rect (CSS px from the page's top left, whole
   * numbers) holds all of it with room to spare: the app photographs the
   * rect and trims it to the ink. `baseline` is the formula's baseline,
   * measured down from the rect's top. `spokenText` is MathLive's reading of
   * it, for VoiceOver.
   */
  | { kind: "mathRendered"; requestId: string; x: number; y: number; width: number; height: number; baseline: number; spokenText: string }
  /** Prompt-only page: renderMath's LaTeX couldn't be drawn (MathLive can't read it). The app keeps its plain-text version. */
  | { kind: "mathFailed"; requestId: string; error: string };

/** What the app tells the page. */
export type HostCommand =
  /** The question above the field: Markdown with $…$ / $$…$$ maths. Null or empty hides it. */
  | { kind: "setPrompt"; markdown: string | null }
  /** Replaces the answer (a saved draft). Doesn't echo a valueChanged. */
  | { kind: "setValue"; latex: string }
  | { kind: "focus" }
  /** Empties the answer and takes away any feedback (a new question). */
  | { kind: "clear" }
  /** Read-only while grading, or once the answer is final; the buttons and keyboard too. */
  | { kind: "setDisabled"; disabled: boolean }
  /**
   * Tints the field by the result; outside embedded mode `text` (Markdown with
   * maths) shows under it. A null result takes the feedback away. When the
   * student edits the answer the page takes the tint away itself (the answer
   * is no longer the one checked) and keeps the words.
   */
  | { kind: "showFeedback"; result: FeedbackResult | null; text: string }
  /**
   * Prompt-only page: draws one formula alone, in black on the transparent
   * page (the app uses it as a mask and colours it itself), at `fontSize`
   * CSS px, in display style or inline (text) style; then posts mathRendered
   * with where it is, or mathFailed. One at a time: a second waits for the first.
   */
  | { kind: "renderMath"; requestId: string; latex: string; isDisplay: boolean; fontSize: number };

/** The commands the prompt-only page takes; the answer field takes every other one. */
export const promptOnlyCommandKinds: readonly HostCommand["kind"][] = ["setPrompt", "renderMath"];

/** A formula's size limits for renderMath, in CSS px. */
export const renderMathFontSizeRange = { minimum: 6, maximum: 200, fallback: 15 } as const;

export type ParsedHostCommand = { ok: true; command: HostCommand } | { ok: false; error: string };

/**
 * Checks a command from the app. Unknown kinds, a wrong `v` and fields of
 * the wrong type are refused with a reason; optional fields get their
 * defaults (a showFeedback without text has empty text).
 */
export function parseHostCommand(input: unknown): ParsedHostCommand {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "a command must be an object" };
  }
  const message = input as Record<string, unknown>;
  if (message.v !== undefined && message.v !== MATH_FIELD_PROTOCOL_VERSION) {
    return { ok: false, error: `unsupported protocol version ${JSON.stringify(message.v)} (the page speaks ${MATH_FIELD_PROTOCOL_VERSION})` };
  }
  switch (message.kind) {
    case "setPrompt": {
      const markdown = message.markdown ?? null;
      if (markdown !== null && typeof markdown !== "string") return { ok: false, error: "setPrompt.markdown must be a string or null" };
      return { ok: true, command: { kind: "setPrompt", markdown } };
    }
    case "setValue":
      if (typeof message.latex !== "string") return { ok: false, error: "setValue.latex must be a string" };
      return { ok: true, command: { kind: "setValue", latex: message.latex } };
    case "focus":
      return { ok: true, command: { kind: "focus" } };
    case "clear":
      return { ok: true, command: { kind: "clear" } };
    case "setDisabled":
      if (typeof message.disabled !== "boolean") return { ok: false, error: "setDisabled.disabled must be true or false" };
      return { ok: true, command: { kind: "setDisabled", disabled: message.disabled } };
    case "showFeedback": {
      const result = message.result ?? null;
      if (result !== null && !feedbackResults.includes(result as FeedbackResult)) {
        return { ok: false, error: `showFeedback.result must be one of ${feedbackResults.join(", ")} or null` };
      }
      const text = message.text ?? "";
      if (typeof text !== "string") return { ok: false, error: "showFeedback.text must be a string" };
      return { ok: true, command: { kind: "showFeedback", result: result as FeedbackResult | null, text } };
    }
    case "renderMath": {
      if (typeof message.requestId !== "string" || message.requestId === "") return { ok: false, error: "renderMath.requestId must be a non-empty string" };
      if (typeof message.latex !== "string" || message.latex.trim() === "") return { ok: false, error: "renderMath.latex must be a non-empty string" };
      const isDisplay = message.isDisplay ?? false;
      if (typeof isDisplay !== "boolean") return { ok: false, error: "renderMath.isDisplay must be true or false" };
      const fontSize = message.fontSize ?? renderMathFontSizeRange.fallback;
      if (typeof fontSize !== "number" || !Number.isFinite(fontSize) || fontSize < renderMathFontSizeRange.minimum || fontSize > renderMathFontSizeRange.maximum) {
        return { ok: false, error: `renderMath.fontSize must be a number from ${renderMathFontSizeRange.minimum} to ${renderMathFontSizeRange.maximum}` };
      }
      return { ok: true, command: { kind: "renderMath", requestId: message.requestId, latex: message.latex.trim(), isDisplay, fontSize } };
    }
    default:
      return { ok: false, error: `unknown command ${JSON.stringify(message.kind)}` };
  }
}

/** A command a page won't run: logged (the web inspector shows it) and answered with the reason. */
export function refuseCommand(error: string, input: unknown): { ok: false; error: string } {
  console.error(`[cognify-mathfield] refused a command: ${error}`, input);
  return { ok: false, error };
}

/** Options read once from the page's URL query (they don't change while it's loaded). */
export type PageOptions = {
  /** `debug=1`: every message to the app is also logged to the console, so the page can be tried in a browser. */
  logsMessages: boolean;
  /**
   * `embedded=1`: the app draws "I don't know" and the feedback itself (the
   * practice card), so the page hides its own and keeps only the field's tint.
   */
  isEmbedded: boolean;
  /** `demo=1`: starts with a sample question, to look at the page without the app. */
  showsDemoPrompt: boolean;
  /**
   * `promptOnly=1`: no answer field, Check, keyboard or I don't know: the
   * page draws a question on its own (setPrompt) or one formula for the app
   * to photograph (renderMath). mathPromptPage.ts.
   */
  isPromptOnly: boolean;
};

export function parsePageOptions(search: string): PageOptions {
  const query = new URLSearchParams(search);
  const isOn = (name: string) => ["1", "true", "yes", ""].includes(query.get(name)?.trim().toLowerCase() ?? "off");
  return { logsMessages: isOn("debug"), isEmbedded: isOn("embedded"), showsDemoPrompt: isOn("demo"), isPromptOnly: isOn("promptOnly") };
}
