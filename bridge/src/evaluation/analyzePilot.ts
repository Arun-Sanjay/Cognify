// The pilot's statistics (plan §10): a within-subject crossover in which each
// participant learns one topic with Cognify and a matched topic "the usual
// way", in counterbalanced order. pilotReport.ts turns the result into the
// Markdown results section.
//
// What is computed, and why (the analysis plan in
// docs/evaluation/data-and-analysis.md says the same in prose):
// - Scores become percentages of each topic's maximum, so two topics marked
//   out of different totals can be compared.
// - The primary outcome is the gain in percentage points (post − pre) on each
//   topic, and the primary comparison is the within-participant difference,
//   Cognify − usual: its mean with a 95% CI, Cohen's dz with a 95% CI (the
//   plan's headline number), the paired t test, and the Wilcoxon signed-rank
//   test as a check that doesn't assume normal differences.
// - Hake's normalized gain is reported per condition both ways the literature
//   does (class-average ⟨g⟩ and the mean of students' g), because readers from
//   physics education expect it. It is not the primary outcome: it is
//   undefined at a perfect pre-test and unstable near one, and Nissen et al.
//   (2018) showed it is biased towards students with high pre-tests.
// - The crossover checks (Hills & Armitage 1979): the period-adjusted effect,
//   the period effect, the carryover (sequence) check and, per track, the
//   topic check. These say whether order or topic could explain the result.
// - The delayed post-test (1–2 weeks later) gives retention.

import { groupBy, type PilotCondition, type PilotScoreRow } from "./pilotData.js";
import {
  classNormalizedGain,
  hakeNormalizedGain,
  mean,
  normalizedChange,
  pairedCohensDz,
  pairedTTest,
  sampleStandardDeviation,
  twoSampleTTest,
  wilcoxonSignedRankTest,
  type ClassNormalizedGain,
  type PairedEffectSize,
  type PairedTTestResult,
  type StatisticOrReason,
  type TwoSampleTTestResult,
  type WilcoxonSignedRankResult,
} from "./stats.js";

/** One participant's results on one topic, on the percent scale. */
export interface TopicOutcomes {
  topic: string;
  period: 1 | 2;
  prePercent: number;
  postPercent: number;
  /** post − pre, in percentage points. The primary outcome. */
  gainPoints: number;
  /** Hake's g; null when the pre-test was already full marks. */
  hakeGain: number | null;
  /** Marx & Cummings's c; null only at the floor or ceiling on both tests. */
  normalizedChange: number | null;
  delayedPercent: number | null;
  /** delayed − pre, in percentage points: what was still there 1–2 weeks later. */
  delayedGainPoints: number | null;
  /** delayed − post, in percentage points: how much of the post-test was lost (usually ≤ 0). */
  retentionChangePoints: number | null;
}

/** A participant with one row in each condition, the unit of the paired analysis. */
export interface CrossoverParticipant {
  participantId: string;
  track: string;
  cognify: TopicOutcomes;
  usual: TopicOutcomes;
  /** Which condition came in period 1: the participant's sequence. */
  firstCondition: PilotCondition;
}

export type PilotOutcomeName =
  | "prePercent"
  | "postPercent"
  | "gainPoints"
  | "hakeGain"
  | "normalizedChange"
  | "delayedPercent"
  | "delayedGainPoints"
  | "retentionChangePoints";

export const PRIMARY_OUTCOME: PilotOutcomeName = "gainPoints";

export const OUTCOME_LABELS: Record<PilotOutcomeName, string> = {
  prePercent: "Pre-test (%)",
  postPercent: "Post-test (%)",
  gainPoints: "Gain, post − pre (points)",
  hakeGain: "Normalized gain g",
  normalizedChange: "Normalized change c",
  delayedPercent: "Delayed post-test (%)",
  delayedGainPoints: "Delayed − pre (points)",
  retentionChangePoints: "Delayed − post (points)",
};

