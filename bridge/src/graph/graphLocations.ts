// Where the graph folder is, and which files a --file selection means.

import path from "node:path";
import { fileURLToPath } from "node:url";

// This file runs from bridge/.build-graph/src/graph/ (graph scripts) or bridge/dist/src/graph/ (tests):
// three levels up is bridge/ either way.
const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The repo's graph/ folder (override with COGNIFY_GRAPH_DIRECTORY or --graph). */
export const defaultGraphDirectory = path.resolve(bridgeDirectory, "..", "graph");

/** --file algebra matches src/skills/algebra.yaml, items/algebra.yaml and src/edges-pass-b/algebra.yaml. */
export function fileMatches(file: string, selection: string | undefined): boolean {
  if (!selection) return true;
  const normalised = selection.replace(/^\.?\/?(graph\/)?/, "");
  if (file === normalised || file.endsWith(`/${normalised}`)) return true;
  return path.basename(file, ".yaml") === normalised.replace(/\.yaml$/, "");
}
