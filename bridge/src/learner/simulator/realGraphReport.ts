// The real-graph report, docs/simulation/placement-real-graph.md: what is
// real and what is synthetic, the options' results per profile and per route,
// and the checks. Every number comes from one run of realGraphCli.ts. The
// recommendation is the one part written by hand: it sits between two markers
// and the CLI carries it over when it rewrites the file.

import { formatNumber, markdownTable } from "../../evaluation/markdownFormatting.js";
import type { RoutePriorBasis } from "../priors.js";
import type { GraphShape } from "./graphShape.js";
import { targetAccuracy, targetClassifiedShare, type ProfileSummary } from "./placementSimulation.js";
import type { OptionResult, RouteWorld } from "./realGraphStudy.js";
import type { StudentProfile } from "./syntheticStudents.js";

export const recommendationStartMarker = "<!-- recommendation:start (written by hand; realGraphCli.ts keeps this block when it rewrites the file) -->";
export const recommendationEndMarker = "<!-- recommendation:end -->";

export type RealGraphReportInput = {
  generatedOn: string;
  command: string;
  seed: number;
  elapsedSeconds: number;
  graph: {
    path: string;
    contentHash: string;
    skills: number;
    edges: number;
    agreedEdges: number;
    units: number;
    routes: number;
    items: number;
    placementItems: number;
  };
  routeWorlds: RouteWorld[];
  /** A synthetic graph the earlier tuning used, for comparison. */
  syntheticReference: { name: string; shape: GraphShape; meanEdgeFactorInScope: number };
  studentsPerProfile: number;
  probes: number;
  sittingQuestions: number;
  /** The model's tutoring values option d's probes are applied with. */
  tutoring: { kappa: number; gammaPerHop: number; maxHops: number; floor: number; ceiling: number };
  profiles: readonly StudentProfile[];
  results: OptionResult[];
  checks: {
    twoSittingsAgainstOne?: { students: number; differing: number; oneSittingOverall: ProfileSummary };
    /** Option e's bracket: the review also finds every agreed edge real. */
    confirmedTruth?: { base: OptionResult; trusted: OptionResult };
    /** Report only: options a, c and e with a longer hop limit. */
    longerReach?: { maxHops: number; results: OptionResult[] };
  };
  /** The hand-written recommendation block from the file being replaced (markers excluded), if any. */
  recommendation?: string;
};

const percent = (value: number | null | undefined) => (value === null || value === undefined || !Number.isFinite(value) ? "—" : `${formatNumber(value * 100, 1)}%`);
const decimal = (value: number | null | undefined, places = 2) => formatNumber(value ?? null, places);
const whole = (value: number) => value.toLocaleString("en-US");
/** "40.0%", or "40.0–40.8%" when the values differ. */
const rangeOfPercents = (values: readonly number[]) => {
  const low = percent(Math.min(...values));
  const high = percent(Math.max(...values));
  return low === high ? low : `${low.slice(0, -1)}–${high}`;
};

export function renderRealGraphReport(input: RealGraphReportInput): string {
  const sections = [
    header(input),
    summarySection(input),
    recommendationBlock(input),
    methodSection(input),
    resultsSection(input),
    syntheticComparisonSection(input),
    limitationsSection(input),
  ];
  return `${sections.join("\n\n")}\n`;
}

/** The text between the markers in an existing report (trimmed), or undefined when there is none. */
export function extractRecommendation(existing: string): string | undefined {
  const start = existing.indexOf(recommendationStartMarker);
  const end = existing.indexOf(recommendationEndMarker);
  if (start < 0 || end < start) return undefined;
  const block = existing.slice(start + recommendationStartMarker.length, end).trim();
  return block.length > 0 ? block : undefined;
}

