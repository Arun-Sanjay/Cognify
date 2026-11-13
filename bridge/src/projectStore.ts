// Owns every project's own files (Phase 6: projects and prep).
//
// Layout (docs/phase6-spec.md → Storage):
//   <projectsRootDirectory>/<Project Name>/     the folder name is the project's name (renamable, never parsed)
//     .cognify-project.json    identity: { formatVersion: 1, projectId, createdAt, nextLessonNumber? }
//     instructions.md         how to teach this subject (plain markdown; the user may edit it in any editor)
//     settings.json           { defaultModel: "sonnet" | "opus" | "haiku" | null }
//     links.json              { formatVersion: 1, links: [{ linkId, path, title }] }: folders indexed in place
//     materials/              the files the user added, and their index (materials/materialIndex.ts)
//     chats/<chat folder>/    the project's chats (chatStore.ts; same layout as the ungrouped chats)
//     lessons/<NNN Title>/    prepared lessons (prep/prepRunner.ts writes inside; this file names the folders)
//     learner-notes.json      { formatVersion: 1, notes: LearnerNote[] }: what the user struggled with
//
// The projectId is the project's identity everywhere, exactly like a chat's
// session ID: folder names are never parsed, and when a remembered folder no
// longer holds the project's identity file (the user renamed it in Finder),
// every folder under the root is rescanned by identity.
//
// The bridge is the only writer of these files except instructions.md, which
// the user may also edit by hand (it's read fresh every time). Changes to one
// project run one at a time, in order (a per-project promise chain, like
// GuideStore's per-chat one), so a rename and an instructions save sent
// together can't interleave.

