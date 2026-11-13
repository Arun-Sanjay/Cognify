// The tuning report, docs/simulation/placement-tuning.md: method, what was
// tried, the results per student profile, the chosen defaults and the
// limitations. Every number in it comes from one run of simulateCli.ts, so
// re-running the command with the same seed reproduces the file.

import { formatNumber, markdownTable } from "../../evaluation/markdownFormatting.js";
import type { LearnerModelParameters } from "../learnerParameters.js";
import type { PlacementParameters } from "../placement.js";
import type { GraphShape } from "./graphShape.js";
import { targetAccuracy, targetClassifiedShare, type ProfileSummary } from "./placementSimulation.js";
import type { EvaluatedCandidate, TuningResult } from "./placementTuning.js";
import type { StudentProfile } from "./syntheticStudents.js";

export type EvaluationBlock = {
  title: string;
  /** What the worlds are, in a sentence. */
  description: string;
  /** Summaries under the settings compared, by label ("plan values", "chosen"). */
  runs: { label: string; profiles: ProfileSummary[]; overall: ProfileSummary }[];
};

export type PlacementTuningReportInput = {
  generatedOn: string;
  command: string;
  seed: number;
  elapsedSeconds: number;
  tuningWorlds: { name: string; shape: GraphShape }[];
  evaluationWorlds: { name: string; shape: GraphShape }[];
  realGraph: { path: string; status: "missing" | "loaded" | "unusable"; detail: string; shape?: GraphShape; filled: string[] };
  tuningStudentsPerProfile: number;
  evaluationStudentsPerProfile: number;
  profiles: readonly StudentProfile[];
  tuning: TuningResult;
  evaluations: EvaluationBlock[];
  planValues: { model: LearnerModelParameters; placement: PlacementParameters };
  codeDefaults: { model: LearnerModelParameters; placement: PlacementParameters };
};

const percent = (value: number | null | undefined) => (value === null || value === undefined || !Number.isFinite(value) ? "—" : `${formatNumber(value * 100, 1)}%`);
const decimal = (value: number | null | undefined, places = 2) => formatNumber(value ?? null, places);

export function renderPlacementTuningReport(input: PlacementTuningReportInput): string {
  const sections = [
    header(input),
    summarySection(input),
    methodSection(input),
    tuningSection(input.tuning),
    ...input.evaluations.map(evaluationSection),
    reachingTheTargetSection(input),
    defaultsSection(input),
    limitationsSection(input),
  ];
  return `${sections.join("\n\n")}\n`;
}

function header(input: PlacementTuningReportInput): string {
  return [
    "# Placement test: tuning by simulation",
    "",
    `Generated ${input.generatedOn} by \`${input.command}\` (seed ${input.seed}, ${formatNumber(input.elapsedSeconds, 0)} s). Every number below comes from that run; run it again to refresh this file. The code is \`bridge/src/learner/placement.ts\` (the test) and \`bridge/src/learner/simulator/\` (this simulation); plan §6.2 "The placement test" and §10 "Before any students".`,
  ].join("\n");
}