function header(input: RealGraphReportInput): string {
  return [
    "# Placement test on the real graph v1",
    "",
    `Generated ${input.generatedOn} by \`${input.command}\` (seed ${input.seed}, graph \`${input.graph.contentHash.slice(0, 19)}…\`, ${formatNumber(input.elapsedSeconds, 0)} s). Every number below comes from that run; the Recommendation is the one part written by hand, and the command keeps it when it rewrites this file. The test is \`bridge/src/learner/placement.ts\`; the simulation is \`bridge/src/learner/simulator/\` (this run: \`realGraphStudy.ts\`, \`tutorProbes.ts\`); the earlier tuning on synthetic graphs, which chose the code's defaults, is [placement-tuning.md](placement-tuning.md). Plan §6.2 "The placement test", §9 Phase 3, §10 "Before any students".`,
  ].join("\n");
}

function find(input: RealGraphReportInput, key: string): OptionResult | undefined {
  return input.results.find((result) => result.option.key === key);
}

function worstAccuracy(result: { profiles: ProfileSummary[] }): number {
  return Math.min(...result.profiles.map((profile) => profile.meanAccuracy));
}

function meetsAcceptance(result: { profiles: ProfileSummary[] }): { classified: boolean; accurate: boolean } {
  return {
    classified: result.profiles.every((profile) => profile.meanClassifiedShare >= targetClassifiedShare),
    accurate: result.profiles.every((profile) => profile.meanAccuracy >= targetAccuracy),
  };
}

function summarySection(input: RealGraphReportInput): string {
  const students = input.results[0]?.overall.students ?? 0;
  const lines = [
    "## Summary",
    "",
    `The graph is now real: ${whole(input.graph.skills)} skills, ${whole(input.graph.edges)} merged edges (${whole(input.graph.agreedEdges)} at conf 0.9), the ${input.routeWorlds.length} lateral-entry routes built from curriculum units, and ${whole(input.graph.placementItems)} code-checked items, with nothing filled in. The students are still synthetic: ${input.studentsPerProfile} of each of the ${input.profiles.length} profiles on each route, ${whole(students)} in all, the same students under every option. Pooled over the four routes:`,
    "",
  ];
  for (const result of input.results) {
    const { overall } = result;
    lines.push(
      `- **${result.option.label}**: ${percent(overall.meanClassifiedShare)} of the in-scope skills classified in ${decimal(overall.meanQuestions, 1)} answers, ${percent(overall.meanAccuracy)} of them correctly (weakest profile ${percent(worstAccuracy(result))}); false known ${percent(overall.meanFalseKnownShare)}, false unknown ${percent(overall.meanFalseUnknownShare)} of the scope; held-out AUROC ${decimal(overall.heldOutAuroc)}; ${percent(overall.shareReachingTarget)} of students passed 75%.`,
    );
  }
  const asIs = find(input, "a");
  if (asIs) {
    const { classified, accurate } = meetsAcceptance(asIs);
    const range = asIs.profiles.map((profile) => profile.meanClassifiedShare);
    lines.push(
      "",
      `**Acceptance** (plan §9 Phase 3: at least ${percent(targetClassifiedShare)} of in-scope skills classified in 30 questions or fewer, accuracy aimed at ${percent(targetAccuracy)}): ${classified ? "**met**" : "**not met**"} as the app runs today (${percent(Math.min(...range))}–${percent(Math.max(...range))} by profile), with accuracy ${accurate ? "above the aim on every profile" : "under the aim on some profile"}.`,
    );
    const passing = input.results.filter((result) => {
      const verdict = meetsAcceptance(result);
      return verdict.classified && verdict.accurate;
    });
    lines.push(
      passing.length === 0
        ? "None of the five options reaches 75% on every profile at 85% accuracy."
        : `Of the five options, these reach 75% on every profile at 85% accuracy: ${passing.map((result) => result.option.label).join("; ")}.`,
    );
  }
  return lines.join("\n");
}

function recommendationBlock(input: RealGraphReportInput): string {
  const body = input.recommendation ?? "## Recommendation\n\n_Not written yet: it is written by hand from the numbers below._";
  return [recommendationStartMarker, body, recommendationEndMarker].join("\n");
}

