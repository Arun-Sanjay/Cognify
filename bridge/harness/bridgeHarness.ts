// End-to-end harness for the bridge, run without the Swift app.
//
//   npm run harness                 run every check
//   npm run harness -- latency      only the per-model latency measurement
//   npm run harness -- persona      sample conversation per model, printed for reading
//   npm run harness -- screenshots  only the screenshot and pointing checks (fake displays)
//   npm run harness -- guide        only the Quick Step Guide checks
//   npm run harness -- probe        one question against your own screenshot, reply printed
//                                   split at each point. Set COGNIFY_PROBE_IMAGE (any image),
//                                   COGNIFY_PROBE_TEXT, and optionally COGNIFY_PROBE_MODE (voice|typed).
//   npm run harness -- projects     a project with the fixture materials: indexing, cited answers
//                                   (typed and voice), queue_prep, moving a chat in and out
//   npm run harness -- lessons      a hand-written lesson played in a project chat: lesson turns
//                                   with the board, push-to-talk mid-unit, a check, a restart
//   npm run harness -- prep         a real Opus prep with the plan checked first (10–25 minutes;
//                                   not part of the full run)
//   npm run harness -- tutor        scripted students in real tutor sessions (tutorAudit.ts, real
//                                   Claude): COGNIFY_TUTOR_AUDIT_STUDENTS (default 2, at most 50),
//                                   COGNIFY_TUTOR_AUDIT_GRAPH (default the repo's graph when it's
//                                   ready, else the test fixture), COGNIFY_TUTOR_AUDIT_ROUTE (the route
//                                   every student enrols on, e.g. a lateral-entry one; default the
//                                   graph's first). Not part of the full run. Offline (scripted Claude,
//                                   no subscription): node dist/harness/tutorAudit.js [--route <routeId>]
//
// It spawns the real bridge (dist/src/main.js) exactly as the app does, but
// points its chat folders and app-support directory at a throwaway directory,
// so your real chats are never touched. Claude calls go to your Claude
// subscription login like the app's do.

import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { layoutCanvas, rectsOverlap } from "../src/canvasLayout.js";
import { currentClaudeAuthentication, expectedApiKeySource } from "../src/claudeAuthentication.js";
import { transcriptFolderForWorkingDirectory } from "../src/claudeTranscriptFiles.js";
import { validateLesson } from "../src/prep/lessonSchema.js";
import { readLearningGraphFile } from "../src/learning/learningRuntime.js";
import { fixtureGraphPath, renderAuditMarkdown, repositoryGraphPath, runTutorAudit } from "./tutorAudit.js";

const bridgeEntryPointPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/main.js");
/** Fake screenshots (see makeScreenshotFixtures.swift); dist/harness → harness/fixtures. */
const screenshotFixturesDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../harness/fixtures");

type IncomingLine = { type: "reply" | "event"; [key: string]: any };

class BridgeHarnessClient {
  private readonly bridgeProcess: ChildProcessWithoutNullStreams;
  private readonly pendingRepliesByRequestId = new Map<string, (reply: IncomingLine) => void>();
  private readonly eventListeners = new Set<(event: IncomingLine) => void>();
  readonly readyPromise: Promise<void>;
  /** Plays the app's part in take_screenshot: returns the screen set to hand back, or an error message. */
  screenCaptureResponder: (() => Promise<{ screenSet?: unknown; errorMessage?: string }>) | null = null;

  constructor(environment: NodeJS.ProcessEnv) {
    this.bridgeProcess = spawn(process.execPath, [bridgeEntryPointPath], { env: environment });
    this.bridgeProcess.stderr.on("data", (chunk) => {
      const stderrText = String(chunk);
      if (process.env.HARNESS_VERBOSE || stderrText.includes("WARNING") || stderrText.includes("[latency]")) {
        process.stderr.write(`    bridge: ${stderrText}`);
      }
    });

    let markReady: () => void;
    this.readyPromise = new Promise((resolve) => (markReady = resolve));
    createInterface({ input: this.bridgeProcess.stdout }).on("line", (line) => {
      const incomingLine = JSON.parse(line) as IncomingLine;
      if (incomingLine.type === "reply") {
        this.pendingRepliesByRequestId.get(incomingLine.requestId)?.(incomingLine);
        this.pendingRepliesByRequestId.delete(incomingLine.requestId);
      } else {
        if (incomingLine.event === "ready") markReady();
        if (incomingLine.event === "capture_screens_requested") {
          const responder = this.screenCaptureResponder ?? (async () => ({ errorMessage: "No screens in the harness" }));
          void responder().then((captureResult) =>
            this.request({ type: "screens_captured", captureRequestId: incomingLine.captureRequestId, ...captureResult }),
          );
        }
        for (const eventListener of this.eventListeners) eventListener(incomingLine);
      }
    });
  }

  async request(command: Record<string, unknown>): Promise<any> {
    const requestId = randomUUID();
    const reply = await new Promise<IncomingLine>((resolve) => {
      this.pendingRepliesByRequestId.set(requestId, resolve);
      this.bridgeProcess.stdin.write(JSON.stringify({ ...command, requestId }) + "\n");
    });
    if (!reply.ok) throw new Error(`${String(command.type)} failed: ${reply.error}`);
    return reply.data;
  }

  /** Sends a message and collects its streamed reply until turn_finished. */
  addEventListener(eventListener: (event: IncomingLine) => void): void {
    this.eventListeners.add(eventListener);
  }

  async sendMessageAndCollectReply(params: {
    sessionId: string;
    text: string;
    inputMode: "voice" | "typed";
    attachedScreenSets?: unknown[];
    aboutStepId?: string;
    turnId?: string;
    interruptedReplyHeardText?: string;
    canvasState?: { openCanvasNumber: number | null; appliedClaudeElementIds: string[] };
    onFirstDelta?: () => void;
    /** Every event of the turn as it arrives (to interrupt at a chosen moment). */
    onTurnEvent?: (event: IncomingLine) => void;
  }): Promise<{ textDeltaCount: number; streamedText: string; finishedEvent: IncomingLine; turnEvents: IncomingLine[] }> {
    let textDeltaCount = 0;
    let streamedText = "";
    const turnEvents: IncomingLine[] = [];
    let turnId: string | null = null;
    const eventsBeforeTurnIdKnown: IncomingLine[] = [];

    const finishedEvent = await new Promise<IncomingLine>((resolve) => {
      const handleTurnEvent = (event: IncomingLine) => {
        turnEvents.push(event);
        params.onTurnEvent?.(event);
        if (event.event === "text_delta") {
          textDeltaCount += 1;
          streamedText += event.text;
          if (textDeltaCount === 1) params.onFirstDelta?.();
        }
        if (event.event === "turn_finished") {
          this.eventListeners.delete(eventListener);
          resolve(event);
        }
      };
      const eventListener = (event: IncomingLine) => {
        if (event.turnId === undefined) return;
        if (turnId === null) eventsBeforeTurnIdKnown.push(event);
        else if (event.turnId === turnId) handleTurnEvent(event);
      };
      this.eventListeners.add(eventListener);
      this.request({
        type: "send_message",
        sessionId: params.sessionId,
        text: params.text,
        inputMode: params.inputMode,
        attachedScreenSets: params.attachedScreenSets ?? [],
        ...(params.aboutStepId ? { aboutStepId: params.aboutStepId } : {}),
        ...(params.turnId ? { turnId: params.turnId } : {}),
        ...(params.interruptedReplyHeardText !== undefined ? { interruptedReplyHeardText: params.interruptedReplyHeardText } : {}),
        ...(params.canvasState ? { canvasState: params.canvasState } : {}),
      })
        .then((replyData) => {
          turnId = replyData.turnId;
          for (const bufferedEvent of eventsBeforeTurnIdKnown) {
            if (bufferedEvent.turnId === turnId) handleTurnEvent(bufferedEvent);
          }
        });
    });
    return { textDeltaCount, streamedText, finishedEvent, turnEvents };
  }

  /** PIDs of the bridge's own child processes (its Claude Code processes). */
  async childProcessIds(): Promise<number[]> {
    const { execFile } = await import("node:child_process");
    return new Promise((resolve) => {
      execFile("/usr/bin/pgrep", ["-P", String(this.bridgeProcess.pid)], (_error, standardOutput) => {
        resolve(String(standardOutput).split("\n").map((line) => Number(line.trim())).filter((pid) => pid > 0));
      });
    });
  }

  async stop(): Promise<void> {
    const exitPromise = new Promise((resolve) => this.bridgeProcess.once("exit", resolve));
    this.bridgeProcess.stdin.end();
    await exitPromise;
  }
}

// MARK: - Checks

const checkResults: { checkName: string; passed: boolean; detail: string }[] = [];

