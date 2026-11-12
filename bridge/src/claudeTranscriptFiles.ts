// Keeps Claude Code's session transcripts safe from its automatic cleanup.
//
// Claude Code stores each session at
//   ~/.claude/projects/<encoded working directory>/<sessionId>.jsonl
// and deletes transcripts older than `cleanupPeriodDays` (default 30, and 0
// is rejected, so cleanup cannot be switched off). We raise that period via
// flag settings, but the real guarantee is this file: after every turn we
// copy the transcript into the chat folder, and before resuming a session we
// put the backup back if Claude Code has deleted the original.

import fs from "node:fs/promises";
import path from "node:path";
import { claudeConfigDirectory, claudeSessionWorkingDirectory } from "./bridgePaths.js";
import { isFileNotFoundError } from "./chatStore.js";

/** Matches Claude Code's project folder naming: every non-alphanumeric character becomes "-". */
function encodeWorkingDirectoryForProjectFolder(workingDirectory: string): string {
  return workingDirectory.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Where Claude Code writes the transcript for a session started from our
 * fixed working directory. Claude Code resolves symlinks in the working
 * directory first (verified: /var/... is stored as /private/var/...), so we do too.
 */
export async function expectedTranscriptPath(sessionId: string): Promise<string> {
  const resolvedWorkingDirectory = await fs.realpath(claudeSessionWorkingDirectory).catch(() => claudeSessionWorkingDirectory);
  return path.join(
    claudeConfigDirectory,
    "projects",
    encodeWorkingDirectoryForProjectFolder(resolvedWorkingDirectory),
    `${sessionId}.jsonl`,
  );
}

/**
 * Finds the live transcript for a session. Checks the expected location
 * first, then every project folder, in case Claude Code's folder-name
 * encoding ever differs from ours.
 */
export async function findLiveTranscriptPath(sessionId: string): Promise<string | null> {
  const expectedPath = await expectedTranscriptPath(sessionId);
  if (await fileExists(expectedPath)) return expectedPath;

  const projectsDirectory = path.join(claudeConfigDirectory, "projects");
  let projectFolderNames: string[];
  try {
    projectFolderNames = await fs.readdir(projectsDirectory);
  } catch (error) {
    if (isFileNotFoundError(error)) return null;
    throw error;
  }
  for (const projectFolderName of projectFolderNames) {
    const candidatePath = path.join(projectsDirectory, projectFolderName, `${sessionId}.jsonl`);
    if (await fileExists(candidatePath)) return candidatePath;
  }
  return null;
}

/** Copies the live transcript into the chat folder. Safe to call when there is no transcript yet. */
export async function backUpTranscript(sessionId: string, backupFilePath: string): Promise<boolean> {
  const liveTranscriptPath = await findLiveTranscriptPath(sessionId);
  if (!liveTranscriptPath) return false;
  // Unique: switching chats mid-reply backs the same chat up twice at once.
  const temporaryBackupPath = `${backupFilePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.copyFile(liveTranscriptPath, temporaryBackupPath);
  await fs.rename(temporaryBackupPath, backupFilePath);
  return true;
}

export type TranscriptAvailability =
  /** Claude Code still has the transcript; resume normally. */
  | "live_transcript_present"
  /** Claude Code had deleted it; we copied our backup back into place. */
  | "restored_from_backup"
  /** The chat never completed a turn, so there is nothing to resume yet. */
  | "no_transcript_exists";

/** Makes sure a resumable transcript exists before we ask the SDK to resume. */
export async function ensureTranscriptAvailableForResume(
  sessionId: string,
  backupFilePath: string,
): Promise<TranscriptAvailability> {
  if (await findLiveTranscriptPath(sessionId)) return "live_transcript_present";
  if (!(await fileExists(backupFilePath))) return "no_transcript_exists";

  const restoredTranscriptPath = await expectedTranscriptPath(sessionId);
  await fs.mkdir(path.dirname(restoredTranscriptPath), { recursive: true });
  await fs.copyFile(backupFilePath, restoredTranscriptPath);
  console.error(`[transcripts] restored transcript for ${sessionId} from chat-folder backup`);
  return "restored_from_backup";
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
