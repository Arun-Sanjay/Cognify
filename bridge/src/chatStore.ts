// Owns every chat's on-disk state.
//
// Layout:
//   <chatsRootDirectory>/<folder>/            one folder per chat; the user may rename it
//     .cognify-chat.json                       identity file (backup record of the real IDs)
//     messages.jsonl                          the app's own message log, one record per line
//     transcript-backup.jsonl                 copy of Claude Code's transcript, refreshed after every turn
//   <projectsRootDirectory>/<project>/chats/<folder>/   a project's chats (Phase 6), same layout
//   <appSupportDirectory>/chat-index.json     primary record: sessionId → folder path
//
// The session ID is the chat's identity everywhere. Folder names are never
// parsed for meaning: when an index entry points at a folder that no longer
// exists (because the user renamed it, or renamed the project it's in), we
// rescan every chats folder's identity files and rebuild the index from what
// we find. A chat's project is simply the project folder it sits in; this
// file never reads projects itself (the bridge injects `projectIdForChatFolder`).

import { readableLabel } from "./canvasTypesetting.js";
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  chatIndexFilePath as defaultChatIndexFilePath,
  chatsRootDirectory as defaultChatsRootDirectory,
  projectsRootDirectory as defaultProjectsRootDirectory,
  trashDirectory,
} from "./bridgePaths.js";
import type { ChatMessageRecord, ChatSummary } from "./protocol.js";
import { findLatestScreenshotImagePath } from "./screenshotStore.js";

const identityFileName = ".cognify-chat.json";
const messagesFileName = "messages.jsonl";
export const transcriptBackupFileName = "transcript-backup.jsonl";

/** Written inside every chat folder so the index can be rebuilt by scanning. */
type ChatIdentityFile = {
  formatVersion: 1;
  sessionId: string;
  createdAt: string;
  /** Auto-generated from the first message. Shown when the folder has not been renamed. */
  generatedTitle: string | null;
  /** When the user last had the chat on screen (Phase 2+; absent on older chats). */
  lastReadAt?: string;
};

/** The chat row's preview, cached so listing chats never reads every message log. */
type LastMessagePreview = {
  previewText: string | null;
  lastMessageRole: "user" | "assistant" | null;
  lastMessageAt: string | null;
};

type ChatIndexEntry = {
  sessionId: string;
  folderPath: string;
  createdAt: string;
  updatedAt: string;
  generatedTitle: string | null;
  // Optional only because indexes written before Phase 2 lack them; filled in on load.
  lastReadAt?: string;
  lastMessagePreview?: LastMessagePreview;
};

type ChatIndexFile = {
  formatVersion: 1;
  chatsBySessionId: Record<string, ChatIndexEntry>;
};

/** Where project chats live, and how to tell which project a chat folder belongs to (Phase 6). */
export type ChatStoreProjectOptions = {
  /** `<projectsRootDirectory>/<project>/chats/` folders are scanned for chats too. */
  projectsRootDirectory: string;
  /** The project a chat folder sits in (ProjectStore.projectIdForChatFolder), or null for an ungrouped chat. */
  projectIdForChatFolder: (chatFolderPath: string) => string | null;
};

/** A project's chats folder: `<projectsRootDirectory>/<project folder>/chats`. */
const projectChatsFolderName = "chats";

export class ChatStore {
  private chatIndex: ChatIndexFile = { formatVersion: 1, chatsBySessionId: {} };
  private readonly projectsRootDirectory: string;
  private readonly projectIdForChatFolder: (chatFolderPath: string) => string | null;

