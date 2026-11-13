// What a finished placement test reports (plan §6.2 "The placement test",
// step 8, and §8 feature 2: the "where your foundations break" screen).
//
// Everything is derived from the final P(known) per skill, the same values
// the learner model holds after the test's answers:
// - known / unknown / uncertain: the knowledge class (mastery.ts);
// - the outer fringe: not known, every essential prerequisite known (ready to
//   learn now); the inner fringe: known, and no known skill requires it (the
//   top edge of what the student knows);
// - foundation breaks: the skills where the foundations actually break, i.e.
//   unknown skills whose essential prerequisites are all known, lowest grade
//   first. A gap higher up that rests on another gap isn't a break of its own;
//   fixing the lower one comes first;
// - per-cluster summaries, each with the grade its gaps come from ("from
//   class 8"), and how many of them the old syllabus never taught;
// - the next skills to teach (mastery.ts `rankNextSkills`), for the plan.

import { gradeLabel } from "../graph/compileGraph.js";
import { compareStrings, type LearnerGraphView } from "./graphView.js";
import type { LearnerModelParameters } from "./learnerParameters.js";
import type { KnowledgeClass, LearnerSnapshot, SkillMasterySnapshot } from "./learnerTypes.js";
import { classifyKnowledge, innerFringeSkillIds, outerFringeSkillIds, rankNextSkills, type NextSkillCandidate } from "./mastery.js";
import type { RoutePriorBasis } from "./priors.js";

export type PlacementSkillSummary = {
  skillId: string;
  name: string;
  cluster: string;
  strand: string;
  grade: number;
  /** "Class 8", "BE semester 1". */
  gradeLabel: string;
  probability: number;
  knowledge: KnowledgeClass;
  /** "route-gap": the student's old syllabus never taught it (or only introduced it). */
  priorBasis: RoutePriorBasis;
  /** Asked directly in this test (adaptive questions only; the held-out question doesn't count). */
  asked: boolean;
};

export type PlacementClusterVerdict = "solid" | "gap" | "mixed" | "uncertain";

export type PlacementClusterSummary = {
  clusterId: string;
  strand: string;
  /** Skills of the cluster in the test's scope. */
  skillCount: number;
  knownCount: number;
  unknownCount: number;
  uncertainCount: number;
  askedCount: number;
  /** The share of the cluster the student is expected to know. */
  meanProbability: number;
  lowestGrade: number;
  highestGrade: number;
  /**
   * solid: classified, no gaps; gap: classified, nothing known; mixed: some
   * known, some gaps; uncertain: under half of it classified.
   */
  verdict: PlacementClusterVerdict;
  /** Unknown skills, lowest grade first. */
  gapSkills: PlacementSkillSummary[];
  /** The lowest grade among the gaps, for "from class 8"; null with no gaps. */
  gapsFromGrade: number | null;
  gapsFromGradeLabel: string | null;
  /** Gaps the old syllabus never taught (prior basis "route-gap"). */
  routeGapCount: number;
};

export type PlacementGradeSummary = {
  grade: number;
  gradeLabel: string;
  known: number;
  unknown: number;
  uncertain: number;
};

export type FoundationBreak = PlacementSkillSummary & {
  /** Not-yet-known goal skills that are this skill or stand on it through essential edges. */
  unlockedGoalSkillCount: number;
};

export type PlacementResultSummary = {
  knownSkillIds: string[];
  unknownSkillIds: string[];
  uncertainSkillIds: string[];
  /** Share of the scope that is known or unknown. */
  classifiedShare: number;
  outerFringeSkillIds: string[];
  innerFringeSkillIds: string[];
  foundationBreaks: FoundationBreak[];
  gapsByGrade: PlacementGradeSummary[];
  clusters: PlacementClusterSummary[];
  /** The best next skills toward the goals, best first (at most `nextSkillCount`). */
  nextSkills: NextSkillCandidate[];
};

export type PlacementResultInput = {
  graph: LearnerGraphView;
  scope: ReadonlySet<string>;
  goalSkillIds: readonly string[];
  probabilityOf: (skillId: string) => number;
  knowledge: LearnerModelParameters["knowledge"];
  priorBasisOf: (skillId: string) => RoutePriorBasis;
  askedSkillIds: ReadonlySet<string>;
  /** The model's own snapshot when there is one (real statuses and misconceptions); otherwise built from the probabilities. */
  snapshot?: LearnerSnapshot;
  nextSkillCount?: number;
};

