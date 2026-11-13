// Small hand-made graphs, items and a fake engine context for the tutor
// engine's tests, so every expected step can be worked out by hand.

import { createLearnerGraphView, type LearnerGraphView } from "../src/learner/graphView.js";
import type { RecordAttemptInput } from "../src/learner/learnerModel.js";
import type { LearnerSnapshot, SkillMasterySnapshot } from "../src/learner/learnerTypes.js";
import { snapshotFromRows } from "../src/learner/mastery.js";
import type { TutorSessionPlan } from "../src/tutor/sessionPlanner.js";
import type { TutorEngineContext } from "../src/tutor/stepMachine.js";
import type { TutorPracticeItem } from "../src/tutor/tutorTypes.js";
import { requires, skill } from "./learnerTestFixtures.js";

/**
 *   NUM.FRAC (6) ← ALG.LIN (8) ← ALG.QUAD (10) ← CALC.DIFF (12, goal)
 *   NUM.FRAC (6) ← ALG.EXPR (8, its own cluster) ← ALG.QUAD
 *   TRIG.RATIO (10, trigonometry, goal) ← NUM.FRAC
 *   TRIG.IDENT (11, trigonometry, another cluster) ← TRIG.RATIO
 */
export function tutorGraph(): LearnerGraphView {
  return createLearnerGraphView({
    graphVersion: "tutor-1",
    skills: [
      skill("NUM.FRAC", 6, { name: "Work with fractions", strand: "number", cluster: "number.fractions" }),
      skill("ALG.LIN", 8, { name: "Solve a linear equation", cluster: "algebra.linear" }),
      skill("ALG.EXPR", 8, { name: "Expand and factor expressions", cluster: "algebra.expressions" }),
      skill("ALG.QUAD", 10, { name: "Solve a quadratic by factoring", cluster: "algebra.quadratics" }),
      skill("CALC.DIFF", 12, { name: "Differentiate a polynomial", strand: "calculus", cluster: "calculus.derivatives" }),
      skill("TRIG.RATIO", 10, { name: "Use sine, cosine and tangent", strand: "trigonometry", cluster: "trigonometry.ratios" }),
      skill("TRIG.IDENT", 11, { name: "Use a trigonometric identity", strand: "trigonometry", cluster: "trigonometry.identities" }),
    ],
    requires: [
      requires("ALG.LIN", "NUM.FRAC"),
      requires("ALG.EXPR", "NUM.FRAC"),
      requires("ALG.QUAD", "ALG.LIN"),
      requires("ALG.QUAD", "ALG.EXPR"),
      requires("CALC.DIFF", "ALG.QUAD"),
      requires("TRIG.RATIO", "NUM.FRAC"),
      requires("TRIG.IDENT", "TRIG.RATIO"),
    ],
    routes: [],
  });
}

export const tutorGoalSkillIds = ["CALC.DIFF", "TRIG.IDENT"];

/** A mastery row with sensible defaults: unknown, untouched. */
export function masteryRow(skillId: string, overrides: Partial<SkillMasterySnapshot> = {}): SkillMasterySnapshot {
  return {
    skillId,
    probability: 0.5,
    status: "uncertain",
    knowledge: "uncertain",
    directAttempts: 0,
    unaidedAttempts: 0,
    distinctUnaidedItems: 0,
    activeMisconceptionIds: [],
    lastEvidenceId: null,
    lastUpdatedAt: null,
    lastDirectAttemptAt: null,
    ...overrides,
  };
}

export const knownRow = (skillId: string, probability = 0.9, overrides: Partial<SkillMasterySnapshot> = {}) =>
  masteryRow(skillId, { probability, status: "known", knowledge: "known", ...overrides });

export function snapshotOf(rows: SkillMasterySnapshot[]): LearnerSnapshot {
  return snapshotFromRows(rows);
}

/**
 * "Solve 2(x + n) + 1 = r" items (answer n + 1) with three real steps, each
 * with a result the guard protects until it's shown or reached.
 */
