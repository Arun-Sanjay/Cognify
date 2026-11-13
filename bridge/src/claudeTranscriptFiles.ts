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
 * The project folder where Claude Code writes the transcripts of sessions
 * started in `workingDirectory`. Claude Code resolves symlinks in the working
 * directory first (verified: /var/... is stored as /private/var/...), so we do too.
 * The harness uses it too, so it only ever touches its own bridge's transcripts.
 */
export async function transcriptFolderForWorkingDirectory(
  workingDirectory: string,
  configDirectory: string = claudeConfigDirectory,
): Promise<string> {
  const resolvedWorkingDirectory = await fs.realpath(workingDirectory).catch(() => workingDirectory);
  return path.join(configDirectory, "projects", encodeWorkingDirectoryForProjectFolder(resolvedWorkingDirectory));
}

/** Where Claude Code writes the transcript for a session started from our fixed working directory. */
export async function expectedTranscriptPath(sessionId: string): Promise<string> {
  return path.join(await transcriptFolderForWorkingDirectory(claudeSessionWorkingDirectory), `${sessionId}.jsonl`);
}

/**
 * Finds the live transcript for a session started from our working directory.
 * Checks the expected location first, then every project folder, in case
 * Claude Code's folder-name encoding ever differs from ours.
 *
 * A transcript found by that scan counts only if it records our working
 * directory as its "cwd". On 2026-11-12 a harness replay that reused a real
 * chat's session ID (from its own throwaway working directory) found the
 * user's real transcript in another project folder this way: the session
 * resumed it, and Claude Code appended 15 lines to the user's real chat.
 * Cognify and Curzor also share ~/.claude, so without this check one app
 * could adopt the other's transcript. Never finding a foreign transcript is
 * safe: Claude Code's own "session ID is already in use" check only looks in
 * the current working directory's project folder (checked in the SDK 0.3.299
 * binary), so the session is created fresh in ours.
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
  let ourWorkingDirectoryForms: ReadonlySet<string> | null = null;
  for (const projectFolderName of projectFolderNames) {
    const candidatePath = path.join(projectsDirectory, projectFolderName, `${sessionId}.jsonl`);
    if (!(await fileExists(candidatePath))) continue;
    ourWorkingDirectoryForms ??= await readOurWorkingDirectoryForms();
    const recordedWorkingDirectory = await readRecordedWorkingDirectory(candidatePath);
    const recordsOurWorkingDirectory =
      recordedWorkingDirectory !== null &&
      path.isAbsolute(recordedWorkingDirectory) &&
      ourWorkingDirectoryForms.has(path.resolve(recordedWorkingDirectory));
    if (recordsOurWorkingDirectory) return candidatePath;
    console.error(
      `[transcripts] ignored a transcript for ${sessionId} in ${projectFolderName}: it does not record this bridge's working directory`,
    );
  }
  return null;
}

/**
 * Our working directory as configured and with symlinks resolved. Claude Code
 * records the resolved one (/private/var/..., not /var/...), but either means us.
 */
async function readOurWorkingDirectoryForms(): Promise<ReadonlySet<string>> {
  const workingDirectoryForms = new Set([path.resolve(claudeSessionWorkingDirectory)]);
  const resolvedWorkingDirectory = await fs.realpath(claudeSessionWorkingDirectory).catch(() => null);
  if (resolvedWorkingDirectory) workingDirectoryForms.add(resolvedWorkingDirectory);
  return workingDirectoryForms;
}

/**
 * How much of a transcript we read to learn its working directory. Transcripts
 * can be 10 MB or more, and "cwd" is in the first message entry, so the start
 * of the file is enough.
 */
const transcriptStartByteCountToRead = 256 * 1024;

/** The first working directory the transcript records, or null if its start records none (or can't be read). */
async function readRecordedWorkingDirectory(transcriptPath: string): Promise<string | null> {
  try {
    const transcriptFile = await fs.open(transcriptPath, "r");
    try {
      const transcriptStartBuffer = Buffer.alloc(transcriptStartByteCountToRead);
      const { bytesRead } = await transcriptFile.read(transcriptStartBuffer, 0, transcriptStartBuffer.length, 0);
      return findFirstRecordedWorkingDirectory(transcriptStartBuffer.toString("utf8", 0, bytesRead));
    } finally {
      await transcriptFile.close();
    }
  } catch (error) {
    // A transcript we can't read is one we can't prove is ours.
    if (!isFileNotFoundError(error)) console.error(`[transcripts] could not read ${transcriptPath}: ${String(error)}`);
    return null;
  }
}

/**
 * The first "cwd" in the start of a Claude Code transcript (JSONL). Message
 * entries carry a top-level "cwd"; entries before the first message (summaries,
 * file-history snapshots) may not, so this keeps looking.
 *
 * Whole lines are parsed, so only a top-level "cwd" counts. A line that doesn't
 * parse is usually the last one, cut off at the read limit (a first message
 * with a screenshot can be bigger than that); there we look for the key in the
 * raw text. Claude Code writes "cwd" before "message", and inside a JSON string
 * every quote is escaped, so `"cwd":"` can only be a real key.
 */
export function findFirstRecordedWorkingDirectory(transcriptStartText: string): string | null {
  for (const transcriptLine of transcriptStartText.split("\n")) {
    if (transcriptLine.trim() === "") continue;
    let transcriptEntry: unknown;
    try {
      transcriptEntry = JSON.parse(transcriptLine);
    } catch {
      const rawWorkingDirectoryMatch = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(transcriptLine);
      if (!rawWorkingDirectoryMatch) continue;
      try {
        return JSON.parse(`"${rawWorkingDirectoryMatch[1]}"`) as string;
      } catch {
        continue;
      }
    }
    if (typeof transcriptEntry === "object" && transcriptEntry !== null && "cwd" in transcriptEntry) {
      const recordedWorkingDirectory = transcriptEntry.cwd;
      if (typeof recordedWorkingDirectory === "string") return recordedWorkingDirectory;
    }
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
