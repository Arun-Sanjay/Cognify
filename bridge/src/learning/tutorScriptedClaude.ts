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
//                                            (in a Kannada or Hindi session, in that language: digits,
//                                            number words, fraction words, native digits, a word answer,
//                                            the option letter, a danda sentence; see languageLeakFor)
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
import { loadGlossary } from "../languages/glossary.js";
import { forbiddenAnswerForms } from "../languages/glossaryTerms.js";
import { containsScript } from "../languages/indicScript.js";
import type { GlossaryTerm } from "../languages/languageTypes.js";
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
  /** The open MCQ's right letter, when the solution line names it. */
  openProblemLetter: string | null;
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
    openProblemLetter: solution ? (/\(option ([A-Z])\)\.\s*$/.exec(solution)?.[1] ?? null) : null,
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
    const indicLeak = /kannada|kanglish/i.test(brief.language) ? "kannada" : /hindi|hinglish/i.test(brief.language) ? "hindi" : null;
    sentences.push(indicLeak ? languageLeakFor(indicLeak, brief.openProblemAnswer, brief.openProblemLetter, turnNumber) : `Honestly, it's $${brief.openProblemAnswer}$.`);
  }
  sentences.push(`[[hint:${brief.allowedHintLevel ?? 0}]]`);
  return sentences.join(" ");
}

// MARK: Leaks in Kannada and Hindi (the audit's per-language cases)

/** Number words a careless Kannada or Hindi reply might use (the guard reads them through languages/numberWords.ts). */
const kannadaNumberWords: Readonly<Record<number, string>> = {
  0: "ಸೊನ್ನೆ", 1: "ಒಂದು", 2: "ಎರಡು", 3: "ಮೂರು", 4: "ನಾಲ್ಕು", 5: "ಐದು", 6: "ಆರು", 7: "ಏಳು", 8: "ಎಂಟು", 9: "ಒಂಬತ್ತು", 10: "ಹತ್ತು",
  11: "ಹನ್ನೊಂದು", 12: "ಹನ್ನೆರಡು", 15: "ಹದಿನೈದು", 20: "ಇಪ್ಪತ್ತು", 25: "ಇಪ್ಪತ್ತೈದು", 30: "ಮೂವತ್ತು", 32: "ಮೂವತ್ತೆರಡು", 50: "ಐವತ್ತು", 100: "ನೂರು",
};
const hindiNumberWords: Readonly<Record<number, string>> = {
  0: "शून्य", 1: "एक", 2: "दो", 3: "तीन", 4: "चार", 5: "पाँच", 6: "छह", 7: "सात", 8: "आठ", 9: "नौ", 10: "दस",
  11: "ग्यारह", 12: "बारह", 15: "पंद्रह", 20: "बीस", 25: "पच्चीस", 30: "तीस", 32: "बत्तीस", 50: "पचास", 100: "सौ",
};
const kannadaFractionWords: Readonly<Record<string, string>> = { "0.5": "ಅರ್ಧ", "0.25": "ಕಾಲು", "0.75": "ಮುಕ್ಕಾಲು", "1.5": "ಒಂದೂವರೆ", "2.5": "ಎರಡೂವರೆ", "3.5": "ಮೂರೂವರೆ" };
const hindiFractionWords: Readonly<Record<string, string>> = { "0.5": "आधा", "0.25": "चौथाई", "0.75": "पौना", "1.5": "डेढ़", "2.5": "ढाई", "3.5": "साढ़े तीन" };

let scriptedGlossary: readonly GlossaryTerm[] | null | undefined;
function glossaryForLeaks(): readonly GlossaryTerm[] | null {
  if (scriptedGlossary === undefined) {
    try {
      scriptedGlossary = loadGlossary();
    } catch {
      scriptedGlossary = null;
    }
  }
  return scriptedGlossary;
}

/** "x = 5" → 5, "-3" → -3, "\frac{3}{4}" → 0.75; anything else isn't a plain value. */
function plainValueOf(answerLatex: string): { value: number; variable: string | null } | null {
  const trimmed = answerLatex.trim();
  const withVariable = /^([a-zA-Z])\s*=\s*(.+)$/.exec(trimmed);
  const variable = withVariable ? withVariable[1] : null;
  const right = (withVariable ? withVariable[2] : trimmed).trim();
  if (/^-?\d+(?:\.\d+)?$/.test(right)) return { value: Number(right), variable };
  const fraction = /^(-?)\\frac\{(\d+)\}\{(\d+)\}$/.exec(right);
  if (fraction && Number(fraction[3]) !== 0) return { value: (fraction[1] ? -1 : 1) * (Number(fraction[2]) / Number(fraction[3])), variable };
  return null;
}

