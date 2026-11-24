// Offline checks of the graph pipeline (src/graph/) on small fixture graphs in
// test/fixtures/graph/: reading, validation (cycles, redundant edges, dangling references,
// authoring mistakes), pass merging and conf, route priors, the compiled output and the CLI.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { writeCompiledGraph } from "../src/graph/compileGraph.js";
import { findCycles, findRedundantEdges, mergeEdgeProposals } from "../src/graph/graphEdges.js";
import { fileMatches } from "../src/graph/graphLocations.js";
import { readVerifyBlock } from "../src/graph/readVerifyBlock.js";
import { runGraphCheck } from "../src/graph/graphPipeline.js";
import { priorFor, readFrameworkScope, scopeKey } from "../src/graph/routePriors.js";
import type { EdgeProposal, GraphProblem } from "../src/graph/types.js";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const bridgeDirectory = path.resolve(testDirectory, "../..");
const fixture = (name: string) => path.join(bridgeDirectory, "test/fixtures/graph", name);
const graphCli = path.join(testDirectory, "../src/graph/graphCli.js");

function problemsWithCode(problems: GraphProblem[], code: string): GraphProblem[] {
  return problems.filter((problem) => problem.code === code);
}

function copyToTemporaryDirectory(name: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `cognify-graph-${name}-`));
  fs.cpSync(fixture(name), directory, { recursive: true });
  return directory;
}

const proposal = (skill: string, requires: string, pass: string, strength: "essential" | "helpful", weight: number, rationale = `${pass} says so`): EdgeProposal => ({
  skill,
  requires,
  pass,
  strength,
  weight,
  rationale,
  location: { file: "test" },
});

describe("edges", () => {
  test("passes merge: conf 0.9 from two passes, 0.5 from one; strongest strength; mean weight; every rationale", () => {
    const edges = mergeEdgeProposals([
      proposal("A", "B", "a", "helpful", 0.4),
      proposal("A", "B", "b", "essential", 0.8),
      proposal("A", "C", "a", "helpful", 0.3),
    ]);
    assert.deepEqual(
      edges.map(({ skill, requires, strength, weight, conf, passes, rationales }) => ({ skill, requires, strength, weight, conf, passes, rationales })),
      [
        { skill: "A", requires: "B", strength: "essential", weight: 0.6, conf: 0.9, passes: ["a", "b"], rationales: ["a says so", "b says so"] },
        { skill: "A", requires: "C", strength: "helpful", weight: 0.3, conf: 0.5, passes: ["a"], rationales: ["a says so"] },
      ],
    );
  });

  test("cycles are reported as a path, self-loops too", () => {
    const edges = mergeEdgeProposals([proposal("A", "B", "a", "essential", 1), proposal("B", "C", "a", "essential", 1), proposal("C", "A", "a", "essential", 1), proposal("D", "A", "a", "essential", 1), proposal("E", "E", "a", "essential", 1)]);
    assert.deepEqual(findCycles(edges), [
      ["A", "B", "C", "A"],
      ["E", "E"],
    ]);
  });

  test("an edge implied by a longer path is redundant", () => {
    const edges = mergeEdgeProposals([proposal("TOP", "MID", "a", "essential", 1), proposal("MID", "BASE", "a", "essential", 1), proposal("TOP", "BASE", "a", "helpful", 1)]);
    const redundant = findRedundantEdges(edges);
    assert.equal(redundant.length, 1);
    assert.equal(redundant[0].edge.requires, "BASE");
    assert.deepEqual(redundant[0].via, ["TOP", "MID", "BASE"]);
  });
});

describe("route priors (plan §6.2; the learner model's rules, learner/priors.ts)", () => {
  test("taught at core or extended 0.75 (0.60 on catch-up), else a destination core or extended 0.30, otherwise 0.50", () => {
    assert.equal(priorFor("none", "core", { track: "lateral" }), 0.3);
    assert.equal(priorFor("intro", "extended", { track: "lateral" }), 0.3);
    assert.equal(priorFor("core", "core", { track: "lateral" }), 0.75);
    assert.equal(priorFor("extended", "none", { track: "lateral" }), 0.75);
    assert.equal(priorFor("core", "core", { track: "catch-up" }), 0.6);
    // An intro isn't teaching to mastery: the origin's intro is not "taught", the destination's not a gap.
    assert.equal(priorFor("intro", "none", { track: "board-switch" }), 0.5);
    assert.equal(priorFor("intro", "intro", { track: "lateral" }), 0.5);
    assert.equal(priorFor("none", "intro", { track: "lateral" }), 0.5);
    assert.equal(priorFor("none", "none", { track: "lateral" }), 0.5);
  });
});

