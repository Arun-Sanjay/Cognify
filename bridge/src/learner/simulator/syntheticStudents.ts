// Synthetic students for tuning the placement test (plan §10 "Before any
// students": simulate students to tune the placement test and the learner
// model).
//
// A student's true knowledge is a knowledge state in the sense of Knowledge
// Space Theory, with some noise:
//   0. The world's true prerequisite structure: each essential edge of the
//      graph is real with probability equal to its conf (drawn once per
//      world). conf is meant as exactly that (two LLM passes agreeing 0.9,
//      one pass 0.5, plan §4.4), so an edge the model itself doubts may be
//      wrong, and a tuning can't win by trusting doubtful edges fully.
//   1. Each skill is "missed" with a chance that depends on the profile and
//      on what the student's route says about it (below).
//   2. Going up the graph in prerequisite order, a skill is known only if it
//      wasn't missed and every real essential prerequisite is known: the state
//      is closed under essential prerequisites, so one class-8 gap takes out
//      what stands on it.
//   3. Noise: a few skills (2–3%) are flipped afterwards, known ↔ unknown,
//      because real students forget things and know things out of order;
//      the test must cope with states that aren't closed.
//
// A skill's category, from the route (priors.ts says the same thing to the model):
//   first-year-be          grade 13–14: the goals, not yet studied;
//   taught-by-origin       the diploma taught it at core depth or deeper;
//   introduced-by-origin   the diploma only introduced it;
//   missed-upper-school    class 11–12 skills the diploma never taught (the
//                          lateral entrant's route gap: a diploma skips PUC);
//   foundation             class 5–10 skills the diploma didn't teach again.
//
// Answers follow BKT's response model with each item's own true guess and
// slip (drawn around the item kind's values, so the model, which only knows
// the kind's values, is misspecified as it will be with real items), and the
// "I don't know" button: a student who doesn't know a skill often presses it
// instead of guessing. The answer to one item is fixed per student (seeded by
// the student and the item), so two tunings compare the same answers.

import { defaultGuessSlipByItemKind } from "../evidenceStrength.js";
import type { LearnerSkill, RouteSkillCoverage } from "../graphView.js";
import type { AttemptOutcome, GuessSlip } from "../learnerTypes.js";
import type { PlacementItem } from "../placement.js";
import { randomStandardNormal } from "../../evaluation/seededRandom.js";
import { topologicalSkillOrder, type SimulationWorld } from "./graphShape.js";
import { mixSeeds, namedRandom, shuffled, type RandomSource } from "./simulationRandom.js";

export const skillCategories = ["foundation", "taught-by-origin", "introduced-by-origin", "missed-upper-school", "first-year-be"] as const;
export type SkillCategory = (typeof skillCategories)[number];

export const studentProfileNames = ["lateral-entrant", "strong", "weak-foundations", "careless"] as const;
export type StudentProfileName = (typeof studentProfileNames)[number];

export type StudentProfile = {
  name: StudentProfileName;
  description: string;
  /** The chance a skill of each category was never learned (before closure). */
  missProbability: Readonly<Record<SkillCategory, number>>;
  /** Whole clusters of this grade left unlearned: the "class-8 gap". */
  foundationGap: { grade: number; clusters: number } | null;
  /** Share of skills flipped after closure. */
  truthNoise: number;
  /** The item's true slip times this (the careless student's is high). */
  slipMultiplier: number;
  guessMultiplier: number;
  /** P("I don't know") when the student doesn't know the skill… */
  dontKnowIfUnknown: number;
  /** …and when they do (unsure of themselves). */
  dontKnowIfKnown: number;
};

const lateralEntrantMisses: Readonly<Record<SkillCategory, number>> = {
  foundation: 0.06,
  "taught-by-origin": 0.08,
  "introduced-by-origin": 0.5,
  "missed-upper-school": 0.75,
  "first-year-be": 0.85,
};

export const studentProfiles: Readonly<Record<StudentProfileName, StudentProfile>> = {
  "lateral-entrant": {
    name: "lateral-entrant",
    description: "Typical lateral entrant: diploma topics and school foundations mostly known, the class 11–12 topics the diploma skipped mostly not, first-year BE not yet studied.",
    missProbability: lateralEntrantMisses,
    foundationGap: null,
    truthNoise: 0.03,
    slipMultiplier: 1,
    guessMultiplier: 1,
    dontKnowIfUnknown: 0.35,
    dontKnowIfKnown: 0.02,
  },
  strong: {
    name: "strong",
    description: "Strong lateral entrant: nearly every foundation and diploma topic known, many of the skipped class 11–12 topics self-studied, some first-year BE already.",
    missProbability: { foundation: 0.01, "taught-by-origin": 0.02, "introduced-by-origin": 0.15, "missed-upper-school": 0.3, "first-year-be": 0.5 },
    foundationGap: null,
    truthNoise: 0.02,
    slipMultiplier: 0.8,
    guessMultiplier: 1,
    dontKnowIfUnknown: 0.3,
    dontKnowIfKnown: 0.01,
  },
  "weak-foundations": {
    name: "weak-foundations",
    description: "Lateral entrant with weak foundations: two class-8 clusters never learned (and everything that needs them), more scattered foundation gaps.",
    missProbability: { ...lateralEntrantMisses, foundation: 0.12, "taught-by-origin": 0.15 },
    foundationGap: { grade: 8, clusters: 2 },
    truthNoise: 0.03,
    slipMultiplier: 1.2,
    guessMultiplier: 1,
    dontKnowIfUnknown: 0.45,
    dontKnowIfKnown: 0.04,
  },
  careless: {
    name: "careless",
    description: "Typical lateral entrant's knowledge, but careless: slips 2.5× as often as the item's usual rate and rarely says \"I don't know\".",
    missProbability: lateralEntrantMisses,
    foundationGap: null,
    truthNoise: 0.03,
    slipMultiplier: 2.5,
    guessMultiplier: 1.3,
    dontKnowIfUnknown: 0.1,
    dontKnowIfKnown: 0.01,
  },
};

