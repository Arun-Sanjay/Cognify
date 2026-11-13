// Offline tests for what a project chat gets (Phase 6): the persona's
// project section, the materials tools and queue_prep on the cognify MCP
// server, and [[lesson:…]] markers in the reply stream. No Claude calls: the
// tool server is driven by an in-memory MCP client, prep by a fake.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildCompanionSystemPrompt } from "../src/companionPersona.js";
import { createCompanionToolServer, type ClaudePrepRequest, type CompanionToolContext } from "../src/companionToolServer.js";
import { parseLessonMarker } from "../src/lessons/lessonPlayer.js";
import type { MaterialIndex } from "../src/materials/materialIndex.js";
import type { PrepJob, StoredMaterial } from "../src/protocol.js";
import { ReplyMarkerStreamParser, type ReplyStreamPiece } from "../src/replyMarkers.js";
import type { ScreenshotStore } from "../src/screenshotStore.js";

function makeMaterial(materialNumber: number, overrides: Partial<StoredMaterial> = {}): StoredMaterial {
  return {
    materialId: `m${materialNumber}`,
    title: `Material ${materialNumber}`,
    fileName: `material-${materialNumber}.pdf`,
    filePath: `/projects/Networks/materials/material-${materialNumber}.pdf`,
    linkId: null,
    kind: "pdf",
    pageCount: 10,
    status: "indexed",
    errorMessage: null,
    sourceSize: 1000,
    sourceModifiedAt: "2026-11-08T10:00:00.000Z",
    indexedAt: "2026-11-08T10:00:01.000Z",
    ...overrides,
  };
}

function makePrepJob(overrides: Partial<PrepJob> = {}): PrepJob {
  return {
    jobId: "job-1",
    projectId: "project-1",
    lessonId: "lesson-1",
    lessonFolderName: "004 Fast retransmit",
    taskType: "explain",
    request: "prepare a lesson on fast retransmit",
    focus: null,
    materialIds: null,
    verifyPlan: false,
    status: "queued",
    unitsDone: 0,
    unitsTotal: 0,
    currentActivity: "Waiting to start",
    createdAt: "2026-11-08T10:00:00.000Z",
    updatedAt: "2026-11-08T10:00:00.000Z",
    errorMessage: null,
    queuedBy: "claude",
    ...overrides,
  };
}

