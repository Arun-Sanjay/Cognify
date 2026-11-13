// Every number the learner model uses, in one object, so the simulator can
// tune them and a replay with new values re-derives everything (replay.ts).
//
// The starting values are the plan's (§6.2); the plan marks them "my design,
// tuned by simulation", and the knowledge thresholds are this module's own
// starting point for the same tuning.

import type { GuessSlip, ItemKind } from "./learnerTypes.js";
import { assertValidGuessSlip, defaultGuessSlipByItemKind } from "./evidenceStrength.js";

/** How far one answer's evidence spreads through the prerequisite graph. */
export type PropagationParameters = {
  /** κ: the share of the evidence (in log-odds) a direct neighbour receives. */
  kappa: number;
  /** γ: the extra factor for each further hop. */
  gammaPerHop: number;
  maxHops: number;
};

export type LearnerModelParameters = {
  /** G and S per item kind; an item may override either (evidenceStrength.ts). */
  guessSlipByItemKind: Readonly<Record<ItemKind, GuessSlip>>;
  /** Placement (diagnostic phase): no learning, stronger propagation, no caps. */
  placementPropagation: PropagationParameters;
  tutoring: {
    /** BKT's T, applied only to an attempt that follows instruction. */
    learnRateAfterInstruction: number;
    propagation: PropagationParameters;
    /** Inference never pushes a skill below this… */
    inferredProbabilityFloor: number;
    /** …or above this, so nothing becomes mastered by inference alone. */
    inferredProbabilityCeiling: number;
  };
  mastery: {
    probabilityThreshold: number;
    /** Gateway skills (hubs many later skills stand on) need more certainty. */
    gatewayProbabilityThreshold: number;
    minimumUnaidedAttempts: number;
    minimumDistinctItems: number;
    /** No misconception may be tagged on this many most recent direct attempts. */
    misconceptionFreeRecentAttempts: number;
  };
  knowledge: {
    knownAtOrAbove: number;
    unknownAtOrBelow: number;
  };
  routePriors: {
    /** The origin syllabus taught the skill at core depth or deeper. */
    taughtByOrigin: number;
    /** The same on the Catch-up track, where "taught" in an earlier grade often didn't stick. */
    taughtByOriginOnCatchUp: number;
    /** The destination needs it at core depth; the origin never taught it or only introduced it. */
    routeGap: number;
    otherwise: number;
  };
  prerequisiteProbe: {
    /** Failed attempts at a skill, since its last correct one, before probing a prerequisite. */
    failedAttemptsBeforeProbe: number;
    /** How many levels below the failing skill a probe may go. */
    maxLevelsDown: number;
  };
};

/** Plan §6.2's starting values. Frozen: derive changed sets with `learnerModelParameters`. */
export const defaultLearnerModelParameters: LearnerModelParameters = deepFreeze({
  // Copied, so tuning one kind never changes another that shares a default.
  guessSlipByItemKind: Object.fromEntries(
    Object.entries(defaultGuessSlipByItemKind).map(([itemKind, guessSlip]) => [itemKind, { ...guessSlip }]),
  ) as Record<ItemKind, GuessSlip>,
  placementPropagation: { kappa: 0.6, gammaPerHop: 0.7, maxHops: 3 },
  tutoring: {
    learnRateAfterInstruction: 0.1,
    propagation: { kappa: 0.4, gammaPerHop: 0.7, maxHops: 3 },
    inferredProbabilityFloor: 0.1,
    inferredProbabilityCeiling: 0.9,
  },
  mastery: {
    probabilityThreshold: 0.95,
    gatewayProbabilityThreshold: 0.98,
    minimumUnaidedAttempts: 3,
    minimumDistinctItems: 2,
    misconceptionFreeRecentAttempts: 3,
  },
  knowledge: { knownAtOrAbove: 0.8, unknownAtOrBelow: 0.2 },
  routePriors: { taughtByOrigin: 0.75, taughtByOriginOnCatchUp: 0.6, routeGap: 0.3, otherwise: 0.5 },
  prerequisiteProbe: { failedAttemptsBeforeProbe: 2, maxLevelsDown: 2 },
});

type DeepPartial<T> = { [Key in keyof T]?: T[Key] extends object ? DeepPartial<T[Key]> : T[Key] };
export type LearnerModelParameterOverrides = DeepPartial<LearnerModelParameters>;

/** The defaults with `overrides` merged in, validated and frozen. */
export function learnerModelParameters(overrides: LearnerModelParameterOverrides = {}): LearnerModelParameters {
  const merged = mergeDeep(defaultLearnerModelParameters, overrides) as LearnerModelParameters;
  validateLearnerModelParameters(merged);
  return deepFreeze(merged);
}