function summarySection(input: PlacementTuningReportInput): string {
  const primary = input.evaluations[0];
  const plan = primary?.runs.find((run) => run.label === "plan values");
  const chosen = primary?.runs.find((run) => run.label === "chosen");
  const lines = ["## Summary", ""];
  if (plan && chosen) {
    lines.push(
      `- **With the plan's starting values** (κ ${input.planValues.model.placementPropagation.kappa}, γ ${input.planValues.model.placementPropagation.gammaPerHop}, ${input.planValues.model.placementPropagation.maxHops} hops, a 15-skill shortlist), the test classified ${percent(plan.overall.meanClassifiedShare)} of the in-scope skills in ${decimal(plan.overall.meanQuestions, 1)} questions on average, ${percent(plan.overall.meanAccuracy)} of them correctly (${primary.title.toLowerCase()}).`,
      `- **With the tuned values** it classified ${percent(chosen.overall.meanClassifiedShare)} in ${decimal(chosen.overall.meanQuestions, 1)} questions, ${percent(chosen.overall.meanAccuracy)} correctly; the weakest profile's accuracy was ${percent(Math.min(...chosen.profiles.map((profile) => profile.meanAccuracy)))}. Held-out AUROC ${decimal(chosen.overall.heldOutAuroc)} (plan values: ${decimal(plan.overall.heldOutAuroc)}).`,
    );
    const acceptance = chosen.profiles.every((profile) => profile.meanClassifiedShare >= targetClassifiedShare);
    const accurate = chosen.profiles.every((profile) => profile.meanAccuracy >= targetAccuracy);
    lines.push(
      `- **Acceptance** (plan §9 Phase 3: at least ${percent(targetClassifiedShare)} of in-scope skills classified in 30 questions or fewer, with accuracy reported and aimed at ${percent(targetAccuracy)}): ${acceptance ? "**met** on every profile" : "**not met**"}; accuracy ${accurate ? "at or above" : "below"} the aim on every profile${accurate ? "" : " (see the tables)"}.`,
    );
    const budget = input.tuning.stages.find((stage) => stage.stage.name === "question budget");
    if (budget) {
      const reaching = budget.evaluated.find((entry) => entry.overall.meanClassifiedShare >= targetClassifiedShare && entry.profiles.every((profile) => profile.meanAccuracy >= targetAccuracy));
      lines.push(
        reaching
          ? `- On the tuning graphs, ${reaching.candidate.label} would reach ${percent(targetClassifiedShare)} classified with accuracy at or above the aim.`
          : `- Even ${budget.evaluated.at(-1)!.candidate.label} didn't reach ${percent(targetClassifiedShare)} classified at the accuracy aim on the tuning graphs (${percent(budget.evaluated.at(-1)!.overall.meanClassifiedShare)}).`,
      );
    }
    const real = input.evaluations.find((block) => block.title.startsWith("Results on the real"));
    const realChosen = real?.runs.find((run) => run.label === "chosen");
    const realPlan = real?.runs.find((run) => run.label === "plan values");
    if (realChosen && realPlan) {
      lines.push(
        `- **On the real graph's skills** (${input.realGraph.filled.length === 0 ? "as compiled" : "with its missing edges, mappings and items filled in"}): ${percent(realPlan.overall.meanClassifiedShare)} classified with the plan's values, ${percent(realChosen.overall.meanClassifiedShare)} with the tuned ones, at ${percent(realChosen.overall.meanAccuracy)} accuracy (weakest profile ${percent(worstAccuracy(realChosen.profiles))}).`,
      );
    }
    const reviewed = input.evaluations.find((block) => block.title.startsWith("Reviewed"));
    const reviewedChosen = reviewed?.runs.find((run) => run.label === "chosen");
    if (reviewedChosen) {
      const belowAim = worstAccuracy(reviewedChosen.profiles) < targetAccuracy;
      lines.push(
        `- **What the graph's edges do**: on the same synthetic graphs with every edge reviewed (conf 0.9, weight 1), the tuned test classified ${percent(reviewedChosen.overall.meanClassifiedShare)} at ${percent(reviewedChosen.overall.meanAccuracy)} accuracy${belowAim ? ` (the weakest profile ${percent(worstAccuracy(reviewedChosen.profiles))}, under the aim: with every edge trusted, a slip spreads further, so false unknowns rise)` : ""}. Evidence spreads through conf × weight on every edge it crosses, so the faculty review of edges (plan §4.4 step 7) decides how far 30 questions go.`,
      );
    }
  }
  const same = sameSettings(input.tuning, input.codeDefaults);
  lines.push(
    same
      ? "- **The code's defaults are the tuned values**: `defaultPlacementParameters` and `tunedPlacementPropagation` in placement.ts (the propagation reaches the learner model through its parameters, `tunedPlacementModelOverrides`)."
      : "- **The code's defaults differ from this run's choice**: see \"Chosen defaults\" for both. Copy the chosen values into placement.ts (and re-run) if this run should set them.",
  );
  return lines.join("\n");
}

function worstAccuracy(profiles: readonly ProfileSummary[]): number {
  return Math.min(...profiles.map((profile) => profile.meanAccuracy));
}

