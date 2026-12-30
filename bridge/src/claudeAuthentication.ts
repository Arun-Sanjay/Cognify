// How every Claude Code process Cognify starts signs in to Claude.
//
// Two modes, chosen with COGNIFY_CLAUDE_AUTH in the repo-root `.env` file
// (gitignored; `.env.example` shows the shape):
//
//   api_key       (default) An Anthropic API key, ANTHROPIC_API_KEY in `.env`.
//                 Billed per token to the key's Console organization.
//   subscription  The Claude subscription login made in a terminal (`claude`,
//                 then /login). This was the only mode until 2026-12-04; its
//                 code is kept unchanged below so switching back is one line.
//
// The Agent SDK replaces (not merges) the subprocess environment when `env`
// is set, so each builder starts from the bridge's own environment.

import path from "node:path";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { appSupportDirectory } from "./bridgePaths.js";

export type ClaudeAuthenticationMode = "api_key" | "subscription";

export type ClaudeAuthentication = {
  mode: ClaudeAuthenticationMode;
  /** The API key for api_key mode; null when none is set (or in subscription mode). */
  apiKey: string | null;
};

/** The repo root, found from this file's compiled location (bridge/dist/src/claudeAuthentication.js). */
const repositoryRootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Where the API key and the mode switch live: the repo-root `.env` (gitignored). COGNIFY_ENV_FILE overrides it (tests). */
export function claudeAuthenticationEnvironmentFilePath(): string {
  return process.env.COGNIFY_ENV_FILE ?? path.join(repositoryRootDirectory, ".env");
}

/**
 * Picks the mode and key from the `.env` file's variables, falling back to
 * the process environment (a harness run from a terminal that exports them).
 * A value in `.env` wins. An empty value counts as unset.
 */
export function resolveClaudeAuthentication(
  environmentFileVariables: NodeJS.Dict<string>,
  processEnvironment: NodeJS.Dict<string>,
): ClaudeAuthentication {
  const readSetting = (name: string): string | null => {
    const value = (environmentFileVariables[name] ?? processEnvironment[name] ?? "").trim();
    return value === "" ? null : value;
  };

  const requestedMode = readSetting("COGNIFY_CLAUDE_AUTH") ?? "api_key";
  if (requestedMode !== "api_key" && requestedMode !== "subscription") {
    throw new Error(`COGNIFY_CLAUDE_AUTH must be "api_key" or "subscription", not "${requestedMode}"`);
  }
  if (requestedMode === "subscription") return { mode: "subscription", apiKey: null };
  return { mode: "api_key", apiKey: readSetting("ANTHROPIC_API_KEY") };
}

