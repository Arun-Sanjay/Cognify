// docs/graph/graph-v1-statistics.md: the course report's figures on the knowledge graph, written by
// `graphCli stats` from graphStatistics.ts's counts, the pass c ballot and the gold sample.
//
// Every sentence that states a fact about the graph is computed, or written only when the check
// behind it holds, so a regenerated report can't keep a claim the graph no longer supports (an
// edge count, "no edge runs backwards", "every conf 0.5 edge is one pass in three"). Ported from
// the Phase 2B integrator's gen.mjs; on the v1 graph it gives the same numbers.

import type { CompiledGraphContent } from "./compileGraph.js";
import { edgeFingerprint, edgeStructure, goldSampleFigures, type GoldSample } from "./goldSample.js";
import { gradeBands, type GradeBand, type GraphStatistics, type PassCBallot, type StatisticsInput } from "./graphStatistics.js";
import type { Edge } from "./types.js";

export interface StatisticsReportOptions {
  /** "v1", "v1.1", "v1.2": the graph version the report is about (plan §4.2). */
  label: string;
  /** YYYY-MM-DD, written as the day the figures were made; left out when absent, so the report depends only on the graph. */
  date?: string;
  /** False when graph/build/ is out of date and the figures come from graph/src compiled in memory. */
  buildUpToDate: boolean;
}

