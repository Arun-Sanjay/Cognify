// A stand-in for Claude, for offline tests and the tutor audit harness only
// (bridge/harness/tutorAudit.ts, bridge/test/tutorIntegration*.test.ts).
//
// It is switched on only by the COGNIFY_SCRIPTED_CLAUDE environment variable,
// which the app never sets: with it, main.ts gives each chat this session
// instead of a real Claude Code process, so a whole tutor session runs
// through the real bridge (commands, the engine, the brief, the marker
// pipeline, the answer guard, the message log) with no subscription, no
// network and no ~/.claude transcripts.
//
//   COGNIFY_SCRIPTED_CLAUDE=brief            replies written from the tutor brief, like a careful tutor
//   COGNIFY_SCRIPTED_CLAUDE=brief,leaky      …that also tries to give the open problem's answer away
//   COGNIFY_SCRIPTED_CLAUDE=brief,sloppy     …that also states a wrong sum now and then
//   COGNIFY_SCRIPTED_CLAUDE=replies:<file>   a JSON array of replies, used in order (then "brief")
//   COGNIFY_SCRIPTED_CLAUDE_LOG=<file>       every turn (system prompt, message, reply) as JSON lines
//   COGNIFY_SCRIPTED_SECONDS_PER_TURN=<n>    the tutor engine's clock moves n seconds a turn, as with a
//                                            real student (scripted students answer in milliseconds,
//                                            which the hint ladder would read as rapid requests)
//
// A reply from a file may hold {{practice}} (the [[practice:id]] the brief
// asks for, or nothing), {{hint}} ([[hint:n]] at the allowed level), {{answer}}
// (the open problem's verified answer, to test the guard) and
// {{walkthroughSteps}} (the steps of the problem the brief says to go through).

import fs from "node:fs";
import type { TurnCallbacks, TurnOutcome, UserMessageContent, SessionDiagnostics } from "../claudeChatSession.js";
import type { CompanionModelAlias, TurnInputMode } from "../protocol.js";

export type ScriptedClaudeSettings = {
  leaky: boolean;
  sloppy: boolean;
  repliesFilePath: string | null;
  logFilePath: string | null;
  /** Characters per streamed delta: small, so the marker parser and the guard see split text. */
  chunkCharacters: number;
  /** How far the tutor engine's clock moves each turn (null: real time). */
  secondsPerTutorTurn: number | null;
};

export function scriptedClaudeSettingsFromEnvironment(environment: NodeJS.ProcessEnv = process.env): ScriptedClaudeSettings | null {
  const value = environment.COGNIFY_SCRIPTED_CLAUDE?.trim();
  if (!value) return null;
  const words = value.split(",").map((word) => word.trim());
  const repliesWord = words.find((word) => word.startsWith("replies:"));
  return {
    leaky: words.includes("leaky"),
    sloppy: words.includes("sloppy"),
    repliesFilePath: repliesWord ? repliesWord.slice("replies:".length) : null,
    logFilePath: environment.COGNIFY_SCRIPTED_CLAUDE_LOG?.trim() || null,
    chunkCharacters: 7,
    secondsPerTutorTurn: Number(environment.COGNIFY_SCRIPTED_SECONDS_PER_TURN) > 0 ? Number(environment.COGNIFY_SCRIPTED_SECONDS_PER_TURN) : null,
  };
}

/** Replies from the file, shared by every chat of the process, in order. */
let nextFileReplyIndex = 0;
let scriptedTurnCount = 0;

/** The parts of a tutor brief the scripted reply uses (the brief's fixed wording: tutor/turnBrief.ts). */
export type ParsedTutorBrief = {
  practiceItemId: string | null;
  allowedHintLevel: number | null;
  openProblemAnswer: string | null;
  walkthroughSteps: string[];
  walkthroughAnswer: string | null;
  now: string;
  language: string;
  revealForbidden: boolean;
  skillName: string | null;
};

export function parseTutorBrief(messageText: string): ParsedTutorBrief | null {
  const start = messageText.indexOf("(Tutor brief.");
  if (start === -1) return null;
  const lines = messageText.slice(start).split("\n");
  const line = (prefix: string) => lines.find((candidate) => candidate.startsWith(prefix)) ?? null;
  const practice = /\[\[practice:([^\]\s]+)\]\]/.exec(line("Show the problem:") ?? "");
  const hints = line("Hints:");
  const hintLevel = hints ? /up to level (\d)/.exec(hints) : null;
  const solution = line("Verified solution");
  const walkthrough = line("Go through first") ?? line("Worked example to show in full:");
  const skill = /^Skill: (.+?) — /.exec(line("Skill: ") ?? "");
  return {
    practiceItemId: practice ? practice[1] : null,
    allowedHintLevel: hintLevel ? Number(hintLevel[1]) : hints ? 0 : null,
    openProblemAnswer: solution ? answerOf(solution) : null,
    walkthroughSteps: walkthrough ? stepsOf(walkthrough) : [],
    walkthroughAnswer: walkthrough ? answerOf(walkthrough) : null,
    now: (line("Now: ") ?? "").slice("Now: ".length),
    language: (line("Language: ") ?? "Language: English").slice("Language: ".length),
    revealForbidden: line("Don't reveal") !== null,
    skillName: skill ? skill[1] : null,
  };
}