  /**
   * Every argument defaults to the real locations (bridgePaths.ts); tests pass
   * throwaway folders. Without `projectOptions.projectIdForChatFolder`, every
   * chat reports projectId null (project chats are still found and kept).
   */
  constructor(
    private readonly chatsRootDirectory: string = defaultChatsRootDirectory,
    private readonly chatIndexFilePath: string = defaultChatIndexFilePath,
    projectOptions?: Partial<ChatStoreProjectOptions>,
  ) {
    this.projectsRootDirectory = projectOptions?.projectsRootDirectory ?? defaultProjectsRootDirectory;
    this.projectIdForChatFolder = projectOptions?.projectIdForChatFolder ?? (() => null);
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.chatsRootDirectory, { recursive: true });
    await fs.mkdir(path.dirname(this.chatIndexFilePath), { recursive: true });
    this.chatIndex = await readChatIndexFromDisk(this.chatIndexFilePath);
    await this.reconcileIndexWithChatFolders();
    await this.fillInMissingPreviewsAndReadState();
  }

  /**
   * Indexes from before Phase 2 have no previews or read state. Read each
   * chat's last message once; chats the user already used count as read.
   */
  private async fillInMissingPreviewsAndReadState(): Promise<void> {
    let indexChanged = false;
    for (const indexEntry of Object.values(this.chatIndex.chatsBySessionId)) {
      if (!indexEntry.lastMessagePreview) {
        indexEntry.lastMessagePreview = await readLastMessagePreview(indexEntry.folderPath);
        indexChanged = true;
      }
      if (!indexEntry.lastReadAt) {
        const identity = await readIdentityFile(indexEntry.folderPath);
        indexEntry.lastReadAt =
          identity?.lastReadAt ?? indexEntry.lastMessagePreview.lastMessageAt ?? indexEntry.createdAt;
        indexChanged = true;
      }
    }
    if (indexChanged) await this.saveChatIndex();
  }

  /**
   * Creates a chat folder before any Claude call happens. We generate the
   * session UUID ourselves and hand it to the Agent SDK via `sessionId`, so
   * the folder, identity file and index entry exist from the very first moment.
   *
   * `chatsDirectory`: a project's chats/ folder (ProjectStore.projectChatsDirectory)
   * for a chat in that project; the ungrouped chats folder otherwise.
   */
  async createChat(options: { chatsDirectory?: string } = {}): Promise<ChatSummary> {
    const chatsDirectory = options.chatsDirectory ?? this.chatsRootDirectory;
    await this.throwUnlessScannedChatsDirectory(chatsDirectory);
    const sessionId = randomUUID();
    const createdAt = new Date().toISOString();
    const folderPath = path.join(chatsDirectory, sessionId);
    await fs.mkdir(folderPath, { recursive: true });

    const identity: ChatIdentityFile = { formatVersion: 1, sessionId, createdAt, generatedTitle: null, lastReadAt: createdAt };
    await writeJsonFileAtomically(path.join(folderPath, identityFileName), identity);

    this.chatIndex.chatsBySessionId[sessionId] = {
      sessionId,
      folderPath,
      createdAt,
      updatedAt: createdAt,
      generatedTitle: null,
      lastReadAt: createdAt,
      lastMessagePreview: { previewText: null, lastMessageRole: null, lastMessageAt: null },
    };
    await this.saveChatIndex();
    return this.makeChatSummary(this.chatIndex.chatsBySessionId[sessionId]);
  }

  async listChats(): Promise<ChatSummary[]> {
    await this.reconcileIndexWithChatFolders();
    const sortedIndexEntries = Object.values(this.chatIndex.chatsBySessionId).sort((firstEntry, secondEntry) =>
      secondEntry.updatedAt.localeCompare(firstEntry.updatedAt),
    );
    return Promise.all(sortedIndexEntries.map((indexEntry) => this.makeChatSummary(indexEntry)));
  }

  /**
   * Returns the chat's current folder, repairing the index if the user
   * renamed or moved the folder since we last looked.
   */
  async resolveChatFolderPath(sessionId: string): Promise<string> {
    const indexEntry = this.chatIndex.chatsBySessionId[sessionId];
    if (indexEntry && (await folderHasIdentityForSession(indexEntry.folderPath, sessionId))) {
      return indexEntry.folderPath;
    }

    await this.reconcileIndexWithChatFolders();
    const repairedIndexEntry = this.chatIndex.chatsBySessionId[sessionId];
    if (!repairedIndexEntry) {
      throw new Error(`No chat folder found for session ${sessionId}`);
    }
    return repairedIndexEntry.folderPath;
  }

  async getChatSummary(sessionId: string): Promise<ChatSummary> {
    await this.resolveChatFolderPath(sessionId);
    return this.makeChatSummary(this.chatIndex.chatsBySessionId[sessionId]);
  }

  async readMessages(sessionId: string): Promise<ChatMessageRecord[]> {
    const folderPath = await this.resolveChatFolderPath(sessionId);
    let fileContents: string;
    try {
      fileContents = await fs.readFile(path.join(folderPath, messagesFileName), "utf8");
    } catch (error) {
      if (isFileNotFoundError(error)) return [];
      throw error;
    }
    // One damaged line (a crash mid-append, a hand edit) mustn't make the
    // whole chat unopenable: skip it and log it.
    const messages: ChatMessageRecord[] = [];
    for (const [lineIndex, line] of fileContents.split("\n").entries()) {
      if (line.trim().length === 0) continue;
      try {
        messages.push(JSON.parse(line) as ChatMessageRecord);
      } catch {
        console.error(`[chat-store] skipped unreadable line ${lineIndex + 1} of ${path.join(folderPath, messagesFileName)}`);
      }
    }
    return messages;
  }

  async appendMessage(sessionId: string, messageRecord: ChatMessageRecord): Promise<ChatSummary> {
    const folderPath = await this.resolveChatFolderPath(sessionId);
    await fs.appendFile(path.join(folderPath, messagesFileName), JSON.stringify(messageRecord) + "\n");

    const indexEntry = this.chatIndex.chatsBySessionId[sessionId];
    indexEntry.updatedAt = messageRecord.timestamp;
    indexEntry.lastMessagePreview = makeLastMessagePreview(messageRecord);

    // Title the chat after the first thing the user said, like the Claude app does.
    if (indexEntry.generatedTitle === null && messageRecord.role === "user") {
      indexEntry.generatedTitle = makeTitleFromFirstMessage(messageRecord.text);
      await this.updateIdentityFile(folderPath, { generatedTitle: indexEntry.generatedTitle });
    }

    await this.saveChatIndex();
    return this.makeChatSummary(indexEntry);
  }

  /** The user has seen the chat up to now. */
  async markRead(sessionId: string): Promise<ChatSummary> {
    const folderPath = await this.resolveChatFolderPath(sessionId);
    const indexEntry = this.chatIndex.chatsBySessionId[sessionId];
    indexEntry.lastReadAt = new Date().toISOString();
    await this.updateIdentityFile(folderPath, { lastReadAt: indexEntry.lastReadAt });
    await this.saveChatIndex();
    return this.makeChatSummary(indexEntry);
  }

  /**
   * Renames the chat by renaming its folder; the folder name is the title the
   * user sees (see makeChatSummary). Nothing depends on the old name: the
   * index follows the identity file, and Claude Code's transcript is keyed by
   * session ID.
   */
  async renameChat(sessionId: string, requestedTitle: string): Promise<ChatSummary> {
    const currentFolderPath = await this.resolveChatFolderPath(sessionId);
    const folderName = makeSafeFolderName(requestedTitle);
    if (!folderName) throw new Error("A chat name needs at least one letter or number");
    if (path.basename(currentFolderPath) === folderName) {
      return this.makeChatSummary(this.chatIndex.chatsBySessionId[sessionId]);
    }
    const parentDirectory = path.dirname(currentFolderPath);
    let renamedFolderPath: string;
    if (path.basename(currentFolderPath).toLowerCase() === folderName.toLowerCase()) {
      // Only the case changes ("foo" → "Foo"). APFS is case-insensitive, so the
      // name looks taken by the folder itself; rename it directly.
      renamedFolderPath = path.join(parentDirectory, folderName);
    } else {
      renamedFolderPath = await findUnusedPath(parentDirectory, folderName);
    }
    await fs.rename(currentFolderPath, renamedFolderPath);
    this.chatIndex.chatsBySessionId[sessionId].folderPath = renamedFolderPath;
    await this.saveChatIndex();
    return this.makeChatSummary(this.chatIndex.chatsBySessionId[sessionId]);
  }

  /**
   * Moves the chat folder to the user's Trash (recoverable from Finder) and
   * forgets it. Claude Code's own transcript is left alone; it is unreachable
   * without the chat and expires with Claude Code's normal cleanup.
   */
  async deleteChat(sessionId: string): Promise<void> {
    const folderPath = await this.resolveChatFolderPath(sessionId);
    const indexEntry = this.chatIndex.chatsBySessionId[sessionId];
    const trashFolderName = `${(await this.makeChatSummary(indexEntry)).displayTitle} (Cognify chat)`;
    const trashedFolderPath = await findUnusedPath(trashDirectory, makeSafeFolderName(trashFolderName) || sessionId);
    await fs.rename(folderPath, trashedFolderPath);
    delete this.chatIndex.chatsBySessionId[sessionId];
    await this.saveChatIndex();
  }

  /**
   * Moves the chat's folder into another chats folder: a project's chats/
   * (into that project) or the ungrouped chats root (out of any project).
   * The folder keeps its name (" 2" on a clash), so a renamed chat keeps its
   * title. Nothing else needs to follow: the index is updated here, and
   * Claude Code's transcript is keyed by session ID. The bridge closes the
   * chat's Claude session first, so nothing is writing into the folder.
   */
  async moveChat(sessionId: string, destinationChatsDirectory: string): Promise<ChatSummary> {
    await this.throwUnlessScannedChatsDirectory(destinationChatsDirectory);
    const currentFolderPath = await this.resolveChatFolderPath(sessionId);
    const indexEntry = this.chatIndex.chatsBySessionId[sessionId];
    if (path.resolve(path.dirname(currentFolderPath)) === path.resolve(destinationChatsDirectory)) {
      return this.makeChatSummary(indexEntry);
    }
    await fs.mkdir(destinationChatsDirectory, { recursive: true });
    const movedFolderPath = await findUnusedPath(destinationChatsDirectory, path.basename(currentFolderPath));
    await moveFolder(currentFolderPath, movedFolderPath);
    indexEntry.folderPath = movedFolderPath;
    await this.saveChatIndex();
    return this.makeChatSummary(indexEntry);
  }

  async transcriptBackupPath(sessionId: string): Promise<string> {
    return path.join(await this.resolveChatFolderPath(sessionId), transcriptBackupFileName);
  }

  /**
   * Scans every chats folder (the ungrouped root and each project's chats/)
   * for identity files and makes the index agree with what is actually on disk:
   * - renamed or moved folders get their new path (a renamed project moves all its chats),
   * - folders that appeared (e.g. index deleted) are added,
   * - entries whose folder vanished entirely are dropped from the index
   *   (their data is gone with the folder, so there is nothing to point at).
   * A chat folder copied in Finder has the same session ID twice: the indexed
   * copy stays the chat (the other is logged and left alone), so the chat
   * doesn't flip between the two on every scan.
   */
  private async reconcileIndexWithChatFolders(): Promise<void> {
    const folderPathsBySessionId = new Map<string, Array<{ folderPath: string; identity: ChatIdentityFile }>>();
    for (const chatsDirectory of await this.listScannedChatsDirectories()) {
      let folderEntries: Dirent[];
      try {
        folderEntries = await fs.readdir(chatsDirectory, { withFileTypes: true });
      } catch (error) {
        if (isFileNotFoundError(error)) continue;
        throw error;
      }
      for (const folderEntry of folderEntries) {
        if (!folderEntry.isDirectory()) continue;
        const folderPath = path.join(chatsDirectory, folderEntry.name);
        const identity = await readIdentityFile(folderPath);
        if (!identity) continue;
        const foldersForSession = folderPathsBySessionId.get(identity.sessionId) ?? [];
        foldersForSession.push({ folderPath, identity });
        folderPathsBySessionId.set(identity.sessionId, foldersForSession);
      }
    }

    let indexChanged = false;
    for (const [sessionId, foldersForSession] of folderPathsBySessionId) {
      const existingIndexEntry = this.chatIndex.chatsBySessionId[sessionId];
      const { folderPath, identity } =
        foldersForSession.find((candidate) => candidate.folderPath === existingIndexEntry?.folderPath) ?? foldersForSession[0];
      if (foldersForSession.length > 1) {
        console.error(
          `[chat-store] chat ${sessionId} is in ${foldersForSession.length} folders (copied?); using ${folderPath}, ignoring ` +
            foldersForSession.filter((candidate) => candidate.folderPath !== folderPath).map((candidate) => candidate.folderPath).join(", "),
        );
      }

      if (!existingIndexEntry) {
        const lastMessagePreview = await readLastMessagePreview(folderPath);
        this.chatIndex.chatsBySessionId[identity.sessionId] = {
          sessionId: identity.sessionId,
          folderPath,
          createdAt: identity.createdAt,
          updatedAt: await lastModifiedTimeOfChatFolder(folderPath, identity.createdAt),
          generatedTitle: identity.generatedTitle,
          lastReadAt: identity.lastReadAt ?? lastMessagePreview.lastMessageAt ?? identity.createdAt,
          lastMessagePreview,
        };
        indexChanged = true;
      } else if (existingIndexEntry.folderPath !== folderPath) {
        existingIndexEntry.folderPath = folderPath;
        indexChanged = true;
      }
    }

    for (const sessionId of Object.keys(this.chatIndex.chatsBySessionId)) {
      if (!folderPathsBySessionId.has(sessionId)) {
        delete this.chatIndex.chatsBySessionId[sessionId];
        indexChanged = true;
      }
    }

    if (indexChanged) await this.saveChatIndex();
  }

  /** The ungrouped chats root, then every `<projects>/<project>/chats` that exists. */
  private async listScannedChatsDirectories(): Promise<string[]> {
    const chatsDirectories = [this.chatsRootDirectory];
    let projectFolderEntries: Dirent[] = [];
    try {
      projectFolderEntries = await fs.readdir(this.projectsRootDirectory, { withFileTypes: true });
    } catch (error) {
      if (!isFileNotFoundError(error)) throw error;
    }
    for (const projectFolderEntry of projectFolderEntries) {
      if (!projectFolderEntry.isDirectory() || projectFolderEntry.name.startsWith(".")) continue;
      chatsDirectories.push(path.join(this.projectsRootDirectory, projectFolderEntry.name, projectChatsFolderName));
    }
    return chatsDirectories;
  }

  /**
   * A chat may only be created in or moved to a folder the rescan looks in;
   * anywhere else, the next scan wouldn't find it and the chat would be
   * dropped. A project's chats folder also needs its project folder to exist
   * already (creating it here would make a project folder with no identity).
   */
  private async throwUnlessScannedChatsDirectory(chatsDirectory: string): Promise<void> {
    const resolvedDirectory = path.resolve(chatsDirectory);
    if (resolvedDirectory === path.resolve(this.chatsRootDirectory)) return;
    const projectFolderPath = path.dirname(resolvedDirectory);
    const isProjectChatsFolder =
      path.basename(resolvedDirectory) === projectChatsFolderName &&
      path.dirname(projectFolderPath) === path.resolve(this.projectsRootDirectory) &&
      !path.basename(projectFolderPath).startsWith(".");
    if (!isProjectChatsFolder) {
      throw new Error(`Chats can only live in ${this.chatsRootDirectory} or a project's chats folder, not ${chatsDirectory}`);
    }
    try {
      await fs.access(projectFolderPath);
    } catch {
      throw new Error(`No subject folder at ${projectFolderPath}`);
    }
  }

  private async updateIdentityFile(folderPath: string, changes: Partial<ChatIdentityFile>): Promise<void> {
    const identity = await readIdentityFile(folderPath);
    if (!identity) return;
    await writeJsonFileAtomically(path.join(folderPath, identityFileName), { ...identity, ...changes });
  }

  private async saveChatIndex(): Promise<void> {
    await writeJsonFileAtomically(this.chatIndexFilePath, this.chatIndex);
  }

  private async makeChatSummary(indexEntry: ChatIndexEntry): Promise<ChatSummary> {
    const folderName = path.basename(indexEntry.folderPath);
    const userRenamedFolder = folderName !== indexEntry.sessionId;
    const lastMessagePreview = indexEntry.lastMessagePreview ?? {
      previewText: null,
      lastMessageRole: null,
      lastMessageAt: null,
    };
    return {
      sessionId: indexEntry.sessionId,
      displayTitle: userRenamedFolder ? folderName : (indexEntry.generatedTitle ?? "New chat"),
      folderPath: indexEntry.folderPath,
      createdAt: indexEntry.createdAt,
      updatedAt: indexEntry.updatedAt,
      ...lastMessagePreview,
      lastReadAt: indexEntry.lastReadAt ?? indexEntry.createdAt,
      latestScreenshotPath: await findLatestScreenshotImagePath(indexEntry.folderPath).catch(() => null),
      // From where the folder is: a project's chats/ means that project.
      projectId: this.projectIdForChatFolder(indexEntry.folderPath),
    };
  }
}

