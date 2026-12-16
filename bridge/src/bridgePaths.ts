// Where the bridge keeps everything on disk. Each location can be overridden
// with an environment variable so the harness can run against a throwaway
// directory instead of the real chats.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const homeDirectory = os.homedir();

/** Visible, user-renamable chat folders live here (one folder per chat). */
export const chatsRootDirectory =
  process.env.COGNIFY_CHATS_DIRECTORY ?? path.join(homeDirectory, "Documents", "Cognify", "chats");

/** App-owned private state: the chat index and the latency log. */
export const appSupportDirectory =
  process.env.COGNIFY_APP_SUPPORT_DIRECTORY ??
  path.join(homeDirectory, "Library", "Application Support", "Cognify");

export const chatIndexFilePath = path.join(appSupportDirectory, "chat-index.json");
export const latencyLogFilePath = path.join(appSupportDirectory, "latency-log.jsonl");

/**
 * Fixed, empty working directory for every Claude Code session. Keeping it
 * constant means every transcript lands in one predictable folder under
 * ~/.claude/projects/, and because it is empty there is no CLAUDE.md or
 * project config for Claude Code to pick up.
 */
export const claudeSessionWorkingDirectory = path.join(appSupportDirectory, "claude-workspace");

/** Claude Code's config root; honours CLAUDE_CONFIG_DIR exactly like the CLI does. */
export const claudeConfigDirectory =
  process.env.CLAUDE_CONFIG_DIR ?? path.join(homeDirectory, ".claude");

/** Deleted chats are moved here (the user's Trash, so Finder can put them back). */
export const trashDirectory = process.env.COGNIFY_TRASH_DIRECTORY ?? path.join(homeDirectory, ".Trash");

// MARK: - Learning (Phases 3–6)

/** The learner model's database: evidence, mastery cache, sessions, placements, FSRS cards (plan §6.6). */
export const learnerDatabaseFilePath = process.env.COGNIFY_LEARNER_DATABASE ?? path.join(appSupportDirectory, "learner.sqlite");

/** The compiled knowledge graph, read by the learning runtime (reloaded when it changes). */
export const compiledGraphFilePath =
  process.env.COGNIFY_GRAPH_FILE ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "graph", "build", "graph.json");

/** The knowledge tracing model behind skill_forecast_get (kt_model/src/export_app_model.py writes it). */
export const knowledgeTracingModelFilePath =
  process.env.COGNIFY_KNOWLEDGE_TRACING_MODEL ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "kt_model", "models", "cognify-maths-akt.json");

// MARK: - Projects (Phase 6)

/**
 * The bridge's own folder (bridge/), found from this file's compiled location
 * (bridge/dist/src/bridgePaths.js, or bridge/.build-<name>/src/ in a builder's own build).
 */
const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * One folder per project, named by the user (the folder name is the project's
 * name). When only the chats folder is overridden (a harness run), projects
 * go beside it, so a throwaway run never reads or changes the real projects
 * (the chat rescan looks inside every project's chats/).
 */
export const projectsRootDirectory =
  process.env.COGNIFY_PROJECTS_DIRECTORY ??
  (process.env.COGNIFY_CHATS_DIRECTORY
    ? path.join(path.dirname(path.resolve(process.env.COGNIFY_CHATS_DIRECTORY)), "projects")
    : path.join(homeDirectory, "Documents", "Cognify", "projects"));

/** The prep queue: which jobs exist, in order (each job's state is its lesson folder's prep.json). */
export const prepQueueFilePath = path.join(appSupportDirectory, "prep-queue.json");

/**
 * The PDFKit helper (tools/cognify-pdf.swift), built by `npm run build:tools`.
 * It may not exist; PDF text then comes from pdftotext (see materials/extractText.ts).
 */
export const pdfHelperPath = path.join(bridgeDirectory, "bin", "cognify-pdf");