/** The levers the run measured, with their numbers, for the decision the plan's estimate leaves open. */
function reachingTheTargetSection(input: PlacementTuningReportInput): string {
  const stage = (name: string) => input.tuning.stages.find((entry) => entry.stage.name === name);
  const budget = stage("question budget");
  const priors = stage("priors");
  const reviewed = input.evaluations.find((block) => block.title.startsWith("Reviewed"))?.runs.find((run) => run.label === "chosen");
  const primaryChosen = input.evaluations[0]?.runs.find((run) => run.label === "chosen");
  const met = primaryChosen !== undefined && primaryChosen.profiles.every((profile) => profile.meanClassifiedShare >= targetClassifiedShare);
  const lines = [
    `## What would reach ${percent(targetClassifiedShare)}`,
    "",
    `The plan expected 20–30 questions to classify about 75% of the skills, and marked it an estimate to check by simulation first. ${
      met ? "This run meets it on every profile; the levers measured here show the margin:" : "On these simulated students it doesn't hold, and the levers measured here are:"
    }`,
    "",
  ];
  if (budget) {
    lines.push(`- **More questions**: ${budget.evaluated.map((entry) => `${entry.candidate.label} → ${percent(entry.overall.meanClassifiedShare)}`).join(", ")} (accuracy ${budget.evaluated.map((entry) => percent(entry.overall.meanAccuracy)).join(", ")}). Two sittings of 25 would be one way to ask more.`);
  }
  if (reviewed) {
    lines.push(`- **A reviewed graph**: every edge at conf 0.9 and weight 1 gave ${percent(reviewed.overall.meanClassifiedShare)} in 30 questions, at ${percent(reviewed.overall.meanAccuracy)} accuracy.`);
  }
  if (priors) {
    const flat = priors.evaluated.find((entry) => entry.candidate.priors?.mode === "flat");
    const route = priors.evaluated.find((entry) => entry.candidate.priors?.mode === "route" && entry.candidate.priors.noiseSd === 0);
    if (flat && route) {
      lines.push(`- **The route priors already help**: flat 0.5 priors gave ${percent(flat.overall.meanClassifiedShare)} at ${percent(flat.overall.meanAccuracy)}, against ${percent(route.overall.meanClassifiedShare)} at ${percent(route.overall.meanAccuracy)} with them. Noisy priors classify more only by being wrong more (the priors table).`);
    }
  }
  lines.push(
    "- **A stronger model**: the decayed, conf × weight-scaled spread is the limit. Exact inference over knowledge states (ALEKS's way), or undamped spread along reviewed essential edges, would carry one answer further; that is a change to the learner model (placementUpdate.ts, propagation.ts), not to the test, and isn't made here.",
    "- **Not counting it as failure**: an uncertain skill isn't misplaced; the results screen can show it as \"not placed yet\", and the first tutor sessions probe it, since the model keeps learning from every answer.",
  );
  return lines.join("\n");
}