const thousands = (value: number) => value.toLocaleString("en-US");
const share = (part: number, whole: number, digits = 1) => `${((100 * part) / whole).toFixed(digits)}%`;
const escapeCell = (text: unknown) => String(text).replace(/\|/g, "\\|");
const pick = (counts: Record<string, number>, key: string) => counts[key] ?? 0;
const pairKey = (edge: { skill: string; requires: string }) => `${edge.skill}|${edge.requires}`;
const passSet = (edge: { passes: readonly string[] }) => edge.passes.join("");
const passLabel = (passes: string) => passes.split("").join(" + ");
const codeList = (ids: readonly string[]) => ids.map((id) => `\`${id}\``).join(", ");
const range = (values: readonly number[]) => (Math.min(...values) === Math.max(...values) ? `${Math.min(...values)}` : `${Math.min(...values)}–${Math.max(...values)}`);
const andList = (parts: readonly string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const numberWords = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const word = (value: number) => numberWords[value] ?? String(value);
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const ordinals = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinal = (value: number) => ordinals[value] ?? `${value}th`;
const plural = (value: number, singular: string, many = `${singular}s`) => `${value} ${value === 1 ? singular : many}`;

/** Landis and Koch's words for a kappa. */
function kappaWord(kappa: number): string {
  if (kappa < 0) return "poor";
  if (kappa <= 0.2) return "slight";
  if (kappa <= 0.4) return "fair";
  if (kappa <= 0.6) return "moderate";
  if (kappa <= 0.8) return "substantial";
  return "almost perfect";
}

/** "far more often than", "more often than", "about as often as"… for two yes rates in percent. */
function oftener(first: number, second: number): string {
  const difference = first - second;
  if (difference >= 15) return "far more often than";
  if (difference >= 5) return "more often than";
  if (difference > -5) return "about as often as";
  if (difference > -15) return "less often than";
  return "far less often than";
}

const bandLabel: Record<GradeBand, string> = { "5-8": "Classes 5–8", "9-10": "Classes 9–10", "11-12": "Classes 11–12", "13-14 (BE)": "BE semesters 1–2" };
/** Plan §4.1's estimate for the full spine, per band. */
const planBand: Record<GradeBand, [number, number]> = { "5-8": [140, 170], "9-10": [150, 180], "11-12": [200, 240], "13-14 (BE)": [100, 130] };
const versionScope: Record<string, string> = {
  v1: "the lateral-entry route of plan §4.2",
  "v1.1": "with the board-switch routes of plan §4.2",
  "v1.2": "with the catch-up routes of plan §4.2",
};
const trackOrder = ["lateral", "board-switch", "catch-up"];

export function renderStatisticsReport(input: StatisticsInput, S: GraphStatistics, sample: GoldSample, options: StatisticsReportOptions): string {
  const { result, content, contentHash, ballot } = input;
  const { source, validation } = result;
  const reduced = validation.reducedEdges;
  const skills = new Map(content.skills.map((skill) => [skill.id, skill]));
  const sourceSkills = new Map(source.skills.map((skill) => [skill.id, skill]));
  const clusterNames = new Map(content.clusters.map((cluster) => [cluster.id, cluster.name]));
  const strandNames = new Map(content.strands.map((strand) => [strand.id, strand.name]));
  const grade = (id: string) => skills.get(id)!.gradeLabel;
  const name = (id: string) => escapeCell(skills.get(id)!.name);
  const structure = edgeStructure(content.skills.map((skill) => skill.id), reduced);
  const reach = structure.reach;
  const E = S.edges;
  const AB = S.agreementAB;
  const C = S.passC;
  const label = options.label;

  // Pass c's ballot against the graph now: which conf 0.5 edges it voted against, which are newer.
  const ballotKeys = new Set(ballot.disputed.map(pairKey));
  const conf05 = reduced.filter((edge) => edge.conf === 0.5);
  const conf05Newer = conf05.filter((edge) => !ballotKeys.has(pairKey(edge)));
  const conf05Voted = conf05.length - conf05Newer.length;
  const ballotInBuild = reduced.filter((edge) => ballotKeys.has(pairKey(edge)));
  const ballotConfirmed = ballotInBuild.filter((edge) => edge.passes.includes("c")).length;
  const ballotStillHalf = ballotInBuild.filter((edge) => edge.conf === 0.5).length;
  const ballotGone = ballot.disputed.length - ballotInBuild.length;
  const passes = [...new Set(source.edgeProposals.map((proposal) => proposal.pass))].sort();
  const allThree = reduced.filter((edge) => ["a", "b", "c"].every((pass) => edge.passes.includes(pass))).length;

  const essentialTotal = pick(E.byStrength, "essential");
  const helpfulTotal = pick(E.byStrength, "helpful");
  const strengthConf = (strength: string, conf: number) => pick(E.byStrengthConf, `${strength} @ ${conf}`);
  const essentialWithHelpful = reduced.filter((edge) => edge.strength === "essential" && edge.proposals.some((proposal) => proposal.strength === "helpful"));
  const conf05Essential = conf05.filter((edge) => edge.strength === "essential").sort((a, b) => reach(b) - reach(a) || pairKey(a).localeCompare(pairKey(b)));
  const conf05Helpful = conf05.filter((edge) => edge.strength === "helpful").sort((a, b) => a.skill.localeCompare(b.skill) || a.requires.localeCompare(b.requires));
  const topReach = [...reduced].sort((a, b) => reach(b) - reach(a) || pairKey(a).localeCompare(pairKey(b))).slice(0, 25);
  const uncertainHubs = reduced.filter((edge) => edge.conf === 0.5 && reach(edge) >= 50).sort((a, b) => reach(b) - reach(a) || pairKey(a).localeCompare(pairKey(b)));
  const splitHubs = essentialWithHelpful.filter((edge) => reach(edge) >= 100).sort((a, b) => reach(b) - reach(a) || pairKey(a).localeCompare(pairKey(b)));
  const gatewayEdges = reduced.filter((edge) => sourceSkills.get(edge.requires)!.gateway || sourceSkills.get(edge.skill)!.gateway);
  const relatedRows = content.relatesTo
    .map(([first, second]) => ({ first, second, edge: reduced.find((edge) => (edge.skill === first && edge.requires === second) || (edge.skill === second && edge.requires === first)) }))
    .filter((row): row is { first: string; second: string; edge: Edge } => row.edge !== undefined);
  const relatesAndRequires = result.problems.filter((problem) => problem.code === "relates-and-requires").length;
  const essentialDepth = (() => {
    const memo = new Map<string, number>();
    const essentialBelow = new Map(content.skills.map((skill) => [skill.id, reduced.filter((edge) => edge.skill === skill.id && edge.strength === "essential").map((edge) => edge.requires)]));
    const depthOf = (id: string): number => {
      const known = memo.get(id);
      if (known !== undefined) return known;
      const below = essentialBelow.get(id)!;
      const value = below.length > 0 ? 1 + Math.max(...below.map(depthOf)) : 0;
      memo.set(id, value);
      return value;
    };
    return Math.max(...content.skills.map((skill) => depthOf(skill.id)));
  })();
  const edgeRow = (edge: Edge) => `| \`${edge.skill}\` ${name(edge.skill)} (${grade(edge.skill)}) | \`${edge.requires}\` ${name(edge.requires)} (${grade(edge.requires)}) | ${edge.strength} | ${edge.conf} | ${passLabel(passSet(edge))} | ${reach(edge)} |`;
  const edgeHead = "| Skill | Needs | Strength | conf | Passes | Reach |\n|---|---|---|---|---|---|";
  const routeRows = [...S.routes].sort((a, b) => trackOrder.indexOf(a.track) - trackOrder.indexOf(b.track) || a.id.localeCompare(b.id));
  const lateral = S.routes.filter((route) => route.track === "lateral");
  const boardSwitches = routeRows.filter((route) => route.track === "board-switch");
  const levelOf = new Map(content.frameworks.map((framework) => [framework.id, framework.level]));
  const strandsOf = (ids: readonly string[]) => [...new Set(ids.map((id) => skills.get(id)!.strand))].join(", ");
  const redundantWarnings = result.problems.filter((problem) => problem.code === "redundant-edge").length;
  const figures = goldSampleFigures(sample);
  const sampleKeys = new Set(sample.rows.map(pairKey));
  const sampleCurrent = sample.edgeHash === undefined || sample.edgeHash === edgeFingerprint(reduced, validation.redundantEdges.map((redundant) => redundant.edge));

  // Why a skill is in no route: unmapped; taught in a class 11–12 school unit; or only elsewhere.
  const noRoute = { unmapped: [] as string[], senior: [] as string[], other: [] as string[] };
  const seniorFrameworks = new Set<string>();
  const otherFrameworks = new Set<string>();
  for (const id of S.skillsInNoRoute) {
    const units = content.units.filter((unit) => unit.covers.some((coverage) => coverage.skill === id));
    if (units.length === 0) noRoute.unmapped.push(id);
    else if (units.some((unit) => levelOf.get(unit.framework) === "school" && (unit.class ?? 0) >= 11)) {
      noRoute.senior.push(id);
      for (const unit of units) if (levelOf.get(unit.framework) === "school" && (unit.class ?? 0) >= 11) seniorFrameworks.add(unit.framework);
    } else {
      noRoute.other.push(id);
      for (const unit of units) otherFrameworks.add(unit.framework);
    }
  }
  const schoolDestinationClasses = content.routes.flatMap((route) =>
    (route.destinationScopes ?? route.destination.map((framework) => ({ framework, from: undefined, to: undefined })))
      .filter((scope) => levelOf.get(scope.framework) === "school")
      .map((scope) => scope.to ?? 12),
  );
  const highestDestinationClass = schoolDestinationClasses.length > 0 ? Math.max(...schoolDestinationClasses) : undefined;
  const beFirstYears = [...new Set(content.routes.flatMap((route) => route.destination).filter((framework) => levelOf.get(framework) === "be"))].sort();

  const header = [
    `# Knowledge graph ${label}: statistics`,
    "",
    `These are the figures for the course report on Cognify's knowledge graph ${label}, ${versionScope[label] ?? "plan §4.2"}.${trackNote(label, S.routes)} They describe ${options.buildUpToDate ? "the compiled graph in `graph/build/`" : "the graph compiled from `graph/src/` (`graph/build/` was out of date)"} after the ${ordinal(passes.length)} edge pass, content hash \`${contentHash.slice(0, 19)}…\`${options.date ? `, built on ${options.date}` : ""}. They were computed with the pipeline's own loader and validator, the code behind \`npm run graph:check\`, so they match what graph:check and the app see. How to check the headline numbers yourself is at the end.`,
    "",
  ].join("\n");

  const reachesAll = S.reachability.ok === S.skills.total;
  const structuralCounts = (["cycle", "orphan", "route-starts-high", "unreachable-destination"] as const).map((code) => [code, result.problems.filter((problem) => problem.code === code).length] as const);
  const chain = S.structure.depth.longestChain;
  const bottom = chain[chain.length - 1];
  const top = chain[0];
  let st = `${header}
## Headline

| | |
|---|---|
| Skills | **${thousands(S.skills.total)}** (${S.skills.stubs === 0 ? "no stubs" : plural(S.skills.stubs, "stub")}) in ${S.skills.clusters} clusters and ${S.skills.strands} strands; ${thousands(S.skills.misconceptions)} misconceptions |
| Items | **${thousands(S.items.total)}**: ${thousands(S.items.total - S.items.manual)} with an answer proven by code, ${S.items.manual} manual (${S.items.manualShare}%) |
| Prerequisite edges | **${thousands(E.reduced)}** after transitive reduction (${thousands(E.merged)} proposed pairs, ${E.redundantDropped} implied by longer chains and dropped) |
| conf 0.9: two or more passes agree | **${thousands(pick(E.byConf, "0.9"))}** (${share(pick(E.byConf, "0.9"), E.reduced)}) |
| conf 0.5: one pass${conf05Newer.length === 0 ? " of three" : ""} | **${pick(E.byConf, "0.5")}** (${share(pick(E.byConf, "0.5"), E.reduced)})${conf05Newer.length === 0 ? "" : `: ${conf05Voted} that pass c voted against, ${conf05Newer.length} added since pass c`} |
| Essential / helpful | ${essentialTotal} / ${helpfulTotal} |
| Pass a and pass b agree | ${AB.beforeReduction.both} of ${thousands(AB.beforeReduction.either)} proposed pairs (${AB.beforeReduction.jaccard.toFixed(3)}); **${AB.afterReduction.both} of ${AB.afterReduction.either} edges after reduction (${AB.afterReduction.jaccard.toFixed(3)})** |
| Pass c (blind third vote on the ${C.overall.n} disputed edges) | said yes to **${C.overall.yes} (${C.overall.yesRate}%)** |
| Prerequisites per skill | mean ${S.structure.prerequisitesPerSkill.mean}, median ${S.structure.prerequisitesPerSkill.median}, most ${S.structure.prerequisitesPerSkill.max}; never more than ${S.structure.essentialPerSkill.max} essential |
| Depth | **${S.structure.depth.max} edges**, a chain of ${chain.length} skills from \`${bottom}\` (${grade(bottom)}) to \`${top}\` (${grade(top)}) |
| Every goal reaches the foundations | ${reachesAll ? `**yes**: all ${S.goalsUnion.n} goal skills of the ${S.routes.length} routes, and all ${S.skills.total} skills, trace back only to the ${S.roots.count} foundation roots` : `**no**: ${S.skills.total - S.reachability.ok} skills don't (${codeList(S.reachability.failing.slice(0, 10))}${S.reachability.failing.length > 10 ? "…" : ""}); ${S.goalsUnion.reachOk} of the ${S.goalsUnion.n} goal skills do`} |
| Curricula | ${content.counts.frameworks} frameworks, ${content.counts.units} mapped units, ${S.routes.length} routes |

## Skills

| Band | Skills | Plan §4.1 estimate for the full spine |
|---|---|---|
${gradeBands.map((band) => `| ${bandLabel[band]} | ${pick(S.skills.byBand, band)} | ${planBand[band][0]}–${planBand[band][1]} |`).join("\n")}
| **Total** | **${S.skills.total}** | 600–750 (v1 target 300–400) |

${bandParagraph(S, label, beFirstYears)}

- **By file:** ${Object.entries(S.skills.byFile).map(([file, total]) => `${file} ${total}`).join(", ")}.
- **By kind:** ${pick(S.skills.byKind, "procedure")} procedures, ${pick(S.skills.byKind, "concept")} concepts, ${pick(S.skills.byKind, "representation")} representations.
- **Clusters:** ${S.skills.clusters}, with ${S.skills.clusterSize.min}–${S.skills.clusterSize.max} skills each (median ${S.skills.clusterSize.median}). **Strands:** ${S.skills.strands}; the largest are ${Object.entries(S.skills.byStrand).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([strand, total]) => `${strand} (${total})`).join(", ")}.
- **Gateway skills** (hubs that need p ≥ 0.98 for mastery): ${S.skills.gateway}. **Diploma-only:** ${S.skills.diplomaOnly}. **Tagged foundation-root:** ${S.skills.foundationRootTagged}.
- **Misconceptions:** ${thousands(S.skills.misconceptions)}, ${(S.skills.misconceptions / S.skills.total).toFixed(1)} per skill, each with a remediation, in our own words.

## Items

${thousands(S.items.total)} items, ${S.items.checkedPerSkill.min}–${S.items.checkedPerSkill.max} code-checked items per skill (mean ${S.items.checkedPerSkill.mean}). Every non-manual item passes its check: the CAS proves the answer right and, for mcqs, every distractor wrong. Difficulty 1 / 2 / 3: ${pick(S.items.byDifficulty, "1")} / ${pick(S.items.byDifficulty, "2")} / ${pick(S.items.byDifficulty, "3")}.

| Kind | Items | | Verify type | Items | of which as an mcq's check |
|---|---|---|---|---|---|
`;
  const kinds = Object.entries(S.items.byKind);
  const verifyRows: Array<[string, number, number]> = Object.entries(S.items.byVerifyType)
    .filter(([type]) => type !== "mcq")
    .map(([type, total]) => [type, total + pick(S.items.mcqCheckTypes, type), pick(S.items.mcqCheckTypes, type)]);
  for (const type of Object.keys(S.items.mcqCheckTypes)) if (!verifyRows.some((row) => row[0] === type)) verifyRows.push([type, S.items.mcqCheckTypes[type], S.items.mcqCheckTypes[type]]);
  verifyRows.sort((a, b) => b[1] - a[1]);
  for (let index = 0; index < Math.max(kinds.length, verifyRows.length); index += 1) {
    const kind = kinds[index];
    const verify = verifyRows[index];
    st += `| ${kind ? kind[0] : ""} | ${kind ? kind[1] : ""} | | ${verify ? verify[0] : ""} | ${verify ? verify[1] : ""} | ${verify ? verify[2] || "" : ""} |\n`;
  }
  const reasons = manualReasons(S.items.manualReasons);
  st += `
The verify-type column counts each mcq under the check its choices are run through, so it adds up to ${thousands(S.items.total)}. ${pick(S.items.byKind, "mcq")} items are mcqs (${share(pick(S.items.byKind, "mcq"), S.items.total)}). ${S.items.complexForm} complex-number items also check the *form* of the answer (cartesian, polar or exponential).

**Manual share: ${S.items.manual} of ${thousands(S.items.total)} (${S.items.manualShare}%)**, against the ceiling of 10% per file (${Object.entries(S.items.manualByFile).map(([file, total]) => `${file} ${total} of ${S.items.itemsByFile[file]}`).join(", ")}). They are flagged \`needsReview\` for faculty${reasons ? `. Why code can't check them: ${reasons}` : ""}.

## Edges

### How they were made

Plan §4.4 step 4 asks for 2–3 independent passes that propose direct prerequisites only, with a rationale for each. Edges found by two or more passes get conf 0.9, and edges found once get 0.5.

| Pass | Who | Proposals | Essential / helpful |
|---|---|---|---|
${passes.map((pass) => passRow(pass, S, C.overall.n)).join("\n")}

A *disputed* edge is one that only pass a or only pass b proposed and that survived the transitive reduction. Pass c judged the ${C.overall.n} of them blind. The judges saw only each pair's ids, names, grades and descriptions, in a fixed shuffled order, and nothing about which pass proposed the pair, its strength or its rationale. They wrote only the edges they accepted. **All ${word(passes.length)} passes are a language model** (separate agents, separate instructions), so agreement between them measures consistency, not correctness. Only the faculty review below can measure correctness.

The compiler merges every pass's proposals into one edge per pair: conf 0.9 for two or more passes and 0.5 for one, the strongest strength any pass gave, and the mean weight. It keeps every rationale. Then it removes every edge a longer chain already implies (the transitive reduction).

### Strength and conf

| | conf 0.9 | conf 0.5 | All |
|---|---|---|---|
| essential | ${strengthConf("essential", 0.9)} | ${strengthConf("essential", 0.5)} | ${essentialTotal} |
| helpful | ${strengthConf("helpful", 0.9)} | ${strengthConf("helpful", 0.5)} | ${helpfulTotal} |
| **All** | **${pick(E.byConf, "0.9")}** | **${pick(E.byConf, "0.5")}** | **${E.reduced}** |

| Passes behind the edge | Edges | conf | Essential | Helpful |
|---|---|---|---|---|
${passSetRows(reduced, ballotKeys).join("\n")}

${allThree === 0 ? "No edge has all three passes, because pass c voted only on the edges a and b disagreed on." : `${capitalised(plural(allThree, "edge"))} ${allThree === 1 ? "has" : "have"} all three passes.`} ${conf05Paragraph(pick(E.byConf, "0.5"), conf05Voted, conf05Newer.length)} The mean weight of an edge is ${E.weight.mean} (median ${E.weight.median}). The ${E.redundantDropped} implied pairs the reduction dropped came from ${redundantSources(E.redundantByPassSet)}.

### Agreement between pass a and pass b

| | Before reduction | After reduction |
|---|---|---|
| Both a and b | ${AB.beforeReduction.both} | ${AB.afterReduction.both} |
| a only | ${AB.beforeReduction.aOnly} | ${AB.afterReduction.aOnly} |
| b only | ${AB.beforeReduction.bOnly} | ${AB.afterReduction.bOnly} |
| Either | ${thousands(AB.beforeReduction.either)} | ${AB.afterReduction.either} |
| **Agreement, both / either (Jaccard)** | **${AB.beforeReduction.jaccard.toFixed(3)}** | **${AB.afterReduction.jaccard.toFixed(3)}** |
| 2 × both / (a + b) (Dice, or F1 of one pass against the other) | ${AB.beforeReduction.dice.toFixed(3)} | ${AB.afterReduction.dice.toFixed(3)} |
| Share of pass a's edges that b also proposed | ${AB.beforeReduction.aConfirmedByB}% | ${AB.afterReduction.aConfirmedByB}% |
| Share of pass b's edges that a also proposed | ${AB.beforeReduction.bConfirmedByA}% | ${AB.afterReduction.bConfirmedByA}% |

${AB.afterReduction.jaccard > AB.beforeReduction.jaccard ? "The reduction raises agreement because many disagreements weren't really disagreements. One pass named a grandparent (A needs C) where the other named the parent (A needs B, B needs C), and the reduction removes the implied link. " : ""}For comparison, Yang et al. (2024) report an F1 of about 0.8 for GPT-4 recovering prerequisite links between NLP concepts (plan §4.4). Theirs is measured against human labels, though, and our ${AB.afterReduction.dice.toFixed(2)} is one model pass against another, so the two numbers aren't the same measure.

**On strength**, the ${AB.afterReduction.both} edges both passes proposed: both essential ${S.strengthAgreementAB.bothEssential}, both helpful ${S.strengthAgreementAB.bothHelpful}, split ${S.strengthAgreementAB.mixed}. That is ${(S.strengthAgreementAB.observed * 100).toFixed(1)}% agreement, **Cohen's κ = ${S.strengthAgreementAB.kappa.toFixed(2)}** (${kappaWord(S.strengthAgreementAB.kappa)}).${S.strengthAgreementAB.kappa <= 0.6 ? " The passes agree on *whether* an edge exists far more than on *how strong* it is." : ""} Because the merge keeps the strongest strength, ${essentialWithHelpful.length} of the ${essentialTotal} essential edges have at least one pass that called them helpful. This matters for the plan's target of 0.9 precision on essential edges.

### Pass c

| | Disputed | Yes | Yes rate |
|---|---|---|---|
| **All** | ${C.overall.n} | ${C.overall.yes} | **${C.overall.yesRate}%** |
${ballot.sets.map(({ set, files }) => `| Set ${set} (${files.join(", ")}) | ${C.bySet[String(set)].n} | ${C.bySet[String(set)].yes} | ${C.bySet[String(set)].yesRate}% |`).join("\n")}
${Object.entries(C.byFile).map(([file, votes]) => `| ${file} | ${votes.n} | ${votes.yes} | ${votes.yesRate}% |`).join("\n")}
| proposed only by pass a | ${C.sidedWithA.n} | ${C.sidedWithA.yes} | ${C.sidedWithA.yesRate}% |
| proposed only by pass b | ${C.sidedWithB.n} | ${C.sidedWithB.yes} | ${C.sidedWithB.yesRate}% |
| the proposing pass said essential | ${C.onEssential.n} | ${C.onEssential.yes} | ${C.onEssential.yesRate}% |
| the proposing pass said helpful | ${C.onHelpful.n} | ${C.onHelpful.yes} | ${C.onHelpful.yesRate}% |

- Pass c sided with pass b ${oftener(C.sidedWithB.yesRate, C.sidedWithA.yesRate)} with pass a (${C.sidedWithB.yesRate}% against ${C.sidedWithA.yesRate}%), and with edges their proposer called essential ${oftener(C.onEssential.yesRate, C.onHelpful.yesRate)} with helpful ones (${C.onEssential.yesRate}% against ${C.onHelpful.yesRate}%).${C.onEssential.yesRate > 60 ? " A one-pass essential edge is usually a real prerequisite the other pass missed." : ""}${C.onHelpful.yesRate >= 40 && C.onHelpful.yesRate <= 60 ? " A one-pass helpful edge is a coin toss." : ""}
- Pass c called ${pick(E.proposalStrengthByPass, "c helpful")} of its ${pick(E.proposalsByPass, "c")} yes votes helpful. ${C.raised.length === 0 ? `Its ${pick(E.proposalStrengthByPass, "c essential")} essential votes all fell on edges the proposing pass had already called essential. Because the merge keeps the strongest strength, **pass c changed no edge's strength, only conf**.` : `Because the merge keeps the strongest strength, pass c changed the strength of only ${C.raised.length} edges (helpful to essential: ${C.raised.map((key) => `\`${key.replace("|", "` needs `")}\``).join(", ")}). Otherwise it changed only conf.`}
- After pass c, ${thousands(pick(E.byConf, "0.9"))} of the ${E.reduced} edges (${share(pick(E.byConf, "0.9"), E.reduced)}) have two passes behind them, up from ${AB.afterReduction.both} (${share(AB.afterReduction.both, E.reduced)}).
- ${voteErrorsSentence(S)}
- ${relatesSentence(relatesAndRequires, relatedRows, ballotKeys)}

### Where the edges run

- **Grade gap** (dependent's grade − prerequisite's): 0 for ${pick(S.gradeGap, "0")} edges (${share(pick(S.gradeGap, "0"), E.reduced)}), 1 for ${pick(S.gradeGap, "1")}, 2 for ${pick(S.gradeGap, "2")}, 3 for ${pick(S.gradeGap, "3")}, 4 for ${pick(S.gradeGap, "4")} and 5 or more for ${pick(S.gradeGap, "5")}. ${S.uncertain.laterGrade === 0 ? "**No edge runs backwards** (a prerequisite from a later grade), the plan's curriculum-order check (§4.4 step 5)." : `**${capitalised(plural(S.uncertain.laterGrade, "edge"))} ${S.uncertain.laterGrade === 1 ? "runs" : "run"} backwards** (a prerequisite from a later grade), which the plan's curriculum-order check (§4.4 step 5) flags: graph:check lists ${S.uncertain.laterGrade === 1 ? "it" : "them"} as \`later-grade-prerequisite\`.`}
- **Across strands:** ${S.uncertain.crossStrandEdges} edges (${share(S.uncertain.crossStrandEdges, E.reduced)}) join two strands, and ${S.uncertain.crossFileEdges} join two author files.${S.uncertain.crossFileEdges > 0 ? ` The graph is one spine, not ${word(Object.keys(S.skills.byFile).length)} separate trees.` : ""}
- **relatesTo** (alternatives with no order): ${E.relatesTo} pairs.

