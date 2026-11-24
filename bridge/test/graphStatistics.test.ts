// graphCli stats (src/graph/graphStatisticsCommand.ts): the course report's statistics, re-made from
// the graph, and the faculty gold sample, redrawn only when asked. On the small valid fixture: the
// command refuses a graph with errors or a stale build, needs the pass c ballot and a gold sample,
// gives the same bytes every time, and --faculty-sample draws the same sample, row for row, twice.
// On the repo: docs/graph/data/gold-v1.json is the committed scoring key, and the ballot covers
// every pass c vote in graph/src/edges-pass-c/.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { writeCompiledGraph } from "../src/graph/compileGraph.js";
import { goldSampleFigures, parseGoldSample } from "../src/graph/goldSample.js";
import { defaultGraphDirectory } from "../src/graph/graphLocations.js";
import { graphSourceExists, loadGraphSource } from "../src/graph/loadGraphSource.js";
import { runGraphCheck } from "../src/graph/graphPipeline.js";
import { parsePassCBallot } from "../src/graph/graphStatistics.js";
import { runStatisticsCommand } from "../src/graph/graphStatisticsCommand.js";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const bridgeDirectory = path.resolve(testDirectory, "../..");
const repositoryDirectory = path.resolve(bridgeDirectory, "..");
const graphCli = path.join(testDirectory, "../src/graph/graphCli.js");
const docsData = path.join(repositoryDirectory, "docs/graph/data");

/** A temporary repository: graph/ (a copy of the valid fixture, built) and docs/graph/data/ with a ballot. */
function temporaryRepository(options: { build?: boolean } = {}): { root: string; graph: string; data: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-graph-stats-"));
  const graph = path.join(root, "graph");
  fs.cpSync(path.join(bridgeDirectory, "test/fixtures/graph/valid"), graph, { recursive: true });
  if (options.build ?? true) writeCompiledGraph(graph, runGraphCheck(graph).compiled!);
  const data = path.join(root, "docs/graph/data");
  fs.mkdirSync(data, { recursive: true });
  // The fixture's one-pass edges, as if pass c had been asked about them and said no.
  const result = runGraphCheck(graph);
  const disputed = result.validation.reducedEdges
    .filter((edge) => edge.passes.length === 1)
    .map((edge) => ({ skill: edge.skill, requires: edge.requires, passes: edge.passes, strength: edge.strength, dependentFile: path.basename(result.source.skills.find((skill) => skill.id === edge.skill)!.location.file, ".yaml"), set: 1 }));
  fs.writeFileSync(path.join(data, "pass-c-ballot.json"), JSON.stringify({ sets: [{ set: 1, files: ["algebra", "calculus"] }], flagged: [], disputed }, null, 1));
  return { root, graph, data };
}

const read = (file: string) => fs.readFileSync(file, "utf8");

