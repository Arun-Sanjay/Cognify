// Tuning the placement test by simulation (plan §6.2: the starting values
// are "my design, tuned by simulation"; §10 "Before any students").
//
// A coordinate search: each stage tries a few values of one group of
// parameters, everything else held at the best found so far, on the same
// simulated students (common random numbers, placementSimulation.ts), and
// keeps the winner for the next stage. A stage marked `reportOnly` is run
// with the chosen settings to show a rule's cost or a risk, and never
// changes the choice (the plan's two-in-a-row strand rule, for example, is a
// teaching decision, not a number to optimize away).
//
// The choice rule, written for the acceptance line (plan §9 Phase 3, and the
// task's aim of ≥ 85% accuracy):
//   1. feasible: every profile's mean accuracy on classified skills ≥ 85%;
//   2. among feasible settings, the highest mean classified share; but the
//      current value (the plan's, or an earlier stage's) stays unless a
//      setting beats it by more than a point, because smaller differences
//      are within the simulation's noise and a plan value shouldn't change
//      on noise; within that point, fewer questions, then higher accuracy;
//   3. if none is feasible, the highest worst-profile accuracy.
// So accuracy is a floor, and classification is what is pushed.

import { learnerModelParameters, type LearnerModelParameterOverrides, type LearnerModelParameters } from "../learnerParameters.js";
import { placementParameters, type PlacementParameterOverrides, type PlacementParameters } from "../placement.js";
import {
  routePriorScenario,
  runPlacementSimulation,
  targetAccuracy,
  type CohortMember,
  type PriorScenario,
  type ProfileSummary,
} from "./placementSimulation.js";

/** One setting to try, as overrides on top of the best settings so far. */
export type TuningCandidate = {
  label: string;
  model?: LearnerModelParameterOverrides;
  placement?: PlacementParameterOverrides;
  priors?: PriorScenario;
};

export type TuningStage = {
  name: string;
  /** What the stage asks, for the report. */
  question: string;
  candidates: readonly TuningCandidate[];
  /** Run with the chosen settings for the report; never changes them. */
  reportOnly?: boolean;
};

export type TuningSettings = {
  model: LearnerModelParameterOverrides;
  placement: PlacementParameterOverrides;
};

export type EvaluatedCandidate = {
  candidate: TuningCandidate;
  modelParameters: LearnerModelParameters;
  placementParameters: PlacementParameters;
  profiles: ProfileSummary[];
  overall: ProfileSummary;
  feasible: boolean;
  milliseconds: number;
};

export type StageResult = {
  stage: TuningStage;
  evaluated: EvaluatedCandidate[];
  /** The winner's index; null for a report-only stage. */
  chosenIndex: number | null;
};

export type TuningResult = {
  stages: StageResult[];
  chosen: TuningSettings;
  modelParameters: LearnerModelParameters;
  placementParameters: PlacementParameters;
};

/**
 * Where the search starts: the plan's values (§6.2), written out in full so a
 * run doesn't depend on what the code's defaults are now (they are the last
 * tuning's result). The level-1 budget of 10 is this module's own starting
 * point: the plan says only that the test has two levels.
 */
export const planStartingSettings: TuningSettings = Object.freeze({
  model: { placementPropagation: { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 } },
  placement: {
    maxQuestions: 30,
    shortlistSize: 15,
    classifiedShareToStop: 0.85,
    minimumInformationGainBits: 0.05,
    informationGainStopAfterQuestions: 15,
    maxSameStrandInARow: 2,
    clusterLevel: { maxQuestions: 10, shortlistSize: 15 },
    selection: "information-gain",
    heldOutQuestion: true,
  },
});

