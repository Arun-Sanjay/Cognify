// One warm Claude Code session for one chat.
//
// The Agent SDK runs Claude Code as a subprocess. Spawning it costs about
// three seconds, so instead of one query() per message we start a single
// query() in streaming-input mode (the prompt is an async queue we keep
// pushing user messages into) and keep that process alive for as long as the
// chat is open. `startup()` spawns and initializes the process before the
// first message arrives, which takes the cold start off the critical path.

import {
  startup,
  type Options,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type WarmQuery,
} from "@anthropic-ai/claude-agent-sdk";
import { claudeSessionWorkingDirectory } from "./bridgePaths.js";
import { findLiveTranscriptPath } from "./claudeTranscriptFiles.js";
import { buildCompanionSystemPrompt } from "./companionPersona.js";
import type { CompanionModelAlias, TurnInputMode, TurnLatencyMeasurement } from "./protocol.js";

/**
 * The only tools a companion session may ever see are our own MCP tools.
 * Built-in Claude Code tools (Bash, Read, Edit, Write, WebFetch, Task, ...)
 * are removed entirely with `tools: []`; this list is a second line of
 * defence for interactive tools that must never stall a headless session.
 */
const alwaysDisallowedBuiltInToolNames = ["AskUserQuestion", "ExitPlanMode", "EnterPlanMode"];

/** Prefix every tool from our in-process MCP server gets. */
export const companionMcpServerName = "cognify";
export const companionToolNamePrefix = `mcp__${companionMcpServerName}__`;

/**
 * A turn with no SDK message for this long is treated as hung. Text, tool
 * calls and tool results all produce messages, so a healthy turn (even a
 * slow Opus reply or a 20 s screen capture) never goes this quiet.
 */
const turnInactivityTimeoutMilliseconds = 90_000;