import { randomUUID } from "node:crypto";
import { readFileSync, type Dirent, type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { findUnusedPath, isFileNotFoundError, makeSafeFolderName, writeJsonFileAtomically } from "./chatStore.js";
import type { CompanionModelAlias, LearnerNote, ProjectSummary } from "./protocol.js";

const identityFileName = ".cognify-project.json";
const instructionsFileName = "instructions.md";
const settingsFileName = "settings.json";
const linksFileName = "links.json";
const learnerNotesFileName = "learner-notes.json";
const materialsFolderName = "materials";
const chatsFolderName = "chats";
const lessonsFolderName = "lessons";
/** Written by MaterialIndex; read here only for the fallback material count. */
const materialIndexRelativePath = path.join(materialsFolderName, ".index", "index.json");

const companionModelAliases: readonly CompanionModelAlias[] = ["sonnet", "opus", "haiku"];

/** Written inside every project folder so projects can be found again by scanning. */
type ProjectIdentityFile = {
  formatVersion: 1;
  projectId: string;
  createdAt: string;
  /**
   * The next lesson folder's number. Kept so a number is never reused even
   * after the newest lesson folder is deleted (older files may lack it; the
   * folders on disk are counted too).
   */
  nextLessonNumber?: number;
};

type ProjectSettingsFile = {
  defaultModel: CompanionModelAlias | null;
  /** Settings a later phase adds (the plan mentions a voice) survive saves made by this version. */
  [laterSetting: string]: unknown;
};

export type ProjectLink = { linkId: string; path: string; title: string };

type ProjectLinksFile = { formatVersion: 1; links: ProjectLink[] };

type LearnerNotesFile = { formatVersion: 1; notes: LearnerNote[] };

/** Counts shown in ProjectSummary, from the stores that own those things (the bridge injects them). */
export type ProjectCounters = {
  materialCount(projectId: string): Promise<number>;
  chatCount(projectId: string): Promise<number>;
  lessonCount(projectId: string): Promise<number>;
};

/** A learner note is a few words and a sentence or two; longer text is trimmed so the prep prompt stays small. */
const maximumLearnerNoteConceptLength = 120;
const maximumLearnerNoteTextLength = 600;

export class ProjectStore {
  /** Where each project was last seen; verified against the identity file before use. */
  private readonly folderPathByProjectId = new Map<string, string>();
  private readonly pendingChangeByProjectId = new Map<string, Promise<unknown>>();
  /** Creations run one at a time too: two "Networks" at once must become "Networks" and "Networks 2". */
  private pendingProjectCreation: Promise<unknown> = Promise.resolve();
  private counters: ProjectCounters | null = null;

  constructor(private readonly projectsRootDirectory: string) {}

  setCounters(counters: ProjectCounters): void {
    this.counters = counters;
  }

  // MARK: Projects

  /** Every project, sorted by name (a stable order for the sidebar's sections). */
  async listProjects(): Promise<ProjectSummary[]> {
    await this.rescanProjectFolders();
    const summaries = await Promise.all(
      [...this.folderPathByProjectId].map(([projectId, folderPath]) => this.makeProjectSummary(projectId, folderPath)),
    );
    return summaries.sort(
      (firstProject, secondProject) =>
        firstProject.name.localeCompare(secondProject.name, undefined, { sensitivity: "base", numeric: true }) ||
        firstProject.createdAt.localeCompare(secondProject.createdAt),
    );
  }

  async getProject(projectId: string): Promise<ProjectSummary> {
    await this.waitForPendingChange(projectId);
    return this.makeProjectSummary(projectId, await this.resolveProjectFolderPath(projectId));
  }

  /** A new, empty project. A name already taken becomes "<name> 2" (like chats). */
  createProject(name: string): Promise<ProjectSummary> {
    const folderName = makeSafeFolderName(name);
    if (!folderName) return Promise.reject(new Error("A subject name needs at least one letter or number"));

    const thisCreation = this.pendingProjectCreation
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(this.projectsRootDirectory, { recursive: true });
        const folderPath = await findUnusedPath(this.projectsRootDirectory, folderName);
        // Not recursive: if the folder appeared in the meantime, fail rather than adopt it.
        await fs.mkdir(folderPath);
        const projectId = randomUUID();
        const createdAt = new Date().toISOString();
        const identity: ProjectIdentityFile = { formatVersion: 1, projectId, createdAt, nextLessonNumber: 1 };
        await writeJsonFileAtomically(path.join(folderPath, identityFileName), identity);
        await writeTextFileAtomically(path.join(folderPath, instructionsFileName), "");
        await writeJsonFileAtomically(path.join(folderPath, settingsFileName), { defaultModel: null } satisfies ProjectSettingsFile);
        await writeJsonFileAtomically(path.join(folderPath, linksFileName), { formatVersion: 1, links: [] } satisfies ProjectLinksFile);
        // materials/ up front so the user sees where added files go; chats/ and lessons/ appear with their first entry.
        await fs.mkdir(path.join(folderPath, materialsFolderName), { recursive: true });
        this.folderPathByProjectId.set(projectId, folderPath);
        return this.makeProjectSummary(projectId, folderPath);
      });
    this.pendingProjectCreation = thisCreation;
    return thisCreation;
  }

  /**
   * Renames (the folder), saves the instructions and/or the default model.
   * Everything is validated before anything changes, and the rename goes
   * first, so a failed rename leaves the project untouched.
   */
  updateProject(
    projectId: string,
    changes: { name?: string; instructions?: string; defaultModel?: CompanionModelAlias | null },
  ): Promise<ProjectSummary> {
    return this.change(projectId, async (projectFolderPath) => {
      const requestedFolderName = changes.name === undefined ? null : makeSafeFolderName(changes.name);
      if (requestedFolderName === "") throw new Error("A subject name needs at least one letter or number");
      if (changes.defaultModel !== undefined && changes.defaultModel !== null && !companionModelAliases.includes(changes.defaultModel)) {
        throw new Error(`Unknown model ${String(changes.defaultModel)} (sonnet, opus or haiku)`);
      }

      let folderPath = projectFolderPath;
      if (requestedFolderName !== null && path.basename(folderPath) !== requestedFolderName) {
        folderPath = await this.renameProjectFolder(projectId, folderPath, requestedFolderName);
      }
      if (changes.instructions !== undefined) {
        await writeTextFileAtomically(path.join(folderPath, instructionsFileName), changes.instructions);
      }
      if (changes.defaultModel !== undefined) {
        const settings = await readProjectSettings(folderPath);
        await writeJsonFileAtomically(path.join(folderPath, settingsFileName), { ...settings, defaultModel: changes.defaultModel });
      }
      return this.makeProjectSummary(projectId, folderPath);
    });
  }

  async projectFolderPath(projectId: string): Promise<string> {
    // A rename in flight changes the answer: wait for it.
    await this.waitForPendingChange(projectId);
    return this.resolveProjectFolderPath(projectId);
  }

  /** `<project>/chats`, created if needed: where ChatStore puts the project's chats. */
  async projectChatsDirectory(projectId: string): Promise<string> {
    const chatsDirectory = path.join(await this.projectFolderPath(projectId), chatsFolderName);
    await fs.mkdir(chatsDirectory, { recursive: true });
    return chatsDirectory;
  }

  /**
   * The project a chat folder sits in (its parent is a project's chats/), or
   * null. Synchronous because ChatStore calls it for every chat summary: path
   * arithmetic, then a read of that project folder's small identity file, so
   * the answer is right even when the user renamed or swapped project folders
   * in Finder since the last scan.
   */
  projectIdForChatFolder(chatFolderPath: string): string | null {
    const chatsDirectory = path.dirname(path.resolve(chatFolderPath));
    if (path.basename(chatsDirectory) !== chatsFolderName) return null;
    const projectFolderPath = path.dirname(chatsDirectory);
    if (path.dirname(projectFolderPath) !== path.resolve(this.projectsRootDirectory)) return null;
    const identity = readIdentityFileSynchronously(projectFolderPath);
    if (!identity) return null;
    this.folderPathByProjectId.set(identity.projectId, projectFolderPath);
    return identity.projectId;
  }

  async readInstructions(projectId: string): Promise<string> {
    await this.waitForPendingChange(projectId);
    return readTextFileOrEmpty(path.join(await this.resolveProjectFolderPath(projectId), instructionsFileName));
  }

  // MARK: Linked folders

  async listLinks(projectId: string): Promise<ProjectLink[]> {
    await this.waitForPendingChange(projectId);
    return (await readLinksFile(await this.resolveProjectFolderPath(projectId))).links;
  }

  /**
   * Links a folder (an Obsidian vault folder) to be indexed in place. Linking
   * the same folder again returns the existing link. A folder inside the
   * project itself can't be linked (its files are the project's own).
   */
  addLink(projectId: string, folderPath: string): Promise<ProjectLink> {
    return this.change(projectId, async (projectFolderPath) => {
      const linkedFolderPath = path.resolve(folderPath);
      let folderStats: Stats;
      try {
        folderStats = await fs.stat(linkedFolderPath);
      } catch {
        throw new Error(`There's no folder at ${linkedFolderPath}`);
      }
      if (!folderStats.isDirectory()) throw new Error(`${linkedFolderPath} is a file, not a folder: add it as a material instead`);

      const realLinkedFolderPath = await fs.realpath(linkedFolderPath);
      const realProjectFolderPath = await fs.realpath(projectFolderPath);
      if (isSameOrInside(realLinkedFolderPath, realProjectFolderPath)) {
        throw new Error("That folder is inside the subject's folder already");
      }
      if (isSameOrInside(realProjectFolderPath, realLinkedFolderPath)) {
        throw new Error("That folder holds the subject's own folder: link a folder of notes inside it instead");
      }

      const linksFile = await readLinksFile(projectFolderPath);
      for (const existingLink of linksFile.links) {
        const realExistingPath = await fs.realpath(existingLink.path).catch(() => path.resolve(existingLink.path));
        if (realExistingPath === realLinkedFolderPath) return existingLink;
      }
      // Links are never removed by the bridge, so the highest number + 1 is never a reused ID.
      const highestLinkNumber = Math.max(0, ...linksFile.links.map((link) => Number(/^l(\d+)$/.exec(link.linkId)?.[1] ?? 0)));
      const link: ProjectLink = { linkId: `l${highestLinkNumber + 1}`, path: linkedFolderPath, title: path.basename(linkedFolderPath) || linkedFolderPath };
      linksFile.links.push(link);
      await writeJsonFileAtomically(path.join(projectFolderPath, linksFileName), linksFile);
      return link;
    });
  }

  // MARK: Lessons

  /** `<project>/lessons`, created if needed. */
  async lessonsDirectory(projectId: string): Promise<string> {
    const lessonsDirectory = path.join(await this.projectFolderPath(projectId), lessonsFolderName);
    await fs.mkdir(lessonsDirectory, { recursive: true });
    return lessonsDirectory;
  }

  /**
   * A new lesson folder, "NNN Title" ("003 TCP congestion control"). Numbers
   * count up from 001 and are never reused, even after a lesson folder is
   * deleted, so a lesson's number always means the same lesson.
   */
  createLessonFolder(projectId: string, title: string): Promise<{ folderName: string; folderPath: string }> {
    return this.change(projectId, async (projectFolderPath) => {
      const lessonsDirectory = path.join(projectFolderPath, lessonsFolderName);
      await fs.mkdir(lessonsDirectory, { recursive: true });
      const identity = await readIdentityFile(projectFolderPath);
      if (!identity) throw new Error(`The subject's folder ${projectFolderPath} lost its identity file`);

      const existingLessonNumbers = (await fs.readdir(lessonsDirectory, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => Number(/^(\d+) /.exec(entry.name)?.[1] ?? 0));
      let lessonNumber = Math.max(identity.nextLessonNumber ?? 1, Math.max(0, ...existingLessonNumbers) + 1);
      const titleForFolder = makeSafeFolderName(title) || "Lesson";
      for (;;) {
        const folderName = `${String(lessonNumber).padStart(3, "0")} ${titleForFolder}`;
        const folderPath = path.join(lessonsDirectory, folderName);
        try {
          // Not recursive: an existing folder of that name (made by hand) is skipped, never shared.
          await fs.mkdir(folderPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === "EEXIST") {
            lessonNumber += 1;
            continue;
          }
          throw error;
        }
        await writeJsonFileAtomically(path.join(projectFolderPath, identityFileName), { ...identity, nextLessonNumber: lessonNumber + 1 });
        return { folderName, folderPath };
      }
    });
  }

  /** A lesson folder's path. The name must be one folder inside lessons/ (no separators, not ".."). */
  async lessonFolderPath(projectId: string, folderName: string): Promise<string> {
    if (!folderName || folderName === "." || folderName === ".." || folderName.includes("/") || folderName.includes("\\") || folderName.includes("\u0000")) {
      throw new Error(`Not a lesson folder name: ${JSON.stringify(folderName)}`);
    }
    return path.join(await this.projectFolderPath(projectId), lessonsFolderName, folderName);
  }

  // MARK: Learner notes

  /** The project's learner notes, oldest first; with a limit, only the newest `limit` (still newest last). */
  async readLearnerNotes(projectId: string, limit?: number): Promise<LearnerNote[]> {
    await this.waitForPendingChange(projectId);
    const notes = (await readLearnerNotesFile(await this.resolveProjectFolderPath(projectId))).notes;
    if (limit === undefined) return notes;
    return limit > 0 ? notes.slice(-limit) : [];
  }

  addLearnerNote(projectId: string, note: LearnerNote): Promise<void> {
    return this.change(projectId, async (projectFolderPath) => {
      const concept = note.concept.trim().slice(0, maximumLearnerNoteConceptLength);
      const noteText = note.note.trim().slice(0, maximumLearnerNoteTextLength);
      if (!concept && !noteText) throw new Error("A learner note needs a concept or a note");
      const notesFile = await readLearnerNotesFile(projectFolderPath);
      notesFile.notes.push({
        at: note.at || new Date().toISOString(),
        lessonId: note.lessonId ?? null,
        unitTitle: note.unitTitle ?? null,
        concept,
        note: noteText,
      });
      await writeJsonFileAtomically(path.join(projectFolderPath, learnerNotesFileName), notesFile);
    });
  }

  // MARK: Folders and identity

  /**
   * The project's folder: the remembered one if it still holds this
   * project's identity, otherwise found again by scanning every folder.
   */
  private async resolveProjectFolderPath(projectId: string): Promise<string> {
    const rememberedFolderPath = this.folderPathByProjectId.get(projectId);
    if (rememberedFolderPath && (await readIdentityFile(rememberedFolderPath))?.projectId === projectId) {
      return rememberedFolderPath;
    }
    await this.rescanProjectFolders();
    const rescannedFolderPath = this.folderPathByProjectId.get(projectId);
    if (!rescannedFolderPath) throw new Error(`No project ${projectId}`);
    return rescannedFolderPath;
  }

  /**
   * Rebuilds the projectId → folder map from the identity files on disk. A
   * project folder copied in Finder carries the same projectId twice: the
   * remembered folder stays the project (the copy is logged and ignored).
   */
  private async rescanProjectFolders(): Promise<void> {
    let folderEntries: Dirent[];
    try {
      folderEntries = await fs.readdir(this.projectsRootDirectory, { withFileTypes: true });
    } catch (error) {
      if (!isFileNotFoundError(error)) throw error;
      folderEntries = [];
    }
    const folderPathsByProjectId = new Map<string, string[]>();
    for (const folderEntry of folderEntries) {
      if (!folderEntry.isDirectory() || folderEntry.name.startsWith(".")) continue;
      const folderPath = path.join(this.projectsRootDirectory, folderEntry.name);
      const identity = await readIdentityFile(folderPath);
      if (!identity) continue;
      folderPathsByProjectId.set(identity.projectId, [...(folderPathsByProjectId.get(identity.projectId) ?? []), folderPath]);
    }

    const rememberedFolderPaths = new Map(this.folderPathByProjectId);
    this.folderPathByProjectId.clear();
    for (const [projectId, folderPaths] of folderPathsByProjectId) {
      const chosenFolderPath = folderPaths.find((folderPath) => folderPath === rememberedFolderPaths.get(projectId)) ?? folderPaths[0];
      if (folderPaths.length > 1) {
        console.error(`[projects] project ${projectId} is in ${folderPaths.length} folders (copied?); using ${chosenFolderPath}`);
      }
      this.folderPathByProjectId.set(projectId, chosenFolderPath);
    }
  }

  private async renameProjectFolder(projectId: string, currentFolderPath: string, requestedFolderName: string): Promise<string> {
    let renamedFolderPath: string;
    if (path.basename(currentFolderPath).toLowerCase() === requestedFolderName.toLowerCase()) {
      // Only the case changes ("networks" → "Networks"). APFS is case-insensitive,
      // so the name looks taken by the folder itself; rename it directly.
      renamedFolderPath = path.join(this.projectsRootDirectory, requestedFolderName);
    } else {
      renamedFolderPath = await findUnusedPath(this.projectsRootDirectory, requestedFolderName);
    }
    // The project's chats move with the folder; ChatStore finds them again by identity.
    await fs.rename(currentFolderPath, renamedFolderPath);
    this.folderPathByProjectId.set(projectId, renamedFolderPath);
    return renamedFolderPath;
  }

  private async makeProjectSummary(projectId: string, folderPath: string): Promise<ProjectSummary> {
    const identity = await readIdentityFile(folderPath);
    if (!identity) throw new Error(`No project ${projectId}`);
    const [instructions, settings, updatedAt, materialCount, chatCount, lessonCount] = await Promise.all([
      readTextFileOrEmpty(path.join(folderPath, instructionsFileName)),
      readProjectSettings(folderPath),
      newestModificationTime(folderPath, identity.createdAt),
      this.counters ? this.counters.materialCount(projectId) : countMaterialsOnDisk(folderPath),
      this.counters ? this.counters.chatCount(projectId) : countChatsOnDisk(folderPath),
      this.counters ? this.counters.lessonCount(projectId) : countLessonFoldersOnDisk(folderPath),
    ]);
    return {
      projectId,
      name: path.basename(folderPath),
      folderPath,
      createdAt: identity.createdAt,
      updatedAt,
      instructions,
      defaultModel: settings.defaultModel,
      materialCount,
      chatCount,
      lessonCount,
    };
  }

  // MARK: One change at a time

  /** Runs `applyChange` with the project's folder, after every earlier change to that project. */
  private change<Result>(projectId: string, applyChange: (projectFolderPath: string) => Promise<Result>): Promise<Result> {
    const previousChange = this.pendingChangeByProjectId.get(projectId) ?? Promise.resolve();
    const thisChange = previousChange
      .catch(() => {})
      .then(async () => applyChange(await this.resolveProjectFolderPath(projectId)));
    this.pendingChangeByProjectId.set(projectId, thisChange);
    return thisChange;
  }

  /**
   * Reads wait for changes in flight, but a failed change (a bad rename) is
   * that command's error, never the next read's.
   */
  private async waitForPendingChange(projectId: string): Promise<void> {
    await this.pendingChangeByProjectId.get(projectId)?.catch(() => {});
  }
}