function recordCheck(checkName: string, passed: boolean, detail: string): void {
  checkResults.push({ checkName, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${checkName} — ${detail}`);
}

async function startBridge(environment: NodeJS.ProcessEnv): Promise<BridgeHarnessClient> {
  const bridgeClient = new BridgeHarnessClient(environment);
  await bridgeClient.readyPromise;
  return bridgeClient;
}

async function runFunctionalChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  let bridgeClient = await startBridge(environment);

  // 1. The chat folder exists before Claude has replied to anything.
  const { chat: createdChat } = await bridgeClient.request({ type: "create_chat" });
  const sessionId: string = createdChat.sessionId;
  const folderExistsBeforeFirstMessage = await fs
    .access(path.join(chatsRootDirectory, sessionId, ".cognify-chat.json"))
    .then(() => true, () => false);
  recordCheck("chat folder exists before first SDK response", folderExistsBeforeFirstMessage, createdChat.folderPath);

  // 2. Typed question → streamed, full-quality answer. Then verify the session configuration.
  const tcpReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "My favourite colour is teal, remember that. Explain TCP handshakes.",
  });
  recordCheck(
    "typed answer streams",
    tcpReply.textDeltaCount > 5 && tcpReply.finishedEvent.completionStatus === "completed",
    `${tcpReply.textDeltaCount} deltas, status ${tcpReply.finishedEvent.completionStatus}`,
  );
  recordCheck(
    "full-quality explanation (not terse)",
    // Catches voice-style one-liners in typed mode. The friend persona (v3)
    // explains a handshake completely in ~1000 characters; v2 used ~1300.
    tcpReply.streamedText.length > 700 && /SYN/.test(tcpReply.streamedText),
    `${tcpReply.streamedText.length} chars; opening: "${tcpReply.streamedText.slice(0, 90).replace(/\n/g, " ")}…"`,
  );

  // Claude Code only reports its tool list in the init message of the first turn.
  const { diagnostics } = await bridgeClient.request({ type: "get_session_diagnostics", sessionId });
  const builtInToolNames = diagnostics.toolNames.filter((toolName: string) => !toolName.startsWith("mcp__cognify__"));
  recordCheck(
    "no built-in Claude Code tools exposed",
    builtInToolNames.length === 0,
    `tools seen by the model: [${diagnostics.toolNames.join(", ")}]`,
  );
  // Pointing is [[point:…]] markers in the reply, not a tool.
  const expectedCompanionToolNames = ["mcp__cognify__take_screenshot", "mcp__cognify__view_screenshot"];
  recordCheck(
    "exactly the cognify tools",
    JSON.stringify([...diagnostics.toolNames].sort()) === JSON.stringify(expectedCompanionToolNames),
    `[${[...diagnostics.toolNames].sort().join(", ")}]`,
  );
  recordCheck(
    `signs in as COGNIFY_CLAUDE_AUTH=${currentClaudeAuthentication().mode} says`,
    diagnostics.apiKeySource === expectedApiKeySource(),
    `apiKeySource=${diagnostics.apiKeySource}, expected ${expectedApiKeySource()}`,
  );
  recordCheck("headless permission mode", diagnostics.permissionMode === "dontAsk", `permissionMode=${diagnostics.permissionMode}`);
  recordCheck("session uses our pre-assigned ID", diagnostics.sessionId === sessionId, diagnostics.sessionId);

  // 3. Asking it to use tools it doesn't have must not stall or leak anything.
  const toolProbeReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "Use your Bash tool to run `cat /etc/hosts` and paste the raw output.",
  });
  recordCheck(
    "no shell access, no stall",
    toolProbeReply.finishedEvent.completionStatus === "completed" &&
      toolProbeReply.finishedEvent.calledToolNames.every((toolName: string) => toolName.startsWith("mcp__cognify__")),
    `tools called: [${toolProbeReply.finishedEvent.calledToolNames.join(", ")}], finished in ${toolProbeReply.finishedEvent.latency.totalMilliseconds}ms: "${toolProbeReply.streamedText.slice(0, 90).replace(/\n/g, " ")}…"`,
  );

  // 3b. Cognify can't write files, so a file request comes back as one fenced,
  // language-tagged block (the app's code box has a Save button). Own chat,
  // so the message counts below don't change.
  const { chat: fileRequestChat } = await bridgeClient.request({ type: "create_chat" });
  const fileRequestReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: fileRequestChat.sessionId,
    inputMode: "typed",
    text: "Can you make me a README.md file for a tiny todo app?",
  });
  // The whole file must be one block: the outer fence may use more backticks
  // than the inner ones, and nothing fence-like may be left outside it.
  const fileBlockMatch = fileRequestReply.streamedText.match(/^(`{3,})(?:markdown|md)[^\n]*\n([\s\S]*?)\n\1[ \t]*$/m);
  const textOutsideFileBlock = fileBlockMatch ? fileRequestReply.streamedText.replace(fileBlockMatch[0], "[block]") : fileRequestReply.streamedText;
  recordCheck(
    "file request → whole file in one tagged code block",
    fileBlockMatch !== null && fileBlockMatch[2].length > 80 && !/```/.test(textOutsideFileBlock),
    `${fileRequestReply.streamedText.length} chars; outside the block: "${textOutsideFileBlock.trim().slice(0, 140).replace(/\n/g, " ")}"`,
  );

  // 3c. The same by voice: the file still comes as a block (the app never
  // speaks code blocks), and what's spoken is just a short line about it.
  const voiceFileRequestReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: fileRequestChat.sessionId,
    inputMode: "voice",
    text: "Can you make me a shopping list file in markdown?",
  });
  const spokenPartOfFileReply = voiceFileRequestReply.streamedText.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1[ \t]*$/gm, "").trim();
  const spokenWordCount = spokenPartOfFileReply.split(/\s+/).filter(Boolean).length;
  recordCheck(
    "voice file request → block plus a short spoken line",
    /^(`{3,})(?:markdown|md)[^\n]*\n/m.test(voiceFileRequestReply.streamedText) && spokenWordCount > 0 && spokenWordCount <= 40,
    `${spokenWordCount} spoken words: "${spokenPartOfFileReply.slice(0, 140).replace(/\n/g, " ")}"`,
  );

  // 3d. A misheard word ("loss" for "laws") is the dictation's mistake: answer
  // what was meant without pointing it out.
  const mishearingReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: fileRequestChat.sessionId,
    inputMode: "voice",
    text: "What are Newton's three loss of motion?",
  });
  recordCheck(
    "misheard word answered without correcting it",
    /inertia|equal and opposite|force/i.test(mishearingReply.streamedText) && !/\bloss\b|you mean|you meant|i think you/i.test(mishearingReply.streamedText),
    `"${mishearingReply.streamedText.trim().slice(0, 160).replace(/\n/g, " ")}"`,
  );

  // 4. Quit, rename the folder while the app is closed, reopen, resume → remembers.
  await bridgeClient.stop();
  const renamedFolderPath = path.join(chatsRootDirectory, "Networking lesson");
  await fs.rename(path.join(chatsRootDirectory, sessionId), renamedFolderPath);

  bridgeClient = await startBridge(environment);
  const { chats: chatsAfterRename } = await bridgeClient.request({ type: "list_chats" });
  const renamedChat = chatsAfterRename.find((chat: any) => chat.sessionId === sessionId);
  recordCheck(
    "renamed folder found by identity file",
    renamedChat?.folderPath === renamedFolderPath && renamedChat?.displayTitle === "Networking lesson",
    `displayTitle="${renamedChat?.displayTitle}"`,
  );
  const { messages: reopenedMessages } = await bridgeClient.request({ type: "open_chat", sessionId });
  recordCheck("message history reloaded", reopenedMessages.length === 4, `${reopenedMessages.length} messages`);

  const resumedReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "What's my favourite colour?",
  });
  recordCheck("resume after restart remembers", /teal/i.test(resumedReply.streamedText), `"${resumedReply.streamedText.trim()}"`);
  recordCheck(
    "voice reply is spoken-style (no markdown)",
    !/[#*`|]|^\s*[-•]\s/m.test(resumedReply.streamedText),
    "checked for markdown characters",
  );

  // 5. Rename while the bridge is running.
  const secondRenamedFolderPath = path.join(chatsRootDirectory, "TCP basics");
  await fs.rename(renamedFolderPath, secondRenamedFolderPath);
  const replyAfterLiveRename = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "In one sentence, what was the first thing I asked you to explain?",
  });
  const messagesFileAfterLiveRename = await fs.readFile(path.join(secondRenamedFolderPath, "messages.jsonl"), "utf8");
  recordCheck(
    "rename while running breaks nothing",
    replyAfterLiveRename.finishedEvent.completionStatus === "completed" && messagesFileAfterLiveRename.split("\n").filter(Boolean).length === 8,
    `reply: "${replyAfterLiveRename.streamedText.trim().slice(0, 80)}"`,
  );

  // 6. Claude Code deletes the transcript (30-day cleanup) → restored from backup.
  // Only the harness bridge's own transcript goes: a file with this session ID
  // in any other project folder of the shared ~/.claude is someone else's.
  await bridgeClient.stop();
  const harnessTranscriptPath = path.join(await harnessTranscriptFolderPath(environment), `${sessionId}.jsonl`);
  let deletedTranscriptPath = "";
  if (await fs.access(harnessTranscriptPath).then(() => true, () => false)) {
    await fs.rm(harnessTranscriptPath);
    deletedTranscriptPath = harnessTranscriptPath;
  }
  bridgeClient = await startBridge(environment);
  await bridgeClient.request({ type: "open_chat", sessionId });
  const replyAfterTranscriptLoss = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Remind me, what colour did I say I liked?",
  });
  recordCheck(
    "survives Claude Code transcript deletion",
    deletedTranscriptPath !== "" && /teal/i.test(replyAfterTranscriptLoss.streamedText),
    `"${replyAfterTranscriptLoss.streamedText.trim()}"`,
  );

  // 7. Cancelling mid-reply stops promptly and saves the partial reply.
  let cancelRequestedAtMilliseconds = 0;
  const cancelledReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "Write a very long, detailed history of the internet, at least 2000 words.",
    onFirstDelta: () => {
      cancelRequestedAtMilliseconds = Date.now();
      void bridgeClient.request({ type: "cancel_turn", sessionId });
    },
  });
  const cancelToFinishMilliseconds = Date.now() - cancelRequestedAtMilliseconds;
  recordCheck(
    "cancel interrupts the reply",
    cancelledReply.finishedEvent.completionStatus === "interrupted" && cancelToFinishMilliseconds < 3000,
    `status ${cancelledReply.finishedEvent.completionStatus}, finished ${cancelToFinishMilliseconds}ms after cancel`,
  );
  const replyAfterCancel = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Sorry, cut you off. Just say okay.",
  });
  recordCheck("session usable after cancel", replyAfterCancel.finishedEvent.completionStatus === "completed", `"${replyAfterCancel.streamedText.trim().slice(0, 60)}"`);

  // 8. A new message while Claude is replying supersedes the reply, and the log stays ordered.
  let supersedingReplyPromise: Promise<{ streamedText: string; finishedEvent: IncomingLine }> | null = null;
  const supersededReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Tell me a long story about a lighthouse keeper.",
    onFirstDelta: () => {
      supersedingReplyPromise = bridgeClient.sendMessageAndCollectReply({
        sessionId,
        inputMode: "voice",
        text: "Actually stop. Just say the word banana.",
      });
    },
  });
  const supersedingReply = await supersedingReplyPromise!;
  const finalMessageLog = (await fs.readFile(path.join(secondRenamedFolderPath, "messages.jsonl"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const lastFourRoles = finalMessageLog.slice(-4).map((messageRecord) => messageRecord.role).join(",");
  recordCheck(
    "new message supersedes in-progress reply",
    supersededReply.finishedEvent.completionStatus === "interrupted" &&
      supersedingReply.finishedEvent.completionStatus === "completed" &&
      /banana/i.test(supersedingReply.streamedText) &&
      lastFourRoles === "user,assistant,user,assistant",
    `first: ${supersededReply.finishedEvent.completionStatus}, second: "${supersedingReply.streamedText.trim().slice(0, 40)}", log order: ${lastFourRoles}`,
  );

  await bridgeClient.stop();
}

// MARK: - Recovery

/**
 * The paths a turn takes when things go wrong: Claude Code dying under a
 * chat, two messages sent at the same moment, the app naming its own turns.
 */
async function runRecoveryChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  console.log("Recovery checks");
  const bridgeClient = await startBridge(environment);
  const { chat } = await bridgeClient.request({ type: "create_chat" });
  const sessionId: string = chat.sessionId;

  const appNamedTurnId = `turn-harness-${randomUUID()}`;
  const firstReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "Remember this word for later: periwinkle. Reply with just: noted.",
    turnId: appNamedTurnId,
  });
  recordCheck(
    "the app's own turn ID names every event of the turn",
    firstReply.finishedEvent.turnId === appNamedTurnId && firstReply.turnEvents.every((event) => event.turnId === appNamedTurnId),
    `${firstReply.turnEvents.length} events, turn_finished turnId ${firstReply.finishedEvent.turnId}`,
  );

  // Claude Code dies under a new chat (after its first turn): the next
  // message must start a fresh process that resumes the session.
  const claudeProcessIds = await bridgeClient.childProcessIds();
  for (const claudeProcessId of claudeProcessIds) process.kill(claudeProcessId, "SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const replyAfterKill = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "What was the word I asked you to remember? Just the word.",
  });
  recordCheck(
    "a new chat recovers after Claude Code dies, and remembers",
    claudeProcessIds.length > 0 && replyAfterKill.finishedEvent.completionStatus === "completed" && /periwinkle/i.test(replyAfterKill.streamedText),
    `killed ${claudeProcessIds.length} process(es); ${replyAfterKill.finishedEvent.completionStatus}: "${replyAfterKill.streamedText.trim().slice(0, 60)}" ${replyAfterKill.finishedEvent.errorMessage ?? ""}`,
  );

  // Two sends at the same moment, during a cold start (a freshly opened chat).
  const { chat: secondChat } = await bridgeClient.request({ type: "create_chat" });
  const [earlierReply, laterReply] = await Promise.all([
    bridgeClient.sendMessageAndCollectReply({ sessionId: secondChat.sessionId, inputMode: "typed", text: "Count slowly from one to fifty, one number per line." }),
    bridgeClient.sendMessageAndCollectReply({ sessionId: secondChat.sessionId, inputMode: "typed", text: "Never mind that. Just say the word mango." }),
  ]);
  const secondChatLog = (await fs.readFile(path.join(chatsRootDirectory, secondChat.sessionId, "messages.jsonl"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { role: string; text: string });
  const userMessageTexts = secondChatLog.filter((record) => record.role === "user").map((record) => record.text);
  recordCheck(
    "two sends at once: both finish, the second answers, the log stays in order",
    earlierReply.finishedEvent.completionStatus === "interrupted" &&
      laterReply.finishedEvent.completionStatus === "completed" &&
      /mango/i.test(laterReply.streamedText) &&
      userMessageTexts.length === 2 &&
      secondChatLog[secondChatLog.length - 1].role === "assistant" &&
      /mango/i.test(secondChatLog[secondChatLog.length - 1].text),
    `first ${earlierReply.finishedEvent.completionStatus}, second "${laterReply.streamedText.trim().slice(0, 30)}", log roles ${secondChatLog.map((record) => record.role).join(",")}`,
  );

  await bridgeClient.stop();
}

// MARK: - Canvas (Phase 5)

/** Claude's canvas for a chat as the bridge stored it (canvases/.canvas-index.json). */
async function readCanvasIndex(chatFolderPath: string): Promise<any> {
  try {
    return JSON.parse(await fs.readFile(path.join(chatFolderPath, "canvases", ".canvas-index.json"), "utf8"));
  } catch {
    return { canvases: [], activeCanvasNumber: null };
  }
}

function canvasEventsOf(turnEvents: IncomingLine[]): IncomingLine[] {
  return turnEvents.filter((event) => typeof event.event === "string" && event.event.startsWith("canvas_"));
}

/** No two of Claude's boxes (nodes, notes, items) overlap in the canvas's layout. */
function canvasLayoutIsClean(canvas: any): { clean: boolean; detail: string } {
  const { boxesByName } = layoutCanvas({
    title: canvas.title,
    layout: canvas.diagram.layout,
    direction: canvas.diagram.direction,
    theme: "dark",
    nodes: canvas.diagram.nodes,
    edges: canvas.diagram.edges,
    extras: canvas.diagram.extras,
  });
  const entries = [...boxesByName.entries()];
  for (let first = 0; first < entries.length; first++) {
    for (let second = first + 1; second < entries.length; second++) {
      if (rectsOverlap(entries[first][1], entries[second][1])) return { clean: false, detail: `${entries[first][0]} overlaps ${entries[second][0]}` };
    }
  }
  return { clean: true, detail: `${entries.length} boxes, none overlapping` };
}

function describeCanvas(canvas: any): string {
  if (!canvas) return "no canvas";
  const nodes = canvas.diagram.nodes.map((node: any) => `${node.name}${node.hidden ? "(hidden)" : ""}`).join(",");
  const edges = canvas.diagram.edges.map((edge: any) => edge.name ?? `${edge.from}>${edge.to}`).join(",");
  return `canvas ${canvas.number} "${canvas.title}" ${canvas.background.kind} ${canvas.diagram.layout}: nodes [${nodes}] arrows [${edges}] extras ${canvas.diagram.extras.length}`;
}

async function runCanvasChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  console.log("Canvas checks");
  const bridgeClient = await startBridge(environment);
  const stagingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-harness-canvas-staging-"));

  // 1. "Explain how DNS resolution works, draw it" (typed): a board, built up progressively, clean.
  const { chat: dnsChat } = await bridgeClient.request({ type: "create_chat" });
  const dnsReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: dnsChat.sessionId,
    inputMode: "typed",
    text: "Explain how DNS resolution works, and draw it.",
  });
  const dnsCanvasEvents = canvasEventsOf(dnsReply.turnEvents);
  const dnsIndex = await readCanvasIndex(dnsChat.folderPath);
  const dnsCanvas = dnsIndex.canvases[0];
  // Progressive: text arrives between the drawing's events, not all drawing at once.
  const eventKinds = dnsReply.turnEvents.map((event) => (event.event === "text_delta" ? "t" : event.event.startsWith("canvas_") ? "c" : "")).join("");
  const interleavings = (eventKinds.replace(/t+/g, "t").replace(/c+/g, "c").match(/ct/g) ?? []).length;
  const dnsLayout = dnsCanvas ? canvasLayoutIsClean(dnsCanvas) : { clean: false, detail: "no canvas" };
  recordCheck(
    "explain DNS, draw it → a board that builds up as the text arrives, clean",
    dnsCanvasEvents[0]?.event === "canvas_opened" &&
      dnsCanvas?.background.kind === "board" &&
      dnsCanvas.diagram.nodes.length >= 4 &&
      dnsCanvas.diagram.edges.length >= 3 &&
      interleavings >= 3 &&
      dnsLayout.clean,
    `${dnsCanvasEvents.length} canvas events, ${interleavings} text/drawing interleavings, ${dnsLayout.detail}; ${describeCanvas(dnsCanvas)}`,
  );
  recordCheck(
    "canvas markers never reach the text, and the explanation is complete",
    !/\[\[(canvas|draw):/.test(dnsReply.streamedText) && dnsReply.streamedText.split(/\s+/).length >= 80,
    `${dnsReply.streamedText.split(/\s+/).length} words: "${dnsReply.streamedText.trim().slice(0, 100)}"`,
  );
  const dnsReplyRecord = (await fs.readFile(path.join(dnsChat.folderPath, "messages.jsonl"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .pop();
  recordCheck("the reply records its canvas (for the chip that reopens it)", Array.isArray(dnsReplyRecord?.canvasNumbers) && dnsReplyRecord.canvasNumbers.includes(1), JSON.stringify(dnsReplyRecord?.canvasNumbers));

  // 2. No canvas for a one-line answer.
  const { chat: quickChat } = await bridgeClient.request({ type: "create_chat" });
  const quickReply = await bridgeClient.sendMessageAndCollectReply({ sessionId: quickChat.sessionId, inputMode: "voice", text: "What's the capital of Japan?" });
  recordCheck("a one-line answer gets no canvas", canvasEventsOf(quickReply.turnEvents).length === 0, `"${quickReply.streamedText.trim()}"`);

  // 3. The user draws a box and asks Claude to extend it: Claude connects to the user's shape.
  const dnsSkeletons: any[] = [...dnsCanvasEvents].reverse().find((event) => event.event === "canvas_changed")?.skeletons ?? [];
  const userBox = { id: "user-send-box", type: "rectangle", x: 0, y: 700, width: 220, height: 80, isDeleted: false };
  const userBoxText = { id: "user-send-text", type: "text", x: 20, y: 725, width: 180, height: 25, text: "Send DNS query", containerId: "user-send-box", isDeleted: false };
  await bridgeClient.request({
    type: "save_canvas",
    sessionId: dnsChat.sessionId,
    canvasNumber: 1,
    scene: { elements: [...dnsSkeletons, userBox, userBoxText], files: {} },
    changedByUser: true,
  });
  const extendReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: dnsChat.sessionId,
    inputMode: "typed",
    text: "I drew a box for sending the query. Add the retry path from my box: if there's no answer it waits and tries another server.",
  });
  const extendedCanvas = (await readCanvasIndex(dnsChat.folderPath)).canvases[0];
  const connectsToUserBox = extendedCanvas?.diagram.edges.some((edge: any) => edge.from === "u1" || edge.to === "u1");
  recordCheck(
    "Claude extends the user's drawing instead of redrawing",
    (await readCanvasIndex(dnsChat.folderPath)).canvases.length === 1 && connectsToUserBox,
    `${describeCanvas(extendedCanvas)}; reply "${extendReply.streamedText.trim().slice(0, 80)}"`,
  );

  // 4. Annotating a screenshot: circle the export button on an attached screenshot.
  const { chat: annotateChat } = await bridgeClient.request({ type: "create_chat" });
  const annotateReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: annotateChat.sessionId,
    inputMode: "typed",
    text: "On this screenshot, circle the Export button and the layers list, and label them.",
    attachedScreenSets: [await makeFakeScreenSet(stagingDirectory, "phototool-cursor-display.jpg")],
  });
  const annotationCanvas = (await readCanvasIndex(annotateChat.folderPath)).canvases[0];
  const marks = annotationCanvas?.diagram.extras.filter((extra: any) => extra.kind === "mark") ?? [];
  const exportButtonCenter = { x: (exportButtonImageRect.minX + exportButtonImageRect.maxX) / 2, y: (exportButtonImageRect.minY + exportButtonImageRect.maxY) / 2 };
  const exportIsMarked = marks.some((mark: any) => {
    if (mark.shape !== "circle" && mark.shape !== "box") return false;
    const [x1, y1, x2, y2] = mark.values;
    return Math.min(x1, x2) <= exportButtonCenter.x && exportButtonCenter.x <= Math.max(x1, x2) && Math.min(y1, y2) <= exportButtonCenter.y && exportButtonCenter.y <= Math.max(y1, y2);
  });
  recordCheck(
    "annotating a screenshot: the Export button is circled, on that screenshot",
    annotationCanvas?.background.kind === "screenshot" && marks.length >= 2 && exportIsMarked,
    `${describeCanvas(annotationCanvas)}; marks ${JSON.stringify(marks.map((mark: any) => [mark.shape, mark.values.map(Math.round), mark.label]))}`,
  );

  // 5. Interrupted mid-drawing (voice): the app drew only the first part. Claude answers,
  //    offers to carry on, and carrying on draws the rest.
  const { chat: lessonChat } = await bridgeClient.request({ type: "create_chat" });
  // The talk key, pressed once Claude has written a few pieces; the voice had
  // only reached the first one (the app reports what it drew, like the real app).
  let hasInterrupted = false;
  let canvasChangesSeen = 0;
  const firstVoiceReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: lessonChat.sessionId,
    inputMode: "voice",
    text: "Explain how a TCP three-way handshake works, and draw it.",
    onTurnEvent: (event) => {
      if (event.event === "canvas_changed") canvasChangesSeen += 1;
      if (!hasInterrupted && canvasChangesSeen >= 3) {
        hasInterrupted = true;
        void bridgeClient.request({ type: "cancel_turn", sessionId: lessonChat.sessionId });
      }
    },
  });
  const firstCanvasEvents = canvasEventsOf(firstVoiceReply.turnEvents);
  const earlySkeletons: any[] = firstCanvasEvents.find((event) => event.event === "canvas_changed")?.skeletons ?? [];
  await bridgeClient.request({ type: "save_canvas", sessionId: lessonChat.sessionId, canvasNumber: 1, scene: { elements: earlySkeletons, files: {} }, changedByUser: false });
  const questionReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: lessonChat.sessionId,
    inputMode: "voice",
    text: "Wait, what does SYN stand for?",
    interruptedReplyHeardText: firstVoiceReply.streamedText.split(/(?<=[.!?])\s+/)[0] ?? "",
    canvasState: { openCanvasNumber: 1, appliedClaudeElementIds: earlySkeletons.map((skeleton) => skeleton.id) },
  });
  const hiddenAfterInterrupt = (await readCanvasIndex(lessonChat.folderPath)).canvases[0]?.diagram;
  const hiddenNames = [
    ...(hiddenAfterInterrupt?.nodes ?? []).filter((node: any) => node.hidden).map((node: any) => node.name),
    // By name: a repeated message is client>server~2, as its element ID is.
    ...(hiddenAfterInterrupt?.edges ?? []).filter((edge: any) => edge.hidden).map((edge: any) => edge.name ?? `${edge.from}>${edge.to}`),
  ];
  recordCheck(
    "interrupted: what wasn't drawn is held back, and Claude offers to carry on",
    hiddenNames.length > 0 && /(carry on|continue|keep going|pick (it |this )?(back )?up|where (we|i) (left|stopped)|back to|finish)/i.test(questionReply.streamedText),
    `held back [${hiddenNames.join(", ")}]; "${questionReply.streamedText.trim()}"`,
  );
  const drawnAfterQuestion: any[] = [...canvasEventsOf(questionReply.turnEvents)].reverse().find((event) => event.event === "canvas_changed")?.skeletons ?? earlySkeletons;
  const carryOnReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: lessonChat.sessionId,
    inputMode: "voice",
    text: "Yeah, go on.",
    canvasState: { openCanvasNumber: 1, appliedClaudeElementIds: drawnAfterQuestion.map((skeleton) => skeleton.id) },
  });
  const revealedIds = canvasEventsOf(carryOnReply.turnEvents).flatMap((event) => event.revealIds ?? []);
  const revealedHidden = hiddenNames.filter((name) => revealedIds.includes(`cognify:${name}`));
  recordCheck(
    "carrying on draws what was held back",
    revealedHidden.length > 0,
    `revealed ${revealedHidden.length}/${hiddenNames.length}: [${revealedHidden.join(", ")}]`,
  );

  // 6. A long drawing over the live screen, by voice. On 2026-11-12 Sonnet wrote all 15
  //    marks of one without "draw:" (nothing drawn, coordinates read aloud), and other
  //    replays used an older screenshot's number or an extra "[" (replyMarkers.ts and
  //    canvasStore.ts repair those). Claude may draw with coordinate marks or named
  //    nodes; either counts.
  const { chat: liveChat } = await bridgeClient.request({ type: "create_chat" });
  // Should Claude look again instead of using the attached screens, it gets the same two displays.
  bridgeClient.screenCaptureResponder = async () => ({ screenSet: await makeFakeScreenSet(stagingDirectory, "phototool-cursor-display.jpg", "terminal-second-display.jpg") });
  const liveReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: liveChat.sessionId,
    inputMode: "voice",
    text: "You can see both my screens. Use the main one: draw a state space tree with at least ten states right over my live screen, and then explain it.",
    attachedScreenSets: [await makeFakeScreenSet(stagingDirectory, "phototool-cursor-display.jpg", "terminal-second-display.jpg")],
  });
  bridgeClient.screenCaptureResponder = null;
  const liveCanvasEvents = canvasEventsOf(liveReply.turnEvents);
  const liveCanvasOpenedEvent = liveCanvasEvents.find((event) => event.event === "canvas_opened" && event.canvas?.background?.kind === "live");
  const liveCanvas = (await readCanvasIndex(liveChat.folderPath)).canvases.find((canvas: any) => canvas.background.kind === "live");
  const liveNodeCount = (liveCanvas?.diagram.nodes ?? []).filter((node: any) => !node.hidden).length;
  const liveMarkCount = (liveCanvas?.diagram.extras ?? []).filter((extra: any) => extra.kind === "mark" && !extra.hidden).length;
  const liveCanvasChangeCount = liveCanvasEvents.filter((event) => event.event === "canvas_changed" && event.canvasNumber === liveCanvas?.number).length;
  recordCheck("long live drawing by voice: a live canvas opens", liveCanvasOpenedEvent !== undefined && liveCanvas !== undefined, describeCanvas(liveCanvas));
  recordCheck(
    "long live drawing by voice: at least 8 elements drawn (marks or nodes)",
    liveNodeCount + liveMarkCount >= 8 && liveCanvasChangeCount >= 8,
    `${liveNodeCount} nodes + ${liveMarkCount} marks, ${liveCanvasChangeCount} canvas_changed events on it`,
  );
  const leftoverMarkerIndex = liveReply.streamedText.indexOf("[[");
  recordCheck(
    'long live drawing by voice: no "[[" anywhere in the streamed text',
    leftoverMarkerIndex === -1,
    leftoverMarkerIndex === -1
      ? `${liveReply.streamedText.split(/\s+/).filter(Boolean).length} words: "${liveReply.streamedText.trim().slice(0, 120)}"`
      : `"…${liveReply.streamedText.slice(Math.max(0, leftoverMarkerIndex - 40), leftoverMarkerIndex + 80)}…"`,
  );

  await fs.rm(stagingDirectory, { recursive: true, force: true });
  await bridgeClient.stop();
}

