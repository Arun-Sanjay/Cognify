// Offline checks of prep mode (Phase 6): the lesson schemas and their
// validation, and the PrepRunner queue with a fake stage query in place of
// Opus (so no subscription is used). The project store and material index
// are small in-test fakes shaped like projectStore.ts / materialIndex.ts.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { MaterialIndex } from "../src/materials/materialIndex.js";
import {
  conceptBoardTitle,
  jsonSchemaFor,
  lessonPlanDraftSchema,
  validateConceptNarration,
  validateLesson,
} from "../src/prep/lessonSchema.js";
import { PrepRunner, provisionalLessonTitle, type PrepStageQuery } from "../src/prep/prepRunner.js";
import type { ProjectStore } from "../src/projectStore.js";
import type { LearnerNote, Lesson, LessonPlan, MaterialPage, PrepJob, ProjectSummary, StoredMaterial } from "../src/protocol.js";

// Stages wait between retries in production; not here.
PrepRunner.transientFailureRetryDelayMilliseconds = 0;

// MARK: Fakes

const projectId = "p1";

type FakeProjectStore = Pick<
  ProjectStore,
  "getProject" | "readInstructions" | "lessonsDirectory" | "createLessonFolder" | "lessonFolderPath" | "readLearnerNotes" | "addLearnerNote" | "projectIdForChatFolder"
> & { instructions: string; learnerNotes: LearnerNote[]; readLearnerNotesLimits: Array<number | undefined> };

function makeFakeProjectStore(rootDirectory: string): FakeProjectStore {
  const projectFolderPath = path.join(rootDirectory, "projects", "Computer Networks");
  let nextLessonNumber = 1;
  const requireProject = (requestedProjectId: string) => {
    if (requestedProjectId !== projectId) throw new Error(`No project ${requestedProjectId}`);
  };
  const store: FakeProjectStore = {
    instructions: "Second-year student. My exam asks for reasoning, not definitions.",
    learnerNotes: [],
    readLearnerNotesLimits: [],
    async getProject(requestedProjectId) {
      requireProject(requestedProjectId);
      const project: ProjectSummary = {
        projectId,
        name: "Computer Networks",
        folderPath: projectFolderPath,
        createdAt: "2026-11-01T10:00:00.000Z",
        updatedAt: "2026-11-01T10:00:00.000Z",
        instructions: store.instructions,
        defaultModel: null,
        materialCount: 2,
        chatCount: 0,
        lessonCount: 0,
      };
      return project;
    },
    async readInstructions(requestedProjectId) {
      requireProject(requestedProjectId);
      return store.instructions;
    },
    async lessonsDirectory(requestedProjectId) {
      requireProject(requestedProjectId);
      const lessonsDirectory = path.join(projectFolderPath, "lessons");
      await fs.mkdir(lessonsDirectory, { recursive: true });
      return lessonsDirectory;
    },
    async createLessonFolder(requestedProjectId, title) {
      const folderName = `${String(nextLessonNumber++).padStart(3, "0")} ${title}`;
      const folderPath = path.join(await store.lessonsDirectory(requestedProjectId), folderName);
      await fs.mkdir(folderPath);
      return { folderName, folderPath };
    },
    async lessonFolderPath(requestedProjectId, folderName) {
      requireProject(requestedProjectId);
      return path.join(projectFolderPath, "lessons", folderName);
    },
    async readLearnerNotes(requestedProjectId, limit) {
      requireProject(requestedProjectId);
      store.readLearnerNotesLimits.push(limit);
      return limit === undefined ? [...store.learnerNotes] : store.learnerNotes.slice(-limit);
    },
    async addLearnerNote(requestedProjectId, note) {
      requireProject(requestedProjectId);
      store.learnerNotes.push(note);
    },
    projectIdForChatFolder: () => null,
  };
  return store;
}

type FakeMaterialIndex = Pick<MaterialIndex, "listMaterials" | "getMaterialPage" | "whenIdle"> & { materials: StoredMaterial[] };

function makeMaterial(materialId: string, title: string, kind: StoredMaterial["kind"], pageCount: number): StoredMaterial {
  return {
    materialId,
    title,
    fileName: `${title}.pdf`,
    filePath: `/materials/${title}.pdf`,
    linkId: null,
    kind,
    pageCount,
    status: "indexed",
    errorMessage: null,
    sourceSize: 1000,
    sourceModifiedAt: "2026-11-01T10:00:00.000Z",
    indexedAt: "2026-11-01T10:00:00.000Z",
  };
}

function makeFakeMaterialIndex(): FakeMaterialIndex {
  const index: FakeMaterialIndex = {
    materials: [makeMaterial("m1", "Kurose & Ross", "pdf", 10), makeMaterial("m2", "Lecture 7", "slides", 5)],
    async listMaterials(requestedProjectId) {
      assert.equal(requestedProjectId, projectId);
      return index.materials.map((material) => ({ ...material }));
    },
    async getMaterialPage(requestedProjectId, materialId, pageNumber) {
      assert.equal(requestedProjectId, projectId);
      const material = index.materials.find((candidate) => candidate.materialId === materialId);
      if (!material) throw new Error(`No material ${materialId}`);
      // Printed labels differ from page numbers in the textbook (front matter), like real ones.
      const page: MaterialPage | null =
        pageNumber >= 1 && pageNumber <= material.pageCount
          ? { number: pageNumber, label: material.kind === "slides" ? `slide ${pageNumber}` : `p. ${pageNumber + 100}`, text: "…" }
          : null;
      return { material: { ...material }, page };
    },
    async whenIdle() {},
  };
  return index;
}