// MARK: - File helpers

async function readIdentityFile(folderPath: string): Promise<ProjectIdentityFile | null> {
  try {
    return parseIdentity(await fs.readFile(path.join(folderPath, identityFileName), "utf8"));
  } catch {
    return null;
  }
}

function readIdentityFileSynchronously(folderPath: string): ProjectIdentityFile | null {
  try {
    return parseIdentity(readFileSync(path.join(folderPath, identityFileName), "utf8"));
  } catch {
    return null;
  }
}

function parseIdentity(fileContents: string): ProjectIdentityFile | null {
  // Not a project folder (or a damaged identity file): skip it.
  const identity = JSON.parse(fileContents);
  return identity && typeof identity.projectId === "string" && identity.projectId ? (identity as ProjectIdentityFile) : null;
}

async function readProjectSettings(folderPath: string): Promise<ProjectSettingsFile> {
  const settings = await readJsonFileOrNull<Partial<ProjectSettingsFile>>(path.join(folderPath, settingsFileName));
  const defaultModel = settings?.defaultModel;
  return {
    ...settings,
    defaultModel: typeof defaultModel === "string" && companionModelAliases.includes(defaultModel as CompanionModelAlias) ? (defaultModel as CompanionModelAlias) : null,
  };
}

async function readLinksFile(folderPath: string): Promise<ProjectLinksFile> {
  const linksFile = await readJsonFileOrNull<Partial<ProjectLinksFile>>(path.join(folderPath, linksFileName));
  const links = Array.isArray(linksFile?.links)
    ? linksFile.links.filter((link): link is ProjectLink => typeof link?.linkId === "string" && typeof link?.path === "string")
    : [];
  return { formatVersion: 1, links: links.map((link) => ({ ...link, title: link.title || path.basename(link.path) })) };
}