function methodSection(input: PlacementTuningReportInput): string {
  const shapeRows = [...input.tuningWorlds.map((world) => ["tuning", world]), ...input.evaluationWorlds.map((world) => ["evaluation", world])] as [string, { name: string; shape: GraphShape }][];
  if (input.realGraph.shape) shapeRows.push(["real graph", { name: "graph/build/graph.json", shape: input.realGraph.shape }]);
  const shapeTable = markdownTable(
    ["Used for", "World", "Skills", "Clusters", "Strands", "Grades", "Prereqs/skill", "Max", "Depth", "conf 0.9", "Goals", "Scope", "Askable"],
    shapeRows.map(([use, world]) => [
      use,
      world.name,
      String(world.shape.skills),
      String(world.shape.clusters),
      String(world.shape.strands),
      `${world.shape.skillsByGrade[0]?.grade ?? "—"}–${world.shape.skillsByGrade.at(-1)?.grade ?? "—"}`,
      decimal(world.shape.meanPrerequisites),
      String(world.shape.maxPrerequisites),
      String(world.shape.maxDepth),
      world.shape.edges === 0 ? "—" : percent(world.shape.highConfidenceEdges / world.shape.edges),
      String(world.shape.goals),
      String(world.shape.scope),
      String(world.shape.askableScopeSkills),
    ]),
    [false, false, true, true, true, false, true, true, true, true, true, true, true],
  );
  const profileTable = markdownTable(
    ["Profile", "Who", "Missed: foundation / diploma-taught / diploma-introduced / skipped class 11–12 / BE", "Slip ×", "\"I don't know\" when unknown"],
    input.profiles.map((profile) => [
      profile.name,
      profile.description,
      [
        profile.missProbability.foundation,
        profile.missProbability["taught-by-origin"],
        profile.missProbability["introduced-by-origin"],
        profile.missProbability["missed-upper-school"],
        profile.missProbability["first-year-be"],
      ]
        .map((value) => decimal(value))
        .join(" / ") + (profile.foundationGap ? `; ${profile.foundationGap.clusters} class-${profile.foundationGap.grade} clusters wiped out` : ""),
      decimal(profile.slipMultiplier, 1),
      decimal(profile.dontKnowIfUnknown),
    ]),
  );
  return [
    "## Method",
    "",
    "**The test** (placement.ts) follows plan §6.2: scope = the route's goals and all their ancestors; priors from the route (0.75 taught by the diploma, 0.30 a route gap, 0.50 otherwise); the next question is the item with the largest expected gain among a shortlist of skills nearest p = 0.5, never more than two in a row from one strand; \"I don't know\" counts as c = 0; one held-out question, reserved at random from the scope when the test starts and asked last, is graded but never used; the test stops at 30 questions (the held-out one included), at a classified share, or when the best expected gain falls below a floor after question 15. It runs in two levels: level 1 asks at most one question per topic cluster, scored by the clusters' uncertainty (Σ n_C·h(mean p)), for a budget of questions; level 2 asks about skills inside clusters still under the classified share. Answers update the model with the placement rule the learner model uses (placementUpdate.ts): log-odds plus log LR, spread to ancestors on a success and descendants on a failure by κ·γ^(hops−1)·Π(conf × weight).",
    "",
    "**Graphs.** Synthetic graphs shaped like the v1 lateral-entry graph (syntheticGraph.ts), different seeds for tuning and for evaluation, so the chosen values are checked on graphs they weren't tuned on:",
    "",
    shapeTable,
    "",
    `**The real graph** (\`${input.realGraph.path}\`): ${input.realGraph.detail}${input.realGraph.filled.length > 0 ? ` Filled in for this run: ${input.realGraph.filled.join("; ")}.` : ""}`,
    "",
    "**Students** (syntheticStudents.ts). The true knowledge state is closed under essential prerequisites: a skill is known only if it wasn't missed and every *real* essential prerequisite is known, where each essential edge is real with probability equal to its conf (drawn once per graph). Then 2–3% of skills are flipped (forgetting, knowing things out of order). Misses depend on the profile and on what the route says about the skill:",
    "",
    profileTable,
    "",
    "**Answers.** Each item has its own true guess and slip, drawn around its kind's values (log-normal, spread 0.35), so the model, which knows only the kind's values (MCQ 0.25/0.10, CAS-checked 0.03/0.12), is misspecified as it will be with real items. A student who doesn't know a skill presses \"I don't know\" with the profile's chance, else guesses; one who knows it slips with the item's slip times the profile's multiplier. A student's answer to a given item is fixed by a seed, so every setting compared sees the same students giving the same answers (common random numbers).",
    "",
    `**Measures**, per student, against the true state: classified share (known or unknown, of the scope); accuracy (of the classified skills, the share whose class matches the truth); false known and false unknown (of the scope); questions used; the questions it took to pass ${percent(targetClassifiedShare)} classified. Per profile: held-out AUROC (each test's held-out prediction against its answer, pooled; plan §10's placement validity) and the adaptive questions' AUROC (expected near 0.5: the test asks where it is least sure).`,
    "",
    `**Tuning** (placementTuning.ts): a coordinate search, one group of parameters per stage, the rest held at the best so far, on ${input.tuningStudentsPerProfile} students per profile per tuning graph. Choice rule: among settings whose every profile has mean accuracy ≥ ${percent(targetAccuracy)}, the highest mean classified share, except that the current value (the plan's, or an earlier stage's choice) stays unless another beats it by more than a point (smaller differences are within the simulation's noise); within that point, fewer questions, then higher accuracy. If none qualifies, the highest worst-profile accuracy. Stages marked *report only* show a rule's cost or a risk and never change the choice. The evaluation then uses ${input.evaluationStudentsPerProfile} students per profile per graph.`,
  ].join("\n");
}