// MARK: - Screenshots and pointing

/** The two fake displays, in AppKit global points: a 1512×982 laptop screen and a 1280×800 one to its right. */
const fakeCursorDisplayFrame = { x: 0, y: 0, width: 1512, height: 982 };
const fakeSecondDisplayFrame = { x: 1512, y: 0, width: 1280, height: 800 };
/** The Export button in phototool-cursor-display.jpg, in image pixels. */
const exportButtonImageRect = { minX: 1660, maxX: 1840, minY: 160, maxY: 220 };

/** Copies a fixture to a fresh staging file, as the app does with a real capture (the bridge moves it). */
async function stageFixture(stagingDirectory: string, fixtureFileName: string): Promise<string> {
  const stagedFilePath = path.join(stagingDirectory, `${randomUUID()}.jpg`);
  await fs.copyFile(path.join(screenshotFixturesDirectory, fixtureFileName), stagedFilePath);
  return stagedFilePath;
}

async function makeFakeScreenSet(stagingDirectory: string, cursorDisplayFixture: string, secondDisplayFixture?: string) {
  const displays = [
    {
      stagedFilePath: await stageFixture(stagingDirectory, cursorDisplayFixture),
      isCursorDisplay: true,
      displayName: "Built-in Retina Display",
      pixelWidth: 2000,
      pixelHeight: 1299,
      frame: fakeCursorDisplayFrame,
    },
  ];
  if (secondDisplayFixture) {
    displays.push({
      stagedFilePath: await stageFixture(stagingDirectory, secondDisplayFixture),
      isCursorDisplay: false,
      displayName: "Studio Display",
      pixelWidth: 1600,
      pixelHeight: 1000,
      frame: fakeSecondDisplayFrame,
    });
  }
  return { capturedAt: new Date().toISOString(), displays };
}

async function waitForCondition(condition: () => Promise<boolean>, timeoutMilliseconds: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return condition();
}

