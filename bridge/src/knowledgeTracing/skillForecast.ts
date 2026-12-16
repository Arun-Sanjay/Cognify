// The knowledge tracing model's second opinion on one skill: how likely the
// student is to get a question on it right, or that it isn't sure.
//
// It never decides anything. Mastery, gaps, what comes next and reviews stay
// with the learner model (learner/), because this model has only ever seen
// simulated students. `evaluationCli learner-model --knowledge-tracing` scores
// the two on the same real answers; that comparison, not this file, is what
// could change it.

import type { EvidenceRecord } from "../learner/learnerTypes.js";
import type { AktModel, TracedAnswer } from "./aktModel.js";

/** Below this many answers it would mostly be repeating the average student. */
export const fewestAnswersForForecast = 5;

export type SkillForecastResult =
  | { kind: "forecast"; probability: number; isConfident: boolean; answersUsed: number }
  | { kind: "not-covered" }
  | { kind: "too-few-answers"; answersUsed: number };

/** The evidence the model can read, oldest first: known skills and items, the placement's held-out question left out. */
export function tracedAnswers(model: AktModel, evidence: readonly Pick<EvidenceRecord, "skillId" | "itemId" | "phase" | "gradedCorrectness">[]): TracedAnswer[] {
  return evidence.flatMap((row) => {
    const skillIndex = model.skillIndex(row.skillId);
    const itemIndex = model.itemIndex(row.itemId);
    if (row.phase === "held-out" || skillIndex === undefined || itemIndex === undefined) return [];
    return [{ skillIndex, itemIndex, correct: row.gradedCorrectness >= 0.5 }];
  });
}

/** The average over the skill's questions, so one question's wording doesn't decide it. */
export function forecastSkill(
  model: AktModel,
  input: { skillId: string; itemIds: readonly string[]; evidence: Parameters<typeof tracedAnswers>[1] },
): SkillForecastResult {
  const skillIndex = model.skillIndex(input.skillId);
  const itemIndexes = input.itemIds.map((itemId) => model.itemIndex(itemId)).filter((index) => index !== undefined);
  if (skillIndex === undefined || itemIndexes.length === 0) return { kind: "not-covered" };
  const history = model.readHistory(tracedAnswers(model, input.evidence));
  const answersUsed = history.answers.length;
  if (answersUsed < fewestAnswersForForecast) return { kind: "too-few-answers", answersUsed };
  const mean = itemIndexes.reduce((sum, itemIndex) => sum + model.probability(history, { skillIndex, itemIndex }), 0) / itemIndexes.length;
  return { kind: "forecast", probability: model.calibrated(mean), isConfident: !model.isUnsure(mean), answersUsed };
}