/** The results for a placement test's final probabilities. */
export function summarizePlacement(input: PlacementResultInput): PlacementResultSummary {
  const { graph, scope } = input;
  const scopeSkillIds = [...scope].sort(compareStrings);
  const summaryBySkillId = new Map<string, PlacementSkillSummary>();
  for (const skillId of scopeSkillIds) {
    const skill = graph.skill(skillId);
    if (!skill) throw new Error(`the placement's scope names unknown skill ${skillId}`);
    const probability = input.probabilityOf(skillId);
    summaryBySkillId.set(skillId, {
      skillId,
      name: skill.name,
      cluster: skill.cluster,
      strand: skill.strand,
      grade: skill.grade,
      gradeLabel: gradeLabel(skill.grade),
      probability,
      knowledge: classifyKnowledge(probability, input.knowledge),
      priorBasis: input.priorBasisOf(skillId),
      asked: input.askedSkillIds.has(skillId),
    });
  }
  const summaries = [...summaryBySkillId.values()];
  const withKnowledge = (knowledge: KnowledgeClass) => summaries.filter((summary) => summary.knowledge === knowledge).map((summary) => summary.skillId);
  const knownSkillIds = withKnowledge("known");
  const unknownSkillIds = withKnowledge("unknown");
  const uncertainSkillIds = withKnowledge("uncertain");

  const snapshot = input.snapshot ?? snapshotFromSummaries(summaries);
  const nextSkills = rankNextSkills({ graph, snapshot, goalSkillIds: input.goalSkillIds });
  const unlockCountBySkillId = new Map(nextSkills.map((candidate) => [candidate.skillId, candidate.unlockedGoalSkillCount]));
  const outerFringe = outerFringeSkillIds(graph, snapshot, scope);
  const foundationBreaks = outerFringe
    .map((skillId) => summaryBySkillId.get(skillId)!)
    .filter((summary) => summary.knowledge === "unknown")
    .map((summary): FoundationBreak => ({ ...summary, unlockedGoalSkillCount: unlockCountBySkillId.get(summary.skillId) ?? 0 }))
    .sort(
      (first, second) =>
        first.grade - second.grade ||
        second.unlockedGoalSkillCount - first.unlockedGoalSkillCount ||
        compareStrings(first.skillId, second.skillId),
    );

  return {
    knownSkillIds,
    unknownSkillIds,
    uncertainSkillIds,
    classifiedShare: scopeSkillIds.length === 0 ? 1 : (knownSkillIds.length + unknownSkillIds.length) / scopeSkillIds.length,
    outerFringeSkillIds: outerFringe,
    innerFringeSkillIds: innerFringeSkillIds(graph, snapshot, scope),
    foundationBreaks,
    gapsByGrade: gradeSummaries(summaries),
    clusters: clusterSummaries(summaries),
    nextSkills: nextSkills.slice(0, input.nextSkillCount ?? 5),
  };
}

function gradeSummaries(summaries: readonly PlacementSkillSummary[]): PlacementGradeSummary[] {
  const byGrade = new Map<number, PlacementGradeSummary>();
  for (const summary of summaries) {
    let row = byGrade.get(summary.grade);
    if (!row) byGrade.set(summary.grade, (row = { grade: summary.grade, gradeLabel: summary.gradeLabel, known: 0, unknown: 0, uncertain: 0 }));
    row[summary.knowledge] += 1;
  }
  return [...byGrade.values()].sort((first, second) => first.grade - second.grade);
}

function clusterSummaries(summaries: readonly PlacementSkillSummary[]): PlacementClusterSummary[] {
  const membersByClusterId = new Map<string, PlacementSkillSummary[]>();
  for (const summary of summaries) {
    const members = membersByClusterId.get(summary.cluster);
    if (members) members.push(summary);
    else membersByClusterId.set(summary.cluster, [summary]);
  }
  const clusters = [...membersByClusterId.entries()].map(([clusterId, members]): PlacementClusterSummary => {
    const count = (knowledge: KnowledgeClass) => members.filter((member) => member.knowledge === knowledge).length;
    const knownCount = count("known");
    const unknownCount = count("unknown");
    const uncertainCount = count("uncertain");
    const gapSkills = members
      .filter((member) => member.knowledge === "unknown")
      .sort((first, second) => first.grade - second.grade || compareStrings(first.skillId, second.skillId));
    const grades = members.map((member) => member.grade);
    const gapsFromGrade = gapSkills[0]?.grade ?? null;
    return {
      clusterId,
      strand: members[0].strand,
      skillCount: members.length,
      knownCount,
      unknownCount,
      uncertainCount,
      askedCount: members.filter((member) => member.asked).length,
      meanProbability: members.reduce((total, member) => total + member.probability, 0) / members.length,
      lowestGrade: Math.min(...grades),
      highestGrade: Math.max(...grades),
      verdict: clusterVerdict({ skillCount: members.length, knownCount, unknownCount }),
      gapSkills,
      gapsFromGrade,
      gapsFromGradeLabel: gapsFromGrade === null ? null : gradeLabel(gapsFromGrade),
      routeGapCount: gapSkills.filter((member) => member.priorBasis === "route-gap").length,
    };
  });
  // Lowest grade first: the screen reads from the earliest class up to first-year BE.
  return clusters.sort(
    (first, second) =>
      first.lowestGrade - second.lowestGrade || compareStrings(first.strand, second.strand) || compareStrings(first.clusterId, second.clusterId),
  );
}

export function clusterVerdict(counts: { skillCount: number; knownCount: number; unknownCount: number }): PlacementClusterVerdict {
  const classified = counts.knownCount + counts.unknownCount;
  if (classified * 2 < counts.skillCount) return "uncertain";
  if (counts.unknownCount === 0) return "solid";
  if (counts.knownCount === 0) return "gap";
  return "mixed";
}

/** Rows with just what the fringe and next-skill functions read, for a test run without a learner model (the simulator). */
function snapshotFromSummaries(summaries: readonly PlacementSkillSummary[]): LearnerSnapshot {
  return new Map(
    summaries.map((summary): [string, SkillMasterySnapshot] => [
      summary.skillId,
      {
        skillId: summary.skillId,
        probability: summary.probability,
        status: summary.knowledge === "known" ? "known" : summary.knowledge,
        knowledge: summary.knowledge,
        directAttempts: summary.asked ? 1 : 0,
        unaidedAttempts: summary.asked ? 1 : 0,
        distinctUnaidedItems: summary.asked ? 1 : 0,
        activeMisconceptionIds: [],
        lastEvidenceId: null,
        lastUpdatedAt: null,
        lastDirectAttemptAt: null,
      },
    ]),
  );
}
