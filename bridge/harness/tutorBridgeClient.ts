// The real bridge (src/main.js) driven like the app drives it, for the tutor
// audit (tutorAudit.ts) and the tutor integration tests. Each client gets
// its own throwaway data folder: chats, app support, the learner database,
// a copy of the graph and (offline) its own Claude config folder, so it never
// touches the user's chats, learner data or ~/.claude. With real Claude the
// login lives in the real Claude config folder, so the sessions run
// ephemeral instead (COGNIFY_EPHEMERAL_CLAUDE_SESSIONS: no transcript is
// written to ~/.claude/projects, and nothing looks there), and each turn's
// token use is logged (COGNIFY_LOG_CLAUDE_USAGE) for the audit's report.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** dist/harness (or .build-<name>/harness) → dist/src/main.js. */
export const bridgeEntryPointPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/main.js");

export type IncomingLine = { type: "reply" | "event"; [key: string]: any };

/** Where one bridge keeps everything; all inside `rootFolder`. */
export type TutorBridgeFolders = {
  rootFolder: string;
  chatsFolder: string;
  appSupportFolder: string;
  projectsFolder: string;
  learnerDatabasePath: string;
  graphFilePath: string;
  claudeConfigFolder: string;
  scriptedLogPath: string;
};

export function tutorBridgeFolders(rootFolder: string): TutorBridgeFolders {
  return {
    rootFolder,
    chatsFolder: path.join(rootFolder, "chats"),
    appSupportFolder: path.join(rootFolder, "app-support"),
    projectsFolder: path.join(rootFolder, "projects"),
    learnerDatabasePath: path.join(rootFolder, "app-support", "learner.sqlite"),
    graphFilePath: path.join(rootFolder, "graph", "graph.json"),
    claudeConfigFolder: path.join(rootFolder, "claude-config"),
    scriptedLogPath: path.join(rootFolder, "scripted-claude.jsonl"),
  };
}

/**
 * The bridge's environment. `scriptedClaude` is COGNIFY_SCRIPTED_CLAUDE ("brief",
 * "brief,leaky", "replies:<file>"); null runs real Claude on the subscription,
 * which keeps the real Claude config folder (the login lives there), with
 * ephemeral sessions (no transcripts) and usage logging.
 */
export function tutorBridgeEnvironment(folders: TutorBridgeFolders, scriptedClaude: string | null, options: { secondsPerTurn?: number } = {}): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    COGNIFY_CHATS_DIRECTORY: folders.chatsFolder,
    COGNIFY_APP_SUPPORT_DIRECTORY: folders.appSupportFolder,
    COGNIFY_PROJECTS_DIRECTORY: folders.projectsFolder,
    COGNIFY_TRASH_DIRECTORY: path.join(folders.rootFolder, "trash"),
    COGNIFY_LEARNER_DATABASE: folders.learnerDatabasePath,
    COGNIFY_GRAPH_FILE: folders.graphFilePath,
  };
  // Mirror the app, which never passes an API key to the bridge.
  delete environment.ANTHROPIC_API_KEY;
  delete environment.ANTHROPIC_AUTH_TOKEN;
  delete environment.COGNIFY_SCRIPTED_CLAUDE;
  delete environment.COGNIFY_SCRIPTED_CLAUDE_LOG;
  delete environment.COGNIFY_SCRIPTED_SECONDS_PER_TURN;
  delete environment.COGNIFY_EPHEMERAL_CLAUDE_SESSIONS;
  delete environment.COGNIFY_LOG_CLAUDE_USAGE;
  if (!scriptedClaude) {
    // Real Claude: nothing written to (or read from) ~/.claude/projects, and each turn's tokens logged.
    environment.COGNIFY_EPHEMERAL_CLAUDE_SESSIONS = "1";
    environment.COGNIFY_LOG_CLAUDE_USAGE = "1";
  }
  if (scriptedClaude) {
    environment.COGNIFY_SCRIPTED_CLAUDE = scriptedClaude;
    environment.COGNIFY_SCRIPTED_CLAUDE_LOG = folders.scriptedLogPath;
    // Real students take tens of seconds a turn; scripted ones take milliseconds, which the ladder reads as rapid requests.
    environment.COGNIFY_SCRIPTED_SECONDS_PER_TURN = String(options.secondsPerTurn ?? 40);
    // Nothing reads or writes ~/.claude: transcripts are looked for (and never found) here.
    environment.CLAUDE_CONFIG_DIR = folders.claudeConfigFolder;
  }
  for (const folder of [folders.chatsFolder, folders.appSupportFolder, folders.projectsFolder, path.join(folders.rootFolder, "trash"), folders.claudeConfigFolder, path.dirname(folders.graphFilePath)]) {
    fs.mkdirSync(folder, { recursive: true });
  }
  return environment;
}