function methodSection(input: RealGraphReportInput): string {
  const { graph } = input;
  const routeRows = input.routeWorlds.map((route) => [
    route.routeId,
    String(route.shape.goals),
    String(route.shape.scope),
    `${route.scopeByPriorBasis["taught-by-origin"]} / ${route.scopeByPriorBasis["route-gap"]} / ${route.scopeByPriorBasis.default}`,
    String(route.shape.scopeClusters),
    String(route.shape.askableScopeSkills),
    String(route.shape.maxDepth),
    decimal(route.meanEdgeFactorInScope),
    decimal(route.meanTrustedEdgeFactorInScope),
  ]);
  routeRows.push([
    `${input.syntheticReference.name} (earlier tuning)`,
    String(input.syntheticReference.shape.goals),
    String(input.syntheticReference.shape.scope),
    "—",
    String(input.syntheticReference.shape.scopeClusters),
    String(input.syntheticReference.shape.askableScopeSkills),
    String(input.syntheticReference.shape.maxDepth),
    decimal(input.syntheticReference.meanEdgeFactorInScope),
    "—",
  ]);
  const profileRows = input.profiles.map((profile) => {
    const misses = profile.missProbability;
    const gap = profile.foundationGap ? `; ${profile.foundationGap.clusters} class-${profile.foundationGap.grade} clusters wiped out` : "";
    return [
      profile.name,
      profile.description,
      `${misses.foundation} / ${misses["taught-by-origin"]} / ${misses["introduced-by-origin"]} / ${misses["missed-upper-school"]} / ${misses["first-year-be"]}${gap}`,
      String(profile.slipMultiplier),
      String(profile.dontKnowIfUnknown),
    ];
  });
  return [
    "## Method",
    "",
    "### What is real now",
    "",
    `\`${graph.path}\` (\`${graph.contentHash}\`): ${whole(graph.skills)} skills, ${whole(graph.edges)} prerequisite edges after pass a, b and c were merged (${whole(graph.agreedEdges)} at conf 0.9, agreed by two passes; the rest conf 0.5), ${whole(graph.units)} curriculum units, ${graph.routes} routes and ${whole(graph.items)} items, of which ${whole(graph.placementItems)} are placement items (code-checked, not \`worked\`, not waiting for review). The simulator reads it through the learner's own adapter (\`learner/graphAdapter.ts\`), the same way the bridge does, and fills nothing in: it refuses a graph that is missing edges, a route or items.`,
    "",
    "Each lateral route, as the learner model sees it (goals: what the destination covers at core or extended depth; scope: the goals and all their ancestors; priors from \`learner/priors.ts\`: 0.75 taught by the origin at core depth or deeper, 0.30 a route gap, 0.50 otherwise). Mean edge factor is conf × weight averaged over the edges inside the scope: the share of an answer's log-odds one hop passes on (before κ); with the tuned κ 1 and γ 1, a skill three hops away gets about its cube.",
    "",
    markdownTable(
      ["Route", "Goals", "Scope", "Priors 0.75 / 0.30 / 0.50", "Clusters", "Askable", "Depth", "Mean edge factor", "… with agreed edges at weight 1"],
      routeRows,
      [false, true, true, false, true, true, true, true, true],
    ),
    "",
    buildTableNote(input.routeWorlds),
    "",
    "### What is still synthetic: the students",
    "",
    "The students are the earlier report's (syntheticStudents.ts), now on the real graph and the real routes. A student's true knowledge is closed under the essential prerequisites, each essential edge real with probability equal to its conf (drawn once for the graph, so every route and option shares one true structure), then 2–3% of skills are flipped. Misses depend on the profile and on what the real route says about the skill (taught by the diploma, only introduced, a class 11–12 topic the diploma skipped, first-year BE). Each item has its own true guess and slip around its kind's values (an MCQ with three choices around 1/3), and the model only knows the kind's values.",
    "",
    markdownTable(["Profile", "Who", "Missed: foundation / diploma-taught / diploma-introduced / skipped class 11–12 / BE", "Slip ×", "\"I don't know\" when unknown"], profileRows, [false, false, false, true, true]),
    "",
    "### The options",
    "",
    ...input.results.map((result) => `- **${result.option.label}**: ${result.option.description}`),
    "",
    `Every option starts from the code's defaults, which the bridge uses (learningRuntime.ts: \`learnerModelParameters(tunedPlacementModelOverrides)\`; \`defaultPlacementParameters\`): placement κ 1, γ 1, 3 hops; a 60-skill shortlist; selection by expected skills newly classified; 10 cluster questions first; stop at 85% classified or under 0.05 bits after question 15; at most 2 in a row from one strand; one held-out question. Option d's probes use the tutoring update with the model's tutoring values (κ ${input.tutoring.kappa}, γ ${input.tutoring.gammaPerHop}, ${input.tutoring.maxHops} hops, inferred values kept in [${decimal(input.tutoring.floor)}, ${decimal(input.tutoring.ceiling)}], no learning step) and are chosen from the same 60-skill shortlist by the same expected-gain rule, scored with that update; the held-out skill is never probed, and its answer is scored against the model's prediction after the session. Option e changes only the model's graph: the students and their answers are the ones every other option meets.`,
    "",
    "**Measures**, per student against the true state, then averaged per profile: classified share (known or unknown, of the scope); accuracy (of the classified skills, the share right); false known and false unknown (of the scope); answers used; whether the student passed 75%. Per profile, pooled: held-out AUROC (the held-out prediction against its answer, plan §10's placement validity). Students per profile: " +
      `${whole(input.studentsPerProfile * input.routeWorlds.length)} pooled over the routes, ${input.studentsPerProfile} per route.`,
  ].join("\n");
}

