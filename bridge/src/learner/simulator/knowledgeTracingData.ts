// Simulated answer histories on the real graph, in the format kt_model/ trains
// on (kt_model/src/data.py): the bridge between the knowledge tracing models
// and the maths Cognify teaches. kt_model's own dataset has 24 made-up
// concepts and 288 made-up questions, so a model trained on it can't say
// anything about a skill of graph/build/graph.json.
//
// One student's history:
//   1. a placement: 18–28 questions spread over the route's scope;
//   2. practice: sets of 3–5 questions on one skill (mostly skills the student
//      can learn now, sometimes an old one again), with a prerequisite check
//      after two misses, as the app's practice does (practiceCommands.ts).
// True knowledge comes from syntheticStudents.ts (four profiles, closed under
// the prerequisites that are real in the student's world). Unlike the
// placement study's students, these learn: an attempt followed by feedback can
// teach a skill whose prerequisites are in place.
//
// Guess and slip are drawn per student, not per item. One fixed draw per item
// would let a model memorise the simulator's made-up item difficulties and
// carry them into the app, where they mean nothing.
//
// Each student's answers are also scored by the app's own learner model
// (replay.ts), prediction before answer, so the two can be compared on
// exactly the same answers.

import { defaultGuessSlipByItemKind } from "../evidenceStrength.js";
import { compareStrings, placementScopeSkillIds } from "../graphView.js";
import { learnerModelParameters } from "../learnerParameters.js";
import type { AttemptOutcome, EvidencePhase, GuessSlip } from "../learnerTypes.js";
import { tunedPlacementModelOverrides, type PlacementItem } from "../placement.js";
import { replayEvidence } from "../replay.js";
import { randomStandardNormal } from "../../evaluation/seededRandom.js";
import { worldFromCompiledGraph, type CompiledGraphForSimulation } from "./compiledGraphAdapter.js";
import type { SimulationWorld } from "./graphShape.js";
import { mixSeeds, namedRandom, shuffled, type RandomSource } from "./simulationRandom.js";
import { generateSyntheticStudent, studentProfileNames, studentProfiles, trueEssentialPrerequisites } from "./syntheticStudents.js";

/** kt_model's longest sequence (data.py refuses longer ones). */
export const longestHistory = 120;
const shortestHistory = 30;

/** Chance of learning a skill from one attempt with feedback, when its prerequisites are in place, and when they aren't. */
const learningChance = { prerequisitesKnown: 0.25, prerequisitesMissing: 0.03 };

export type SimulatedAnswer = {
  item: PlacementItem;
  phase: EvidencePhase;
  outcome: AttemptOutcome;
  /** 1 right, 0 wrong or "I don't know". */
  correct: 0 | 1;
  /** The student saw feedback on this skill since their last attempt at it. */
  afterInstruction: boolean;
};

export type SimulatedHistory = { uid: string; routeId: string; answers: SimulatedAnswer[] };

export type RouteForHistories = {
  world: SimulationWorld;
  /** In-scope skills with questions, in ID order. */
  skillIds: string[];
};

/** Every route of the graph as a world to draw students from. */
export function routesForHistories(compiled: CompiledGraphForSimulation, seed: number): RouteForHistories[] {
  return compiled.routes.map((route) => {
    const { world } = worldFromCompiledGraph(compiled, { routeId: route.id, fill: false, seed });
    const goals = world.graph.route(world.routeId)?.goalSkillIds ?? [];
    const skillIds = [...placementScopeSkillIds(world.graph, goals)].filter((skillId) => world.itemBank.itemsForSkill(skillId).length > 0).sort(compareStrings);
    return { world, skillIds };
  });
}

