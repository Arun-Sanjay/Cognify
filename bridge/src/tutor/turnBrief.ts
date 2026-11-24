// The turn brief: the short note Claude gets with every student message in a
// tutor session (plan §6.4), the same pattern as Curzor's metadata notes (the
// guide, the canvas, a playing lesson: see main.ts `makeUserMessageContent`).
//
// It carries only this turn's state: the step, the allowed hint level, the
// student's answer and its grade, the diagnosis, what must not be revealed,
// the explanation language, and the item to show. How to teach (short turns,
// specific praise, blame the method never the student) lives in the persona.
//
// The wording is fixed and the lines come in a fixed order, so consecutive
// briefs differ only where the state does: easy for the model to read, and
// friendly to prompt caching.

import { stepsGivingAnswerAway, type AnswerGuardPolicy, type ProtectedValue } from "./answerGuard.js";
import type { HelpDecision } from "./hintLadder.js";
import type { ItemRun, TutorTurn, WrongAnswerDiagnosis } from "./stepMachine.js";
import {
  explanationLanguageDescriptions,
  hintLevelDescriptions,
  type HintLevel,
  type MisconceptionDescription,
  type TutorPracticeItem,
} from "./tutorTypes.js";

export type TurnBriefOptions = {
  /** The graph's misconception text and remediation, for the diagnosis line. */
  misconception?: (misconceptionId: string) => MisconceptionDescription | undefined;
  /**
   * The language section for this turn (languages/languageBrief.ts: stage,
   * glosses, false friends; the student's choice). Without it, the one-line
   * description of the session's language.
   */
  languageSection?: string;
};

const briefHeader =
  "(Tutor brief. Metadata from the app, not something the student said. Never mention it, the step names, hint levels, item IDs or this note.)";

/** The note for this turn, or null when no tutor session is running in the chat. */
export function composeTurnBrief(turn: TutorTurn, options: TurnBriefOptions = {}): string | null {
  if (turn.status === "not-started") return null;
  const lines: string[] = [briefHeader];
  if (turn.status === "finished") {
    lines.push(`Now: ${finishedInstruction(turn)}`);
    lines.push(languageLines(turn, options));
    return lines.join("\n");
  }

  const frame = turn.frame;
  if (frame) lines.push(`Skill: ${frame.skillName} — ${describePlace(turn)}.`);
  const item = turn.item;
  const exchange = turn.lastExchange;

  if (exchange?.walkthroughItem) lines.push(`Go through first (they've had their go): ${describeItemWithSolution(exchange.walkthroughItem)}`);
  if (exchange?.exampleItem) {
    lines.push(`Worked example to show in full: ${describeItemWithSolution(exchange.exampleItem)}`);
    if (exchange.exampleSeenEarlier) lines.push("They saw this example earlier today (there's no new one): say it's the one from before, and go through it more briskly.");
  }
  if (item) {
    if (turn.cardToShowItemId === item.item.itemId) {
      lines.push(`Show the problem: write [[practice:${item.item.itemId}]] where you set it. The card shows it, so don't read it all out.`);
    }
    lines.push(`Problem: ${oneLine(item.item.prompt)}`);
    if (item.seenEarlierThisSession && turn.cardToShowItemId === item.item.itemId) {
      lines.push(
        item.purpose === "worked-example"
          ? "They saw this example earlier today (there's no new one): say it's the one from before, and go through it more briskly."
          : "They've seen this problem earlier today (there's no new one): say so (“let's look at this one again”), then let them do it again.",
      );
    }
    const fade = describeFade(item);
    if (fade) lines.push(fade);
    lines.push(`Verified solution (follow it; never work it out yourself): ${describeSolution(item.item)}`);
  }

  if (exchange?.answer) lines.push(describeAnswer(exchange.answer));
  if (exchange?.diagnosis) lines.push(describeDiagnosis(exchange.diagnosis, options));
  if (item && item.purpose !== "worked-example") lines.push(describeHints(turn));
  if (exchange?.hintOverAllowed) {
    const { reported, allowed } = exchange.hintOverAllowed;
    lines.push(`Last reply: you gave hint level ${reported}, but only ${allowed === null ? "none (help was off)" : `level ${allowed}`} was allowed. Stay within the level.`);
  }

  if (exchange?.sentencesHeldLastReply) {
    const count = exchange.sentencesHeldLastReply;
    lines.push(`Last reply: ${count} sentence${count === 1 ? " was" : "s were"} cut before ${count === 1 ? "it was" : "they were"} heard, for giving the answer away. Don't repeat ${count === 1 ? "it" : "them"}; carry on from their last message.`);
  }

  const protectedValues = item ? protectedValuesForTurn(turn) : [];
  if (protectedValues.length > 0) {
    lines.push(
      `Don't reveal, in any form (digits, words, an equivalent expression, a drawn label): ${protectedValues.map((value) => (value.kind === "choice-letter" ? `option ${value.latex}` : `$${value.latex}$`)).join(", ")}. Sentences that do are cut before they're heard.`,
    );
  }
  if (turn.remediation.status === "wrap-up") {
    lines.push(`Time: about ${Math.floor(turn.remediation.elapsedMs / 60_000)} minutes on this one. Wrap it up: if they're still stuck after this turn, the solution comes next.`);
  }
  lines.push(languageLines(turn, options));
  const isConversation = exchange?.event === "conversation" || (exchange?.event === "continue" && item !== null && item.ladder.attempts.length > 0);
  lines.push(`Now: ${isConversation ? `Answer what they said in a sentence or two, then come back to this: ${lowercaseFirst(instructionFor(turn))}` : instructionFor(turn)}`);
  return lines.join("\n");
}