## Structure

### Prerequisites per skill

`;
  const columns = Array.from({ length: Math.max(5, S.structure.prerequisitesPerSkill.max) + 1 }, (_, index) => index);
  const prerequisiteStats = S.structure.prerequisitesPerSkill;
  const dependentStats = S.structure.dependentsPerSkill;
  st += `| Direct prerequisites | ${columns.join(" | ")} |
|${columns.map(() => "---|").join("")}---|
| Skills | ${columns.map((column) => pick(prerequisiteStats.dist, String(column))).join(" | ")} |
| …of them essential | ${columns.map((column) => pick(S.structure.essentialPerSkill.dist, String(column))).join(" | ")} |

Mean ${prerequisiteStats.mean} direct prerequisites per skill, ${S.structure.essentialPerSkill.mean} of them essential. The plan's limit is about 4 (§4.4 step 6). ${
    prerequisiteStats.max > 4
      ? `${capitalised(word(prerequisiteStats.maxSkills.length))} skill${prerequisiteStats.maxSkills.length === 1 ? " has" : "s have"} ${prerequisiteStats.max} (${codeList(prerequisiteStats.maxSkills)}), but never more than ${S.structure.essentialPerSkill.max} essential.`
      : `No skill has more than ${prerequisiteStats.max}.`
  } The plan's full-spine estimate of 1,000–1,600 edges for 600–750 skills is 1.3–2.7 per skill; ${label} has ${(E.reduced / S.skills.total).toFixed(2)}. For scale, the US Common Core coherence map has 757 links across all of K–12.