export function simulateHistory(routes: readonly RouteForHistories[], uid: string, seed: number): SimulatedHistory {
  const random = namedRandom("history", seed, uid);
  const { world, skillIds } = pick(random, routes);
  const profile = studentProfiles[pick(random, studentProfileNames)];
  const ownSeed = mixSeeds(seed, uid);
  const prerequisites = trueEssentialPrerequisites(world, ownSeed);
  const known = new Set(generateSyntheticStudent(world, profile, uid, ownSeed, prerequisites).knownSkillIds);
  const length = shortestHistory + Math.floor(random() * (longestHistory - shortestHistory + 1));

  const answers: SimulatedAnswer[] = [];
  const taught = new Set<string>();
  const guessSlipByItemId = new Map<string, GuessSlip>();
  const unusedItems = new Map<string, PlacementItem[]>();

  const nextItem = (skillId: string): PlacementItem => {
    let items = unusedItems.get(skillId);
    if (!items || items.length === 0) {
      items = shuffled(random, world.itemBank.itemsForSkill(skillId));
      unusedItems.set(skillId, items);
    }
    return items.pop()!;
  };
  const guessSlipFor = (item: PlacementItem): GuessSlip => {
    let guessSlip = guessSlipByItemId.get(item.itemId);
    if (!guessSlip) {
      const kind = defaultGuessSlipByItemKind[item.itemKind];
      guessSlip = {
        guess: Math.min(0.6, (item.guessOverride ?? kind.guess) * Math.exp(0.35 * randomStandardNormal(random)) * profile.guessMultiplier),
        slip: Math.min(0.6, (item.slipOverride ?? kind.slip) * Math.exp(0.35 * randomStandardNormal(random)) * profile.slipMultiplier),
      };
      guessSlipByItemId.set(item.itemId, guessSlip);
    }
    return guessSlip;
  };
  const prerequisitesKnown = (skillId: string) => (prerequisites.get(skillId) ?? []).every((prerequisiteId) => known.has(prerequisiteId));

  /** Asks one question of the skill, records the answer, and (outside the placement) may teach the skill. */
  const ask = (skillId: string, phase: EvidencePhase): 0 | 1 => {
    const item = nextItem(skillId);
    const knows = known.has(skillId);
    const guessSlip = guessSlipFor(item);
    const saysDontKnow = random() < (knows ? profile.dontKnowIfKnown : profile.dontKnowIfUnknown);
    const correct = !saysDontKnow && random() < (knows ? 1 - guessSlip.slip : guessSlip.guess) ? 1 : 0;
    answers.push({
      item,
      phase,
      outcome: saysDontKnow ? "dont-know" : correct ? "correct" : "incorrect",
      correct,
      afterInstruction: phase !== "diagnostic" && taught.has(skillId),
    });
    taught.delete(skillId);
    if (phase === "diagnostic") return correct;
    if (!correct) taught.add(skillId);
    if (!knows && random() < (prerequisitesKnown(skillId) ? learningChance.prerequisitesKnown : learningChance.prerequisitesMissing)) known.add(skillId);
    return correct;
  };

  const placementLength = Math.min(18 + Math.floor(random() * 11), skillIds.length);
  for (const skillId of shuffled(random, skillIds).slice(0, placementLength)) ask(skillId, "diagnostic");

  const practised: string[] = [];
  while (answers.length < length) {
    const learnable = skillIds.filter((skillId) => !known.has(skillId) && prerequisitesKnown(skillId));
    const pool = practised.length > 0 && random() < 0.2 ? practised : learnable.length > 0 && random() < 0.8 ? learnable : skillIds;
    const skillId = pick(random, pool);
    if (!practised.includes(skillId)) practised.push(skillId);
    const setSize = 3 + Math.floor(random() * 3);
    let misses = 0;
    for (let asked = 0; asked < setSize && answers.length < length; asked += 1) {
      misses += 1 - ask(skillId, "tutor");
      if (misses !== 2 || answers.length >= length) continue;
      misses += 1; // one prerequisite check a set
      const below = world.graph.prerequisites(skillId).filter((edge) => edge.strength === "essential" && world.itemBank.itemsForSkill(edge.skillId).length > 0);
      if (below.length > 0) ask(pick(random, below).skillId, "probe");
    }
  }
  return { uid, routeId: world.routeId, answers };
}

function pick<Value>(random: RandomSource, values: readonly Value[]): Value {
  return values[Math.floor(random() * values.length)];
}

/** The app's learner model's P(correct) before each answer of the history (what it would log as pPredBefore). */
export function learnerModelPredictions(world: SimulationWorld, history: SimulatedHistory): number[] {
  const parameters = learnerModelParameters(tunedPlacementModelOverrides);
  const { state } = replayEvidence({
    student: { studentId: history.uid, track: world.track, routeId: history.routeId },
    evidence: [],
    graph: world.graph,
    parameters,
  });
  return history.answers.map(
    (answer, index) =>
      state.apply({
        evidenceId: index + 1,
        studentId: history.uid,
        recordedAt: new Date(index * 60_000).toISOString(),
        skillId: answer.item.skillId,
        itemId: answer.item.itemId,
        itemKind: answer.item.itemKind,
        guessOverride: answer.item.guessOverride ?? null,
        slipOverride: answer.item.slipOverride ?? null,
        phase: answer.phase,
        outcome: answer.outcome,
        gradedCorrectness: answer.correct,
        gradedBy: answer.outcome === "dont-know" ? "none" : "cas",
        firstErrorStep: null,
        misconceptionIds: [],
        hintsUsed: 0,
        timeTakenMs: null,
        afterInstruction: answer.afterInstruction,
        pPredBefore: 0,
        sessionId: null,
      }).pPredBefore,
  );
}

/**
 * kt_model's keyid2idx.json and concept_map.json for this graph: concepts are
 * skills, questions are items. Only skills in some route's scope: no simulated
 * student meets the others, and a model would give them untrained weights.
 */
export function knowledgeTracingVocabulary(compiled: CompiledGraphForSimulation, routes: readonly RouteForHistories[]) {
  const skillById = new Map(routes.flatMap(({ world }) => world.graph.skills().map((skill) => [skill.skillId, skill] as const)));
  const withItems = [...new Set(routes.flatMap((route) => route.skillIds))].sort(compareStrings);
  const itemIds = withItems.flatMap((skillId) => routes[0].world.itemBank.itemsForSkill(skillId).map((item) => item.itemId));
  const index = (ids: readonly string[]) => Object.fromEntries(ids.map((id, position) => [id, position]));
  const usable = new Set(withItems);
  const conceptMap = Object.fromEntries(
    withItems.map((skillId, position) => {
      const skill = skillById.get(skillId)!;
      return [
        String(position),
        {
          id: skillId,
          display_name: skill.name,
          subject: skill.strand,
          base_difficulty: 0.5,
          prerequisites: routes[0].world.graph.prerequisites(skillId).filter((edge) => edge.strength === "essential" && usable.has(edge.skillId)).map((edge) => edge.skillId),
        },
      ];
    }),
  );
  return { keyToIndex: { questions: index(itemIds), concepts: index(withItems) }, conceptMap, graphContentHash: compiled.contentHash ?? "" };
}

/** One CSV row as data.py reads it. Item and skill IDs hold no commas or quotes (graph/README.md). */
export function historyCsvRow(history: SimulatedHistory): string {
  const list = (values: readonly (string | number)[]) => `"${values.join(",")}"`;
  return [history.uid, list(history.answers.map((answer) => answer.item.itemId)), list(history.answers.map((answer) => answer.item.skillId)), list(history.answers.map((answer) => answer.correct))].join(",");
}