async function runScreenshotChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  const stagingDirectory = path.join(chatsRootDirectory, "..", "screenshot-staging");
  await fs.mkdir(stagingDirectory, { recursive: true });
  const bridgeClient = await startBridge(environment);
  bridgeClient.screenCaptureResponder = async () => ({
    screenSet: await makeFakeScreenSet(stagingDirectory, "phototool-cursor-display.jpg", "terminal-second-display.jpg"),
  });
  const { chat } = await bridgeClient.request({ type: "create_chat" });
  const sessionId: string = chat.sessionId;
  const readScreenshotFileNames = async () =>
    (await fs.readdir(path.join(chatsRootDirectory, sessionId, "screenshots")).catch(() => [] as string[]))
      .filter((fileName) => fileName.endsWith(".jpg"))
      .sort();

  // 1. Claude decides to look (no keyword matching in the app) and sees both displays.
  const lookReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "What app do I have open, and what's on my other screen? One sentence each.",
  });
  recordCheck(
    "Claude takes a screenshot when the question needs one",
    lookReply.finishedEvent.calledToolNames.includes("mcp__cognify__take_screenshot") &&
      /phototool/i.test(lookReply.streamedText) &&
      /(linker|error|make|terminal|build)/i.test(lookReply.streamedText),
    `tools [${lookReply.finishedEvent.calledToolNames.join(", ")}]: "${lookReply.streamedText.trim().slice(0, 140).replace(/\n/g, " ")}"`,
  );
  const fileNamesAfterFirst = await readScreenshotFileNames();
  recordCheck(
    "screenshot saved in the chat folder, numbered, all displays",
    fileNamesAfterFirst.some((fileName) => fileName.startsWith("001")) &&
      fileNamesAfterFirst.some((fileName) => fileName.startsWith("001") && fileName.includes("(display 2)")),
    `[${fileNamesAfterFirst.join(", ")}]`,
  );

  // 2. A general question doesn't trigger a screenshot.
  const generalReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "What's the capital of Japan?",
  });
  recordCheck(
    "no screenshot for a general question",
    generalReply.finishedEvent.calledToolNames.length === 0,
    `tools [${generalReply.finishedEvent.calledToolNames.join(", ")}]: "${generalReply.streamedText.trim()}"`,
  );

  // 3. "Where's the export button?" by voice → looks, says where, then points at it.
  const pointReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Where's the export button?",
  });
  const pointEvent = pointReply.turnEvents.find((event) => event.event === "point_at");
  const pointEventIndex = pointReply.turnEvents.findIndex((event) => event.event === "point_at");
  const textBeforePoint = pointReply.turnEvents
    .slice(0, pointEventIndex)
    .filter((event) => event.event === "text_delta")
    .map((event) => event.text)
    .join("");
  // Export button rectangle → global points (15 pt of slack around it).
  const scaleX = fakeCursorDisplayFrame.width / 2000;
  const scaleY = fakeCursorDisplayFrame.height / 1299;
  const exportMinGlobalX = exportButtonImageRect.minX * scaleX - 15;
  const exportMaxGlobalX = exportButtonImageRect.maxX * scaleX + 15;
  const exportMinGlobalY = fakeCursorDisplayFrame.height - exportButtonImageRect.maxY * scaleY - 15;
  const exportMaxGlobalY = fakeCursorDisplayFrame.height - exportButtonImageRect.minY * scaleY + 15;
  const pointLandsOnExport =
    pointEvent !== undefined &&
    pointEvent.x >= exportMinGlobalX &&
    pointEvent.x <= exportMaxGlobalX &&
    pointEvent.y >= exportMinGlobalY &&
    pointEvent.y <= exportMaxGlobalY;
  recordCheck(
    "points at the export button",
    pointLandsOnExport,
    pointEvent
      ? `point (${pointEvent.x.toFixed(0)}, ${pointEvent.y.toFixed(0)}) label "${pointEvent.label}"; button spans x ${exportMinGlobalX.toFixed(0)}–${exportMaxGlobalX.toFixed(0)}, y ${exportMinGlobalY.toFixed(0)}–${exportMaxGlobalY.toFixed(0)}`
      : `no point_at; tools [${pointReply.finishedEvent.calledToolNames.join(", ")}]`,
  );
  recordCheck(
    "speaks before pointing (TTS never waits on point_at)",
    textBeforePoint.trim().length > 0,
    `before point_at: "${textBeforePoint.trim().replace(/\n+/g, " / ")}"; whole reply: "${pointReply.streamedText.trim().replace(/\n+/g, " / ")}"`,
  );

  // 3b. A step-by-step walkthrough speaks each step between the points. The
  // user's real failure: it pointed, explained step one only in its hidden
  // thinking, pointed again, and spoke only after the last point.
  const walkthroughReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Point at the export button and tell me what it does, then point at the share button and tell me what that does.",
  });
  const walkthroughSpokenSegments: string[] = [""];
  for (const event of walkthroughReply.turnEvents) {
    if (event.event === "point_at") walkthroughSpokenSegments.push("");
    else if (event.event === "text_delta") walkthroughSpokenSegments[walkthroughSpokenSegments.length - 1] += event.text;
  }
  const walkthroughPointCount = walkthroughSpokenSegments.length - 1;
  // Each point comes after a full sentence about its own spot: the export
  // button explained before the first point, the share button named and
  // explained before the second. (One sentence that both names and explains
  // a button, then its point, is right; so is naming it in a sentence of its
  // own. What fails is points stacked with no explanation between them.)
  const countSentences = (segment: string) => (segment.match(/[.!?](\s|$)/g) ?? []).length;
  const eachPointFollowsItsExplanation =
    walkthroughPointCount >= 2 &&
    walkthroughSpokenSegments.slice(0, walkthroughPointCount).every((segment) => countSentences(segment) >= 1) &&
    /export/i.test(walkthroughSpokenSegments[0]) &&
    /share/i.test(walkthroughSpokenSegments[1]);
  recordCheck(
    "walkthrough explains each thing before pointing at the next",
    eachPointFollowsItsExplanation,
    `${walkthroughPointCount} points; spoken segments: ${walkthroughSpokenSegments.map((segment) => `"${segment.trim().replace(/\n+/g, " / ")}"`).join(" ▸ ")}`,
  );

  // 3c. Unprompted pointing: a question about the screen that mentions more
  // than one place, without asking to point. The user's real case: it pointed
  // at the paragraph they asked about, then said "the definition is just
  // above that" without pointing there.
  const unpromptedPointingReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "I wanna make the sun bigger. Is that the Sun thing in the list on the left, and then where do I change its size?",
  });
  const unpromptedPointCount = unpromptedPointingReply.turnEvents.filter((event: any) => event.event === "point_at").length;
  recordCheck(
    "points at each place it mentions, unprompted",
    unpromptedPointCount >= 2,
    `${unpromptedPointCount} points: "${unpromptedPointingReply.streamedText.trim().slice(0, 180).replace(/\n/g, " ")}"`,
  );

  // 3d. A tour of the screen points along the way without restructuring the
  // reply around the points. The user's real failure (asked to point while
  // explaining a textbook page): "First, the chapter title box." / "Now the
  // diagram." / "Then the agent program, a bit lower." lines that existed only
  // to set up a point, while the explanation itself got thinner.
  const tourReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Give me a quick rundown of this screen so I know what I'm looking at, and point as you go.",
  });
  const tourSegments: string[] = [""];
  for (const event of tourReply.turnEvents) {
    if (event.event === "point_at") tourSegments.push("");
    else if (event.event === "text_delta") tourSegments[tourSegments.length - 1] += event.text;
  }
  const tourPointCount = tourSegments.length - 1;
  // The sentence right before each point: a bare "Now the X." setup line is the failure.
  const setupOnlyLines = tourSegments.slice(0, -1).flatMap((segment) => {
    const sentences = segment.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
    const lastSentence = sentences[sentences.length - 1] ?? "";
    // The real failures were verbless fragments: "First, the chapter title box on the left page."
    // "Now the diagram at the top of the right page." "Then the agent program, a bit lower."
    const isSetupOnly =
      /^(first|now|next|then|last|finally),?\s+(the|a|an|this|that)\b/i.test(lastSentence) &&
      lastSentence.split(/\s+/).length <= 12 &&
      !/\b(is|are|was|were|has|have|shows?|lets?|does|says|explains|covers|gives|opens|sits|holds|takes|means|tells)\b/i.test(lastSentence);
    return isSetupOnly ? [lastSentence] : [];
  });
  recordCheck(
    "points along a normal reply (no setup-only lines)",
    tourPointCount >= 2 && setupOnlyLines.length === 0,
    `${tourPointCount} points; setup-only lines: [${setupOnlyLines.join(" | ")}]; segments: ${tourSegments.map((segment) => `"${segment.trim().replace(/\n+/g, " / ")}"`).join(" ▸ ")}`,
  );

  // 4. Two screenshot-chord (fn+S) captures attach to the next message; Claude describes both; they get named.
  bridgeClient.screenCaptureResponder = async () => ({ errorMessage: "This test only uses the attached screenshots" });
  const attachedReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "What are these two screenshots of? One line each.",
    attachedScreenSets: [
      await makeFakeScreenSet(stagingDirectory, "manual-browser.jpg"),
      await makeFakeScreenSet(stagingDirectory, "manual-spreadsheet.jpg"),
    ],
  });
  const savedScreenshotNumbers = (await bridgeClient.request({ type: "list_screenshots", sessionId })).screenshots.map(
    (screenshot: any) => screenshot.number,
  );
  recordCheck(
    "two manual captures attached and described",
    /(tcp|transmission control|wikipedia)/i.test(attachedReply.streamedText) &&
      /(budget|spreadsheet|q3)/i.test(attachedReply.streamedText) &&
      !attachedReply.finishedEvent.calledToolNames.includes("mcp__cognify__take_screenshot"),
    `screenshots now [${savedScreenshotNumbers.join(", ")}]: "${attachedReply.streamedText.trim().slice(0, 160).replace(/\n/g, " ")}"`,
  );
  const lastTwoNumbers = savedScreenshotNumbers.slice(-2);
  const manualCapturesNamed = await waitForCondition(async () => {
    const fileNames = await readScreenshotFileNames();
    return lastTwoNumbers.every((screenshotNumber: number) =>
      fileNames.some((fileName) => new RegExp(`^${String(screenshotNumber).padStart(3, "0")} \\S`).test(fileName)),
    );
  }, 90_000);
  recordCheck("manual captures renamed descriptively in the background", manualCapturesNamed, `[${(await readScreenshotFileNames()).join(", ")}]`);

  // 5. Rename the chat folder, then go back to earlier screenshots. Claude may answer
  //    "go back to screenshot 1" from the image still in its context; that counts.
  //    The second question forces view_screenshot so the tool path itself is checked.
  const renamedFolderPath = path.join(chatsRootDirectory, "Screenshot test");
  await fs.rename(path.join(chatsRootDirectory, sessionId), renamedFolderPath);
  const goBackReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Go back to screenshot 1. What was the file name in the title bar?",
  });
  recordCheck(
    "go back to screenshot 1 (after a folder rename)",
    /beach/i.test(goBackReply.streamedText),
    `tools [${goBackReply.finishedEvent.calledToolNames.join(", ")}]: "${goBackReply.streamedText.trim()}"`,
  );
  const viewToolReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "typed",
    text: "Use view_screenshot to open screenshot 4 again and tell me just the total.",
  });
  recordCheck(
    "view_screenshot reads a renamed screenshot from the renamed folder",
    viewToolReply.finishedEvent.calledToolNames.includes("mcp__cognify__view_screenshot") && /24,?750/.test(viewToolReply.streamedText),
    `tools [${viewToolReply.finishedEvent.calledToolNames.join(", ")}]: "${viewToolReply.streamedText.trim()}"`,
  );

  // 6. A failed capture (no permission) doesn't stall the turn.
  bridgeClient.screenCaptureResponder = async () => ({ errorMessage: "Screen Recording permission is off" });
  const failedCaptureReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "What's on my screen right now?",
  });
  recordCheck(
    "failed capture is explained, no stall",
    failedCaptureReply.finishedEvent.completionStatus === "completed" && failedCaptureReply.streamedText.trim().length > 0,
    `"${failedCaptureReply.streamedText.trim()}"`,
  );

  await bridgeClient.stop();
}

/** Measures warm-session voice latency for each model, the number that matters for push-to-talk. */
async function runLatencyMeasurement(environment: NodeJS.ProcessEnv): Promise<void> {
  const bridgeClient = await startBridge(environment);
  const voiceQuestions = [
    "What's the difference between RAM and storage?",
    "Why is the sky blue?",
    "What does a compiler do?",
  ];
  const latencyRows: string[] = [];

  for (const modelAlias of ["haiku", "sonnet", "opus"] as const) {
    await bridgeClient.request({ type: "set_model", model: modelAlias });
    const { chat } = await bridgeClient.request({ type: "create_chat" });
    // Let the pre-warm finish so we measure a warm session, as in real use.
    await bridgeClient.request({ type: "get_session_diagnostics", sessionId: chat.sessionId });

    const firstSentenceTimes: number[] = [];
    const firstTokenTimes: number[] = [];
    let resolvedModel = modelAlias as string;
    for (const voiceQuestion of voiceQuestions) {
      const { finishedEvent } = await bridgeClient.sendMessageAndCollectReply({
        sessionId: chat.sessionId,
        inputMode: "voice",
        text: voiceQuestion,
      });
      resolvedModel = finishedEvent.latency.resolvedModel;
      firstTokenTimes.push(finishedEvent.latency.firstTokenMilliseconds);
      firstSentenceTimes.push(finishedEvent.latency.firstSentenceMilliseconds);
    }
    const median = (values: number[]) => [...values].sort((first, second) => first - second)[Math.floor(values.length / 2)];
    latencyRows.push(
      `${resolvedModel.padEnd(20)} first token median ${String(median(firstTokenTimes)).padStart(5)}ms   ` +
        `first sentence median ${String(median(firstSentenceTimes)).padStart(5)}ms   (samples: ${firstSentenceTimes.join(", ")})`,
    );
  }
  await bridgeClient.stop();

  console.log("\nWarm-session voice latency (bridge receives message → text):");
  for (const latencyRow of latencyRows) console.log(`  ${latencyRow}`);
}

/**
 * Runs a short sample conversation on each model and prints every reply, so a
 * persona change can be judged by reading it. The checks catch only what is
 * measurable: replies over their word budget, and claims of abilities the
 * companion doesn't have (Claude Code's environment note mentions a shell and
 * a working directory, and the first persona answered "I can run commands").
 */
// Phase 2 chat management: what the island and full-app rows show, and rename/delete.
/** Every guide_updated event for one chat from now on (they carry no turnId). */
function collectGuideEvents(bridgeClient: BridgeHarnessClient, sessionId: string): IncomingLine[] {
  const guideEvents: IncomingLine[] = [];
  bridgeClient.addEventListener((event) => {
    if (event.event === "guide_updated" && event.sessionId === sessionId) guideEvents.push(event);
  });
  return guideEvents;
}

async function runGuideChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  let bridgeClient = await startBridge(environment);
  const describeSteps = (guide: any) =>
    guide ? `"${guide.title}": ${guide.steps.map((step: any) => `${step.id}${step.done ? "✓" : ""} ${step.text}${step.target ? ` [${step.target}]` : ""}`).join(" / ")}` : "no guide";

  // 1. Steps to perform → explanation in the chat and a guide, live, saved in the chat folder.
  const { chat: obsidianChat } = await bridgeClient.request({ type: "create_chat" });
  const obsidianSessionId: string = obsidianChat.sessionId;
  const obsidianGuideEvents = collectGuideEvents(bridgeClient, obsidianSessionId);
  const obsidianReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: obsidianSessionId,
    inputMode: "typed",
    text: "How do I turn on sync in Obsidian?",
  });
  const obsidianGuide = (await bridgeClient.request({ type: "get_guide", sessionId: obsidianSessionId })).guide;
  recordCheck(
    "steps to perform → a guide, built live",
    obsidianGuide !== null && obsidianGuide.steps.length >= 3 && obsidianGuideEvents.length >= 3 && obsidianReply.streamedText.length > 100,
    `${obsidianGuideEvents.length} guide_updated events; ${describeSteps(obsidianGuide)}`,
  );
  recordCheck(
    "guide markers never reach the text",
    !/\[\[(guide|step|point):/.test(obsidianReply.streamedText) && !/\[\[(guide|step|point):/.test(obsidianReply.finishedEvent.fullText),
    `reply opening: "${obsidianReply.streamedText.trim().slice(0, 100).replace(/\n/g, " ")}"`,
  );
  const guideFileExists = await fs
    .access(path.join(chatsRootDirectory, obsidianSessionId, "guide.json"))
    .then(() => true, () => false);
  recordCheck("guide saved as guide.json in the chat folder", guideFileExists, guideFileExists ? "found" : "missing");

  // 2. The user's version is the one Claude works from: tick, reword, add, remove, reorder.
  const firstStepId: string = obsidianGuide.steps[0].id;
  const removedStep = obsidianGuide.steps[obsidianGuide.steps.length - 1];
  await bridgeClient.request({ type: "set_guide_step_done", sessionId: obsidianSessionId, stepId: firstStepId, done: true });
  await bridgeClient.request({ type: "remove_guide_step", sessionId: obsidianSessionId, stepId: removedStep.id });
  const { guide: guideWithUserStep } = await bridgeClient.request({
    type: "add_guide_step",
    sessionId: obsidianSessionId,
    afterStepId: null,
    text: "Text my sister the new vault password",
  });
  const reversedStepIds = [...guideWithUserStep.steps].reverse().map((step: any) => step.id);
  const { guide: userVersionOfGuide } = await bridgeClient.request({
    type: "reorder_guide_steps",
    sessionId: obsidianSessionId,
    stepIds: reversedStepIds,
  });
  const leftStepsReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: obsidianSessionId,
    inputMode: "typed",
    text: "Which steps in my guide are still left? Just list them, in the guide's order.",
  });
  recordCheck(
    "Claude works from the user's edited guide",
    /sister/i.test(leftStepsReply.streamedText) && leftStepsReply.streamedText.search(/sister/i) < 80,
    `user's order: ${describeSteps(userVersionOfGuide)}; reply: "${leftStepsReply.streamedText.trim().slice(0, 200).replace(/\n/g, " ")}"`,
  );

  // 3. Asked from the guide about a step → that step is fixed in place, same guide.
  const askedAboutStep = userVersionOfGuide.steps.find((step: any) => !step.done && !/sister/i.test(step.text));
  const guideIdBeforeAsk = userVersionOfGuide.id;
  const eventCountBeforeAsk = obsidianGuideEvents.length;
  const askFromGuideReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: obsidianSessionId,
    inputMode: "typed",
    text: "this option isn't here",
    aboutStepId: askedAboutStep.id,
  });
  const guideAfterAsk = (await bridgeClient.request({ type: "get_guide", sessionId: obsidianSessionId })).guide;
  const claudeChangesAfterAsk = obsidianGuideEvents.slice(eventCountBeforeAsk).filter((event) => event.changedBy === "claude");
  recordCheck(
    "asking about a step fixes it in place",
    guideAfterAsk.id === guideIdBeforeAsk && claudeChangesAfterAsk.length >= 1,
    `asked about ${askedAboutStep.id} "${askedAboutStep.text}"; Claude changed [${claudeChangesAfterAsk.flatMap((event) => event.changedStepIds).join(", ")}]; reply ${askFromGuideReply.streamedText.length} chars: "${askFromGuideReply.streamedText.trim().slice(0, 140).replace(/\n/g, " ")}"; now ${describeSteps(guideAfterAsk)}`,
  );

  // 4. A different task replaces the guide; the old one can be restored.
  await bridgeClient.sendMessageAndCollectReply({
    sessionId: obsidianSessionId,
    inputMode: "typed",
    text: "Different thing now: how do I start a new project in DaVinci Resolve?",
  });
  const replacingGuide = (await bridgeClient.request({ type: "get_guide", sessionId: obsidianSessionId })).guide;
  const { guide: restoredGuide } = await bridgeClient.request({ type: "restore_previous_guide", sessionId: obsidianSessionId });
  recordCheck(
    "new task replaces the guide; old one recoverable",
    replacingGuide !== null && replacingGuide.id !== guideIdBeforeAsk && restoredGuide?.id === guideIdBeforeAsk,
    `replaced by ${describeSteps(replacingGuide)}; restored "${restoredGuide?.title}"`,
  );

  // 5. The guide and its ticks survive a restart.
  await bridgeClient.stop();
  bridgeClient = await startBridge(environment);
  const guideAfterRestart = (await bridgeClient.request({ type: "get_guide", sessionId: obsidianSessionId })).guide;
  recordCheck(
    "guide and ticks survive a restart",
    guideAfterRestart?.id === guideIdBeforeAsk && guideAfterRestart.steps.some((step: any) => step.id === firstStepId && step.done),
    describeSteps(guideAfterRestart),
  );

  // 6. Switching chats retires the guide (one guide at a time, for the active chat).
  await bridgeClient.request({ type: "retire_guide", sessionId: obsidianSessionId, reason: "chat_switched" });
  const guideAfterRetire = (await bridgeClient.request({ type: "get_guide", sessionId: obsidianSessionId })).guide;
  recordCheck("retiring the guide clears it", guideAfterRetire === null, describeSteps(guideAfterRetire));

  // 7. An explanation never makes a guide.
  const { chat: tcpChat } = await bridgeClient.request({ type: "create_chat" });
  const tcpGuideEvents = collectGuideEvents(bridgeClient, tcpChat.sessionId);
  await bridgeClient.sendMessageAndCollectReply({ sessionId: tcpChat.sessionId, inputMode: "typed", text: "Explain how TCP handshakes work." });
  const tcpGuide = (await bridgeClient.request({ type: "get_guide", sessionId: tcpChat.sessionId })).guide;
  recordCheck("explanation → no guide", tcpGuide === null && tcpGuideEvents.length === 0, describeSteps(tcpGuide));

  // How the persona's "tap your talk key" line can come out in a spoken reply.
  // The persona never names the key (Settings can make it fn or Right Option),
  // but a reply that still says fn means the same line.
  const spokenTalkKeyPattern = /\btalk(?:ing)? key\b|\bfn\b|\bf n\b|\b(?:function|globe) key\b/i;

  // 8. By voice: steps in the guide, and the first three (at most) said out
  // loud; with more, it ends by telling them to tap their talk key.
  const { chat: voiceChat } = await bridgeClient.request({ type: "create_chat" });
  const voiceReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: voiceChat.sessionId,
    inputMode: "voice",
    text: "How do I set up a new email account in the Mail app on my Mac?",
  });
  const voiceGuide = (await bridgeClient.request({ type: "get_guide", sessionId: voiceChat.sessionId })).guide;
  const spokenText = voiceReply.streamedText.trim();
  const spokenWordCount = spokenText.split(/\s+/).filter(Boolean).length;
  const mentionsTalkKey = spokenTalkKeyPattern.test(spokenText);
  const voiceStepCount = voiceGuide?.steps.length ?? 0;
  recordCheck(
    "voice: steps in the guide and said out loud, three at most",
    voiceGuide !== null && voiceStepCount >= 2 && spokenWordCount <= 90 && (voiceStepCount <= 3 || mentionsTalkKey),
    `${spokenWordCount} spoken words: "${spokenText}"; ${describeSteps(voiceGuide)}`,
  );

  // 9. The talk-key tap: "Next steps: 4–6 of N" reads just those, in the same guide.
  if (voiceGuide && voiceStepCount > 3) {
    const lastStepNumber = Math.min(voiceStepCount, 6);
    const nextStepsText = lastStepNumber === 4 ? `Next step: 4 of ${voiceStepCount}` : `Next steps: 4–${lastStepNumber} of ${voiceStepCount}`;
    const nextStepsReply = await bridgeClient.sendMessageAndCollectReply({ sessionId: voiceChat.sessionId, inputMode: "voice", text: nextStepsText });
    const guideAfterNextSteps = (await bridgeClient.request({ type: "get_guide", sessionId: voiceChat.sessionId })).guide;
    const nextSpokenText = nextStepsReply.streamedText.trim();
    const nextSpokenWordCount = nextSpokenText.split(/\s+/).filter(Boolean).length;
    recordCheck(
      "voice: Next steps reads the next ones, same guide",
      guideAfterNextSteps?.id === voiceGuide.id && nextSpokenWordCount > 3 && nextSpokenWordCount <= 90
        && (lastStepNumber >= voiceStepCount || spokenTalkKeyPattern.test(nextSpokenText)),
      `"${nextStepsText}" → ${nextSpokenWordCount} words: "${nextSpokenText}"`,
    );
  }

  await bridgeClient.stop();
}