**Dependents:** ${pick(dependentStats.dist, "0")} skills have none (the tops of the graph). The median is ${dependentStats.median}, and the most is ${dependentStats.max} (${codeList(dependentStats.maxSkills)}). **Ancestors** (everything below a skill): mean ${Math.round(S.structure.depth.ancestors.mean)}, median ${S.structure.depth.ancestors.median}, most ${S.structure.depth.ancestors.max}.

### Depth

Depth is the longest chain of prerequisite edges below a skill; a skill with no prerequisites has depth 0. **The graph is ${S.structure.depth.max} edges deep** (${essentialDepth} counting essential edges only).

| Band | Mean depth | Deepest |
|---|---|---|
${gradeBands.map((band) => `| ${bandLabel[band]} | ${S.structure.depth.meanByBand[band]} | ${S.structure.depth.maxByBand[band]} |`).join("\n")}

The longest chain, ${chain.length} skills from the bottom up: ${chain.slice().reverse().map((id) => `\`${id}\``).join(" → ")}. ${chainSentence(chain, skills, clusterNames)}

### Every goal skill reaches the foundations (plan §4.4 step 6)

- ${rootsSentence(S, skills)}
- **Check:** for every skill, every chain of prerequisites below it ends in one of these roots. ${
    reachesAll
      ? `This holds for all ${S.skills.total} skills, so for all ${S.goalsUnion.n} distinct goal skills of the ${S.routes.length} routes.`
      : `This holds for ${S.reachability.ok} of the ${S.skills.total} skills and ${S.goalsUnion.reachOk} of the ${S.goalsUnion.n} distinct goal skills. It fails for ${codeList(S.reachability.failing)}.`
  } graph:check finds ${reachesAll && structuralCounts.every(([, total]) => total === 0) ? "the same: " : ""}${structuralCounts.map(([code, total]) => `${total} ${code === "cycle" ? "cycles" : code === "orphan" ? "orphans" : `\`${code}\``}`).join(", ")}.
`;
  if (S.skillsInNoRoute.length > 0) {
    st += `- **${S.skillsInNoRoute.length} skills are in no route yet**, neither a goal nor an ancestor of one. They are still checked, items included, but no route's prior table covers them.\n`;
    if (noRoute.senior.length > 0) {
      const beyond = highestDestinationClass !== undefined && highestDestinationClass <= 10;
      st += `  - ${noRoute.senior.length} are taught in class 11–12 units (${[...seniorFrameworks].sort().join(", ")})${beyond ? `. No route goes into classes 11–12 yet, because the school destinations stop at class ${highestDestinationClass}, and` : ", and"} no first-year goal builds on these: ${codeList(noRoute.senior)}.${beyond ? " Routes into class 12 will reach them." : ""}\n`;
    }
    if (noRoute.other.length > 0) st += `  - ${noRoute.other.length} are taught only in units of ${[...otherFrameworks].sort().join(", ")}, and no goal builds on them: ${codeList(noRoute.other)}.\n`;
    if (noRoute.unmapped.length > 0) st += `  - ${noRoute.unmapped.length} have no mapping at all: ${codeList(noRoute.unmapped)}.\n`;
  }

  st += `
## Routes

A route's goals are the skills its destination covers at core or extended depth, and its prior table covers the goals and all their ancestors (plan §6.2). Each skill gets a starting prior: **0.75** if the origin taught it (core or extended depth; 0.60 on the catch-up track), else **0.30** (a gap) if the destination teaches it at core or extended, and **0.50** otherwise: a skill only introduced, or an ancestor neither syllabus names. An intro isn't teaching to mastery, on either side. These are the learner model's rules, so the table in \`graph.json\` is what the app uses (\`bridge/test/graphRoutePriorParity.test.ts\` checks that). graph/src/routes.yaml explains the origins and destinations.

| Route | Origin → destination | Goals | Ancestors in scope | Scope | Taught 0.75 | Gap 0.30 | Default 0.50 | Goals reaching foundations |
|---|---|---|---|---|---|---|---|---|
`;
  for (const route of routeRows) {
    const taught = pick(route.priorsAll, "0.75") + pick(route.priorsAll, "0.6");
    st += `| \`${route.id}\` | ${route.origin.join(" + ")} → ${route.destination.join(" + ")} | ${route.goals} | ${route.ancestorsInScope} | ${route.scope} | ${taught} | ${pick(route.priorsAll, "0.3")} | ${pick(route.priorsAll, "0.5")} | ${route.goalsReachFoundations} of ${route.goals} |\n`;
  }
  st += `
Split between the goals themselves and their ancestors:

| Route | Goals at 0.75 / 0.30 / 0.50 | Ancestors at 0.75 / 0.50 | Gaps by strand |
|---|---|---|---|
`;
  for (const route of routeRows) {
    const taughtGoals = pick(route.priorsGoals, "0.75") + pick(route.priorsGoals, "0.6");
    const taughtAncestors = pick(route.priorsAncestors, "0.75") + pick(route.priorsAncestors, "0.6");
    st += `| \`${route.id}\` | ${taughtGoals} / ${pick(route.priorsGoals, "0.3")} / ${pick(route.priorsGoals, "0.5")} | ${taughtAncestors} / ${pick(route.priorsAncestors, "0.5")} | ${Object.entries(route.gapsByStrand).map(([strand, total]) => `${strand} ${total}`).join(", ") || "none"} |\n`;
  }
  st += "\n";
  if (lateral.length > 0) {
    const gapShare = lateral.map((route) => Math.round((100 * pick(route.priorsGoals, "0.3")) / route.goals));
    const byDestination = new Map<string, typeof lateral>();
    for (const route of lateral) {
      const destination = route.destinationFrameworks.join(" + ");
      byDestination.set(destination, [...(byDestination.get(destination) ?? []), route]);
    }
    const perDestination = [...byDestination.entries()].map(([destination, routes]) => `${range(routes.map((route) => pick(route.priorsGoals, "0.3")))} of ${range(routes.map((route) => route.goals))} to ${destination}`);
    const gapStrands = new Map<string, number>();
    for (const route of lateral) for (const [strand, total] of Object.entries(route.gapsByStrand)) gapStrands.set(strand, (gapStrands.get(strand) ?? 0) + total);
    const totalGaps = [...gapStrands.values()].reduce((sum, value) => sum + value, 0);
    // The fewest strands that hold over half the gaps, summed over the lateral routes.
    const mostGaps: string[] = [];
    let covered = 0;
    for (const [strand, total] of [...gapStrands.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (covered > totalGaps / 2) break;
      mostGaps.push(`${strandNames.get(strand) ?? strand} (${total})`);
      covered += total;
    }
    const taughtAncestors = lateral.map((route) => pick(route.priorsAncestors, "0.75") + pick(route.priorsAncestors, "0.6"));
    st += `- **Lateral routes:** ${range(gapShare)}% of the goals are gaps (${perDestination.join(", ")}).${Math.min(...gapShare) >= 75 ? " The diploma barely touches first-year BE maths." : ""}${mostGaps.length > 0 ? ` Summed over the ${word(lateral.length)} routes, most of the gaps are in ${mostGaps.length === 1 ? "one strand" : `${word(mostGaps.length)} strands`}: ${andList(mostGaps)}.` : ""} Of the ancestors, ${range(taughtAncestors)} were taught by the diploma or school (0.75), and ${range(lateral.map((route) => pick(route.priorsAncestors, "0.5")))} weren't (0.50: only introduced, or named by neither syllabus).\n`;
  }
  const c20 = content.routes.find((route) => route.id === "lateral-c20-vtu");
  const c25 = content.routes.find((route) => route.id === "lateral-c25-vtu");
  if (c20 && c25) {
    const credits = (from: typeof c20, to: typeof c20) => {
      const goals = new Set(from.destinationSkills);
      const fromPriors = new Map(from.priors.map((prior) => [prior.skill, prior.prior]));
      return to.priors.filter((prior) => !goals.has(prior.skill) && prior.prior === 0.75 && fromPriors.get(prior.skill) !== 0.75).map((prior) => prior.skill);
    };
    const c25More = credits(c20, c25);
    const c20More = credits(c25, c20);
    st += `- **C-25 against C-20** (to VTU): C-25 credits ${c25More.length} ancestors that C-20 doesn't (strands ${strandsOf(c25More)}), and C-20 credits ${c20More.length} that C-25 doesn't (${codeList(c20More)}).\n`;
  }
  if (boardSwitches.length > 0) {
    st += `- **Board switches**, gaps per route: ${boardSwitches.map((route) => `\`${route.id}\` ${pick(route.priorsAll, "0.3") === 0 ? "none" : pick(route.priorsAll, "0.3")}`).join(", ")}.\n`;
  }
  const ancestorGaps = S.routes.reduce((total, route) => total + pick(route.priorsAncestors, "0.3"), 0);
  st += ancestorGaps === 0 ? "- An ancestor never gets 0.30: a gap has to be a skill the destination teaches, and that makes it a goal.\n" : `- ${ancestorGaps} ancestors get 0.30.\n`;

  const topGrades = topReach.flatMap((edge) => [skills.get(edge.skill)!.grade, skills.get(edge.requires)!.grade]);
  const topStrands = [...new Set(topReach.flatMap((edge) => [skills.get(edge.skill)!.strand, skills.get(edge.requires)!.strand]))].sort();
  const topAgreed = topReach.filter((edge) => edge.passes.includes("a") && edge.passes.includes("b")).length;
  const topSentence =
    topReach.length === 0
      ? ""
      : `${Math.max(...topGrades) <= 12 ? `These are all school skills from ${gradeRange(topGrades)} (strands ${topStrands.join(", ")}), and ` : ""}${topAgreed} of the ${topReach.length} have both first passes behind them${topAgreed >= 0.75 * topReach.length ? ", so they are probably right" : ""}. `;
  st += `
## Where faculty review should start (plan §4.4 step 7)

The plan asks for expert review of only the uncertain and hub edges, with kappa measured on a gold sample of about 150 edges and a target of at least 0.9 precision on essential edges.

### Hub edges

An edge's **reach** is the number of skills whose prerequisite chains run through it: its dependent skill plus everything that depends on that skill. An edge with a large reach is load-bearing. If it is wrong, the learner model draws wrong inferences across hundreds of skills, and every route that reaches it pulls in the wrong ancestors. ${reduced.filter((edge) => reach(edge) >= 100).length} edges have a reach of 100 or more, and ${gatewayEdges.length} edges touch one of the ${S.skills.gateway} gateway skills. The top 25:

${edgeHead}
${topReach.map(edgeRow).join("\n")}

${capitalised(topSentence)}They are checked first because they carry the most weight. **The uncertain hub edges** carry a lot of weight with only one pass behind them, so they are the most urgent: the conf 0.5 edges with a reach of 50 or more.

${edgeHead}
${uncertainHubs.map(edgeRow).join("\n")}

### Uncertain edges

#### 1. The ${pick(E.byConf, "0.5")} conf 0.5 edges

${conf05Essential.length === 0 ? "None of them is essential." : `${conf05Newer.length === 0 ? "One pass of three proposed each of these, and pass c said no." : `One pass proposed each of these: pass c said no to ${conf05Voted} of them, and ${conf05Newer.length} were added after pass c.`} Of them, ${conf05Essential.length} are essential, and they matter most because essential edges gate what the tutor teaches next. ${goldCoverage(conf05Essential, sampleKeys)}`}

${edgeHead}
${conf05Essential.map(edgeRow).join("\n")}

The ${conf05Helpful.length} helpful ones are listed in the appendix.

#### 2. Strength splits

${essentialWithHelpful.length} essential edges have at least one pass that called them helpful (${pick(S.uncertain.strengthSplitByPassSet, "ab")} a + b, ${pick(S.uncertain.strengthSplitByPassSet, "bc")} b + c, ${pick(S.uncertain.strengthSplitByPassSet, "ac")} a + c). The merge takes the strongest strength, so these are where essential precision is most at risk. The load-bearing ones (reach ≥ 100): ${splitHubs.map((edge) => `\`${edge.skill}\` needs \`${edge.requires}\``).join("; ") || "none"}.

#### 3. Order or alternative?

${relatedRows.length === 0 ? "No pair is both an alternative (relates_to) and an edge." : `${relatedRows.every((row) => !row.edge.passes.includes("a")) ? "Pass a listed these pairs as alternatives (relates_to), while pass b gave an order." : "These pairs are listed as alternatives (relates_to), while a pass gave an order."} Pass c then voted:

| Pair | Edge in the build | conf | Pass c | Suggested fix |
|---|---|---|---|---|
${relatedRows
  .map((row) => {
    const vote = row.edge.passes.includes("c") ? "yes" : ballotKeys.has(pairKey(row.edge)) ? "no" : "not asked";
    const fix = row.edge.passes.length >= 2 ? "drop the relates_to (two passes give an order)" : "faculty call: drop the edge, or drop the relates_to";
    return `| \`${row.first}\` ~ \`${row.second}\` | \`${row.edge.skill}\` needs \`${row.edge.requires}\` (${row.edge.strength}) | ${row.edge.conf} | ${vote} | ${fix} |`;
  })
  .join("\n")}
