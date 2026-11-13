// The real knowledge graph (repo graph/): no validation errors, and graph/build/ compiled
// from the current graph/src. Skipped, with a message, until graph/src exists.

import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { defaultGraphDirectory } from "../src/graph/graphLocations.js";
import { graphSourceExists } from "../src/graph/loadGraphSource.js";
import { runGraphCheck } from "../src/graph/graphPipeline.js";

const noSourceYet = graphSourceExists(defaultGraphDirectory)
  ? false
  : `${path.join(defaultGraphDirectory, "src")} doesn't exist yet (Phase 2 authors create it; see graph/README.md)`;

test("the real graph validates and graph/build is up to date", { skip: noSourceYet }, () => {
  const result = runGraphCheck(defaultGraphDirectory);
  const errors = result.problems.filter((problem) => problem.severity === "error");
  const listed = errors
    .slice(0, 30)
    .map((problem) => `  ${problem.file}${problem.line ? `:${problem.line}` : ""} ${problem.id ?? ""} ${problem.message} [${problem.code}]`)
    .join("\n");
  assert.equal(errors.length, 0, `graph has ${errors.length} errors (run npm run graph:check for all of them):\n${listed}`);
  assert.deepEqual(result.staleBuildFiles, [], "graph/build is out of date with graph/src: run npm run graph:build and commit graph/build");
  // Kept fast so npm test stays quick with ~400 skills and ~1,600 items.
  assert.ok(result.milliseconds.total < 60_000, `graph check took ${result.milliseconds.total} ms`);
});
