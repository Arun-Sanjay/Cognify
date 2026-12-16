// Everything the learning commands share (docs/learning-protocol.md): the
// learner database, the compiled graph (reloaded when graph.json changes),
// the learner model built on both, and the one local student.
//
// - The store is opened once (learner.sqlite under the bridge's data folder;
//   tests pass a temp path). Startup calls rebuildStaleStudents, as the
//   learner model asks.
// - The graph is read from graph/build/graph.json. A missing file, a
//   skeleton (no routes or no items) and a file that can't be read are all
//   normal states, reported by `graphStatus`; only a ready graph lets
//   students enrol, place or practise. `refreshGraph` checks the file's
//   modification time and size, cheaply, when a learning command arrives;
//   a change builds a new graph and learner model (`generation` counts them,
//   so callers that keep per-graph state, like an open placement, know to
//   drop it). A file that fails to read keeps the graph already loaded.
// - The model uses the placement simulator's tuned propagation
//   (learnerModelParameters(tunedPlacementModelOverrides)).
// - One local student per Mac: the first one enrolled. Their exam date, their
//   answers to set-up questions that pick no route (medium of instruction,
//   academic year, catch-up goals) and the id, for certainty, live in
//   learner-profile.json beside the database, because learner.sqlite's
//   schema has no place for them and migration 1 must not change
//   (learner-core's tests pin schema version 1). Their explanation language
//   and key-term ledger are beside it too (languageProfileStore.ts).

import fs from "node:fs";
import path from "node:path";
import type { CompiledCluster, CompiledFramework, CompiledGraphContent, CompiledItem, CompiledRoute, CompiledSkill } from "../graph/compileGraph.js";
import { graphFormatVersion } from "../graph/compileGraph.js";
import { learnerGraphViewFromKnowledgeGraph, learnerTrackForRouteTrack } from "../learner/graphAdapter.js";
import type { LearnerGraphView } from "../learner/graphView.js";
import { LearnerModel } from "../learner/learnerModel.js";
import { learnerModelParameters, type LearnerModelParameters } from "../learner/learnerParameters.js";
import { LearnerStore, type StudentRecord } from "../learner/learnerStore.js";
import { AktModel } from "../knowledgeTracing/aktModel.js";
import type { LearnerTrack } from "../learner/learnerTypes.js";
import { createPlacementItemBank, placementItemsFromCompiledItems, tunedPlacementModelOverrides, type PlacementItemBank } from "../learner/placement.js";
import { isGradedByCode } from "./itemPresentation.js";
import { eraseLanguageData } from "./languageProfileStore.js";
import {
  LearningCommandError,
  type ExamCountdown,
  type LearningGraphCounts,
  type LearningGraphStatus,
  type LearningTrack,
  type MisconceptionNote,
  type ProfileAnswers,
} from "./learningProtocol.js";

export type LearningRuntimeOptions = {
  databasePath: string;
  graphFilePath: string;
  /** The knowledge tracing model's JSON; without one there are no forecasts. */
  knowledgeTracingModelPath?: string;
  /** Exam date and the local student's id; beside the database by default. */
  profileFilePath?: string;
  now?: () => Date;
  /** Defaults to the tuned placement parameters (decision 4). */
  modelParameters?: LearnerModelParameters;
  /** Where the runtime's notes go (the bridge's stderr). */
  log?: (line: string) => void;
};

export const learnerProfileFileName = "learner-profile.json";

/** The graph's track names to the learner model's (lateral is "diploma-to-engineering" there). */
export function learnerTrackFor(track: LearningTrack): LearnerTrack {
  return learnerTrackForRouteTrack(track);
}

/** And back: the protocol always speaks the graph's names. */
export function protocolTrackFor(track: LearnerTrack): LearningTrack {
  return track === "diploma-to-engineering" ? "lateral" : track;
}

// MARK: - The graph