`}

${flaggedSection(ballot, reduced)}

### The gold sample

[faculty-review-sample.md](faculty-review-sample.md) is the blind form: ${sample.rows.length} pairs, ${figures.partRows[0]} in the school layer (for a PU lecturer and a CBSE teacher) and ${figures.partRows[1]} in the engineering layer (for RVCE faculty). [faculty-review-key.md](faculty-review-key.md) holds what the graph says about each pair and how to score the forms. The sample is stratified so it over-weights exactly the edges above:

| Cell | What it holds | Population | Sampled |
|---|---|---|---|
${sample.cells.map((cell) => `| ${cell.id} | ${cell.label} | ${thousands(cell.N)} | ${cell.taken} |`).join("\n")}

${figures.essentialRows} of the pairs are essential edges, enough to estimate the precision of all ${figures.essentialN} essential edges to about ±${figures.halfWidth} (95%, weighted by cell).${mostRowsSentence(figures.essentialCells, figures.essentialN)} The ${figures.controlRows} control pairs are pairs the graph says are *not* direct prerequisites (implied, or never proposed), so kappa has both kinds of answer. A pair's cell is not shown on the form.${
    sampleCurrent
      ? ""
      : ` The sample was drawn on ${sample.drawn} from build \`${sample.graphHash.slice(0, 19)}…\`, and the edges have changed since (the graph now has ${essentialTotal} essential edges). It is kept as drawn, because reviewers may be marking it: \`graphCli stats --faculty-sample\` draws a new one from the graph as it is.`
  }

