// Prep mode (Phase 6): Opus prepares lessons in the background, one job at
// a time, from the project's materials.
//
// A job runs in stages, each one saved before the next starts, so a prep cut
// off by quitting resumes at the first unfinished stage:
//
//   plan ──▶ (awaiting_approval, when the user asked to check the plan) ──▶ concept sheet ──▶ unit 1 … unit n ──▶ ready
//
// Each stage is one query (prepStageQuery.ts: Opus with the project's
// material tools and a structured output schema). Its answer is checked with
// zod and lessonSchema's validation; when something's wrong, the stage runs
// once more with the problems listed (one repair attempt), and fails the job
// if they're still there.
//
// On disk, in the project (projectStore.ts owns the folders):
//   lessons/<NNN Title>/prep.json         the job (PrepJob), rewritten on every change
//                       plan.json         the plan (LessonPlan), then the user's approved version
//                       concept-sheet.md  key ideas, confusions, examples, other angles, terms
//                       lesson.json       the lesson (Lesson), units added as they're prepared; preparedAt set when ready
// and the queue, in Application Support:
//   prep-queue.json                       { formatVersion: 1, jobs: [{ jobId, projectId, lessonFolderName }] }
//
// One job runs at a time because the subscription's rate limit is shared
// with live chats. A job waiting for its plan to be checked steps aside, so
// a forgotten plan never blocks the queue; once approved it goes next.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { isFileNotFoundError, writeJsonFileAtomically } from "../chatStore.js";
import type { MaterialIndex } from "../materials/materialIndex.js";
import { describeMaterialsForPrompt } from "../materials/materialTools.js";
import type { ProjectStore } from "../projectStore.js";
import type {
  CheckUnit,
  ConceptUnit,
  Lesson,
  LessonPlan,
  LessonPlanUnit,
  LessonSourceReference,
  LessonSummary,
  LessonUnit,
  PrepJob,
  PrepJobStatus,
  PrepTaskType,
  StoredMaterial,
  WalkthroughUnit,
} from "../protocol.js";
import {
  checkUnitSchema,
  conceptBoardTitle,
  conceptSheetSchema,
  conceptUnitSchema,
  describeSchemaIssues,
  findCitationLinks,
  jsonSchemaFor,
  lessonPlanDraftSchema,
  lessonPlanSchema,
  lessonSchema,
  validateLessonUnit,
  walkthroughUnitSchema,
  type ConceptSheetDraft,
  type LessonPlanDraft,
  type SourceDraft,
} from "./lessonSchema.js";
import { buildConceptSheetPrompt, buildPlanningPrompt, buildRepairPrompt, buildUnitPrompt, prepSystemPrompt, type PrepPromptContext } from "./prepPrompts.js";
import { createOpusPrepStageQuery } from "./prepStageQuery.js";

export type PrepStageQuery = (request: {
  prompt: string;
  systemPrompt: string;
  outputSchema: Record<string, unknown>;
  projectId: string;
  abortSignal: AbortSignal;
}) => Promise<unknown>; // the structured output

const prepJobFileName = "prep.json";
const planFileName = "plan.json";
const lessonFileName = "lesson.json";
const conceptSheetFileName = "concept-sheet.md";

/** The planning prompt carries the project's newest learner notes (the user's spec: the latest 30). */
const learnerNotesInPrompts = 30;
/** Finished jobs listed after the running and queued ones; older ones leave the queue file (their lessons stay). */
const finishedJobsKeptInQueue = 30;
/** The user may grow the plan past what Opus is allowed to propose. */
const approvedPlanUnitsMaximum = 20;

const runnableStatuses: ReadonlySet<PrepJobStatus> = new Set(["queued", "planning", "preparing"]);
const finishedStatuses: ReadonlySet<PrepJobStatus> = new Set(["ready", "failed", "cancelled"]);

type PrepQueueFile = {
  formatVersion: 1;
  jobs: Array<{ jobId: string; projectId: string; lessonFolderName: string }>;
};

/** A stage's answer that still had problems after its repair attempt. */
class PrepStageInvalidError extends Error {}
/** The job was cancelled while a stage was finishing. */
class PrepCancelledError extends Error {}

export class PrepRunner {
  /** How long to wait before retrying a stage that failed for another reason than its answer (a network blip, a rate limit). */
  static transientFailureRetryDelayMilliseconds = 20_000;
  /** How long a prep waits for its materials to finish indexing before planning without them. */
  static materialIndexingWaitMilliseconds = 10 * 60_000;

  private readonly projectStore: ProjectStore;
  private readonly materialIndex: MaterialIndex;
  private readonly queueFilePath: string;
  private readonly emitJobUpdatedCallback: (job: PrepJob) => void;
  private readonly runStageQuery: PrepStageQuery;

  private readonly jobsById = new Map<string, PrepJob>();
  /** Job IDs in the order they were queued (the run order). */
  private queueOrder: string[] = [];
  /** Changes to one job's state run one at a time, in order. */
  private readonly pendingChangeByJobId = new Map<string, Promise<unknown>>();
  private queueFileWrite: Promise<unknown> = Promise.resolve();
  private loadPromise: Promise<void> | null = null;
  private queueLoop: Promise<void> | null = null;
  private runningJob: { jobId: string; abortController: AbortController } | null = null;
  /** Lesson folders by lesson ID (per project), found by scanning; checked before use. */
  private readonly lessonFolderNameByLessonKey = new Map<string, string>();

  constructor(deps: {
    projectStore: ProjectStore;
    materialIndex: MaterialIndex;
    queueFilePath: string;
    emitJobUpdated: (job: PrepJob) => void;
    /** Runs one stage with Opus (default: the real query() with the project's material tools); tests inject a fake. */
    runStageQuery?: PrepStageQuery;
  }) {
    this.projectStore = deps.projectStore;
    this.materialIndex = deps.materialIndex;
    this.queueFilePath = deps.queueFilePath;
    this.emitJobUpdatedCallback = deps.emitJobUpdated;
    this.runStageQuery = deps.runStageQuery ?? createOpusPrepStageQuery(deps.materialIndex);
  }

  /** Loads the queue and resumes it after a restart. */
  async start(): Promise<void> {
    await this.ensureLoaded();
    this.scheduleQueue();
  }

