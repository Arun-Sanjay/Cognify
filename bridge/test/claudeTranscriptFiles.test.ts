// Offline tests for finding Claude Code transcripts: the bridge must never
// adopt a transcript that belongs to another working directory (another app,
// a harness run, the user's own Claude Code). On 2026-11-12 a harness replay
// that reused a real chat's session ID found the user's real transcript in
// another project folder, and Claude Code appended to it.
//
// Everything runs in a throwaway folder. bridgePaths reads its locations from
// the environment when it is first imported, so the environment is set before
// the dynamic imports below, and the paths are checked before any file is
// written. node --test runs each test file in its own process, so this
// environment doesn't leak into other tests.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const temporaryRootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-transcripts-test-"));
const temporaryClaudeConfigDirectory = path.join(temporaryRootDirectory, "claude-config");
// The app support folder is reached through a symlink, so the working
// directory "as given" and "after realpath" differ, as /var vs /private/var does.
const realAppSupportDirectory = path.join(temporaryRootDirectory, "real app support");
const symlinkedAppSupportDirectory = path.join(temporaryRootDirectory, "app support link");
await fs.mkdir(path.join(realAppSupportDirectory, "claude-workspace"), { recursive: true });
await fs.symlink(realAppSupportDirectory, symlinkedAppSupportDirectory);

process.env.CLAUDE_CONFIG_DIR = temporaryClaudeConfigDirectory;
process.env.COGNIFY_APP_SUPPORT_DIRECTORY = symlinkedAppSupportDirectory;
process.env.COGNIFY_CHATS_DIRECTORY = path.join(temporaryRootDirectory, "chats");
process.env.COGNIFY_PROJECTS_DIRECTORY = path.join(temporaryRootDirectory, "projects");
process.env.COGNIFY_TRASH_DIRECTORY = path.join(temporaryRootDirectory, "trash");

const bridgePaths = await import("../src/bridgePaths.js");
const {
  backUpTranscript,
  ensureTranscriptAvailableForResume,
  expectedTranscriptPath,
  findFirstRecordedWorkingDirectory,
  findLiveTranscriptPath,
} = await import("../src/claudeTranscriptFiles.js");

// Never touch the real ~/.claude: stop here if the overrides didn't take.
assert.equal(bridgePaths.claudeConfigDirectory, temporaryClaudeConfigDirectory);
assert.equal(bridgePaths.claudeSessionWorkingDirectory, path.join(symlinkedAppSupportDirectory, "claude-workspace"));

after(async () => {
  await fs.rm(temporaryRootDirectory, { recursive: true, force: true });
});

const workingDirectoryAsGiven = bridgePaths.claudeSessionWorkingDirectory;
const workingDirectoryResolved = await fs.realpath(workingDirectoryAsGiven);
/** Another app's workspace (only ever written into transcripts as text; nothing is created there). */
const otherAppWorkingDirectory = path.join(temporaryRootDirectory, "Curzor app support", "claude-workspace");
const projectsDirectory = path.join(temporaryClaudeConfigDirectory, "projects");