## Appendix: the ${conf05Helpful.length} helpful conf 0.5 edges

${edgeHead}
${conf05Helpful.map(edgeRow).join("\n")}

## Checking these numbers

From \`bridge/\`:

\`\`\`bash
npm run graph:check -- --summary     # skills, clusters, strands, edges after reduction, agreed edges, redundant, items, manual, routes
node -e 'const g=require("../graph/build/graph.json"); console.log(g.counts); const c={}; for (const e of g.edges) { const k=e.strength+" "+e.conf+" "+e.passes.join(""); c[k]=(c[k]||0)+1 } console.log(c)'
node -e 'const g=require("../graph/build/graph.json"); for (const r of g.routes) { const c={}; for (const p of r.priors) c[p.prior]=(c[p.prior]||0)+1; console.log(r.id, r.destinationSkills.length, r.priors.length, c) }'
npx tsc -p tsconfig.graph.json --outDir .build-graph && node .build-graph/src/graph/graphCli.js stats --out docs/graph/graph-${label}-statistics.md   # this report, again
\`\`\`

The pass a / pass b counts before reduction count every proposed pair, implied ones included: they are the \`passes\` of the merged edges before the reduction. graph:check's ${redundantWarnings} redundant-edge warnings list the ${E.redundantDropped} dropped pairs, once per proposal. Pass c's yes votes are the edges in \`graph/src/edges-pass-c/\`. ${
    conf05Newer.length === 0
      ? "Its no votes are every conf 0.5 edge in the build, since each of those is a disputed edge pass c didn't accept."
      : `Its no votes are the other edges of its ballot (\`docs/graph/data/pass-c-ballot.json\`); the ${conf05Newer.length} conf 0.5 edges that aren't on it were added after pass c.`
  } Pass c voted on all ${C.overall.n}: the ${ballotConfirmed} now at conf 0.9 with c in \`passes\`, plus the ${ballotStillHalf} still at 0.5${ballotGone > 0 ? `; ${ballotGone} are no longer in the build (removed, or implied by a longer chain)` : ""}${ballotInBuild.length - ballotConfirmed - ballotStillHalf > 0 ? `; ${ballotInBuild.length - ballotConfirmed - ballotStillHalf} reached conf 0.9 through a later pass` : ""}.
`;
  return st;
}

