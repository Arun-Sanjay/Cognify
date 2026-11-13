// Shared by the learning tests: the compiled fixture graph (fixtures/learning/graph.json,
// test/fixtures/graph/valid compiled) copied into a temp folder, and a
// runtime on a temp database with a pinned clock.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CompiledGraphContent } from "../src/graph/compileGraph.js";
import { LearningRuntime } from "../src/learning/learningRuntime.js";

const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const fixtureGraphPath = path.join(bridgeDirectory, "test/fixtures/learning/graph.json");
export const fixtureRouteId = "lateral-test";

export function fixtureGraphContent(): CompiledGraphContent & { contentHash: string } {
  return JSON.parse(fs.readFileSync(fixtureGraphPath, "utf8")) as CompiledGraphContent & { contentHash: string };
}

/** A temp folder holding graph.json (a copy of the fixture unless `graph` says otherwise) and room for learner.sqlite. */
export function learningTempFolder(graph: "fixture" | "missing" | (CompiledGraphContent & { contentHash: string }) = "fixture"): {
  folder: string;
  graphFilePath: string;
  databasePath: string;
} {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-learning-"));
  const graphFilePath = path.join(folder, "graph", "build", "graph.json");
  fs.mkdirSync(path.dirname(graphFilePath), { recursive: true });
  if (graph === "fixture") fs.copyFileSync(fixtureGraphPath, graphFilePath);
  else if (graph !== "missing") fs.writeFileSync(graphFilePath, JSON.stringify(graph));
  return { folder, graphFilePath, databasePath: path.join(folder, "support", "learner.sqlite") };
}

/** Writes a new graph.json and makes sure its modification time moves, so the runtime notices. */
export function rewriteGraphFile(graphFilePath: string, content: object): void {
  const previous = fs.existsSync(graphFilePath) ? fs.statSync(graphFilePath).mtimeMs : 0;
  fs.writeFileSync(graphFilePath, JSON.stringify(content));
  const later = new Date(Math.max(Date.now(), previous + 2000));
  fs.utimesSync(graphFilePath, later, later);
}

export function openFixtureRuntime(
  graph: Parameters<typeof learningTempFolder>[0] = "fixture",
  now: () => Date = () => new Date("2026-11-13T09:00:00.000Z"),
): { runtime: LearningRuntime; folder: string; graphFilePath: string; databasePath: string } {
  const paths = learningTempFolder(graph);
  const runtime = LearningRuntime.open({ databasePath: paths.databasePath, graphFilePath: paths.graphFilePath, now, log: () => {} });
  return { runtime, ...paths };
}

/** The fixture as a skeleton: the same skills, no routes and no items (what graph/build holds while authors write). */
export function skeletonGraphContent(): CompiledGraphContent & { contentHash: string } {
  const content = fixtureGraphContent();
  return { ...content, contentHash: "sha256:skeleton", routes: [], items: [], edges: [], units: [] };
}
