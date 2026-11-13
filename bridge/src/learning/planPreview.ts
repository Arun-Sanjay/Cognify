// The words for a planned session's parts (tutor/sessionPlanner.ts), as
// Today's "Start today's session" card lists them: "Quick win: Solve a
// linear equation", "Review: Factorising", "New: Simplify surds", "On your
// own: Simplify surds", "Retrieval: 3 questions". The tutor's segment list
// can use the same words, so the plan reads alike before and during a session.

import type { PlannedSegment } from "../tutor/sessionPlanner.js";
import type { PlanPreviewItem } from "./learningProtocol.js";

export function plannedSegmentTitle(segment: PlannedSegment, skillName: (skillId: string) => string): string {
  switch (segment.kind) {
    case "quick-win":
      return `Quick win: ${skillName(segment.skillId)}`;
    case "review":
      return `Review: ${skillName(segment.skillId)}`;
    case "new-skill":
      return `New: ${skillName(segment.skillId)}`;
    case "no-help-check":
      return `On your own: ${skillName(segment.skillId)}`;
    case "retrieval": {
      const count = segment.skillIds.length;
      return `Retrieval: ${count} question${count === 1 ? "" : "s"}`;
    }
  }
}

export function planPreviewItem(segment: PlannedSegment, skillName: (skillId: string) => string): PlanPreviewItem {
  return {
    kind: segment.kind,
    skillId: segment.kind === "retrieval" ? null : segment.skillId,
    title: plannedSegmentTitle(segment, skillName),
    estimatedMinutes: segment.estimatedMinutes,
  };
}
