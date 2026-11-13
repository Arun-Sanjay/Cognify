// Reads the learner model's exported evidence and measures how well it
// predicts answers (plan §10, "Numbers to report"):
// - placement validity: AUROC on the held-out question of each placement
//   test (graded, never used to update the model; plan §6.2 step 6);
// - next-answer prediction: AUROC, log loss, Brier score and calibration of
//   pPredBefore, the model's P(correct) made before each answer, against the
//   "global average" baseline.
//
// The learner model (plan §6.2, Phase 3) isn't built yet, so this fixes the
// export it has to write; docs/evaluation/data-and-analysis.md documents it.
// One record per graded answer, as JSON Lines, a JSON array or CSV:
//
//   {"studentId":"S07","time":"2027-01-14T10:31:05Z","skillId":"CALC.INT.PARTS",
//    "itemId":"calc-int-parts-03","phase":"tutor","c":1,"pPredBefore":0.62}
//
// pPredBefore must be the probability of a *correct answer to this item*
// (with the item's guess and slip folded in), not P(skill mastered): that is
// what an answer can confirm or refute.

import { normalizeHeaderName, parseCsv } from "./csvTable.js";
import { groupBy } from "./pilotData.js";
import {
  areaUnderRocCurve,
  brierScore,
  calibrationTable,
  clusterBootstrapInterval,
  deLongAuroc,
  deLongComparison,
  DEFAULT_BOOTSTRAP_RESAMPLES,
  DEFAULT_BOOTSTRAP_SEED,
  globalAverageBaseline,
  logLoss,
  type BootstrapInterval,
  type BootstrapOptions,
  type CalibrationTable,
  type DeLongAuroc,
  type DeLongComparison,
} from "./predictionMetrics.js";

export const EVIDENCE_PHASES = ["diagnostic", "tutor", "review", "probe", "held-out"] as const;
export type EvidencePhase = (typeof EVIDENCE_PHASES)[number];

export interface GradedAnswer {
  /** Where the record was in the file (line for JSONL and CSV, position for a JSON array). */
  sourcePosition: number;
  studentId: string;
  /** Milliseconds since the epoch, for ordering. */
  timeMilliseconds: number;
  skillId: string;
  itemId: string | null;
  phase: EvidencePhase;
  /** The graded probability the answer was correct (plan §6.2 `c`): 1 right, 0 wrong or "I don't know", in between for soft grades. */
  gradedCorrectness: number;
  /** Right when `c` ≥ 0.5: AUROC and the scores need a yes/no outcome. */
  correct: boolean;
  /** The model's P(correct) before the answer; null when the record has none. */
  predictedProbabilityCorrect: number | null;
}

export interface EvidenceProblem {
  sourcePosition: number;
  message: string;
}

export interface LearnerEvidence {
  answers: GradedAnswer[];
  problems: EvidenceProblem[];
}

/** Field names the reader accepts, after `normalizeHeaderName` (so camelCase and snake_case both work). */
const FIELD_ALIASES: Record<string, readonly string[]> = {
  studentId: ["student_id", "student", "participant_id", "learner_id"],
  // recorded_at: the learner store's own name (EvidenceRecord.recordedAt), so its rows read as they are.
  time: ["time", "timestamp", "answered_at", "created_at", "recorded_at"],
  skillId: ["skill_id", "node_id", "node", "skill"],
  itemId: ["item_id", "item"],
  phase: ["phase"],
  gradedCorrectness: ["c", "graded_correctness", "outcome", "correct"],
  predictedProbabilityCorrect: ["p_pred_before", "predicted_probability_correct", "p_correct_before"],
};