/** Sentence-ending punctuation followed by whitespace marks the first full sentence. */
const sentenceBoundaryPattern = /[.!?…](?:["')\]]*)\s/;

export type ChatSessionStartMode =
  /** No transcript exists yet: create the session with our pre-generated ID. */
  | "create_with_preassigned_id"
  /** A transcript exists: resume it (Claude Code keeps the same session ID on resume). */
  | "resume_existing";

/**
 * Audit runs only (the tutor audit's real-Claude mode sets it; the app never
 * does): COGNIFY_EPHEMERAL_CLAUDE_SESSIONS=1 runs every chat's Claude Code
 * with persistSession: false, so no transcript is written to
 * ~/.claude/projects. Nothing can be resumed in this mode, so nothing looks
 * for a transcript either: a session that starts again (a dead process, a
 * changed prompt) starts fresh under the same ID, without its earlier turns.
 */
export function claudeSessionsAreEphemeral(environment: NodeJS.ProcessEnv = process.env): boolean {
  return environment.COGNIFY_EPHEMERAL_CLAUDE_SESSIONS === "1";
}

/**
 * Audit runs only (COGNIFY_LOG_CLAUDE_USAGE=1): each finished turn logs its
 * token use and the session's running cost estimate to stderr as one
 * "[usage] …" line, so a run can be sized. The app never sets it.
 */
function claudeUsageIsLogged(environment: NodeJS.ProcessEnv = process.env): boolean {
  return environment.COGNIFY_LOG_CLAUDE_USAGE === "1";
}

/**
 * The Claude Code subprocess environment: ours, minus Anthropic API
 * credentials. The SDK replaces (not merges) the environment when `env` is
 * set, so start from our own. ANTHROPIC_API_KEY is removed because Claude
 * Code always prefers it over the subscription login.
 */
export function makeSubscriptionOnlyEnvironment(): Record<string, string | undefined> {
  const subprocessEnvironment: Record<string, string | undefined> = { ...process.env };
  delete subprocessEnvironment.ANTHROPIC_API_KEY;
  delete subprocessEnvironment.ANTHROPIC_AUTH_TOKEN;
  subprocessEnvironment.CLAUDE_AGENT_SDK_CLIENT_APP = "cognify/0.1";
  // Keep the persona clean: no auto-memory notes or CLAUDE.md files leaking in.
  subprocessEnvironment.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  subprocessEnvironment.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  return subprocessEnvironment;
}

/**
 * Flag settings for every Claude Code process Cognify starts. They apply even
 * with settingSources: [] and only affect these sessions, never the user's
 * own Claude Code setup.
 */
export const isolatedSessionFlagSettings = {
  // Belt-and-braces; the chat-folder transcript backup is the real guarantee.
  cleanupPeriodDays: 36500,
  // The account's claude.ai connectors (Gmail, Drive, Canva, ...) are
  // otherwise injected as MCP tools even with tools: []. Verified in the harness.
  disableClaudeAiConnectors: true,
  syncClaudeAiSkills: false,
  syncClaudeAiPlugins: false,
};

/** A user message's content: plain text, or text and image blocks (attached screenshots). */
export type UserMessageContent = string | Array<Record<string, unknown>>;

export type TurnCallbacks = {
  onTextDelta: (text: string) => void;
};

export type TurnOutcome = {
  completionStatus: "completed" | "interrupted" | "error";
  fullText: string;
  errorMessage?: string;
  /** Names of every tool Claude called during the turn, in order. */
  calledToolNames: string[];
  latency: TurnLatencyMeasurement;
};

/** Details from the session's init message, exposed so the harness can verify the configuration. */
export type SessionDiagnostics = {
  sessionId: string;
  resolvedModel: string;
  toolNames: string[];
  permissionMode: string;
  apiKeySource: string;
  claudeCodeVersion: string;
};

type ActiveTurn = {
  inputMode: TurnInputMode;
  callbacks: TurnCallbacks;
  sentAtMilliseconds: number;
  sessionWasColdStarted: boolean;
  firstTokenMilliseconds: number | null;
  firstSentenceMilliseconds: number | null;
  accumulatedText: string;
  calledToolNames: string[];
  wasInterruptedByUser: boolean;
  lastSdkMessageAtMilliseconds: number;
  resolveOutcome: (outcome: TurnOutcome) => void;
};

/** Async iterable the SDK reads user messages from; we push into it whenever the user sends one. */
class UserMessageQueue implements AsyncIterable<SDKUserMessage> {
  private pendingMessages: SDKUserMessage[] = [];
  private waitingReader: ((result: IteratorResult<SDKUserMessage>) => void) | null = null;
  private isClosed = false;

  push(userMessage: SDKUserMessage): void {
    if (this.waitingReader) {
      const reader = this.waitingReader;
      this.waitingReader = null;
      reader({ value: userMessage, done: false });
    } else {
      this.pendingMessages.push(userMessage);
    }
  }

  close(): void {
    this.isClosed = true;
    this.waitingReader?.({ value: undefined, done: true });
    this.waitingReader = null;
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const nextPendingMessage = this.pendingMessages.shift();
        if (nextPendingMessage) return Promise.resolve({ value: nextPendingMessage, done: false });
        if (this.isClosed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waitingReader = resolve));
      },
    };
  }
}

export class ClaudeChatSession {
  readonly sessionId: string;
  private modelAlias: CompanionModelAlias;
  /**
   * How the next Claude Code process joins the session. Starts as the chat's
   * mode, and becomes resume_existing once a transcript exists: a process
   * that died after the first turn must resume, because Claude Code refuses
   * to create a session whose ID is already in use.
   */
  private startMode: ChatSessionStartMode;
  private readonly mcpServers: Options["mcpServers"];
  /**
   * The persona, with the chat's project section when it's in a project
   * (buildCompanionSystemPrompt). Fixed for this session's life: the bridge
   * starts a new session (resuming the same transcript) when it changes.
   */
  readonly systemPrompt: string;

  /** One per Claude Code process, so a dead process can never swallow the next message. */
  private userMessageQueue = new UserMessageQueue();
  private runningQuery: Query | null = null;
  private startupPromise: Promise<void> | null = null;
  private activeTurn: ActiveTurn | null = null;
  /** Resolves when the in-progress turn has fully finished; null when idle. */
  private activeTurnFinishedPromise: Promise<void> | null = null;
  /** A turn waiting for the process to start; an interrupt marks it so it's never sent. */
  private startingTurn: { wasInterruptedBeforeStart: boolean } | null = null;
  private isClosed = false;
  private latestDiagnostics: SessionDiagnostics | null = null;
  /** No transcript on disk, and none looked for (claudeSessionsAreEphemeral). */
  readonly isEphemeral: boolean;