function buildTableNote(routes: readonly RouteWorld[]): string {
  const tables = routes.flatMap((route) => (route.buildTable ? [{ route, table: route.buildTable }] : []));
  if (tables.length === 0) return "The goals and priors above are the learner model's, which the app uses.";
  const parts = tables.map(
    ({ route, table }) =>
      `${route.routeId} ${table.goals} goals and ${table.scope} in scope against ${route.shape.goals} and ${route.shape.scope}, ${table.priorDifferences} priors different`,
  );
  const introGoals = tables.map(({ table }) => table.introOnlyGoals);
  const introTaught = tables.map(({ table }) => table.introTaughtAt075);
  const range = (values: number[]) => (Math.min(...values) === Math.max(...values) ? String(values[0]) : `${Math.min(...values)}–${Math.max(...values)}`);
  return `The goals and priors above are the learner model's (graphAdapter.ts, priors.ts), which the app uses. They differ from the route table the graph build writes into graph.json (\`destinationSkills\`, \`priors\`, bridge/src/graph/routePriors.ts; the numbers in docs/graph/graph-v1-statistics.md): the build counts a destination skill covered only at intro depth as a goal (${range(introGoals)} per route) and gives 0.75 to a skill the origin covers at any depth, intro included, where the learner model asks for core depth and gives 0.50 (${range(introTaught)} skills per route). Per route: ${parts.join("; ")}. The simulation follows the learner model, as the app does.`;
}

function headlineRow(label: string, summary: ProfileSummary, worst: number): string[] {
  return [
    label,
    decimal(summary.meanQuestions, 1),
    percent(summary.meanClassifiedShare),
    percent(summary.p10ClassifiedShare),
    percent(summary.shareReachingTarget),
    percent(summary.meanAccuracy),
    percent(worst),
    percent(summary.meanFalseKnownShare),
    percent(summary.meanFalseUnknownShare),
    decimal(summary.heldOutAuroc),
  ];
}

