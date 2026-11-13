// Runs every item's verify block through the CAS (grading/verifyChecks.ts): the item's own
// answer for typed items, every choice for mcq. The results feed the validator (failing
// items are errors; each skill needs three passing items) and graph:check's --item view.

import type { CheckResult, CheckStatus } from "../grading/cas.js";
import { checkVerifyBlock } from "../grading/verifyChecks.js";
import type { Item } from "./types.js";

export interface ItemVerification {
  itemId: string;
  status: CheckStatus;
  message: string;
  /** Per choice, for mcq items. */
  choices?: CheckResult[];
  milliseconds: number;
}

/** An item whose check takes longer than this gets a warning: graph:check must stay fast. */
export const slowItemMilliseconds = 1000;

export function verifyItem(item: Item): ItemVerification {
  const started = performance.now();
  if (item.uncheckable) {
    return { itemId: item.id, status: "invalid", message: "the verify block, answer or a choice has errors (reported above)", milliseconds: 0 };
  }
  // The item id seeds every sample point, so the verdict is the same on every run.
  const result = checkVerifyBlock(item.verify, item.answer, item.choices, { seed: item.id });
  return {
    itemId: item.id,
    status: result.status,
    message: result.message,
    choices: result.choices,
    milliseconds: Math.round(performance.now() - started),
  };
}

export function verifyItems(items: readonly Item[]): Map<string, ItemVerification> {
  const results = new Map<string, ItemVerification>();
  for (const item of items) {
    if (results.has(item.id)) continue; // a duplicate id is reported by the validator
    results.set(item.id, verifyItem(item));
  }
  return results;
}
