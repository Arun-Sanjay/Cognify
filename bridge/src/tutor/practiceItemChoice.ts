// Which of a skill's practice items to put on screen next.
//
// Items come from the engine, never from Claude (plan §6.5: a tool call
// would also cost a silence on the 5.5 models). The rules:
// - checks, reviews, probes and retrieval need an item the student hasn't
//   seen this session (a review "always uses a fresh item", §6.2), and one
//   never seen at all is better;
// - teaching items (worked examples, guided practice, your-turn problems)
//   prefer fresh ones but may reuse when a skill has run out;
// - a your-turn problem is near-identical to the one just shown: the same
//   skill and difficulty, a different item (rule 10);
// - an example shown while another item is open must not share its answer,
//   or the example would give that answer away (and the answer guard would
//   hold its sentences).

import { cleanLatex } from "../grading/latexNotation.js";
import { compareStrings } from "../learner/graphView.js";
import type { TutorPracticeItem } from "./tutorTypes.js";

export const itemPurposes = [
  "quick-win",
  "review",
  "worked-example",
  "guided",
  "independent-check",
  "your-turn",
  "probe",
  "no-help-check",
  "retrieval",
] as const;
/** What an item is on screen for; decides how fresh and how hard it should be. */
export type ItemPurpose = (typeof itemPurposes)[number];

/** Purposes whose evidence must come from a problem not seen earlier in the session. */
const purposesNeedingUnusedItem: ReadonlySet<ItemPurpose> = new Set(["review", "independent-check", "probe", "no-help-check", "retrieval"]);

/** The difficulty each purpose aims for (1 easy … 3 hard) when the items allow it. */
const preferredDifficulty: Readonly<Record<ItemPurpose, number>> = Object.freeze({
  "quick-win": 1,
  probe: 1,
  "worked-example": 1,
  guided: 2,
  "independent-check": 2,
  review: 2,
  "no-help-check": 2,
  retrieval: 2,
  "your-turn": 2,
});

export type PracticeItemChoiceInput = {
  items: readonly TutorPracticeItem[];
  purpose: ItemPurpose;
  /** Items already on screen this session. */
  usedThisSession: ReadonlySet<string>;
  /** Items seen in earlier sessions. */
  seenBefore?: ReadonlySet<string>;
  /** The item a your-turn problem or an example should resemble (same difficulty, never the same item). */
  like?: TutorPracticeItem;
  /** Items to avoid entirely (the one open on screen, the one just walked through). */
  excludedItemIds?: ReadonlySet<string>;
  /** An item whose answer the chosen one must not share. */
  differentAnswerFrom?: TutorPracticeItem;
};

/** The best item for the purpose, or undefined when the skill has none left that may be used. */
export function choosePracticeItem(input: PracticeItemChoiceInput): TutorPracticeItem | undefined {
  const seenBefore = input.seenBefore ?? new Set<string>();
  const targetDifficulty = input.like?.difficulty ?? preferredDifficulty[input.purpose];
  const forbiddenAnswer = input.differentAnswerFrom ? normalisedAnswer(input.differentAnswerFrom.answerLatex) : undefined;
  const candidates = input.items.filter(
    (item) =>
      item.itemId !== input.like?.itemId &&
      !input.excludedItemIds?.has(item.itemId) &&
      (forbiddenAnswer === undefined || normalisedAnswer(item.answerLatex) !== forbiddenAnswer) &&
      (!purposesNeedingUnusedItem.has(input.purpose) || !input.usedThisSession.has(item.itemId)),
  );
  // Freshness first (never seen, then not seen today, then anything), then closeness in difficulty, then ID.
  const freshness = (item: TutorPracticeItem) => (input.usedThisSession.has(item.itemId) ? 2 : seenBefore.has(item.itemId) ? 1 : 0);
  return [...candidates].sort(
    (first, second) =>
      freshness(first) - freshness(second) ||
      Math.abs(first.difficulty - targetDifficulty) - Math.abs(second.difficulty - targetDifficulty) ||
      first.difficulty - second.difficulty ||
      compareStrings(first.itemId, second.itemId),
  )[0];
}

/** Answers compared as written, without spacing, dollar signs or a leading "x =" style label. */
function normalisedAnswer(answerLatex: string): string {
  return cleanLatex(answerLatex).replace(/\s+/g, "").replace(/^[A-Za-z]=/, "");
}