const headlineHeader = ["Option", "Answers", "Classified", "Classified (10th pct)", "Passed 75%", "Accuracy", "Worst profile accuracy", "False known", "False unknown", "Held-out AUROC"];
const headlineAlign = [false, true, true, true, true, true, true, true, true, true];

function resultsSection(input: RealGraphReportInput): string {
  const lines = ["## Results", ""];
  lines.push(
    "### All four routes",
    "",
    `${whole(input.results[0]?.overall.students ?? 0)} students per option. False known and false unknown are shares of the scope; accuracy is of the classified skills.`,
    "",
    markdownTable(
      headlineHeader,
      input.results.map((result) => headlineRow(result.option.label, result.overall, worstAccuracy(result))),
      headlineAlign,
    ),
  );

  const profileNames = input.profiles.map((profile) => profile.name);
  const perProfileRows: string[][] = [];
  for (const name of profileNames) {
    for (const result of input.results) {
      const summary = result.profiles.find((profile) => profile.profile === name);
      if (!summary) continue;
      perProfileRows.push([
        name,
        result.option.label,
        decimal(summary.meanQuestions, 1),
        percent(summary.meanClassifiedShare),
        percent(summary.shareReachingTarget),
        percent(summary.meanAccuracy),
        percent(summary.meanFalseKnownShare),
        percent(summary.meanFalseUnknownShare),
        decimal(summary.heldOutAuroc),
        percent(summary.meanTrueKnownShare),
      ]);
    }
  }
  lines.push(
    "",
    "### By profile",
    "",
    `Pooled over the four routes: ${whole(input.studentsPerProfile * input.routeWorlds.length)} students per profile, so ${whole(input.studentsPerProfile * input.routeWorlds.length)} held-out answers behind each AUROC. "Truly known" is the share of the scope the students really know (the same under every option except the bracket below).`,
    "",
    markdownTable(
      ["Profile", "Option", "Answers", "Classified", "Passed 75%", "Accuracy", "False known", "False unknown", "Held-out AUROC", "Truly known"],
      perProfileRows,
      [false, false, true, true, true, true, true, true, true, true],
    ),
  );

  const routeRows: string[][] = [];
  for (const route of input.routeWorlds) {
    for (const result of input.results) {
      const entry = result.byRoute.find((candidate) => candidate.routeId === route.routeId);
      if (!entry) continue;
      const range = entry.profiles.map((profile) => profile.meanClassifiedShare);
      routeRows.push([
        route.routeId,
        result.option.label,
        percent(entry.overall.meanClassifiedShare),
        `${percent(Math.min(...range))}–${percent(Math.max(...range))}`,
        percent(entry.overall.meanAccuracy),
        percent(worstAccuracy(entry)),
        percent(entry.overall.meanFalseKnownShare),
        percent(entry.overall.meanFalseUnknownShare),
        decimal(entry.overall.heldOutAuroc),
      ]);
    }
  }
  lines.push(
    "",
    "### By route",
    "",
    `All profiles, ${whole(input.studentsPerProfile * input.profiles.length)} students per route. With ${input.studentsPerProfile * input.profiles.length} held-out answers per route, an AUROC differs by a few hundredths from noise alone.`,
    "",
    markdownTable(
      ["Route", "Option", "Classified", "Classified, by profile", "Accuracy", "Worst profile accuracy", "False known", "False unknown", "Held-out AUROC"],
      routeRows,
      [false, false, true, false, true, true, true, true, true],
    ),
  );

  const basisLabels: [RoutePriorBasis, string][] = [
    ["taught-by-origin", "Taught by the diploma (0.75)"],
    ["route-gap", "Route gap (0.30)"],
    ["default", "Other (0.50)"],
  ];
  lines.push(
    "",
    "### Where the unclassified skills are",
    "",
    "Of the scope skills with each prior, the share classified at the end (all routes and profiles pooled).",
    "",
    markdownTable(
      ["Option", ...basisLabels.map(([, label]) => label)],
      input.results.map((result) => [result.option.label, ...basisLabels.map(([basis]) => percent(result.overall.classifiedShareByPriorBasis[basis]))]),
      [false, true, true, true],
    ),
  );
  const asIsShares = find(input, "a")?.overall.classifiedShareByPriorBasis;
  if (asIsShares && (asIsShares["taught-by-origin"] ?? 1) < (asIsShares["route-gap"] ?? 0)) {
    lines.push(
      "",
      "The route gaps (mostly first-year BE goals these students haven't studied) are settled faster than the skills the diploma taught. A wrong answer pushes down everything that stands on the skill, and in this scope that is a lot; a taught skill starts at 0.75, just under the known line, and only a right answer on something that stands on it raises it, so it waits for a question near it.",
    );
  }

  const confirmed = input.checks.confirmedTruth;
  if (confirmed) {
    lines.push(
      "",
      "### Option e, bracketed: the review finds every agreed edge real",
      "",
      "Option e keeps the students, so about one in ten agreed essential edges is still not a real prerequisite while the model trusts it fully; that is the cautious reading. The other end: the faculty review confirms every agreed edge (in the students' true structure every conf 0.9 essential edge is then real, the conf 0.5 ones still real half the time). The same students' misses, on that structure, under the code's defaults and under option e:",
      "",
      markdownTable(
        headlineHeader,
        [
          headlineRow(`${confirmed.base.option.label}, every agreed edge real`, confirmed.base.overall, worstAccuracy(confirmed.base)),
          headlineRow(`${confirmed.trusted.option.label}, every agreed edge real`, confirmed.trusted.overall, worstAccuracy(confirmed.trusted)),
        ],
        headlineAlign,
      ),
    );
  }

  const longer = input.checks.longerReach;
  if (longer) {
    const rows: string[][] = [];
    for (const result of longer.results) {
      const base = find(input, result.option.key);
      if (base) rows.push(headlineRow(base.option.label, base.overall, worstAccuracy(base)));
      rows.push(headlineRow(result.option.label, result.overall, worstAccuracy(result)));
    }
    lines.push(
      "",
      `### Outside the five options: evidence spreading ${longer.maxHops} hops (report only)`,
      "",
      `The code's κ 1, γ 1 and 3 hops were tuned on synthetic graphs nine skills deep, where 5 hops pushed the careless student's accuracy under 85%. The real graph's chains are far longer and its accuracy has room above the aim, so the hop limit was tried again here, on the same students. The code keeps 3 hops; this changes the learner model's parameters (\`placementPropagation.maxHops\`, passed by the bridge through \`tunedPlacementModelOverrides\`), which is the lead's call.`,
      "",
      markdownTable(headlineHeader, rows, headlineAlign),
    );
  }

  const checkLines = ["", "### Checks", ""];
  const sittings = input.checks.twoSittingsAgainstOne;
  if (sittings) {
    checkLines.push(
      `- **Two sittings against one**: option c (saved after ${input.sittingQuestions} answers, probabilities rebuilt from the saved answers, resumed) against the same ${2 * input.sittingQuestions} questions in one sitting: ${sittings.differing === 0 ? `identical for all ${whole(sittings.students)} students` : `${whole(sittings.differing)} of ${whole(sittings.students)} students differ`} (one sitting: ${percent(sittings.oneSittingOverall.meanClassifiedShare)} classified, ${percent(sittings.oneSittingOverall.meanAccuracy)} accurate). The model has no notion of time, so a break changes nothing; forgetting or fatigue between sittings isn't simulated.`,
    );
  }
  checkLines.push(
    `- **Nothing filled in**: every route's goals, priors, edges and items come from graph.json (the adapter ran with filling off).`,
    `- **Same students everywhere**: every option meets the same ${whole(input.results[0]?.overall.students ?? 0)} students giving the same answer to the same item (common random numbers), so differences between options are the options.`,
  );
  lines.push(...checkLines);
  return lines.join("\n");
}