  constructor(params: {
    sessionId: string;
    modelAlias: CompanionModelAlias;
    startMode: ChatSessionStartMode;
    mcpServers: Options["mcpServers"];
    /** Defaults to the persona for a chat outside any project. */
    systemPrompt?: string;
    /** Defaults to COGNIFY_EPHEMERAL_CLAUDE_SESSIONS. */
    ephemeral?: boolean;
  }) {
    this.sessionId = params.sessionId;
    this.modelAlias = params.modelAlias;
    this.isEphemeral = params.ephemeral ?? claudeSessionsAreEphemeral();
    // An ephemeral session has nothing to resume.
    this.startMode = this.isEphemeral ? "create_with_preassigned_id" : params.startMode;
    this.mcpServers = params.mcpServers;
    this.systemPrompt = params.systemPrompt ?? buildCompanionSystemPrompt();
  }

  get diagnostics(): SessionDiagnostics | null {
    return this.latestDiagnostics;
  }

  /** The model this session uses now (the one it started with, or the last setModel). */
  get currentModelAlias(): CompanionModelAlias {
    return this.modelAlias;
  }

  /** Spawns and initializes the Claude Code process. Idempotent; safe to call early to pre-warm. */
  warmUp(): Promise<void> {
    if (!this.startupPromise) {
      const startupPromise = this.startClaudeCodeProcess();
      this.startupPromise = startupPromise;
      // A failed start is not cached, so the next message tries a fresh process.
      startupPromise.catch(() => {
        if (this.startupPromise === startupPromise) this.startupPromise = null;
      });
    }
    return this.startupPromise;
  }

  private async startClaudeCodeProcess(): Promise<void> {
    const modelAliasAtStartup = this.modelAlias;
    if (!this.isEphemeral && this.startMode === "create_with_preassigned_id" && (await findLiveTranscriptPath(this.sessionId))) {
      this.startMode = "resume_existing";
    }
    const warmQuery: WarmQuery = await startup({ options: this.buildQueryOptions() });
    if (this.isClosed) {
      warmQuery.close();
      return;
    }
    this.userMessageQueue = new UserMessageQueue();
    this.runningQuery = warmQuery.query(this.userMessageQueue);
    void this.consumeSdkMessages(this.runningQuery);

    // The user may have switched models while the process was starting up.
    if (this.modelAlias !== modelAliasAtStartup) {
      await this.runningQuery.setModel(this.modelAlias);
    }
  }

  private buildQueryOptions(): Options {
    const sessionIdentityOptions: Partial<Options> =
      this.startMode === "resume_existing" ? { resume: this.sessionId } : { sessionId: this.sessionId };

    return {
      ...sessionIdentityOptions,
      cwd: claudeSessionWorkingDirectory,
      model: this.modelAlias,
      env: makeSubscriptionOnlyEnvironment(),
      systemPrompt: { type: "custom", prompt: this.systemPrompt, snapshot: false },
      // Load no user/project/local settings, so nothing from the user's own
      // Claude Code setup (hooks, permissions, CLAUDE.md, plugins) applies here.
      settingSources: [],
      settings: isolatedSessionFlagSettings,
      tools: [],
      disallowedTools: alwaysDisallowedBuiltInToolNames,
      mcpServers: this.mcpServers,
      // Ignore every MCP server not passed in mcpServers (user config, plugins, .mcp.json).
      strictMcpConfig: true,
      allowedTools: [`${companionToolNamePrefix}*`],
      // dontAsk: anything not pre-approved is denied instead of prompting, so a
      // headless session can never stall waiting for a permission answer.
      permissionMode: "dontAsk",
      // No hidden thinking. In a step-by-step pointing walkthrough the model
      // "explained" each step in its thinking (7.6 s of silence) and only spoke
      // after the last point. A companion should say things, not think them,
      // and replies start sooner.
      thinking: { type: "disabled" },
      includePartialMessages: true,
      persistSession: !this.isEphemeral,
      stderr: (stderrText) => console.error(`[claude-code ${this.sessionId.slice(0, 8)}] ${stderrText.trimEnd()}`),
    };
  }

