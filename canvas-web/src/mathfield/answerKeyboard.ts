// The compact maths keyboard under the field (keys in answerKeyboardLayout.ts).
//
// Our own keys rather than MathLive's virtual keyboard: MathLive's is a
// full-width panel fixed to the bottom of the window, sized for a phone; this
// one sits in the page's flow, so the web view grows by exactly its height
// (heightChanged) and it fits a card in the island.
//
// A key never takes the focus: its pointerdown is cancelled, so the caret
// stays where it was in the field and the key acts there.

import { convertLatexToMarkup, type MathfieldElement } from "mathlive";
import { answerKeyboardRows, type AnswerKey } from "./answerKeyboardLayout.ts";

export function buildAnswerKeyboard(field: MathfieldElement): HTMLElement {
  const keyboard = document.createElement("div");
  keyboard.className = "mf-keyboard";
  keyboard.setAttribute("role", "group");
  keyboard.setAttribute("aria-label", "Maths keyboard");
  for (const row of answerKeyboardRows) {
    const rowElement = document.createElement("div");
    rowElement.className = "mf-keyboard-row";
    for (const key of row) rowElement.append(buildKey(key, field));
    keyboard.append(rowElement);
  }
  return keyboard;
}

function buildKey(key: AnswerKey, field: MathfieldElement): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = ["mf-key", key.isSecondary ? "is-secondary" : "", key.drawsLabelSmall ? "is-small-math" : ""].filter(Boolean).join(" ");
  if (key.columnSpan !== undefined) button.style.gridColumn = `span ${key.columnSpan}`;
  button.dataset.key = key.id;
  button.title = key.title;
  button.setAttribute("aria-label", key.title);
  if (key.labelIsText) {
    button.textContent = key.label;
  } else {
    // MathLive's static renderer: drawn markup, no editing machinery.
    button.innerHTML = `<span class="mf-key-math" aria-hidden="true">${convertLatexToMarkup(key.label)}</span>`;
  }
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => pressKey(key, field));
  return button;
}

function pressKey(key: AnswerKey, field: MathfieldElement): void {
  if (field.readOnly) return;
  field.focus();
  if (key.insert !== undefined) {
    field.insert(key.insert, { format: "latex", selectionMode: "placeholder", focus: true, scrollIntoView: true });
  } else if (key.command !== undefined) {
    field.executeCommand(key.command);
  }
}
