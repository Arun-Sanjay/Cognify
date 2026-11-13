// Runs bridge-learning's commands the way main.ts does (through
// createLearningCommandHandler), on a temp copy of a fixture graph and a temp
// learner.sqlite, with a clock the test moves and the events collected.

import type { CompiledGraphContent, CompiledItem } from "../../../src/graph/compileGraph.js";
import { keyedChoices, presentsChoices } from "../../../src/learning/itemPresentation.js";
import { configureLearningCommands, type LearningCommandSettings } from "../../../src/learning/learningCommandState.js";
import { createLearningCommandHandler } from "../../../src/learning/learningCommands.js";
import type {
  LearnerAnswer,
  LearningBridgeEvent,
  LearningCommand,
  LearningCommandType,
  LearningReplyByCommand,
} from "../../../src/learning/learningProtocol.js";
import { LearningRuntime } from "../../../src/learning/learningRuntime.js";
import { fixtureRouteId, openFixtureRuntime } from "../../learningTestFixtures.js";

export type CommandFields<Type extends LearningCommandType> = Omit<Extract<LearningCommand, { type: Type }>, "requestId">;

export type CommandHarness = {
  runtime: LearningRuntime;
  folder: string;
  graphFilePath: string;
  databasePath: string;
  /** Every event the commands sent, oldest first. */
  events: LearningBridgeEvent[];
  now(): Date;
  setTime(iso: string): void;
  advanceMinutes(minutes: number): void;
  advanceDays(days: number): void;
  run<Type extends LearningCommandType>(command: CommandFields<Type> & { type: Type }): Promise<LearningReplyByCommand[Type]>;
  /** A bridge restart: the runtime closes and a new one opens on the same files (memory is lost, learner.sqlite stays). */
  restart(): void;
  close(): void;
};

export const harnessStart = "2026-11-13T09:00:00.000Z";

export function openCommandHarness(
  options: {
    graph?: "fixture" | "missing" | (CompiledGraphContent & { contentHash: string });
    start?: string;
    settings?: Partial<LearningCommandSettings>;
  } = {},
): CommandHarness {
  let current = new Date(options.start ?? harnessStart);
  const clock = () => new Date(current.getTime());
  const fixture = openFixtureRuntime(options.graph ?? "fixture", clock);
  const settings = { placementSeed: 7, ...options.settings };
  const events: LearningBridgeEvent[] = [];
  let runtime = fixture.runtime;
  let handle = createLearningCommandHandler(runtime, (event) => events.push(event));
  configureLearningCommands(runtime, settings);
  let requestNumber = 0;
  const run = (async (command: { type: LearningCommandType }) => {
    requestNumber += 1;
    return await handle({ ...command, requestId: `request-${requestNumber}` } as LearningCommand);
  }) as CommandHarness["run"];
  const harness: CommandHarness = {
    runtime,
    folder: fixture.folder,
    graphFilePath: fixture.graphFilePath,
    databasePath: fixture.databasePath,
    events,
    now: () => new Date(current.getTime()),
    setTime: (iso) => {
      current = new Date(iso);
    },
    advanceMinutes: (minutes) => {
      current = new Date(current.getTime() + minutes * 60_000);
    },
    advanceDays: (days) => {
      current = new Date(current.getTime() + days * 86_400_000);
    },
    run,
    restart: () => {
      runtime.close();
      runtime = LearningRuntime.open({ databasePath: fixture.databasePath, graphFilePath: fixture.graphFilePath, now: clock, log: () => {} });
      configureLearningCommands(runtime, settings);
      handle = createLearningCommandHandler(runtime, (event) => events.push(event));
      harness.runtime = runtime;
    },
    close: () => runtime.close(),
  };
  return harness;
}

/** Enrols the fixture's one student on its lateral route. */
export async function enrolFixtureStudent(harness: CommandHarness): Promise<string> {
  const reply = await harness.run({ type: "learner_enrol", track: "lateral", routeId: fixtureRouteId });
  return reply.learner.student!.studentId;
}

const wrongLatexByVerify: Record<string, string> = {
  evaluate: "987654",
  substitute: "987654",
  definite_integral: "987654",
  solutions: "x = 987654",
  equivalent: "x^{17} + 3",
  derivative: "x^{17} + 3",
  antiderivative: "x^{17} + 3",
};

/** An answer the item grades right, wrong (never a distractor), or "I don't know". */
export function answerFor(item: CompiledItem, how: "right" | "wrong" | "dont-know"): LearnerAnswer {
  if (how === "dont-know") return { kind: "dont-know" };
  if (presentsChoices(item)) {
    const choices = keyedChoices(item);
    const choice = how === "right" ? choices.find((candidate) => candidate.correct) : choices.find((candidate) => !candidate.correct);
    return { kind: "choice", choiceId: choice!.choiceId };
  }
  if (how === "right") return { kind: "latex", latex: item.answer! };
  const wrong = wrongLatexByVerify[item.verify.type];
  if (!wrong) throw new Error(`no wrong answer written for verify ${item.verify.type}`);
  return { kind: "latex", latex: item.kind === "numeric" ? "987654" : wrong };
}

/** The events of one name, oldest first. */
export function eventsNamed<Name extends LearningBridgeEvent["event"]>(harness: CommandHarness, name: Name): Extract<LearningBridgeEvent, { event: Name }>[] {
  return harness.events.filter((event): event is Extract<LearningBridgeEvent, { event: Name }> => event.event === name);
}