describe("class- and semester-bounded routes (FRAMEWORK@9, FRAMEWORK@6-8)", () => {
  const result = runGraphCheck(fixture("bounded"));
  const priorsOf = (routeId: string) => Object.fromEntries(result.compiled!.content.routes.find((route) => route.id === routeId)!.priors.map((prior) => [prior.skill.replace("BND.", ""), prior.prior]));

  test("bounds are read: one class, a range, an en dash, and none", () => {
    assert.equal(readFrameworkScope("KSEAB-2026-27@9").ok && JSON.stringify(readFrameworkScope("KSEAB-2026-27@9")), JSON.stringify({ ok: true, scope: { framework: "KSEAB-2026-27", from: 9, to: 9, text: "KSEAB-2026-27@9" } }));
    const range = readFrameworkScope("NCERT-2022@6-8");
    assert.ok(range.ok && range.scope.from === 6 && range.scope.to === 8 && scopeKey(range.scope) === "NCERT-2022@6-8");
    const dash = readFrameworkScope("NCERT-2022@6–8");
    assert.ok(dash.ok && scopeKey(dash.scope) === "NCERT-2022@6-8");
    const none = readFrameworkScope("DTE-C20");
    assert.ok(none.ok && none.scope.from === undefined && scopeKey(none.scope) === "DTE-C20");
    assert.equal(readFrameworkScope("X@nine").ok, false);
    assert.equal(readFrameworkScope("X@10-8").ok, false);
  });

  test("the fixture has no errors and only the stubs' warnings", () => {
    assert.deepEqual(result.problems.filter((problem) => problem.severity === "error"), []);
    assert.deepEqual([...new Set(result.problems.map((problem) => problem.code))], ["too-few-items"]);
  });

  test("priors count only units inside the bound; several origins combine", () => {
    // Class 10 (quadratics) is outside TEST-SCHOOL@8-9, so QUAD is neither taught nor a goal: 0.50.
    // TEST-BE@1 leaves out semester 2's TRIG, which the diploma taught: 0.75.
    assert.deepEqual(priorsOf("lateral-bounded"), { "BASE.ALG": 0.75, "BASE.COUNT": 0.75, "BASE.QUAD": 0.5, "BASE.TRIG": 0.75, "TOP.CALC": 0.3, "TOP.LINALG": 0.3 });
    // Without bounds, class 10 counts as taught.
    assert.deepEqual(priorsOf("lateral-unbounded"), { "BASE.ALG": 0.75, "BASE.COUNT": 0.75, "BASE.QUAD": 0.75, "BASE.TRIG": 0.75, "TOP.CALC": 0.3, "TOP.LINALG": 0.3 });
    // One framework on both sides, bounded apart. Classes 9–10 only introduce TRIG, so it's no goal, and
    // no goal needs it: it's out of scope.
    assert.deepEqual(priorsOf("board-switch-bounded"), { "BASE.ALG": 0.3, "BASE.COUNT": 0.75, "BASE.QUAD": 0.3 });
    assert.deepEqual(priorsOf("catch-up-bounded"), { "BASE.ALG": 0.6, "BASE.COUNT": 0.5, "BASE.QUAD": 0.3 });
  });

  test("the compiled route keeps origin and destination as framework ids and adds the bounds and their units", () => {
    const route = result.compiled!.content.routes.find((candidate) => candidate.id === "lateral-bounded")!;
    assert.deepEqual(route.origin, ["TEST-SCHOOL", "TEST-DIPLOMA"]);
    assert.deepEqual(route.destination, ["TEST-BE"]);
    assert.deepEqual(route.originScopes, [{ framework: "TEST-SCHOOL", from: 8, to: 9 }, { framework: "TEST-DIPLOMA" }]);
    assert.deepEqual(route.destinationScopes, [{ framework: "TEST-BE", from: 1, to: 1 }]);
    assert.deepEqual(route.originUnits, ["TEST-DIPLOMA/D1", "TEST-DIPLOMA/D2", "TEST-SCHOOL/S8", "TEST-SCHOOL/S9"]);
    assert.deepEqual(route.destinationUnits, ["TEST-BE/B1"]);
    assert.deepEqual(route.destinationSkills, ["BND.TOP.CALC", "BND.TOP.LINALG"]);
    const unbounded = result.compiled!.content.routes.find((candidate) => candidate.id === "lateral-unbounded")!;
    assert.deepEqual(unbounded.originScopes, [{ framework: "TEST-SCHOOL" }, { framework: "TEST-DIPLOMA" }]);
    const relationships = result.compiled!.files["relationships.jsonl"].trim().split("\n").map((line) => JSON.parse(line));
    const origins = relationships.filter((record) => record.label === "hasOrigin" && record.source_identifier === "lateral-bounded");
    assert.deepEqual(origins.map((record) => [record.target_identifier, record.properties.bounds]), [["TEST-SCHOOL", ["8-9"]], ["TEST-DIPLOMA", undefined]]);
  });

  test("bad bounds are errors; empty bounds, unmapped origins and overlapping sides are warnings", () => {
    const directory = copyToTemporaryDirectory("bounded");
    fs.writeFileSync(
      path.join(directory, "src/routes.yaml"),
      [
        "routes:",
        "  - {id: bad-one, name: Bad, track: lateral, origin: [TEST-SCHOOL@nine, TEST-SCHOOL@10-8], destination: [TEST-BE]}",
        "  - {id: bad-two, name: Bad, track: lateral, origin: [TEST-SCHOOL@13, TEST-DIPLOMA@9], destination: [TEST-SCHOL@9]}",
        "  - {id: odd-one, name: Odd, track: board-switch, origin: [TEST-SCHOOL@5-7, TEST-UNMAPPED], destination: [TEST-SCHOOL@9]}",
        "  - {id: odd-two, name: Odd, track: board-switch, origin: [TEST-SCHOOL@8-9], destination: [TEST-SCHOOL@9-10]}",
        "",
      ].join("\n"),
    );
    const broken = runGraphCheck(directory);
    const messages = (code: string, id: string) => broken.problems.filter((problem) => problem.code === code && problem.id === id).map((problem) => problem.message);
    assert.equal(messages("bad-value", "bad-one").length, 2);
    assert.match(messages("bad-value", "bad-one").join("\n"), /TEST-SCHOOL@nine.*FRAMEWORK@9 for one class or semester/);
    assert.match(messages("bad-value", "bad-one").join("\n"), /runs backwards.*TEST-SCHOOL@8-10/);
    assert.deepEqual(messages("out-of-range", "bad-two").length, 2);
    assert.match(messages("out-of-range", "bad-two").join("\n"), /TEST-SCHOOL@13: TEST-SCHOOL is a school framework, so its bound is a class from 1 to 12 \(got 13\)/);
    assert.match(messages("out-of-range", "bad-two").join("\n"), /TEST-DIPLOMA@9: .*semester from 1 to 8 \(got 9\)/);
    assert.match(messages("dangling-reference", "bad-two")[0], /framework TEST-SCHOL isn't in frameworks\.yaml \(in TEST-SCHOL@9\) \(did you mean TEST-SCHOOL\?\)/);
    assert.match(messages("empty-bound", "odd-one")[0], /origin TEST-SCHOOL@5-7 contains none of TEST-SCHOOL's units \(they are in class 8, 9, 10\)/);
    assert.match(messages("no-mapping", "odd-one")[0], /origin TEST-UNMAPPED has no mapping yet/);
    assert.match(messages("route-overlap", "odd-two")[0], /origin TEST-SCHOOL@8-9 and destination TEST-SCHOOL@9-10 share TEST-SCHOOL \(9\)/);
    assert.equal(broken.problems.filter((problem) => problem.code === "route-overlap").length, 1, "classes 8 and 9, bounded apart, don't overlap");
  });
});

describe("reading pde verify blocks", () => {
  const read = (raw: unknown) => {
    const problems: GraphProblem[] = [];
    const verify = readVerifyBlock(raw, { file: "items/test.yaml", id: "TEST.PDE.ONE.I1", problems });
    return { verify, messages: problems.map((problem) => `${problem.code}: ${problem.message}`) };
  };

  test("defaults, conditions and derivative names", () => {
    const { verify, messages } = read({ type: "pde", equation: "u_{tt} = 4u_{xx}", variables: ["x", "t"], conditions: [{ at: { t: "0" }, derivative: "t", value: "0" }, { at: { x: "0" }, value: "0" }] });
    assert.deepEqual(messages, []);
    assert.deepEqual(verify, {
      type: "pde",
      function: "u",
      variables: ["x", "t"],
      equation: "u_{tt} = 4u_{xx}",
      conditions: [
        { at: { t: "0" }, derivative: ["t"], value: "0" },
        { at: { x: "0" }, derivative: [], value: "0" },
      ],
      constants: undefined,
      family: undefined,
      parameters: undefined,
      functions: undefined,
      order: undefined,
      domain: undefined,
    });
    const family = read({ type: "pde", family: "z = f(x + y)" });
    assert.deepEqual(family.messages, []);
    assert.equal(family.verify?.type === "pde" && family.verify.function, "z");
    assert.deepEqual(family.verify?.type === "pde" && family.verify.variables, ["x", "y"]);
  });

  test("mistakes are reported precisely", () => {
    assert.match(read({ type: "pde", equation: "u_t = u_{xx}", family: "z = ax", variables: ["x", "t"] }).messages.join("\n"), /exactly one of equation .* or family/);
    assert.match(read({ type: "pde", variables: ["x", "t"] }).messages.join("\n"), /exactly one of equation/);
    assert.match(read({ type: "pde", family: "z = ax + by", conditions: [{ at: { x: "0" }, value: "0" }] }).messages.join("\n"), /conditions go with equation/);
    assert.match(read({ type: "pde", equation: "u_t = u_{xx}", variables: ["x", "t"], conditions: [{ at: { y: "0" }, value: "0" }] }).messages.join("\n"), /y isn't one of the variables x, t/);
    assert.match(read({ type: "pde", equation: "u_t = u_{xx}", variables: ["x", "t"], conditions: [{ at: { t: "0" }, derivative: "q", value: "0" }] }).messages.join("\n"), /derivative must name the variables/);
    assert.match(read({ type: "pde", equation: "u_t = u_{xx}", variables: ["x", "t"], order: 2 }).messages.join("\n"), /order goes with family/);
    assert.match(read({ type: "pde", family: "z = ax", constants: 1 }).messages.join("\n"), /constants goes with equation/);
    assert.match(read({ type: "pde", equation: "u_t = u_{xx}", variables: ["x", "t"], condition: [] }).messages.join("\n"), /unknown-field.*condition.*did you mean conditions/);
  });
});

describe("the valid fixture", () => {
  const result = runGraphCheck(fixture("valid"));

  test("has no errors, and only the expected warnings", () => {
    assert.deepEqual(result.problems.filter((problem) => problem.severity === "error"), []);
    assert.deepEqual([...new Set(result.problems.map((problem) => problem.code))].sort(), ["distractor-without-misconception", "too-few-items"]);
    assert.equal(problemsWithCode(result.problems, "too-few-items")[0].id, "CALC.DIFF.CHAIN-RULE"); // the stub
  });

  test("every item's answer is proven right by the CAS", () => {
    assert.equal(result.verifications.size, 15);
    for (const verification of result.verifications.values()) assert.equal(verification.status, "passed", `${verification.itemId}: ${verification.message}`);
  });

  test("compiles: merged edges with conf, route priors, cluster summaries", () => {
    const content = result.compiled!.content;
    assert.equal(content.formatVersion, 1);
    const factorEdge = content.edges.find((edge) => edge.skill === "ALG.QUAD.FACTOR")!;
    assert.deepEqual({ strength: factorEdge.strength, weight: factorEdge.weight, conf: factorEdge.conf, passes: factorEdge.passes }, { strength: "essential", weight: 0.7, conf: 0.9, passes: ["a", "b"] });
    assert.equal(content.edges.find((edge) => edge.skill === "CALC.DIFF.POWER-RULE")!.conf, 0.5);
    const priors = Object.fromEntries(content.routes[0].priors.map((prior) => [prior.skill, prior.prior]));
    // The BE only introduces FACTOR, so it's no goal (and no goal needs it); the diploma only
    // introduced STANDARD-FORM, so it isn't "taught": 0.50.
    assert.deepEqual(content.routes[0].destinationSkills, ["ALG.QUAD.FORMULA", "CALC.DIFF.CHAIN-RULE", "CALC.DIFF.POWER-RULE"]);
    assert.deepEqual(priors, {
      "ALG.LIN.SOLVE": 0.75,
      "ALG.QUAD.FORMULA": 0.3,
      "ALG.QUAD.STANDARD-FORM": 0.5,
      "CALC.DIFF.CHAIN-RULE": 0.3,
      "CALC.DIFF.POWER-RULE": 0.75,
    });
    const quadratics = content.clusters.find((cluster) => cluster.id === "ALG.QUAD")!;
    assert.deepEqual(quadratics.skills, ["ALG.QUAD.FACTOR", "ALG.QUAD.FORMULA", "ALG.QUAD.STANDARD-FORM"]);
    assert.deepEqual(quadratics.requiresClusters, [{ cluster: "ALG.LIN", edges: 1 }]);
    assert.equal(quadratics.itemCount, 9);
    assert.deepEqual(content.relatesTo, [["ALG.QUAD.FACTOR", "ALG.QUAD.FORMULA"]]);
    assert.equal(content.units.find((unit) => unit.id === "TEST-DIPLOMA/U1")!.covers.length, 2);
  });

  test("writes Learning Commons-shaped JSONL", () => {
    const files = result.compiled!.files;
    const nodes = files["nodes.jsonl"].trim().split("\n").map((line) => JSON.parse(line));
    const relationships = files["relationships.jsonl"].trim().split("\n").map((line) => JSON.parse(line));
    const skill = nodes.find((node) => node.identifier === "ALG.QUAD.FORMULA");
    assert.deepEqual(Object.keys(skill), ["type", "identifier", "labels", "properties"]);
    assert.equal(skill.type, "node");
    assert.deepEqual(skill.labels, ["Skill"]);
    assert.equal(skill.properties.identifier, "ALG.QUAD.FORMULA");
    const requires = relationships.find((record) => record.label === "requires" && record.source_identifier === "ALG.QUAD.FORMULA");
    assert.deepEqual(Object.keys(requires), ["type", "identifier", "label", "properties", "source_identifier", "source_labels", "target_identifier", "target_labels"]);
    assert.equal(requires.properties.relationshipType, "requires");
    assert.equal(requires.properties.sourceEntityValue, "ALG.QUAD.FORMULA");
    assert.equal(requires.properties.targetEntityValue, "ALG.QUAD.STANDARD-FORM");
    assert.equal(requires.properties.conf, 0.9);
    for (const label of ["hasChild", "covers", "assesses", "targets", "hinders", "relatesTo", "hasOrigin", "hasDestination"]) {
      assert.ok(relationships.some((record) => record.label === label), `has ${label} relationships`);
    }
  });

  test("the build is deterministic and staleness is detected", () => {
    const again = runGraphCheck(fixture("valid"));
    assert.equal(again.compiled!.contentHash, result.compiled!.contentHash);
    assert.deepEqual(again.compiled!.files, result.compiled!.files);
    const directory = copyToTemporaryDirectory("valid");
    const fresh = runGraphCheck(directory);
    assert.deepEqual(fresh.staleBuildFiles, ["build/graph.json", "build/nodes.jsonl", "build/relationships.jsonl"]);
    writeCompiledGraph(directory, fresh.compiled!);
    assert.deepEqual(runGraphCheck(directory).staleBuildFiles, []);
    const skillsFile = path.join(directory, "src/skills/algebra.yaml");
    fs.writeFileSync(skillsFile, fs.readFileSync(skillsFile, "utf8").replace("confidence: 0.7", "confidence: 0.8"));
    assert.deepEqual(runGraphCheck(directory).staleBuildFiles, ["build/graph.json", "build/nodes.jsonl"]);
    const graph = JSON.parse(fs.readFileSync(path.join(directory, "build/graph.json"), "utf8"));
    assert.match(graph.contentHash, /^sha256:[0-9a-f]{64}$/);
  });
});

describe("key terms (key_terms: glossary ids)", () => {
  test("compile into graph.json and nodes.jsonl as keyTerms, in the author's order, [] when a skill names none", () => {
    const result = runGraphCheck(fixture("valid"));
    assert.equal(result.source.glossary?.readable, true);
    assert.deepEqual(result.source.glossary?.termIds, ["TERM.ALG.COEFFICIENT", "TERM.ALG.QUADRATIC_EQUATION", "TERM.ALG.STANDARD_FORM", "TERM.ALG.QUADRATIC_FORMULA"]);
    const skills = Object.fromEntries(result.compiled!.content.skills.map((skill) => [skill.id, skill.keyTerms]));
    assert.deepEqual(skills["ALG.QUAD.FORMULA"], ["TERM.ALG.QUADRATIC_FORMULA", "TERM.ALG.COEFFICIENT", "TERM.ALG.QUADRATIC_EQUATION"]);
    assert.deepEqual(skills["ALG.QUAD.STANDARD-FORM"], ["TERM.ALG.STANDARD_FORM"]);
    assert.deepEqual(skills["ALG.QUAD.FACTOR"], []);
    const graph = JSON.parse(result.compiled!.files["graph.json"]);
    assert.ok(graph.skills.every((skill: { keyTerms?: unknown }) => Array.isArray(skill.keyTerms)), "every compiled skill has keyTerms");
    const nodes = result.compiled!.files["nodes.jsonl"].trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(nodes.find((node) => node.identifier === "ALG.QUAD.STANDARD-FORM").properties.keyTerms, ["TERM.ALG.STANDARD_FORM"]);
    // graph/glossary is the languages team's file: only its ids are taken, never read as graph source.
    assert.ok(result.problems.every((problem) => !problem.file.startsWith("glossary/")), "no problem comes from glossary/");
    assert.ok(result.source.files.every((file) => !file.file.startsWith("glossary/")));
  });

  test("an unknown id is an error with a suggestion; a repeated one a warning, kept once", () => {
    const directory = copyToTemporaryDirectory("valid");
    const skillsFile = path.join(directory, "src/skills/algebra.yaml");
    fs.writeFileSync(
      skillsFile,
      fs.readFileSync(skillsFile, "utf8").replace("key_terms: [TERM.ALG.STANDARD_FORM]", "key_terms: [TERM.ALG.STANDARD_FROM, TERM.ALG.COEFFICIENT, TERM.ALG.COEFFICIENT, TERM.NOPE.NOTHING_LIKE_IT]"),
    );
    const result = runGraphCheck(directory);
    const messages = (code: string) => result.problems.filter((problem) => problem.code === code && problem.id === "ALG.QUAD.STANDARD-FORM").map((problem) => `${problem.severity}: ${problem.message}`);
    assert.deepEqual(messages("dangling-reference"), [
      "error: key_terms TERM.ALG.STANDARD_FROM isn't in glossary/maths-terms.yaml (did you mean TERM.ALG.STANDARD_FORM?)",
      "error: key_terms TERM.NOPE.NOTHING_LIKE_IT isn't in glossary/maths-terms.yaml",
    ]);
    assert.deepEqual(messages("duplicate-key-term"), ["warning: key_terms lists TERM.ALG.COEFFICIENT twice (it's kept once)"]);
    assert.equal(result.source.skills.find((skill) => skill.id === "ALG.QUAD.STANDARD-FORM")!.keyTerms.length, 3);
    assert.equal(result.compiled, undefined, "an unknown key term stops the build");
  });

  test("key terms with no glossary, or one that can't be read, are errors; a glossary elsewhere is ignored", () => {
    const withoutGlossary = copyToTemporaryDirectory("valid");
    fs.rmSync(path.join(withoutGlossary, "glossary"), { recursive: true });
    const missing = runGraphCheck(withoutGlossary).problems.filter((problem) => problem.code === "no-glossary");
    assert.deepEqual(missing.map((problem) => problem.id).sort(), ["ALG.QUAD.FORMULA", "ALG.QUAD.STANDARD-FORM"]);
    assert.match(missing[0].message, /no glossary\/maths-terms\.yaml/);

    const broken = copyToTemporaryDirectory("valid");
    fs.writeFileSync(path.join(broken, "glossary/maths-terms.yaml"), "kind: glossary\nterms: [unclosed\n");
    const unreadable = runGraphCheck(broken).problems.filter((problem) => problem.code === "glossary-unreadable");
    assert.equal(unreadable.length, 1);
    assert.equal(unreadable[0].severity, "error");
    assert.equal(unreadable[0].file, "glossary/maths-terms.yaml");
    assert.match(unreadable[0].message, /2 skills name key terms/);

    // No skill names a key term: a missing glossary is fine, an unreadable one only a warning.
    const unused = copyToTemporaryDirectory("valid");
    const skillsFile = path.join(unused, "src/skills/algebra.yaml");
    fs.writeFileSync(skillsFile, fs.readFileSync(skillsFile, "utf8").replace(/\n {4}key_terms: \[[^\]]*\]/g, ""));
    fs.writeFileSync(path.join(unused, "glossary/maths-terms.yaml"), "kind: glossary\nterms: [unclosed\n");
    const quiet = runGraphCheck(unused);
    assert.deepEqual(quiet.problems.filter((problem) => problem.code === "glossary-unreadable").map((problem) => problem.severity), ["warning"]);
    assert.ok(quiet.compiled, "compiles");
    assert.ok(quiet.compiled!.content.skills.every((skill) => skill.keyTerms?.length === 0));

    // A kind: glossary file among the skills is skipped with a note, never read as skills.
    const misplaced = copyToTemporaryDirectory("valid");
    fs.copyFileSync(path.join(misplaced, "glossary/maths-terms.yaml"), path.join(misplaced, "src/skills/geometry.yaml"));
    const skipped = runGraphCheck(misplaced);
    assert.deepEqual(
      skipped.problems.filter((problem) => problem.file === "src/skills/geometry.yaml").map((problem) => `${problem.code}: ${problem.message}`),
      ["ignored-file: is a glossary (kind: glossary) and is ignored here: the graph reads its glossary only from glossary/maths-terms.yaml"],
    );
    assert.ok(skipped.compiled, "compiles");
  });
});

describe("broken fixtures", () => {
  test("a cycle is an error that shows the cycle, and nothing compiles", () => {
    const result = runGraphCheck(fixture("cycle"));
    const cycles = problemsWithCode(result.problems, "cycle");
    assert.equal(cycles.length, 1);
    assert.match(cycles[0].message, /ALG\.CYC\.A → ALG\.CYC\.B → ALG\.CYC\.C → ALG\.CYC\.A/);
    assert.equal(cycles[0].file, "src/skills/algebra.yaml");
    assert.equal(cycles[0].line, 6);
    assert.equal(result.compiled, undefined);
  });

  test("a redundant edge is a warning in every pass that proposed it, and is dropped from the build", () => {
    const result = runGraphCheck(fixture("redundant"));
    const redundant = problemsWithCode(result.problems, "redundant-edge");
    assert.deepEqual(redundant.map((problem) => problem.file).sort(), ["src/edges-pass-b/algebra.yaml", "src/skills/algebra.yaml"]);
    assert.match(redundant[0].message, /implied by ALG\.RED\.TOP → ALG\.RED\.MID → ALG\.RED\.BASE/);
    const edges = result.compiled!.content.edges;
    assert.deepEqual(edges.map((edge) => `${edge.skill}→${edge.requires}`), ["ALG.RED.MID→ALG.RED.BASE", "ALG.RED.TOP→ALG.RED.MID"]);
    const top = edges.find((edge) => edge.skill === "ALG.RED.TOP")!;
    assert.deepEqual({ conf: top.conf, strength: top.strength, weight: top.weight }, { conf: 0.9, strength: "essential", weight: 0.6 });
    assert.equal(result.compiled!.content.counts.redundantEdgesRemoved, 1);
  });

  test("every dangling reference is an error naming the record, with a suggestion", () => {
    const result = runGraphCheck(fixture("dangling"));
    const dangling = problemsWithCode(result.problems, "dangling-reference");
    const messages = dangling.map((problem) => `${problem.file} ${problem.id}: ${problem.message}`);
    const expectations = [
      /src\/skills\/algebra\.yaml ALG\.QUAD\.FORMULA: requires ALG\.QUAD\.STANDARD-FROM, which doesn't exist \(did you mean ALG\.QUAD\.STANDARD-FORM\?\)/,
      /ALG\.QUAD\.FORMULA: relates_to ALG\.QUAD\.FACTOR: no such skill/,
      /ALG\.LINE\.SLOPE: cluster ALG\.LINE doesn't exist/,
      /items\/algebra\.yaml ALG\.QUAD\.FACTOR\.I1: skill ALG\.QUAD\.FACTOR doesn't exist/,
      /ALG\.QUAD\.FACTOR\.I1: misconceptions lists MIS\.ALG\.QUAD\.FACTOR\.ROOT-SIGN, which isn't defined/,
      /src\/mappings\/TEST-ONE\.yaml U1: covers ALG\.QUAD\.DISCRIMINANT, which doesn't exist/,
      /src\/routes\.yaml catch-up-test: framework TEST-TWO isn't in frameworks\.yaml/,
    ];
    for (const expectation of expectations) assert.ok(messages.some((message) => expectation.test(message)), `expected ${expectation} in:\n${messages.join("\n")}`);
    assert.equal(dangling.length, expectations.length);
  });

  test("authoring mistakes get precise messages", () => {
    const result = runGraphCheck(fixture("mistakes"));
    const find = (code: string, id?: string) => result.problems.filter((problem) => problem.code === code && (id === undefined || problem.id === id));
    assert.match(find("yaml-escape", "ALG.MIX.MANY.I1")[0].message, /form feed.*single quotes/);
    assert.equal(find("item-check-invalid", "ALG.MIX.MANY.I1").length, 0, "a damaged answer isn't reported twice");
    assert.match(find("item-check-failed", "ALG.MIX.MANY.I2")[0].message, /the answer is 0\.4 \(expected 0\.833333\)/);
    assert.match(find("item-check-failed", "ALG.MIX.MANY.I3")[0].message, /distractor B “0\.5” is also right/);
    assert.match(find("bad-value", "ALG.MIX.MANY.I4")[0].message, /got “solution”\) \(did you mean solutions\?\)/);
    assert.match(find("too-many-prerequisites", "ALG.MIX.MANY")[0].message, /5 essential prerequisites \(at most 4\)/);
    assert.equal(find("too-few-items", "ALG.MIX.MANY")[0].severity, "error"); // it has a mastery_check
    assert.equal(find("too-few-items", "ALG.MIX.P1")[0].severity, "warning"); // a stub
    assert.match(find("unknown-field", "ALG.MIX.MANY")[0].message, /requries .*did you mean requires\?/);
    assert.match(find("later-grade-prerequisite", "ALG.MIX.MANY")[0].message, /grade 9\) requires ALG\.MIX\.P5 \(grade 11\)/);
    assert.equal(find("bad-id", "ALG.MIX.lower-case").length, 1);
    assert.match(find("out-of-range", "ALG.MIX.lower-case")[0].message, /grade must be a whole number from 5 to 14 \(got 15\)/);
    assert.equal(find("orphan", "ALG.MIX.LONELY").length, 1);
    assert.equal(find("orphan", "ALG.MIX.P1").length, 0, "foundation-root skills may stand alone");
    assert.equal(find("too-many-manual-items").length, 1);
    assert.ok(result.problems.every((problem) => problem.file && problem.message), "every problem names its file");
    assert.ok(problemsWithCode(result.problems, "yaml-escape").every((problem) => problem.line === 3));
  });
});

