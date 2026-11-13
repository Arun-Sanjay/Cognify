// The maths answer field page (mathfield.html), built with the canvas into
// canvas-web/dist and served to MathAnswerField.swift through the same
// cognify-canvas://app/ scheme. Everything it needs ships in dist: MathLive's
// fonts come with its CSS (Vite bundles them), its sounds are copied to
// dist/mathlive/sounds (vite.config.ts). Nothing reaches a CDN.
//
// Query: ?embedded=1 (the practice card draws its own "I don't know" and
// feedback), ?debug=1 (log every message to the console), ?demo=1 (a sample
// question, to look at the page in a browser), ?promptOnly=1 (no answer
// field: a question on its own, or one formula at a time for the app to
// photograph; mathPromptPage.ts).

import "mathlive/static.css";
import "./mathfield.css";
import { MathfieldElement } from "mathlive";
import { makeHostPoster } from "./hostBridge.ts";
import { MathFieldPage } from "./mathFieldPage.ts";
import { MathPromptPage } from "./mathPromptPage.ts";
import { MATH_FIELD_PROTOCOL_VERSION, parsePageOptions } from "./protocol.ts";

declare global {
  interface Window {
    /** The app's way in: window.cognifyMathField.receive({ kind: "setPrompt", … }). */
    cognifyMathField?: { protocolVersion: number; receive: (command: unknown) => { ok: boolean; error?: string } };
  }
}

// Before the first field exists (MathLive reads these once).
// Fonts: the bundled CSS declares them and sets --ML__static-fonts, so
// MathLive never fetches its own; null makes sure of it.
MathfieldElement.fontsDirectory = null;
// An absolute URL: MathLive resolves relative ones against its script's
// address, which it finds by parsing a stack trace, and WebKit's stack
// format on a custom scheme defeats that.
MathfieldElement.soundsDirectory = new URL("./mathlive/sounds", window.location.href).href;
// Only the "plonk" for a key that does nothing; no click per key (Cognify talks, it shouldn't tick).
MathfieldElement.keypressSound = null;

const options = parsePageOptions(window.location.search);
const root = document.getElementById("root")!;
const poster = makeHostPoster({ logsMessages: options.logsMessages });

if (options.isPromptOnly) {
  // No field: nothing waits for <math-field>; start() loads the maths fonts first.
  const page = new MathPromptPage(root, options, poster);
  window.cognifyMathField = { protocolVersion: MATH_FIELD_PROTOCOL_VERSION, receive: (command) => page.receive(command) };
  if (options.showsDemoPrompt) {
    page.setPrompt("Which of these equals $\\dfrac{x^2-1}{x-1}$ when $x \\ne 1$?\n\n$$x + 1$$");
  }
  void page.start();
} else {
  const page = new MathFieldPage(root, options, poster);
  window.cognifyMathField = { protocolVersion: MATH_FIELD_PROTOCOL_VERSION, receive: (command) => page.receive(command) };
  if (options.showsDemoPrompt) {
    page.setPrompt("Simplify $\\dfrac{x^2-1}{x-1}$ for $x \\ne 1$.\n\nType **your answer**; the keyboard button has fractions, powers and roots.");
  }
  void customElements.whenDefined("math-field").then(() => page.start());
}