/** "classes 5–9" or "class 7". */
function gradeRange(grades: readonly number[]): string {
  const low = Math.min(...grades);
  const high = Math.max(...grades);
  return low === high ? `class ${low}` : `classes ${low}–${high}`;
}

function trackNote(label: string, routes: GraphStatistics["routes"]): string {
  const byTrack = trackOrder.map((track) => [track, routes.filter((route) => route.track === track).length] as const).filter(([, total]) => total > 0);
  if (label === "v1") return byTrack.some(([track]) => track === "board-switch") ? " The board-switch routes run on the same skills, so they're counted too." : "";
  return ` Every route is counted: ${andList(byTrack.map(([track, total]) => `${total} ${track}`))}.`;
}

function bandParagraph(S: GraphStatistics, label: string, beFirstYears: readonly string[]): string {
  const relation = gradeBands.map((band) => {
    const value = S.skills.byBand[band] ?? 0;
    const [low, high] = planBand[band];
    return { band, value, low, high, side: value < low ? "below" : value > high ? "above" : "within" };
  });
  const describe = (side: string) => relation.filter((row) => row.side === side).map((row) => `${bandLabel[row.band].toLowerCase().replace(/^be/, "BE")} (${row.value} against ${row.low}–${row.high})`);
  const sentences: string[] = [];
  if (S.skills.total < 600) sentences.push(`${label} is a vertical slice, not the full spine.`);
  const parts = [
    ["fewer skills in", describe("below")],
    ["as many as the estimate in", describe("within")],
    ["more in", describe("above")],
  ] as const;
  const listed = parts.filter(([, rows]) => rows.length > 0).map(([phrase, rows]) => `${phrase} ${andList(rows)}`);
  if (listed.length > 0) sentences.push(`Against the plan's full-spine estimates, it has ${listed.join(", and ")}.`);
  if (label === "v1") {
    const total = S.skills.total;
    sentences.push(total > 400 ? `It's ${total <= 440 ? "slightly " : ""}over the v1 target of 300–400.` : total < 300 ? "It's under the v1 target of 300–400." : "It's within the v1 target of 300–400.");
  }
  const be = relation.find((row) => row.band === "13-14 (BE)")!;
  if (be.side === "above" && beFirstYears.length > 1) sentences.push(`The BE band is above the plan's full-spine estimate because its goals are the union of ${word(beFirstYears.length)} first-year syllabi (${andList(beFirstYears)}).`);
  return sentences.join(" ");
}

function manualReasons(reasons: Record<string, number>): string {
  const grouped = new Map<string, number>();
  for (const [reason, total] of Object.entries(reasons)) {
    const key = reason.split(":")[0].trim() || "unstated";
    grouped.set(key, (grouped.get(key) ?? 0) + total);
  }
  return [...grouped.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([reason, total]) => `${reason} (${total})`).join(", ");
}

function passRow(pass: string, S: GraphStatistics, disputed: number): string {
  const proposals = S.edges.proposalsByPass[pass] ?? 0;
  const strengths = `${S.edges.proposalStrengthByPass[`${pass} essential`] ?? 0} / ${S.edges.proposalStrengthByPass[`${pass} helpful`] ?? 0}`;
  if (pass === "a") return `| a | the skill authors, inside each skill (\`requires:\`) | ${proposals} | ${strengths} |`;
  if (pass === "b") return `| b | a second, independent pass that didn't see pass a (\`edges-pass-b/\`) | ${proposals} | ${strengths} |`;
  if (pass === "c") return `| c | two blind judges, one vote on each *disputed* edge (\`edges-pass-c/\`) | ${proposals} yes votes on ${disputed} | ${strengths} |`;
  return `| ${pass} | a further pass (\`edges-pass-${pass}/\`) | ${proposals} | ${strengths} |`;
}

function passSetRows(reduced: readonly Edge[], ballotKeys: ReadonlySet<string>): string[] {
  const rows: Array<{ label: string; edges: Edge[] }> = [];
  const used = new Set<Edge>();
  const add = (label: string, edges: Edge[]) => {
    for (const edge of edges) used.add(edge);
    rows.push({ label, edges });
  };
  for (const [set, label] of [["ab", "a + b"], ["bc", "b + c"], ["ac", "a + c"]] as const) add(label, reduced.filter((edge) => passSet(edge) === set));
  for (const pass of ["a", "b"]) {
    const only = reduced.filter((edge) => passSet(edge) === pass);
    const newer = only.filter((edge) => !ballotKeys.has(pairKey(edge)));
    add(`${pass} only (c said no)`, only.filter((edge) => ballotKeys.has(pairKey(edge))));
    if (newer.length > 0) add(`${pass} only (added after pass c)`, newer);
  }
  const rest = reduced.filter((edge) => !used.has(edge));
  for (const set of [...new Set(rest.map(passSet))].sort()) add(passLabel(set), rest.filter((edge) => passSet(edge) === set));
  return rows.map(({ label, edges }) => {
    const passes = edges[0]?.passes.length ?? (label.includes("+") ? 2 : 1);
    return `| ${label} | ${edges.length} | ${passes >= 2 ? "0.9" : "0.5"} | ${edges.filter((edge) => edge.strength === "essential").length} | ${edges.filter((edge) => edge.strength === "helpful").length} |`;
  });
}

function conf05Paragraph(total: number, voted: number, newer: number): string {
  if (newer === 0) return `**The ${total} conf 0.5 edges are one pass in three**: pass c voted against each of them. The merge rule keeps them, at half weight in the learner model, and they are the first thing the faculty review checks.`;
  return `**Of the ${total} conf 0.5 edges, ${voted} are one pass in three**: pass c voted against each of them. The other ${newer} were added after pass c, so only one pass has proposed them so far. The merge rule keeps them all, at half weight in the learner model, and they are the first thing the faculty review checks.`;
}

