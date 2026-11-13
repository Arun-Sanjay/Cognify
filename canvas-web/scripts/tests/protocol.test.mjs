// The maths field's message protocol (src/mathfield/protocol.ts): what the
// page accepts from the app, and the options it reads from its URL.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MATH_FIELD_PROTOCOL_VERSION, parseHostCommand, parsePageOptions, promptOnlyCommandKinds, refuseCommand } from "../../src/mathfield/protocol.ts";

const accepted = (input) => {
  const parsed = parseHostCommand(input);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);
  return parsed.command;
};
const refusal = (input) => {
  const parsed = parseHostCommand(input);
  assert.equal(parsed.ok, false, `expected ${JSON.stringify(input)} to be refused`);
  return parsed.error;
};

test("the protocol is version 1", () => {
  assert.equal(MATH_FIELD_PROTOCOL_VERSION, 1);
});

test("every command the app sends is understood", () => {
  assert.deepEqual(accepted({ v: 1, kind: "setPrompt", markdown: "Solve $x+1=2$" }), { kind: "setPrompt", markdown: "Solve $x+1=2$" });
  assert.deepEqual(accepted({ kind: "setPrompt", markdown: null }), { kind: "setPrompt", markdown: null });
  assert.deepEqual(accepted({ kind: "setValue", latex: "\\frac{1}{2}" }), { kind: "setValue", latex: "\\frac{1}{2}" });
  assert.deepEqual(accepted({ kind: "focus" }), { kind: "focus" });
  assert.deepEqual(accepted({ kind: "clear" }), { kind: "clear" });
  assert.deepEqual(accepted({ kind: "setDisabled", disabled: true }), { kind: "setDisabled", disabled: true });
  assert.deepEqual(accepted({ kind: "showFeedback", result: "almost", text: "Nearly: check the sign." }), { kind: "showFeedback", result: "almost", text: "Nearly: check the sign." });
});

test("optional fields get their defaults", () => {
  assert.deepEqual(accepted({ kind: "setPrompt" }), { kind: "setPrompt", markdown: null });
  assert.deepEqual(accepted({ kind: "showFeedback", result: "correct" }), { kind: "showFeedback", result: "correct", text: "" });
  assert.deepEqual(accepted({ kind: "showFeedback", result: null }), { kind: "showFeedback", result: null, text: "" });
  assert.deepEqual(accepted({ kind: "showFeedback" }), { kind: "showFeedback", result: null, text: "" });
});

test("another protocol version is refused, not half-understood", () => {
  assert.match(refusal({ v: 2, kind: "focus" }), /unsupported protocol version 2/);
  assert.match(refusal({ v: "1", kind: "focus" }), /unsupported protocol version "1"/);
});

test("unknown commands and wrong field types are refused with a reason", () => {
  assert.match(refusal({ kind: "submit" }), /unknown command "submit"/);
  assert.match(refusal({}), /unknown command undefined/);
  assert.match(refusal(null), /must be an object/);
  assert.match(refusal("focus"), /must be an object/);
  assert.match(refusal([{ kind: "focus" }]), /must be an object/);
  assert.match(refusal({ kind: "setPrompt", markdown: 3 }), /markdown must be a string or null/);
  assert.match(refusal({ kind: "setValue" }), /latex must be a string/);
  assert.match(refusal({ kind: "setDisabled", disabled: "yes" }), /disabled must be true or false/);
  assert.match(refusal({ kind: "showFeedback", result: "right" }), /result must be one of correct, almost, wrong or null/);
  assert.match(refusal({ kind: "showFeedback", result: "wrong", text: 5 }), /text must be a string/);
});

test("page options come from the URL query", () => {
  const none = { logsMessages: false, isEmbedded: false, showsDemoPrompt: false, isPromptOnly: false };
  assert.deepEqual(parsePageOptions(""), none);
  assert.deepEqual(parsePageOptions("?embedded=1"), { ...none, isEmbedded: true });
  assert.deepEqual(parsePageOptions("?debug=1&demo=true"), { ...none, logsMessages: true, showsDemoPrompt: true });
  assert.deepEqual(parsePageOptions("?debug"), { ...none, logsMessages: true });
  assert.deepEqual(parsePageOptions("?debug=0&embedded=no"), none);
  assert.deepEqual(parsePageOptions("?promptOnly=1"), { ...none, isPromptOnly: true });
  assert.deepEqual(parsePageOptions("?promptOnly=0&demo=1"), { ...none, showsDemoPrompt: true });
});

test("renderMath: a formula for the prompt-only page, with its defaults", () => {
  assert.deepEqual(accepted({ v: 1, kind: "renderMath", requestId: "f1", latex: " x^2 ", isDisplay: true, fontSize: 16 }), {
    kind: "renderMath",
    requestId: "f1",
    latex: "x^2",
    isDisplay: true,
    fontSize: 16,
  });
  assert.deepEqual(accepted({ kind: "renderMath", requestId: "f2", latex: "\\frac{1}{2}" }), {
    kind: "renderMath",
    requestId: "f2",
    latex: "\\frac{1}{2}",
    isDisplay: false,
    fontSize: 15,
  });
});

test("renderMath refuses a missing id, empty LaTeX and sizes out of range", () => {
  assert.match(refusal({ kind: "renderMath", latex: "x" }), /requestId must be a non-empty string/);
  assert.match(refusal({ kind: "renderMath", requestId: "", latex: "x" }), /requestId must be a non-empty string/);
  assert.match(refusal({ kind: "renderMath", requestId: "f", latex: "  " }), /latex must be a non-empty string/);
  assert.match(refusal({ kind: "renderMath", requestId: "f", latex: "x", isDisplay: "yes" }), /isDisplay must be true or false/);
  assert.match(refusal({ kind: "renderMath", requestId: "f", latex: "x", fontSize: 2 }), /fontSize must be a number from 6 to 200/);
  assert.match(refusal({ kind: "renderMath", requestId: "f", latex: "x", fontSize: Number.NaN }), /fontSize must be a number/);
  assert.match(refusal({ kind: "renderMath", requestId: "f", latex: "x", fontSize: "15" }), /fontSize must be a number/);
});

test("the prompt-only page takes setPrompt and renderMath, the field page everything else", () => {
  assert.deepEqual([...promptOnlyCommandKinds].sort(), ["renderMath", "setPrompt"]);
});

test("a refused command answers with its reason", () => {
  const originalError = console.error;
  const logged = [];
  console.error = (...parts) => logged.push(parts.join(" "));
  try {
    assert.deepEqual(refuseCommand("no stage here", { kind: "renderMath" }), { ok: false, error: "no stage here" });
  } finally {
    console.error = originalError;
  }
  assert.match(logged[0], /refused a command: no stage here/);
});