// MARK: - File helpers

async function readChatIndexFromDisk(chatIndexFilePath: string): Promise<ChatIndexFile> {
  try {
    const parsedIndex = JSON.parse(await fs.readFile(chatIndexFilePath, "utf8")) as ChatIndexFile;
    if (parsedIndex.formatVersion === 1 && parsedIndex.chatsBySessionId) return parsedIndex;
  } catch (error) {
    if (!isFileNotFoundError(error)) {
      // A corrupt index is not fatal: the folder scan rebuilds it completely.
      console.error(`[chat-store] chat index unreadable, rebuilding from folders: ${String(error)}`);
    }
  }
  return { formatVersion: 1, chatsBySessionId: {} };
}

async function readIdentityFile(folderPath: string): Promise<ChatIdentityFile | null> {
  try {
    const identity = JSON.parse(await fs.readFile(path.join(folderPath, identityFileName), "utf8"));
    if (identity && typeof identity.sessionId === "string") return identity as ChatIdentityFile;
  } catch {
    // Not a chat folder (or a damaged identity file); skip it.
  }
  return null;
}

async function folderHasIdentityForSession(folderPath: string, sessionId: string): Promise<boolean> {
  const identity = await readIdentityFile(folderPath);
  return identity?.sessionId === sessionId;
}

