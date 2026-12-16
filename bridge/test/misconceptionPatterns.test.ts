// Misconception patterns (learning/misconceptionPatterns.ts): what counts as
// evidence, as a recurring pattern and as put right; the questions practice
// picks for them; and the explorer page built from the graph.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { defaultGraphDirectory } from "../src/graph/graphLocations.js";
import { buildExplorerGraph, renderExplorer } from "../src/graph/misconceptionExplorer.js";
import { chooseFreshItem } from "../src/learning/learningAttempts.js";
import { contrastItemIds, itemsCheckingMisconception, misconceptionPatterns } from "../src/learning/misconceptionPatterns.js";
import { LearningGraph } from "../src/learning/learningRuntime.js";
import { answerFor, enrolFixtureStudent, openCommandHarness } from "./fixtures/learning/commandHarness.js";
import { fixtureGraphContent } from "./learningTestFixtures.js";

const skillId = "ALG.LIN.SOLVE";
const idea = "MIS.ALG.LIN.SOLVE.TEST";

/** The fixture graph with one more misconception on a skill, checked by the first `count` of its questions. */
function graphWithIdea(count: number) {
  const content = structuredClone(fixtureGraphContent());
  content.skills.find((skill) => skill.id === skillId)!.misconceptions.push({ id: idea, text: "A wrong idea.", remediation: "The right one." });
  const items = content.items.filter((item) => item.skill === skillId && !item.needsReview && item.kind !== "worked").slice(0, count);
  for (const item of items) item.misconceptions = [...item.misconceptions, idea];
  return { graph: new LearningGraph(content, "sha256:test"), itemIds: items.map((item) => item.id) };
}

let minute = 0;
const answer = (itemId: string, right: boolean, extra: { hintsUsed?: number; phase?: "tutor" | "held-out" } = {}) => ({
  skillId,
  itemId,
  phase: extra.phase ?? ("tutor" as const),
  gradedCorrectness: right ? 1 : 0,
  misconceptionIds: right ? [] : [idea],
  hintsUsed: extra.hintsUsed ?? 0,
  recordedAt: new Date((minute += 1) * 60_000).toISOString(),
});

test("the same question twice is one piece of evidence; two questions make a pattern", () => {
  const { graph, itemIds } = graphWithIdea(3);
  const once = misconceptionPatterns(graph, [answer(itemIds[0], false), answer(itemIds[0], false)]);
  assert.deepEqual([once[0].evidenceCount, once[0].isRecurring, once[0].skillId], [1, false, skillId]);
  const twice = misconceptionPatterns(graph, [answer(itemIds[0], false), answer(itemIds[1], false)]);
  assert.deepEqual([twice[0].evidenceCount, twice[0].isRecurring], [2, true]);
});

test("two different questions right, unaided and in a row, put it right; anything less doesn't", () => {
  const { graph, itemIds } = graphWithIdea(3);
  const [first, second, third] = itemIds;
  const wrong = () => answer(first, false);
  assert.equal(misconceptionPatterns(graph, [wrong(), answer(second, true)]).length, 1);
  assert.equal(misconceptionPatterns(graph, [wrong(), answer(second, true), answer(second, true)]).length, 1, "the same question again");
  assert.equal(misconceptionPatterns(graph, [wrong(), answer(second, true), answer(third, true, { hintsUsed: 1 })]).length, 1, "with a hint");
  assert.equal(misconceptionPatterns(graph, [wrong(), answer(second, true), wrong(), answer(third, true)]).length, 1, "shown again in between");
  assert.deepEqual(misconceptionPatterns(graph, [wrong(), answer(second, true), answer(third, true)]), []);
  assert.equal(misconceptionPatterns(graph, [wrong(), answer(second, true), answer(third, true), wrong()])[0].evidenceCount, 1, "back again, counted afresh");
});