function languageLines(turn: TutorTurn, options: TurnBriefOptions): string {
  return options.languageSection?.trim() || `Language: ${explanationLanguageDescriptions[turn.language]}.`;
}

function lowercaseFirst(text: string): string {
  return text.length > 0 ? text[0].toLowerCase() + text.slice(1) : text;
}

// MARK: The guard's policy for this turn

/**
 * What the answer guard protects on this turn: the open item's final answer
 * (and an MCQ's letter), plus the results of the solution steps that are the
 * student's to do. Nothing while the ladder allows the answer, on a worked
 * example, or with no item open.
 */
export function protectedValuesForTurn(turn: TutorTurn): ProtectedValue[] {
  const item = turn.item;
  if (!item || item.purpose === "worked-example" || turn.mayRevealAnswer) return [];
  return protectedValuesForItemRun(item);
}

export function protectedValuesForItemRun(itemRun: ItemRun): ProtectedValue[] {
  const values: ProtectedValue[] = [{ latex: itemRun.item.answerLatex, kind: "final-answer", label: "the answer" }];
  if (itemRun.item.correctChoiceLetter) values.push({ latex: itemRun.item.correctChoiceLetter, kind: "choice-letter", label: "the right option" });
  const steps = itemRun.item.solutionSteps;
  // A step result equal to the answer ("x = 8/2") is already protected as the answer.
  const givesAnswerAway = stepsGivingAnswerAway(itemRun.item);
  for (let index = itemRun.shownStepCount; index < steps.length; index += 1) {
    const result = steps[index].resultLatex;
    if (!result || givesAnswerAway[index]) continue;
    values.push({ latex: result, kind: "intermediate", label: `step ${index + 1}'s result` });
  }
  return values;
}

/**
 * The answer guard's policy for this turn, or null when nothing needs
 * guarding. `answerForms` gives a word answer's forms in every language
 * (from the glossary), so a translated word answer is held too.
 */
export function answerGuardPolicyForTurn(turn: TutorTurn, options: { answerForms?: AnswerGuardPolicy["answerForms"] } = {}): AnswerGuardPolicy | null {
  const protectedValues = protectedValuesForTurn(turn);
  if (protectedValues.length === 0 || !turn.item) return null;
  return {
    protectedValues,
    questionText: turn.item.item.prompt,
    studentWork: turn.item.studentWork,
    revealAllowed: false,
    ...(options.answerForms ? { answerForms: options.answerForms } : {}),
  };
}

// MARK: Lines

function describePlace(turn: TutorTurn): string {
  const frame = turn.frame!;
  if (frame.role === "probe") return `an earlier skill, a quick check of the foundation under ${turn.returnsToSkillName ?? "today's skill"}`;
  if (frame.role === "prerequisite-lesson") return `an earlier skill: a short lesson on it, then back to ${turn.returnsToSkillName ?? "today's skill"}`;
  switch (turn.segment?.kind) {
    case "quick-win":
      return "a warm-up they already know";
    case "review":
      return "a spaced review of something they learned before";
    case "new-skill":
      return `today's skill (part ${turn.segmentNumber} of ${turn.segmentCount}), ${frame.fresh ? "new to them" : "started before"}`;
    case "no-help-check":
      return "the last problem of the session, help off";
    case "retrieval":
      return `closing recall, no notes (${turn.retrievalQuestionNumber} of ${turn.retrievalQuestionCount})`;
    default:
      return "practice";
  }
}

function describeFade(item: ItemRun): string | null {
  const stepCount = item.item.solutionSteps.length;
  if (item.purpose === "worked-example") return "Show it fully worked: every step, with why.";
  if (item.shownStepCount <= 0 || stepCount === 0) return null;
  const theirs = item.shownStepCount + 1 === stepCount ? `step ${stepCount}` : `steps ${item.shownStepCount + 1}–${stepCount}`;
  return `Faded: show step${item.shownStepCount === 1 ? "" : "s"} 1${item.shownStepCount > 1 ? `–${item.shownStepCount}` : ""} worked; ${theirs} ${item.shownStepCount + 1 === stepCount ? "is" : "are"} theirs.`;
}