/** Writes a transcript shaped like Claude Code's: a summary entry without "cwd", then message entries with it. */
async function writeTranscript(projectFolderPath: string, sessionId: string, recordedWorkingDirectory: string | null): Promise<string> {
  const workingDirectoryField = recordedWorkingDirectory === null ? {} : { cwd: recordedWorkingDirectory };
  const transcriptEntries = [
    { type: "summary", summary: "Talking about colours", leafUuid: randomUUID() },
    {
      parentUuid: null,
      isSidechain: false,
      userType: "external",
      ...workingDirectoryField,
      sessionId,
      type: "user",
      message: { role: "user", content: "my favourite colour is teal" },
      uuid: randomUUID(),
    },
    { ...workingDirectoryField, sessionId, type: "assistant", message: { role: "assistant", content: "teal, nice" } },
  ];
  await fs.mkdir(projectFolderPath, { recursive: true });
  const transcriptPath = path.join(projectFolderPath, `${sessionId}.jsonl`);
  await fs.writeFile(transcriptPath, transcriptEntries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return transcriptPath;
}

test("the expected folder's transcript wins, then only a same-workspace one under another folder name, never another workspace's", async () => {
  const sessionId = randomUUID();
  const expectedPath = await expectedTranscriptPath(sessionId);
  assert.equal(path.dirname(path.dirname(expectedPath)), projectsDirectory);
  assert.equal(path.basename(path.dirname(expectedPath)), workingDirectoryResolved.replace(/[^a-zA-Z0-9]/g, "-"));

  await writeTranscript(path.dirname(expectedPath), sessionId, workingDirectoryResolved);
  const otherWorkspaceTranscriptPath = await writeTranscript(
    path.join(projectsDirectory, "-Users-someone-Library-Application-Support-Curzor-claude-workspace"),
    sessionId,
    otherAppWorkingDirectory,
  );
  const differentlyEncodedTranscriptPath = await writeTranscript(
    path.join(projectsDirectory, "a-differently-encoded-name-for-our-workspace"),
    sessionId,
    workingDirectoryResolved,
  );

  assert.equal(await findLiveTranscriptPath(sessionId), expectedPath);

  await fs.rm(expectedPath);
  assert.equal(await findLiveTranscriptPath(sessionId), differentlyEncodedTranscriptPath);

  await fs.rm(differentlyEncodedTranscriptPath);
  assert.equal(await findLiveTranscriptPath(sessionId), null);
  // Still there, untouched: the scan only reads it.
  assert.ok(await fs.stat(otherWorkspaceTranscriptPath));
});

test("a transcript recording our working directory as given (not symlink-resolved) is ours", async () => {
  const sessionId = randomUUID();
  const transcriptPath = await writeTranscript(path.join(projectsDirectory, "unresolved-workspace-path"), sessionId, workingDirectoryAsGiven);
  assert.notEqual(workingDirectoryAsGiven, workingDirectoryResolved);
  assert.equal(await findLiveTranscriptPath(sessionId), transcriptPath);
});

test("a transcript whose start records no working directory is not adopted", async () => {
  const sessionIdWithoutWorkingDirectory = randomUUID();
  await writeTranscript(path.join(projectsDirectory, "no-cwd-anywhere"), sessionIdWithoutWorkingDirectory, null);
  assert.equal(await findLiveTranscriptPath(sessionIdWithoutWorkingDirectory), null);

  // Our working directory, but only after 300 KB of entries without one: past what we read.
  const sessionIdWithLateWorkingDirectory = randomUUID();
  const lateWorkingDirectoryFolderPath = path.join(projectsDirectory, "cwd-too-late");
  await fs.mkdir(lateWorkingDirectoryFolderPath, { recursive: true });
  const entriesWithoutWorkingDirectory = Array.from({ length: 300 }, () =>
    JSON.stringify({ type: "file-history-snapshot", padding: "x".repeat(1024) }),
  );
  await fs.writeFile(
    path.join(lateWorkingDirectoryFolderPath, `${sessionIdWithLateWorkingDirectory}.jsonl`),
    [...entriesWithoutWorkingDirectory, JSON.stringify({ cwd: workingDirectoryResolved, type: "user" })].join("\n") + "\n",
  );
  assert.equal(await findLiveTranscriptPath(sessionIdWithLateWorkingDirectory), null);
});

test("a first message bigger than the read limit (a screenshot) still shows its working directory", async () => {
  const sessionId = randomUUID();
  const projectFolderPath = path.join(projectsDirectory, "big-first-message");
  await fs.mkdir(projectFolderPath, { recursive: true });
  const firstMessageWithScreenshot = JSON.stringify({
    parentUuid: null,
    cwd: workingDirectoryResolved,
    sessionId,
    type: "user",
    message: { role: "user", content: [{ type: "image", source: { type: "base64", data: "A".repeat(400 * 1024) } }] },
  });
  const transcriptPath = path.join(projectFolderPath, `${sessionId}.jsonl`);
  await fs.writeFile(transcriptPath, firstMessageWithScreenshot + "\n");
  assert.equal(await findLiveTranscriptPath(sessionId), transcriptPath);
});

test("backup and resume ignore another workspace's transcript with the same session ID", async () => {
  const sessionId = randomUUID();
  const otherWorkspaceTranscriptPath = await writeTranscript(
    path.join(projectsDirectory, "another-workspace"),
    sessionId,
    otherAppWorkingDirectory,
  );
  const otherWorkspaceTranscriptBefore = await fs.readFile(otherWorkspaceTranscriptPath, "utf8");
  const chatFolderPath = path.join(temporaryRootDirectory, "chats", sessionId);
  await fs.mkdir(chatFolderPath, { recursive: true });
  const backupFilePath = path.join(chatFolderPath, "transcript-backup.jsonl");

  // No copy of the other workspace's chat lands in ours.
  assert.equal(await backUpTranscript(sessionId, backupFilePath), false);
  await assert.rejects(fs.access(backupFilePath));

  // Nothing of ours to resume, so the chat starts fresh instead of resuming theirs.
  assert.equal(await ensureTranscriptAvailableForResume(sessionId, backupFilePath), "no_transcript_exists");

  // With a backup of our own, it goes back into our folder, not theirs.
  await fs.writeFile(backupFilePath, '{"cwd":"ours","type":"user"}\n');
  assert.equal(await ensureTranscriptAvailableForResume(sessionId, backupFilePath), "restored_from_backup");
  const expectedPath = await expectedTranscriptPath(sessionId);
  assert.equal(await fs.readFile(expectedPath, "utf8"), '{"cwd":"ours","type":"user"}\n');
  assert.equal(await findLiveTranscriptPath(sessionId), expectedPath);
  assert.equal(await fs.readFile(otherWorkspaceTranscriptPath, "utf8"), otherWorkspaceTranscriptBefore);
});

test("only a top-level cwd counts, except in a line cut off at the read limit", () => {
  const quotedInMessage = JSON.stringify({ type: "user", message: { content: 'set "cwd":"/somewhere/else"' } });
  const topLevel = JSON.stringify({ cwd: "/Users/someone/café workspace", type: "user" });
  assert.equal(findFirstRecordedWorkingDirectory(`${quotedInMessage}\n${topLevel}\n`), "/Users/someone/café workspace");

  const nestedOnly = JSON.stringify({ type: "tool_result", toolUseResult: { cwd: "/nested" } });
  assert.equal(findFirstRecordedWorkingDirectory(`${nestedOnly}\n`), null);

  const cutOff = JSON.stringify({ cwd: '/Users/someone/the "odd" dir', type: "user", message: { content: "long" } }).slice(0, -20);
  assert.equal(findFirstRecordedWorkingDirectory(cutOff), '/Users/someone/the "odd" dir');

  // In a cut-off line too, a "cwd" inside a message's text is escaped, so it isn't taken for the key.
  const cutOffWithQuotedText = quotedInMessage.slice(0, -5);
  assert.equal(findFirstRecordedWorkingDirectory(cutOffWithQuotedText), null);

  const cutInsideTheWorkingDirectory = '{"parentUuid":null,"cwd":"/Users/some';
  assert.equal(findFirstRecordedWorkingDirectory(cutInsideTheWorkingDirectory), null);
  assert.equal(findFirstRecordedWorkingDirectory(""), null);
});