  async startPrep(request: {
    projectId: string;
    taskType: PrepTaskType;
    request: string;
    focus: string | null;
    materialIds: string[] | null;
    verifyPlan: boolean;
    queuedBy: "user" | "claude";
  }): Promise<PrepJob> {
    await this.ensureLoaded();
    await this.projectStore.getProject(request.projectId); // throws "No project …" for an unknown one
    const requestText = request.request.trim();
    if (!requestText) throw new Error("A prep needs a request: what to teach or help with");
    if (requestText.length > 4000) throw new Error("The request is too long (4000 characters at most); put the details in the subject's instructions or materials");
    if (!["explain", "work", "edit"].includes(request.taskType)) throw new Error(`Unknown task type ${JSON.stringify(request.taskType)}`);
    const focus = request.focus?.trim() || null;

    let materialIds: string[] | null = null;
    if (request.materialIds !== null) {
      const projectMaterialIds = new Set((await this.materialIndex.listMaterials(request.projectId)).map((material) => material.materialId));
      materialIds = [...new Set(request.materialIds)];
      const unknownMaterialId = materialIds.find((materialId) => !projectMaterialIds.has(materialId));
      if (unknownMaterialId) throw new Error(`This subject has no material ${unknownMaterialId}`);
    }

    const { folderName } = await this.projectStore.createLessonFolder(request.projectId, provisionalLessonTitle(requestText, focus));
    const now = new Date().toISOString();
    const job: PrepJob = {
      jobId: randomUUID(),
      projectId: request.projectId,
      lessonId: randomUUID(),
      lessonFolderName: folderName,
      taskType: request.taskType,
      request: requestText,
      focus,
      materialIds,
      verifyPlan: request.verifyPlan,
      status: "queued",
      unitsDone: 0,
      unitsTotal: 0,
      currentActivity: this.runningJob ? "Waiting for another prep to finish" : "Waiting to start",
      createdAt: now,
      updatedAt: now,
      errorMessage: null,
      queuedBy: request.queuedBy,
    };
    this.jobsById.set(job.jobId, job);
    this.queueOrder.push(job.jobId);
    this.rememberLessonFolder(job.projectId, job.lessonId, job.lessonFolderName);
    await writeJsonFileAtomically(await this.jobFilePath(job), job);
    await this.saveQueueFile();
    this.emitJobUpdated(job);
    console.error(`[prep] queued ${job.jobId.slice(0, 8)} (${job.taskType}, by ${job.queuedBy}): ${requestText.slice(0, 80)}`);
    this.scheduleQueue();
    return { ...job };
  }

  /** The user's checked plan (units removed, reordered, added, refocused); preparation goes on from it. */
  async approvePlan(jobId: string, plan: LessonPlan): Promise<PrepJob> {
    await this.ensureLoaded();
    const job = this.requireJob(jobId);
    if (job.status !== "awaiting_approval") throw new Error(`This prep isn't waiting for its plan to be checked (it's ${job.status.replace("_", " ")})`);
    const previousPlan = await this.readJsonFile<LessonPlan>(job, planFileName);
    const approvedPlan = await this.normalizeApprovedPlan(job, plan, previousPlan);
    // The plan first, then the status: a quit in between leaves it awaiting
    // approval (asked again), never approved with the old plan.
    await this.changeJob(jobId, async (changingJob) => {
      if (changingJob.status !== "awaiting_approval") return false;
      await writeJsonFileAtomically(path.join(await this.lessonFolderPath(changingJob), planFileName), approvedPlan);
      await this.renameLessonFolderForTitle(changingJob, approvedPlan.title);
      changingJob.status = "queued";
      changingJob.unitsTotal = approvedPlan.units.length;
      changingJob.unitsDone = 0;
      changingJob.currentActivity = this.runningJob ? "Plan approved, waiting for another prep to finish" : "Plan approved";
      return true;
    });
    await this.saveQueueFile();
    console.error(`[prep] plan approved for ${jobId.slice(0, 8)}: ${approvedPlan.units.length} units`);
    this.scheduleQueue();
    return { ...this.requireJob(jobId) };
  }

  async cancel(jobId: string): Promise<PrepJob> {
    await this.ensureLoaded();
    const job = this.requireJob(jobId);
    if (finishedStatuses.has(job.status)) return { ...job };
    await this.changeJob(jobId, (changingJob) => {
      if (finishedStatuses.has(changingJob.status)) return false;
      changingJob.status = "cancelled";
      changingJob.currentActivity = "Cancelled";
      return true;
    });
    // After the status: the running stage sees the abort and stops without writing anything more.
    if (this.runningJob?.jobId === jobId) this.runningJob.abortController.abort(new Error("Prep cancelled"));
    console.error(`[prep] cancelled ${jobId.slice(0, 8)}`);
    return { ...this.requireJob(jobId) };
  }

  /** Running first, then queued (in run order), then waiting for approval, then finished (newest first). */
  async listJobs(): Promise<PrepJob[]> {
    await this.ensureLoaded();
    const rank = (job: PrepJob) =>
      job.status === "planning" || job.status === "preparing" ? 0 : job.status === "queued" ? 1 : job.status === "awaiting_approval" ? 2 : 3;
    return this.queueOrder
      .map((jobId) => this.jobsById.get(jobId))
      .filter((job): job is PrepJob => job !== undefined)
      .map((job, queuePosition) => ({ job, queuePosition }))
      .sort((first, second) => {
        const rankDifference = rank(first.job) - rank(second.job);
        if (rankDifference !== 0) return rankDifference;
        if (rank(first.job) === 3) return second.job.updatedAt.localeCompare(first.job.updatedAt);
        return first.queuePosition - second.queuePosition;
      })
      .map(({ job }) => ({ ...job }));
  }

