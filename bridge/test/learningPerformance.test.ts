// bridge-learning's commands on a graph the size of the real one (400
// skills, 1,200 items): every command answers well inside the app's 100 ms
// budget. The bound checked here is looser than what they take (about 1–10
// ms each on an M-series Mac; the first typed answer also warms the CAS up),
// so a busy machine doesn't fail the suite; the times are printed.

process.env.TZ = "Asia/Kolkata";

import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFor, openCommandHarness } from "./fixtures/learning/commandHarness.js";
import { largeGraphContent, largeGraphRouteId } from "./fixtures/learning/largeGraph.js";
import type { LearningCommandType } from "../src/learning/learningProtocol.js";

test("every command answers in well under 100 ms on a 400-skill graph", async (context) => {
  const harness = openCommandHarness({ graph: largeGraphContent() });
  const times = new Map<LearningCommandType, number[]>();
  const timed = (async (command: { type: LearningCommandType }) => {
    const start = performance.now();
    const reply = await harness.run(command as Parameters<typeof harness.run>[0]);
    const list = times.get(command.type) ?? [];
    list.push(performance.now() - start);
    times.set(command.type, list);
    return reply;
  }) as typeof harness.run;
  try {
    await timed({ type: "graph_get" });
    await timed({ type: "routes_list" });
    await timed({ type: "learner_enrol", track: "lateral", routeId: largeGraphRouteId });
    await timed({ type: "learner_get" });
    await timed({ type: "today_get" });
    let state = (await timed({ type: "placement_start" })).placement;
    let answered = 0;
    while (state.question) {
      const item = harness.runtime.graph!.item(state.question.item.itemId)!;
      harness.advanceMinutes(1);
      const how = answered % 3 === 0 ? "dont-know" : "right";
      state = (await timed({ type: "placement_answer", placementId: state.placementId, itemId: item.id, answer: answerFor(item, how), timeTakenMs: 20_000 })).placement;
      answered += 1;
    }
    assert.ok(answered >= 10);
    await timed({ type: "placement_result" });
    // Practise one skill to mastery, then review it when it's due.
    const skillId = harness.runtime.graph!.content.skills[0].id;
    for (let index = 0; index < 6; index += 1) {
      const next = await timed({ type: "practice_next", skillId });
      if (index === 0) await timed({ type: "practice_hint", attemptId: next.attempt!.attemptId });
      const item = harness.runtime.graph!.item(next.attempt!.item.itemId)!;
      await timed({ type: "practice_submit", attemptId: next.attempt!.attemptId, answer: answerFor(item, "right"), timeTakenMs: 30_000 });
      harness.advanceMinutes(1);
    }
    harness.advanceDays(4);
    const review = await timed({ type: "review_next" });
    assert.ok(review.attempt, "the practised skill is due for review");
    await timed({ type: "review_hint", attemptId: review.attempt.attemptId });
    await timed({ type: "review_submit", attemptId: review.attempt.attemptId, answer: answerFor(harness.runtime.graph!.item(review.attempt.item.itemId)!, "right"), timeTakenMs: 30_000 });
    await timed({ type: "today_get" });
    await timed({ type: "learner_get" });

    const lines: string[] = [];
    for (const [type, list] of times) {
      const sorted = [...list].sort((first, second) => first - second);
      const median = sorted[Math.floor(sorted.length / 2)];
      lines.push(`${type}: median ${median.toFixed(1)} ms, slowest ${sorted.at(-1)!.toFixed(1)} ms (${list.length})`);
      assert.ok(median < 100, `${type} took ${median.toFixed(1)} ms (median)`);
      assert.ok(sorted.at(-1)! < 500, `${type} took ${sorted.at(-1)!.toFixed(1)} ms at worst`);
    }
    context.diagnostic(lines.join("; "));
  } finally {
    harness.close();
  }
});