describe("graphCli stats on the valid fixture", () => {
  test("draws the sample only with --faculty-sample, the same every time, and writes the same report every time", () => {
    const { root, graph } = temporaryRepository();
    const out = "docs/graph/graph-v1-statistics.md";
    const missing = runStatisticsCommand({ graphDirectory: graph, out, facultySample: false, allowStale: false });
    assert.equal(missing.status, 1);
    assert.match(missing.messages.join("\n"), /No gold sample at .*gold-v1\.json: pass --faculty-sample to draw one/);

    const drawn = runStatisticsCommand({ graphDirectory: graph, out, facultySample: true, allowStale: false, date: "2026-11-13" });
    assert.equal(drawn.status, 0, drawn.messages.join("\n"));
    const docs = path.join(root, "docs/graph");
    assert.deepEqual(fs.readdirSync(docs).sort(), ["data", "faculty-review-key.md", "faculty-review-sample.md", "graph-v1-statistics.md"]);
    const first = { form: read(path.join(docs, "faculty-review-sample.md")), key: read(path.join(docs, "faculty-review-key.md")), data: read(path.join(docs, "data/gold-v1.json")), report: read(path.join(docs, "graph-v1-statistics.md")) };
    assert.match(first.report, /^# Knowledge graph v1: statistics\n/);
    assert.match(first.report, /built on 2026-11-13/);
    assert.match(first.key, /Sample `gold-v1`, \d+ pairs, drawn on 2026-11-13 from graph build `sha256:[0-9a-f]{64}` \(graph v1 after pass b\)/);
    assert.doesNotMatch(first.report + first.key, /NaN|undefined|Infinity/);

    // Again without the flag: the faculty files are left alone and the report is byte-for-byte the same.
    fs.writeFileSync(path.join(docs, "faculty-review-sample.md"), "a reviewer's copy\n");
    const again = runStatisticsCommand({ graphDirectory: graph, out, facultySample: false, allowStale: false, date: "2026-11-13" });
    assert.equal(again.status, 0, again.messages.join("\n"));
    assert.deepEqual(again.written, [path.join(docs, "graph-v1-statistics.md")]);
    assert.equal(read(path.join(docs, "faculty-review-sample.md")), "a reviewer's copy\n");
    assert.equal(read(path.join(docs, "graph-v1-statistics.md")), first.report);

    // Redrawn: the same seed and order give the same sample.
    const redrawn = runStatisticsCommand({ graphDirectory: graph, out, facultySample: true, allowStale: false, date: "2026-11-13" });
    assert.equal(redrawn.status, 0);
    assert.equal(read(path.join(docs, "faculty-review-sample.md")), first.form);
    assert.equal(read(path.join(docs, "faculty-review-key.md")), first.key);
    assert.equal(read(path.join(docs, "data/gold-v1.json")), first.data);

    // Without --date the report has no date in it at all.
    runStatisticsCommand({ graphDirectory: graph, out, facultySample: false, allowStale: false });
    assert.doesNotMatch(read(path.join(docs, "graph-v1-statistics.md")), /built on/);
  });

  test("the report follows the route rules and counts the fixture right", () => {
    const { root, graph } = temporaryRepository();
    const result = runStatisticsCommand({ graphDirectory: graph, out: "docs/graph/graph-v1-statistics.md", facultySample: true, allowStale: false });
    assert.equal(result.status, 0, result.messages.join("\n"));
    const report = read(path.join(root, "docs/graph/graph-v1-statistics.md"));
    // 6 skills (one stub), 15 items; the route has 3 goals in a scope of 5 (graphPipeline.test.ts).
    assert.match(report, /\| Skills \| \*\*6\*\* \(1 stub\)/);
    assert.match(report, /\| Items \| \*\*15\*\*/);
    assert.match(report, /\| `lateral-test` \| TEST-DIPLOMA → TEST-BE \| 3 \| 2 \| 5 \| 2 \| 2 \| 1 \| 3 of 3 \|/);
    assert.match(report, /\*\*0\.75\*\* if the origin taught it \(core or extended depth/);
    // Every conf 0.5 edge was on the made-up ballot, and pass c said no to all of them.
    assert.match(report, /are one pass in three\*\*: pass c voted against each of them/);
  });

  test("refuses a stale build (unless --allow-stale, which says so), a graph with errors, and a missing ballot", () => {
    const stale = temporaryRepository({ build: false });
    const refused = runStatisticsCommand({ graphDirectory: stale.graph, out: "docs/graph/graph-v1-statistics.md", facultySample: true, allowStale: false });
    assert.equal(refused.status, 1);
    assert.match(refused.messages.join("\n"), /graph\/build is out of date .*--allow-stale/);
    assert.equal(fs.existsSync(path.join(stale.root, "docs/graph/graph-v1-statistics.md")), false);
    const allowed = runStatisticsCommand({ graphDirectory: stale.graph, out: "docs/graph/graph-v1-statistics.md", facultySample: true, allowStale: true });
    assert.equal(allowed.status, 0, allowed.messages.join("\n"));
    assert.match(read(path.join(stale.root, "docs/graph/graph-v1-statistics.md")), /the graph compiled from `graph\/src\/` \(`graph\/build\/` was out of date\)/);

    const broken = temporaryRepository();
    const skillsFile = path.join(broken.graph, "src/skills/algebra.yaml");
    fs.writeFileSync(skillsFile, read(skillsFile).replace("cluster: ALG.QUAD\n", "cluster: ALG.QUADS\n"));
    const errors = runStatisticsCommand({ graphDirectory: broken.graph, out: "docs/graph/graph-v1-statistics.md", facultySample: true, allowStale: true });
    assert.equal(errors.status, 1);
    assert.match(errors.messages.join("\n"), /The graph has \d+ errors?: fix them first/);

    const noBallot = temporaryRepository();
    fs.rmSync(path.join(noBallot.data, "pass-c-ballot.json"));
    assert.match(runStatisticsCommand({ graphDirectory: noBallot.graph, out: "docs/graph/graph-v1-statistics.md", facultySample: true, allowStale: false }).messages.join("\n"), /No pass c ballot at/);
  });

  test("the CLI: relative --out from the repository root, the label from the file name, and usage on a mistake", () => {
    const { root, graph } = temporaryRepository();
    const run = (args: string[]) => {
      try {
        return { status: 0, output: execFileSync(process.execPath, [graphCli, ...args], { encoding: "utf8", cwd: os.tmpdir() }) };
      } catch (error) {
        const failure = error as { status: number; stdout: string; stderr: string };
        return { status: failure.status, output: `${failure.stdout}${failure.stderr}` };
      }
    };
    const made = run(["stats", "--graph", graph, "--out", "docs/graph/graph-v1.1-statistics.md", "--faculty-sample"]);
    assert.equal(made.status, 0, made.output);
    assert.match(made.output, /Wrote docs\/graph\/faculty-review-sample\.md, docs\/graph\/faculty-review-key\.md, docs\/graph\/data\/gold-v1\.json, docs\/graph\/graph-v1\.1-statistics\.md/);
    assert.match(read(path.join(root, "docs/graph/graph-v1.1-statistics.md")), /^# Knowledge graph v1\.1: statistics\n/);
    assert.match(run(["stats", "--graph", graph]).output, /stats needs --out/);
    assert.match(run(["stats", "--graph", graph, "--out", "x.md", "--date", "13 Nov"]).output, /--date must be YYYY-MM-DD/);
    assert.match(run(["check", "--graph", graph, "--faculty-sample"]).output, /unknown option --faculty-sample/);
  });
});

describe("the repo's statistics inputs (docs/graph/data)", () => {
  const goldFile = path.join(docsData, "gold-v1.json");
  const keyFile = path.join(repositoryDirectory, "docs/graph/faculty-review-key.md");
  const noData = fs.existsSync(goldFile) && fs.existsSync(keyFile) ? false : "docs/graph/data/gold-v1.json or faculty-review-key.md is missing";

  test("gold-v1.json is the committed scoring key, row for row and cell for cell", { skip: noData }, () => {
    const sample = parseGoldSample(read(goldFile), goldFile);
    const key = read(keyFile);
    const keyRows = [...key.matchAll(/^\| (\d+) \| ([12]) \| ([A-D][0-9]) \| `([^`]+)` \| `([^`]+)` \| ([EHIN]) \| ([0-9.]*) \| ([a-c +]+|none) \| (\d*) \| (.*) \|$/gm)];
    assert.equal(keyRows.length, sample.rows.length);
    for (const [index, row] of sample.rows.entries()) {
      const [, number, part, cell, skill, requires, graph, conf, passes, reach, chain] = keyRows[index];
      assert.deepEqual(
        [Number(number), Number(part), cell, skill, requires, graph, conf, passes, reach, chain],
        [row.number, row.part, row.cell, row.skill, row.requires, row.graph, row.conf === null ? "" : String(row.conf), row.passes ? row.passes.split("").join(" + ") : "none", row.reach === null ? "" : String(row.reach), row.via ? row.via.map((id) => `\`${id}\``).join(" → ") : ""],
        `row ${row.number}`,
      );
    }
    for (const cell of sample.cells) assert.match(key, new RegExp(`^\\| ${cell.id} \\| [^|]+ \\| ${cell.graph} \\| ${cell.N.toLocaleString("en-US")} \\| ${cell.taken} \\| ${cell.school} \\|`, "m"), cell.id);
    assert.ok(key.includes(sample.graphHash), "the key names the build the sample was drawn from");
    const figures = goldSampleFigures(sample);
    assert.match(key, new RegExp(`95% interval of about ±${figures.halfWidth.replace(".", "\\.")}`));
  });

  const noBallot = fs.existsSync(path.join(docsData, "pass-c-ballot.json")) && graphSourceExists(defaultGraphDirectory) ? false : "no ballot or no graph source";

  test("the pass c ballot holds every pass c vote in graph/src/edges-pass-c/, each on an edge one earlier pass proposed", { skip: noBallot }, () => {
    const ballot = parsePassCBallot(read(path.join(docsData, "pass-c-ballot.json")), "pass-c-ballot.json");
    const keys = new Set(ballot.disputed.map((edge) => `${edge.skill}|${edge.requires}`));
    assert.equal(keys.size, ballot.disputed.length, "no edge twice");
    const { source } = loadGraphSource(defaultGraphDirectory);
    const votes = source.edgeProposals.filter((proposal) => proposal.pass === "c");
    assert.ok(votes.length > 0);
    assert.deepEqual(votes.filter((vote) => !keys.has(`${vote.skill}|${vote.requires}`)).map((vote) => `${vote.skill} needs ${vote.requires}`), [], "pass c only voted on ballot edges");
    for (const edge of ballot.disputed) {
      assert.equal(edge.passes.length, 1, `${edge.skill} needs ${edge.requires}: a disputed edge had one pass`);
      assert.ok(ballot.sets.find((set) => set.set === edge.set)?.files.includes(edge.dependentFile), `${edge.skill}: its file is in its set`);
    }
  });
});