function tuningSection(tuning: TuningResult): string {
  const blocks = ["## What was tried"];
  for (const stage of tuning.stages) {
    const rows = stage.evaluated.map((entry, index) => candidateRow(entry, index === stage.chosenIndex));
    blocks.push(
      [
        `### ${capitalize(stage.stage.name)}${stage.stage.reportOnly ? " (report only)" : ""}`,
        "",
        stage.stage.question,
        "",
        markdownTable(
          ["Setting", "Classified", "Accuracy", "Worst profile accuracy", "Wrong (of scope)", "Questions", "Held-out AUROC", "Reached 75%", ""],
          rows,
          [false, true, true, true, true, true, true, true, false],
        ),
      ].join("\n"),
    );
  }
  return blocks.join("\n\n");
}

function candidateRow(entry: EvaluatedCandidate, chosen: boolean): string[] {
  return [
    entry.candidate.label,
    percent(entry.overall.meanClassifiedShare),
    percent(entry.overall.meanAccuracy),
    percent(Math.min(...entry.profiles.map((profile) => profile.meanAccuracy))),
    percent(entry.overall.meanWrongShare),
    decimal(entry.overall.meanQuestions, 1),
    decimal(entry.overall.heldOutAuroc),
    percent(entry.overall.shareReachingTarget),
    chosen ? "**chosen**" : entry.feasible ? "" : "accuracy < 85%",
  ];
}

function evaluationSection(block: EvaluationBlock): string {
  const lines = [`## ${block.title}`, "", block.description, ""];
  for (const run of block.runs) {
    lines.push(
      `**${capitalize(run.label)}**`,
      "",
      markdownTable(
        [
          "Profile",
          "Students",
          "Questions",
          "Classified (mean)",
          "Classified (10th pct)",
          "Reached 75%",
          "Accuracy",
          "False known",
          "False unknown",
          "Truly known",
          "Held-out AUROC",
          "Adaptive AUROC",
          "Questions to 75% (median)",
          "Stopped by",
        ],
        [...run.profiles, run.overall].map((profile) => [
          profile.profile,
          String(profile.students),
          decimal(profile.meanQuestions, 1),
          percent(profile.meanClassifiedShare),
          percent(profile.p10ClassifiedShare),
          percent(profile.shareReachingTarget),
          percent(profile.meanAccuracy),
          percent(profile.meanFalseKnownShare),
          percent(profile.meanFalseUnknownShare),
          percent(profile.meanTrueKnownShare),
          decimal(profile.heldOutAuroc),
          decimal(profile.adaptiveAuroc),
          profile.medianQuestionsToTarget === null ? "—" : String(profile.medianQuestionsToTarget),
          Object.entries(profile.stopReasons)
            .map(([reason, count]) => `${reason} ${count}`)
            .join(", "),
        ]),
        [false, true, true, true, true, true, true, true, true, true, true, true, true, false],
      ),
      "",
    );
  }
  return lines.join("\n").trimEnd();
}