export function practiceItem(skillId: string, number: number, overrides: Partial<TutorPracticeItem> = {}): TutorPracticeItem {
  const answer = number + 1;
  return {
    itemId: `${skillId}.i${number}`,
    skillId,
    kind: "numeric",
    difficulty: 2,
    prompt: `Solve $2(x + ${number}) + 1 = ${2 * (answer + number) + 1}$.`,
    answerLatex: `x = ${answer}`,
    solutionSteps: [
      { text: "Subtract 1 from both sides.", resultLatex: `2(x + ${number}) = ${2 * (answer + number)}` },
      { text: "Divide both sides by 2.", resultLatex: `x + ${number} = ${answer + number}` },
      { text: `Subtract ${number} from both sides.`, resultLatex: `x = ${answer}` },
    ],
    misconceptionIds: [],
    ...overrides,
  };
}

/** Five items per skill, difficulties 1, 2, 2, 3, 2. */
export function itemBank(skillIds: readonly string[]): Map<string, TutorPracticeItem[]> {
  const difficulties = [1, 2, 2, 3, 2] as const;
  return new Map(skillIds.map((skillId) => [skillId, difficulties.map((difficulty, index) => practiceItem(skillId, index + 1, { difficulty }))]));
}

export type FakeContext = TutorEngineContext & {
  recorded: RecordAttemptInput[];
  probabilities: Map<string, number>;
  masteredSkillIds: Set<string>;
};

/**
 * A context with plain maps instead of the learner model. Its probe chooser
 * mirrors mastery.ts `choosePrerequisiteProbe`: the weakest direct
 * prerequisite, at most two levels down.
 */
export function fakeContext(options: { graph?: LearnerGraphView; items?: Map<string, TutorPracticeItem[]>; probabilities?: Record<string, number> } = {}): FakeContext {
  const graph = options.graph ?? tutorGraph();
  const items = options.items ?? itemBank(graph.skills().map((entry) => entry.skillId));
  const probabilities = new Map(Object.entries(options.probabilities ?? {}));
  const recorded: RecordAttemptInput[] = [];
  const masteredSkillIds = new Set<string>();
  return {
    graph,
    recorded,
    probabilities,
    masteredSkillIds,
    itemsForSkill: (skillId) => items.get(skillId) ?? [],
    skillProbability: (skillId) => probabilities.get(skillId) ?? 0.5,
    knownThreshold: 0.8,
    choosePrerequisiteProbe: (failingSkillId, levelsDownSoFar) => {
      if (levelsDownSoFar + 1 > 2) return undefined;
      const weakest = [...graph.prerequisites(failingSkillId)].sort(
        (first, second) => (probabilities.get(first.skillId) ?? 0.5) - (probabilities.get(second.skillId) ?? 0.5) || (first.skillId < second.skillId ? -1 : 1),
      )[0];
      return weakest ? { skillId: weakest.skillId, levelsDown: levelsDownSoFar + 1 } : undefined;
    },
    recordAttempt: (input) => void recorded.push(input),
    masteryRuleMet: (skillId) => masteredSkillIds.has(skillId),
    misconception: (misconceptionId) =>
      misconceptionId === "MIS.SIGN" ? { misconceptionId, text: "Moving a term across keeps its sign.", remediation: "Show both sides changing by the same amount." } : undefined,
  };
}

/** A plan with exactly these segments (planner output is tested on its own). */
export function planWith(segments: TutorSessionPlan["segments"]): TutorSessionPlan {
  return {
    plannedAt: "2026-11-13T09:00:00.000Z",
    sessionMinutes: 30,
    segments,
    estimatedMinutes: segments.reduce((total, segment) => total + segment.estimatedMinutes, 0),
    reviewShare: 0,
    coverage: { goalSkillCount: 0, knownGoalSkillCount: 0, startedGoalSkillCount: 0, startedShare: 0, clusters: [] },
    notes: [],
  };
}

/** ISO times a few seconds apart, from 09:00. */
export function clock(start = "2026-11-13T09:00:00.000Z"): { at: (secondsFromStart: number) => string; next: (seconds?: number) => string } {
  const startMs = Date.parse(start);
  let current = 0;
  return {
    at: (secondsFromStart) => new Date(startMs + secondsFromStart * 1000).toISOString(),
    next: (seconds = 30) => {
      current += seconds;
      return new Date(startMs + current * 1000).toISOString();
    },
  };
}