/** A loaded graph.json with lookups by id, and the learner model's view of it. */
export class LearningGraph {
  readonly contentHash: string;
  readonly learnerView: LearnerGraphView;
  private readonly skillsById: Map<string, CompiledSkill>;
  private readonly clustersById: Map<string, CompiledCluster>;
  private readonly strandsById: Map<string, { id: string; name: string }>;
  private readonly itemsById: Map<string, CompiledItem>;
  private readonly itemsBySkillId = new Map<string, CompiledItem[]>();
  private readonly routesById: Map<string, CompiledRoute>;
  private readonly frameworksById: Map<string, CompiledFramework>;
  private readonly misconceptionsById = new Map<string, MisconceptionNote & { skillId: string }>();
  private placementItemBankCache: PlacementItemBank | null = null;

  constructor(
    readonly content: CompiledGraphContent,
    contentHash: string,
  ) {
    this.contentHash = contentHash;
    this.skillsById = new Map(content.skills.map((skill) => [skill.id, skill]));
    this.clustersById = new Map(content.clusters.map((cluster) => [cluster.id, cluster]));
    this.strandsById = new Map(content.strands.map((strand) => [strand.id, strand]));
    this.itemsById = new Map(content.items.map((item) => [item.id, item]));
    for (const item of content.items) {
      const list = this.itemsBySkillId.get(item.skill) ?? [];
      list.push(item);
      this.itemsBySkillId.set(item.skill, list);
    }
    this.routesById = new Map(content.routes.map((route) => [route.id, route]));
    this.frameworksById = new Map(content.frameworks.map((framework) => [framework.id, framework]));
    for (const skill of content.skills) {
      for (const misconception of skill.misconceptions) {
        this.misconceptionsById.set(misconception.id, { misconceptionId: misconception.id, text: misconception.text, remediation: misconception.remediation, skillId: skill.id });
      }
    }
    this.learnerView = learnerGraphViewFromKnowledgeGraph({
      skills: content.skills,
      clusters: content.clusters,
      edges: content.edges,
      units: content.units,
      routes: content.routes,
    });
  }

  get graphVersion(): string {
    return this.learnerView.graphVersion;
  }

  skill(skillId: string): CompiledSkill | undefined {
    return this.skillsById.get(skillId);
  }

  cluster(clusterId: string): CompiledCluster | undefined {
    return this.clustersById.get(clusterId);
  }

  strand(strandId: string): { id: string; name: string } | undefined {
    return this.strandsById.get(strandId);
  }

  item(itemId: string): CompiledItem | undefined {
    return this.itemsById.get(itemId);
  }

  /** Every item of the skill, in graph order (gradable or not). */
  itemsForSkill(skillId: string): readonly CompiledItem[] {
    return this.itemsBySkillId.get(skillId) ?? [];
  }

  /** Items code can grade and nobody still has to review: what practice, reviews and placement use. */
  gradableItemsForSkill(skillId: string): readonly CompiledItem[] {
    return this.itemsForSkill(skillId).filter((item) => isGradedByCode(item) && !item.needsReview);
  }

  route(routeId: string): CompiledRoute | undefined {
    return this.routesById.get(routeId);
  }

  framework(frameworkId: string): CompiledFramework | undefined {
    return this.frameworksById.get(frameworkId);
  }

  misconception(misconceptionId: string): (MisconceptionNote & { skillId: string }) | undefined {
    return this.misconceptionsById.get(misconceptionId);
  }

  /** "Class 8", or the grade number's label when the skill is gone. */
  gradeLabel(skillId: string): string {
    return this.skill(skillId)?.gradeLabel ?? "";
  }

  /** The placement test's items (verified, code-graded kinds), built once per graph. */
  placementItemBank(): PlacementItemBank {
    this.placementItemBankCache ??= createPlacementItemBank(placementItemsFromCompiledItems(this.content.items));
    return this.placementItemBankCache;
  }

  counts(): LearningGraphCounts {
    return {
      strands: this.content.strands.length,
      clusters: this.content.clusters.length,
      skills: this.content.skills.length,
      stubs: this.content.skills.filter((skill) => skill.isStub).length,
      edges: this.content.edges.length,
      items: this.content.items.filter((item) => isGradedByCode(item) && !item.needsReview).length,
      routes: this.content.routes.length,
    };
  }

  /** Ready: routes to enrol on, and items to ask. Otherwise it's still being written. */
  isReady(): boolean {
    const counts = this.counts();
    return counts.routes > 0 && counts.items > 0 && counts.skills > 0;
  }
}