export function parseLearnerEvidence(text: string, fileName: string): LearnerEvidence {
  const records = readRecords(text, fileName);
  const answers: GradedAnswer[] = [];
  const problems: EvidenceProblem[] = [...records.problems];
  for (const { sourcePosition, fields } of records.records) {
    const field = (name: keyof typeof FIELD_ALIASES): unknown => {
      for (const alias of FIELD_ALIASES[name]) if (fields.has(alias)) return fields.get(alias);
      return undefined;
    };
    const recordProblems: string[] = [];
    const studentId = asText(field("studentId"));
    if (!studentId) recordProblems.push("no studentId");
    const timeText = asText(field("time"));
    const timeMilliseconds = timeText ? Date.parse(timeText) : Number.NaN;
    if (Number.isNaN(timeMilliseconds)) recordProblems.push(`time "${timeText ?? ""}" isn't an ISO 8601 date and time`);
    const skillId = asText(field("skillId"));
    if (!skillId) recordProblems.push("no skillId");
    const phase = normalizePhase(asText(field("phase")));
    if (!phase) recordProblems.push(`phase must be one of ${EVIDENCE_PHASES.join(", ")}, got "${asText(field("phase")) ?? ""}"`);
    const gradedCorrectness = readCorrectness(field("gradedCorrectness"));
    if (gradedCorrectness === null) recordProblems.push(`c must be a number from 0 to 1 (or correct/wrong), got "${String(field("gradedCorrectness") ?? "")}"`);
    const predictionValue = field("predictedProbabilityCorrect");
    let predictedProbabilityCorrect: number | null = null;
    if (predictionValue !== undefined && predictionValue !== null && predictionValue !== "") {
      const prediction = Number(predictionValue);
      if (!(prediction >= 0 && prediction <= 1)) recordProblems.push(`pPredBefore must be from 0 to 1, got "${String(predictionValue)}"`);
      else predictedProbabilityCorrect = prediction;
    }
    if (recordProblems.length > 0) {
      problems.push({ sourcePosition, message: recordProblems.join("; ") });
      continue;
    }
    answers.push({
      sourcePosition,
      studentId: studentId!,
      timeMilliseconds,
      skillId: skillId!,
      itemId: asText(field("itemId")),
      phase: phase!,
      gradedCorrectness: gradedCorrectness!,
      correct: gradedCorrectness! >= 0.5,
      predictedProbabilityCorrect,
    });
  }
  return { answers, problems };
}

function readRecords(text: string, fileName: string): { records: { sourcePosition: number; fields: Map<string, unknown> }[]; problems: EvidenceProblem[] } {
  const normalizedFields = (object: Record<string, unknown>): Map<string, unknown> =>
    new Map(Object.entries(object).map(([key, value]) => [normalizeHeaderName(key), value]));
  const problems: EvidenceProblem[] = [];
  if (fileName.toLowerCase().endsWith(".csv")) {
    const table = parseCsv(text);
    const header = table.header.map(normalizeHeaderName);
    return {
      records: table.records.map((record) => ({
        sourcePosition: record.lineNumber,
        fields: new Map(header.map((name, index) => [name, (record.fields[index] ?? "").trim()])),
      })),
      problems,
    };
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) throw new Error("expected a JSON array of evidence records");
    const records = parsed.flatMap((value, index) => {
      if (value && typeof value === "object" && !Array.isArray(value)) return [{ sourcePosition: index + 1, fields: normalizedFields(value as Record<string, unknown>) }];
      problems.push({ sourcePosition: index + 1, message: "not an object" });
      return [];
    });
    return { records, problems };
  }
  const records: { sourcePosition: number; fields: Map<string, unknown> }[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      const value: unknown = JSON.parse(line);
      if (value && typeof value === "object" && !Array.isArray(value)) records.push({ sourcePosition: index + 1, fields: normalizedFields(value as Record<string, unknown>) });
      else problems.push({ sourcePosition: index + 1, message: "not a JSON object" });
    } catch {
      problems.push({ sourcePosition: index + 1, message: "not valid JSON" });
    }
  });
  return { records, problems };
}