function syntheticComparisonSection(input: RealGraphReportInput): string {
  const asIs = find(input, "a");
  const reference = input.syntheticReference;
  const route = input.routeWorlds[0];
  const lines = ["## Compared with the synthetic graphs", ""];
  lines.push(
    `The earlier report ran the same defaults on synthetic graphs (51.2% classified at 87.7% accuracy on its evaluation graphs; 71.3% at 83.7% with every edge reviewed). The real graph is shaped differently in the ways that matter for how far one answer reaches: its prerequisite chains are about ${route ? route.shape.maxDepth : "—"} skills deep against ${reference.shape.maxDepth}, and an edge passes on less (mean conf × weight ${route ? decimal(route.meanEdgeFactorInScope) : "—"} inside the scope, against ${decimal(reference.meanEdgeFactorInScope)} on ${reference.name}), because most edges carry a weight well under 1 (mean ${route ? decimal(route.meanEdgeWeightInScope) : "—"}).`,
  );
  if (asIs) {
    lines.push(
      "",
      `On the real graph the test as it runs classified ${percent(asIs.overall.meanClassifiedShare)} at ${percent(asIs.overall.meanAccuracy)} accuracy. The students truly know little of this scope (${asIs.profiles.map((profile) => `${profile.profile} ${percent(profile.meanTrueKnownShare)}`).join(", ")}): ${rangeOfPercents(input.routeWorlds.map((entry) => entry.beShareOfScope))} of it is first-year BE, and the graph's long chains make the closure strict. A mostly-unknown scope is easier to settle, because wrong answers spread to everything above them; the earlier report's synthetic students knew more (44.3% of their scope on average).`,
    );
  }
  return lines.join("\n");
}