/** Reads `.env` (a missing file is fine: everything then comes from the process environment). */
function readEnvironmentFileVariables(environmentFilePath: string): NodeJS.Dict<string> {
  try {
    return parseEnv(readFileSync(environmentFilePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/**
 * Read once, when first needed. Changing `.env` takes effect when the bridge
 * restarts (quit and reopen Cognify).
 */
let cachedClaudeAuthentication: ClaudeAuthentication | null = null;

export function currentClaudeAuthentication(): ClaudeAuthentication {
  cachedClaudeAuthentication ??= resolveClaudeAuthentication(
    readEnvironmentFileVariables(claudeAuthenticationEnvironmentFilePath()),
    process.env,
  );
  return cachedClaudeAuthentication;
}

/** The `apiKeySource` Claude Code's init message should report in the current mode. */
export function expectedApiKeySource(authentication: ClaudeAuthentication = currentClaudeAuthentication()): string {
  return authentication.mode === "api_key" ? "ANTHROPIC_API_KEY" : "none";
}

/** Settings every Cognify Claude Code process gets, whichever way it signs in. */
function applySharedClaudeCodeSettings(subprocessEnvironment: Record<string, string | undefined>): void {
  subprocessEnvironment.CLAUDE_AGENT_SDK_CLIENT_APP = "cognify/0.1";
  // Keep the persona clean: no auto-memory notes or CLAUDE.md files leaking in.
  subprocessEnvironment.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  subprocessEnvironment.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
}

/**
 * api_key mode: ours, with ANTHROPIC_API_KEY set to the key from `.env` and
 * no ANTHROPIC_AUTH_TOKEN. Throws when no key is set, rather than letting
 * Claude Code quietly fall back to a subscription login.
 */
export function makeApiKeyEnvironment(apiKey: string | null): Record<string, string | undefined> {
  if (!apiKey) {
    throw new Error(
      `No Anthropic API key. Put ANTHROPIC_API_KEY=sk-ant-… in ${claudeAuthenticationEnvironmentFilePath()}, then quit and reopen Cognify ` +
        `(or set COGNIFY_CLAUDE_AUTH=subscription there to use the Claude Code terminal login instead).`,
    );
  }
  const subprocessEnvironment: Record<string, string | undefined> = { ...process.env };
  subprocessEnvironment.ANTHROPIC_API_KEY = apiKey;
  delete subprocessEnvironment.ANTHROPIC_AUTH_TOKEN;
  applySharedClaudeCodeSettings(subprocessEnvironment);
  return subprocessEnvironment;
}

/**
 * subscription mode (the terminal login, kept for switching back): ours,
 * minus Anthropic API credentials. ANTHROPIC_API_KEY is removed because
 * Claude Code always prefers it over the subscription login.
 */
export function makeSubscriptionOnlyEnvironment(): Record<string, string | undefined> {
  const subprocessEnvironment: Record<string, string | undefined> = { ...process.env };
  delete subprocessEnvironment.ANTHROPIC_API_KEY;
  delete subprocessEnvironment.ANTHROPIC_AUTH_TOKEN;
  applySharedClaudeCodeSettings(subprocessEnvironment);
  return subprocessEnvironment;
}

/**
 * The environment for a Claude Code process. Every query() and startup() uses
 * this. A chat's own choice (the Terminal | API switch at the top of a chat)
 * wins over `.env`'s mode for that chat's session; everything else uses `.env`.
 */
export function makeClaudeCodeEnvironment(sessionId: string | null = null): Record<string, string | undefined> {
  const authentication = claudeAuthenticationForChat(sessionId);
  return authentication.mode === "api_key" ? makeApiKeyEnvironment(authentication.apiKey) : makeSubscriptionOnlyEnvironment();
}

// MARK: Each chat's own choice

/**
 * sessionId → mode, from the switch at the top of a chat. Kept in the bridge's
 * data folder (chat-sign-in.json), so it holds across restarts. A chat with no
 * choice uses `.env`'s mode. Both modes get exactly the same prompt and tools.
 */
let chatSignInChoices: Map<string, ClaudeAuthenticationMode> | null = null;

function chatSignInFilePath(): string {
  return path.join(appSupportDirectory, "chat-sign-in.json");
}

function loadedChatSignInChoices(): Map<string, ClaudeAuthenticationMode> {
  if (chatSignInChoices) return chatSignInChoices;
  chatSignInChoices = new Map();
  try {
    const stored = JSON.parse(readFileSync(chatSignInFilePath(), "utf8")) as Record<string, unknown>;
    for (const [sessionId, mode] of Object.entries(stored)) {
      if (mode === "api_key" || mode === "subscription") chatSignInChoices.set(sessionId, mode);
    }
  } catch {
    // No choices yet (or an unreadable file): every chat uses `.env`'s mode.
  }
  return chatSignInChoices;
}

/** Saves a chat's choice; it applies the next time that chat's Claude Code process starts. */
export function setChatClaudeSignIn(sessionId: string, mode: ClaudeAuthenticationMode): void {
  if (mode !== "api_key" && mode !== "subscription") throw new Error(`A chat signs in with "api_key" or "subscription", not "${String(mode)}"`);
  const choices = loadedChatSignInChoices();
  choices.set(sessionId, mode);
  mkdirSync(path.dirname(chatSignInFilePath()), { recursive: true });
  const temporaryPath = `${chatSignInFilePath()}.partial`;
  writeFileSync(temporaryPath, JSON.stringify(Object.fromEntries(choices), null, 2));
  renameSync(temporaryPath, chatSignInFilePath());
}

/** How a chat's Claude Code signs in: its own choice, else `.env`'s. The API key always comes from `.env`. */
export function claudeAuthenticationForChat(sessionId: string | null): ClaudeAuthentication {
  const fromEnvironmentFile = currentClaudeAuthentication();
  const chosenMode = sessionId ? loadedChatSignInChoices().get(sessionId) : undefined;
  if (!chosenMode || chosenMode === fromEnvironmentFile.mode) return fromEnvironmentFile;
  if (chosenMode === "subscription") return { mode: "subscription", apiKey: null };
  const apiKey = resolveClaudeAuthentication(
    { ...readEnvironmentFileVariables(claudeAuthenticationEnvironmentFilePath()), COGNIFY_CLAUDE_AUTH: "api_key" },
    process.env,
  ).apiKey;
  return { mode: "api_key", apiKey };
}

/** One line for the bridge's startup log: the mode, and the key masked ("sk-…a1b2"). */
export function describeClaudeAuthentication(authentication: ClaudeAuthentication = currentClaudeAuthentication()): string {
  if (authentication.mode === "subscription") return "Claude subscription login (Claude Code /login)";
  if (!authentication.apiKey) return `Anthropic API key: NOT SET (add ANTHROPIC_API_KEY to ${claudeAuthenticationEnvironmentFilePath()})`;
  return `Anthropic API key ${authentication.apiKey.slice(0, 3)}…${authentication.apiKey.slice(-4)}`;
}