function asText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function normalizePhase(text: string | null): EvidencePhase | null {
  if (!text) return null;
  const normalized = text.toLowerCase().replace(/[\s_]+/g, "-");
  if (normalized === "heldout") return "held-out";
  return (EVIDENCE_PHASES as readonly string[]).includes(normalized) ? (normalized as EvidencePhase) : null;
}

function readCorrectness(value: unknown): number | null {
  if (typeof value === "boolean") return value ? 1 : 0;
  const text = asText(value)?.toLowerCase();
  if (!text) return null;
  if (["correct", "right", "true", "yes"].includes(text)) return 1;
  // "I don't know" counts as wrong (plan §6.2: c = 0, which stops guessing).
  if (["wrong", "incorrect", "false", "no", "dont_know", "dont-know", "idk", "i don't know"].includes(text)) return 0;
  const number = Number(text);
  return number >= 0 && number <= 1 ? number : null;
}

// ── Evaluation ──────────────────────────────────────────────────────────────

export interface PredictionScores {
  answers: number;
  students: number;
  correctRate: number;
  auroc: DeLongAuroc | null;
  /** Resamples students, so many answers from one student don't pass for independent evidence. */
  aurocStudentBootstrap: BootstrapInterval;
  logLoss: number | null;
  brierScore: number | null;
  calibration: CalibrationTable | null;
}

export interface ModelAgainstBaseline {
  /** DeLong's paired test, model − baseline. Treats answers as independent. */
  aurocDeLong: DeLongComparison | null;
  /** Student-level bootstrap intervals for model − baseline (negative is better for the two losses). */
  aurocDifference: BootstrapInterval;
  logLossDifference: BootstrapInterval;
  brierDifference: BootstrapInterval;
}

export interface PhaseScores {
  phase: EvidencePhase;
  answers: number;
  correctRate: number;
  auroc: number | null;
  logLoss: number | null;
  brierScore: number | null;
}

export interface LearnerModelEvaluation {
  answersRead: number;
  students: number;
  /** Graded answers with no pPredBefore: they can't be scored and are left out. */
  answersWithoutPrediction: number;
  /** Placement validity: held-out answers only. Null when there are none. */
  heldOut: PredictionScores | null;
  /** Every other scored answer. Null when there are none. */
  nextAnswer: {
    model: PredictionScores;
    baseline: PredictionScores;
    /** Log loss of always predicting the overall right-answer rate, computed after the fact (a stricter, in-hindsight yardstick). */
    hindsightBaseRateLogLoss: number | null;
    comparison: ModelAgainstBaseline;
  } | null;
  byPhase: PhaseScores[];
  bootstrap: { resamples: number; seed: number };
}

interface ScoredAnswer {
  studentId: string;
  correct: boolean;
  prediction: number;
  baselinePrediction: number;
}