/** What the route says about a skill, in the simulator's terms. */
export function skillCategory(skill: Pick<LearnerSkill, "grade">, coverage: RouteSkillCoverage | undefined): SkillCategory {
  if (skill.grade >= 13) return "first-year-be";
  const origin = coverage?.origin ?? "none";
  if (origin === "core" || origin === "extended") return "taught-by-origin";
  if (origin === "intro") return "introduced-by-origin";
  return skill.grade >= 11 ? "missed-upper-school" : "foundation";
}

export type SyntheticStudent = {
  /** Used in every seed about this student. */
  studentKey: string;
  profile: StudentProfile;
  /** The true state, after noise. */
  knownSkillIds: ReadonlySet<string>;
  /** The clusters wiped out by the profile's foundation gap. */
  gapClusterIds: readonly string[];
};

/**
 * The world's real essential prerequisites: each essential edge kept with
 * probability conf. The same for every student of the world.
 */
export function trueEssentialPrerequisites(world: SimulationWorld, seed: number): ReadonlyMap<string, readonly string[]> {
  const random = namedRandom("true-edges", seed, world.name);
  const real = new Map<string, string[]>();
  for (const skill of world.graph.skills()) {
    const kept = world.graph
      .prerequisites(skill.skillId)
      .filter((edge) => edge.strength === "essential")
      .filter((edge) => random() < edge.conf)
      .map((edge) => edge.skillId);
    real.set(skill.skillId, kept);
  }
  return real;
}

export function generateSyntheticStudent(
  world: SimulationWorld,
  profile: StudentProfile,
  studentKey: string,
  seed: number,
  realPrerequisites: ReadonlyMap<string, readonly string[]> = trueEssentialPrerequisites(world, seed),
): SyntheticStudent {
  const random = namedRandom("student-truth", seed, studentKey);
  const { graph } = world;
  const route = graph.route(world.routeId);
  const gapClusterIds = profile.foundationGap ? chooseGapClusters(world, profile.foundationGap, random) : [];
  const wipedOut = new Set(gapClusterIds);
  const known = new Set<string>();
  for (const skillId of topologicalSkillOrder(graph)) {
    const skill = graph.skill(skillId)!;
    const missed = wipedOut.has(skill.cluster) || random() < profile.missProbability[skillCategory(skill, route?.coverageBySkillId.get(skillId))];
    const prerequisitesKnown = (realPrerequisites.get(skillId) ?? []).every((prerequisiteId) => known.has(prerequisiteId));
    if (!missed && prerequisitesKnown) known.add(skillId);
  }
  for (const skill of graph.skills()) {
    if (random() >= profile.truthNoise) continue;
    if (known.has(skill.skillId)) known.delete(skill.skillId);
    else known.add(skill.skillId);
  }
  return { studentKey, profile, knownSkillIds: known, gapClusterIds };
}

/** Clusters of the gap's grade that something in the route stands on, picked at random. */
function chooseGapClusters(world: SimulationWorld, gap: { grade: number; clusters: number }, random: RandomSource): string[] {
  const { graph } = world;
  const clusterIds = new Set<string>();
  for (const skill of graph.skills()) {
    if (skill.grade === gap.grade && graph.dependents(skill.skillId).length > 0) clusterIds.add(skill.cluster);
  }
  return shuffled(random, [...clusterIds].sort()).slice(0, gap.clusters).sort();
}

/**
 * Each item's true guess and slip: the kind's plan values times a
 * log-normal factor (spread 0.35, so most land within ×0.5…×2), capped so a
 * guess stays below 0.5 and a slip below 0.4.
 */
export function trueItemParameters(world: SimulationWorld, seed: number, spread = 0.35): ReadonlyMap<string, GuessSlip> {
  const parameters = new Map<string, GuessSlip>();
  for (const skill of world.graph.skills()) {
    for (const item of world.itemBank.itemsForSkill(skill.skillId)) {
      const random = namedRandom("item-truth", seed, item.itemId);
      const kind = defaultGuessSlipByItemKind[item.itemKind];
      const baseGuess = item.guessOverride ?? kind.guess;
      const baseSlip = item.slipOverride ?? kind.slip;
      parameters.set(item.itemId, {
        guess: Math.min(0.5, baseGuess * Math.exp(spread * randomStandardNormal(random))),
        slip: Math.min(0.4, baseSlip * Math.exp(spread * randomStandardNormal(random))),
      });
    }
  }
  return parameters;
}

export type SimulatedResponse = { outcome: AttemptOutcome; gradedCorrectness: number };

/** The student's answer to one item: the same every time this student meets this item. */
export function simulatedResponse(student: SyntheticStudent, item: PlacementItem, itemTruth: GuessSlip, seed: number): SimulatedResponse {
  const random = namedRandom("response", mixSeeds(seed, student.studentKey), item.itemId);
  const { profile } = student;
  const knows = student.knownSkillIds.has(item.skillId);
  const dontKnowRoll = random();
  const answerRoll = random();
  if (dontKnowRoll < (knows ? profile.dontKnowIfKnown : profile.dontKnowIfUnknown)) return { outcome: "dont-know", gradedCorrectness: 0 };
  const correctChance = knows ? 1 - Math.min(0.6, itemTruth.slip * profile.slipMultiplier) : Math.min(0.6, itemTruth.guess * profile.guessMultiplier);
  return answerRoll < correctChance ? { outcome: "correct", gradedCorrectness: 1 } : { outcome: "incorrect", gradedCorrectness: 0 };
}