/** The stages the CLI runs, in order. */
export function defaultTuningStages(): TuningStage[] {
  const propagation: TuningCandidate[] = [];
  for (const maxHops of [3, 5]) {
    for (const kappa of [0.4, 0.6, 0.8, 1]) {
      for (const gammaPerHop of [0.5, 0.7, 0.85, 1]) {
        propagation.push({ label: `κ ${kappa}, γ ${gammaPerHop}, ${maxHops} hops`, model: { placementPropagation: { kappa, gammaPerHop, maxHops } } });
      }
    }
  }
  return [
    {
      name: "propagation",
      question: "How far should one answer's evidence spread (placement κ, γ, hops)?",
      candidates: propagation,
    },
    {
      name: "shortlist",
      question: "How many skills nearest p = 0.5 should be scored for each question?",
      candidates: [5, 15, 30, 60].map((shortlistSize) => ({ label: `${shortlistSize} skills`, placement: { shortlistSize } })),
    },
    {
      name: "selection",
      question: "Score questions by expected bits (the plan) or by expected newly classified skills?",
      candidates: [
        { label: "information gain (bits)", placement: { selection: "information-gain" } },
        { label: "classification gain (skills)", placement: { selection: "classification-gain" } },
      ],
    },
    {
      name: "cluster level",
      question: "How many of the questions should go to level 1 (topic clusters) before level 2 (skills)?",
      candidates: [0, 5, 10, 15].map((maxQuestions) => ({
        label: maxQuestions === 0 ? "skills only" : `${maxQuestions} cluster questions`,
        placement: { clusterLevel: { maxQuestions } },
      })),
    },
    {
      name: "stopping",
      question: "When should the test stop early (classified share; minimum expected gain after question 15)?",
      candidates: [0.8, 0.85, 0.9].flatMap((classifiedShareToStop) =>
        [0.02, 0.05, 0.1].map((minimumInformationGainBits) => ({
          label: `stop at ${Math.round(classifiedShareToStop * 100)}% classified, gain < ${minimumInformationGainBits}`,
          placement: { classifiedShareToStop, minimumInformationGainBits },
        })),
      ),
    },
    {
      name: "strand rule",
      question: "What does the plan's \"no more than 2 in a row from one strand\" rule cost? (kept as the plan says)",
      reportOnly: true,
      candidates: [1, 2, 3, 30].map((maxSameStrandInARow) => ({
        label: maxSameStrandInARow === 30 ? "no limit" : `at most ${maxSameStrandInARow} in a row`,
        placement: { maxSameStrandInARow },
      })),
    },
    {
      name: "priors",
      question: "How much do the route priors matter, and how badly does a wrong route mapping hurt?",
      reportOnly: true,
      candidates: [
        { label: "route priors", priors: routePriorScenario },
        { label: "route priors, noise σ 0.5 (log-odds)", priors: { name: "noise 0.5", mode: "route", noiseSd: 0.5 } },
        { label: "route priors, noise σ 1.0", priors: { name: "noise 1.0", mode: "route", noiseSd: 1 } },
        { label: "route priors, noise σ 1.5", priors: { name: "noise 1.5", mode: "route", noiseSd: 1.5 } },
        { label: "flat priors (0.5 everywhere)", priors: { name: "flat", mode: "flat", noiseSd: 0 } },
      ],
    },
    {
      name: "question budget",
      question: "How many questions would 75% classified take with these settings?",
      reportOnly: true,
      candidates: [20, 30, 40, 50].map((maxQuestions) => ({ label: `${maxQuestions} questions`, placement: { maxQuestions } })),
    },
  ];
}

