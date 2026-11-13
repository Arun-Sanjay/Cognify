// Every item example in graph/README.md (the authoring guide) must read cleanly and pass
// its own check, and the guide must show every verify type and every item kind. Authors
// copy these examples, so a wrong one would spread.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { checkVerifyBlock } from "../src/grading/verifyChecks.js";
import { verifyTypes } from "../src/grading/verifyTypes.js";
import { defaultGraphDirectory } from "../src/graph/graphLocations.js";
import { readVerifyBlock } from "../src/graph/readVerifyBlock.js";
import { isMapping, type RecordContext } from "../src/graph/sourceFields.js";
import { itemKinds, type GraphProblem, type ItemChoice } from "../src/graph/types.js";

const readmePath = path.join(defaultGraphDirectory, "README.md");
const noReadme = fs.existsSync(readmePath) ? false : `${readmePath} doesn't exist`;

function exampleItems(markdown: string): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  for (const match of markdown.matchAll(/```yaml\n([\s\S]*?)```/g)) {
    const parsed = parse(match[1]) as unknown;
    const candidates = Array.isArray(parsed) ? parsed : isMapping(parsed) && Array.isArray(parsed.items) ? parsed.items : [];
    for (const candidate of candidates) if (isMapping(candidate) && "verify" in candidate && "id" in candidate) items.push(candidate);
  }
  return items;
}

test("every item example in graph/README.md passes its check", { skip: noReadme }, () => {
  const items = exampleItems(fs.readFileSync(readmePath, "utf8"));
  assert.ok(items.length >= 30, `found only ${items.length} examples`);
  const typesShown = new Set<string>();
  const kindsShown = new Set<string>();
  for (const item of items) {
    const problems: GraphProblem[] = [];
    const context: RecordContext = { file: "graph/README.md", id: String(item.id), problems };
    const verify = readVerifyBlock(item.verify, context);
    assert.deepEqual(problems, [], `${item.id}: its verify block doesn't read cleanly`);
    assert.ok(verify);
    typesShown.add(verify.type);
    if (verify.type === "mcq") typesShown.add(verify.check.type);
    kindsShown.add(String(item.kind));
    const result = checkVerifyBlock(verify, item.answer === undefined ? undefined : String(item.answer), item.choices as ItemChoice[] | undefined, { seed: String(item.id) });
    assert.ok(result.status === "passed" || result.status === "manual", `${item.id}: ${result.status}: ${result.message}`);
  }
  assert.deepEqual([...verifyTypes].filter((type) => !typesShown.has(type)), [], "every verify type has an example");
  assert.deepEqual([...itemKinds].filter((kind) => !kindsShown.has(kind)), [], "every item kind has an example");
});