async function readLearnerNotesFile(folderPath: string): Promise<LearnerNotesFile> {
  const notesFile = await readJsonFileOrNull<Partial<LearnerNotesFile>>(path.join(folderPath, learnerNotesFileName));
  return { formatVersion: 1, notes: Array.isArray(notesFile?.notes) ? notesFile.notes : [] };
}

/** The parsed file, or null when it's missing. A damaged file is logged and treated as missing (it'll be rewritten whole). */
async function readJsonFileOrNull<Value>(filePath: string): Promise<Value | null> {
  let fileContents: string;
  try {
    fileContents = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isFileNotFoundError(error)) return null;
    throw error;
  }
  try {
    return JSON.parse(fileContents) as Value;
  } catch (error) {
    console.error(`[projects] unreadable ${filePath}, using defaults: ${String(error)}`);
    return null;
  }
}

async function readTextFileOrEmpty(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isFileNotFoundError(error)) return "";
    throw error;
  }
}

/** Temp file then rename, so an editor (or a crash) never sees half-written instructions. */
async function writeTextFileAtomically(filePath: string, text: string): Promise<void> {
  const temporaryFilePath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFilePath, text);
  await fs.rename(temporaryFilePath, filePath);
}

/**
 * When the project last changed: the newest modification time of its own
 * files and folders (a renamed folder, saved instructions, a new chat or
 * lesson, an indexed material all touch one of them).
 */