function limitationsSection(input: RealGraphReportInput): string {
  return [
    "## Limitations",
    "",
    "- **The students are synthetic.** Their miss rates by route category are guesses, not measurements (plan §4.6: there is no data on lateral entrants' maths). The truth is closed under the real essential edges, and on a graph this deep that makes knowledge fragile: one missed early skill takes out a long chain above it, which is why the typical lateral entrant truly knows only about a fifth of the scope here. Real students know things out of order more often than 2–3%, which would lower both the classified share and the accuracy. The pilot's held-out AUROC is the first real check.",
    "- **conf is read as the chance an edge is real.** The truth draws each essential edge real with probability conf, so the merge's 0.9 and 0.5 are taken at face value; helpful edges never constrain the truth. Until faculty mark the gold sample (docs/graph/faculty-review-sample.md), nobody knows how right the graph's edges are.",
    `- **Option d is an optimistic stand-in for the first session.** The real tutor probes only after a student fails a skill twice, and probes the weakest prerequisite of that skill (mastery.ts \`choosePrerequisiteProbe\`); here the model picks the ${input.probes} most useful items anywhere in the scope. Teaching in the session (and the learning it causes) isn't simulated, so nothing is learned between answers.`,
    "- **Option e changes only the model's trust.** It sets weight 1 on every conf 0.9 edge, helpful ones included, while the students keep their structure; the bracket above shows the other end. Faculty review would also delete some edges and change some strengths, which neither run models.",
    "- **Items are idealized.** Every placement item is graded right or wrong by code, true guess and slip vary around the kind's values and nothing else is wrong with an item; response time, fatigue over 30–50 questions and a break between sittings aren't modelled.",
    "- **Defaults were tuned on synthetic graphs.** κ, γ, hops, shortlist and selection were chosen there (placement-tuning.md) and not re-tuned on this graph; this run measures them, and the options, as they are.",
    "- **Sampling error.** With these numbers of students, differences of about a point between options are within noise; AUROCs per route move by a few hundredths.",
  ].join("\n");
}