/** The same outcomes as a phrase for running text. */
export const OUTCOME_DESCRIPTIONS: Record<PilotOutcomeName, string> = {
  prePercent: "the pre-test score in percent",
  postPercent: "the post-test score in percent",
  gainPoints: "the gain from pre- to post-test, in percentage points",
  hakeGain: "Hake's normalized gain",
  normalizedChange: "Marx and Cummings's normalized change",
  delayedPercent: "the delayed post-test score in percent",
  delayedGainPoints: "the gain from pre- to delayed post-test, in percentage points",
  retentionChangePoints: "the change from post- to delayed post-test, in percentage points",
};

export interface PairedOutcomeComparison {
  outcome: PilotOutcomeName;
  /** Participants with the outcome defined in both conditions. */
  pairs: number;
  meanCognify: number | null;
  meanUsual: number | null;
  /** Cognify − usual. */
  tTest: StatisticOrReason<PairedTTestResult>;
  effectSize: StatisticOrReason<PairedEffectSize>;
  wilcoxon: StatisticOrReason<WilcoxonSignedRankResult>;
}

export interface SpreadSummary {
  count: number;
  mean: number | null;
  standardDeviation: number | null;
}

export interface ConditionSummary {
  condition: PilotCondition;
  /** Everyone with a row in this condition, including participants missing the other one. */
  participants: number;
  prePercent: SpreadSummary;
  postPercent: SpreadSummary;
  gainPoints: SpreadSummary;
  delayedPercent: SpreadSummary;
  normalizedGain: ClassNormalizedGain;
}

export interface CrossoverChecks {
  outcome: PilotOutcomeName;
  cognifyFirstCount: number;
  usualFirstCount: number;
  /**
   * Hills & Armitage's period-adjusted effect, Cognify − usual: half the
   * difference in period differences (period 1 − period 2) between the two
   * sequences. It stays unbiased when the sequences are unequal in size or
   * one period is easier, which the plain paired mean does not.
   */
  periodAdjustedEffect: { estimate: number; lower: number; upper: number; pValue: number; degreesOfFreedom: number } | { reason: string };
  /** Period 1 − period 2, the same for both conditions; it includes any topic difference when topic order is fixed. */
  periodEffect: { estimate: number; lower: number; upper: number; pValue: number } | { reason: string };
  /**
   * Compares each participant's two-topic total between the sequences. A
   * difference would mean carryover (learning with Cognify first changing
   * the second topic) or groups that weren't alike. Low-powered by nature:
   * read it as a flag, never as a reason to change the analysis (Freeman 1989).
   */
  carryover: StatisticOrReason<TwoSampleTTestResult>;
}

export interface TopicCheck {
  track: string;
  /** The track's two topics, alphabetical. */
  firstTopic: string;
  secondTopic: string;
  cognifyOnFirstTopicCount: number;
  cognifyOnSecondTopicCount: number;
  /**
   * Half the difference in Cognify − usual between those who had Cognify on
   * the first topic and those who had it on the second: how much easier the
   * first topic was to gain on (positive) than the second.
   */
  topicEffect: { estimate: number; lower: number; upper: number; pValue: number } | { reason: string };
  /** True when everyone did the topics in the same order, so this is the period check again. */
  confoundedWithPeriod: boolean;
}

export interface TrackAnalysis {
  track: string;
  participants: number;
  completeParticipants: number;
  cognifyFirstCount: number;
  usualFirstCount: number;
  primary: PairedOutcomeComparison;
  delayed: PairedOutcomeComparison;
  normalizedGainByCondition: Record<PilotCondition, ClassNormalizedGain>;
  topicCheck: TopicCheck | null;
}

export interface PilotAnalysis {
  confidenceLevel: number;
  rowsRead: number;
  participants: number;
  completeParticipants: number;
  incompleteParticipantIds: string[];
  /** Complete participants with a delayed score in both conditions. */
  participantsWithBothDelayed: number;
  conditionSummaries: ConditionSummary[];
  /** Cognify − usual on the pre-test: near zero when the topics' tests were matched. */
  preTestBalance: PairedOutcomeComparison;
  /** The post-test, the primary gain, and both normalized gains. */
  comparisons: PairedOutcomeComparison[];
  delayedComparisons: PairedOutcomeComparison[];
  crossover: CrossoverChecks;
  topicChecks: TopicCheck[];
  tracks: TrackAnalysis[];
}