  /** Every lesson folder in the project, prepared or not, in folder (number) order. */
  async listLessons(projectId: string): Promise<LessonSummary[]> {
    await this.ensureLoaded();
    const lessonsDirectory = await this.projectStore.lessonsDirectory(projectId);
    const lessonFolderNames = (await fs.readdir(lessonsDirectory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
    const summaries: LessonSummary[] = [];
    for (const lessonFolderName of lessonFolderNames) {
      const lessonFolderPath = path.join(lessonsDirectory, lessonFolderName);
      const { lesson, plan, job } = await this.readLessonFolder(lessonFolderPath);
      const lessonId = lesson?.lessonId ?? job?.lessonId;
      if (!lessonId) continue;
      this.rememberLessonFolder(projectId, lessonId, lessonFolderName);
      const isPrepared = lesson !== null && lesson.preparedAt !== null;
      summaries.push({
        lessonId,
        projectId,
        folderName: lessonFolderName,
        title: lesson?.title ?? plan?.title ?? lessonFolderName.replace(/^\d+ /, ""),
        taskType: lesson?.taskType ?? job?.taskType ?? "explain",
        unitCount: isPrepared ? lesson.units.length : (plan?.units.length ?? lesson?.units.length ?? 0),
        status: job?.status ?? (isPrepared ? "ready" : "failed"),
        createdAt: lesson?.createdAt ?? job?.createdAt ?? (await fs.stat(lessonFolderPath)).birthtime.toISOString(),
      });
    }
    return summaries;
  }

  async getLesson(projectId: string, lessonId: string): Promise<{ lesson: Lesson | null; plan: LessonPlan | null; job: PrepJob | null }> {
    await this.ensureLoaded();
    const lessonFolderPath = await this.findLessonFolderPath(projectId, lessonId);
    if (!lessonFolderPath) return { lesson: null, plan: null, job: null };
    return this.readLessonFolder(lessonFolderPath);
  }

  async readConceptSheet(projectId: string, lessonId: string): Promise<string | null> {
    await this.ensureLoaded();
    const lessonFolderPath = await this.findLessonFolderPath(projectId, lessonId);
    if (!lessonFolderPath) return null;
    return readTextFileIfPresent(path.join(lessonFolderPath, conceptSheetFileName));
  }

  /** Resolves when no prep is running or waiting to run (tests, harness). */
  async whenIdle(): Promise<void> {
    await this.ensureLoaded();
    while (this.queueLoop) await this.queueLoop;
    await Promise.all([...this.pendingChangeByJobId.values()].map((pendingChange) => pendingChange.catch(() => {})));
    await this.queueFileWrite.catch(() => {});
  }

  // MARK: The queue

  private ensureLoaded(): Promise<void> {
    this.loadPromise ??= this.loadQueue();
    return this.loadPromise;
  }

  private async loadQueue(): Promise<void> {
    let queueFile: PrepQueueFile;
    try {
      queueFile = JSON.parse(await fs.readFile(this.queueFilePath, "utf8")) as PrepQueueFile;
    } catch (error) {
      if (!isFileNotFoundError(error)) console.error(`[prep] couldn't read the queue (${String(error)}); starting with an empty one`);
      return;
    }
    for (const entry of queueFile.jobs ?? []) {
      try {
        const job = await this.findJobFile(entry);
        if (!job) {
          console.error(`[prep] dropped ${entry.jobId.slice(0, 8)} from the queue: its lesson folder is gone`);
          continue;
        }
        this.jobsById.set(job.jobId, job);
        this.queueOrder.push(job.jobId);
        this.rememberLessonFolder(job.projectId, job.lessonId, job.lessonFolderName);
      } catch (error) {
        console.error(`[prep] dropped ${entry.jobId?.slice(0, 8)} from the queue: ${String(error)}`);
      }
    }
    const resumableCount = [...this.jobsById.values()].filter((job) => runnableStatuses.has(job.status)).length;
    if (resumableCount > 0) console.error(`[prep] ${resumableCount} prep${resumableCount === 1 ? "" : "s"} to resume`);
    await this.saveQueueFile();
  }

  /** The job's prep.json, where the queue says, or found by scanning the project's lessons (a folder renamed by hand). */
  private async findJobFile(entry: PrepQueueFile["jobs"][number]): Promise<PrepJob | null> {
    try {
      const lessonFolderPath = await this.projectStore.lessonFolderPath(entry.projectId, entry.lessonFolderName);
      const job = await readJsonFileIfPresent<PrepJob>(path.join(lessonFolderPath, prepJobFileName));
      if (job?.jobId === entry.jobId) return job;
    } catch (error) {
      if (/No project/i.test(String(error))) return null;
      throw error;
    }
    const lessonsDirectory = await this.projectStore.lessonsDirectory(entry.projectId);
    for (const folderEntry of await fs.readdir(lessonsDirectory, { withFileTypes: true })) {
      if (!folderEntry.isDirectory()) continue;
      const job = await readJsonFileIfPresent<PrepJob>(path.join(lessonsDirectory, folderEntry.name, prepJobFileName));
      if (job?.jobId === entry.jobId) return { ...job, lessonFolderName: folderEntry.name };
    }
    return null;
  }

  private saveQueueFile(): Promise<void> {
    const write = this.queueFileWrite
      .catch(() => {})
      .then(async () => {
        // Keep every unfinished job, and the newest finished ones for the job list.
        const finishedJobIds = this.queueOrder
          .filter((jobId) => finishedStatuses.has(this.jobsById.get(jobId)?.status ?? "failed"))
          .sort((first, second) => (this.jobsById.get(second)?.updatedAt ?? "").localeCompare(this.jobsById.get(first)?.updatedAt ?? ""));
        const droppedJobIds = new Set(finishedJobIds.slice(finishedJobsKeptInQueue));
        for (const jobId of droppedJobIds) this.jobsById.delete(jobId);
        this.queueOrder = this.queueOrder.filter((jobId) => this.jobsById.has(jobId) && !droppedJobIds.has(jobId));
        const queueFile: PrepQueueFile = {
          formatVersion: 1,
          jobs: this.queueOrder.map((jobId) => {
            const job = this.jobsById.get(jobId)!;
            return { jobId, projectId: job.projectId, lessonFolderName: job.lessonFolderName };
          }),
        };
        await fs.mkdir(path.dirname(this.queueFilePath), { recursive: true });
        await writeJsonFileAtomically(this.queueFilePath, queueFile);
      });
    this.queueFileWrite = write;
    return write;
  }

  private nextRunnableJob(): PrepJob | null {
    for (const jobId of this.queueOrder) {
      const job = this.jobsById.get(jobId);
      if (job && runnableStatuses.has(job.status)) return job;
    }
    return null;
  }

  /** Runs queued jobs one after another until none is left. */
  private scheduleQueue(): void {
    if (this.queueLoop) return;
    const queueLoop = (async () => {
      await this.ensureLoaded();
      for (let nextJob = this.nextRunnableJob(); nextJob; nextJob = this.nextRunnableJob()) {
        await this.runJob(nextJob.jobId);
      }
    })()
      .catch((error) => console.error(`[prep] the queue stopped: ${String(error)}`))
      .finally(() => {
        if (this.queueLoop === queueLoop) this.queueLoop = null;
        // A job queued just as the loop ran out.
        if (this.nextRunnableJob()) this.scheduleQueue();
      });
    this.queueLoop = queueLoop;
  }

  private async runJob(jobId: string): Promise<void> {
    const abortController = new AbortController();
    this.runningJob = { jobId, abortController };
    const startedAtMilliseconds = Date.now();
    try {
      await this.runRemainingStages(jobId, abortController.signal);
      const job = this.requireJob(jobId);
      console.error(`[prep] ${jobId.slice(0, 8)} is ${job.status.replace("_", " ")} after ${Math.round((Date.now() - startedAtMilliseconds) / 1000)} s`);
    } catch (error) {
      if (abortController.signal.aborted || error instanceof PrepCancelledError) {
        console.error(`[prep] ${jobId.slice(0, 8)} stopped: cancelled`);
        return;
      }
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[prep] ${jobId.slice(0, 8)} failed: ${errorMessage}`);
      await this.changeJob(jobId, (job) => {
        if (finishedStatuses.has(job.status)) return false;
        job.status = "failed";
        job.errorMessage = errorMessage.slice(0, 1000);
        job.currentActivity = "Failed";
        return true;
      }).catch((writeError) => console.error(`[prep] couldn't save ${jobId.slice(0, 8)}'s failure: ${String(writeError)}`));
      await this.saveQueueFile().catch(() => {});
    } finally {
      this.runningJob = null;
    }
  }

  // MARK: Stages

  private async runRemainingStages(jobId: string, abortSignal: AbortSignal): Promise<void> {
    const startingJob = this.requireJob(jobId);
    const lessonFolderPath = await this.lessonFolderPath(startingJob);

    // 1. The plan.
    let plan = await readJsonFileIfPresent<LessonPlan>(path.join(lessonFolderPath, planFileName));
    if (!plan) {
      await this.updateRunningJob(jobId, abortSignal, (job) => {
        job.status = "planning";
        job.currentActivity = "Planning";
        job.unitsDone = 0;
        job.unitsTotal = 0;
      });
      await this.waitForMaterialsToFinishIndexing(jobId, abortSignal);
      const { context, materialsInScope } = await this.loadPromptContext(this.requireJob(jobId));
      plan = await this.runValidatedStage({
        stageLabel: "The plan",
        prompt: buildPlanningPrompt(context),
        schema: lessonPlanDraftSchema,
        projectId: startingJob.projectId,
        abortSignal,
        assemble: (draft) => this.assemblePlan(this.requireJob(jobId), draft, materialsInScope),
      });
      const plannedPlan = plan;
      await this.updateRunningJob(jobId, abortSignal, async (job) => {
        await writeJsonFileAtomically(path.join(await this.lessonFolderPath(job), planFileName), plannedPlan);
        await this.renameLessonFolderForTitle(job, plannedPlan.title);
        job.unitsTotal = plannedPlan.units.length;
        if (job.verifyPlan) {
          job.status = "awaiting_approval";
          job.currentActivity = "Waiting for you to check the plan";
        }
      });
      await this.saveQueueFile();
      if (this.requireJob(jobId).status === "awaiting_approval") return;
    } else if (startingJob.verifyPlan && (startingJob.status === "planning" || startingJob.status === "awaiting_approval")) {
      // Planned, but the quit came before the user saw it.
      await this.updateRunningJob(jobId, abortSignal, (job) => {
        job.status = "awaiting_approval";
        job.currentActivity = "Waiting for you to check the plan";
        job.unitsTotal = plan!.units.length;
      });
      return;
    }
    const approvedPlan = plan;

    // 2. The concept sheet.
    let lesson = await this.readOrStartLesson(this.requireJob(jobId), approvedPlan);
    await this.updateRunningJob(jobId, abortSignal, (job) => {
      job.status = "preparing";
      job.unitsTotal = approvedPlan.units.length;
      job.unitsDone = lesson.units.length;
      job.errorMessage = null;
    });
    const { context, materialsInScope } = await this.loadPromptContext(this.requireJob(jobId));
    let conceptSheetMarkdown = await readTextFileIfPresent(path.join(await this.lessonFolderPath(this.requireJob(jobId)), conceptSheetFileName));
    if (conceptSheetMarkdown === null) {
      await this.updateRunningJob(jobId, abortSignal, (job) => {
        job.currentActivity = "Concept sheet";
      });
      const writtenSheet = await this.runValidatedStage({
        stageLabel: "The concept sheet",
        prompt: buildConceptSheetPrompt(context, approvedPlan),
        schema: conceptSheetSchema,
        projectId: startingJob.projectId,
        abortSignal,
        assemble: (draft) => this.assembleConceptSheet(this.requireJob(jobId), approvedPlan, draft, materialsInScope),
      });
      await this.updateRunningJob(jobId, abortSignal, async (job) => {
        await writeTextFileAtomically(path.join(await this.lessonFolderPath(job), conceptSheetFileName), writtenSheet);
      });
      conceptSheetMarkdown = writtenSheet;
    }

    // 3. Each unit, in plan order; the ones already in lesson.json are done.
    for (const [unitIndex, planUnit] of approvedPlan.units.entries()) {
      if (lesson.units.some((unit) => unit.unitId === planUnit.unitId)) continue;
      await this.updateRunningJob(jobId, abortSignal, (job) => {
        job.currentActivity = `Unit ${unitIndex + 1} of ${approvedPlan.units.length}: ${planUnit.title}`;
      });
      const preparedUnits = approvedPlan.units
        .slice(0, unitIndex)
        .map((earlierPlanUnit) => lesson.units.find((unit) => unit.unitId === earlierPlanUnit.unitId))
        .filter((unit): unit is LessonUnit => unit !== undefined);
      const unit = await this.prepareUnit({
        job: this.requireJob(jobId),
        context,
        plan: approvedPlan,
        unitIndex,
        conceptSheetMarkdown,
        preparedUnits,
        materialsInScope,
        abortSignal,
      });
      const lessonWithUnit: Lesson = { ...lesson, units: orderUnitsByPlan([...lesson.units, unit], approvedPlan) };
      await this.updateRunningJob(jobId, abortSignal, async (job) => {
        await writeJsonFileAtomically(path.join(await this.lessonFolderPath(job), lessonFileName), { ...lessonWithUnit, folderName: job.lessonFolderName });
        job.unitsDone = lessonWithUnit.units.length;
      });
      lesson = lessonWithUnit;
    }

    // 4. Ready.
    await this.updateRunningJob(jobId, abortSignal, async (job) => {
      const preparedLesson: Lesson = { ...lesson, folderName: job.lessonFolderName, units: orderUnitsByPlan(lesson.units, approvedPlan), preparedAt: new Date().toISOString() };
      await writeJsonFileAtomically(path.join(await this.lessonFolderPath(job), lessonFileName), preparedLesson);
      job.status = "ready";
      job.unitsDone = preparedLesson.units.length;
      job.unitsTotal = approvedPlan.units.length;
      job.currentActivity = "Ready";
    });
    await this.saveQueueFile();
  }

  private prepareUnit(params: {
    job: PrepJob;
    context: PrepPromptContext;
    plan: LessonPlan;
    unitIndex: number;
    conceptSheetMarkdown: string;
    preparedUnits: LessonUnit[];
    materialsInScope: StoredMaterial[];
    abortSignal: AbortSignal;
  }): Promise<LessonUnit> {
    const { job, plan, unitIndex, materialsInScope, abortSignal } = params;
    const planUnit = plan.units[unitIndex];
    const prompt = buildUnitPrompt({
      context: params.context,
      plan,
      unitIndex,
      conceptSheetMarkdown: params.conceptSheetMarkdown,
      preparedUnits: params.preparedUnits,
    });
    const stageLabel = `Unit ${unitIndex + 1} (${planUnit.title})`;
    const baseStage = { stageLabel, prompt, projectId: job.projectId, abortSignal };
    const withSources = async <Unit extends LessonUnit>(
      sourceDrafts: SourceDraft[],
      makeUnit: (sources: LessonSourceReference[]) => Unit,
    ): Promise<{ value: Unit } | { problems: string[] }> => {
      const { sources, problems } = await this.resolveSources(job.projectId, sourceDrafts, materialsInScope);
      const unit = makeUnit(sources);
      const allProblems = [...problems, ...validateLessonUnit(unit)];
      return allProblems.length > 0 ? { problems: allProblems } : { value: unit };
    };
    const unitBase = { unitId: planUnit.unitId, title: planUnit.title };

    switch (planUnit.type) {
      case "concept": {
        const earlierBoardTitles = params.preparedUnits
          .map((unit) => (unit.type === "concept" ? conceptBoardTitle(unit.narration) : null))
          .filter((title): title is string => title !== null);
        return this.runValidatedStage({
          ...baseStage,
          schema: conceptUnitSchema,
          assemble: async (draft) => {
            const assembled = await withSources<ConceptUnit>(draft.sources, (sources) => ({ ...unitBase, type: "concept", sources, narration: draft.narration.trim() }));
            const boardTitle = conceptBoardTitle(draft.narration);
            const isRepeatedTitle = boardTitle !== null && earlierBoardTitles.some((title) => title.toLowerCase() === boardTitle.toLowerCase());
            if (!isRepeatedTitle) return assembled;
            const titleProblem = `The board's title "${boardTitle}" is already used by an earlier unit (${earlierBoardTitles.map((title) => `"${title}"`).join(", ")}); give this unit's board its own title.`;
            return { problems: [...("problems" in assembled ? assembled.problems : []), titleProblem] };
          },
        });
      }
      case "walkthrough":
        return this.runValidatedStage({
          ...baseStage,
          schema: walkthroughUnitSchema,
          assemble: (draft) =>
            withSources<WalkthroughUnit>(draft.sources, (sources) => ({
              ...unitBase,
              type: "walkthrough",
              sources,
              appName: draft.appName.trim(),
              narration: draft.narration.trim(),
              steps: draft.steps.map((step) => ({ text: step.text.trim(), target: step.target?.trim() || null })),
            })),
        });
      case "check":
        return this.runValidatedStage({
          ...baseStage,
          schema: checkUnitSchema,
          assemble: (draft) =>
            withSources<CheckUnit>(draft.sources, (sources) => ({
              ...unitBase,
              type: "check",
              sources,
              questions: draft.questions.map((question, questionIndex) => ({ questionId: `q${questionIndex + 1}`, ...question })),
            })),
        });
      case "video":
        throw new Error("Video scenes come in Phase 7; this plan has one");
    }
  }

  /**
   * One stage: ask, check the answer, and when it has problems, ask once
   * more with the problems listed. `assemble` turns a well-shaped answer
   * into the stage's result, or the problems that still need fixing.
   */
  private async runValidatedStage<Draft, Result>(params: {
    stageLabel: string;
    prompt: string;
    schema: z.ZodType<Draft>;
    projectId: string;
    abortSignal: AbortSignal;
    assemble: (draft: Draft) => Promise<{ value: Result } | { problems: string[] }>;
  }): Promise<Result> {
    const outputSchema = jsonSchemaFor(params.schema);
    let prompt = params.prompt;
    for (let attempt = 1; ; attempt += 1) {
      const rawAnswer = await this.queryStage({ prompt, systemPrompt: prepSystemPrompt, outputSchema, projectId: params.projectId, abortSignal: params.abortSignal });
      params.abortSignal.throwIfAborted();
      const shapeCheck = params.schema.safeParse(rawAnswer);
      const assembled = shapeCheck.success ? await params.assemble(shapeCheck.data) : { problems: describeSchemaIssues(shapeCheck.error) };
      if ("value" in assembled) {
        if (attempt > 1) console.error(`[prep] ${params.stageLabel}: the repair worked`);
        return assembled.value;
      }
      console.error(`[prep] ${params.stageLabel}: answer ${attempt} had ${assembled.problems.length} problem(s): ${assembled.problems.slice(0, 5).join(" | ")}`);
      if (attempt >= 2) {
        throw new PrepStageInvalidError(`${params.stageLabel} still had problems after a second try: ${assembled.problems.slice(0, 3).join(" ")}`);
      }
      prompt = buildRepairPrompt(params.prompt, rawAnswer, assembled.problems);
    }
  }

  /** A failure that isn't about the answer (network, rate limit, a crashed process) gets one more try after a pause. */
  private async queryStage(request: Parameters<PrepStageQuery>[0]): Promise<unknown> {
    try {
      return await this.runStageQuery(request);
    } catch (error) {
      if (request.abortSignal.aborted) throw error;
      console.error(`[prep] a stage failed (${String(error)}); trying again in ${PrepRunner.transientFailureRetryDelayMilliseconds / 1000} s`);
      await sleep(PrepRunner.transientFailureRetryDelayMilliseconds, request.abortSignal);
      return this.runStageQuery(request);
    }
  }

  private async assemblePlan(job: PrepJob, draft: LessonPlanDraft, materialsInScope: StoredMaterial[]): Promise<{ value: LessonPlan } | { problems: string[] }> {
    const problems: string[] = [];
    const units: LessonPlanUnit[] = [];
    for (const [unitIndex, draftUnit] of draft.units.entries()) {
      const { sources, problems: sourceProblems } = await this.resolveSources(job.projectId, draftUnit.sources, materialsInScope);
      problems.push(...sourceProblems.map((problem) => `Unit ${unitIndex + 1} (${draftUnit.title}): ${problem}`));
      if (/\[\[|\]\]|\||\n/.test(draftUnit.title)) problems.push(`Unit ${unitIndex + 1}'s title can't contain "[[", "]]", "|" or a line break.`);
      units.push({
        unitId: `u${unitIndex + 1}`,
        type: draftUnit.type,
        title: draftUnit.title.trim(),
        focus: draftUnit.focus.trim(),
        sources,
        estimatedMinutes: draftUnit.estimatedMinutes,
      });
    }
    if (job.taskType === "explain" && !units.some((unit) => unit.type === "concept")) problems.push("An Explain lesson needs at least one concept unit.");
    if (job.taskType === "work" && !units.some((unit) => unit.type === "walkthrough")) problems.push("A Work lesson needs at least one walkthrough unit (they're doing something in an app).");
    if (problems.length > 0) return { problems };
    return { value: { title: draft.title.trim(), summary: draft.summary.trim(), units } };
  }

  private async assembleConceptSheet(
    job: PrepJob,
    plan: LessonPlan,
    draft: ConceptSheetDraft,
    materialsInScope: StoredMaterial[],
  ): Promise<{ value: string } | { problems: string[] }> {
    const sheetText = JSON.stringify(draft);
    const { problems } = await this.resolveSources(job.projectId, findCitationLinks(sheetText), materialsInScope);
    if (problems.length > 0) return { problems: problems.map((problem) => `A citation in the sheet: ${problem}`) };
    return { value: renderConceptSheetMarkdown(plan, draft) };
  }

  /**
   * Opus cites { materialId, pageNumber }; the index supplies the title and
   * the page's label, and refuses pages that don't exist or materials this
   * prep may not use.
   */
  private async resolveSources(
    projectId: string,
    sourceDrafts: SourceDraft[],
    materialsInScope: StoredMaterial[],
  ): Promise<{ sources: LessonSourceReference[]; problems: string[] }> {
    const materialsById = new Map(materialsInScope.map((material) => [material.materialId, material]));
    const sources: LessonSourceReference[] = [];
    const problems: string[] = [];
    const seenPages = new Set<string>();
    for (const sourceDraft of sourceDrafts) {
      const pageKey = `${sourceDraft.materialId}#${sourceDraft.pageNumber}`;
      if (seenPages.has(pageKey)) continue;
      seenPages.add(pageKey);
      const material = materialsById.get(sourceDraft.materialId);
      if (!material || material.status !== "indexed") {
        const available = materialsInScope.filter((candidate) => candidate.status === "indexed").map((candidate) => candidate.materialId);
        problems.push(
          `${sourceDraft.materialId} isn't one of the materials for this prep (${available.length > 0 ? `they are ${available.join(", ")}` : "there are none, so sources must be empty"}).`,
        );
        continue;
      }
      if (sourceDraft.pageNumber > material.pageCount) {
        problems.push(`${material.materialId} (${material.title}) has ${material.pageCount} page${material.pageCount === 1 ? "" : "s"}; there's no page ${sourceDraft.pageNumber}.`);
        continue;
      }
      const { page } = await this.materialIndex.getMaterialPage(projectId, material.materialId, sourceDraft.pageNumber);
      if (!page) {
        problems.push(`${material.materialId} (${material.title}) has no page ${sourceDraft.pageNumber}.`);
        continue;
      }
      sources.push({ materialId: material.materialId, title: material.title, pageNumber: sourceDraft.pageNumber, pageLabel: page.label });
    }
    return { sources, problems };
  }

  /** The user's edited plan, made safe to prepare: known types, unique IDs (new units get the next number), real sources. */
  private async normalizeApprovedPlan(job: PrepJob, plan: LessonPlan, previousPlan: LessonPlan | null): Promise<LessonPlan> {
    const shapeCheck = lessonPlanSchema.safeParse(plan);
    if (!shapeCheck.success) throw new Error(`The plan isn't valid: ${describeSchemaIssues(shapeCheck.error).join("; ")}`);
    const editedPlan = shapeCheck.data;
    if (editedPlan.units.length === 0) throw new Error("The plan needs at least one unit");
    if (editedPlan.units.length > approvedPlanUnitsMaximum) throw new Error(`A lesson has at most ${approvedPlanUnitsMaximum} units`);
    if (editedPlan.units.some((unit) => unit.type === "video")) throw new Error("Video units come in Phase 7; remove it from the plan");

    const unitNumber = (unitId: string) => Number(/^u(\d+)$/.exec(unitId)?.[1] ?? 0);
    let nextUnitNumber = Math.max(0, ...[...(previousPlan?.units ?? []), ...editedPlan.units].map((unit) => unitNumber(unit.unitId))) + 1;
    const usedUnitIds = new Set<string>();
    const materialsInScope = await this.loadMaterialsInScope(job);
    const units: LessonPlanUnit[] = [];
    for (const unit of editedPlan.units) {
      let unitId = unit.unitId;
      if (unitNumber(unitId) === 0 || usedUnitIds.has(unitId)) unitId = `u${nextUnitNumber++}`;
      usedUnitIds.add(unitId);
      const { sources, problems } = await this.resolveSources(job.projectId, unit.sources, materialsInScope);
      if (problems.length > 0) console.error(`[prep] approved plan, ${unit.title}: dropped sources: ${problems.join(" ")}`);
      units.push({
        unitId,
        type: unit.type,
        title: unit.title.trim().replace(/\[\[|\]\]|\||\n/g, " ").replace(/\s+/g, " "),
        focus: unit.focus.trim(),
        sources,
        estimatedMinutes: Number.isFinite(unit.estimatedMinutes) && unit.estimatedMinutes > 0 ? Math.min(60, Math.round(unit.estimatedMinutes)) : 3,
      });
    }
    return { title: editedPlan.title.trim() || previousPlan?.title || "Lesson", summary: editedPlan.summary.trim(), units };
  }

  /** Waits (bounded) for the prep's materials to finish indexing, so planning sees them all. */
  private async waitForMaterialsToFinishIndexing(jobId: string, abortSignal: AbortSignal): Promise<void> {
    const job = this.requireJob(jobId);
    const materials = await this.materialIndex.listMaterials(job.projectId);
    const isStillIndexing = materials.some((material) => material.status === "indexing" && (job.materialIds === null || job.materialIds.includes(material.materialId)));
    if (!isStillIndexing) return;
    await this.updateRunningJob(jobId, abortSignal, (changingJob) => {
      changingJob.currentActivity = "Waiting for the materials to finish indexing";
    });
    // Its own controller, so the bounding timer is cleared once indexing finishes.
    const waitController = new AbortController();
    const stopWaiting = () => waitController.abort();
    abortSignal.addEventListener("abort", stopWaiting, { once: true });
    try {
      await Promise.race([this.materialIndex.whenIdle(), sleep(PrepRunner.materialIndexingWaitMilliseconds, waitController.signal)]).catch(() => {});
    } finally {
      waitController.abort();
      abortSignal.removeEventListener("abort", stopWaiting);
    }
    abortSignal.throwIfAborted();
    await this.updateRunningJob(jobId, abortSignal, (changingJob) => {
      changingJob.currentActivity = "Planning";
    });
  }

  /** The materials this prep may use: all of the project's, or the ones it was given. */
  private async loadMaterialsInScope(job: PrepJob): Promise<StoredMaterial[]> {
    const allMaterials = await this.materialIndex.listMaterials(job.projectId);
    return job.materialIds === null ? allMaterials : allMaterials.filter((material) => job.materialIds!.includes(material.materialId));
  }

  private async loadPromptContext(job: PrepJob): Promise<{ context: PrepPromptContext; materialsInScope: StoredMaterial[] }> {
    const project = await this.projectStore.getProject(job.projectId);
    const materialsInScope = await this.loadMaterialsInScope(job);
    const indexedMaterials = materialsInScope.filter((material) => material.status === "indexed");
    return {
      context: {
        projectName: project.name,
        projectInstructions: await this.projectStore.readInstructions(job.projectId),
        taskType: job.taskType,
        request: job.request,
        focus: job.focus,
        materialsDescription: indexedMaterials.length > 0 ? describeMaterialsForPrompt(indexedMaterials) : "",
        isLimitedToSomeMaterials: job.materialIds !== null,
        learnerNotes: await this.projectStore.readLearnerNotes(job.projectId, learnerNotesInPrompts),
      },
      materialsInScope,
    };
  }

  private async readOrStartLesson(job: PrepJob, plan: LessonPlan): Promise<Lesson> {
    const savedLesson = await this.readJsonFile<Lesson>(job, lessonFileName);
    const planUnitIds = new Set(plan.units.map((unit) => unit.unitId));
    if (savedLesson && lessonSchema.safeParse(savedLesson).success) {
      return { ...savedLesson, title: plan.title, summary: plan.summary, units: orderUnitsByPlan(savedLesson.units.filter((unit) => planUnitIds.has(unit.unitId)), plan) };
    }
    if (savedLesson) console.error(`[prep] ${job.lessonFolderName}/lesson.json is unreadable; preparing its units again`);
    return {
      formatVersion: 1,
      lessonId: job.lessonId,
      projectId: job.projectId,
      folderName: job.lessonFolderName,
      title: plan.title,
      taskType: job.taskType,
      request: job.request,
      focus: job.focus,
      summary: plan.summary,
      createdAt: job.createdAt,
      preparedAt: null,
      units: [],
    };
  }

  // MARK: Job state

  private requireJob(jobId: string): PrepJob {
    const job = this.jobsById.get(jobId);
    if (!job) throw new Error(`No prep job ${jobId}`);
    return job;
  }

  /**
   * Changes a job and saves it (prep.json) and tells the app, one change at a
   * time per job. The change applies in memory even if the save fails, so the
   * queue never runs a job it already gave up on. Returning false: no change.
   */
  private changeJob(jobId: string, applyChange: (job: PrepJob) => boolean | void | Promise<boolean | void>): Promise<void> {
    const previousChange = this.pendingChangeByJobId.get(jobId) ?? Promise.resolve();
    const thisChange = previousChange
      .catch(() => {})
      .then(async () => {
        const job = this.requireJob(jobId);
        if ((await applyChange(job)) === false) return;
        job.updatedAt = new Date().toISOString();
        await writeJsonFileAtomically(await this.jobFilePath(job), job);
        this.emitJobUpdated(job);
      });
    this.pendingChangeByJobId.set(jobId, thisChange);
    thisChange
      .catch(() => {})
      .finally(() => {
        if (this.pendingChangeByJobId.get(jobId) === thisChange) this.pendingChangeByJobId.delete(jobId);
      });
    return thisChange;
  }

  /**
   * A change from the running stage: skipped, and the stage stopped, once
   * the job was cancelled (cancel sets the status before it aborts, so the
   * status is the check that can't be raced).
   */
  private async updateRunningJob(jobId: string, abortSignal: AbortSignal, applyChange: (job: PrepJob) => void | Promise<void>): Promise<void> {
    abortSignal.throwIfAborted();
    await this.changeJob(jobId, async (job) => {
      if (job.status === "cancelled" || abortSignal.aborted) return false;
      await applyChange(job);
      return true;
    });
    abortSignal.throwIfAborted();
    if (this.requireJob(jobId).status === "cancelled") throw new PrepCancelledError("Prep cancelled");
  }

  private emitJobUpdated(job: PrepJob): void {
    try {
      this.emitJobUpdatedCallback({ ...job });
    } catch (error) {
      console.error(`[prep] prep_updated failed: ${String(error)}`);
    }
  }

  // MARK: Lesson folders

  private async lessonFolderPath(job: PrepJob): Promise<string> {
    return this.projectStore.lessonFolderPath(job.projectId, job.lessonFolderName);
  }

  private async jobFilePath(job: PrepJob): Promise<string> {
    return path.join(await this.lessonFolderPath(job), prepJobFileName);
  }

  private async readJsonFile<Value>(job: PrepJob, fileName: string): Promise<Value | null> {
    return readJsonFileIfPresent<Value>(path.join(await this.lessonFolderPath(job), fileName));
  }

  /**
   * The folder starts with a title guessed from the request ("003 TCP
   * congestion control" from "teach me TCP congestion control"); once the
   * plan has a real title, the folder takes it, keeping its number. Called
   * inside the job's change, so no other write lands in the old folder.
   */
  private async renameLessonFolderForTitle(job: PrepJob, title: string): Promise<void> {
    const lessonNumber = /^(\d+) /.exec(job.lessonFolderName)?.[1];
    const titleForFolder = makeSafeLessonFolderTitle(title);
    if (!lessonNumber || !titleForFolder) return;
    const renamedFolderName = `${lessonNumber} ${titleForFolder}`;
    if (renamedFolderName === job.lessonFolderName) return;
    const currentFolderPath = await this.lessonFolderPath(job);
    const renamedFolderPath = await this.projectStore.lessonFolderPath(job.projectId, renamedFolderName);
    try {
      await fs.access(renamedFolderPath);
      return; // made by hand meanwhile: keep the folder we have
    } catch {
      // free
    }
    try {
      await fs.rename(currentFolderPath, renamedFolderPath);
    } catch (error) {
      console.error(`[prep] kept ${job.lessonFolderName} (couldn't rename it to ${renamedFolderName}: ${String(error)})`);
      return;
    }
    job.lessonFolderName = renamedFolderName;
    this.rememberLessonFolder(job.projectId, job.lessonId, renamedFolderName);
  }

  private rememberLessonFolder(projectId: string, lessonId: string, lessonFolderName: string): void {
    this.lessonFolderNameByLessonKey.set(`${projectId}#${lessonId}`, lessonFolderName);
  }

  private async findLessonFolderPath(projectId: string, lessonId: string): Promise<string | null> {
    const lessonKey = `${projectId}#${lessonId}`;
    // A running job knows its folder (it may have just been renamed).
    for (const job of this.jobsById.values()) {
      if (job.projectId === projectId && job.lessonId === lessonId) return this.lessonFolderPath(job);
    }
    const rememberedFolderName = this.lessonFolderNameByLessonKey.get(lessonKey);
    if (rememberedFolderName) {
      const rememberedFolderPath = await this.projectStore.lessonFolderPath(projectId, rememberedFolderName);
      const { lesson, job } = await this.readLessonFolder(rememberedFolderPath);
      if ((lesson?.lessonId ?? job?.lessonId) === lessonId) return rememberedFolderPath;
      this.lessonFolderNameByLessonKey.delete(lessonKey);
    }
    // Renamed or new since: look at every lesson folder (listLessons remembers each one it finds).
    await this.listLessons(projectId);
    const foundFolderName = this.lessonFolderNameByLessonKey.get(lessonKey);
    return foundFolderName ? this.projectStore.lessonFolderPath(projectId, foundFolderName) : null;
  }

  private async readLessonFolder(lessonFolderPath: string): Promise<{ lesson: Lesson | null; plan: LessonPlan | null; job: PrepJob | null }> {
    const [lesson, plan, savedJob] = await Promise.all([
      readJsonFileIfPresent<Lesson>(path.join(lessonFolderPath, lessonFileName)),
      readJsonFileIfPresent<LessonPlan>(path.join(lessonFolderPath, planFileName)),
      readJsonFileIfPresent<PrepJob>(path.join(lessonFolderPath, prepJobFileName)),
    ]);
    // The job in memory is newer than its file while a change is being saved.
    const job = savedJob ? (this.jobsById.get(savedJob.jobId) ?? savedJob) : null;
    return { lesson, plan, job: job ? { ...job } : null };
  }
}

// MARK: Helpers

function orderUnitsByPlan(units: LessonUnit[], plan: LessonPlan): LessonUnit[] {
  const unitById = new Map(units.map((unit) => [unit.unitId, unit]));
  return plan.units.map((planUnit) => unitById.get(planUnit.unitId)).filter((unit): unit is LessonUnit => unit !== undefined);
}

export function renderConceptSheetMarkdown(plan: LessonPlan, draft: ConceptSheetDraft): string {
  const sections = [`# ${plan.title}: concept sheet`, plan.summary.trim()];
  const addSection = (heading: string, lines: string[]) => {
    if (lines.length > 0) sections.push(`## ${heading}\n\n${lines.join("\n")}`);
  };
  const oneLine = (text: string) => text.replace(/\s*\n+\s*/g, " ").trim();
  addSection("Key ideas", draft.keyIdeas.map((keyIdea) => `- **${oneLine(keyIdea.idea)}** ${oneLine(keyIdea.explanation)}`));
  addSection("Likely confusions", draft.likelyConfusions.map((confusion) => `- **${oneLine(confusion.confusion)}** ${oneLine(confusion.clarification)}`));
  addSection("Good examples", draft.examples.map((example) => `- ${oneLine(example)}`));
  addSection("Other angles", draft.otherAngles.map((otherAngle) => `- ${oneLine(otherAngle)}`));
  addSection(
    "Key terms",
    draft.keyTerms.map((keyTerm) => `- **${oneLine(keyTerm.term)}**${keyTerm.saidAs ? ` (said "${oneLine(keyTerm.saidAs)}")` : ""}: ${oneLine(keyTerm.meaning)}`),
  );
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

/** A folder title from the request until the plan names the lesson: "teach me TCP congestion control" → "TCP congestion control". */
export function provisionalLessonTitle(request: string, focus: string | null): string {
  const leadIns =
    /^(?:(?:please|can you|could you|i want you to|before \w+,?)\s+)*(?:teach me(?: about| how to)?|explain(?: to me)?(?: how)?|help me(?: to)?(?: understand| with)?|guide me through|walk me through|show me how to|show me|prepare(?: me)?(?: an?)?(?: explanation| lesson| walkthrough)?(?: of| on| about| for)?|how (?:do|to|does)(?: i)?|what (?:is|are))\s+/i;
  const title = request.replace(/\s+/g, " ").trim().replace(leadIns, "").replace(/[?.!]+$/, "").trim();
  const titleWithFocus = focus && title.length + focus.length < 60 ? `${title} (${focus})` : title;
  const shortened = titleWithFocus.length <= 60 ? titleWithFocus : `${titleWithFocus.slice(0, 59).replace(/\s+\S*$/, "")}…`;
  return shortened.length > 0 ? shortened[0].toUpperCase() + shortened.slice(1) : "Lesson";
}

/** The same rules as chat and project folder names: no "/", ":" or control characters, no leading dots. */
function makeSafeLessonFolderTitle(title: string): string {
  return title
    .replace(/[\/:\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .trim();
}

async function readJsonFileIfPresent<Value>(filePath: string): Promise<Value | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as Value;
  } catch (error) {
    if (isFileNotFoundError(error)) return null;
    console.error(`[prep] couldn't read ${filePath}: ${String(error)}`);
    return null;
  }
}

/** Like writeJsonFileAtomically, for the concept sheet: a quit mid-write never leaves half a sheet (which would count as written). */
async function writeTextFileAtomically(filePath: string, text: string): Promise<void> {
  const temporaryFilePath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFilePath, text);
  await fs.rename(temporaryFilePath, filePath);
}

async function readTextFileIfPresent(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isFileNotFoundError(error)) return null;
    throw error;
  }
}

function sleep(milliseconds: number, abortSignal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (abortSignal.aborted) return reject(abortSignal.reason);
    const timer = setTimeout(() => {
      abortSignal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortSignal.reason);
    };
    abortSignal.addEventListener("abort", onAbort, { once: true });
  });
}