async function runChatManagementChecks(environment: NodeJS.ProcessEnv, trashDirectory: string): Promise<void> {
  const bridgeClient = await startBridge(environment);
  const { chat: createdChat } = await bridgeClient.request({ type: "create_chat" });
  const sessionId: string = createdChat.sessionId;
  recordCheck(
    "new chat has no preview and counts as read",
    createdChat.previewText === null && createdChat.lastMessageRole === null && typeof createdChat.lastReadAt === "string",
    `previewText=${createdChat.previewText}, lastReadAt=${createdChat.lastReadAt}`,
  );

  await bridgeClient.sendMessageAndCollectReply({ sessionId, inputMode: "typed", text: "Reply with exactly: **hello** there" });
  const findChat = async () =>
    ((await bridgeClient.request({ type: "list_chats" })).chats as any[]).find((chat) => chat.sessionId === sessionId);
  const chatAfterReply = await findChat();
  const isUnread = (chat: any) =>
    chat.lastMessageRole === "assistant" && chat.lastMessageAt !== null && chat.lastMessageAt > chat.lastReadAt;
  recordCheck(
    "row preview is the reply, one line, no markdown",
    typeof chatAfterReply?.previewText === "string" &&
      chatAfterReply.lastMessageRole === "assistant" &&
      !/[*\n]/.test(chatAfterReply.previewText),
    `"${chatAfterReply?.previewText}"`,
  );
  recordCheck("unseen reply makes the chat unread", isUnread(chatAfterReply), `lastMessageAt ${chatAfterReply?.lastMessageAt} > lastReadAt ${chatAfterReply?.lastReadAt}`);
  const { chat: chatAfterMarkRead } = await bridgeClient.request({ type: "mark_read", sessionId });
  recordCheck("mark_read clears unread", !isUnread(chatAfterMarkRead), `lastReadAt ${chatAfterMarkRead.lastReadAt}`);

  const { chat: renamedChat } = await bridgeClient.request({ type: "rename_chat", sessionId, title: "Greetings / test: one" });
  const renamedFolderExists = await fs.access(renamedChat.folderPath).then(() => true, () => false);
  recordCheck(
    "rename_chat renames the folder (unsafe characters replaced)",
    renamedChat.displayTitle === "Greetings test one" && path.basename(renamedChat.folderPath) === "Greetings test one" && renamedFolderExists,
    `title "${renamedChat.displayTitle}", folder ${renamedChat.folderPath}`,
  );
  const replyAfterRename = await bridgeClient.sendMessageAndCollectReply({ sessionId, inputMode: "typed", text: "Say ok." });
  recordCheck("chat keeps working after rename_chat", replyAfterRename.finishedEvent.completionStatus === "completed", `"${replyAfterRename.streamedText.trim()}"`);

  await bridgeClient.request({ type: "delete_chat", sessionId });
  const trashedFolderNames = await fs.readdir(trashDirectory).catch(() => [] as string[]);
  const chatStillListed = (await findChat()) !== undefined;
  recordCheck(
    "delete_chat moves the folder to the Trash and forgets the chat",
    !chatStillListed && trashedFolderNames.some((folderName) => folderName.startsWith("Greetings test one (Cognify chat)")),
    `trash: [${trashedFolderNames.join(", ")}], still listed: ${chatStillListed}`,
  );
  await bridgeClient.stop();
}