export function topicOutcomes(row: PilotScoreRow): TopicOutcomes {
  const percent = (score: number): number => (100 * score) / row.maximumScore;
  const prePercent = percent(row.preScore);
  const postPercent = percent(row.postScore);
  const delayedPercent = row.delayedScore === null ? null : percent(row.delayedScore);
  return {
    topic: row.topic,
    period: row.period,
    prePercent,
    postPercent,
    gainPoints: postPercent - prePercent,
    hakeGain: hakeNormalizedGain(row.preScore, row.postScore, row.maximumScore),
    normalizedChange: normalizedChange(row.preScore, row.postScore, row.maximumScore),
    delayedPercent,
    delayedGainPoints: delayedPercent === null ? null : delayedPercent - prePercent,
    retentionChangePoints: delayedPercent === null ? null : delayedPercent - postPercent,
  };
}

/** Pairs each participant's two rows. Rows must already have passed `parsePilotSheet`'s checks. */
export function crossoverParticipants(rows: readonly PilotScoreRow[]): CrossoverParticipant[] {
  const participants: CrossoverParticipant[] = [];
  for (const [participantId, participantRows] of groupBy(rows, (row) => row.participantId)) {
    const cognifyRow = participantRows.find((row) => row.condition === "cognify");
    const usualRow = participantRows.find((row) => row.condition === "usual");
    if (participantRows.length !== 2 || !cognifyRow || !usualRow) continue;
    participants.push({
      participantId,
      track: cognifyRow.track,
      cognify: topicOutcomes(cognifyRow),
      usual: topicOutcomes(usualRow),
      firstCondition: cognifyRow.period === 1 ? "cognify" : "usual",
    });
  }
  return participants;
}

export function comparePairedOutcome(
  participants: readonly CrossoverParticipant[],
  outcome: PilotOutcomeName,
  confidenceLevel = 0.95,
): PairedOutcomeComparison {
  const cognifyValues: number[] = [];
  const usualValues: number[] = [];
  for (const participant of participants) {
    const cognifyValue = participant.cognify[outcome];
    const usualValue = participant.usual[outcome];
    if (cognifyValue === null || usualValue === null) continue;
    cognifyValues.push(cognifyValue);
    usualValues.push(usualValue);
  }
  const differences = cognifyValues.map((cognifyValue, index) => cognifyValue - usualValues[index]);
  return {
    outcome,
    pairs: differences.length,
    meanCognify: cognifyValues.length > 0 ? mean(cognifyValues) : null,
    meanUsual: usualValues.length > 0 ? mean(usualValues) : null,
    tTest: pairedTTest(differences, confidenceLevel),
    effectSize: pairedCohensDz(differences, confidenceLevel),
    wilcoxon: wilcoxonSignedRankTest(differences),
  };
}

export function analyzePilot(rows: readonly PilotScoreRow[], confidenceLevel = 0.95): PilotAnalysis {
  const participants = crossoverParticipants(rows);
  const allParticipantIds = [...new Set(rows.map((row) => row.participantId))];
  const completeIds = new Set(participants.map((participant) => participant.participantId));
  const compare = (outcome: PilotOutcomeName): PairedOutcomeComparison => comparePairedOutcome(participants, outcome, confidenceLevel);

  const tracks = [...groupBy(rows, (row) => row.track).entries()].map(([track, trackRows]) =>
    analyzeTrack(track, trackRows, participants.filter((participant) => participant.track === track), confidenceLevel),
  );

  return {
    confidenceLevel,
    rowsRead: rows.length,
    participants: allParticipantIds.length,
    completeParticipants: participants.length,
    incompleteParticipantIds: allParticipantIds.filter((participantId) => !completeIds.has(participantId)),
    participantsWithBothDelayed: participants.filter((participant) => participant.cognify.delayedPercent !== null && participant.usual.delayedPercent !== null).length,
    conditionSummaries: (["cognify", "usual"] as const).map((condition) => summarizeCondition(condition, rows)),
    preTestBalance: compare("prePercent"),
    comparisons: (["postPercent", "gainPoints", "hakeGain", "normalizedChange"] as const).map(compare),
    delayedComparisons: (["delayedPercent", "delayedGainPoints", "retentionChangePoints"] as const).map(compare),
    crossover: crossoverChecks(participants, PRIMARY_OUTCOME, confidenceLevel),
    topicChecks: tracks.map((track) => track.topicCheck).filter((check): check is TopicCheck => check !== null),
    tracks,
  };
}