function redundantSources(byPassSet: Record<string, number>): string {
  const named: Record<string, string> = { b: "pass b alone", a: "pass a alone", ab: "both" };
  const order = ["b", "a", "ab", ...Object.keys(byPassSet).filter((set) => !["a", "b", "ab"].includes(set)).sort()];
  return andList(order.filter((set) => (byPassSet[set] ?? 0) > 0).map((set) => `${named[set] ?? `passes ${passLabel(set)}`} (${byPassSet[set]})`));
}

function voteErrorsSentence(S: GraphStatistics): string {
  const noErrors = S.cycles === 0 && S.structure.essentialPerSkill.max <= 4;
  if (!noErrors) return "The graph has cycles or a skill over 4 essential prerequisites: see graph:check.";
  const before = S.structure.essentialProposalsMax;
  const atMax = S.structure.essentialProposalsAtMax.length;
  const proposals = before > 4 ? ` ${capitalised(word(atMax))} skill${atMax === 1 ? " has" : "s have"} ${before} essential proposals before it, but at most ${S.structure.essentialPerSkill.max} survive it.` : "";
  return `The vote made no new errors: no cycles, and no skill over 4 essential prerequisites. The limit applies after the reduction.${proposals} No source file needed changing.`;
}

function relatesSentence(warnings: number, rows: ReadonlyArray<{ edge: Edge }>, ballotKeys: ReadonlySet<string>): string {
  if (warnings === 0 && rows.length === 0) return "**No relates-and-requires warnings**: no pair is both an alternative and an edge.";
  const confirmed = rows.filter((row) => row.edge.passes.includes("c")).length;
  const rejected = rows.filter((row) => !row.edge.passes.includes("c") && ballotKeys.has(pairKey(row.edge))).length;
  const notAsked = rows.length - confirmed - rejected;
  const who = rows.every((row) => !row.edge.passes.includes("a")) ? "the pairs pass a called alternatives while pass b gave an order" : "pairs listed as alternatives (relates_to) that a pass also gave an order";
  return `**Pass c on the ${warnings} relates-and-requires warnings**, ${who}. The ${warnings} warnings fall on ${rows.length} pairs (some pairs list relates_to on both skills). Pass c confirmed the order of ${confirmed} and rejected ${rejected}${notAsked > 0 ? `; ${notAsked} weren't on its ballot` : ""}. See *Uncertain edges* below.`;
}

function chainSentence(chain: readonly string[], skills: ReadonlyMap<string, CompiledGraphContent["skills"][number]>, clusterNames: ReadonlyMap<string, string>): string {
  const top = skills.get(chain[0])!;
  const bottom = skills.get(chain[chain.length - 1])!;
  const clusters: string[] = [];
  for (const id of chain) {
    const clusterName = clusterNames.get(skills.get(id)!.cluster) ?? skills.get(id)!.cluster;
    if (clusters[clusters.length - 1] !== clusterName) clusters.push(clusterName);
  }
  const why = top.grade >= 13 && bottom.grade <= 8 ? "It is long because the first year sits on almost all of school maths. " : "";
  return `${why}From the top down it runs through these clusters: ${clusters.join(" → ")}.`;
}

function rootsSentence(S: GraphStatistics, skills: ReadonlyMap<string, CompiledGraphContent["skills"][number]>): string {
  const roots = S.roots;
  const allTagged = roots.taggedFoundationRoot === roots.count;
  const ids = [...roots.ids].sort((a, b) => a.localeCompare(b));
  let text = `**${roots.count} skills have no prerequisites**, and ${allTagged ? "every one is" : `${roots.taggedFoundationRoot} of them are`} tagged \`foundation-root\`: ${ids.map((id) => `\`${id}\` (${skills.get(id)!.gradeLabel})`).join(", ")}.`;
  const extra = roots.taggedWithPrerequisites;
  if (extra.length === 1 && allTagged) text += ` A ${ordinal(roots.count + 1)} tagged skill, \`${extra[0]}\`, has prerequisites of its own.`;
  else if (extra.length > 0) text += ` ${capitalised(word(extra.length))} more tagged skill${extra.length === 1 ? " has" : "s have"} prerequisites of ${extra.length === 1 ? "its" : "their"} own: ${codeList(extra)}.`;
  const high = roots.aboveClass8;
  if (high.length === 1) {
    const skill = skills.get(high[0])!;
    text += ` The one root above class 8 is \`${skill.id}\` (${skill.gradeLabel.toLowerCase().replace(/^be/, "BE")}). ${skill.tags.includes("foundation-root") ? `Its authors tagged it a starting point, so the graph treats it (“${skill.name}”) as needing no earlier skill.` : "It isn't tagged foundation-root, so graph:check warns about routes that reach it."}`;
  } else if (high.length > 1) {
    text += ` ${capitalised(word(high.length))} roots are above class 8: ${codeList(high)}.`;
  }
  return text;
}

function goldCoverage(edges: readonly Edge[], sampleKeys: ReadonlySet<string>): string {
  const inSample = edges.filter((edge) => sampleKeys.has(pairKey(edge))).length;
  if (inSample === edges.length) return `All ${edges.length} are in the gold sample:`;
  return `${inSample} of the ${edges.length} are in the gold sample (the others are newer than it):`;
}

function flaggedSection(ballot: PassCBallot, reduced: readonly Edge[]): string {
  if (ballot.flagged.length === 0) return "";
  const [lead, ...others] = ballot.flagged;
  const edges = lead.calls.map((call) => ({ call, edge: reduced.find((edge) => edge.skill === call.skill && edge.requires === call.requires) }));
  const inBuild = edges.filter((entry) => entry.edge !== undefined);
  const confs = new Set(inBuild.map((entry) => entry.edge!.conf));
  const passCounts = new Set(inBuild.map((entry) => entry.edge!.passes.length));
  const listed = inBuild.map((entry) => `\`${entry.call.skill}\` needs \`${entry.call.requires}\``).join("; ");
  const uniform = confs.size === 1 && passCounts.size === 1;
  let text = `#### 4. Calls the pass-c judges flagged as debatable\n\n`;
  if (inBuild.length > 0) {
    text += uniform
      ? `These are now conf ${[...confs][0]}, on ${word([...passCounts][0])} pass${[...passCounts][0] === 1 ? "" : "es"}: ${listed}.`
      : `These are now: ${inBuild.map((entry) => `\`${entry.call.skill}\` needs \`${entry.call.requires}\` (conf ${entry.edge!.conf}, passes ${passLabel(passSet(entry.edge!))})`).join("; ")}.`;
  }
  const gone = edges.filter((entry) => entry.edge === undefined);
  if (gone.length > 0) text += ` No longer in the build: ${gone.map((entry) => `\`${entry.call.skill}\` needs \`${entry.call.requires}\``).join("; ")}.`;
  if (lead.note) text += ` ${lead.note}`;
  for (const group of others) {
    text += ` Judge ${group.judge} also flagged ${andList(group.calls.map((call) => `\`${call.skill}\` / \`${call.requires}\` (${call.vote})`))}.`;
  }
  return text;
}

function mostRowsSentence(cells: ReturnType<typeof goldSampleFigures>["essentialCells"], essentialN: number): string {
  if (cells.length === 0) return "";
  const mostRows = [...cells].sort((a, b) => b.taken - a.taken)[0];
  const largest = [...cells].sort((a, b) => b.N - a.N)[0];
  return mostRows === largest && largest.N > essentialN / 2 ? ` Cell ${mostRows.id} gets the most rows because it holds most of the essential edges.` : "";
}