function defaultsSection(input: PlacementTuningReportInput): string {
  const chosenModel = input.tuning.modelParameters;
  const chosenPlacement = input.tuning.placementParameters;
  const plan = input.planValues;
  const code = input.codeDefaults;
  const rows: string[][] = [
    ["placement κ (`placementPropagation.kappa`)", String(plan.model.placementPropagation.kappa), String(chosenModel.placementPropagation.kappa), String(code.model.placementPropagation.kappa), "placement.ts `tunedPlacementPropagation`"],
    ["placement γ per hop", String(plan.model.placementPropagation.gammaPerHop), String(chosenModel.placementPropagation.gammaPerHop), String(code.model.placementPropagation.gammaPerHop), "placement.ts `tunedPlacementPropagation`"],
    ["placement hops", String(plan.model.placementPropagation.maxHops), String(chosenModel.placementPropagation.maxHops), String(code.model.placementPropagation.maxHops), "placement.ts `tunedPlacementPropagation`"],
    ["shortlist (skills nearest 0.5)", String(plan.placement.shortlistSize), String(chosenPlacement.shortlistSize), String(code.placement.shortlistSize), "placement.ts `defaultPlacementParameters`"],
    ["selection", plan.placement.selection, chosenPlacement.selection, code.placement.selection, "placement.ts `defaultPlacementParameters`"],
    ["level-1 (cluster) questions", String(plan.placement.clusterLevel.maxQuestions), String(chosenPlacement.clusterLevel.maxQuestions), String(code.placement.clusterLevel.maxQuestions), "placement.ts `defaultPlacementParameters`"],
    ["stop at classified share", String(plan.placement.classifiedShareToStop), String(chosenPlacement.classifiedShareToStop), String(code.placement.classifiedShareToStop), "placement.ts `defaultPlacementParameters`"],
    ["minimum expected gain (after question 15)", String(plan.placement.minimumInformationGainBits), String(chosenPlacement.minimumInformationGainBits), String(code.placement.minimumInformationGainBits), "placement.ts `defaultPlacementParameters`"],
    ["most questions (held-out included)", String(plan.placement.maxQuestions), String(chosenPlacement.maxQuestions), String(code.placement.maxQuestions), "placement.ts `defaultPlacementParameters`"],
    ["same strand in a row", String(plan.placement.maxSameStrandInARow), String(chosenPlacement.maxSameStrandInARow), String(code.placement.maxSameStrandInARow), "placement.ts `defaultPlacementParameters`"],
  ];
  return [
    "## Chosen defaults",
    "",
    "The propagation values are the learner model's (learnerParameters.ts `placementPropagation`, still the plan's 0.6 / 0.7 / 3 hops there); placement.ts keeps the tuned ones as `tunedPlacementPropagation`, and the bridge passes them to its LearnerModel. The level-1 budget isn't in the plan (the plan only says the test runs in two levels); its \"plan\" value is this module's starting point. The known/unknown thresholds (0.80/0.20), the guess and slip per item kind and the route priors were held at the plan's values: they define what \"classified\" means and what the model believes, so tuning them for this criterion would be circular.",
    "",
    markdownTable(["Parameter", "Plan", "This run's choice", "In the code now", "Where"], rows),
  ].join("\n");
}

function limitationsSection(input: PlacementTuningReportInput): string {
  return [
    "## Limitations",
    "",
    "- **The students are synthetic.** The truth model (closure under the real essential edges, 2–3% flips, profile miss rates) is a guess at how real lateral entrants' knowledge is organized, and the tuned values fit it. The miss rates are not measured: no data on lateral entrants' maths exists (plan §4.6). Real students' states may be less structured, which would lower both the classified share and the accuracy; the pilot's held-out AUROC is the first real check.",
    "- **The graphs are synthetic, or the real skills with synthetic edges.** " +
      (input.realGraph.status === "loaded" && input.realGraph.filled.length === 0
        ? "The real graph was complete for this run, but its edges are LLM-proposed until faculty review them."
        : "The real graph's prerequisite edges, mappings or items weren't written yet, so its row tests the real skeleton's shape only. Re-run when graph:build has edges, units and items."),
    "- **conf × weight decides the reach.** The real graph's edge confidences and weights are unknown until its edge passes and review are done; the reviewed-graph run brackets the range.",
    "- **The model is the plan's factored one.** Each skill has its own probability and evidence spreads by the decayed rule, not by exact inference over knowledge states as ALEKS does; skills more than a few hops from any question stay near their prior, and the expected gain is a heuristic for the same reason.",
    "- **Items are idealized**: every one is code-graded right or wrong (no partial credit), true guess and slip vary around the kind's values but nothing else is wrong with an item, and response times, fatigue across 30 questions and a break between two sittings aren't modelled.",
    "- **One route.** Only the lateral-entry route was simulated; board-switch and catch-up students start from different priors and should be re-run when their routes exist.",
    "- **Sampling error.** With the student counts above, differences of a point or two between settings are within noise; the coordinate search can also miss interactions between stages.",
  ].join("\n");
}

function sameSettings(tuning: TuningResult, code: { model: LearnerModelParameters; placement: PlacementParameters }): boolean {
  const propagation = (parameters: LearnerModelParameters) => JSON.stringify(parameters.placementPropagation);
  const placement = (parameters: PlacementParameters) => JSON.stringify({ ...parameters, itemKinds: [...parameters.itemKinds].sort() });
  return propagation(tuning.modelParameters) === propagation(code.model) && placement(tuning.placementParameters) === placement(code.placement);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