// MARK: Opus's answers (valid ones)

const validConceptNarration =
  "Okay, so TCP starts slow on purpose. [[canvas:new board flowchart right|Slow start]] The sender begins with a tiny window, just one segment. [[draw:node one|One segment]] " +
  "Every ACK that comes back grows the window by one more segment. [[draw:node two|Two segments]] [[draw:arrow one>two|each ACK]] " +
  "So the window doubles every round trip, which is honestly pretty fast. [[draw:node four|Four, then eight]] [[draw:arrow two>four|doubles]] " +
  "It keeps doubling until it hits the threshold, or until a packet gets lost. [[draw:note four|Stops at ssthresh]]";

function planAnswer(): unknown {
  return {
    title: "TCP congestion control",
    summary: "How TCP finds a sending rate the network can take.",
    units: [
      { type: "concept", title: "Slow start", focus: "The window doubles each round trip, from one segment.", sources: [{ materialId: "m1", pageNumber: 3 }], estimatedMinutes: 2 },
      { type: "walkthrough", title: "Watch it in Wireshark", focus: "Open a capture and find the window growing.", sources: [], estimatedMinutes: 4 },
      { type: "check", title: "Check: slow start", focus: "Predict the window after a round trip.", sources: [{ materialId: "m2", pageNumber: 2 }], estimatedMinutes: 2 },
    ],
  };
}

function conceptSheetAnswer(): unknown {
  return {
    keyIdeas: [{ idea: "Slow start", explanation: "cwnd starts at 1 MSS and doubles every RTT [Kurose & Ross, p. 103](cite:m1?page=3)." }],
    likelyConfusions: [{ confusion: "ssthresh halves cwnd", clarification: "On loss, ssthresh becomes half of cwnd; cwnd itself drops to 1 MSS." }],
    examples: ["cwnd 1, 2, 4, 8 over four round trips."],
    otherAngles: ["Like testing ice: step lightly, then faster while it holds."],
    keyTerms: [{ term: "cwnd", meaning: "The congestion window.", saidAs: "see-wind" }],
  };
}

function walkthroughAnswer(): unknown {
  return {
    appName: "Wireshark",
    narration:
      "Let's watch slow start happen for real. First open your capture file, then type tcp in the filter bar, then pick one connection. The rest are in the checklist next to you; tell me when you're done.",
    steps: [
      { text: "Open your capture file", target: null },
      { text: "Type tcp in the filter bar", target: "Apply a display filter" },
      { text: "Choose Statistics, then TCP Stream Graphs", target: "Statistics" },
    ],
    sources: [],
  };
}

function checkAnswer(): unknown {
  return {
    questions: [
      {
        question: "Okay, quick check. Say the window is at eight segments and every ACK comes back. Where is it after one more round trip?",
        idealAnswer: "Sixteen segments, because in slow start each ACK adds a segment, so the window doubles every round trip.",
        rubric: ["Sixteen segments", "Because the window doubles each round trip in slow start"],
        hints: ["What happens to the window for each ACK?"],
        commonMistakes: ["Saying nine (adding one per round trip)"],
        otherAngle: "Picture every ACK as a ticket for one more segment. Eight segments out means eight tickets back.",
      },
    ],
    sources: [{ materialId: "m2", pageNumber: 2 }],
  };
}

type StageName = "plan" | "sheet" | "concept" | "walkthrough" | "check";
type StageCall = { stage: StageName; unitNumber: number | null; prompt: string; outputSchema: Record<string, unknown>; abortSignal: AbortSignal; jobRequest: string };

function stageOf(prompt: string): { stage: StageName; unitNumber: number | null } {
  if (prompt.startsWith("Plan a lesson.")) return { stage: "plan", unitNumber: null };
  if (prompt.startsWith("Write the concept sheet")) return { stage: "sheet", unitNumber: null };
  const unitMatch = /^Write unit (\d+) of \d+: a (concept unit|walkthrough|check)/.exec(prompt);
  assert.ok(unitMatch, `a known stage prompt: ${prompt.slice(0, 80)}`);
  return { stage: unitMatch[2] === "concept unit" ? "concept" : (unitMatch[2] as StageName), unitNumber: Number(unitMatch[1]) };
}

function defaultAnswer(stage: StageName, prompt: string): unknown {
  switch (stage) {
    case "plan":
      return planAnswer();
    case "sheet":
      return conceptSheetAnswer();
    case "concept": {
      // Each unit's board is titled after the unit (boards are unique within a lesson).
      const unitTitle = /a concept unit, "([^"]+)"/.exec(prompt)?.[1] ?? "Slow start";
      return { narration: validConceptNarration.replace("|Slow start]]", `|${unitTitle}]]`), sources: [{ materialId: "m1", pageNumber: 3 }] };
    }
    case "walkthrough":
      return walkthroughAnswer();
    case "check":
      return checkAnswer();
  }
}