function describeItemWithSolution(item: TutorPracticeItem): string {
  return `${oneLine(item.prompt)} Solution: ${describeSolution(item)}`;
}

function describeSolution(item: TutorPracticeItem): string {
  const steps = item.solutionSteps.map((step, index) => `${index + 1}) ${oneLine(step.text)}`).join(" ");
  return `${steps}${steps ? " " : ""}Answer: $${item.answerLatex}$${item.correctChoiceLetter ? ` (option ${item.correctChoiceLetter})` : ""}.`;
}

const outcomeWords = { correct: "right", incorrect: "wrong", partial: "partly right", "dont-know": "“I don't know”" } as const;
const graderWords = { "answer-key": "the answer key", cas: "the CAS", claude: "your reading of the working (soft)", none: "nobody" } as const;

function describeAnswer(answer: NonNullable<TutorTurn["lastExchange"]>["answer"] & object): string {
  const said = answer.text ? `“${oneLine(answer.text)}”` : "(no text)";
  if (answer.outcome === "dont-know") return `Their answer: they pressed “I don't know” (attempt ${answer.attemptNumber}).`;
  return `Their answer: ${said}, ${outcomeWords[answer.outcome]}, checked by ${graderWords[answer.gradedBy]}; attempt ${answer.attemptNumber} on this problem.`;
}

function describeDiagnosis(diagnosis: WrongAnswerDiagnosis, options: TurnBriefOptions): string {
  const description = diagnosis.misconceptionId ? options.misconception?.(diagnosis.misconceptionId) : undefined;
  switch (diagnosis.errorClass) {
    case "slip":
      return "Diagnosis: a slip; they know this, it's a careless error.";
    case "language":
      return "Diagnosis: the words, not the maths: they solved the bare equation.";
    case "missing-prerequisite":
      return "Diagnosis: an earlier skill looks shaky.";
    case "misconception":
      return description
        ? `Diagnosis: a misconception: ${oneLine(description.text)} Remediation: ${oneLine(description.remediation)}`
        : "Diagnosis: a misconception (a wrong idea, not a slip).";
    case "undiagnosed":
      return "Diagnosis: not clear yet why.";
  }
}

function describeHints(turn: TutorTurn): string {
  if (turn.allowedHintLevel === null) {
    return "Hints: help is off for this problem. Put [[hint:0]] in your reply.";
  }
  const level = turn.allowedHintLevel;
  return `Hints: up to level ${level} (${hintLevelDescriptions[level]}). Put [[hint:N]] in your reply with the level you used, 0 if none.`;
}

// MARK: What to do now

function finishedInstruction(turn: TutorTurn): string {
  if (turn.lastExchange?.transition === "session-ended-early") {
    return "The session stopped early. In one or two sentences, say what they got done today (specific), and that you'll pick up from here next time. No new problem.";
  }
  return "The session is done. In one or two sentences, say what they did well today, about the method and specifically. No new problem.";
}