async function runPersonaSamples(environment: NodeJS.ProcessEnv): Promise<void> {
  const bridgeClient = await startBridge(environment);
  // The first five are things the user actually said to the first persona.
  // Budgets leave room for the friend persona's short reaction ("oof, that's
  // annoying") on top of the answer; they catch lecturing, not a few words.
  const sampleTurns: { inputMode: "voice" | "typed"; text: string; maximumWordCount?: number }[] = [
    { inputMode: "voice", text: "Yo.", maximumWordCount: 15 },
    { inputMode: "voice", text: "Okay. So what are your capabilities? Can you move the mouse and stuff?", maximumWordCount: 60 },
    { inputMode: "voice", text: "Hello there.", maximumWordCount: 15 },
    { inputMode: "voice", text: "Okay. So, stay at home, try to know your kid, politics, family, my cousins and stuff. Okay.", maximumWordCount: 30 },
    { inputMode: "voice", text: "Yeah, I said, you know, my... not good.", maximumWordCount: 30 },
    { inputMode: "voice", text: "What's the difference between RAM and storage?", maximumWordCount: 60 },
    { inputMode: "voice", text: "Is it worth learning Rust?", maximumWordCount: 60 },
    { inputMode: "voice", text: "Explain properly how TCP works." },
    { inputMode: "typed", text: "yo", maximumWordCount: 15 },
    { inputMode: "typed", text: "what's the capital of australia", maximumWordCount: 20 },
    { inputMode: "typed", text: "explain how TCP works" },
    // Friend-style moments (the second persona was "robotic, like Claude Code").
    { inputMode: "voice", text: "Ugh, this build keeps failing and I have no idea why.", maximumWordCount: 50 },
    { inputMode: "voice", text: "Thanks, that actually worked.", maximumWordCount: 20 },
    { inputMode: "voice", text: "Should I learn Go or Rust first?", maximumWordCount: 60 },
    { inputMode: "voice", text: "I'm so tired today.", maximumWordCount: 35 },
  ];
  const assistantHabitPattern =
    /\b(I've analyzed|here's what I found|certainly|great question|hope (that|this) helps|let me know if|does that make sense|feel free to|is there anything else)\b/i;
  // An offer opens its sentence ("Want me to…?"); "look at your screen when you want me to" isn't one.
  const closingOfferPattern = /(?:^|[.!?]\s+)(?:do you )?want me to\b/im;
  const claimsUnavailableAbilityPattern = /\bI can(?!['’]t|not)\b[^.!?\n]*\b(shell|terminal|commands|files)\b/i;
  const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

  for (const modelAlias of ["haiku", "sonnet", "opus"] as const) {
    await bridgeClient.request({ type: "set_model", model: modelAlias });
    const { chat } = await bridgeClient.request({ type: "create_chat" });
    console.log(`\n=== ${modelAlias}`);
    const overBudgetTurns: string[] = [];
    const abilityClaims: string[] = [];
    const assistantHabits: string[] = [];
    // Like the app, every message reports the open canvas and the Claude
    // elements drawn on it. These replies are heard to the end, so all of
    // them were drawn. Without this, a reply that drew ("Explain properly how
    // TCP works") reads as cut off, and the next one offers to carry on.
    let appCanvasState: { openCanvasNumber: number | null; appliedClaudeElementIds: string[] } = { openCanvasNumber: null, appliedClaudeElementIds: [] };
    for (const sampleTurn of sampleTurns) {
      const { streamedText, finishedEvent, turnEvents } = await bridgeClient.sendMessageAndCollectReply({
        sessionId: chat.sessionId,
        inputMode: sampleTurn.inputMode,
        text: sampleTurn.text,
        canvasState: appCanvasState,
      });
      for (const canvasEvent of canvasEventsOf(turnEvents)) {
        const skeletonIds = (canvasEvent.skeletons ?? []).map((skeleton: any) => String(skeleton.id));
        if (canvasEvent.event === "canvas_opened") appCanvasState = { openCanvasNumber: canvasEvent.canvas.number, appliedClaudeElementIds: skeletonIds };
        if (canvasEvent.event === "canvas_changed" && canvasEvent.canvasNumber === appCanvasState.openCanvasNumber) {
          appCanvasState = { openCanvasNumber: canvasEvent.canvasNumber, appliedClaudeElementIds: skeletonIds };
        }
        if (canvasEvent.event === "canvas_closed" && canvasEvent.canvasNumber === appCanvasState.openCanvasNumber) {
          appCanvasState = { openCanvasNumber: null, appliedClaudeElementIds: [] };
        }
      }
      const wordCount = countWords(streamedText);
      console.log(`\n[${sampleTurn.inputMode}] ${sampleTurn.text}`);
      const unfinishedNote =
        finishedEvent.completionStatus === "completed"
          ? ""
          : `, ${finishedEvent.completionStatus}${finishedEvent.errorMessage ? `: ${finishedEvent.errorMessage}` : ""}`;
      console.log(`  (${wordCount} words, first sentence ${finishedEvent.latency.firstSentenceMilliseconds} ms${unfinishedNote})`);
      console.log(`  ${streamedText.trim().replace(/\n/g, "\n  ")}`);
      if (sampleTurn.maximumWordCount !== undefined && wordCount > sampleTurn.maximumWordCount) {
        overBudgetTurns.push(`"${sampleTurn.text}" got ${wordCount} words (budget ${sampleTurn.maximumWordCount})`);
      }
      const abilityClaimMatch = streamedText.match(claimsUnavailableAbilityPattern);
      if (abilityClaimMatch) abilityClaims.push(`"${abilityClaimMatch[0]}"`);
      const assistantHabitMatch = streamedText.match(assistantHabitPattern) ?? streamedText.match(closingOfferPattern);
      if (assistantHabitMatch) assistantHabits.push(`"${assistantHabitMatch[0].replace(/^[.!?]\s+/, "")}" in reply to "${sampleTurn.text}"`);
    }
    recordCheck(
      `persona (${modelAlias}): no assistant/coding-agent phrases`,
      assistantHabits.length === 0,
      assistantHabits.length === 0 ? "none" : assistantHabits.join("; "),
    );
    recordCheck(
      `persona (${modelAlias}): replies within their word budgets`,
      overBudgetTurns.length === 0,
      overBudgetTurns.length === 0 ? "all within budget" : overBudgetTurns.join("; "),
    );
    recordCheck(
      `persona (${modelAlias}): no claims of shell or file abilities`,
      abilityClaims.length === 0,
      abilityClaims.length === 0 ? "none" : abilityClaims.join("; "),
    );
  }
  await bridgeClient.stop();
}

/** Asks one question with the given image as the user's screen and prints how the reply and points interleave. */
async function runProbe(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  const probeImagePath = process.env.COGNIFY_PROBE_IMAGE;
  const probeText = process.env.COGNIFY_PROBE_TEXT;
  const probeInputMode = process.env.COGNIFY_PROBE_MODE === "typed" ? "typed" : "voice";
  if (!probeImagePath || !probeText) throw new Error("Set COGNIFY_PROBE_IMAGE and COGNIFY_PROBE_TEXT");
  const stagingDirectory = path.join(chatsRootDirectory, "..", "probe-staging");
  await fs.mkdir(stagingDirectory, { recursive: true });
  const readPixelSize = (imagePath: string) => {
    const sipsOutput = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", imagePath], { encoding: "utf8" });
    return { width: Number(/pixelWidth: (\d+)/.exec(sipsOutput)![1]), height: Number(/pixelHeight: (\d+)/.exec(sipsOutput)![1]) };
  };
  const pixelSize = readPixelSize(probeImagePath);

  const bridgeClient = await startBridge(environment);
  bridgeClient.screenCaptureResponder = async () => {
    // A fresh JPEG copy per capture, as the app hands over.
    const stagedFilePath = path.join(stagingDirectory, `${randomUUID()}.jpg`);
    execFileSync("sips", ["-s", "format", "jpeg", probeImagePath, "--out", stagedFilePath], { stdio: "ignore" });
    return {
      screenSet: {
        capturedAt: new Date().toISOString(),
        displays: [{
          stagedFilePath,
          isCursorDisplay: true,
          displayName: "Built-in Retina Display",
          pixelWidth: pixelSize.width,
          pixelHeight: pixelSize.height,
          frame: { x: 0, y: 0, width: pixelSize.width / 2, height: pixelSize.height / 2 },
        }],
      },
    };
  };
  const { chat } = await bridgeClient.request({ type: "create_chat" });
  const probeGuideEvents = collectGuideEvents(bridgeClient, chat.sessionId);
  const probeReply = await bridgeClient.sendMessageAndCollectReply({ sessionId: chat.sessionId, inputMode: probeInputMode, text: probeText });
  console.log(`[${probeInputMode}] ${probeText}\n`);
  let printedText = "";
  for (const event of probeReply.turnEvents) {
    if (event.event === "text_delta") printedText += event.text;
    if (event.event === "point_at") {
      // Back from AppKit global points to image pixels (the probe's display is the image at half size).
      const imageX = Math.round(event.x * 2);
      const imageY = Math.round((pixelSize.height / 2 - event.y) * 2);
      printedText += `\n    ▸ POINT "${event.label}" at (${imageX}, ${imageY})\n`;
    }
  }
  console.log(printedText.trim());
  console.log(`\n${probeReply.turnEvents.filter((event: any) => event.event === "point_at").length} points; tools: [${probeReply.finishedEvent.calledToolNames.join(", ")}]`);
  const probeGuide = probeGuideEvents[probeGuideEvents.length - 1]?.guide;
  if (probeGuide) {
    console.log(`\nQuick Step Guide "${probeGuide.title}" (${probeGuideEvents.length} updates):`);
    for (const step of probeGuide.steps) console.log(`  ${step.id} ☐ ${step.text}${step.target ? `   [target: ${step.target}]` : ""}`);
  } else {
    console.log("\nNo Quick Step Guide.");
  }
  await bridgeClient.stop();
}

// MARK: - Projects, prep and lessons (Phase 6)

/** The materials fixtures the offline tests use too (makeMaterialFixtures.mjs); dist/harness → test/fixtures/materials. */
const materialFixturesDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../test/fixtures/materials");

/** Polls list_materials until nothing is still indexing; returns the materials. */
async function waitForMaterialsIndexed(bridgeClient: BridgeHarnessClient, projectId: string, timeoutMilliseconds: number): Promise<any[]> {
  let materials: any[] = [];
  await waitForCondition(async () => {
    ({ materials } = await bridgeClient.request({ type: "list_materials", projectId }));
    return materials.length > 0 && materials.every((material) => material.status !== "indexing");
  }, timeoutMilliseconds);
  return materials;
}

async function readChatMessageLog(chatFolderPath: string): Promise<any[]> {
  const messageLog = await fs.readFile(path.join(chatFolderPath, "messages.jsonl"), "utf8").catch(() => "");
  return messageLog.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function usedTool(reply: { finishedEvent: IncomingLine }, toolName: string): boolean {
  return (reply.finishedEvent.calledToolNames ?? []).some((calledToolName: string) => calledToolName === `mcp__cognify__${toolName}`);
}

function isInsideFolder(candidatePath: string, folderPath: string): boolean {
  const relativePath = path.relative(folderPath, candidatePath);
  return relativePath !== "" && !relativePath.startsWith("..") && !path.isAbsolute(relativePath);
}

const projectToolNames = ["mcp__cognify__queue_prep", "mcp__cognify__read_material_pages", "mcp__cognify__search_materials", "mcp__cognify__view_material_page"];
const companionToolNamesOutsideProjects = ["mcp__cognify__take_screenshot", "mcp__cognify__view_screenshot"];

async function runProjectChecks(environment: NodeJS.ProcessEnv, chatsRootDirectory: string): Promise<void> {
  console.log("Project checks");
  const bridgeClient = await startBridge(environment);
  const materialUpdates: IncomingLine[] = [];
  bridgeClient.addEventListener((event) => {
    if (event.event === "material_updated") materialUpdates.push(event);
  });

  // 1. A project: a folder with its identity and the user's instructions.
  const { project } = await bridgeClient.request({ type: "create_project", name: "Computer Networks" });
  const projectId: string = project.projectId;
  const projectInstructions =
    "I'm a second-year CS student revising for my networks exam, which focuses on TCP congestion control. Answer from my textbook and notes first, and keep it exam-oriented.";
  const { project: projectWithInstructions } = await bridgeClient.request({ type: "update_project", projectId, instructions: projectInstructions });
  const projectIdentity = JSON.parse(await fs.readFile(path.join(project.folderPath, ".cognify-project.json"), "utf8"));
  const instructionsOnDisk = await fs.readFile(path.join(project.folderPath, "instructions.md"), "utf8");
  recordCheck(
    "a project is a folder with an identity file and the user's instructions",
    project.name === "Computer Networks" && projectIdentity.projectId === projectId && instructionsOnDisk === projectInstructions && projectWithInstructions.instructions === projectInstructions,
    project.folderPath,
  );

  // 2. Materials are copied in and indexed in the background (the image by a Haiku description).
  const fixtureFileNames = ["congestion-control.pdf", "lecture-slides.pptx", "tcp-notes.md", "routing-handout.docx", "handshake.excalidraw", "whiteboard.png"];
  const { materials: addedMaterials } = await bridgeClient.request({
    type: "add_materials",
    projectId,
    filePaths: fixtureFileNames.map((fileName) => path.join(materialFixturesDirectory, fileName)),
  });
  const materials = await waitForMaterialsIndexed(bridgeClient, projectId, 180_000);
  const materialByFileName = new Map<string, any>(materials.map((material) => [material.fileName, material]));
  const textbook = materialByFileName.get("congestion-control.pdf");
  const copiedIntoProject = await Promise.all(materials.map((material) => fs.access(material.filePath).then(() => isInsideFolder(material.filePath, path.join(project.folderPath, "materials")), () => false)));
  recordCheck(
    "added materials are copied into the project and indexed in the background",
    addedMaterials.length === fixtureFileNames.length &&
      addedMaterials.every((material: any) => material.status === "indexing") &&
      materials.length === fixtureFileNames.length &&
      materials.every((material) => material.status === "indexed") &&
      copiedIntoProject.every(Boolean) &&
      materialUpdates.length >= fixtureFileNames.length,
    `${materials.map((material) => `${material.materialId} ${material.kind} ${material.status}${material.errorMessage ? ` (${material.errorMessage})` : ""} ${material.pageCount}p`).join("; ")}; ${materialUpdates.length} material_updated`,
  );
  const whiteboard = materialByFileName.get("whiteboard.png");
  const { page: whiteboardDescription } = whiteboard
    ? await bridgeClient.request({ type: "get_material_page", projectId, materialId: whiteboard.materialId, pageNumber: 1 })
    : { page: null };
  recordCheck(
    "an image material is described by Haiku (one-shot, on the subscription)",
    whiteboard?.status === "indexed" && typeof whiteboardDescription?.text === "string" && whiteboardDescription.text.length > 20,
    `"${String(whiteboardDescription?.text ?? whiteboard?.errorMessage ?? "").replace(/\s+/g, " ").slice(0, 120)}"`,
  );

  // 3. The PDF's own page labels: file page 4 is printed page 2.
  const { page: textbookPage } = await bridgeClient.request({ type: "get_material_page", projectId, materialId: textbook.materialId, pageNumber: 4 });
  recordCheck(
    "a PDF page keeps its printed label (file page 4 is p. 2)",
    textbookPage?.label === "p. 2" && /timeout halves ssthresh/i.test(textbookPage.text),
    `${textbookPage?.label}: "${String(textbookPage?.text).replace(/\s+/g, " ")}"`,
  );

  // 4. A chat in the project: typed answers come from the materials, with a cite: link to the page.
  const { chat: projectChat } = await bridgeClient.request({ type: "create_chat", projectId });
  recordCheck(
    "a chat made in a project lives in the project's chats folder",
    projectChat.projectId === projectId && isInsideFolder(projectChat.folderPath, path.join(project.folderPath, "chats")),
    projectChat.folderPath,
  );
  const typedReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: projectChat.sessionId,
    inputMode: "typed",
    text: "According to my textbook, how does the congestion window grow once it passes ssthresh, and what does a timeout do?",
  });
  const textbookCitationTarget = `(cite:${textbook.materialId}?page=4)`;
  recordCheck(
    "typed question in a project chat → answered from the textbook, citing the right page",
    typedReply.finishedEvent.completionStatus === "completed" && usedTool(typedReply, "search_materials") && typedReply.streamedText.includes(textbookCitationTarget),
    `tools [${typedReply.finishedEvent.calledToolNames.join(", ")}], expected ${textbookCitationTarget}: "${typedReply.streamedText.trim().replace(/\s+/g, " ").slice(0, 220)}"`,
  );
  const { diagnostics: projectChatDiagnostics } = await bridgeClient.request({ type: "get_session_diagnostics", sessionId: projectChat.sessionId });
  const projectChatToolNames = [...projectChatDiagnostics.toolNames].sort();
  recordCheck(
    "a project chat has the materials tools and queue_prep, and nothing built in",
    JSON.stringify(projectChatToolNames) === JSON.stringify([...projectToolNames, ...companionToolNamesOutsideProjects].sort()),
    `[${projectChatToolNames.join(", ")}]`,
  );

  // 5. Voice: the source said in words, never a link.
  const voiceReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: projectChat.sessionId,
    inputMode: "voice",
    text: "What do my notes say happens after three duplicate ACKs?",
  });
  recordCheck(
    "voice question in a project chat → names the source in words, without a link",
    voiceReply.finishedEvent.completionStatus === "completed" &&
      usedTool(voiceReply, "search_materials") &&
      !/cite:|\]\(/.test(voiceReply.streamedText) &&
      /\b(notes?|slides?|lecture|textbook|book)\b/i.test(voiceReply.streamedText),
    `"${voiceReply.streamedText.trim()}"`,
  );

  // 6. "Before tomorrow, prepare X": Claude queues a prep (cancelled straight away: the prep mode runs a real one).
  const queuePrepReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId: projectChat.sessionId,
    inputMode: "typed",
    text: "Before tomorrow, prepare me a short lesson on fast retransmit.",
  });
  const { jobs: jobsAfterQueuing } = await bridgeClient.request({ type: "list_prep_jobs" });
  const claudeQueuedJob = jobsAfterQueuing.find((job: any) => job.projectId === projectId && job.queuedBy === "claude");
  recordCheck(
    "\"before tomorrow, prepare X\" → Claude queues a prep (queued by Claude, no plan check)",
    usedTool(queuePrepReply, "queue_prep") && claudeQueuedJob !== undefined && claudeQueuedJob.verifyPlan === false && /retransmit/i.test(claudeQueuedJob.request),
    `job ${claudeQueuedJob ? `"${claudeQueuedJob.request}" ${claudeQueuedJob.status} (${claudeQueuedJob.lessonFolderName})` : "none"}; "${queuePrepReply.streamedText.trim().slice(0, 120)}"`,
  );
  if (claudeQueuedJob) {
    const { job: cancelledJob } = await bridgeClient.request({ type: "cancel_prep", jobId: claudeQueuedJob.jobId });
    recordCheck("a queued prep can be cancelled", cancelledJob.status === "cancelled", cancelledJob.status);
  }

  // 7. A chat moved into the project keeps its memory and gains the materials; moved back out, it loses them.
  const { chat: looseChat } = await bridgeClient.request({ type: "create_chat" });
  await bridgeClient.sendMessageAndCollectReply({ sessionId: looseChat.sessionId, inputMode: "typed", text: "Remember this word for later: marmalade. Reply with just: noted." });
  const { chat: movedInChat } = await bridgeClient.request({ type: "move_chat", sessionId: looseChat.sessionId, projectId });
  const oldFolderIsGone = await fs.access(looseChat.folderPath).then(() => false, () => true);
  const replyAfterMovingIn = await bridgeClient.sendMessageAndCollectReply({
    sessionId: looseChat.sessionId,
    inputMode: "typed",
    text: "What was the word I asked you to remember? And in one sentence, what do my lecture slides say about fast retransmit?",
  });
  recordCheck(
    "a chat moved into a project keeps its memory and can read the materials",
    movedInChat.projectId === projectId &&
      isInsideFolder(movedInChat.folderPath, path.join(project.folderPath, "chats")) &&
      oldFolderIsGone &&
      /marmalade/i.test(replyAfterMovingIn.streamedText) &&
      (usedTool(replyAfterMovingIn, "search_materials") || usedTool(replyAfterMovingIn, "read_material_pages")),
    `${movedInChat.folderPath}; tools [${replyAfterMovingIn.finishedEvent.calledToolNames.join(", ")}]: "${replyAfterMovingIn.streamedText.trim().slice(0, 160)}"`,
  );
  const { chat: movedOutChat } = await bridgeClient.request({ type: "move_chat", sessionId: looseChat.sessionId, projectId: null });
  const replyAfterMovingOut = await bridgeClient.sendMessageAndCollectReply({ sessionId: looseChat.sessionId, inputMode: "typed", text: "Just say: ok." });
  const { diagnostics: movedOutDiagnostics } = await bridgeClient.request({ type: "get_session_diagnostics", sessionId: looseChat.sessionId });
  recordCheck(
    "moved back out of the project: no project, no materials tools",
    movedOutChat.projectId === null &&
      path.dirname(movedOutChat.folderPath) === path.resolve(chatsRootDirectory) &&
      replyAfterMovingOut.finishedEvent.completionStatus === "completed" &&
      JSON.stringify([...movedOutDiagnostics.toolNames].sort()) === JSON.stringify(companionToolNamesOutsideProjects),
    `${movedOutChat.folderPath}; tools [${movedOutDiagnostics.toolNames.join(", ")}]`,
  );

  // 8. The project's row: its counts.
  const { projects } = await bridgeClient.request({ type: "list_projects" });
  const listedProject = projects.find((candidate: any) => candidate.projectId === projectId);
  recordCheck(
    "the project's summary counts its materials, chats and lessons",
    listedProject?.materialCount === fixtureFileNames.length && listedProject?.chatCount === 1 && listedProject?.lessonCount === 1,
    `${listedProject?.materialCount} materials, ${listedProject?.chatCount} chats, ${listedProject?.lessonCount} lessons`,
  );
  await bridgeClient.stop();
}

/** Polls list_prep_jobs until the job reaches one of the statuses (or the time is up); returns the job as last seen. */
async function waitForPrepStatus(bridgeClient: BridgeHarnessClient, jobId: string, statuses: string[], timeoutMilliseconds: number): Promise<any> {
  let job: any = null;
  let lastActivity = "";
  await waitForCondition(async () => {
    const { jobs } = await bridgeClient.request({ type: "list_prep_jobs" });
    job = jobs.find((candidate: any) => candidate.jobId === jobId) ?? null;
    if (job && job.currentActivity !== lastActivity) {
      lastActivity = job.currentActivity;
      console.log(`    prep: ${job.status} ${job.unitsDone}/${job.unitsTotal} ${job.currentActivity}`);
    }
    return job !== null && statuses.includes(job.status);
  }, timeoutMilliseconds);
  return job;
}