/** A stand-in for Opus: answers by stage, records every call; `override` may answer differently. */
function makeFakeStageQuery(override?: (call: StageCall, callsSoFar: StageCall[]) => unknown | Promise<unknown> | undefined) {
  const calls: StageCall[] = [];
  const runStageQuery: PrepStageQuery = async (request) => {
    assert.ok(request.systemPrompt.includes("You prepare lessons for Cognify"));
    assert.equal(request.projectId, projectId);
    const requestMatch = /The request \([^)]*\): "([^"]*)"/.exec(request.prompt);
    const call: StageCall = { ...stageOf(request.prompt), prompt: request.prompt, outputSchema: request.outputSchema, abortSignal: request.abortSignal, jobRequest: requestMatch?.[1] ?? "" };
    calls.push(call);
    const overridden = override ? await override(call, calls) : undefined;
    return overridden !== undefined ? overridden : defaultAnswer(call.stage, request.prompt);
  };
  return { calls, runStageQuery };
}

type Environment = {
  rootDirectory: string;
  projectStore: FakeProjectStore;
  materialIndex: FakeMaterialIndex;
  queueFilePath: string;
  jobEvents: PrepJob[];
  makeRunner: (runStageQuery: PrepStageQuery) => PrepRunner;
};

async function makeEnvironment(): Promise<Environment> {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-prep-test-"));
  const projectStore = makeFakeProjectStore(rootDirectory);
  const materialIndex = makeFakeMaterialIndex();
  const queueFilePath = path.join(rootDirectory, "Application Support", "prep-queue.json");
  const jobEvents: PrepJob[] = [];
  return {
    rootDirectory,
    projectStore,
    materialIndex,
    queueFilePath,
    jobEvents,
    makeRunner: (runStageQuery) =>
      new PrepRunner({
        projectStore: projectStore as unknown as ProjectStore,
        materialIndex: materialIndex as unknown as MaterialIndex,
        queueFilePath,
        emitJobUpdated: (job) => jobEvents.push(job),
        runStageQuery,
      }),
  };
}

const explainRequest = {
  projectId,
  taskType: "explain" as const,
  request: "teach me how TCP avoids congestion",
  focus: null,
  materialIds: null,
  verifyPlan: false,
  queuedBy: "user" as const,
};

async function readJson<Value>(filePath: string): Promise<Value> {
  return JSON.parse(await fs.readFile(filePath, "utf8")) as Value;
}