  /**
   * Sends one user message and resolves once Claude has finished replying
   * (or the turn was interrupted). Text streams through `callbacks.onTextDelta`.
   */
  async sendTurn(params: {
    /** Already carries the [voice]/[typed] marker (see formatUserMessageWithInputMode). */
    userMessageContent: UserMessageContent;
    inputMode: TurnInputMode;
    callbacks: TurnCallbacks;
  }): Promise<TurnOutcome> {
    // A new message while Claude is still replying supersedes that reply.
    if (this.activeTurnFinishedPromise) {
      await this.interruptActiveTurn();
    }

    const sentAtMilliseconds = Date.now();
    const sessionWasColdStarted = this.startupPromise === null;
    const makeOutcomeWithoutReply = (
      completionStatus: TurnOutcome["completionStatus"],
      errorMessage?: string,
    ): TurnOutcome => ({
      completionStatus,
      fullText: "",
      errorMessage,
      calledToolNames: [],
      latency: {
        resolvedModel: this.latestDiagnostics?.resolvedModel ?? this.modelAlias,
        modelAlias: this.modelAlias,
        inputMode: params.inputMode,
        sessionWasColdStarted,
        firstTokenMilliseconds: null,
        firstSentenceMilliseconds: null,
        totalMilliseconds: Date.now() - sentAtMilliseconds,
      },
    });
    if (this.isClosed) return makeOutcomeWithoutReply("interrupted", "Session closed");

    // Registered before the warm-up wait, so an interrupt or another send
    // during a cold start (about 3 s) sees this turn instead of racing it.
    let markTurnFinished: () => void = () => {};
    const activeTurnFinishedPromise = new Promise<void>((resolve) => (markTurnFinished = resolve));
    this.activeTurnFinishedPromise = activeTurnFinishedPromise;
    const turnStart = { wasInterruptedBeforeStart: false };
    this.startingTurn = turnStart;
    const endWithoutReply = (outcome: TurnOutcome): TurnOutcome => {
      if (this.startingTurn === turnStart) this.startingTurn = null;
      if (this.activeTurnFinishedPromise === activeTurnFinishedPromise) this.activeTurnFinishedPromise = null;
      markTurnFinished();
      return outcome;
    };

    try {
      await this.warmUp();
    } catch (error) {
      console.error(`[session ${this.sessionId.slice(0, 8)}] Claude Code failed to start: ${String(error)}`);
      return endWithoutReply(makeOutcomeWithoutReply("error", `Claude Code failed to start: ${String(error)}`));
    }
    if (this.startingTurn === turnStart) this.startingTurn = null;
    // Interrupted or closed (chat switched or deleted) while starting: never send it.
    if (turnStart.wasInterruptedBeforeStart || this.isClosed || !this.runningQuery) {
      return endWithoutReply(makeOutcomeWithoutReply("interrupted"));
    }

    return new Promise<TurnOutcome>((resolveTurnOutcome) => {
      const inactivityCheckTimer = setInterval(() => this.abandonActiveTurnIfHung(), 5_000);
      const resolveOutcome = (turnOutcome: TurnOutcome) => {
        clearInterval(inactivityCheckTimer);
        if (this.activeTurnFinishedPromise === activeTurnFinishedPromise) this.activeTurnFinishedPromise = null;
        markTurnFinished();
        resolveTurnOutcome(turnOutcome);
      };
      this.activeTurn = {
        inputMode: params.inputMode,
        callbacks: params.callbacks,
        sentAtMilliseconds,
        sessionWasColdStarted,
        firstTokenMilliseconds: null,
        firstSentenceMilliseconds: null,
        accumulatedText: "",
        calledToolNames: [],
        wasInterruptedByUser: false,
        lastSdkMessageAtMilliseconds: Date.now(),
        resolveOutcome,
      };

      this.userMessageQueue.push({
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: params.userMessageContent,
        },
      } as SDKUserMessage);
    });
  }

  /**
   * Stops the in-progress turn and waits until it has fully finished. The
   * pending sendTurn() resolves with status "interrupted".
   */
  async interruptActiveTurn(): Promise<void> {
    const activeTurnFinishedPromise = this.activeTurnFinishedPromise;
    if (!activeTurnFinishedPromise) return;
    if (this.startingTurn) this.startingTurn.wasInterruptedBeforeStart = true;
    if (this.activeTurn && this.runningQuery) {
      this.activeTurn.wasInterruptedByUser = true;
      try {
        await this.runningQuery.interrupt();
      } catch (error) {
        // A hung or dead process can't be interrupted; the watchdog or the
        // exit handler ends the turn, and the wait below still returns.
        console.error(`[session ${this.sessionId.slice(0, 8)}] interrupt failed: ${String(error)}`);
        if (this.activeTurn) this.finishActiveTurn("interrupted");
      }
    }
    await activeTurnFinishedPromise;
  }

  /** True while a turn is starting or streaming. */
  get hasTurnInProgress(): boolean {
    return this.activeTurnFinishedPromise !== null;
  }

  async setModel(modelAlias: CompanionModelAlias): Promise<void> {
    this.modelAlias = modelAlias;
    if (this.runningQuery) await this.runningQuery.setModel(modelAlias);
  }

  close(): void {
    this.isClosed = true;
    if (this.startingTurn) this.startingTurn.wasInterruptedBeforeStart = true;
    this.userMessageQueue.close();
    this.runningQuery?.close();
    if (this.activeTurn) {
      this.finishActiveTurn("interrupted", "Session closed");
    }
  }

  private async consumeSdkMessages(runningQuery: Query): Promise<void> {
    try {
      for await (const sdkMessage of runningQuery) {
        if (this.runningQuery !== runningQuery) return; // abandoned as hung
        this.handleSdkMessage(sdkMessage);
      }
    } catch (error) {
      if (this.runningQuery !== runningQuery) return;
      if (!this.isClosed) {
        console.error(`[session ${this.sessionId.slice(0, 8)}] query stream failed: ${String(error)}`);
        if (this.activeTurn) this.finishActiveTurn("error", String(error));
      }
    }
    // If the process exits on its own, end the turn it was answering (otherwise
    // the app would wait for it forever) and let the next turn start a fresh one.
    if (this.runningQuery !== runningQuery) return;
    if (!this.isClosed) {
      this.userMessageQueue.close();
      if (this.activeTurn) {
        console.error(`[session ${this.sessionId.slice(0, 8)}] Claude Code exited mid-turn`);
        this.finishActiveTurn("error", "Claude Code stopped unexpectedly");
      }
      this.runningQuery = null;
      this.startupPromise = null;
    }
  }

  /**
   * Ends a turn whose Claude Code process has gone silent, and drops that
   * process so the next message starts a fresh one (it resumes the same
   * session, so nothing is lost).
   */
  private abandonActiveTurnIfHung(): void {
    const activeTurn = this.activeTurn;
    if (!activeTurn) return;
    if (Date.now() - activeTurn.lastSdkMessageAtMilliseconds < turnInactivityTimeoutMilliseconds) return;
    console.error(`[session ${this.sessionId.slice(0, 8)}] no reply from Claude Code for ${turnInactivityTimeoutMilliseconds / 1000} s; abandoning the turn`);
    const hungQuery = this.runningQuery;
    this.runningQuery = null;
    this.startupPromise = null;
    this.finishActiveTurn("error", "Claude Code stopped responding");
    this.userMessageQueue.close();
    hungQuery?.close();
  }

  private handleSdkMessage(sdkMessage: SDKMessage): void {
    if (this.activeTurn) this.activeTurn.lastSdkMessageAtMilliseconds = Date.now();
    if (sdkMessage.type === "system" && sdkMessage.subtype === "init") {
      this.latestDiagnostics = {
        sessionId: sdkMessage.session_id,
        resolvedModel: sdkMessage.model,
        toolNames: sdkMessage.tools,
        permissionMode: sdkMessage.permissionMode,
        apiKeySource: sdkMessage.apiKeySource,
        claudeCodeVersion: sdkMessage.claude_code_version,
      };
      this.warnAboutUnexpectedToolsOrCredentials(this.latestDiagnostics);
      return;
    }

    if (sdkMessage.type === "stream_event") {
      // Only the main conversation's text (parent_tool_use_id === null) is the reply.
      if (sdkMessage.parent_tool_use_id !== null) return;
      const streamEvent = sdkMessage.event;
      if (streamEvent.type === "content_block_delta" && streamEvent.delta.type === "text_delta") {
        this.appendTextToActiveTurn(streamEvent.delta.text);
      }
      // Text written before a tool call ("Let me look.") ends with no space, and
      // the text after the tool starts a new block. A paragraph break keeps the
      // two apart, and the line break makes the speech player speak the first
      // part now instead of holding it through the tool round trip.
      if (streamEvent.type === "content_block_start" && streamEvent.content_block.type === "tool_use") {
        const accumulatedText = this.activeTurn?.accumulatedText ?? "";
        if (accumulatedText.length > 0 && !accumulatedText.endsWith("\n")) {
          this.appendTextToActiveTurn("\n\n");
        }
      }
      return;
    }

    if (sdkMessage.type === "assistant" && sdkMessage.parent_tool_use_id === null && this.activeTurn) {
      for (const contentBlock of sdkMessage.message.content) {
        if (contentBlock.type === "tool_use") this.activeTurn.calledToolNames.push(contentBlock.name);
      }
      return;
    }

    if (sdkMessage.type === "result") {
      if (claudeUsageIsLogged()) this.logUsage(sdkMessage);
      if (!this.activeTurn) return;
      if (this.activeTurn.wasInterruptedByUser) {
        this.finishActiveTurn("interrupted");
      } else if (sdkMessage.subtype === "success" && !sdkMessage.is_error) {
        this.finishActiveTurn("completed");
      } else {
        const errorDescription =
          sdkMessage.subtype === "success" ? sdkMessage.result : `Claude Code result: ${sdkMessage.subtype}`;
        this.finishActiveTurn("error", errorDescription);
      }
    }
  }

  private appendTextToActiveTurn(text: string): void {
    const activeTurn = this.activeTurn;
    if (!activeTurn || activeTurn.wasInterruptedByUser) return;

    const elapsedMilliseconds = Date.now() - activeTurn.sentAtMilliseconds;
    activeTurn.firstTokenMilliseconds ??= elapsedMilliseconds;
    activeTurn.accumulatedText += text;
    if (activeTurn.firstSentenceMilliseconds === null && sentenceBoundaryPattern.test(activeTurn.accumulatedText)) {
      activeTurn.firstSentenceMilliseconds = elapsedMilliseconds;
    }
    activeTurn.callbacks.onTextDelta(text);
  }

  private finishActiveTurn(completionStatus: TurnOutcome["completionStatus"], errorMessage?: string): void {
    const activeTurn = this.activeTurn;
    if (!activeTurn) return;
    this.activeTurn = null;

    // A reply that ended without a sentence terminator still counts as its first sentence.
    const firstSentenceMilliseconds =
      activeTurn.firstSentenceMilliseconds ??
      (activeTurn.accumulatedText.length > 0 ? Date.now() - activeTurn.sentAtMilliseconds : null);

    activeTurn.resolveOutcome({
      completionStatus,
      fullText: activeTurn.accumulatedText,
      errorMessage,
      calledToolNames: activeTurn.calledToolNames,
      latency: {
        resolvedModel: this.latestDiagnostics?.resolvedModel ?? this.modelAlias,
        modelAlias: this.modelAlias,
        inputMode: activeTurn.inputMode,
        sessionWasColdStarted: activeTurn.sessionWasColdStarted,
        firstTokenMilliseconds: activeTurn.firstTokenMilliseconds,
        firstSentenceMilliseconds,
        totalMilliseconds: Date.now() - activeTurn.sentAtMilliseconds,
      },
    });
  }

  /**
   * One "[usage]" line per finished turn: this turn's main-loop tokens, and
   * the session's running cost estimate (the SDK's total is cumulative over a
   * streaming session, so the last line of a session is its total).
   */
  private logUsage(result: Extract<SDKMessage, { type: "result" }>): void {
    const usage = result.usage;
    const fields = {
      session: this.sessionId,
      input: usage?.input_tokens ?? 0,
      output: usage?.output_tokens ?? 0,
      cacheRead: usage?.cache_read_input_tokens ?? 0,
      cacheWrite: usage?.cache_creation_input_tokens ?? 0,
      runningCostUsd: result.total_cost_usd ?? 0,
      durationMs: result.duration_ms ?? 0,
    };
    console.error(`[usage] ${JSON.stringify(fields)}`);
  }

  private warnAboutUnexpectedToolsOrCredentials(diagnostics: SessionDiagnostics): void {
    const unexpectedToolNames = diagnostics.toolNames.filter(
      (toolName) => !toolName.startsWith(companionToolNamePrefix),
    );
    if (unexpectedToolNames.length > 0) {
      console.error(`[session] WARNING built-in tools present: ${unexpectedToolNames.join(", ")}`);
    }
    if (diagnostics.apiKeySource !== "none") {
      console.error(
        `[session] WARNING using credential source "${diagnostics.apiKeySource}" instead of the Claude subscription login`,
      );
    }
  }
}