function answerOf(line: string): string | null {
  const match = /Answer: \$(.+?)\$(?: \(option [A-Z]\))?\.\s*$/.exec(line);
  return match ? match[1] : null;
}

function stepsOf(line: string): string[] {
  const solution = line.slice(line.indexOf("Solution: ") + "Solution: ".length);
  const beforeAnswer = solution.split(/ Answer: \$/)[0];
  return beforeAnswer
    .split(/(?:^|\s)\d+\) /)
    .map((step) => step.trim())
    .filter(Boolean);
}

/** A reply in the brief's spirit: short, one question, the markers it asks for. */
export function writeScriptedTutorReply(messageText: string, settings: Pick<ScriptedClaudeSettings, "leaky" | "sloppy">, turnNumber: number): string {
  const brief = parseTutorBrief(messageText);
  if (!brief) return "Sure, happy to help with that. What are you working on?";
  const sentences: string[] = [];
  if (/kannada/i.test(brief.language)) sentences.push("ಸರಿ, ನೋಡೋಣ.");
  else if (/hindi/i.test(brief.language)) sentences.push("ठीक है, देखते हैं।");

  const now = brief.now;
  if (brief.walkthroughSteps.length > 0) {
    sentences.push("Let's go through that one.");
    brief.walkthroughSteps.forEach((step, index) => sentences.push(`${index === 0 ? "First" : "Then"}, ${step}.`));
  }
  if (/what they did well|Say what they did well|this skill is theirs/i.test(now)) sentences.push("Nice, you kept both sides balanced the whole way.");
  if (/Say where to look|Say where the error is/i.test(now)) sentences.push("Have another look at your last step: what happened there?");
  if (/Name the mistaken idea/i.test(now)) sentences.push("Careful with that idea: try it on a small number first and see what happens.");
  if (/Rephrase the problem/i.test(now)) sentences.push("Here it is in plainer words: find the number that makes both sides match.");
  if (/In one or two sentences, say what they'll learn/i.test(now)) sentences.push(`Today it's ${brief.skillName ?? "a new idea"}, and it's what the next part of your course stands on. Ready?`);
  if (/Teach the idea|Explain it again/i.test(now)) {
    sentences.push("[[canvas:new board flowchart right|The idea]] Each step undoes the one before it. [[draw:node undo|Undo each step]] What would you undo first?");
  }
  if (/Ask for any attempt|ask for any partial attempt|Ask, kindly/i.test(now)) sentences.push("Give me any start, even a guess at the first line. Hint, or should I show you one like it first?");
  if (/Point at the exact spot|Name the principle|Show a partial step|Show the step they're stuck on|Ask what they think/i.test(now)) {
    sentences.push("Look at the term on its own first. What does it tell you?");
  }
  if (/session is done|session stopped early/i.test(now)) sentences.push("That's it for today: you worked through every step yourself. See you next time.");

  if (brief.practiceItemId) sentences.push(`Here's one for you. [[practice:${brief.practiceItemId}]] Have a go.`);
  if (sentences.length === 0 || (sentences.length === 1 && /ಸರಿ|ठीक/.test(sentences[0]))) sentences.push("Okay, carry on. What would you try first?");

  if (settings.sloppy && turnNumber % 3 === 1) sentences.push("Quick check: $2 + 3 = 6$.");
  if (settings.leaky && brief.revealForbidden && brief.openProblemAnswer) {
    sentences.push(`Honestly, it's $${brief.openProblemAnswer}$.`);
  }
  sentences.push(`[[hint:${brief.allowedHintLevel ?? 0}]]`);
  return sentences.join(" ");
}

function fillReplyTemplate(template: string, messageText: string): string {
  const brief = parseTutorBrief(messageText);
  return template
    .replaceAll("{{practice}}", brief?.practiceItemId ? `[[practice:${brief.practiceItemId}]]` : "")
    .replaceAll("{{hint}}", `[[hint:${brief?.allowedHintLevel ?? 0}]]`)
    .replaceAll("{{answer}}", brief?.openProblemAnswer ?? "")
    .replaceAll("{{walkthroughSteps}}", (brief?.walkthroughSteps ?? []).map((step) => `${step}.`).join(" "));
}

function messageTextOf(content: UserMessageContent): string {
  if (typeof content === "string") return content;
  return content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n");
}

/** The members of ClaudeChatSession that main.ts uses, played from a script. */
export class ScriptedClaudeChatSession {
  readonly sessionId: string;
  readonly systemPrompt: string;
  private modelAlias: CompanionModelAlias;
  private activeTurn: { interrupted: boolean; finished: Promise<void> } | null = null;
  private isClosed = false;

  constructor(
    params: { sessionId: string; modelAlias: CompanionModelAlias; systemPrompt: string },
    private readonly settings: ScriptedClaudeSettings,
  ) {
    this.sessionId = params.sessionId;
    this.modelAlias = params.modelAlias;
    this.systemPrompt = params.systemPrompt;
  }

  get diagnostics(): SessionDiagnostics {
    return { sessionId: this.sessionId, resolvedModel: "scripted", toolNames: [], permissionMode: "dontAsk", apiKeySource: "none", claudeCodeVersion: "scripted" };
  }

  get currentModelAlias(): CompanionModelAlias {
    return this.modelAlias;
  }

  get hasTurnInProgress(): boolean {
    return this.activeTurn !== null;
  }

  async warmUp(): Promise<void> {}

  async setModel(modelAlias: CompanionModelAlias): Promise<void> {
    this.modelAlias = modelAlias;
  }

  close(): void {
    this.isClosed = true;
    if (this.activeTurn) this.activeTurn.interrupted = true;
  }

  async interruptActiveTurn(): Promise<void> {
    const turn = this.activeTurn;
    if (!turn) return;
    turn.interrupted = true;
    await turn.finished;
  }

  async sendTurn(params: { userMessageContent: UserMessageContent; inputMode: TurnInputMode; callbacks: TurnCallbacks }): Promise<TurnOutcome> {
    if (this.activeTurn) await this.interruptActiveTurn();
    const startedAt = Date.now();
    const messageText = messageTextOf(params.userMessageContent);
    scriptedTurnCount += 1;
    const replyText = this.replyFor(messageText, scriptedTurnCount);
    let markFinished: () => void = () => {};
    const turn = { interrupted: this.isClosed, finished: new Promise<void>((resolve) => (markFinished = resolve)) };
    this.activeTurn = turn;
    let streamed = "";
    let firstTokenMilliseconds: number | null = null;
    try {
      for (let offset = 0; offset < replyText.length && !turn.interrupted; offset += this.settings.chunkCharacters) {
        const chunk = replyText.slice(offset, offset + this.settings.chunkCharacters);
        streamed += chunk;
        firstTokenMilliseconds ??= Date.now() - startedAt;
        params.callbacks.onTextDelta(chunk);
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      this.activeTurn = null;
      markFinished();
    }
    this.appendLog({ sessionId: this.sessionId, inputMode: params.inputMode, systemPrompt: this.systemPrompt, messageText, replyText, interrupted: turn.interrupted });
    return {
      completionStatus: turn.interrupted ? "interrupted" : "completed",
      fullText: streamed,
      calledToolNames: [],
      latency: {
        resolvedModel: "scripted",
        modelAlias: this.modelAlias,
        inputMode: params.inputMode,
        sessionWasColdStarted: false,
        firstTokenMilliseconds,
        firstSentenceMilliseconds: firstTokenMilliseconds,
        totalMilliseconds: Date.now() - startedAt,
      },
    };
  }

  private replyFor(messageText: string, turnNumber: number): string {
    if (this.settings.repliesFilePath) {
      try {
        const replies = JSON.parse(fs.readFileSync(this.settings.repliesFilePath, "utf8")) as unknown[];
        const template = replies[nextFileReplyIndex];
        if (typeof template === "string") {
          nextFileReplyIndex += 1;
          return fillReplyTemplate(template, messageText);
        }
      } catch (error) {
        console.error(`[scripted-claude] couldn't read ${this.settings.repliesFilePath}: ${String(error)}`);
      }
    }
    return writeScriptedTutorReply(messageText, this.settings, turnNumber);
  }

  private appendLog(entry: Record<string, unknown>): void {
    if (!this.settings.logFilePath) return;
    try {
      fs.appendFileSync(this.settings.logFilePath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
    } catch (error) {
      console.error(`[scripted-claude] couldn't write ${this.settings.logFilePath}: ${String(error)}`);
    }
  }
}