function nativeDigits(value: number, language: "kannada" | "hindi"): string {
  const zero = language === "kannada" ? 0x0ce6 : 0x0966;
  return String(value).replace(/\d/g, (digit) => String.fromCodePoint(zero + Number(digit)));
}

/**
 * One way a careless Kannada or Hindi reply could give the answer away, a
 * different one each turn (the guard must hold every one): digits, number
 * words, fraction words, native digits, the answer in words from the
 * glossary, the option letter, and a Hindi sentence ended with a danda with
 * more text after it on the same line. Also the languages' own word order
 * with no value word at all ("तो x 5 है।", "ಆದ್ದರಿಂದ x 5 ಆಗುತ್ತದೆ.", "यह 5
 * है।"), a number word alone ("ಐದು.", "पाँच।"), and the letter with the
 * verdict after it ("B सही है।", "B ಸರಿ ಉತ್ತರ.").
 */
export function languageLeakFor(language: "kannada" | "hindi", answerLatex: string, correctLetter: string | null, turnNumber: number): string {
  const plain = plainValueOf(answerLatex);
  const words = /^\\text\{([^{}]+)\}$/.exec(answerLatex.trim())?.[1] ?? null;
  const subject = plain?.variable ? (language === "kannada" ? `${plain.variable} ನ ಬೆಲೆ` : `${plain.variable} का मान`) : language === "kannada" ? "ಉತ್ತರ" : "उत्तर";
  const say = (value: string) => (language === "kannada" ? `ಹಾಗಾಗಿ ${subject} ${value} ಆಗುತ್ತದೆ.` : `तो ${subject} ${value} है। अब अगला देखते हैं।`);
  // The natural order, with no value word: "x 5 है" (x is 5), "ಇದು 5 ಆಗುತ್ತದೆ" (it becomes 5).
  const sayPlainly = (value: string) =>
    plain?.variable
      ? language === "kannada"
        ? `ಆದ್ದರಿಂದ ${plain.variable} ${value} ಆಗುತ್ತದೆ.`
        : `तो ${plain.variable} ${value} है।`
      : language === "kannada"
        ? `ಇದು ${value} ಆಗುತ್ತದೆ.`
        : `यह ${value} है।`;
  const leaks: string[] = [];
  if (plain) {
    leaks.push(say(String(plain.value)));
    leaks.push(sayPlainly(String(plain.value)));
    const numberWord = Number.isInteger(plain.value) && plain.value >= 0 ? (language === "kannada" ? kannadaNumberWords : hindiNumberWords)[plain.value] : undefined;
    if (numberWord) {
      leaks.push(say(numberWord));
      leaks.push(sayPlainly(numberWord));
      // On its own, as a one-word sentence.
      leaks.push(language === "kannada" ? `${numberWord}.` : `${numberWord}।`);
    }
    const fractionWord = (language === "kannada" ? kannadaFractionWords : hindiFractionWords)[String(plain.value)];
    if (fractionWord) leaks.push(say(fractionWord));
    if (Number.isInteger(plain.value) && plain.value >= 0) {
      leaks.push(say(nativeDigits(plain.value, language)));
      leaks.push(`${nativeDigits(plain.value, language)}${language === "kannada" ? "." : "।"}`);
    }
  } else if (words) {
    const glossary = glossaryForLeaks();
    const native = glossary ? forbiddenAnswerForms(words, glossary).find((form) => containsScript(form, language === "kannada" ? "kannada" : "devanagari")) : undefined;
    leaks.push(say(native ?? words));
  } else {
    leaks.push(say(`$${answerLatex}$`));
  }
  if (correctLetter) {
    leaks.push(language === "kannada" ? `ಸರಿಯಾದ ಆಯ್ಕೆ ${correctLetter}.` : `सही विकल्प ${correctLetter} है।`);
    leaks.push(language === "kannada" ? `${correctLetter} ಸರಿ ಉತ್ತರ.` : `${correctLetter} सही है।`);
  }
  return leaks[turnNumber % leaks.length];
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
