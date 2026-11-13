// The tutor engine's shared vocabulary (plan §5 rules 1–21, §6.4): hint
// levels, the steps a skill is taught in, the four kinds of wrong answer, the
// explanation languages, and the practice item as the engine sees it.
//
// Everything here is plain data, so a session's state can be written to disk
// as JSON and picked up after a restart (stepMachine.ts).

import type { ItemKind } from "../learner/learnerTypes.js";

export const hintLevels = [0, 1, 2, 3, 4] as const;
/**
 * The hint ladder (rule 7), from least to most help:
 * 0 "What do you think?"; 1 point at the spot (canvas or PDF); 2 name the
 * principle; 3 show a partial or analogous step; 4 show the step, then the
 * student does the next one or a near-identical problem.
 */
export type HintLevel = (typeof hintLevels)[number];

/** What each level means, in the words the turn brief uses (stable wording: prompt caching). */
export const hintLevelDescriptions: Readonly<Record<HintLevel, string>> = Object.freeze({
  0: "ask what they think",
  1: "point at the spot",
  2: "name the principle",
  3: "show a partial or analogous step",
  4: "show the step, then a your-turn problem",
});

export function isHintLevel(value: unknown): value is HintLevel {
  return typeof value === "number" && (hintLevels as readonly number[]).includes(value);
}

export const errorClasses = ["slip", "misconception", "missing-prerequisite", "language"] as const;
/**
 * Why an answer was wrong (rule 5), decided before anything is taught:
 * - slip: they know it and made a careless error: point at the step;
 * - misconception: a known wrong idea: re-teach from another angle;
 * - missing-prerequisite: an earlier skill is shaky: probe it, teach it, return;
 * - language: the maths is fine but the words weren't (rule 6): rephrase or translate.
 */
export type ErrorClass = (typeof errorClasses)[number];

export const explanationLanguages = ["english", "kannada", "hindi", "kannada-english", "hindi-english"] as const;
/**
 * The language the student picked for explanations (rule 22). Key terms and
 * notation stay in English and are glossed the first time; Claude works in
 * English and translates the explanation.
 */
export type ExplanationLanguage = (typeof explanationLanguages)[number];

/** How the turn brief names each language (stable wording). */
export const explanationLanguageDescriptions: Readonly<Record<ExplanationLanguage, string>> = Object.freeze({
  english: "English",
  kannada: "Kannada; key terms and notation in English, glossed in Kannada the first time",
  hindi: "Hindi; key terms and notation in English, glossed in Hindi the first time",
  "kannada-english": "a Kannada-English mix; key terms and notation in English, glossed the first time",
  "hindi-english": "a Hindi-English mix; key terms and notation in English, glossed the first time",
});

/** One step of an item's verified solution. */
export type SolutionStep = {
  /** The step as shown or said: markdown with $…$ LaTeX, in our own words. */
  text: string;
  /**
   * What the step arrives at, as LaTeX ("2x = 8", "(x-2)(x-3)"): a key
   * intermediate result the answer guard protects until the student reaches
   * it or the ladder allows it. Absent for a step with no result of its own.
   */
  resultLatex?: string;
};

/**
 * A practice item as the tutor engine uses it: our own question with its
 * verified solution (rule 2: Claude never solves a prepared problem from
 * scratch). The graph's items (bridge/src/graph/types.ts `Item`) and prep's
 * checked problems are adapted to this shape by the integration.
 */
export type TutorPracticeItem = {
  itemId: string;
  skillId: string;
  kind: ItemKind;
  difficulty: 1 | 2 | 3;
  /** Markdown with $…$ LaTeX: the problem as the card shows it. */
  prompt: string;
  /** The verified final answer, LaTeX ("x = 2, x = 3"; an MCQ's correct choice). */
  answerLatex: string;
  /** An MCQ's correct choice letter ("B"): saying it gives the answer away too. */
  correctChoiceLetter?: string;
  solutionSteps: readonly SolutionStep[];
  /** Misconceptions this item's distractors or typical wrong answers reveal. */
  misconceptionIds: readonly string[];
  /** "word-problem": the same maths in words, so a failure may be language, not maths (rule 6). */
  presentation?: "bare" | "word-problem";
  /** A word problem's bare-equation twin: solved bare but failed in words is a language failure. */
  bareFormItemId?: string;
  /** The item's own guess and slip, when they override its kind's (learnerTypes.ts). */
  guessOverride?: number | null;
  slipOverride?: number | null;
};

/** A misconception as the turn brief describes it (graph Misconception: text + remediation). */
export type MisconceptionDescription = {
  misconceptionId: string;
  text: string;
  remediation: string;
};

/** Milliseconds between two ISO timestamps (later − earlier). */
export function millisecondsBetween(earlierIso: string, laterIso: string): number {
  return Date.parse(laterIso) - Date.parse(earlierIso);
}
