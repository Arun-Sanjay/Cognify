// Logging answers that contradict a prerequisite edge (plan §4.4 step 8,
// §6.2 "Keeping the LLM-built graph honest").
//
// If B essentially requires A, then "B right while A wrong" should be rare.
// Each time it happens it is logged against the edge A → B; edges that keep
// collecting violations across students are flagged for a person to review
// (ALEKS flags about 6% of its items this way). With tens of users these are
// prompts for a human, never automatic edits: nothing here changes the graph.
//
// What counts, so the log is signal rather than noise:
// - only essential edges (a helpful prerequisite isn't claimed to be needed);
// - "right" is a correct answer with no hints; "wrong" is incorrect or
//   "I don't know" (partial and hinted answers decide nothing);
// - both answers in the same session, and only in phases with no teaching
//   in between (diagnostic, probe, review, held-out). In a tutor session the
//   student may be taught A after getting it wrong, and a later right answer
//   on B would then be no contradiction.
// - the latest answer to each skill in the session is the one compared, in
//   either order: B right after A wrong, or A wrong after B right.

import type { LearnerGraphView } from "./graphView.js";
import { compareStrings } from "./graphView.js";
import type { EvidencePhase, EvidenceRecord } from "./learnerTypes.js";

export type EdgeViolation = {
  studentId: string;
  prerequisiteSkillId: string;
  dependentSkillId: string;
  /** The wrong answer to the prerequisite. */
  prerequisiteEvidenceId: number;
  /** The right answer to the skill that requires it. */
  dependentEvidenceId: number;
  sessionId: string;
  edgeConf: number;
  /** When the second of the two answers was recorded. */
  detectedAt: string;
};

const phasesWithoutTeaching: ReadonlySet<EvidencePhase> = new Set(["diagnostic", "probe", "review", "held-out"]);

type AnswerVerdict = "right" | "wrong" | "undecided";

function verdictOf(evidence: EvidenceRecord): AnswerVerdict {
  if (evidence.outcome === "correct" && evidence.hintsUsed === 0) return "right";
  if (evidence.outcome === "incorrect" || evidence.outcome === "dont-know") return "wrong";
  return "undecided";
}

/** Feed it evidence in replay order; it returns the violations each row reveals. */
export class EdgeViolationDetector {
  /** sessionId → skillId → the latest answer to that skill in the session. */
  private readonly latestAnswerBySession = new Map<string, Map<string, { evidenceId: number; verdict: AnswerVerdict }>>();

  constructor(private readonly graph: LearnerGraphView) {}

  observe(evidence: EvidenceRecord): EdgeViolation[] {
    if (!evidence.sessionId || !phasesWithoutTeaching.has(evidence.phase)) return [];
    let latestAnswerBySkillId = this.latestAnswerBySession.get(evidence.sessionId);
    if (!latestAnswerBySkillId) {
      latestAnswerBySkillId = new Map();
      this.latestAnswerBySession.set(evidence.sessionId, latestAnswerBySkillId);
    }
    const verdict = verdictOf(evidence);
    const violations: EdgeViolation[] = [];
    const violation = (prerequisiteSkillId: string, dependentSkillId: string, prerequisiteEvidenceId: number, dependentEvidenceId: number, edgeConf: number) =>
      violations.push({
        studentId: evidence.studentId,
        prerequisiteSkillId,
        dependentSkillId,
        prerequisiteEvidenceId,
        dependentEvidenceId,
        sessionId: evidence.sessionId!,
        edgeConf,
        detectedAt: evidence.recordedAt,
      });

    if (verdict === "right") {
      for (const edge of this.graph.prerequisites(evidence.skillId)) {
        const prerequisiteAnswer = latestAnswerBySkillId.get(edge.skillId);
        if (edge.strength === "essential" && prerequisiteAnswer?.verdict === "wrong") {
          violation(edge.skillId, evidence.skillId, prerequisiteAnswer.evidenceId, evidence.evidenceId, edge.conf);
        }
      }
    } else if (verdict === "wrong") {
      for (const edge of this.graph.dependents(evidence.skillId)) {
        const dependentAnswer = latestAnswerBySkillId.get(edge.skillId);
        if (edge.strength === "essential" && dependentAnswer?.verdict === "right") {
          violation(evidence.skillId, edge.skillId, evidence.evidenceId, dependentAnswer.evidenceId, edge.conf);
        }
      }
    }
    latestAnswerBySkillId.set(evidence.skillId, { evidenceId: evidence.evidenceId, verdict });
    return violations;
  }
}

export type EdgeViolationSummary = {
  prerequisiteSkillId: string;
  dependentSkillId: string;
  violationCount: number;
  studentCount: number;
  edgeConf: number;
};

/** Violations grouped by edge, most violated first (then by edge), for the human review list. */
export function summarizeEdgeViolations(violations: Iterable<EdgeViolation>): EdgeViolationSummary[] {
  const byEdge = new Map<string, { summary: EdgeViolationSummary; studentIds: Set<string> }>();
  for (const violation of violations) {
    const key = `${violation.prerequisiteSkillId}\u0000${violation.dependentSkillId}`;
    let entry = byEdge.get(key);
    if (!entry) {
      entry = {
        summary: {
          prerequisiteSkillId: violation.prerequisiteSkillId,
          dependentSkillId: violation.dependentSkillId,
          violationCount: 0,
          studentCount: 0,
          edgeConf: violation.edgeConf,
        },
        studentIds: new Set(),
      };
      byEdge.set(key, entry);
    }
    entry.summary.violationCount += 1;
    entry.studentIds.add(violation.studentId);
    entry.summary.studentCount = entry.studentIds.size;
  }
  return [...byEdge.values()]
    .map((entry) => entry.summary)
    .sort(
      (first, second) =>
        second.violationCount - first.violationCount ||
        compareStrings(first.prerequisiteSkillId, second.prerequisiteSkillId) ||
        compareStrings(first.dependentSkillId, second.dependentSkillId),
    );
}
