// The FSRS rating of a review answer (plan §6.2 "Ratings": wrong Again,
// right with a hint Hard, clean Good; the learning contract adds Easy for
// right and fast). Code grades, so the rating comes from the grade, never
// from the student saying how hard it felt.

import type { ItemKind } from "../learner/learnerTypes.js";
import type { AnswerVerdict, ReviewRating } from "../learning/learningProtocol.js";

/**
 * At or under this long, a clean right answer is Easy *(my design; tune with
 * the pilot)*: about what a student who knows the method needs to read the
 * question and write the answer, longer for the kinds with more to type.
 */
export const fastAnswerMilliseconds: Readonly<Record<ItemKind, number | null>> = Object.freeze({
  mcq: 20_000,
  numeric: 30_000,
  expression: 45_000,
  solutions: 45_000,
  interval: 45_000,
  matrix: 60_000,
  // Code doesn't grade worked solutions, so they are never reviewed.
  worked: null,
});

export function reviewRatingFor(input: {
  verdict: AnswerVerdict;
  /** The highest hint level given before the answer (0 for none). */
  hintsUsed: number;
  timeTakenMs: number | null;
  itemKind: ItemKind;
}): ReviewRating {
  if (input.verdict !== "correct") return "again";
  if (input.hintsUsed > 0) return "hard";
  const fast = fastAnswerMilliseconds[input.itemKind];
  if (fast !== null && input.timeTakenMs !== null && input.timeTakenMs <= fast) return "easy";
  return "good";
}