function analyzeTrack(
  track: string,
  trackRows: readonly PilotScoreRow[],
  trackParticipants: readonly CrossoverParticipant[],
  confidenceLevel: number,
): TrackAnalysis {
  const normalizedGainFor = (condition: PilotCondition): ClassNormalizedGain =>
    classNormalizedGain(trackRows.filter((row) => row.condition === condition).map(rowScores));
  return {
    track,
    participants: new Set(trackRows.map((row) => row.participantId)).size,
    completeParticipants: trackParticipants.length,
    cognifyFirstCount: trackParticipants.filter((participant) => participant.firstCondition === "cognify").length,
    usualFirstCount: trackParticipants.filter((participant) => participant.firstCondition === "usual").length,
    primary: comparePairedOutcome(trackParticipants, PRIMARY_OUTCOME, confidenceLevel),
    delayed: comparePairedOutcome(trackParticipants, "delayedPercent", confidenceLevel),
    normalizedGainByCondition: { cognify: normalizedGainFor("cognify"), usual: normalizedGainFor("usual") },
    topicCheck: topicCheck(track, trackParticipants, PRIMARY_OUTCOME, confidenceLevel),
  };
}

function rowScores(row: PilotScoreRow): { preScore: number; postScore: number; maximumScore: number } {
  return { preScore: row.preScore, postScore: row.postScore, maximumScore: row.maximumScore };
}

function summarizeCondition(condition: PilotCondition, rows: readonly PilotScoreRow[]): ConditionSummary {
  const conditionRows = rows.filter((row) => row.condition === condition);
  const outcomes = conditionRows.map(topicOutcomes);
  return {
    condition,
    participants: new Set(conditionRows.map((row) => row.participantId)).size,
    prePercent: spread(outcomes.map((outcome) => outcome.prePercent)),
    postPercent: spread(outcomes.map((outcome) => outcome.postPercent)),
    gainPoints: spread(outcomes.map((outcome) => outcome.gainPoints)),
    delayedPercent: spread(outcomes.map((outcome) => outcome.delayedPercent).filter((value): value is number => value !== null)),
    normalizedGain: classNormalizedGain(conditionRows.map(rowScores)),
  };
}

function spread(values: readonly number[]): SpreadSummary {
  return {
    count: values.length,
    mean: values.length > 0 ? mean(values) : null,
    standardDeviation: values.length > 1 ? sampleStandardDeviation(values) : null,
  };
}

function outcomeDifference(participant: CrossoverParticipant, outcome: PilotOutcomeName): number | null {
  const cognifyValue = participant.cognify[outcome];
  const usualValue = participant.usual[outcome];
  return cognifyValue === null || usualValue === null ? null : cognifyValue - usualValue;
}

/** Half of a two-sample comparison: crossover effects are half the difference between the sequences. */
function halved(result: StatisticOrReason<TwoSampleTTestResult>): { estimate: number; lower: number; upper: number; pValue: number } | { reason: string } {
  if (!result.ok) return { reason: result.reason };
  return {
    estimate: result.result.meanDifference / 2,
    lower: result.result.meanDifferenceInterval.lower / 2,
    upper: result.result.meanDifferenceInterval.upper / 2,
    pValue: result.result.pValue,
  };
}

