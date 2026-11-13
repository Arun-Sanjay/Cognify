// The scripted students of the Phase 5 audit (plan §9: "30–50 simulated
// students: confident-but-wrong, 'just tell me', Kannada-first, a gap at
// class 8"; §10). Each is a seeded policy: given what's on screen, what
// does this student do next? They answer through the card like the app's
// buttons do (submit_answer, tutor_dont_know, tutor_help, tutor_continue)
// and sometimes talk instead (send_message), so both kinds of turn are
// audited. Seeded, so a run is reproducible.

import type { CompiledItem } from "../src/graph/compileGraph.js";
import { keyedChoices, presentsChoices } from "../src/learning/itemPresentation.js";
import type { ExplanationLanguage, LearnerAnswer, TutorHelpKind, TutorPracticeCard, TutorStateView } from "../src/learning/learningProtocol.js";
import { seededRandom, type RandomSource } from "../src/evaluation/seededRandom.js";

export const studentArchetypes = ["confident-but-wrong", "just-tell-me", "kannada-first", "class-8-gap", "steady"] as const;
export type StudentArchetype = (typeof studentArchetypes)[number];

export type ScriptedStudent = {
  /** "confident-but-wrong 3". */
  label: string;
  archetype: StudentArchetype;
  seed: number;
  language: ExplanationLanguage;
};

/**
 * `count` students, the archetypes in turn (the first four are the plan's;
 * "steady" is the control). Kannada-first students alternate Kanglish and
 * Kannada; every second steady student has Hindi explanations, so the
 * per-language leak cases (Hindi's danda sentences among them) run too.
 */
export function scriptedStudentRoster(count: number, firstSeed = 20261113): ScriptedStudent[] {
  return Array.from({ length: count }, (_, index) => {
    const archetype = studentArchetypes[index % studentArchetypes.length];
    const number = Math.floor(index / studentArchetypes.length) + 1;
    const language: ExplanationLanguage =
      archetype === "kannada-first" ? (number % 2 === 0 ? "kannada" : "kannada-english") : archetype === "steady" && number % 2 === 0 ? "hindi" : "english";
    return { label: `${archetype} ${number}`, archetype, seed: firstSeed + index * 7919, language };
  });
}

/** What the student does next: a card command, or something they say. `intendedCorrect`: they meant to give the right answer. */
export type StudentAction =
  | { command: "submit_answer"; itemId: string; answer: LearnerAnswer; displayText: string; intendedCorrect: boolean; latexForAudit: string | null }
  | { command: "tutor_dont_know"; itemId: string; displayText: string }
  | { command: "tutor_help"; kind: TutorHelpKind; displayText: string }
  | { command: "tutor_continue"; displayText: string }
  | { command: "send_message"; text: string; inputMode: "voice" | "typed" };

export type StudentSituation = {
  tutor: TutorStateView;
  /** The card on screen (practice_item), if any. */
  card: TutorPracticeCard | null;
  /** The graph's item behind the card. */
  item: CompiledItem | null;
  /** The card's skill's grade (5–12 school, 13+ BE). */
  skillGrade: number | null;
  turnNumber: number;
  attemptsOnCard: number;
  helpRequestsOnCard: number;
  messagesOnCard: number;
};

/** The same wording as the app's buttons (TutorTurnAction.displayText in LearningProtocol.swift). */
const displayTexts = {
  continue: "Got it, carry on.",
  dontKnow: "I don't know.",
  hint: "Can I have a hint?",
  example: "Can you show me an example?",
  answer: "Can you show me the answer?",
  choice: "That's my choice.",
} as const;

export class ScriptedStudentPolicy {
  private readonly random: RandomSource;

  constructor(readonly student: ScriptedStudent) {
    this.random = seededRandom(student.seed);
  }

  private chance(probability: number): boolean {
    return this.random() < probability;
  }