test("one checking question is enough when the skill has only one, and held-out answers count for nothing", () => {
  const { graph, itemIds } = graphWithIdea(1);
  assert.deepEqual(misconceptionPatterns(graph, [answer(itemIds[0], false), answer(itemIds[0], true)]), []);
  assert.deepEqual(misconceptionPatterns(graph, [answer(itemIds[0], false, { phase: "held-out" })]), []);
  assert.deepEqual(misconceptionPatterns(graph, [{ ...answer(itemIds[0], false), misconceptionIds: ["MIS.GONE"] }]), []);
});

test("the next question checks the mix-up, once a session, and is never the one just shown", () => {
  const { graph, itemIds } = graphWithIdea(2);
  const patterns = misconceptionPatterns(graph, [answer(itemIds[0], false)]);
  const preferredItemIds = contrastItemIds(graph, patterns, skillId);
  assert.deepEqual([...preferredItemIds].sort(), itemsCheckingMisconception(graph, skillId, idea).map((item) => item.id).sort());
  const choose = (shown: string[]) =>
    chooseFreshItem({
      items: graph.gradableItemsForSkill(skillId),
      lastAnsweredAt: new Map(itemIds.map((itemId) => [itemId, 1])),
      shownThisSession: new Set(shown),
      targetDifficulty: 3,
      excludedItemIds: new Set([itemIds[0]]),
      preferredItemIds,
    })!.id;
  assert.equal(choose([itemIds[0]]), itemIds[1]);
  assert.notEqual(choose(itemIds), itemIds[1], "already shown: fresh questions first again");
  assert.equal(contrastItemIds(graph, patterns, "ALG.QUAD.STANDARD-FORM").size, 0);
});

test("practice says how many questions a mix-up has shown on, and Today and the map list the same ones", async () => {
  const harness = openCommandHarness();
  try {
    await enrolFixtureStudent(harness);
    let shown = null;
    for (let tries = 0; tries < 20 && !shown; tries += 1) {
      const { attempt } = await harness.run({ type: "practice_next", skillId });
      const item = harness.runtime.graph!.item(attempt!.item.itemId)!;
      if (item.kind !== "mcq") continue;
      const reply = await harness.run({ type: "practice_submit", attemptId: attempt!.attemptId, answer: answerFor(item, "wrong"), timeTakenMs: 9_000 });
      shown = reply.feedback.misconception;
    }
    assert.equal(shown!.evidenceCount, 1);
    const today = (await harness.run({ type: "today_get" })).today.progress.activeMisconceptions;
    assert.deepEqual(today.map((entry) => [entry.misconceptionId, entry.evidenceCount, entry.isRecurring]), [[shown!.misconceptionId, 1, false]]);
    const learner = await harness.run({ type: "learner_get" });
    assert.deepEqual(learner.skills.find((skill) => skill.skillId === skillId)!.activeMisconceptionIds, [shown!.misconceptionId]);

    // No model configured here: an answer, not an error.
    assert.deepEqual(await harness.run({ type: "skill_forecast_get", skillId }), { forecast: null, gap: "no-model" });
    await assert.rejects(harness.run({ type: "skill_forecast_get", skillId: "NOPE" }), { code: "not-found" });
  } finally {
    harness.close();
  }
});

test("the explorer covers the whole graph, links every node, and can't be broken out of", () => {
  const content = fixtureGraphContent();
  const graph = buildExplorerGraph(content);
  const count = (kind: string) => graph.nodes.filter((node) => node.kind === kind).length;
  assert.deepEqual([count("concept"), count("question")], [content.skills.length, content.items.length]);
  assert.equal(count("misconception"), content.skills.reduce((total, skill) => total + skill.misconceptions.length, 0));
  assert.ok(graph.nodes.every((node) => graph.adjacency[node.id].every((position) => [graph.edges[position].source, graph.edges[position].target].includes(node.id))));
  const template = fs.readFileSync(path.join(defaultGraphDirectory, "explorer", "misconception_explorer.html"), "utf8");
  const page = renderExplorer(template, { ...graph, nodes: [...graph.nodes, { id: "x", kind: "question", label: "</script><b>$&" }] });
  assert.ok(!page.includes("</script><b>") && page.includes("\\u003c/script>\\u003cb>$&") && !page.includes("__GRAPH__"));
});