export function evaluateLearnerModel(answers: readonly GradedAnswer[], bootstrapOptions: BootstrapOptions = {}): LearnerModelEvaluation {
  const resamples = bootstrapOptions.resamples ?? DEFAULT_BOOTSTRAP_RESAMPLES;
  const seed = bootstrapOptions.seed ?? DEFAULT_BOOTSTRAP_SEED;
  const options = { ...bootstrapOptions, resamples, seed };
  const scored = answers.filter((answer) => answer.predictedProbabilityCorrect !== null);
  const inTimeOrder = [...scored].sort((first, second) => first.timeMilliseconds - second.timeMilliseconds || first.sourcePosition - second.sourcePosition);

  const heldOutAnswers = inTimeOrder.filter((answer) => answer.phase === "held-out");
  const nextAnswerAnswers = inTimeOrder.filter((answer) => answer.phase !== "held-out");
  const baselinePredictions = globalAverageBaseline(nextAnswerAnswers.map((answer) => answer.correct));
  const toScored = (answer: GradedAnswer, index: number, baseline: readonly number[]): ScoredAnswer => ({
    studentId: answer.studentId,
    correct: answer.correct,
    prediction: answer.predictedProbabilityCorrect!,
    baselinePrediction: baseline[index] ?? 0.5,
  });
  const heldOutScored = heldOutAnswers.map((answer, index) => toScored(answer, index, []));
  const nextAnswerScored = nextAnswerAnswers.map((answer, index) => toScored(answer, index, baselinePredictions));

  let nextAnswer: LearnerModelEvaluation["nextAnswer"] = null;
  if (nextAnswerScored.length > 0) {
    const clusters = [...groupBy(nextAnswerScored, (answer) => answer.studentId).values()];
    const difference = (metric: (predictions: number[], outcomes: boolean[]) => number | null) => (items: readonly ScoredAnswer[]) => {
      const outcomes = items.map((item) => item.correct);
      const modelValue = metric(items.map((item) => item.prediction), outcomes);
      const baselineValue = metric(items.map((item) => item.baselinePrediction), outcomes);
      return modelValue === null || baselineValue === null ? null : modelValue - baselineValue;
    };
    const outcomes = nextAnswerScored.map((answer) => answer.correct);
    const overallRate = outcomes.filter(Boolean).length / outcomes.length;
    nextAnswer = {
      model: predictionScores(nextAnswerScored, (answer) => answer.prediction, options),
      baseline: predictionScores(nextAnswerScored, (answer) => answer.baselinePrediction, options),
      hindsightBaseRateLogLoss: logLoss(outcomes.map(() => overallRate), outcomes),
      comparison: {
        aurocDeLong: deLongComparison(
          nextAnswerScored.map((answer) => answer.prediction),
          nextAnswerScored.map((answer) => answer.baselinePrediction),
          outcomes,
        ),
        aurocDifference: clusterBootstrapInterval(clusters, difference(areaUnderRocCurve), options),
        logLossDifference: clusterBootstrapInterval(clusters, difference(logLoss), options),
        brierDifference: clusterBootstrapInterval(clusters, difference(brierScore), options),
      },
    };
  }

  const byPhase: PhaseScores[] = [];
  for (const phase of EVIDENCE_PHASES) {
    const phaseAnswers = scored.filter((answer) => answer.phase === phase);
    if (phaseAnswers.length === 0) continue;
    const predictions = phaseAnswers.map((answer) => answer.predictedProbabilityCorrect!);
    const outcomes = phaseAnswers.map((answer) => answer.correct);
    byPhase.push({
      phase,
      answers: phaseAnswers.length,
      correctRate: outcomes.filter(Boolean).length / outcomes.length,
      auroc: areaUnderRocCurve(predictions, outcomes),
      logLoss: logLoss(predictions, outcomes),
      brierScore: brierScore(predictions, outcomes),
    });
  }

  return {
    answersRead: answers.length,
    students: new Set(answers.map((answer) => answer.studentId)).size,
    answersWithoutPrediction: answers.length - scored.length,
    heldOut: heldOutScored.length > 0 ? predictionScores(heldOutScored, (answer) => answer.prediction, options) : null,
    nextAnswer,
    byPhase,
    bootstrap: { resamples, seed },
  };
}

function predictionScores(answers: readonly ScoredAnswer[], predictionOf: (answer: ScoredAnswer) => number, options: BootstrapOptions): PredictionScores {
  const predictions = answers.map(predictionOf);
  const outcomes = answers.map((answer) => answer.correct);
  const clusters = [...groupBy(answers, (answer) => answer.studentId).values()];
  return {
    answers: answers.length,
    students: clusters.length,
    correctRate: outcomes.filter(Boolean).length / outcomes.length,
    auroc: deLongAuroc(predictions, outcomes),
    aurocStudentBootstrap: clusterBootstrapInterval(clusters, (items) => areaUnderRocCurve(items.map(predictionOf), items.map((item) => item.correct)), options),
    logLoss: logLoss(predictions, outcomes),
    brierScore: brierScore(predictions, outcomes),
    calibration: calibrationTable(predictions, outcomes, 10, "uniform"),
  };
}
