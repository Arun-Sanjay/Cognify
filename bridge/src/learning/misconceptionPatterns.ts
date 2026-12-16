// Which mix-ups a student is showing, from their graded answers. Sanath's
// rules for the web quiz (backend/app/services/misconceptions.py on
// feat/kt-benchmarks-misconceptions), on the graph's own misconceptions:
//
// - a wrong answer that matches a misconception (a distractor that names it)
//   is evidence; the same question twice is still one piece of evidence;
// - two different questions make it a recurring pattern, not a one-off;
// - it's put right by answering two different questions that check for it,
//   unaided, since it last showed. Skills with a single such question need one.
//
// The learner model's own rule is separate and unchanged: mastery still needs
// no misconception in the last three attempts (learner/mastery.ts).

import type { CompiledItem } from "../graph/compileGraph.js";
import type { EvidenceRecord } from "../learner/learnerTypes.js";
import type { LearningGraph } from "./learningRuntime.js";

const recoveriesNeeded = 2;

export type MisconceptionPattern = {
  misconceptionId: string;
  skillId: string;
  /** Different questions it has shown on since it was last put right. */
  evidenceCount: number;
  isRecurring: boolean;
  lastSeenAt: string;
};

type Answer = Pick<EvidenceRecord, "skillId" | "itemId" | "phase" | "gradedCorrectness" | "misconceptionIds" | "hintsUsed" | "recordedAt">;

/** The skill's gradable questions a student with this misconception would get wrong. */
export function itemsCheckingMisconception(graph: LearningGraph, skillId: string, misconceptionId: string): CompiledItem[] {
  return graph.gradableItemsForSkill(skillId).filter((item) => item.misconceptions.includes(misconceptionId));
}

/** Every misconception still showing, the most recently seen first. `evidence` is oldest first. */
export function misconceptionPatterns(graph: LearningGraph, evidence: readonly Answer[]): MisconceptionPattern[] {
  type Open = { skillId: string; shownOn: Set<string>; recoveredOn: Set<string>; needed: number; lastSeenAt: string };
  const open = new Map<string, Open>();
  for (const answer of evidence) {
    // Held-out questions change nothing about the student, here as everywhere.
    if (answer.phase === "held-out") continue;
    for (const misconceptionId of answer.misconceptionIds) {
      const skillId = graph.misconception(misconceptionId)?.skillId;
      if (skillId === undefined) continue; // dropped from the graph since
      const pattern = open.get(misconceptionId) ?? {
        skillId,
        shownOn: new Set<string>(),
        recoveredOn: new Set<string>(),
        needed: Math.min(recoveriesNeeded, Math.max(1, itemsCheckingMisconception(graph, skillId, misconceptionId).length)),
        lastSeenAt: answer.recordedAt,
      };
      pattern.shownOn.add(answer.itemId);
      pattern.recoveredOn.clear();
      pattern.lastSeenAt = answer.recordedAt;
      open.set(misconceptionId, pattern);
    }
    if (answer.gradedCorrectness < 0.5 || answer.hintsUsed > 0) continue;
    for (const misconceptionId of graph.item(answer.itemId)?.misconceptions ?? []) {
      const pattern = open.get(misconceptionId);
      if (!pattern) continue;
      pattern.recoveredOn.add(answer.itemId);
      if (pattern.recoveredOn.size >= pattern.needed) open.delete(misconceptionId);
    }
  }
  return [...open]
    .map(([misconceptionId, pattern]) => ({
      misconceptionId,
      skillId: pattern.skillId,
      evidenceCount: pattern.shownOn.size,
      isRecurring: pattern.shownOn.size >= 2,
      lastSeenAt: pattern.lastSeenAt,
    }))
    .sort((first, second) => second.lastSeenAt.localeCompare(first.lastSeenAt) || (first.misconceptionId < second.misconceptionId ? -1 : 1));
}

/**
 * Questions that check the skill's latest mix-up: what practice asks next, so
 * the student meets the same idea in another question instead of just any
 * question on the skill. (chooseFreshItem keeps it from being the same one.)
 */
export function contrastItemIds(graph: LearningGraph, patterns: readonly MisconceptionPattern[], skillId: string): ReadonlySet<string> {
  const latest = patterns.find((pattern) => pattern.skillId === skillId);
  return new Set(latest ? itemsCheckingMisconception(graph, skillId, latest.misconceptionId).map((item) => item.id) : []);
}