type GraphFileReading =
  | { kind: "missing" }
  | { kind: "unreadable"; reason: string }
  | { kind: "loaded"; graph: LearningGraph };

/** Reads and checks graph.json; never throws. */
export function readLearningGraphFile(graphFilePath: string): GraphFileReading {
  let text: string;
  try {
    text = fs.readFileSync(graphFilePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    return { kind: "unreadable", reason: (error as Error).message };
  }
  try {
    const parsed = JSON.parse(text) as Partial<CompiledGraphContent> & { contentHash?: string };
    if (parsed.formatVersion !== graphFormatVersion) {
      return { kind: "unreadable", reason: `graph format ${String(parsed.formatVersion)}; this bridge reads format ${graphFormatVersion}` };
    }
    for (const field of ["strands", "clusters", "skills", "edges", "frameworks", "units", "routes", "items"] as const) {
      if (!Array.isArray(parsed[field])) return { kind: "unreadable", reason: `no ${field} list` };
    }
    const content = parsed as CompiledGraphContent;
    return { kind: "loaded", graph: new LearningGraph(content, parsed.contentHash ?? "") };
  } catch (error) {
    return { kind: "unreadable", reason: (error as Error).message };
  }
}

export const graphStatusMessages = {
  missing: "Cognify's maths map isn't built yet. Placement and practice open once it is.",
  building: "Cognify's maths map is still being written. Placement and practice open once it's ready.",
  unreadable: "Cognify couldn't read its maths map. It needs rebuilding.",
} as const;

// MARK: - The local student's profile

type LearnerProfileFile = {
  formatVersion: 1;
  localStudentId: string | null;
  examsByStudentId: Record<string, { date: string; label: string | null }>;
  /** Answers to set-up questions that pick no route, questionId → answer. Absent in files written before they existed. */
  answersByStudentId: Record<string, ProfileAnswers>;
};

function emptyProfile(): LearnerProfileFile {
  return { formatVersion: 1, localStudentId: null, examsByStudentId: {}, answersByStudentId: {} };
}

/** Limits on set-up answers, so a stray request can't grow learner-profile.json without end. */
export const profileAnswerLimits = Object.freeze({ answers: 32, questionIdCharacters: 64, answerCharacters: 200 });

/**
 * learner_enrol's and learner_change_route's `answers`, checked and trimmed:
 * null when there are none to merge. Anything that isn't questionId → text is
 * invalid-request.
 */
export function checkedProfileAnswers(answers: unknown): ProfileAnswers | null {
  if (answers === undefined || answers === null) return null;
  if (typeof answers !== "object" || Array.isArray(answers)) throw new LearningCommandError("invalid-request", "The set-up answers must be question → answer.");
  const entries = Object.entries(answers as Record<string, unknown>);
  if (entries.length > profileAnswerLimits.answers) throw new LearningCommandError("invalid-request", "There are too many set-up answers.");
  const checked: ProfileAnswers = {};
  for (const [questionId, answer] of entries) {
    const trimmedQuestionId = questionId.trim();
    if (typeof answer !== "string" || trimmedQuestionId.length === 0 || trimmedQuestionId.length > profileAnswerLimits.questionIdCharacters) {
      throw new LearningCommandError("invalid-request", "The set-up answers must be question → answer.");
    }
    const trimmedAnswer = answer.trim();
    if (trimmedAnswer.length > profileAnswerLimits.answerCharacters) throw new LearningCommandError("invalid-request", "One of the set-up answers is too long.");
    checked[trimmedQuestionId] = trimmedAnswer;
  }
  return Object.keys(checked).length === 0 ? null : checked;
}

/** Whole days from `now`'s local date to a YYYY-MM-DD date. */
export function daysUntil(date: string, now: Date): number {
  const [year, month, day] = date.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86_400_000);
}

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(date: string): boolean {
  if (!isoDatePattern.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

// MARK: - The runtime

export class LearningRuntime {
  readonly store: LearnerStore;
  readonly parameters: LearnerModelParameters;
  readonly graphFilePath: string;
  readonly profileFilePath: string;
  /** The folder learner.sqlite is in: the language files go beside it (languageProfileStore.ts). */
  readonly dataDirectoryPath: string;
  readonly now: () => Date;
  /** Goes up by one each time the graph (and with it the learner model) is rebuilt. */
  generation = 0;
  private readonly knowledgeTracingModelPath: string | null;
  /** undefined until first asked for; null when there's none to use. */
  private loadedKnowledgeTracingModel: AktModel | null | undefined;
  private loadedGraph: LearningGraph | null = null;
  private model: LearnerModel | null = null;
  private loadedFileStamp: string | null = null;
  private status: LearningGraphStatus;
  private readonly log: (line: string) => void;

  private constructor(options: LearningRuntimeOptions, store: LearnerStore) {
    this.store = store;
    this.graphFilePath = options.graphFilePath;
    this.knowledgeTracingModelPath = options.knowledgeTracingModelPath ?? null;
    this.dataDirectoryPath = path.dirname(options.databasePath);
    this.profileFilePath = options.profileFilePath ?? path.join(this.dataDirectoryPath, learnerProfileFileName);
    this.now = options.now ?? (() => new Date());
    this.parameters = options.modelParameters ?? learnerModelParameters(tunedPlacementModelOverrides);
    this.log = options.log ?? ((line) => console.error(line));
    this.status = this.statusFor("missing", null);
  }

  /** Opens the database and loads the graph. Throws only when the database can't be opened. */
  static open(options: LearningRuntimeOptions): LearningRuntime {
    const store = new LearnerStore(options.databasePath, { now: options.now });
    const runtime = new LearningRuntime(options, store);
    runtime.refreshGraph();
    return runtime;
  }

  close(): void {
    this.store.close();
  }

  // MARK: Graph

  get graphStatus(): LearningGraphStatus {
    return this.status;
  }

  /** The loaded graph, ready or not; null when there is none. */
  get graph(): LearningGraph | null {
    return this.loadedGraph;
  }

  /**
   * Reloads graph.json if its modification time or size changed since it
   * was loaded. Returns whether anything the app sees changed (status or
   * content), so the caller can send graph_updated.
   */
  refreshGraph(): { changed: boolean } {
    const stamp = this.fileStamp();
    if (stamp === this.loadedFileStamp) return { changed: false };
    const before = JSON.stringify([this.status.status, this.status.contentHash]);
    const reading = readLearningGraphFile(this.graphFilePath);
    switch (reading.kind) {
      case "missing":
        this.loadedGraph = null;
        this.model = null;
        this.loadedFileStamp = stamp;
        this.status = this.statusFor("missing", null);
        this.generation += 1;
        break;
      case "unreadable":
        // Keep what was loaded (a half-written file is retried next time: the stamp isn't kept).
        this.log(`[learning] couldn't read ${this.graphFilePath}: ${reading.reason}`);
        if (!this.loadedGraph) this.status = this.statusFor("unreadable", null);
        break;
      case "loaded":
        this.installGraph(reading.graph);
        this.loadedFileStamp = stamp;
        break;
    }
    return { changed: JSON.stringify([this.status.status, this.status.contentHash]) !== before };
  }

  /** The graph, or the reason there's none (graph-missing). With `ready`, also graph-not-ready for a skeleton. */
  requireGraph({ ready = true }: { ready?: boolean } = {}): LearningGraph {
    const graph = this.loadedGraph;
    if (!graph) throw new LearningCommandError("graph-missing", this.status.message ?? graphStatusMessages.missing);
    if (ready && !graph.isReady()) throw new LearningCommandError("graph-not-ready", graphStatusMessages.building);
    return graph;
  }

  /** The learner model on the loaded graph (any graph, skeleton included); null without one. */
  get learnerModel(): LearnerModel | null {
    return this.model;
  }

  requireModel(options: { ready?: boolean } = {}): LearnerModel {
    this.requireGraph(options);
    if (!this.model) throw new LearningCommandError("graph-missing", graphStatusMessages.missing);
    return this.model;
  }

  private installGraph(graph: LearningGraph): void {
    this.loadedGraph = graph;
    this.model = new LearnerModel({ store: this.store, graph: graph.learnerView, parameters: this.parameters, now: this.now });
    this.generation += 1;
    this.status = this.statusFor(graph.isReady() ? "ready" : "building", graph);
    const rebuilt = this.model.rebuildStaleStudents();
    if (rebuilt.length > 0) this.log(`[learning] rebuilt the mastery cache of ${rebuilt.length} student(s) for graph ${graph.graphVersion}`);
  }

  private statusFor(status: LearningGraphStatus["status"], graph: LearningGraph | null): LearningGraphStatus {
    let fileModifiedAt: string | null = null;
    try {
      fileModifiedAt = fs.statSync(this.graphFilePath).mtime.toISOString();
    } catch {
      fileModifiedAt = null;
    }
    return {
      status,
      contentHash: graph?.contentHash ?? null,
      graphVersion: graph?.graphVersion ?? null,
      counts: graph?.counts() ?? null,
      fileModifiedAt: graph || status === "unreadable" ? fileModifiedAt : null,
      loadedAt: graph ? this.now().toISOString() : null,
      message: status === "ready" ? null : graphStatusMessages[status],
    };
  }

  private fileStamp(): string | null {
    try {
      const stats = fs.statSync(this.graphFilePath);
      return `${stats.mtimeMs}:${stats.size}`;
    } catch {
      return null;
    }
  }

  // MARK: Knowledge tracing

  /** The knowledge tracing model, read on first use (about 1 MB); null when it's missing or unreadable, which only costs the forecasts. */
  knowledgeTracingModel(): AktModel | null {
    if (this.loadedKnowledgeTracingModel !== undefined) return this.loadedKnowledgeTracingModel;
    try {
      this.loadedKnowledgeTracingModel = this.knowledgeTracingModelPath ? AktModel.read(this.knowledgeTracingModelPath) : null;
    } catch (error) {
      this.log(`[learning] no knowledge tracing forecasts: ${(error as Error).message}`);
      this.loadedKnowledgeTracingModel = null;
    }
    return this.loadedKnowledgeTracingModel;
  }

  // MARK: The local student

  /** The one local student, or null before anyone has enrolled. */
  localStudent(): StudentRecord | null {
    const profile = this.readProfile();
    if (profile.localStudentId) {
      const student = this.store.getStudent(profile.localStudentId);
      if (student) return student;
    }
    // A profile file lost or deleted: the earliest student is the local one.
    const [earliest] = [...this.store.listStudents()].sort((first, second) => first.createdAt.localeCompare(second.createdAt));
    return earliest ?? null;
  }

  requireStudent(): StudentRecord {
    const student = this.localStudent();
    if (!student) throw new LearningCommandError("no-student", "Nobody has set up Cognify on this Mac yet.");
    return student;
  }

  /**
   * Enrols the local student on a route of the ready graph: creates them the
   * first time, and changes their route after that (which replays their
   * evidence with the new priors).
   */
  enrolLocalStudent(input: { track: LearningTrack; routeId: string }): { student: StudentRecord; created: boolean } {
    const graph = this.requireGraph();
    const model = this.requireModel();
    const route = graph.route(input.routeId);
    if (!route) throw new LearningCommandError("unknown-route", `There's no route ${input.routeId} in the maths map.`);
    if (route.track !== input.track) {
      throw new LearningCommandError("invalid-request", `Route ${input.routeId} is on the ${route.track} track, not ${input.track}.`);
    }
    const track = learnerTrackFor(input.track);
    const existing = this.localStudent();
    if (existing) return { student: model.changeRoute(existing.studentId, { track, routeId: route.id }), created: false };
    const student = model.enrollStudent({ track, routeId: route.id, createdAt: this.now() });
    this.updateProfile((profile) => ({ ...profile, localStudentId: student.studentId }));
    return { student, created: true };
  }

  /** Deletes the local student's learning data (decision 11); the next enrolment starts afresh. */
  eraseLocalStudent(): { erased: boolean; evidenceRowsRemoved: number } {
    const student = this.localStudent();
    if (!student) return { erased: false, evidenceRowsRemoved: 0 };
    const { evidenceRowsRemoved } = this.store.eraseStudent(student.studentId);
    // The rows are gone; this only says whether their old bytes were also scrubbed from the file (learnerStore.ts).
    if (!this.store.lastErasureScrubbed) this.log("[learning] erased the student, but couldn't compact learner.sqlite yet; closing it will try again");
    this.updateProfile((profile) => {
      const { [student.studentId]: _erasedExam, ...examsByStudentId } = profile.examsByStudentId;
      const { [student.studentId]: _erasedAnswers, ...answersByStudentId } = profile.answersByStudentId;
      return { ...profile, localStudentId: profile.localStudentId === student.studentId ? null : profile.localStudentId, examsByStudentId, answersByStudentId };
    });
    eraseLanguageData(this, student.studentId);
    // The model keeps each student's replay state in memory: a fresh one forgets the erased student.
    if (this.loadedGraph) {
      this.model = new LearnerModel({ store: this.store, graph: this.loadedGraph.learnerView, parameters: this.parameters, now: this.now });
      this.generation += 1;
    }
    return { erased: true, evidenceRowsRemoved };
  }

  // MARK: Exam date

  exam(studentId: string): ExamCountdown | null {
    const stored = this.readProfile().examsByStudentId[studentId];
    if (!stored) return null;
    return { date: stored.date, label: stored.label, daysLeft: daysUntil(stored.date, this.now()) };
  }

  /** A null date clears it. */
  setExam(studentId: string, date: string | null, label: string | null): ExamCountdown | null {
    this.store.requireStudent(studentId);
    if (date !== null && !isIsoDate(date)) throw new LearningCommandError("invalid-request", `The exam date must be YYYY-MM-DD, not ${date}.`);
    const trimmedLabel = label?.trim() ? label.trim() : null;
    this.updateProfile((profile) => {
      const examsByStudentId = { ...profile.examsByStudentId };
      if (date === null) delete examsByStudentId[studentId];
      else examsByStudentId[studentId] = { date, label: trimmedLabel };
      return { ...profile, examsByStudentId };
    });
    return this.exam(studentId);
  }

  // MARK: Set-up answers

  /** The student's answers to set-up questions that pick no route; {} when none. */
  profileAnswers(studentId: string): ProfileAnswers {
    return { ...(this.readProfile().answersByStudentId[studentId] ?? {}) };
  }

  /**
   * Merges answers into the student's: a question answered again takes the
   * new answer, an empty answer removes it, the rest stay. Returns whether
   * anything changed.
   */
  mergeProfileAnswers(studentId: string, answers: ProfileAnswers): boolean {
    const before = this.profileAnswers(studentId);
    const merged = { ...before };
    for (const [questionId, answer] of Object.entries(answers)) {
      if (answer.length === 0) delete merged[questionId];
      else merged[questionId] = answer;
    }
    if (JSON.stringify(merged) === JSON.stringify(before)) return false;
    this.updateProfile((profile) => {
      const answersByStudentId = { ...profile.answersByStudentId };
      if (Object.keys(merged).length === 0) delete answersByStudentId[studentId];
      else answersByStudentId[studentId] = merged;
      return { ...profile, answersByStudentId };
    });
    return true;
  }

  /** The profile as stored, for the data export. */
  profileForExport(): LearnerProfileFile {
    return this.readProfile();
  }

  private readProfile(): LearnerProfileFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.profileFilePath, "utf8")) as Partial<LearnerProfileFile>;
      return {
        ...emptyProfile(),
        ...parsed,
        examsByStudentId: { ...(parsed.examsByStudentId ?? {}) },
        answersByStudentId: { ...(parsed.answersByStudentId ?? {}) },
      };
    } catch {
      return emptyProfile();
    }
  }

  private updateProfile(change: (profile: LearnerProfileFile) => LearnerProfileFile): void {
    const updated = change(this.readProfile());
    fs.mkdirSync(path.dirname(this.profileFilePath), { recursive: true });
    const temporary = `${this.profileFilePath}.writing`;
    fs.writeFileSync(temporary, `${JSON.stringify(updated, null, 2)}\n`);
    fs.renameSync(temporary, this.profileFilePath);
  }
}