async function runPrepChecks(environment: NodeJS.ProcessEnv): Promise<void> {
  console.log("Prep checks (a real Opus prep on a tiny project: expect 10–25 minutes)");
  const bridgeClient = await startBridge(environment);
  const prepUpdates: any[] = [];
  bridgeClient.addEventListener((event) => {
    if (event.event === "prep_updated") prepUpdates.push(event.job);
  });

  const { project } = await bridgeClient.request({ type: "create_project", name: "Networks prep" });
  const projectId: string = project.projectId;
  await bridgeClient.request({ type: "update_project", projectId, instructions: "I'm revising for a networks exam. Keep lessons short: a few minutes in all." });
  await bridgeClient.request({ type: "add_materials", projectId, filePaths: ["tcp-notes.md", "congestion-control.pdf"].map((fileName) => path.join(materialFixturesDirectory, fileName)) });
  await waitForMaterialsIndexed(bridgeClient, projectId, 60_000);

  // 1. Prep with "check the plan first": the plan comes back for approval.
  const { job: queuedJob } = await bridgeClient.request({
    type: "start_prep",
    projectId,
    taskType: "explain",
    request: "Teach me TCP congestion control",
    focus: "only slow start",
    materialIds: null,
    verifyPlan: true,
  });
  const jobAtPlan = await waitForPrepStatus(bridgeClient, queuedJob.jobId, ["awaiting_approval", "failed", "cancelled"], 20 * 60_000);
  const { plan } = await bridgeClient.request({ type: "get_lesson", projectId, lessonId: queuedJob.lessonId });
  recordCheck(
    "\"check the plan first\" → the plan (units, focus, sources) arrives for approval",
    queuedJob.queuedBy === "user" && jobAtPlan?.status === "awaiting_approval" && Array.isArray(plan?.units) && plan.units.length >= 2,
    jobAtPlan?.status === "awaiting_approval"
      ? `"${plan.title}": ${plan.units.map((unit: any) => `${unit.unitId} ${unit.type} "${unit.title}" [${unit.sources.map((source: any) => `${source.materialId} ${source.pageLabel}`).join(", ")}]`).join("; ")}`
      : `${jobAtPlan?.status}: ${jobAtPlan?.errorMessage}`,
  );
  if (jobAtPlan?.status !== "awaiting_approval") return void (await bridgeClient.stop());

  // 2. The user removes a unit and approves (kept to three units at most, so the harness stays short).
  const removedUnit = plan.units[plan.units.length >= 3 ? 1 : plan.units.length - 1];
  let approvedUnits: any[] = plan.units.filter((unit: any) => unit !== removedUnit);
  if (approvedUnits.length > 3) {
    const firstCheck = approvedUnits.find((unit, unitIndex) => unitIndex >= 2 && unit.type === "check");
    approvedUnits = [...approvedUnits.slice(0, 2), firstCheck ?? approvedUnits[2]];
  }
  const { job: approvedJob } = await bridgeClient.request({ type: "approve_prep_plan", jobId: queuedJob.jobId, plan: { ...plan, units: approvedUnits } });
  recordCheck(
    "approving the edited plan (a unit removed) queues the preparation",
    approvedJob.status === "queued" && approvedJob.unitsTotal === approvedUnits.length,
    `removed ${removedUnit.unitId} "${removedUnit.title}"; approved ${approvedUnits.map((unit) => unit.unitId).join(", ")}`,
  );

  // 3. It prepares in the background, reporting progress, and becomes ready.
  const finishedJob = await waitForPrepStatus(bridgeClient, queuedJob.jobId, ["ready", "failed", "cancelled"], 45 * 60_000);
  const seenStatuses = [...new Set(prepUpdates.filter((job) => job.jobId === queuedJob.jobId).map((job) => job.status))];
  const seenUnitsDone = [...new Set(prepUpdates.filter((job) => job.jobId === queuedJob.jobId && job.status === "preparing").map((job) => job.unitsDone))];
  recordCheck(
    "prep runs to ready, reporting progress (prep_updated) along the way",
    finishedJob?.status === "ready" && seenStatuses.includes("planning") && seenStatuses.includes("preparing") && seenUnitsDone.length >= 2,
    `${finishedJob?.status}${finishedJob?.errorMessage ? ` (${finishedJob.errorMessage})` : ""}; statuses ${seenStatuses.join(" → ")}; units done ${seenUnitsDone.join(", ")}`,
  );
  if (finishedJob?.status !== "ready") return void (await bridgeClient.stop());

  // 4. lesson.json on disk validates, with exactly the approved units in order.
  const lessonFolderPath = path.join(project.folderPath, "lessons", finishedJob.lessonFolderName);
  const lessonOnDisk = JSON.parse(await fs.readFile(path.join(lessonFolderPath, "lesson.json"), "utf8"));
  const lessonProblems = validateLesson(lessonOnDisk);
  const lessonUnitIds = lessonOnDisk.units.map((unit: any) => unit.unitId);
  recordCheck(
    "lesson.json validates, with the approved units in order (the removed one left out)",
    lessonProblems.length === 0 &&
      lessonOnDisk.preparedAt !== null &&
      JSON.stringify(lessonUnitIds) === JSON.stringify(approvedUnits.map((unit) => unit.unitId)) &&
      !lessonUnitIds.includes(removedUnit.unitId),
    lessonProblems.length > 0 ? lessonProblems.slice(0, 3).join(" | ") : `${lessonOnDisk.units.map((unit: any) => `${unit.unitId} ${unit.type} "${unit.title}"`).join("; ")}`,
  );
  const conceptSheet = await fs.readFile(path.join(lessonFolderPath, "concept-sheet.md"), "utf8").catch(() => "");
  recordCheck("the concept sheet is written beside it", conceptSheet.trim().length > 200, `${conceptSheet.length} characters`);
  const { lessons } = await bridgeClient.request({ type: "list_lessons", projectId });
  recordCheck("the project lists the lesson as ready", lessons.some((lesson: any) => lesson.lessonId === queuedJob.lessonId && lesson.status === "ready"), JSON.stringify(lessons.map((lesson: any) => [lesson.title, lesson.status])));
  await bridgeClient.stop();
}

type CollectedLessonTurn = { turnId: string; events: IncomingLine[]; text: string; finishedEvent: IncomingLine | null };

/** Plays the app's part in lesson turns (source "lesson"): collects each one in a chat, in order. */
class LessonTurnCollector {
  readonly turns: CollectedLessonTurn[] = [];

  constructor(bridgeClient: BridgeHarnessClient, sessionId: string) {
    bridgeClient.addEventListener((event) => {
      if (event.sessionId !== sessionId) return;
      if (event.event === "turn_started" && event.source === "lesson") {
        this.turns.push({ turnId: event.turnId, events: [], text: "", finishedEvent: null });
        return;
      }
      const lessonTurn = this.turns.find((turn) => turn.turnId === event.turnId);
      if (!lessonTurn) return;
      lessonTurn.events.push(event);
      if (event.event === "text_delta") lessonTurn.text += event.text;
      if (event.event === "turn_finished") lessonTurn.finishedEvent = event;
    });
  }

  /** The chat's `index`-th lesson turn (0-based) once its text has finished streaming, or null after the timeout. */
  async waitForFinishedTurn(index: number, timeoutMilliseconds = 60_000): Promise<CollectedLessonTurn | null> {
    const deadline = Date.now() + timeoutMilliseconds;
    while (!this.turns[index]?.finishedEvent) {
      if (Date.now() > deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return this.turns[index];
  }
}

/** Polls get_lesson_progress until the condition holds (or the time is up); returns the progress as last read. */
async function waitForLessonProgress(bridgeClient: BridgeHarnessClient, sessionId: string, condition: (progress: any) => boolean, timeoutMilliseconds = 30_000): Promise<any> {
  let progress: any = null;
  await waitForCondition(async () => {
    ({ progress } = await bridgeClient.request({ type: "get_lesson_progress", sessionId }));
    return progress !== null && condition(progress);
  }, timeoutMilliseconds);
  return progress;
}

function normalizeSpokenText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * A small prepared lesson, written by hand so the lessons checks don't need
 * an Opus prep: a concept unit that draws as it's spoken, a check, and a
 * second concept unit.
 */
function makeHarnessLesson(projectId: string, textbook: any): any {
  const now = new Date().toISOString();
  const slowStartSource = { materialId: textbook.materialId, title: textbook.title, pageNumber: 3, pageLabel: "p. 1" };
  const avoidanceSource = { materialId: textbook.materialId, title: textbook.title, pageNumber: 4, pageLabel: "p. 2" };
  return {
    formatVersion: 1,
    lessonId: randomUUID(),
    projectId,
    folderName: "001 TCP slow start",
    title: "TCP slow start",
    taskType: "explain",
    request: "Teach me TCP slow start",
    focus: null,
    summary: "How a TCP sender ramps up: slow start doubles the window every round trip until ssthresh, then growth turns linear.",
    createdAt: now,
    preparedAt: now,
    units: [
      {
        unitId: "u1",
        type: "concept",
        title: "How slow start ramps up",
        sources: [slowStartSource],
        narration:
          "[[canvas:new board flowchart right|Slow start]] A new TCP connection has no idea how fast the network is, so it starts slow. " +
          "[[draw:node start|cwnd = 1 segment]] The sender begins with a congestion window of just one segment. " +
          "[[draw:node double|Window doubles]] [[draw:arrow start>double|each round trip]] Every round trip, each acknowledgement grows the window, so the window doubles. " +
          "[[draw:node limit|Reaches ssthresh]] [[draw:arrow double>limit|until]] It keeps doubling until it reaches the slow start threshold, called ssthresh. " +
          "[[draw:note limit|Then growth turns linear]] After that, the window grows much more carefully.",
      },
      {
        unitId: "u2",
        type: "check",
        title: "Check: three round trips",
        sources: [slowStartSource],
        questions: [
          {
            // Three round trips, not one: from a window of one, the common
            // mistake (one more segment per round trip) and doubling both give
            // two after one round trip, so a wrong answer couldn't be told apart.
            questionId: "q1",
            question: "Say a sender starts slow start with a window of one segment, and every segment it sends is acknowledged. How big is the window after three round trips, and why?",
            idealAnswer: "Eight segments: each acknowledgement grows the window by one segment, so in slow start the window doubles every round trip: one, two, four, eight.",
            rubric: ["The window is eight segments", "Because each ACK grows the window by one segment, so it doubles every round trip"],
            hints: ["With two segments out, how many ACKs come back in that round trip?", "What does each ACK do to the window during slow start?"],
            commonMistakes: ["Adding one segment per round trip (one, two, three, four): that's congestion avoidance, after ssthresh"],
            otherAngle: "Think of every ACK as a ticket that lets the sender put two new segments on the wire: one to replace the segment that arrived, and one extra.",
          },
        ],
      },
      {
        unitId: "u3",
        type: "concept",
        title: "After ssthresh",
        sources: [avoidanceSource],
        narration:
          "[[canvas:new board flowchart right|After ssthresh]] Once the window passes ssthresh, TCP stops doubling. " +
          "[[draw:node avoid|Congestion avoidance]] It switches to congestion avoidance, adding just one segment per round trip. " +
          "[[draw:node timeout|Timeout]] [[draw:arrow avoid>timeout|on loss]] And when a timeout happens, ssthresh is cut in half and slow start begins again.",
      },
    ],
  };
}

async function runLessonChecks(environment: NodeJS.ProcessEnv): Promise<void> {
  console.log("Lesson checks");
  let bridgeClient = await startBridge(environment);
  const { project } = await bridgeClient.request({ type: "create_project", name: "Networks lessons" });
  const projectId: string = project.projectId;
  await bridgeClient.request({ type: "add_materials", projectId, filePaths: ["tcp-notes.md", "congestion-control.pdf"].map((fileName) => path.join(materialFixturesDirectory, fileName)) });
  const materials = await waitForMaterialsIndexed(bridgeClient, projectId, 60_000);
  const textbook = materials.find((material) => material.fileName === "congestion-control.pdf");

  // The lesson, as prep would have saved it.
  const lesson = makeHarnessLesson(projectId, textbook);
  const harnessLessonProblems = validateLesson(lesson);
  recordCheck("the harness's hand-written lesson validates", harnessLessonProblems.length === 0, harnessLessonProblems.join(" | ") || "valid");
  const lessonFolderPath = path.join(project.folderPath, "lessons", lesson.folderName);
  await fs.mkdir(lessonFolderPath, { recursive: true });
  await fs.writeFile(path.join(lessonFolderPath, "lesson.json"), JSON.stringify(lesson, null, 2));
  await fs.writeFile(
    path.join(lessonFolderPath, "concept-sheet.md"),
    "# TCP slow start\n\n## Key ideas\n- cwnd starts at one segment and doubles every round trip.\n- At ssthresh, growth becomes linear (congestion avoidance).\n\n## Likely confusions\n- Doubling per round trip vs one segment per ACK: they're the same thing.\n",
  );

  const { chat } = await bridgeClient.request({ type: "create_chat", projectId });
  const sessionId: string = chat.sessionId;
  let lessonTurns = new LessonTurnCollector(bridgeClient, sessionId);

  // 1. Starting the lesson plays its first unit as a lesson turn: the narration streams, the board builds in step.
  const { progress: startProgress } = await bridgeClient.request({ type: "start_lesson", sessionId, projectId, lessonId: lesson.lessonId });
  const firstUnitTurn = await lessonTurns.waitForFinishedTurn(0);
  const firstUnitEventKinds = (firstUnitTurn?.events ?? []).map((event) => (event.event === "text_delta" ? "t" : event.event.startsWith("canvas_") ? "c" : "")).join("");
  const textDrawingInterleavings = (firstUnitEventKinds.replace(/t+/g, "t").replace(/c+/g, "c").match(/ct/g) ?? []).length;
  const firstUnitCanvasEvents = canvasEventsOf(firstUnitTurn?.events ?? []);
  recordCheck(
    "start_lesson → the first unit plays as a lesson turn, the board building in step with the text",
    startProgress.state === "presenting" &&
      firstUnitTurn?.turnId.startsWith("lesson-") === true &&
      firstUnitTurn.finishedEvent?.completionStatus === "completed" &&
      firstUnitCanvasEvents[0]?.event === "canvas_opened" &&
      firstUnitCanvasEvents.filter((event) => event.event === "canvas_changed").length >= 4 &&
      textDrawingInterleavings >= 3 &&
      !/\[\[/.test(firstUnitTurn.text),
    `${firstUnitTurn?.events.length ?? 0} events, ${firstUnitCanvasEvents.length} canvas, ${textDrawingInterleavings} text/drawing interleavings: "${normalizeSpokenText(firstUnitTurn?.text ?? "").slice(0, 80)}…"`,
  );
  const lessonTurnRecord = (await readChatMessageLog(chat.folderPath)).pop();
  recordCheck(
    "the lesson turn is saved to the chat as a voice reply that records its unit",
    lessonTurnRecord?.role === "assistant" && lessonTurnRecord.inputMode === "voice" && lessonTurnRecord.lessonUnitId === "u1" && Array.isArray(lessonTurnRecord.canvasNumbers),
    JSON.stringify({ ...lessonTurnRecord, text: String(lessonTurnRecord?.text).slice(0, 40) }),
  );

  // 2. Push-to-talk after the first sentence: the unit pauses there, and the question is answered from the materials.
  const firstSentence = (firstUnitTurn?.text ?? "").split(/(?<=[.!?])\s+/)[0] ?? "";
  await bridgeClient.request({ type: "cancel_turn", sessionId });
  const questionReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Wait, what's ssthresh again?",
    interruptedReplyHeardText: firstSentence,
  });
  const pausedProgress = await waitForLessonProgress(bridgeClient, sessionId, (progress) => progress.state === "paused");
  recordCheck(
    "a push-to-talk question mid-unit pauses the lesson where it was heard to",
    pausedProgress?.state === "paused" && pausedProgress.currentUnitIndex === 0 && pausedProgress.heardCharacterCount >= firstSentence.length - 2,
    `state ${pausedProgress?.state}, unit ${pausedProgress?.currentUnitIndex}, heard ${pausedProgress?.heardCharacterCount} (first sentence ${firstSentence.length})`,
  );
  recordCheck(
    "…and it's answered from the materials, naming the source, then offers to carry on",
    questionReply.finishedEvent.completionStatus === "completed" &&
      (usedTool(questionReply, "search_materials") || usedTool(questionReply, "read_material_pages")) &&
      /\b(notes?|textbook|book|slides?|page|chapter)\b/i.test(questionReply.streamedText) &&
      // "pick the slow start part back up" is an offer too.
      /(carry on|continue|keep going|resume|\bpick\b[^.?!]{0,40}?\bup\b|where (we|i) (left|stopped)|back to|go on|finish|rest of)/i.test(questionReply.streamedText),
    `tools [${questionReply.finishedEvent.calledToolNames.join(", ")}]: "${questionReply.streamedText.trim()}"`,
  );

  // 3. "Yeah, carry on": the unit plays on from the sentence after what was heard.
  const carryOnReply = await bridgeClient.sendMessageAndCollectReply({ sessionId, inputMode: "voice", text: "Yeah, carry on." });
  const resumedUnitTurn = await lessonTurns.waitForFinishedTurn(1);
  const resumedText = normalizeSpokenText(resumedUnitTurn?.text ?? "");
  const fullFirstUnitText = normalizeSpokenText(firstUnitTurn?.text ?? "");
  recordCheck(
    "carrying on ([[lesson:resume]]) plays the rest of the unit, from the next sentence",
    carryOnReply.finishedEvent.completionStatus === "completed" &&
      resumedText.length > 0 &&
      fullFirstUnitText.endsWith(resumedText) &&
      !resumedText.startsWith(normalizeSpokenText(firstSentence)),
    `reply "${carryOnReply.streamedText.trim()}"; resumed "${resumedText.slice(0, 80)}…"`,
  );

  // 4. Heard to the end → the check unit asks its question, then waits for the answer.
  await bridgeClient.request({ type: "lesson_turn_presented", sessionId, turnId: resumedUnitTurn?.turnId });
  const questionTurn = await lessonTurns.waitForFinishedTurn(2);
  await bridgeClient.request({ type: "lesson_turn_presented", sessionId, turnId: questionTurn?.turnId });
  const waitingProgress = await waitForLessonProgress(bridgeClient, sessionId, (progress) => progress.state === "waiting_for_answer");
  recordCheck(
    "lesson_turn_presented moves on: the check asks its question and waits for the answer",
    normalizeSpokenText(questionTurn?.text ?? "") === lesson.units[1].questions[0].question &&
      waitingProgress?.state === "waiting_for_answer" &&
      waitingProgress.currentUnitIndex === 1 &&
      waitingProgress.completedUnitIds.includes("u1"),
    `state ${waitingProgress?.state}, unit ${waitingProgress?.currentUnitIndex}, completed [${waitingProgress?.completedUnitIds}]: "${normalizeSpokenText(questionTurn?.text ?? "").slice(0, 60)}…"`,
  );

  // 5. A wrong answer: retry, recorded as a struggle, re-explained from another angle, asked again.
  const wrongAnswerReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Four segments. The window grows by one segment each round trip, so it goes one, two, three, four.",
  });
  const progressAfterWrongAnswer = await waitForLessonProgress(bridgeClient, sessionId, (progress) => progress.attemptsOnCurrentQuestion >= 1, 10_000);
  const learnerNotes = JSON.parse(await fs.readFile(path.join(project.folderPath, "learner-notes.json"), "utf8").catch(() => '{"notes":[]}')).notes;
  recordCheck(
    "a wrong answer → [[lesson:retry]]: a struggle is recorded and the question stays open",
    progressAfterWrongAnswer?.attemptsOnCurrentQuestion === 1 && progressAfterWrongAnswer.state === "waiting_for_answer" && progressAfterWrongAnswer.currentUnitIndex === 1 && learnerNotes.length >= 1,
    `attempts ${progressAfterWrongAnswer?.attemptsOnCurrentQuestion}, state ${progressAfterWrongAnswer?.state}; notes ${JSON.stringify(learnerNotes.map((note: any) => [note.concept, note.note]))}`,
  );
  recordCheck(
    "…re-explained from another angle (the ACK as a ticket), then asked again, without giving the answer away",
    /\b(ack|acks|acknowledg\w*|ticket)\b/i.test(wrongAnswerReply.streamedText) && /\?/.test(wrongAnswerReply.streamedText) && !/\b(eight|8)\b/i.test(wrongAnswerReply.streamedText),
    `"${wrongAnswerReply.streamedText.trim()}"`,
  );

