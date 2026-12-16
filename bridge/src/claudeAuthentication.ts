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
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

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

/** The environment for a Claude Code process in the current mode. Every query() and startup() uses this. */
export function makeClaudeCodeEnvironment(): Record<string, string | undefined> {
  const authentication = currentClaudeAuthentication();
  return authentication.mode === "api_key" ? makeApiKeyEnvironment(authentication.apiKey) : makeSubscriptionOnlyEnvironment();
}

/** One line for the bridge's startup log: the mode, and the key masked ("sk-…a1b2"). */
export function describeClaudeAuthentication(authentication: ClaudeAuthentication = currentClaudeAuthentication()): string {
  if (authentication.mode === "subscription") return "Claude subscription login (Claude Code /login)";
  if (!authentication.apiKey) return `Anthropic API key: NOT SET (add ANTHROPIC_API_KEY to ${claudeAuthenticationEnvironmentFilePath()})`;
  return `Anthropic API key ${authentication.apiKey.slice(0, 3)}…${authentication.apiKey.slice(-4)}`;
}
