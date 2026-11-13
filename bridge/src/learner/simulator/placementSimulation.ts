// Runs the placement test (placement.ts) on synthetic students and measures
// it against their true knowledge (plan §9 Phase 3: "Placement classifies at
// least 75% of skills in 30 questions or fewer on simulated students").
//
// Per student:
// - questions used (the held-out one included) and why the test stopped;
// - classified share: the share of the scope the test calls known or unknown;
// - accuracy: of those, the share whose class matches the true state;
//   correct share and wrong share are the same counts over the whole scope;
// - the held-out question's prediction and answer: pooled over a profile's
//   students they give the placement's validity as an AUROC (plan §10);
// - how many questions it took to pass 75% classified, if it did.
//
// The model is run exactly as in the app, in memory: priors from the route
// (optionally noisy, or flat, to see how much they matter), the placement
// update on every answer, and the model's own guess and slip per item kind.

import { areaUnderRocCurve } from "../../evaluation/predictionMetrics.js";
import { randomStandardNormal } from "../../evaluation/seededRandom.js";
import type { LearnerModelParameters } from "../learnerParameters.js";
import { classifyKnowledge } from "../mastery.js";
import { PlacementTest, type PlacementParameters, type PlacementStopReason } from "../placement.js";
import { routePriorsForStudent } from "../priors.js";
import { logOdds, probabilityFromLogOdds, SkillProbabilities } from "../skillProbabilities.js";
import type { SimulationWorld } from "./graphShape.js";
import { mixSeeds, namedRandom } from "./simulationRandom.js";
import {
  generateSyntheticStudent,
  simulatedResponse,
  trueEssentialPrerequisites,
  trueItemParameters,
  type StudentProfile,
  type SyntheticStudent,
} from "./syntheticStudents.js";
import type { GuessSlip } from "../learnerTypes.js";

/** The acceptance line from plan §9 Phase 3. */
export const targetClassifiedShare = 0.75;
/** The accuracy the task aims for. */
export const targetAccuracy = 0.85;

/** What the model starts from. */
export type PriorScenario = {
  name: string;
  /** "route": the route priors (0.75 / 0.30 / 0.50); "flat": 0.5 for everything. */
  mode: "route" | "flat";
  /** Standard deviation of per-skill noise added to each prior's log-odds (a wrong route mapping). */
  noiseSd: number;
};

export const routePriorScenario: PriorScenario = Object.freeze({ name: "route priors", mode: "route", noiseSd: 0 });

export type PlacementSimulationSettings = {
  modelParameters: LearnerModelParameters;
  placementParameters: PlacementParameters;
  priors: PriorScenario;
};

/** One simulated student, ready to be placed under any settings. */
export type CohortMember = {
  world: SimulationWorld;
  student: SyntheticStudent;
  itemTruth: ReadonlyMap<string, GuessSlip>;
};

export type SimulatedPlacement = {
  worldName: string;
  profile: string;
  studentKey: string;
  scopeSize: number;
  questions: number;
  adaptiveQuestions: number;
  stopReason: PlacementStopReason | null;
  classifiedShare: number;
  /** Of the scope: classified and right. */
  correctShare: number;
  /** Of the scope: classified and wrong. */
  wrongShare: number;
  /** Of the scope: called known, truly unknown. */
  falseKnownShare: number;
  /** Of the scope: called unknown, truly known. */
  falseUnknownShare: number;
  /** Of the classified skills: right. Null when nothing was classified. */
  accuracyOnClassified: number | null;
  /** Of the scope: truly known. */
  trueKnownShare: number;
  /** Questions answered when the classified share first reached 75%; null if it never did. */
  questionsToTarget: number | null;
  heldOut: { prediction: number; correct: boolean } | null;
  /** Every adaptive question's prediction and answer (next-answer prediction). */
  adaptive: { prediction: number; correct: boolean }[];
};

export type ProfileSummary = {
  profile: string;
  students: number;
  meanQuestions: number;
  maxQuestions: number;
  meanClassifiedShare: number;
  /** The 10th percentile: how the weaker placements did. */
  p10ClassifiedShare: number;
  /** Students whose placement passed 75% classified. */
  shareReachingTarget: number;
  /** Mean of the students' accuracies on classified skills. */
  meanAccuracy: number;
  /** All classified skills of all students pooled. */
  pooledAccuracy: number;
  meanCorrectShare: number;
  meanWrongShare: number;
  meanFalseKnownShare: number;
  meanFalseUnknownShare: number;
  meanTrueKnownShare: number;
  heldOutAuroc: number | null;
  heldOutCount: number;
  heldOutCorrectShare: number;
  adaptiveAuroc: number | null;
  medianQuestionsToTarget: number | null;
  stopReasons: Partial<Record<PlacementStopReason, number>>;
};