/** Runs the stages in order on one cohort; `onCandidate` reports progress (the CLI prints it to stderr). */
export function tunePlacement(input: {
  cohort: readonly CohortMember[];
  seed: number;
  stages: readonly TuningStage[];
  start?: TuningSettings;
  onCandidate?: (stage: TuningStage, evaluated: EvaluatedCandidate) => void;
}): TuningResult {
  let best: TuningSettings = { model: input.start?.model ?? {}, placement: input.start?.placement ?? {} };
  const results: StageResult[] = [];
  for (const stage of input.stages) {
    const evaluated = stage.candidates.map((candidate) => {
      const result = evaluateCandidate(input.cohort, input.seed, best, candidate);
      input.onCandidate?.(stage, result);
      return result;
    });
    if (stage.reportOnly) {
      results.push({ stage, evaluated, chosenIndex: null });
      continue;
    }
    const current = settingsFingerprint(best);
    const incumbentIndex = evaluated.findIndex((entry) => settingsFingerprint(withCandidate(best, entry.candidate)) === current);
    const chosenIndex = chooseBestCandidate(evaluated, incumbentIndex >= 0 ? incumbentIndex : undefined);
    best = withCandidate(best, evaluated[chosenIndex].candidate);
    results.push({ stage, evaluated, chosenIndex });
  }
  return {
    stages: results,
    chosen: best,
    modelParameters: learnerModelParameters(best.model),
    placementParameters: placementParameters(best.placement),
  };
}

/** One candidate on the cohort: the best settings so far with the candidate's overrides on top. */
export function evaluateCandidate(cohort: readonly CohortMember[], seed: number, base: TuningSettings, candidate: TuningCandidate): EvaluatedCandidate {
  const settings = withCandidate(base, candidate);
  const modelParameters = learnerModelParameters(settings.model);
  const placement = placementParameters(settings.placement);
  const summary = runPlacementSimulation(cohort, { modelParameters, placementParameters: placement, priors: candidate.priors ?? routePriorScenario }, seed);
  return {
    candidate,
    modelParameters,
    placementParameters: placement,
    profiles: summary.profiles,
    overall: summary.overall,
    feasible: summary.profiles.every((profile) => profile.meanAccuracy >= targetAccuracy),
    milliseconds: summary.milliseconds,
  };
}

/** How much more of the scope a setting must classify to replace the current one, or to win outright on classification. */
export const tuningNoiseBand = 0.01;

/** The choice rule in the header. `incumbentIndex` is the candidate equal to the current settings, if any. */
export function chooseBestCandidate(evaluated: readonly EvaluatedCandidate[], incumbentIndex?: number): number {
  if (evaluated.length === 0) throw new Error("nothing to choose from");
  const worstAccuracy = (entry: EvaluatedCandidate) => Math.min(...entry.profiles.map((profile) => profile.meanAccuracy));
  const feasible = evaluated.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.feasible);
  if (feasible.length === 0) {
    return evaluated.reduce((bestIndex, entry, index) => (worstAccuracy(entry) > worstAccuracy(evaluated[bestIndex]) ? index : bestIndex), 0);
  }
  const topShare = Math.max(...feasible.map(({ entry }) => entry.overall.meanClassifiedShare));
  const nearTop = feasible.filter(({ entry }) => entry.overall.meanClassifiedShare >= topShare - tuningNoiseBand);
  if (incumbentIndex !== undefined && nearTop.some(({ index }) => index === incumbentIndex)) return incumbentIndex;
  nearTop.sort(
    (first, second) =>
      first.entry.overall.meanQuestions - second.entry.overall.meanQuestions ||
      second.entry.overall.meanAccuracy - first.entry.overall.meanAccuracy ||
      first.index - second.index,
  );
  return nearTop[0].index;
}

/** The full parameters a set of overrides gives, as one comparable string. */
function settingsFingerprint(settings: TuningSettings): string {
  return JSON.stringify([learnerModelParameters(settings.model), placementParameters(settings.placement)]);
}

export function withCandidate(base: TuningSettings, candidate: TuningCandidate): TuningSettings {
  return {
    model: mergeOverrides(base.model, candidate.model ?? {}) as LearnerModelParameterOverrides,
    placement: mergeOverrides(base.placement, candidate.placement ?? {}) as PlacementParameterOverrides,
  };
}

function mergeOverrides(base: object, overrides: object): object {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    const current = merged[key];
    merged[key] =
      isPlainObject(current) && isPlainObject(value) ? mergeOverrides(current, value) : Array.isArray(value) ? [...value] : value;
  }
  return merged;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
