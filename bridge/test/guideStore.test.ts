// Offline checks of the Quick Step Guide store against a throwaway folder.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseGuideMarker } from "../src/guideMarkers.js";
import { GuideStore } from "../src/guideStore.js";

async function makeStore(): Promise<{ store: GuideStore; sessionId: string }> {
  const chatFolderPath = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-guide-test-"));
  return { store: new GuideStore(async () => chatFolderPath), sessionId: "test-session" };
}

async function applyMarkers(store: GuideStore, sessionId: string, markers: string[]): Promise<void> {
  for (const marker of markers) {
    const parsedMarker = parseGuideMarker(marker);
    assert.ok(parsedMarker, `parses ${marker}`);
    await store.applyClaudeMarker(sessionId, parsedMarker);
  }
}

test("Claude's markers build a list with stable step IDs", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, [
    "[[guide:new|Turn on Sync]]",
    "[[step:add|Open Settings|target=Settings]]",
    "[[step:add|Click Sync|target=Sync]]",
    "[[step:add after s1|Choose your vault]]",
    "[[step:edit s2|Click Sync on the left|target=Sync]]",
    "[[step:remove s3]]",
  ]);
  const guide = await store.getGuide(sessionId);
  assert.equal(guide?.title, "Turn on Sync");
  assert.deepEqual(guide?.steps.map((step) => [step.id, step.text, step.target]), [
    ["s1", "Open Settings", "Settings"],
    ["s2", "Click Sync on the left", "Sync"],
  ]);
});

test("a failed command doesn't break later reads (every send reads the guide)", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, ["[[guide:new|Task]]", "[[step:add|One]]"]);
  await assert.rejects(store.setStepDone(sessionId, "s9", true));
  const guide = await store.getGuide(sessionId);
  assert.equal(guide?.steps.length, 1);
});

test("an edit made against a replaced guide is refused, not applied to the new one", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, ["[[guide:new|Old task]]", "[[step:add|Old step]]"]);
  const oldGuideId = (await store.getGuide(sessionId))!.id;
  await applyMarkers(store, sessionId, ["[[guide:new|New task]]", "[[step:add|New step]]"]);
  await assert.rejects(store.setStepDone(sessionId, "s1", true, oldGuideId));
  const guide = await store.getGuide(sessionId);
  assert.equal(guide?.title, "New task");
  assert.equal(guide?.steps[0].done, false);
});

test("the replaced list can be restored", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, ["[[guide:new|First]]", "[[step:add|A]]", "[[guide:new|Second]]", "[[step:add|B]]"]);
  await store.restorePreviousGuide(sessionId);
  const guide = await store.getGuide(sessionId);
  assert.equal(guide?.title, "First");
});

test("reordering needs every step exactly once", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, ["[[guide:new|T]]", "[[step:add|A]]", "[[step:add|B]]", "[[step:add|C]]"]);
  await assert.rejects(store.reorderSteps(sessionId, ["s1", "s2"]));
  await store.reorderSteps(sessionId, ["s3", "s1", "s2"]);
  assert.deepEqual((await store.getGuide(sessionId))?.steps.map((step) => step.id), ["s3", "s1", "s2"]);
});

test("Claude can move a step to fix the order", async () => {
  const { store, sessionId } = await makeStore();
  await applyMarkers(store, sessionId, ["[[guide:new|T]]", "[[step:add|A]]", "[[step:add|B]]", "[[step:add|C]]", "[[step:move s3 after s1]]"]);
  assert.deepEqual((await store.getGuide(sessionId))?.steps.map((step) => step.id), ["s1", "s3", "s2"]);
  await applyMarkers(store, sessionId, ["[[step:move s2 first]]"]);
  assert.deepEqual((await store.getGuide(sessionId))?.steps.map((step) => step.id), ["s2", "s1", "s3"]);
});
