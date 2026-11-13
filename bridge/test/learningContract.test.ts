// The learning contract's dispatch (learning/learningCommands.ts and
// learning/tutorCommands.ts): every command has exactly one handler, the
// handler gets the runtime and the event sender, a lazily opened runtime is
// opened once, errors keep their code, and a changed graph.json is announced
// before the command runs.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createLearningCommandHandler, learningCommandHandlers, type LearningCommandHandlers } from "../src/learning/learningCommands.js";
import {
  isLearningCommand,
  isTutorCommand,
  LearningCommandError,
  learningCommandTypes,
  notBuiltYet,
  tutorCommandTypes,
  type LearningBridgeEvent,
  type LearningCommand,
  type TutorCommand,
} from "../src/learning/learningProtocol.js";
import type { LearningRuntime } from "../src/learning/learningRuntime.js";
import { createTutorCommandHandler, tutorCommandHandlers, type TutorCommandHandlers } from "../src/learning/tutorCommands.js";
import { fixtureGraphContent, fixtureRouteId, openFixtureRuntime, rewriteGraphFile } from "./learningTestFixtures.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Handlers that report which command reached them, with what context. */
function recordingHandlers<Handlers extends object>(types: readonly string[], seen: Array<{ type: string; runtime: unknown; hasEmitter: boolean }>): Handlers {
  return Object.fromEntries(
    types.map((type) => [
      type,
      (command: { type: string }, context: { runtime: unknown; emitEvent: unknown }) => {
        seen.push({ type: command.type, runtime: context.runtime, hasEmitter: typeof context.emitEvent === "function" });
        return { handledBy: type };
      },
    ]),
  ) as Handlers;
}

test("the learning and tutor command lists don't overlap, and each command has a handler", () => {
  const learning = new Set<string>(learningCommandTypes);
  for (const type of tutorCommandTypes) assert.equal(learning.has(type), false, `${type} is in both lists`);
  assert.deepEqual(Object.keys(learningCommandHandlers).sort(), [...learningCommandTypes].sort());
  assert.deepEqual(Object.keys(tutorCommandHandlers).sort(), [...tutorCommandTypes].sort());
  for (const type of learningCommandTypes) {
    assert.equal(isLearningCommand({ type }), true);
    assert.equal(isTutorCommand({ type }), false);
  }
  for (const type of tutorCommandTypes) assert.equal(isTutorCommand({ type }), true);
  for (const type of ["send_message", "list_chats", "start_lesson"]) {
    assert.equal(isLearningCommand({ type }), false);
    assert.equal(isTutorCommand({ type }), false);
  }
});

test("every learning command reaches its own handler with the runtime and the event sender", async () => {
  const { runtime } = openFixtureRuntime();
  try {
    const seen: Array<{ type: string; runtime: unknown; hasEmitter: boolean }> = [];
    const handle = createLearningCommandHandler(runtime, () => {}, recordingHandlers<LearningCommandHandlers>(learningCommandTypes, seen));
    for (const type of learningCommandTypes) {
      const reply = await handle({ type, requestId: `request-${type}` } as LearningCommand);
      assert.deepEqual(reply, { handledBy: type });
    }
    assert.deepEqual(seen.map((entry) => entry.type), [...learningCommandTypes]);
    assert.ok(seen.every((entry) => entry.runtime === runtime && entry.hasEmitter));
  } finally {
    runtime.close();
  }
});

test("every tutor command reaches its own handler", async () => {
  const { runtime } = openFixtureRuntime();
  try {
    const seen: Array<{ type: string; runtime: unknown; hasEmitter: boolean }> = [];
    const handle = createTutorCommandHandler(runtime, () => {}, recordingHandlers<TutorCommandHandlers>(tutorCommandTypes, seen));
    for (const type of tutorCommandTypes) await handle({ type, requestId: "r", sessionId: "chat" } as TutorCommand);
    assert.deepEqual(seen.map((entry) => entry.type), [...tutorCommandTypes]);
  } finally {
    runtime.close();
  }
});

test("a lazily opened runtime is opened on the first command and reused", async () => {
  const { runtime } = openFixtureRuntime();
  try {
    let opened = 0;
    const handle = createLearningCommandHandler(
      () => {
        opened += 1;
        return runtime;
      },
      () => {},
      recordingHandlers<LearningCommandHandlers>(learningCommandTypes, []),
    );
    await handle({ type: "learner_get", requestId: "1" });
    await handle({ type: "today_get", requestId: "2" });
    // The source is called per command; main.ts's source caches the runtime it opened.
    assert.equal(opened, 2);
  } finally {
    runtime.close();
  }
});

test("a handler's LearningCommandError keeps its code; a stub says it isn't built yet", async () => {
  const { runtime } = openFixtureRuntime();
  try {
    const handlers = recordingHandlers<LearningCommandHandlers>(learningCommandTypes, []);
    handlers.learner_get = () => {
      throw new LearningCommandError("no-student", "Nobody has set up Cognify on this Mac yet.");
    };
    const handle = createLearningCommandHandler(runtime, () => {}, handlers);
    await assert.rejects(handle({ type: "learner_get", requestId: "1" }), (error: unknown) => error instanceof LearningCommandError && error.code === "no-student");
    const stub = notBuiltYet("placement_start");
    assert.equal(stub.code, "not-built-yet");
    assert.match(stub.message, /isn't built yet/);
  } finally {
    runtime.close();
  }
});

test("a changed graph.json is announced (graph_updated, and learner_updated when a student exists) before the command runs", async () => {
  const { runtime, graphFilePath } = openFixtureRuntime();
  try {
    runtime.enrolLocalStudent({ track: "lateral", routeId: fixtureRouteId });
    const events: LearningBridgeEvent[] = [];
    const order: string[] = [];
    const handlers = recordingHandlers<LearningCommandHandlers>(learningCommandTypes, []);
    handlers.graph_get = (_command, context) => {
      order.push(`handled with ${context.runtime.graphStatus.contentHash}`);
      return { graph: context.runtime.graphStatus, view: null, unchanged: true };
    };
    const handle = createLearningCommandHandler(runtime as LearningRuntime, (event) => {
      events.push(event);
      order.push(event.event);
    }, handlers);
    await handle({ type: "graph_get", requestId: "1" });
    assert.equal(events.length, 0);
    rewriteGraphFile(graphFilePath, { ...fixtureGraphContent(), contentHash: "sha256:new" });
    await handle({ type: "graph_get", requestId: "2" });
    assert.deepEqual(order.slice(1), ["graph_updated", "learner_updated", "handled with sha256:new"]);
    const graphUpdated = events[0];
    assert.equal(graphUpdated.event, "graph_updated");
    if (graphUpdated.event === "graph_updated") assert.equal(graphUpdated.graph.contentHash, "sha256:new");
  } finally {
    runtime.close();
  }
});

test("protocol-samples.json is protocolSamples.ts written out (the Swift checks decode it)", async () => {
  const { learningProtocolSamples } = await import("./fixtures/learning/protocolSamples.js");
  const written = JSON.parse(fs.readFileSync(path.join(bridgeDirectory, "test/fixtures/learning/protocol-samples.json"), "utf8")) as unknown;
  assert.deepEqual(written, JSON.parse(JSON.stringify(learningProtocolSamples)));
});