/** Connects an MCP client to the tool server, as Claude Code would. */
async function connectToToolServer(toolContext: CompanionToolContext): Promise<Client> {
  const toolServer = createCompanionToolServer(toolContext);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await toolServer.instance.connect(serverTransport);
  const client = new Client({ name: "cognify-test", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

const unusedScreenshotStore = {} as ScreenshotStore;
const unusedMaterialIndex = {} as MaterialIndex;

function textOfToolResult(toolResult: Awaited<ReturnType<Client["callTool"]>>): string {
  return (toolResult.content as Array<{ type: string; text?: string }>).map((block) => block.text ?? "").join("");
}

test("a chat outside any project: the prompt has no project section and says where materials live", () => {
  const prompt = buildCompanionSystemPrompt();
  assert.equal(prompt, buildCompanionSystemPrompt(null));
  assert.ok(prompt.includes("This chat isn't in one, so you can't read their materials here"));
  assert.ok(!prompt.includes("search_materials"));
  assert.ok(!prompt.includes("cite:"));
  assert.ok(!prompt.includes("queue_prep"));
});

test("a project chat's prompt carries the project's name, instructions, materials, citations and queue_prep", () => {
  const prompt = buildCompanionSystemPrompt({
    name: "Computer Networks",
    instructions: "Exam focus: TCP congestion control. I'm a second-year student.",
    materials: [makeMaterial(1, { title: "Kurose & Ross", pageCount: 852 }), makeMaterial(2, { title: "Lecture 5", kind: "slides", pageCount: 40 })],
  });
  assert.ok(prompt.includes('This chat is in their project "Computer Networks"'));
  assert.ok(prompt.includes('"""\nExam focus: TCP congestion control. I\'m a second-year student.\n"""'));
  assert.ok(prompt.includes("m1 Kurose & Ross (pdf, 852 pages); m2 Lecture 5 (slides, 40 slides)"));
  assert.ok(prompt.includes("[Kurose & Ross, p. 245](cite:m3?page=260)"), "the citation format, label and file page apart");
  assert.ok(prompt.includes("Never invent a citation"));
  assert.ok(prompt.includes("Voice replies: no links"));
  assert.ok(prompt.includes("queue_prep"));
  // The base abilities no longer deny reading these materials.
  assert.ok(prompt.includes("the one exception: this project's materials"));
  assert.ok(!prompt.includes("This chat isn't in one"));
});

test("a project prompt lists 60 materials at most, the user's own files before linked notes", () => {
  const linkedNotes = Array.from({ length: 50 }, (_, index) => makeMaterial(index + 1, { title: `Note ${index + 1}`, kind: "note", linkId: "link-1" }));
  const copiedFiles = Array.from({ length: 20 }, (_, index) => makeMaterial(index + 51, { title: `Textbook ${index + 1}` }));
  const prompt = buildCompanionSystemPrompt({ name: "Vault", instructions: "", materials: [...linkedNotes, ...copiedFiles] });
  assert.ok(prompt.includes("Their materials, by ID: m51 Textbook 1 (pdf, 10 pages)"), "copied-in files first");
  assert.ok(prompt.includes("m40 Note 40"));
  assert.ok(!prompt.includes("m41 Note 41"), "the 61st material isn't listed");
  assert.ok(prompt.includes("and 10 more (search finds them all)"));
  assert.ok(prompt.includes("(none written yet)"));
});

test("a project prompt with no materials yet says not to cite anything", () => {
  const prompt = buildCompanionSystemPrompt({ name: "Empty", instructions: "Be brief.", materials: [] });
  assert.ok(prompt.includes("Their materials, by ID: None yet."));
  assert.ok(prompt.includes("don't cite anything"));
});

test("outside a project the cognify server offers only the screenshot tools", async () => {
  const client = await connectToToolServer({ sessionId: "chat-1", screenshotStore: unusedScreenshotStore, captureAndSaveScreenshot: async () => assert.fail("not called") });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((listedTool) => listedTool.name).sort(), ["take_screenshot", "view_screenshot"]);
  await client.close();
});

test("in a project the cognify server adds the materials tools and queue_prep", async () => {
  const queuedPrepRequests: ClaudePrepRequest[] = [];
  const client = await connectToToolServer({
    sessionId: "chat-1",
    screenshotStore: unusedScreenshotStore,
    captureAndSaveScreenshot: async () => assert.fail("not called"),
    project: {
      projectId: "project-1",
      materialIndex: unusedMaterialIndex,
      queuePrep: async (prepRequest) => {
        queuedPrepRequests.push(prepRequest);
        return { job: makePrepJob({ taskType: prepRequest.taskType, focus: prepRequest.focus }), prepsAhead: queuedPrepRequests.length === 1 ? 0 : 2 };
      },
    },
  });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((listedTool) => listedTool.name).sort(), [
    "queue_prep",
    "read_material_pages",
    "search_materials",
    "take_screenshot",
    "view_material_page",
    "view_screenshot",
  ]);
  const queuePrepTool = tools.find((listedTool) => listedTool.name === "queue_prep");
  assert.deepEqual(queuePrepTool?.inputSchema.required, ["request"]);

  // Defaults: explain, no focus.
  const firstResult = await client.callTool({ name: "queue_prep", arguments: { request: "prepare a lesson on fast retransmit" } });
  assert.notEqual(firstResult.isError, true);
  assert.deepEqual(queuedPrepRequests[0], { request: "prepare a lesson on fast retransmit", taskType: "explain", focus: null });
  assert.match(textOfToolResult(firstResult), /^Queued "Fast retransmit" \(explain\)\. It starts right away\./);

  const secondResult = await client.callTool({ name: "queue_prep", arguments: { request: "walk me through Obsidian sync", taskType: "work", focus: "  only the settings  " } });
  assert.deepEqual(queuedPrepRequests[1], { request: "walk me through Obsidian sync", taskType: "work", focus: "only the settings" });
  assert.match(textOfToolResult(secondResult), /\(work, focus: only the settings\)\. 2 other preps run first\./);
  await client.close();
});

test("a prep that can't be queued is a tool error Claude can explain", async () => {
  const client = await connectToToolServer({
    sessionId: "chat-1",
    screenshotStore: unusedScreenshotStore,
    captureAndSaveScreenshot: async () => assert.fail("not called"),
    project: {
      projectId: "project-1",
      materialIndex: unusedMaterialIndex,
      queuePrep: async () => {
        throw new Error("No project project-1");
      },
    },
  });
  const toolResult = await client.callTool({ name: "queue_prep", arguments: { request: "teach me routing" } });
  assert.equal(toolResult.isError, true);
  assert.equal(textOfToolResult(toolResult), "The prep couldn't be queued: No project project-1");
  await client.close();
});

test("lesson markers are stripped from the reply stream at every chunk size, and parse", () => {
  const reply =
    "Not quite: the window doubles. [[lesson:struggle|slow start growth|thought cwnd grows by one per round trip]][[lesson:retry]] Think of each ACK as a ticket. What's the window now?";
  for (let chunkSize = 1; chunkSize <= reply.length; chunkSize++) {
    const parser = new ReplyMarkerStreamParser();
    const pieces: ReplyStreamPiece[] = [];
    for (let start = 0; start < reply.length; start += chunkSize) pieces.push(...parser.feed(reply.slice(start, start + chunkSize)));
    pieces.push(...parser.finish());
    const text = pieces.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
    const markers = pieces.filter((piece): piece is Extract<ReplyStreamPiece, { kind: "marker" }> => piece.kind === "marker");
    assert.equal(text, "Not quite: the window doubles.  Think of each ACK as a ticket. What's the window now?", `chunk size ${chunkSize}`);
    assert.deepEqual(
      markers.map((marker) => [marker.name, parseLessonMarker(marker.raw)]),
      [
        ["lesson", { action: "struggle", concept: "slow start growth", note: "thought cwnd grows by one per round trip" }],
        ["lesson", { action: "retry" }],
      ],
      `chunk size ${chunkSize}`,
    );
  }
});

test("an unclosed lesson marker drops only itself", () => {
  const parser = new ReplyMarkerStreamParser();
  const pieces = [...parser.feed("Right! [[lesson:passed\nOn to the next bit."), ...parser.finish()];
  assert.deepEqual(pieces, [{ kind: "text", text: "Right! \nOn to the next bit." }]);
});
