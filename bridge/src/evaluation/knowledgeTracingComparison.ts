// Scores the knowledge tracing model (knowledgeTracing/aktModel.ts) against
// the learner model on the same real answers. The learner model's predictions
// were logged before each answer; the knowledge tracing model's are worked out
// here the same way, from the answers that came before. This is the evidence
// any decision to let that model drive the app has to rest on: it was trained
// on simulated students only.

import type { AktModel, TracedAnswer } from "../knowledgeTracing/aktModel.js";
import { fewestAnswersForForecast } from "../knowledgeTracing/skillForecast.js";
import type { GradedAnswer } from "./learnerEvidence.js";
import { formatInterval, formatNumber, formatSigned, markdownTable } from "./markdownFormatting.js";
import { groupBy } from "./pilotData.js";
import { areaUnderRocCurve, brierScore, clusterBootstrapInterval, logLoss, type BootstrapInterval, type BootstrapOptions } from "./predictionMetrics.js";

type ComparedAnswer = { studentId: string; correct: boolean; knowledgeTracing: number; learnerModel: number; isConfident: boolean };

type Scores = { auroc: number | null; logLoss: number | null; brierScore: number | null; accuracy: number };

export type KnowledgeTracingComparison = {
  answers: number;
  students: number;
  knowledgeTracing: Scores;
  learnerModel: Scores;
  /** Knowledge tracing − learner model, resampling whole students. */
  aurocDifference: BootstrapInterval;
  logLossDifference: BootstrapInterval;
  /** How much of it the model was sure of, and how often it was right there. */
  confident: { share: number; accuracy: number | null };
};

/** null when no answer has both predictions. */
export function compareKnowledgeTracing(model: AktModel, answers: readonly GradedAnswer[], options: BootstrapOptions = {}): KnowledgeTracingComparison | null {
  const compared = [...groupBy(answers, (answer) => answer.studentId).values()].flatMap((own) => comparedAnswers(model, own));
  if (compared.length === 0) return null;
  const clusters = [...groupBy(compared, (answer) => answer.studentId).values()];
  const difference = (metric: (predictions: number[], outcomes: boolean[]) => number | null) => (items: readonly ComparedAnswer[]) => {
    const outcomes = items.map((item) => item.correct);
    const first = metric(items.map((item) => item.knowledgeTracing), outcomes);
    const second = metric(items.map((item) => item.learnerModel), outcomes);
    return first === null || second === null ? null : first - second;
  };
  const confident = compared.filter((answer) => answer.isConfident);
  return {
    answers: compared.length,
    students: clusters.length,
    knowledgeTracing: scores(compared, (answer) => answer.knowledgeTracing),
    learnerModel: scores(compared, (answer) => answer.learnerModel),
    aurocDifference: clusterBootstrapInterval(clusters, difference(areaUnderRocCurve), options),
    logLossDifference: clusterBootstrapInterval(clusters, difference(logLoss), options),
    confident: { share: confident.length / compared.length, accuracy: confident.length > 0 ? scores(confident, (answer) => answer.knowledgeTracing).accuracy : null },
  };
}

function comparedAnswers(model: AktModel, answers: readonly GradedAnswer[]): ComparedAnswer[] {
  const inOrder = [...answers].sort((first, second) => first.timeMilliseconds - second.timeMilliseconds || first.sourcePosition - second.sourcePosition);
  const history: TracedAnswer[] = [];
  const compared: ComparedAnswer[] = [];
  for (const answer of inOrder) {
    const skillIndex = model.skillIndex(answer.skillId);
    const itemIndex = answer.itemId === null ? undefined : model.itemIndex(answer.itemId);
    if (answer.phase === "held-out" || skillIndex === undefined || itemIndex === undefined) continue;
    if (history.length >= fewestAnswersForForecast && answer.predictedProbabilityCorrect !== null) {
      const probability = model.probability(model.readHistory(history), { skillIndex, itemIndex });
      compared.push({
        studentId: answer.studentId,
        correct: answer.correct,
        knowledgeTracing: model.calibrated(probability),
        learnerModel: answer.predictedProbabilityCorrect,
        isConfident: !model.isUnsure(probability),
      });
    }
    history.push({ skillIndex, itemIndex, correct: answer.correct });
  }
  return compared;
}

function scores(answers: readonly ComparedAnswer[], predictionOf: (answer: ComparedAnswer) => number): Scores {
  const predictions = answers.map(predictionOf);
  const outcomes = answers.map((answer) => answer.correct);
  return {
    auroc: areaUnderRocCurve(predictions, outcomes),
    logLoss: logLoss(predictions, outcomes),
    brierScore: brierScore(predictions, outcomes),
    accuracy: predictions.filter((prediction, index) => prediction >= 0.5 === outcomes[index]).length / answers.length,
  };
}

export function renderKnowledgeTracingComparison(comparison: KnowledgeTracingComparison | null, trainedOn: string): string {
  const lines = ["### Knowledge tracing against the learner model", ""];
  if (!comparison) {
    lines.push(`Nothing to compare yet: it needs answers to questions both models know, after a student's first ${fewestAnswersForForecast}.`);
    return `${lines.join("\n")}\n`;
  }
  const interval = (value: BootstrapInterval) => (value.interval ? formatInterval(value.interval, 3) : "— (too few students)");
  const row = (label: string, value: Scores) => [label, formatNumber(value.auroc, 3), formatNumber(value.logLoss, 3), formatNumber(value.brierScore, 3), formatNumber(value.accuracy * 100, 1)];
  lines.push(
    `Both models on the same ${comparison.answers} answers from ${comparison.students} students, each predicted from earlier answers only. The knowledge tracing model was trained on ${trainedOn}.`,
    "",
    markdownTable(["Predictor", "AUROC", "Log loss", "Brier", "Accuracy (%)"], [row("Knowledge tracing (AKT)", comparison.knowledgeTracing), row("Learner model", comparison.learnerModel)], [false, true, true, true, true]),
    "",
    "Knowledge tracing − learner model, student bootstrap 95%:",
    "",
    `- AUROC ${formatSigned(comparison.aurocDifference.estimate, 3)} ${interval(comparison.aurocDifference)}`,
    `- Log loss ${formatSigned(comparison.logLossDifference.estimate, 3)} ${interval(comparison.logLossDifference)} (lower is better)`,
    `- It was sure of ${formatNumber(comparison.confident.share * 100, 1)}% of them, and right on ${comparison.confident.accuracy === null ? "—" : `${formatNumber(comparison.confident.accuracy * 100, 1)}%`} of those.`,
  );
  return `${lines.join("\n")}\n`;
}