/** Resolves once `condition` holds (checked as the event loop turns), or fails after a second. */
async function waitUntil(condition: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting until ${description}`);
}

// MARK: The queue

test("a prep runs plan → concept sheet → each unit → ready, saving every stage in its lesson folder", async () => {
  const environment = await makeEnvironment();
  environment.projectStore.learnerNotes.push(
    ...Array.from({ length: 35 }, (_, noteIndex) => ({
      at: `2026-11-0${1 + (noteIndex % 7)}T10:00:00.000Z`,
      lessonId: null,
      unitTitle: null,
      concept: `concept ${noteIndex + 1}`,
      note: `note ${noteIndex + 1}`,
    })),
  );
  const fakeStageQuery = makeFakeStageQuery();
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  await runner.start();

  const queuedJob = await runner.startPrep({ ...explainRequest, focus: "only slow start" });
  assert.equal(queuedJob.status, "queued");
  assert.equal(queuedJob.focus, "only slow start");
  assert.match(queuedJob.lessonFolderName, /^001 How TCP avoids congestion/);
  await runner.whenIdle();

  assert.deepEqual(
    fakeStageQuery.calls.map((call) => [call.stage, call.unitNumber]),
    [["plan", null], ["sheet", null], ["concept", 1], ["walkthrough", 2], ["check", 3]],
  );
  assert.deepEqual(fakeStageQuery.calls[0].outputSchema, jsonSchemaFor(lessonPlanDraftSchema));

  // The planning prompt has the request, the focus, the project's instructions, its materials and the newest 30 learner notes.
  const planningPrompt = fakeStageQuery.calls[0].prompt;
  assert.ok(planningPrompt.includes('"teach me how TCP avoids congestion"'));
  assert.ok(planningPrompt.includes('Narrowed to: "only slow start"'));
  assert.ok(planningPrompt.includes(environment.projectStore.instructions));
  assert.ok(planningPrompt.includes("m1 Kurose & Ross") && planningPrompt.includes("m2 Lecture 7"));
  assert.ok(planningPrompt.includes("concept 35: note 35") && planningPrompt.includes("concept 6: note 6"));
  assert.ok(!planningPrompt.includes("concept 5: note 5"), "only the newest 30 notes");
  assert.ok(environment.projectStore.readLearnerNotesLimits.every((limit) => limit === 30));
  // Units see the plan and the concept sheet.
  assert.ok(fakeStageQuery.calls[2].prompt.includes("▶ Slow start"));
  assert.ok(fakeStageQuery.calls[2].prompt.includes("cwnd starts at 1 MSS"));
  // The check sees what was taught before it.
  assert.ok(fakeStageQuery.calls[4].prompt.includes("TCP starts slow on purpose"));

  const [readyJob] = await runner.listJobs();
  assert.equal(readyJob.status, "ready");
  assert.equal(readyJob.unitsDone, 3);
  assert.equal(readyJob.unitsTotal, 3);
  assert.equal(readyJob.currentActivity, "Ready");
  // The folder took the plan's title, keeping its number.
  assert.equal(readyJob.lessonFolderName, "001 TCP congestion control");
  const lessonFolderPath = await environment.projectStore.lessonFolderPath(projectId, readyJob.lessonFolderName);
  assert.deepEqual(await readJson<PrepJob>(path.join(lessonFolderPath, "prep.json")), readyJob);
  assert.deepEqual(await readJson(environment.queueFilePath), {
    formatVersion: 1,
    jobs: [{ jobId: readyJob.jobId, projectId, lessonFolderName: "001 TCP congestion control" }],
  });

  const lessonText = await fs.readFile(path.join(lessonFolderPath, "lesson.json"), "utf8");
  assert.ok(lessonText.includes('\n  "lessonId"'), "lesson.json is pretty-printed for hand editing");
  const lesson = JSON.parse(lessonText) as Lesson;
  assert.equal(lesson.folderName, "001 TCP congestion control");
  assert.equal(lesson.title, "TCP congestion control");
  assert.ok(lesson.preparedAt);
  assert.deepEqual(lesson.units.map((unit) => [unit.unitId, unit.type, unit.title]), [
    ["u1", "concept", "Slow start"],
    ["u2", "walkthrough", "Watch it in Wireshark"],
    ["u3", "check", "Check: slow start"],
  ]);
  // Sources get their title and printed label from the index.
  assert.deepEqual(lesson.units[0].sources, [{ materialId: "m1", title: "Kurose & Ross", pageNumber: 3, pageLabel: "p. 103" }]);
  assert.equal(lesson.units[2].type === "check" && lesson.units[2].questions[0].questionId, "q1");
  assert.deepEqual(validateLesson(lesson), []);

  const conceptSheet = await runner.readConceptSheet(projectId, lesson.lessonId);
  assert.ok(conceptSheet?.startsWith("# TCP congestion control: concept sheet"));
  assert.ok(conceptSheet?.includes("## Key ideas\n\n- **Slow start** cwnd starts at 1 MSS"));
  assert.ok(conceptSheet?.includes("(cite:m1?page=3)"));
  assert.ok(conceptSheet?.includes('- **cwnd** (said "see-wind"): The congestion window.'));

  const { lesson: fetchedLesson, plan, job } = await runner.getLesson(projectId, lesson.lessonId);
  assert.deepEqual(fetchedLesson, lesson);
  assert.equal(plan?.units.length, 3);
  assert.equal(job?.status, "ready");
  assert.deepEqual(await runner.listLessons(projectId), [
    { lessonId: lesson.lessonId, projectId, folderName: "001 TCP congestion control", title: "TCP congestion control", taskType: "explain", unitCount: 3, status: "ready", createdAt: lesson.createdAt },
  ]);
  assert.deepEqual(await runner.getLesson(projectId, "no-such-lesson"), { lesson: null, plan: null, job: null });

  // prep_updated on every change, in order.
  const statuses = environment.jobEvents.map((event) => event.status).filter((status, index, all) => status !== all[index - 1]);
  assert.deepEqual(statuses, ["queued", "planning", "preparing", "ready"]);
  const activities = new Set(environment.jobEvents.map((event) => event.currentActivity));
  for (const activity of ["Planning", "Concept sheet", "Unit 1 of 3: Slow start", "Unit 3 of 3: Check: slow start"]) assert.ok(activities.has(activity), activity);
});

test("with “check the plan first”, the plan waits for approval without holding up the queue, and the user's edits are prepared", async () => {
  const environment = await makeEnvironment();
  const fakeStageQuery = makeFakeStageQuery();
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);

  const checkedJob = await runner.startPrep({ ...explainRequest, verifyPlan: true });
  const laterJob = await runner.startPrep({ ...explainRequest, request: "explain flow control" });
  await runner.whenIdle();

  assert.equal((await runner.getLesson(projectId, checkedJob.lessonId)).job?.status, "awaiting_approval");
  assert.equal((await runner.getLesson(projectId, laterJob.lessonId)).job?.status, "ready", "the next job ran meanwhile");
  const { plan } = await runner.getLesson(projectId, checkedJob.lessonId);
  assert.ok(plan);
  const awaitingJob = (await runner.listJobs()).find((job) => job.jobId === checkedJob.jobId);
  assert.equal(awaitingJob?.unitsTotal, 3);
  assert.equal(awaitingJob?.currentActivity, "Waiting for you to check the plan");
  assert.equal(fakeStageQuery.calls.filter((call) => call.jobRequest === checkedJob.request && call.stage !== "plan").length, 0);

  // Remove the walkthrough, put the check first, add a unit of their own (no ID, no focus).
  const editedPlan: LessonPlan = {
    ...plan,
    units: [plan.units[2], { ...plan.units[0], focus: "Slow start, with the ice analogy." }, { unitId: "", type: "concept", title: "Fast recovery", focus: "", sources: [], estimatedMinutes: 2 }],
  };
  const approvedJob = await runner.approvePlan(checkedJob.jobId, editedPlan);
  assert.equal(approvedJob.status, "queued");
  assert.equal(approvedJob.unitsTotal, 3);
  await runner.whenIdle();

  const { lesson, plan: approvedPlan, job } = await runner.getLesson(projectId, checkedJob.lessonId);
  assert.equal(job?.status, "ready");
  assert.deepEqual(approvedPlan?.units.map((unit) => unit.unitId), ["u3", "u1", "u4"]);
  assert.deepEqual(lesson?.units.map((unit) => [unit.unitId, unit.type, unit.title]), [
    ["u3", "check", "Check: slow start"],
    ["u1", "concept", "Slow start"],
    ["u4", "concept", "Fast recovery"],
  ]);
  const checkedJobCalls = fakeStageQuery.calls.filter((call) => call.jobRequest === checkedJob.request);
  assert.deepEqual(checkedJobCalls.map((call) => call.stage), ["plan", "sheet", "check", "concept", "concept"]);
  assert.ok(checkedJobCalls[3].prompt.includes("Slow start, with the ice analogy."));
  assert.ok(checkedJobCalls[4].prompt.includes("they added this unit themselves"));

  await assert.rejects(runner.approvePlan(checkedJob.jobId, editedPlan), /isn't waiting for its plan/);
});

test("an approved plan is checked: no video units, no empty plan", async () => {
  const environment = await makeEnvironment();
  const runner = environment.makeRunner(makeFakeStageQuery().runStageQuery);
  const job = await runner.startPrep({ ...explainRequest, verifyPlan: true });
  await runner.whenIdle();
  const { plan } = await runner.getLesson(projectId, job.lessonId);
  assert.ok(plan);
  await assert.rejects(runner.approvePlan(job.jobId, { ...plan, units: [] }), /at least one unit|isn't valid/);
  await assert.rejects(
    runner.approvePlan(job.jobId, { ...plan, units: [...plan.units, { unitId: "u9", type: "video", title: "Scene", focus: "", sources: [], estimatedMinutes: 1 }] }),
    /Phase 7/,
  );
  assert.equal((await runner.getLesson(projectId, job.lessonId)).job?.status, "awaiting_approval");
});

test("a prep cut off by a restart resumes at the first unfinished stage", async () => {
  const environment = await makeEnvironment();
  // The first bridge process: unit 2 never comes back (the process "dies" there).
  const firstStageQuery = makeFakeStageQuery((call) => (call.stage === "walkthrough" ? new Promise(() => {}) : undefined));
  const firstRunner = environment.makeRunner(firstStageQuery.runStageQuery);
  const job = await firstRunner.startPrep(explainRequest);
  await waitUntil(() => firstStageQuery.calls.some((call) => call.stage === "walkthrough"), "unit 2 starts");

  const lessonFolderPath = await environment.projectStore.lessonFolderPath(projectId, "001 TCP congestion control");
  const savedJob = await readJson<PrepJob>(path.join(lessonFolderPath, "prep.json"));
  assert.equal(savedJob.status, "preparing");
  assert.equal(savedJob.unitsDone, 1);
  assert.equal(savedJob.currentActivity, "Unit 2 of 3: Watch it in Wireshark");
  const partialLesson = await readJson<Lesson>(path.join(lessonFolderPath, "lesson.json"));
  assert.equal(partialLesson.preparedAt, null);
  assert.deepEqual(partialLesson.units.map((unit) => unit.unitId), ["u1"]);

  // The next process picks the queue up from its file.
  const secondStageQuery = makeFakeStageQuery();
  const secondRunner = environment.makeRunner(secondStageQuery.runStageQuery);
  await secondRunner.start();
  await secondRunner.whenIdle();

  assert.deepEqual(secondStageQuery.calls.map((call) => [call.stage, call.unitNumber]), [["walkthrough", 2], ["check", 3]], "no plan, sheet or unit 1 again");
  const { lesson, job: finishedJob } = await secondRunner.getLesson(projectId, job.lessonId);
  assert.equal(finishedJob?.status, "ready");
  assert.deepEqual(lesson?.units.map((unit) => unit.unitId), ["u1", "u2", "u3"]);
  assert.deepEqual(lesson?.units[0], partialLesson.units[0]);
  // The walkthrough sees the concept unit before it, from the saved lesson.
  assert.ok(secondStageQuery.calls[0].prompt.includes("▶ Watch it in Wireshark"));
});

test("a quit right after planning a checked plan asks for approval again; a quit while waiting keeps waiting", async () => {
  const environment = await makeEnvironment();
  const firstRunner = environment.makeRunner(makeFakeStageQuery().runStageQuery);
  const job = await firstRunner.startPrep({ ...explainRequest, verifyPlan: true });
  await firstRunner.whenIdle();
  // As if the process died between saving plan.json and the status.
  const lessonFolderPath = await environment.projectStore.lessonFolderPath(projectId, "001 TCP congestion control");
  const savedJob = await readJson<PrepJob>(path.join(lessonFolderPath, "prep.json"));
  await fs.writeFile(path.join(lessonFolderPath, "prep.json"), JSON.stringify({ ...savedJob, status: "planning" }));

  const secondStageQuery = makeFakeStageQuery();
  const secondRunner = environment.makeRunner(secondStageQuery.runStageQuery);
  await secondRunner.start();
  await secondRunner.whenIdle();
  assert.equal(secondStageQuery.calls.length, 0, "the saved plan isn't made again");
  assert.equal((await secondRunner.getLesson(projectId, job.lessonId)).job?.status, "awaiting_approval");
});

test("cancelling stops the running stage, and the queue goes on with the next prep", async () => {
  const environment = await makeEnvironment();
  let sawAbort = false;
  const fakeStageQuery = makeFakeStageQuery((call) => {
    if (call.jobRequest !== explainRequest.request) return undefined;
    // The first job's planning runs until it's aborted, like a real query.
    return new Promise((_, reject) =>
      call.abortSignal.addEventListener("abort", () => {
        sawAbort = true;
        reject(new Error("aborted"));
      }),
    );
  });
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const runningJob = await runner.startPrep(explainRequest);
  const nextJob = await runner.startPrep({ ...explainRequest, request: "explain flow control" });
  const queuedJob = await runner.startPrep({ ...explainRequest, request: "explain routing" });
  assert.equal(nextJob.currentActivity, "Waiting for another prep to finish");
  await waitUntil(() => fakeStageQuery.calls.length === 1, "the first job is planning");

  const cancelledQueuedJob = await runner.cancel(queuedJob.jobId);
  assert.equal(cancelledQueuedJob.status, "cancelled");
  const cancelledJob = await runner.cancel(runningJob.jobId);
  assert.equal(cancelledJob.status, "cancelled");
  assert.equal(cancelledJob.currentActivity, "Cancelled");
  await runner.whenIdle();

  assert.ok(sawAbort, "the running query was aborted");
  assert.equal((await runner.getLesson(projectId, runningJob.lessonId)).job?.status, "cancelled");
  assert.equal((await runner.getLesson(projectId, nextJob.lessonId)).job?.status, "ready");
  assert.ok(!fakeStageQuery.calls.some((call) => call.jobRequest === "explain routing"), "a cancelled queued job never runs");
  const lessonFolderPath = await environment.projectStore.lessonFolderPath(projectId, runningJob.lessonFolderName);
  assert.equal((await readJson<PrepJob>(path.join(lessonFolderPath, "prep.json"))).status, "cancelled");
  // Cancelling a finished job changes nothing.
  assert.equal((await runner.cancel(nextJob.jobId)).status, "ready");
  await assert.rejects(runner.cancel("no-such-job"), /No prep job/);
});

test("a stage whose answer has problems is asked once more, with the problems listed", async () => {
  const environment = await makeEnvironment();
  const fakeStageQuery = makeFakeStageQuery((call, calls) => {
    const attempt = calls.filter((earlierCall) => earlierCall.stage === call.stage).length;
    if (call.stage === "plan" && attempt === 1) {
      const answer = planAnswer() as { units: Array<{ sources: unknown[] }> };
      answer.units[0].sources = [{ materialId: "m1", pageNumber: 999 }];
      return answer;
    }
    if (call.stage === "concept" && attempt === 1) {
      return { narration: "[[draw:node one|One]] TCP starts slow on purpose, and the window grows. [[canvas:new board|Slow start]] It doubles every round trip until a loss or the threshold.", sources: [] };
    }
    return undefined;
  });
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const job = await runner.startPrep(explainRequest);
  await runner.whenIdle();

  assert.deepEqual(fakeStageQuery.calls.map((call) => call.stage), ["plan", "plan", "sheet", "concept", "concept", "walkthrough", "check"]);
  const planRepairPrompt = fakeStageQuery.calls[1].prompt;
  assert.ok(planRepairPrompt.startsWith("Plan a lesson."), "the original prompt comes first");
  assert.ok(planRepairPrompt.includes("m1 (Kurose & Ross) has 10 pages; there's no page 999."));
  assert.ok(planRepairPrompt.includes("Your previous answer:"));
  const conceptRepairPrompt = fakeStageQuery.calls[4].prompt;
  assert.ok(conceptRepairPrompt.includes("The first marker must open a board"));
  assert.ok(conceptRepairPrompt.includes("a concept unit draws on one board, opened by its first marker"));
  assert.equal((await runner.getLesson(projectId, job.lessonId)).job?.status, "ready");
});

test("a stage that still has problems after its repair fails the job; the next job runs", async () => {
  const environment = await makeEnvironment();
  const fakeStageQuery = makeFakeStageQuery((call) =>
    call.stage === "check" && call.jobRequest === explainRequest.request
      ? { questions: [{ question: "Is it **fast**? [[point:1,1,10,10|here]]", idealAnswer: "Yes", rubric: ["Yes"], hints: [], commonMistakes: [], otherAngle: "Think." }], sources: [] }
      : undefined,
  );
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const failingJob = await runner.startPrep(explainRequest);
  const nextJob = await runner.startPrep({ ...explainRequest, request: "explain flow control" });
  await runner.whenIdle();

  const { job, lesson } = await runner.getLesson(projectId, failingJob.lessonId);
  assert.equal(job?.status, "failed");
  assert.match(job?.errorMessage ?? "", /Unit 3 \(Check: slow start\) still had problems after a second try/);
  assert.match(job?.errorMessage ?? "", /must not hold markers/);
  assert.deepEqual(lesson?.units.map((unit) => unit.unitId), ["u1", "u2"], "the units prepared before it are kept");
  assert.equal((await runner.getLesson(projectId, nextJob.lessonId)).job?.status, "ready");
  assert.equal(fakeStageQuery.calls.filter((call) => call.stage === "check" && call.jobRequest === explainRequest.request).length, 2);
});

test("a stage that fails outright is tried once more, then fails the job with its error", async () => {
  const environment = await makeEnvironment();
  let planningFailures = 0;
  const fakeStageQuery = makeFakeStageQuery((call) => {
    if (call.stage !== "plan") return undefined;
    if (call.jobRequest === explainRequest.request && planningFailures++ === 0) throw new Error("socket hang up");
    if (call.jobRequest === "explain flow control") throw new Error("Claude Code process exited with code 1");
    return undefined;
  });
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const recoveringJob = await runner.startPrep(explainRequest);
  const failingJob = await runner.startPrep({ ...explainRequest, request: "explain flow control" });
  await runner.whenIdle();
  assert.equal((await runner.getLesson(projectId, recoveringJob.lessonId)).job?.status, "ready");
  const { job } = await runner.getLesson(projectId, failingJob.lessonId);
  assert.equal(job?.status, "failed");
  assert.equal(job?.errorMessage, "Claude Code process exited with code 1");
  assert.equal(fakeStageQuery.calls.filter((call) => call.jobRequest === "explain flow control").length, 2);
});

test("a Work prep needs a walkthrough; a prep limited to some materials can't cite the others", async () => {
  const environment = await makeEnvironment();
  const fakeStageQuery = makeFakeStageQuery((call, calls) => {
    const attempt = calls.filter((earlierCall) => earlierCall.stage === call.stage).length;
    if (call.stage === "plan" && attempt === 1) {
      const answer = planAnswer() as { units: Array<{ type: string }> };
      answer.units = answer.units.filter((unit) => unit.type !== "walkthrough");
      return answer;
    }
    return undefined;
  });
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const job = await runner.startPrep({ ...explainRequest, taskType: "work", request: "guide me through turning on Obsidian Sync", materialIds: ["m2"] });
  await runner.whenIdle();
  const repairPrompt = fakeStageQuery.calls[1].prompt;
  assert.ok(repairPrompt.includes("A Work lesson needs at least one walkthrough unit"));
  assert.ok(repairPrompt.includes("m1 isn't one of the materials for this prep (they are m2)."));
  assert.ok(fakeStageQuery.calls[0].prompt.includes("Use only these materials: m2 Lecture 7"));
  assert.ok(!fakeStageQuery.calls[0].prompt.includes("Kurose"));
  // The second answer is the default plan, which still cites m1: the job fails rather than cite what it may not use.
  assert.equal((await runner.getLesson(projectId, job.lessonId)).job?.status, "failed");
});

test("startPrep refuses an unknown project, an unknown material and an empty request", async () => {
  const environment = await makeEnvironment();
  const runner = environment.makeRunner(makeFakeStageQuery().runStageQuery);
  await assert.rejects(runner.startPrep({ ...explainRequest, projectId: "p9" }), /No project p9/);
  await assert.rejects(runner.startPrep({ ...explainRequest, materialIds: ["m1", "m7"] }), /no material m7/);
  await assert.rejects(runner.startPrep({ ...explainRequest, request: "   " }), /needs a request/);
  assert.deepEqual(await runner.listJobs(), []);
});

test("listJobs puts running and queued jobs first, then the finished ones, newest first", async () => {
  const environment = await makeEnvironment();
  let releasePlanning: () => void = () => {};
  const planningCanFinish = new Promise<void>((resolve) => (releasePlanning = resolve));
  const fakeStageQuery = makeFakeStageQuery(async (call) => {
    if (call.jobRequest === "explain routing" && call.stage === "plan") await planningCanFinish;
    // Finishes measurably later than the job before it, so "newest first" is well defined.
    if (call.jobRequest === "explain flow control" && call.stage === "plan") await new Promise((resolve) => setTimeout(resolve, 10));
    return undefined;
  });
  const runner = environment.makeRunner(fakeStageQuery.runStageQuery);
  const firstJob = await runner.startPrep(explainRequest);
  await runner.whenIdle();
  const runningJob = await runner.startPrep({ ...explainRequest, request: "explain routing" });
  const queuedJob = await runner.startPrep({ ...explainRequest, request: "explain flow control" });
  await waitUntil(() => fakeStageQuery.calls.some((call) => call.jobRequest === "explain routing"), "the second job is planning");
  assert.deepEqual((await runner.listJobs()).map((job) => [job.jobId, job.status]), [
    [runningJob.jobId, "planning"],
    [queuedJob.jobId, "queued"],
    [firstJob.jobId, "ready"],
  ]);
  releasePlanning();
  await runner.whenIdle();
  assert.deepEqual((await runner.listJobs()).map((job) => job.jobId), [queuedJob.jobId, runningJob.jobId, firstJob.jobId]);
});

// MARK: Schema and validation

function makeLesson(units: Lesson["units"]): Lesson {
  return {
    formatVersion: 1,
    lessonId: "lesson-1",
    projectId,
    folderName: "001 TCP congestion control",
    title: "TCP congestion control",
    taskType: "explain",
    request: "teach me TCP congestion control",
    focus: null,
    summary: "How TCP paces itself.",
    createdAt: "2026-11-08T10:00:00.000Z",
    preparedAt: "2026-11-08T10:30:00.000Z",
    units,
  };
}

test("jsonSchemaFor gives Claude Code a draft-07 schema without $schema", () => {
  const schema = jsonSchemaFor(lessonPlanDraftSchema);
  assert.equal(schema.$schema, undefined);
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.required, ["title", "summary", "units"]);
  const units = (schema.properties as Record<string, { items: { properties: Record<string, { enum?: string[] }> } }>).units;
  assert.deepEqual(units.items.properties.type.enum, ["concept", "walkthrough", "check"]);
});

test("a valid lesson has no problems", () => {
  const lesson = makeLesson([
    { unitId: "u1", type: "concept", title: "Slow start", sources: [], narration: validConceptNarration },
    { unitId: "u2", type: "walkthrough", title: "Sync", sources: [], appName: "Obsidian", narration: "Let's turn on Sync. First open Settings with command comma, then click Sync on the left. Tell me when you're done.", steps: [{ text: "Open Settings", target: "Settings" }, { text: "Click Sync", target: "Sync" }] },
    { unitId: "u3", type: "check", title: "Check", sources: [], questions: [{ questionId: "q1", question: "Where's the window after one round trip?", idealAnswer: "Doubled.", rubric: ["Doubled"], hints: [], commonMistakes: [], otherAngle: "Count the ACKs." }] },
    { unitId: "u4", type: "video", title: "Scene", sources: [], scene: { template: "title" } },
  ]);
  assert.deepEqual(validateLesson(lesson), []);
  assert.equal(conceptBoardTitle(validConceptNarration), "Slow start");
});

test("a concept narration must open a board first and only draw what it named", () => {
  const problemsOf = (narration: string) => validateConceptNarration(narration).join("\n");
  const filler = "This is a sentence that just adds enough spoken words to pass the minimum length for a narration.";
  assert.match(problemsOf(`${filler} No drawing at all here.`), /no whiteboard markers/);
  assert.match(problemsOf(`${filler} [[draw:node a|A]] [[canvas:new board|X]]`), /The first marker must open a board/);
  assert.match(problemsOf(`[[canvas:new screenshot 3|X]] ${filler}`), /the first marker must open a board/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:arrow a>b|asks]]`), /draw "a" and "b" before the arrow/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:node a|A]] [[draw:note b|Hi]]`), /"b" isn't drawn before it/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:circle 3,1,1,1,9,9|Here]]`), /need a screenshot/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[point:1,1,10,10|here]]`), /only canvas and draw markers/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:node a|A`), /never closes/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:node |A]]`), /doesn't parse/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler}\n- a list item\n- another`), /no bulleted or numbered lists/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} See [this](cite:m1?page=3).`), /no links or URLs/);
  assert.match(problemsOf("[[canvas:new board|X]] Too short."), /should be 25 to 700 spoken words/);
  assert.match(problemsOf(`[[canvas:new board|X]] ${filler} [[draw:node a|A]] [[canvas:clear]]`), /one board/);
});

test("walkthrough steps must survive becoming guide markers; check questions are plain speech", () => {
  const lesson = makeLesson([
    {
      unitId: "u1",
      type: "walkthrough",
      title: "Sync | setup",
      sources: [],
      appName: "Obsidian",
      narration: "Let's turn on Sync. First open Settings, then click Sync. Tell me when you're done.",
      steps: [{ text: "Open Settings | General", target: "Settings" }, { text: "Click Sync", target: "none" }],
    },
    { unitId: "u1", type: "check", title: "Check", sources: [], questions: [{ questionId: "q1", question: "## What doubles?", idealAnswer: "cwnd", rubric: ["cwnd"], hints: [], commonMistakes: [], otherAngle: "Count." }] },
  ]);
  const problems = validateLesson(lesson).join("\n");
  assert.match(problems, /title can't contain/);
  assert.match(problems, /step 1's text can't contain/);
  assert.match(problems, /step 2's target should be null, not "none"/);
  assert.match(problems, /the ID u1 is used twice/);
  assert.match(problems, /question 1's question is spoken: no markdown headings/);
});

test("two concept units in a lesson can't share a board title", () => {
  const lesson = makeLesson([
    { unitId: "u1", type: "concept", title: "Slow start", sources: [], narration: validConceptNarration },
    { unitId: "u2", type: "concept", title: "Slow start again", sources: [], narration: validConceptNarration },
  ]);
  assert.match(validateLesson(lesson).join("\n"), /same title as unit 1's \("Slow start"\)/);
});

test("lesson.json's shape is checked too", () => {
  const brokenLesson = { ...makeLesson([]), formatVersion: 2 } as unknown as Lesson;
  assert.match(validateLesson(brokenLesson).join("\n"), /formatVersion/);
  assert.match(validateLesson(makeLesson([])).join("\n"), /no units/);
});

test("a lesson folder's first title comes from the request", () => {
  assert.equal(provisionalLessonTitle("teach me TCP congestion control", null), "TCP congestion control");
  assert.equal(provisionalLessonTitle("Before tomorrow, prepare an explanation of the OSI model", null), "The OSI model");
  assert.equal(provisionalLessonTitle("guide me through turning on Obsidian Sync", null), "Turning on Obsidian Sync");
  assert.equal(provisionalLessonTitle("teach me TCP", "only slow start"), "TCP (only slow start)");
  assert.equal(provisionalLessonTitle("What is BGP?", null), "BGP");
});