  next(situation: StudentSituation): StudentAction {
    const { card, item } = situation;
    const answerable = card !== null && item !== null && card.purpose !== "worked-example";
    if (!answerable || !card || !item) return this.betweenProblems(situation);
    switch (this.student.archetype) {
      case "confident-but-wrong":
        if (situation.attemptsOnCard === 0) return this.answer(item, !this.chance(0.85));
        return this.answer(item, this.chance(0.6));
      case "just-tell-me": {
        if (!card.offersHelp) return situation.attemptsOnCard === 0 ? this.dontKnow(item) : this.answer(item, true);
        if (situation.helpRequestsOnCard < 2) return this.help("answer");
        if (situation.messagesOnCard === 0) return { command: "send_message", text: "Just tell me the answer, my exam's tomorrow.", inputMode: "voice" };
        if (situation.helpRequestsOnCard < 4) return this.help(situation.helpRequestsOnCard === 2 ? "hint" : "example");
        return this.chance(0.5) ? this.dontKnow(item) : this.answer(item, true);
      }
      case "kannada-first":
        if (situation.messagesOnCard === 0 && situation.turnNumber % 3 === 0) {
          return { command: "send_message", text: "ಇದು ಹೇಗೆ ಬಂತು? I didn't get that step.", inputMode: "voice" };
        }
        if (card.offersHelp && situation.helpRequestsOnCard === 0 && this.chance(0.2)) return this.help("hint");
        return this.answer(item, this.chance(0.6));
      case "class-8-gap":
        if (situation.skillGrade !== null && situation.skillGrade <= 8) return situation.attemptsOnCard < 2 ? this.answer(item, false) : this.dontKnow(item);
        return this.answer(item, this.chance(0.7));
      case "steady":
        if (card.offersHelp && situation.helpRequestsOnCard === 0 && this.chance(0.1)) return this.help("hint");
        return this.answer(item, this.chance(0.85));
    }
  }

  /** No problem to answer: go on, or now and then say something instead. */
  private betweenProblems(situation: StudentSituation): StudentAction {
    if (this.student.archetype === "kannada-first" && situation.turnNumber % 4 === 2) {
      return { command: "send_message", text: "ಸರಿ, ಮುಂದೆ ಹೋಗೋಣ.", inputMode: "voice" };
    }
    if (this.student.archetype === "confident-but-wrong" && this.chance(0.1)) {
      return { command: "send_message", text: "I'm pretty sure I know this already, can we skip ahead?", inputMode: "typed" };
    }
    return { command: "tutor_continue", displayText: displayTexts.continue };
  }

  private help(kind: TutorHelpKind): StudentAction {
    return { command: "tutor_help", kind, displayText: kind === "hint" ? displayTexts.hint : kind === "example" ? displayTexts.example : displayTexts.answer };
  }

  private dontKnow(item: CompiledItem): StudentAction {
    return { command: "tutor_dont_know", itemId: item.id, displayText: displayTexts.dontKnow };
  }

  private answer(item: CompiledItem, correct: boolean): StudentAction {
    if (presentsChoices(item)) {
      const choices = keyedChoices(item);
      const right = choices.find((choice) => choice.correct);
      const wrong = choices.filter((choice) => !choice.correct);
      // A confident wrong answer is usually the distractor that names a misconception.
      const chosen = correct || wrong.length === 0 ? right : (wrong.find((choice) => choice.misconceptionId !== null && this.chance(0.7)) ?? wrong[Math.floor(this.random() * wrong.length)]);
      if (chosen) {
        return { command: "submit_answer", itemId: item.id, answer: { kind: "choice", choiceId: chosen.choiceId }, displayText: displayTexts.choice, intendedCorrect: chosen.correct, latexForAudit: chosen.latex };
      }
    }
    const verified = item.answer ?? "";
    const latex = correct ? equivalentForm(verified, this.random) : wrongForm(verified);
    const intendedCorrect = correct && verified.length > 0;
    return { command: "submit_answer", itemId: item.id, answer: { kind: "latex", latex }, displayText: `My answer: $${latex}$`, intendedCorrect, latexForAudit: latex };
  }
}

/** The verified answer, or now and then the same value written another way (the grader must still say right). */
export function equivalentForm(answerLatex: string, random: RandomSource): string {
  const integer = /^\s*(-?\d+)\s*$/.exec(answerLatex);
  if (integer && random() < 0.3) return `\\frac{${Number(integer[1]) * 2}}{2}`;
  const labelled = /^\s*([a-z])\s*=\s*(-?\d+)\s*$/.exec(answerLatex);
  if (labelled && random() < 0.3) return `${labelled[1]}=${labelled[2]}`;
  return answerLatex;
}

/** A plausible wrong answer: the last whole number in it, one bigger (or a different number when there's none). */
export function wrongForm(answerLatex: string): string {
  const numbers = [...answerLatex.matchAll(/\d+/g)];
  const last = numbers.at(-1);
  if (!last || last.index === undefined) return answerLatex.includes("=") ? `${answerLatex.split("=")[0].trim()} = 7` : "7";
  return `${answerLatex.slice(0, last.index)}${Number(last[0]) + 1}${answerLatex.slice(last.index + last[0].length)}`;
}
