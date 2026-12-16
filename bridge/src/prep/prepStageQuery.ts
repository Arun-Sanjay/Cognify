// One prep stage as a one-shot Claude Code query with Opus (the default
// PrepStageQuery; tests inject a fake).
//
// Same isolation as every other Claude process Cognify starts (see
// claudeChatSession.ts and screenshotNamer.ts): the subscription login only
// (API keys stripped from the environment), no built-in tools, none of the
// user's settings, MCP servers or claude.ai connectors, nothing persisted.
// The only tools are the project's material tools (materialTools.ts), on an
// in-process MCP server limited to this project.
//
// The answer comes back as structured output (outputFormat json_schema).
// Verified against the installed Claude Code (2.1.299): with tools: [] the
// StructuredOutput tool is still offered and MCP tools still work, and the
// schema must not carry a "$schema" key (jsonSchemaFor leaves it out).

import fs from "node:fs/promises";
import { createSdkMcpServer, query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeSessionWorkingDirectory } from "../bridgePaths.js";
import { companionMcpServerName, companionToolNamePrefix, isolatedSessionFlagSettings } from "../claudeChatSession.js";
import { makeClaudeCodeEnvironment } from "../claudeAuthentication.js";
import type { MaterialIndex } from "../materials/materialIndex.js";
import { createMaterialTools } from "../materials/materialTools.js";
import type { PrepStageQuery } from "./prepRunner.js";

/** Search, read a few pages, look at a figure, answer: about a dozen turns; this leaves room for a thorough unit. */
const stageMaximumTurns = 24;
/** A stage that runs this long is stuck (a careful Opus unit takes a few minutes); the runner retries it once. */
const stageTimeoutMilliseconds = 20 * 60_000;

export class PrepStageTimedOutError extends Error {}

/** The default PrepStageQuery: Opus, adaptive thinking, the project's material tools. */
export function createOpusPrepStageQuery(materialIndex: MaterialIndex): PrepStageQuery {
  return async ({ prompt, systemPrompt, outputSchema, projectId, abortSignal }) => {
    abortSignal.throwIfAborted();
    await fs.mkdir(claudeSessionWorkingDirectory, { recursive: true });

    // The SDK takes an AbortController; ours follows the runner's signal and the stage timeout.
    const abortController = new AbortController();
    const abortWithRunner = () => abortController.abort(abortSignal.reason);
    abortSignal.addEventListener("abort", abortWithRunner, { once: true });
    let didTimeOut = false;
    const timeout = setTimeout(() => {
      didTimeOut = true;
      abortController.abort();
    }, stageTimeoutMilliseconds);

    const startedAtMilliseconds = Date.now();
    const calledToolNames: string[] = [];
    try {
      const stageQuery = query({
        prompt,
        options: {
          cwd: claudeSessionWorkingDirectory,
          model: "opus",
          env: makeClaudeCodeEnvironment(),
          systemPrompt: { type: "custom", prompt: systemPrompt },
          settingSources: [],
          settings: isolatedSessionFlagSettings,
          tools: [],
          mcpServers: {
            [companionMcpServerName]: createSdkMcpServer({
              name: companionMcpServerName,
              version: "0.6.0",
              tools: createMaterialTools(materialIndex, projectId),
            }),
          },
          strictMcpConfig: true,
          allowedTools: [`${companionToolNamePrefix}*`],
          permissionMode: "dontAsk",
          // Prep is slow on purpose: let Opus think. (Live chats turn thinking
          // off for latency; nobody is waiting on a prep.)
          thinking: { type: "adaptive" },
          effort: "high",
          persistSession: false,
          maxTurns: stageMaximumTurns,
          outputFormat: { type: "json_schema", schema: outputSchema },
          abortController,
          stderr: (stderrText) => console.error(`[prep claude-code] ${stderrText.trimEnd()}`),
        },
      });
      for await (const sdkMessage of stageQuery) {
        recordToolCalls(sdkMessage, calledToolNames);
        if (sdkMessage.type !== "result") continue;
        const seconds = Math.round((Date.now() - startedAtMilliseconds) / 1000);
        console.error(`[prep] stage answered in ${seconds} s, ${sdkMessage.num_turns} turns, tools: ${summarizeToolCalls(calledToolNames)}`);
        if (sdkMessage.subtype === "success" && !sdkMessage.is_error) {
          if (sdkMessage.structured_output === undefined) throw new Error("Opus answered without the structured output");
          return sdkMessage.structured_output;
        }
        throw new Error(describeFailedResult(sdkMessage));
      }
      throw new Error("Claude Code ended without an answer");
    } catch (error) {
      if (didTimeOut) throw new PrepStageTimedOutError(`The stage took longer than ${stageTimeoutMilliseconds / 60_000} minutes`);
      throw error;
    } finally {
      clearTimeout(timeout);
      abortSignal.removeEventListener("abort", abortWithRunner);
    }
  };
}

function recordToolCalls(sdkMessage: SDKMessage, calledToolNames: string[]): void {
  if (sdkMessage.type !== "assistant") return;
  for (const block of sdkMessage.message.content) {
    if (block.type === "tool_use") calledToolNames.push(block.name.replace(companionToolNamePrefix, ""));
  }
}

function summarizeToolCalls(calledToolNames: string[]): string {
  if (calledToolNames.length === 0) return "none";
  const counts = new Map<string, number>();
  for (const toolName of calledToolNames) counts.set(toolName, (counts.get(toolName) ?? 0) + 1);
  return [...counts].map(([toolName, count]) => `${toolName} ×${count}`).join(", ");
}

function describeFailedResult(sdkMessage: Extract<SDKMessage, { type: "result" }>): string {
  switch (sdkMessage.subtype) {
    case "error_max_turns":
      return `Opus ran out of turns (${sdkMessage.num_turns}) before answering`;
    case "error_max_structured_output_retries":
      return "Opus couldn't produce an answer in the required format";
    case "success":
      return `Opus reported an error: ${sdkMessage.result.slice(0, 300)}`;
    default:
      return `The stage failed (${sdkMessage.subtype})${sdkMessage.errors.length > 0 ? `: ${sdkMessage.errors.join("; ").slice(0, 300)}` : ""}`;
  }
}