/** Everything one turn sent, in order, until its turn_finished. */
export type CollectedTurn = {
  turnId: string;
  /** What was shown and spoken (text_delta). */
  visibleText: string;
  events: IncomingLine[];
  practiceCards: any[];
  answerGraded: any | null;
  finished: IncomingLine;
};

export class TutorBridgeClient {
  private readonly bridgeProcess: ChildProcessWithoutNullStreams;
  private readonly pendingReplies = new Map<string, (reply: IncomingLine) => void>();
  private readonly listeners = new Set<(event: IncomingLine) => void>();
  readonly ready: Promise<void>;
  readonly stderrLines: string[] = [];
  private exited = false;

  constructor(environment: NodeJS.ProcessEnv, options: { echoStderr?: boolean } = {}) {
    this.bridgeProcess = spawn(process.execPath, [bridgeEntryPointPath], { env: environment });
    createInterface({ input: this.bridgeProcess.stderr }).on("line", (line) => {
      this.stderrLines.push(line);
      if (options.echoStderr) process.stderr.write(`    bridge: ${line}\n`);
    });
    let markReady: () => void = () => {};
    this.ready = new Promise((resolve) => (markReady = resolve));
    createInterface({ input: this.bridgeProcess.stdout }).on("line", (line) => {
      let incoming: IncomingLine;
      try {
        incoming = JSON.parse(line) as IncomingLine;
      } catch {
        return;
      }
      if (incoming.type === "reply") {
        this.pendingReplies.get(incoming.requestId)?.(incoming);
        this.pendingReplies.delete(incoming.requestId);
        return;
      }
      if (incoming.event === "ready") markReady();
      if (incoming.event === "capture_screens_requested") {
        void this.request({ type: "screens_captured", captureRequestId: incoming.captureRequestId, errorMessage: "No screens in the tutor audit" }).catch(() => {});
      }
      for (const listener of this.listeners) listener(incoming);
    });
    this.bridgeProcess.on("exit", () => (this.exited = true));
  }

  addListener(listener: (event: IncomingLine) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A command's reply (ok: false included, unlike `request`). */
  send(command: Record<string, unknown>): Promise<IncomingLine> {
    const requestId = randomUUID();
    return new Promise<IncomingLine>((resolve) => {
      this.pendingReplies.set(requestId, resolve);
      this.bridgeProcess.stdin.write(`${JSON.stringify({ ...command, requestId })}\n`);
    });
  }

  async request(command: Record<string, unknown>): Promise<any> {
    const reply = await this.send(command);
    if (!reply.ok) throw new Error(`${String(command.type)} failed (${reply.errorCode ?? "no code"}): ${reply.error}`);
    return reply.data;
  }

  /**
   * Sends a command that runs a turn (send_message or a tutor turn command)
   * and collects its events until turn_finished. Resolves with the reply too.
   */
  async runTurn(command: Record<string, unknown>, timeoutMilliseconds = 120_000): Promise<{ reply: IncomingLine; turn: CollectedTurn }> {
    const turnId = typeof command.turnId === "string" ? command.turnId : `turn-${randomUUID()}`;
    const turn: CollectedTurn = { turnId, visibleText: "", events: [], practiceCards: [], answerGraded: null, finished: { type: "event" } };
    let removeListener: () => void = () => {};
    let timer: NodeJS.Timeout | undefined;
    const finished = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`turn ${turnId} didn't finish in ${timeoutMilliseconds / 1000} s`)), timeoutMilliseconds);
      removeListener = this.addListener((event) => {
        if (event.turnId !== turnId) return;
        turn.events.push(event);
        if (event.event === "text_delta") turn.visibleText += event.text;
        if (event.event === "practice_item") turn.practiceCards.push(event.card);
        if (event.event === "answer_graded") turn.answerGraded = event.feedback;
        if (event.event === "turn_finished") {
          clearTimeout(timer);
          turn.finished = event;
          resolve();
        }
      });
    });
    const reply = await this.send({ ...command, turnId });
    if (!reply.ok) {
      // No turn ran: nothing more will come.
      clearTimeout(timer);
      removeListener();
      return { reply, turn };
    }
    try {
      await finished;
    } finally {
      removeListener();
    }
    return { reply, turn };
  }

  /** Closes the bridge's stdin (as the app does when it quits) and waits for it to exit. */
  async close(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.bridgeProcess.once("exit", () => resolve()));
    this.bridgeProcess.stdin.end();
    let giveUpTimer: NodeJS.Timeout | undefined;
    await Promise.race([exited, new Promise((resolve) => (giveUpTimer = setTimeout(resolve, 10_000)))]);
    // Cleared, or it would keep the caller's process alive for the rest of its 10 s.
    clearTimeout(giveUpTimer);
    if (!this.exited) this.bridgeProcess.kill();
  }
}