export function crossoverChecks(participants: readonly CrossoverParticipant[], outcome: PilotOutcomeName, confidenceLevel = 0.95): CrossoverChecks {
  const differencesBySequence = (firstCondition: PilotCondition): number[] =>
    participants
      .filter((participant) => participant.firstCondition === firstCondition)
      .map((participant) => outcomeDifference(participant, outcome))
      .filter((difference): difference is number => difference !== null);
  const totalsBySequence = (firstCondition: PilotCondition): number[] =>
    participants
      .filter((participant) => participant.firstCondition === firstCondition)
      .map((participant) => {
        const cognifyValue = participant.cognify[outcome];
        const usualValue = participant.usual[outcome];
        return cognifyValue === null || usualValue === null ? null : cognifyValue + usualValue;
      })
      .filter((total): total is number => total !== null);

  const cognifyFirstDifferences = differencesBySequence("cognify");
  const usualFirstDifferences = differencesBySequence("usual");
  // Period difference (period 1 − period 2) is the Cognify − usual difference for the Cognify-first
  // sequence and its negative for the other; half their between-sequence difference is the effect.
  const periodDifferenceComparison = twoSampleTTest(
    cognifyFirstDifferences,
    usualFirstDifferences.map((difference) => -difference),
    "pooled",
    confidenceLevel,
  );
  const periodAdjustedEffect = periodDifferenceComparison.ok
    ? {
        estimate: periodDifferenceComparison.result.meanDifference / 2,
        lower: periodDifferenceComparison.result.meanDifferenceInterval.lower / 2,
        upper: periodDifferenceComparison.result.meanDifferenceInterval.upper / 2,
        pValue: periodDifferenceComparison.result.pValue,
        degreesOfFreedom: periodDifferenceComparison.result.degreesOfFreedom,
      }
    : { reason: periodDifferenceComparison.reason };

  return {
    outcome,
    cognifyFirstCount: participants.filter((participant) => participant.firstCondition === "cognify").length,
    usualFirstCount: participants.filter((participant) => participant.firstCondition === "usual").length,
    periodAdjustedEffect,
    periodEffect: halved(twoSampleTTest(cognifyFirstDifferences, usualFirstDifferences, "pooled", confidenceLevel)),
    carryover: twoSampleTTest(totalsBySequence("cognify"), totalsBySequence("usual"), "pooled", confidenceLevel),
  };
}

/**
 * Within one track, does the topic that got Cognify matter? Compares the
 * Cognify − usual difference between participants who had Cognify on each
 * topic. Null when the track doesn't have exactly two topics among its
 * complete participants.
 */
export function topicCheck(
  track: string,
  trackParticipants: readonly CrossoverParticipant[],
  outcome: PilotOutcomeName,
  confidenceLevel = 0.95,
): TopicCheck | null {
  const topics = [...new Set(trackParticipants.flatMap((participant) => [participant.cognify.topic, participant.usual.topic]))].sort();
  if (topics.length !== 2) return null;
  const [firstTopic, secondTopic] = topics;
  const differencesWithCognifyOn = (topic: string): number[] =>
    trackParticipants
      .filter((participant) => participant.cognify.topic === topic)
      .map((participant) => outcomeDifference(participant, outcome))
      .filter((difference): difference is number => difference !== null);
  const firstTopicPeriods = new Set(
    trackParticipants.map((participant) => (participant.cognify.topic === firstTopic ? participant.cognify.period : participant.usual.period)),
  );
  return {
    track,
    firstTopic,
    secondTopic,
    cognifyOnFirstTopicCount: trackParticipants.filter((participant) => participant.cognify.topic === firstTopic).length,
    cognifyOnSecondTopicCount: trackParticipants.filter((participant) => participant.cognify.topic === secondTopic).length,
    topicEffect: halved(twoSampleTTest(differencesWithCognifyOn(firstTopic), differencesWithCognifyOn(secondTopic), "pooled", confidenceLevel)),
    confoundedWithPeriod: firstTopicPeriods.size === 1,
  };
}