function instructionFor(turn: TutorTurn): string {
  const exchange = turn.lastExchange;
  const frame = turn.frame;
  const item = turn.item;
  const returnsTo = turn.returnsToSkillName ?? "today's skill";

  if (exchange?.transition === "deferred-by-cap" && exchange.walkthroughItem) {
    return "Go through the solution above, briefly, step by step. Then set the your-turn problem and let them do it; after it, you move on to something else.";
  }
  if (exchange?.walkthroughItem) return "Go through the problem above briefly (they've had their go), then set the new problem: their turn now.";
  if (exchange?.helpDecision) return helpInstruction(exchange.helpDecision);

  if (exchange?.transition === "prerequisite-lesson-started" || (exchange?.transition === "probe-wrong" && frame?.role === "prerequisite-lesson")) {
    return `That earlier skill needs work. Say so kindly (a gap from before, not their fault), then give a short lesson on it. Start with one or two sentences on what it is and why ${returnsTo} needs it, and ask if they're ready.`;
  }
  if (exchange?.transition === "probe-started") {
    return "Don't re-teach this yet. Ask the earlier-skill question on the card, with no help, and don't say why yet.";
  }
  if (exchange?.transition === "probe-correct") {
    return "That earlier skill is solid. Go back and explain today's idea again from a different angle than before (another picture, an example, a contrast). Short, drawn on the board, then one question.";
  }
  if (exchange?.transition === "returned-from-prerequisite") {
    return `Back to ${frame?.skillName ?? "the skill"}: link it to the earlier skill they just did, then walk through the worked example above.`;
  }

  const answer = exchange?.answer;
  if (answer?.outcome === "correct") {
    switch (exchange!.transition) {
      case "skill-mastered":
        return "Say specifically what they did well; this skill is theirs now. Then go on to what's next.";
      case "skill-checked":
        return "Say specifically what they did well (the step or the method; no “brilliant” for routine steps). Then go on to what's next.";
      case "aided-check":
        return "Right, with some help. Say what they did well, then give them the new problem to do on their own.";
      case "your-turn":
        return "Say what they did well, then set the new problem: their turn, near-identical to the one they were shown.";
      default:
        return "Say specifically what they did well (the step or the method; no “brilliant” for routine steps). Then set the next one.";
    }
  }
  if (answer) {
    switch (exchange!.diagnosis?.errorClass) {
      case "slip":
        return "Say where to look (the step), not what's wrong there; let them fix it.";
      case "language":
        return "The maths is fine. Rephrase the problem in plainer words (in their language if that helps); don't re-teach the maths.";
      case "misconception":
        return "Name the mistaken idea gently and contrast it with the right one, from a different angle than before (another picture, an example, a counterexample). Blame the method, never them. Then one question to check.";
      default:
        if (exchange!.transition === "worked-example-switch") return "Don't make them guess again: walk through the worked example above, step by step with why. Then they try the next one.";
        return "Say where the error is (the step), and ask them to talk you through what they did there.";
    }
  }

  if (!frame || !item) {
    if (frame?.step === "brief") {
      return `In one or two sentences, say what they'll learn and why it matters for where they're going${frame.role === "prerequisite-lesson" ? ` (it's what ${returnsTo} stands on)` : ""}. Then ask if they're ready.`;
    }
    if (frame?.step === "teach") {
      if (frame.teachAngle === 0) return "Teach the idea in two or three spoken sentences, drawing it on the board as you go. Then one question to check they followed.";
      return `Explain it again from a different angle than before${frame.reteachMisconceptionId ? ", aimed at the mistaken idea" : ""}. Short, drawn on the board. Then one question.`;
    }
    return "Carry on from where you are.";
  }

  switch (item.purpose) {
    case "worked-example":
      return "Walk through the worked example above, step by step, saying why each step is taken. Then ask if they're ready to try one.";
    case "guided":
      return item.shownStepCount > 0
        ? "Show the worked steps, leave the rest blank, and ask them to finish it."
        : "Set the problem and let them solve it. Wait for their answer.";
    case "your-turn":
      return "Their turn: set the problem and wait for their answer.";
    case "independent-check":
      return "Set this one for them to do on their own. Don't offer hints; if they ask, help (it then doesn't count as unaided).";
    case "probe":
      return "Ask the question on the card: a quick check of an earlier skill, no help. Don't say why yet.";
    case "quick-win":
      return "A warm-up they can do: set it and wait.";
    case "review":
      return "A review question on something from before: set it and wait.";
    case "no-help-check":
      return "Last problem, no hints this time: set it and wait. You'll go through it after.";
    case "retrieval":
      return "Quick recall, no notes: ask it and wait.";
  }
}

function helpInstruction(decision: HelpDecision): string {
  switch (decision.kind) {
    case "give-hint":
      return `${hintInstructions[decision.level]}${decision.askForAttempt ? " Also ask for any attempt at all, even just the first line." : ""}`;
    case "show-step":
      return "Show the step they're stuck on, with why. Then they do the next step themselves (or the your-turn problem that follows).";
    case "worked-example":
      return "Show the worked example above in full, saying why each step is taken. Then this problem is their turn.";
    case "ask-for-attempt":
      if (decision.reason === "gaming") {
        return "Ask, kindly, for any partial attempt, even the first line. Offer a worked example of a similar problem first if they'd like; then this one is theirs. No lecture.";
      }
      if (decision.reason === "your-turn-after-example") return "They've seen the example: ask them to try this one now, even just the first step.";
      return "Ask for any attempt, even a guess at the first step, and offer: hint or example?";
    case "help-off":
      return "This one is on their own: encourage a try, even a partial one. You'll go through it with them after.";
  }
}

const hintInstructions: Readonly<Record<HintLevel, string>> = Object.freeze({
  0: "Ask what they think, or what they'd try first, and offer: hint or example?",
  1: "Point at the exact spot to look at (point or draw on it), without saying what's wrong there.",
  2: "Name the principle or rule that applies here, in a sentence; don't apply it for them.",
  3: "Show a partial step, or the same step on a different, simpler example; leave this problem's step to them.",
  4: "Show the step they're stuck on, with why. Then they do the next step themselves (or the your-turn problem that follows).",
});

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}
