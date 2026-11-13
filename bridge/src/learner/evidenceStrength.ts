// How much one graded answer says about whether the student knows a skill
// (plan §6.2 "Evidence strength").
//
// With guess G = P(correct | not known) and slip S = P(wrong | known), a
// graded correctness c in 0…1 (soft when Claude grades worked steps) has
//
//   P(answer | known)     = c(1−S) + (1−c)S
//   P(answer | not known) = cG + (1−c)(1−G)
//   LR = P(answer | known) / P(answer | not known)
//
// so the odds of "known" are multiplied by LR (BKT's observation step), and
// placement adds log LR to a skill's log-odds. c = 1 and c = 0 give textbook
// BKT; c = 0.5 gives LR = 1 whatever G and S are, so an undecided grade moves
// nothing. "I don't know" is graded c = 0, which makes guessing pointless.

import type { AttemptOutcome, GuessSlip, ItemKind } from "./learnerTypes.js";

/** A typed answer checked by the CAS: hard to guess, and a slip is a careless error. */
const casCheckedTypedAnswer = Object.freeze({ guess: 0.03, slip: 0.12 });

/**
 * Plan §6.2's starting values. Slips are higher than textbook BKT because
 * ALEKS measured a 19% median careless-error rate; MCQ's guess is one in four
 * options; a worked solution graded by Claude slips more, because Claude
 * grades every step.
 */
export const defaultGuessSlipByItemKind: Readonly<Record<ItemKind, GuessSlip>> = Object.freeze({
  mcq: Object.freeze({ guess: 0.25, slip: 0.1 }),
  numeric: casCheckedTypedAnswer,
  expression: casCheckedTypedAnswer,
  solutions: casCheckedTypedAnswer,
  interval: casCheckedTypedAnswer,
  matrix: casCheckedTypedAnswer,
  worked: Object.freeze({ guess: 0.03, slip: 0.18 }),
});

/** An item's own values (an MCQ with 5 options guesses 0.2), each optional. */
export type GuessSlipOverride = { guess?: number | null; slip?: number | null };

/** The item kind's G and S, with the item's own values where it has them. */
export function guessSlipForItem(
  itemKind: ItemKind,
  override: GuessSlipOverride | undefined,
  guessSlipByItemKind: Readonly<Record<ItemKind, GuessSlip>> = defaultGuessSlipByItemKind,
): GuessSlip {
  const kindValues = guessSlipByItemKind[itemKind];
  if (!kindValues) throw new RangeError(`unknown item kind "${itemKind}"`);
  const guessSlip = { guess: override?.guess ?? kindValues.guess, slip: override?.slip ?? kindValues.slip };
  assertValidGuessSlip(guessSlip, `item kind ${itemKind}`);
  return guessSlip;
}

/**
 * G and S must be strictly between 0 and 1 (0 or 1 makes one answer certain
 * proof, LR 0 or ∞), and G + S < 1, or a correct answer would be no evidence
 * of knowing (the model is only identifiable then).
 */
export function assertValidGuessSlip(guessSlip: GuessSlip, context = "item"): void {
  const { guess, slip } = guessSlip;
  if (!(guess > 0 && guess < 1)) throw new RangeError(`${context}: guess must be between 0 and 1, got ${guess}`);
  if (!(slip > 0 && slip < 1)) throw new RangeError(`${context}: slip must be between 0 and 1, got ${slip}`);
  if (guess + slip >= 1) throw new RangeError(`${context}: guess + slip must be below 1, got ${guess + slip}`);
}

/**
 * The c to record for an attempt: "I don't know" is always 0; correct and
 * incorrect default to 1 and 0 (answer key and CAS grade exactly); a partial
 * answer, or a Claude-graded one, needs its c given.
 */
export function gradedCorrectnessForOutcome(outcome: AttemptOutcome, gradedCorrectness?: number): number {
  if (outcome === "dont-know") return 0;
  const value = gradedCorrectness ?? (outcome === "correct" ? 1 : outcome === "incorrect" ? 0 : undefined);
  if (value === undefined) throw new RangeError("a partial answer needs its graded correctness (c)");
  if (!(value >= 0 && value <= 1)) throw new RangeError(`graded correctness must be between 0 and 1, got ${value}`);
  // A record that says "correct" with c 0.2 would train the model on a contradiction.
  if (outcome === "correct" && value <= 0.5) throw new RangeError(`a correct answer needs c above 0.5, got ${value}`);
  if (outcome === "incorrect" && value >= 0.5) throw new RangeError(`an incorrect answer needs c below 0.5, got ${value}`);
  return value;
}

/** P(this answer | the student knows the skill) = c(1−S) + (1−c)S. */
export function likelihoodIfKnown(gradedCorrectness: number, guessSlip: GuessSlip): number {
  return gradedCorrectness * (1 - guessSlip.slip) + (1 - gradedCorrectness) * guessSlip.slip;
}

/** P(this answer | the student doesn't know it) = cG + (1−c)(1−G). */
export function likelihoodIfNotKnown(gradedCorrectness: number, guessSlip: GuessSlip): number {
  return gradedCorrectness * guessSlip.guess + (1 - gradedCorrectness) * (1 - guessSlip.guess);
}

/** LR = [c(1−S) + (1−c)S] / [cG + (1−c)(1−G)]. */
export function likelihoodRatio(gradedCorrectness: number, guessSlip: GuessSlip): number {
  return likelihoodIfKnown(gradedCorrectness, guessSlip) / likelihoodIfNotKnown(gradedCorrectness, guessSlip);
}

/** ln LR: positive for evidence of knowing, negative against, 0 for none. */
export function logLikelihoodRatio(gradedCorrectness: number, guessSlip: GuessSlip): number {
  return Math.log(likelihoodRatio(gradedCorrectness, guessSlip));
}

/** P(correct) = p(1−S) + (1−p)G: the model's prediction for an attempt (pPredBefore). */
export function predictedCorrectProbability(probabilityKnown: number, guessSlip: GuessSlip): number {
  return probabilityKnown * (1 - guessSlip.slip) + (1 - probabilityKnown) * guessSlip.guess;
}