async function newestModificationTime(folderPath: string, fallbackTimestamp: string): Promise<string> {
  const watchedPaths = [
    folderPath,
    identityFileName,
    instructionsFileName,
    settingsFileName,
    linksFileName,
    learnerNotesFileName,
    materialIndexRelativePath,
    chatsFolderName,
    lessonsFolderName,
  ].map((relativePath) => (relativePath === folderPath ? folderPath : path.join(folderPath, relativePath)));
  const modificationTimes = await Promise.all(watchedPaths.map((watchedPath) => fs.stat(watchedPath).then((stats) => stats.mtimeMs, () => 0)));
  const newestModificationTimeMs = Math.max(...modificationTimes);
  return newestModificationTimeMs > 0 ? new Date(newestModificationTimeMs).toISOString() : fallbackTimestamp;
}

// Fallback counts, used until the bridge injects the real counters (setCounters).

async function countMaterialsOnDisk(folderPath: string): Promise<number> {
  const materialIndex = await readJsonFileOrNull<{ materials?: unknown[] }>(path.join(folderPath, materialIndexRelativePath)).catch(() => null);
  return Array.isArray(materialIndex?.materials) ? materialIndex.materials.length : 0;
}

async function countChatsOnDisk(folderPath: string): Promise<number> {
  const chatFolderEntries = await fs.readdir(path.join(folderPath, chatsFolderName), { withFileTypes: true }).catch(() => [] as Dirent[]);
  const hasIdentity = await Promise.all(
    chatFolderEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => fs.access(path.join(folderPath, chatsFolderName, entry.name, ".cognify-chat.json")).then(() => true, () => false)),
  );
  return hasIdentity.filter(Boolean).length;
}

async function countLessonFoldersOnDisk(folderPath: string): Promise<number> {
  const lessonEntries = await fs.readdir(path.join(folderPath, lessonsFolderName), { withFileTypes: true }).catch(() => [] as Dirent[]);
  return lessonEntries.filter((entry) => entry.isDirectory() && /^\d+ /.test(entry.name)).length;
}

function isSameOrInside(candidatePath: string, containerPath: string): boolean {
  const relativePath = path.relative(containerPath, candidatePath);
  return relativePath === "" || (relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath));
}