/**
 * A stable string for a parameter set (keys sorted), stored with the mastery
 * cache so a change of parameters is noticed and the cache rebuilt.
 */
export function learnerParametersFingerprint(parameters: LearnerModelParameters): string {
  return stableJson(parameters);
}

/** Throws a RangeError naming the first value out of range. */
export function validateLearnerModelParameters(parameters: LearnerModelParameters): void {
  for (const [itemKind, guessSlip] of Object.entries(parameters.guessSlipByItemKind)) {
    assertValidGuessSlip(guessSlip, `item kind ${itemKind}`);
  }
  validatePropagation(parameters.placementPropagation, "placementPropagation");
  validatePropagation(parameters.tutoring.propagation, "tutoring.propagation");
  requireOpenUnitInterval(parameters.tutoring.learnRateAfterInstruction, "tutoring.learnRateAfterInstruction", { allowZero: true });
  requireOpenUnitInterval(parameters.tutoring.inferredProbabilityFloor, "tutoring.inferredProbabilityFloor");
  requireOpenUnitInterval(parameters.tutoring.inferredProbabilityCeiling, "tutoring.inferredProbabilityCeiling");
  if (parameters.tutoring.inferredProbabilityFloor >= parameters.tutoring.inferredProbabilityCeiling) {
    throw new RangeError("tutoring.inferredProbabilityFloor must be below inferredProbabilityCeiling");
  }
  requireOpenUnitInterval(parameters.mastery.probabilityThreshold, "mastery.probabilityThreshold");
  requireOpenUnitInterval(parameters.mastery.gatewayProbabilityThreshold, "mastery.gatewayProbabilityThreshold");
  requireCount(parameters.mastery.minimumUnaidedAttempts, "mastery.minimumUnaidedAttempts");
  requireCount(parameters.mastery.minimumDistinctItems, "mastery.minimumDistinctItems");
  requireCount(parameters.mastery.misconceptionFreeRecentAttempts, "mastery.misconceptionFreeRecentAttempts");
  requireOpenUnitInterval(parameters.knowledge.knownAtOrAbove, "knowledge.knownAtOrAbove");
  requireOpenUnitInterval(parameters.knowledge.unknownAtOrBelow, "knowledge.unknownAtOrBelow");
  if (parameters.knowledge.unknownAtOrBelow >= parameters.knowledge.knownAtOrAbove) {
    throw new RangeError("knowledge.unknownAtOrBelow must be below knowledge.knownAtOrAbove");
  }
  for (const [name, prior] of Object.entries(parameters.routePriors)) {
    requireOpenUnitInterval(prior, `routePriors.${name}`);
  }
  requireCount(parameters.prerequisiteProbe.failedAttemptsBeforeProbe, "prerequisiteProbe.failedAttemptsBeforeProbe");
  requireCount(parameters.prerequisiteProbe.maxLevelsDown, "prerequisiteProbe.maxLevelsDown", { allowZero: true });
}

function validatePropagation(propagation: PropagationParameters, name: string): void {
  requireOpenUnitInterval(propagation.kappa, `${name}.kappa`, { allowZero: true, allowOne: true });
  requireOpenUnitInterval(propagation.gammaPerHop, `${name}.gammaPerHop`, { allowZero: true, allowOne: true });
  requireCount(propagation.maxHops, `${name}.maxHops`, { allowZero: true });
}

function requireOpenUnitInterval(
  value: number,
  name: string,
  { allowZero = false, allowOne = false }: { allowZero?: boolean; allowOne?: boolean } = {},
): void {
  const aboveLowerBound = allowZero ? value >= 0 : value > 0;
  const belowUpperBound = allowOne ? value <= 1 : value < 1;
  if (!Number.isFinite(value) || !aboveLowerBound || !belowUpperBound) {
    throw new RangeError(`${name} must be between 0 and 1, got ${value}`);
  }
}

function requireCount(value: number, name: string, { allowZero = false }: { allowZero?: boolean } = {}): void {
  if (!Number.isInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new RangeError(`${name} must be a whole number${allowZero ? "" : " of at least 1"}, got ${value}`);
  }
}

function mergeDeep(base: unknown, overrides: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(overrides)) return overrides === undefined ? base : overrides;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in base)) throw new RangeError(`unknown learner model parameter "${key}"`);
    merged[key] = mergeDeep(base[key], value);
  }
  return merged;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepFreeze<T>(value: T): T {
  if (isPlainObject(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

/** JSON with object keys sorted at every level, so equal values give equal strings. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((element) => stableJson(element)).join(",")}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