export type SimulationSummary = {
  profiles: ProfileSummary[];
  overall: ProfileSummary;
  placements: SimulatedPlacement[];
  milliseconds: number;
};

/** The same students for every settings compared: `studentsPerProfile` of each profile in each world. */
export function prepareCohort(input: {
  worlds: readonly SimulationWorld[];
  profiles: readonly StudentProfile[];
  studentsPerProfile: number;
  seed: number;
}): CohortMember[] {
  const cohort: CohortMember[] = [];
  for (const world of input.worlds) {
    const itemTruth = trueItemParameters(world, mixSeeds(input.seed, world.name));
    const realPrerequisites = trueEssentialPrerequisites(world, input.seed);
    for (const profile of input.profiles) {
      for (let number = 1; number <= input.studentsPerProfile; number += 1) {
        const studentKey = `${world.name}/${profile.name}/${number}`;
        cohort.push({ world, student: generateSyntheticStudent(world, profile, studentKey, input.seed, realPrerequisites), itemTruth });
      }
    }
  }
  return cohort;
}

/** Places one student and scores the placement against their true state. */
export function simulatePlacement(member: CohortMember, settings: PlacementSimulationSettings, seed: number): SimulatedPlacement {
  const { world, student, itemTruth } = member;
  const { graph } = world;
  const routeGoals = graph.route(world.routeId)?.goalSkillIds ?? [];
  const priors = routePriorsForStudent(graph, { routeId: world.routeId, track: world.track }, settings.modelParameters.routePriors);
  const noise = namedRandom("prior-noise", seed, student.studentKey);
  const startingPrior = new Map<string, number>();
  for (const skill of graph.skills()) {
    const prior = settings.priors.mode === "flat" ? 0.5 : (priors.priorBySkillId.get(skill.skillId)?.prior ?? 0.5);
    const noisy = settings.priors.noiseSd > 0 ? probabilityFromLogOdds(logOdds(prior) + settings.priors.noiseSd * randomStandardNormal(noise)) : prior;
    startingPrior.set(skill.skillId, noisy);
  }
  const test = PlacementTest.start(
    {
      graph,
      itemBank: world.itemBank,
      modelParameters: settings.modelParameters,
      goalSkillIds: routeGoals,
      probabilities: new SkillProbabilities((skillId) => startingPrior.get(skillId) ?? 0.5),
      priorBasisOf: (skillId) => priors.priorBySkillId.get(skillId)?.basis ?? "default",
    },
    { parameters: settings.placementParameters, seed: mixSeeds(seed, student.studentKey, "held-out") },
  );

  let questionsToTarget: number | null = test.classifiedShare() >= targetClassifiedShare ? 0 : null;
  const adaptive: SimulatedPlacement["adaptive"] = [];
  let heldOut: SimulatedPlacement["heldOut"] = null;
  // A test can't ask more than maxQuestions; the guard only catches a bug.
  for (let guard = 0; guard <= settings.placementParameters.maxQuestions; guard += 1) {
    const question = test.nextQuestion();
    if (!question) break;
    const item = world.itemBank.item(question.itemId)!;
    const response = simulatedResponse(student, item, itemTruth.get(item.itemId)!, seed);
    test.recordAnswer({ itemId: question.itemId, outcome: response.outcome, gradedCorrectness: response.gradedCorrectness });
    const correct = response.outcome === "correct";
    if (question.purpose === "held-out") heldOut = { prediction: question.pPredBefore, correct };
    else {
      adaptive.push({ prediction: question.pPredBefore, correct });
      if (questionsToTarget === null && test.classifiedShare() >= targetClassifiedShare) questionsToTarget = test.answers.length;
    }
  }
  if (!test.finished) throw new Error(`the placement for ${student.studentKey} didn't finish within its question limit`);

  let classified = 0;
  let correctCount = 0;
  let falseKnown = 0;
  let falseUnknown = 0;
  let trulyKnown = 0;
  for (const skillId of test.scopeSkillIds) {
    const knows = student.knownSkillIds.has(skillId);
    if (knows) trulyKnown += 1;
    const knowledge = classifyKnowledge(test.probabilities.get(skillId), settings.modelParameters.knowledge);
    if (knowledge === "uncertain") continue;
    classified += 1;
    if ((knowledge === "known") === knows) correctCount += 1;
    else if (knowledge === "known") falseKnown += 1;
    else falseUnknown += 1;
  }
  const scopeSize = test.scopeSkillIds.length;
  const share = (count: number) => (scopeSize === 0 ? 0 : count / scopeSize);
  return {
    worldName: world.name,
    profile: student.profile.name,
    studentKey: student.studentKey,
    scopeSize,
    questions: test.answers.length,
    adaptiveQuestions: test.answers.filter((answer) => answer.purpose !== "held-out").length,
    stopReason: test.stopReason,
    classifiedShare: share(classified),
    correctShare: share(correctCount),
    wrongShare: share(classified - correctCount),
    falseKnownShare: share(falseKnown),
    falseUnknownShare: share(falseUnknown),
    accuracyOnClassified: classified === 0 ? null : correctCount / classified,
    trueKnownShare: share(trulyKnown),
    questionsToTarget,
    heldOut,
    adaptive,
  };
}

