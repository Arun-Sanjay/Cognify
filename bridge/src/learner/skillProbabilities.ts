// P(known) for every skill of one student, with the route prior for skills
// no evidence has touched yet.
//
// Both updates write through here: placement in log-odds, tutoring in
// probabilities. Values are kept strictly inside (0, 1): with no caps on
// placement, many answers in a row would otherwise round to exactly 0 or 1,
// and logit(1) = ∞ turns every later update into NaN.

/** Values are kept within [ε, 1 − ε]; far beyond any threshold the model uses. */
export const probabilityGuard = 1e-6;

export function clampProbability(probability: number): number {
  if (Number.isNaN(probability)) throw new RangeError("probability is NaN");
  return Math.min(1 - probabilityGuard, Math.max(probabilityGuard, probability));
}

/** ln(p / (1 − p)). */
export function logOdds(probability: number): number {
  const clamped = clampProbability(probability);
  return Math.log(clamped / (1 - clamped));
}

/** 1 / (1 + e^−x), clamped. */
export function probabilityFromLogOdds(logOddsValue: number): number {
  return clampProbability(1 / (1 + Math.exp(-logOddsValue)));
}

export class SkillProbabilities {
  private readonly probabilityBySkillId = new Map<string, number>();

  /** `priorFor` gives a skill's starting value (the route prior, priors.ts). */
  constructor(private readonly priorFor: (skillId: string) => number) {}

  get(skillId: string): number {
    return this.probabilityBySkillId.get(skillId) ?? clampProbability(this.priorFor(skillId));
  }

  set(skillId: string, probability: number): void {
    this.probabilityBySkillId.set(skillId, clampProbability(probability));
  }

  /** Whether any evidence has set this skill (otherwise it still reads its prior). */
  hasBeenUpdated(skillId: string): boolean {
    return this.probabilityBySkillId.has(skillId);
  }

  /** A copy to try "what if this answer were right?" on (the placement test's information gain). */
  clone(): SkillProbabilities {
    const copy = new SkillProbabilities(this.priorFor);
    for (const [skillId, probability] of this.probabilityBySkillId) copy.probabilityBySkillId.set(skillId, probability);
    return copy;
  }
}