async function lastModifiedTimeOfChatFolder(folderPath: string, fallbackTimestamp: string): Promise<string> {
  try {
    const messagesFileStats = await fs.stat(path.join(folderPath, messagesFileName));
    return messagesFileStats.mtime.toISOString();
  } catch {
    return fallbackTimestamp;
  }
}

/** Write to a temp file then rename, so a crash mid-write never leaves a half-written JSON file. */
export async function writeJsonFileAtomically(filePath: string, value: unknown): Promise<void> {
  // Unique temp name: several commands can save the index concurrently.
  const temporaryFilePath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFilePath, JSON.stringify(value, null, 2));
  await fs.rename(temporaryFilePath, filePath);
}

export function isFileNotFoundError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function makeLastMessagePreview(messageRecord: ChatMessageRecord): LastMessagePreview {
  return {
    previewText: makePreviewText(messageRecord.text),
    lastMessageRole: messageRecord.role,
    lastMessageAt: messageRecord.timestamp,
  };
}

/** One line of plain text: markdown markers and line breaks removed. */
function makePreviewText(messageText: string): string | null {
  const plainText = messageText
    .replace(/```[\s\S]*?```/g, " code ")
    // Maths reads as words in a one-line preview ("$x^2$" → "x²").
    .replace(/\$\$?([^$\n]+?)\$\$?/g, (written, latex: string) => (/[\\^_=a-z]/i.test(latex) && !/^\s|\s$/.test(latex) ? readableLabel(`$${latex}$`) : written))
    .replace(/[`*_#>]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (plainText.length === 0) return null;
  const maximumPreviewLength = 160;
  return plainText.length <= maximumPreviewLength ? plainText : plainText.slice(0, maximumPreviewLength - 1).trimEnd() + "…";
}

async function readLastMessagePreview(folderPath: string): Promise<LastMessagePreview> {
  try {
    const messageLines = (await fs.readFile(path.join(folderPath, messagesFileName), "utf8"))
      .split("\n")
      .filter((line) => line.trim().length > 0);
    const lastLine = messageLines[messageLines.length - 1];
    if (lastLine) return makeLastMessagePreview(JSON.parse(lastLine) as ChatMessageRecord);
  } catch {
    // No messages yet (or an unreadable log): no preview.
  }
  return { previewText: null, lastMessageRole: null, lastMessageAt: null };
}

/** A title made safe as a folder name: no path separators or characters Finder dislikes. */
export function makeSafeFolderName(title: string): string {
  return title
    .replace(/[\/:\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .trim();
}

/** `<directory>/<name>`, or `<name> 2`, `<name> 3`… when taken. */
export async function findUnusedPath(directory: string, name: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const candidatePath = path.join(directory, attempt === 1 ? name : `${name} ${attempt}`);
    try {
      await fs.access(candidatePath);
    } catch {
      return candidatePath;
    }
  }
}

/**
 * Renames the folder into place. Both ends are normally on one volume
 * (~/Documents/Cognify), but a projects root on another disk (an override)
 * needs a copy and delete instead.
 */
async function moveFolder(sourceFolderPath: string, destinationFolderPath: string): Promise<void> {
  try {
    await fs.rename(sourceFolderPath, destinationFolderPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "EXDEV") throw error;
    await fs.cp(sourceFolderPath, destinationFolderPath, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    await fs.rm(sourceFolderPath, { recursive: true, force: true });
  }
}

function makeTitleFromFirstMessage(messageText: string): string {
  const singleLineText = messageText.replace(/\s+/g, " ").trim();
  const maximumTitleLength = 60;
  if (singleLineText.length <= maximumTitleLength) return singleLineText;
  return singleLineText.slice(0, maximumTitleLength - 1).trimEnd() + "…";
}