/** Places every member of the cohort under `settings` and summarizes per profile. */
export function runPlacementSimulation(cohort: readonly CohortMember[], settings: PlacementSimulationSettings, seed: number): SimulationSummary {
  const started = performance.now();
  const placements = cohort.map((member) => simulatePlacement(member, settings, seed));
  const profileNames = [...new Set(placements.map((placement) => placement.profile))];
  return {
    profiles: profileNames.map((name) => summarizePlacements(name, placements.filter((placement) => placement.profile === name))),
    overall: summarizePlacements("all students", placements),
    placements,
    milliseconds: performance.now() - started,
  };
}

export function summarizePlacements(profile: string, placements: readonly SimulatedPlacement[]): ProfileSummary {
  const mean = (values: readonly number[]) => (values.length === 0 ? Number.NaN : values.reduce((total, value) => total + value, 0) / values.length);
  const classifiedShares = placements.map((placement) => placement.classifiedShare).sort((first, second) => first - second);
  const accuracies = placements.flatMap((placement) => (placement.accuracyOnClassified === null ? [] : [placement.accuracyOnClassified]));
  const pooledClassified = placements.reduce((total, placement) => total + (placement.correctShare + placement.wrongShare) * placement.scopeSize, 0);
  const pooledCorrect = placements.reduce((total, placement) => total + placement.correctShare * placement.scopeSize, 0);
  const heldOut = placements.flatMap((placement) => (placement.heldOut ? [placement.heldOut] : []));
  const adaptive = placements.flatMap((placement) => placement.adaptive);
  const toTarget = placements.flatMap((placement) => (placement.questionsToTarget === null ? [] : [placement.questionsToTarget])).sort((first, second) => first - second);
  const stopReasons: Partial<Record<PlacementStopReason, number>> = {};
  for (const placement of placements) {
    if (placement.stopReason) stopReasons[placement.stopReason] = (stopReasons[placement.stopReason] ?? 0) + 1;
  }
  return {
    profile,
    students: placements.length,
    meanQuestions: mean(placements.map((placement) => placement.questions)),
    maxQuestions: Math.max(0, ...placements.map((placement) => placement.questions)),
    meanClassifiedShare: mean(classifiedShares),
    p10ClassifiedShare: classifiedShares.length === 0 ? Number.NaN : classifiedShares[Math.floor(0.1 * (classifiedShares.length - 1))],
    shareReachingTarget: mean(placements.map((placement) => (placement.classifiedShare >= targetClassifiedShare ? 1 : 0))),
    meanAccuracy: mean(accuracies),
    pooledAccuracy: pooledClassified === 0 ? Number.NaN : pooledCorrect / pooledClassified,
    meanCorrectShare: mean(placements.map((placement) => placement.correctShare)),
    meanWrongShare: mean(placements.map((placement) => placement.wrongShare)),
    meanFalseKnownShare: mean(placements.map((placement) => placement.falseKnownShare)),
    meanFalseUnknownShare: mean(placements.map((placement) => placement.falseUnknownShare)),
    meanTrueKnownShare: mean(placements.map((placement) => placement.trueKnownShare)),
    heldOutAuroc: areaUnderRocCurve(heldOut.map((entry) => entry.prediction), heldOut.map((entry) => entry.correct)),
    heldOutCount: heldOut.length,
    heldOutCorrectShare: mean(heldOut.map((entry) => (entry.correct ? 1 : 0))),
    adaptiveAuroc: areaUnderRocCurve(adaptive.map((entry) => entry.prediction), adaptive.map((entry) => entry.correct)),
    medianQuestionsToTarget: toTarget.length === 0 ? null : toTarget[Math.floor((toTarget.length - 1) / 2)],
    stopReasons,
  };
}
