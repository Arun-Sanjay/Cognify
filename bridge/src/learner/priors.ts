// Starting P(known) for every skill, from the student's route (plan §4.3
// "The route diff falls out of the mappings", §6.2 "Priors from the
// student's route"). This is the route-aware part of Cognify.
//
//   taught by the origin (core or extended depth)       0.75  (0.60 on Catch-up)
//   the destination needs it at core or extended depth,
//     and the origin never taught it or only introduced it   0.30
//   anything else                                         0.50
//
// "Taught" wins over "gap": a skill the origin taught properly isn't a gap
// just because the destination needs it too. On Catch-up, "taught" means an
// earlier grade covered it, which for these students often didn't stick.

import type { CoverageDepth, LearnerGraphView, RouteSkillCoverage } from "./graphView.js";
import type { LearnerModelParameters } from "./learnerParameters.js";
import type { LearnerTrack } from "./learnerTypes.js";

export type RoutePriorBasis = "taught-by-origin" | "route-gap" | "default";

export type RoutePrior = {
  prior: number;
  /** Why: the results screen says "never taught on your old syllabus" from "route-gap". */
  basis: RoutePriorBasis;
};

const taughtDepths: ReadonlySet<CoverageDepth> = new Set(["core", "extended"]);

export function routePriorForSkill(
  coverage: RouteSkillCoverage | undefined,
  track: LearnerTrack,
  routePriors: LearnerModelParameters["routePriors"],
): RoutePrior {
  const origin = coverage?.origin ?? "none";
  const destination = coverage?.destination ?? "none";
  if (taughtDepths.has(origin)) {
    return { prior: track === "catch-up" ? routePriors.taughtByOriginOnCatchUp : routePriors.taughtByOrigin, basis: "taught-by-origin" };
  }
  if (taughtDepths.has(destination)) return { prior: routePriors.routeGap, basis: "route-gap" };
  return { prior: routePriors.otherwise, basis: "default" };
}

export type StudentRoutePriors = {
  /** Every skill in the graph. */
  priorBySkillId: ReadonlyMap<string, RoutePrior>;
  /** False when the student has no route or the graph has no such route: every prior is then the default. */
  routeFound: boolean;
};

/** The priors for one student's route and track. */
export function routePriorsForStudent(
  graph: LearnerGraphView,
  student: { routeId: string | null; track: LearnerTrack },
  routePriors: LearnerModelParameters["routePriors"],
): StudentRoutePriors {
  const route = student.routeId ? graph.route(student.routeId) : undefined;
  const priorBySkillId = new Map<string, RoutePrior>();
  for (const skill of graph.skills()) {
    priorBySkillId.set(skill.skillId, routePriorForSkill(route?.coverageBySkillId.get(skill.skillId), student.track, routePriors));
  }
  return { priorBySkillId, routeFound: route !== undefined };
}