describe("graph:check and graph:build (the CLI)", () => {
  const run = (args: string[]): { status: number; output: string } => {
    try {
      return { status: 0, output: execFileSync(process.execPath, [graphCli, ...args], { encoding: "utf8" }) };
    } catch (error) {
      const failure = error as { status: number; stdout: string; stderr: string };
      return { status: failure.status, output: `${failure.stdout}${failure.stderr}` };
    }
  };

  test("check prints problems grouped by file and id with per-file counts, and exits 1 on errors", () => {
    const broken = run(["check", "--graph", fixture("dangling")]);
    assert.equal(broken.status, 1);
    assert.match(broken.output, /\nsrc\/skills\/algebra\.yaml\n {2}ALG\.QUAD\.STANDARD-FORM \(line 5\)\n/);
    assert.match(broken.output, /\n {2}ALG\.QUAD\.FORMULA \(line 11\)\n {4}error {4}relates_to ALG\.QUAD\.FACTOR: no such skill {2}\[dangling-reference\]\n/);
    assert.match(broken.output, /Per file:/);
    assert.match(broken.output, /7 errors, 4 warnings/);
    const valid = run(["check", "--graph", fixture("valid")]);
    assert.equal(valid.status, 0, valid.output);
  });

  test("--summary counts problems by code", () => {
    const summary = run(["check", "--graph", fixture("dangling"), "--summary"]);
    assert.match(summary.output, /By problem \(count, code, one example\):\n +7 {2}error {4}dangling-reference/);
    assert.doesNotMatch(summary.output, /\n {4}error {4}/);
  });

  test("--file narrows the output and the exit code to matching files", () => {
    const routes = run(["check", "--graph", fixture("dangling"), "--file", "routes.yaml", "--errors-only"]);
    assert.equal(routes.status, 1);
    assert.match(routes.output, /catch-up-test/);
    assert.doesNotMatch(routes.output, /STANDARD-FROM/);
    assert.match(routes.output, /6 more errors in other files/);
    assert.equal(fileMatches("src/skills/algebra.yaml", "algebra"), true);
    assert.equal(fileMatches("items/algebra.yaml", "algebra"), true);
    assert.equal(fileMatches("items/algebra.yaml", "items/algebra.yaml"), true);
    assert.equal(fileMatches("items/calculus.yaml", "algebra"), false);
  });

  test("--item shows one item's check, choice by choice", () => {
    const item = run(["check", "--graph", fixture("valid"), "--item", "ALG.LIN.SOLVE.I3"]);
    assert.equal(item.status, 0, item.output);
    assert.match(item.output, /result: passed/);
    assert.match(item.output, /B {2}\\frac\{6\}\{5\} {2}→ {2}failed/);
  });

  test("build refuses to write while errors remain, and writes graph/build otherwise", () => {
    const broken = copyToTemporaryDirectory("cycle");
    assert.equal(run(["build", "--graph", broken]).status, 1);
    assert.equal(fs.existsSync(path.join(broken, "build")), false);
    const valid = copyToTemporaryDirectory("valid");
    const built = run(["build", "--graph", valid]);
    assert.equal(built.status, 0, built.output);
    assert.deepEqual(fs.readdirSync(path.join(valid, "build")).sort(), ["graph.json", "nodes.jsonl", "relationships.jsonl"]);
    assert.match(run(["check", "--graph", valid]).output, /graph\/build is up to date/);
  });
});