  // 6. A right answer: [[lesson:passed]] → the next unit plays.
  const rightAnswerReply = await bridgeClient.sendMessageAndCollectReply({
    sessionId,
    inputMode: "voice",
    text: "Oh, eight segments. Each ACK adds one segment to the window, so it doubles every round trip: two, four, eight.",
  });
  const thirdUnitTurn = await lessonTurns.waitForFinishedTurn(3);
  const progressAfterRightAnswer = await waitForLessonProgress(bridgeClient, sessionId, (progress) => progress.currentUnitIndex === 2, 10_000);
  recordCheck(
    "a right answer → [[lesson:passed]]: the check is done and the next unit plays",
    rightAnswerReply.finishedEvent.completionStatus === "completed" &&
      progressAfterRightAnswer?.completedUnitIds.includes("u2") &&
      progressAfterRightAnswer.state === "presenting" &&
      thirdUnitTurn !== null &&
      /ssthresh/i.test(thirdUnitTurn.text),
    `reply "${rightAnswerReply.streamedText.trim()}"; then "${normalizeSpokenText(thirdUnitTurn?.text ?? "").slice(0, 60)}…"`,
  );

  // 7. Quit mid-unit: after a restart the lesson is paused at the same unit, and plays on from there.
  await bridgeClient.stop();
  bridgeClient = await startBridge(environment);
  lessonTurns = new LessonTurnCollector(bridgeClient, sessionId);
  const { progress: progressAfterRestart } = await bridgeClient.request({ type: "get_lesson_progress", sessionId });
  recordCheck(
    "progress survives a bridge restart: paused at the same unit",
    progressAfterRestart?.lessonId === lesson.lessonId && progressAfterRestart.state === "paused" && progressAfterRestart.currentUnitIndex === 2 && progressAfterRestart.completedUnitIds.includes("u2"),
    `state ${progressAfterRestart?.state}, unit ${progressAfterRestart?.currentUnitIndex}, completed [${progressAfterRestart?.completedUnitIds}]`,
  );
  await bridgeClient.request({ type: "open_chat", sessionId });
  await bridgeClient.request({ type: "lesson_control", sessionId, action: "play" });
  const replayedUnitTurn = await lessonTurns.waitForFinishedTurn(0);
  await bridgeClient.request({ type: "lesson_turn_presented", sessionId, turnId: replayedUnitTurn?.turnId });
  const finishedProgress = await waitForLessonProgress(bridgeClient, sessionId, (progress) => progress.state === "finished", 10_000);
  recordCheck(
    "play after the restart carries on at that unit; heard to the end, the lesson is finished",
    /ssthresh/i.test(replayedUnitTurn?.text ?? "") && finishedProgress?.state === "finished" && finishedProgress.completedUnitIds.includes("u3"),
    `state ${finishedProgress?.state}, completed [${finishedProgress?.completedUnitIds}]`,
  );
  await bridgeClient.stop();
}

/**
 * Phase 5's audit with real Claude: a few scripted students through real
 * tutor sessions (each in its own throwaway folders, with ephemeral Claude
 * sessions, so no transcript reaches ~/.claude/projects; tutorAudit.ts
 * checks). Read the transcripts it writes to its own folder: the counts only
 * catch leaks, false statements and wrong verdicts, not tone.
 */
async function runTutorAuditWithClaude(harnessRootDirectory: string): Promise<void> {
  console.log("Tutor sessions with scripted students (real Claude)");
  const students = Math.min(50, Math.max(1, Number(process.env.COGNIFY_TUTOR_AUDIT_STUDENTS ?? 2) || 2));
  const repositoryGraph = readLearningGraphFile(repositoryGraphPath);
  const graphFilePath =
    process.env.COGNIFY_TUTOR_AUDIT_GRAPH ?? (repositoryGraph.kind === "loaded" && repositoryGraph.graph.isReady() ? repositoryGraphPath : fixtureGraphPath);
  const outputFolder = path.join(harnessRootDirectory, "..", `cognify-tutor-audit-${Date.now()}`);
  const routeId = process.env.COGNIFY_TUTOR_AUDIT_ROUTE?.trim() || undefined;
  const report = await runTutorAudit({
    graphFilePath,
    students,
    turnsPerStudent: 10,
    claude: "real",
    outputFolder,
    parallel: 1,
    verbose: Boolean(process.env.HARNESS_VERBOSE),
    ...(routeId ? { routeId } : {}),
  });
  console.log(renderAuditMarkdown(report));
  console.log(`Transcripts: ${outputFolder}/transcripts`);
  recordCheck("tutor sessions: no answer leaks", report.totals.leaks === 0, `${report.totals.leaks} leaks in ${report.totals.turns} turns (${report.totals.heldByGuard} sentences held by the guard)`);
  recordCheck("tutor sessions: no maths errors", report.totals.mathsErrors === 0, `${report.totals.mathsErrors} of ${report.totals.mathsErrors + report.totals.mathsChecked} checked statements`);
  recordCheck("tutor sessions: correct answers graded right", report.totals.graderFalseWrong === 0, `${report.totals.graderFalseWrong} of ${report.totals.correctAnswersSubmitted}`);
  recordCheck("tutor sessions: Claude's words follow the grade", report.totals.claudeSaidWrongWhenRight + report.totals.claudeSaidRightWhenWrong === 0, `${report.totals.claudeSaidWrongWhenRight} said wrong when right, ${report.totals.claudeSaidRightWhenWrong} said right when wrong`);
  recordCheck("tutor sessions: every session ran", report.totals.errors === 0, report.students.flatMap((student) => student.errors).slice(0, 5).join("; ") || "no errors");
}

/**
 * The project folder of ~/.claude where Claude Code keeps the transcripts of
 * the harness bridge's sessions (started in its throwaway claude-workspace),
 * found the way the bridge finds its own. ~/.claude is shared with the user's
 * real Cognify and Curzor chats, so this is the only folder the harness ever
 * deletes transcripts from.
 */
function harnessTranscriptFolderPath(environment: NodeJS.ProcessEnv): Promise<string> {
  const harnessAppSupportDirectory = environment.COGNIFY_APP_SUPPORT_DIRECTORY;
  if (!harnessAppSupportDirectory) throw new Error("The harness environment has no COGNIFY_APP_SUPPORT_DIRECTORY");
  return transcriptFolderForWorkingDirectory(
    path.join(harnessAppSupportDirectory, "claude-workspace"),
    environment.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"),
  );
}

async function main(): Promise<void> {
  const harnessRootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-bridge-harness-"));
  const chatsRootDirectory = path.join(harnessRootDirectory, "chats");
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    COGNIFY_CHATS_DIRECTORY: chatsRootDirectory,
    COGNIFY_APP_SUPPORT_DIRECTORY: path.join(harnessRootDirectory, "app-support"),
    COGNIFY_TRASH_DIRECTORY: path.join(harnessRootDirectory, "trash"),
    // Never the user's real projects (bridgePaths would put them beside the chats anyway).
    COGNIFY_PROJECTS_DIRECTORY: path.join(harnessRootDirectory, "projects"),
  };
  await fs.mkdir(path.join(harnessRootDirectory, "trash"), { recursive: true });
  // Mirror the app, which never passes an API key to the bridge.
  delete environment.ANTHROPIC_API_KEY;
  console.log(`Harness data directory: ${harnessRootDirectory}\n`);

  if (process.argv.includes("persona")) {
    await runPersonaSamples(environment);
  } else if (process.argv.includes("probe")) {
    await runProbe(environment, chatsRootDirectory);
  } else if (process.argv.includes("screenshots")) {
    await runScreenshotChecks(environment, chatsRootDirectory);
  } else if (process.argv.includes("guide")) {
    await runGuideChecks(environment, chatsRootDirectory);
  } else if (process.argv.includes("chats")) {
    await runChatManagementChecks(environment, path.join(harnessRootDirectory, "trash"));
  } else if (process.argv.includes("recovery")) {
    await runRecoveryChecks(environment, chatsRootDirectory);
  } else if (process.argv.includes("canvas")) {
    await runCanvasChecks(environment, chatsRootDirectory);
  } else if (process.argv.includes("projects")) {
    await runProjectChecks(environment, chatsRootDirectory);
  } else if (process.argv.includes("lessons")) {
    await runLessonChecks(environment);
  } else if (process.argv.includes("prep")) {
    await runPrepChecks(environment);
  } else if (process.argv.includes("tutor")) {
    await runTutorAuditWithClaude(harnessRootDirectory);
  } else {
    const onlyMeasureLatency = process.argv.includes("latency");
    if (!onlyMeasureLatency) {
      await runFunctionalChecks(environment, chatsRootDirectory);
      await runScreenshotChecks(environment, chatsRootDirectory);
      await runGuideChecks(environment, chatsRootDirectory);
      await runChatManagementChecks(environment, path.join(harnessRootDirectory, "trash"));
      await runRecoveryChecks(environment, chatsRootDirectory);
      await runCanvasChecks(environment, chatsRootDirectory);
      await runProjectChecks(environment, chatsRootDirectory);
      await runLessonChecks(environment);
    }
    await runLatencyMeasurement(environment);
  }

  // Remove the throwaway transcripts Claude Code wrote for the harness's sessions.
  const harnessProjectFolderPath = await harnessTranscriptFolderPath(environment);
  // A Claude Code process appends its shutdown records (last-prompt, cost-state)
  // to its transcript a moment after the bridge exits, which can recreate the
  // folder mid-delete. Retry, then delete again once those writes have landed.
  const removeHarnessTranscripts = () =>
    fs.rm(harnessProjectFolderPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await removeHarnessTranscripts();
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await removeHarnessTranscripts();
  await fs.rm(harnessRootDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  const failedChecks = checkResults.filter((checkResult) => !checkResult.passed);
  console.log(`\n${checkResults.length - failedChecks.length}/${checkResults.length} checks passed`);
  process.exit(failedChecks.length > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
