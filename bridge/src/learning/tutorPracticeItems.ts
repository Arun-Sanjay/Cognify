// The graph's items as the tutor engine and the app see them in a tutor
// session (bridge-tutor; docs/learning-protocol.md "Tutor sessions").
//
// - `tutorPracticeItemFor` adapts a compiled item to the engine's
//   TutorPracticeItem: the verified answer, an mcq's correct letter (in the
//   order the student sees the choices, since that's the letter a leak would
//   use), and each solution step with the result the answer guard protects
//   until the student reaches it.
// - `answerTextForBrief` is how the student's answer is quoted in the turn
//   brief, so Claude knows what they wrote without grading it itself.
//
// The graph's items have `solution: string[]` with no per-step result field
// (graph/README.md), so the result is read from the step itself: a step
// written as bare maths ("3x = 15") is its own result; a step in words keeps
// the last $…$ in it as its result; a step in words with no maths has none.

import type { CompiledItem } from "../graph/compileGraph.js";
import type { ItemKind } from "../learner/learnerTypes.js";
import type { SolutionStep, TutorPracticeItem } from "../tutor/tutorTypes.js";
import { keyedChoices, presentsChoices, solutionFor, solutionStepMarkdown } from "./itemPresentation.js";
import type { LearnerAnswer } from "./learningProtocol.js";

/** "A", "B", "C"… for a choice's place in the order the student sees. */
export function choiceLetter(displayIndex: number): string {
  return String.fromCharCode("A".charCodeAt(0) + displayIndex);
}

/** The engine's view of a compiled item (rule 2: Claude follows this verified solution, never its own). */
export function tutorPracticeItemFor(item: CompiledItem): TutorPracticeItem {
  const solution = solutionFor(item);
  const displayedChoices = presentsChoices(item) ? keyedChoices(item) : [];
  const correctIndex = displayedChoices.findIndex((choice) => choice.correct);
  return {
    itemId: item.id,
    skillId: item.skill,
    kind: item.kind as ItemKind,
    difficulty: clampDifficulty(item.difficulty),
    prompt: item.prompt,
    answerLatex: solution.answerLatex ?? "",
    ...(correctIndex >= 0 ? { correctChoiceLetter: choiceLetter(correctIndex) } : {}),
    solutionSteps: item.solution.map(solutionStepFor),
    misconceptionIds: [...item.misconceptions],
  };
}

function clampDifficulty(difficulty: number): 1 | 2 | 3 {
  return difficulty <= 1 ? 1 : difficulty >= 3 ? 3 : 2;
}

/** One step as shown, with the result the guard protects while the step is the student's to do. */
export function solutionStepFor(step: string): SolutionStep {
  const text = solutionStepMarkdown(step);
  const resultLatex = stepResultLatex(step);
  return resultLatex ? { text, resultLatex } : { text };
}

/**
 * What a step arrives at, as LaTeX. Bare maths ("x = 8/2", "(x - 2)(x - 3) = 0")
 * is its own result; otherwise the last $…$ span; a step in words alone has none.
 */
export function stepResultLatex(step: string): string | undefined {
  const trimmed = step.trim();
  if (trimmed.length === 0) return undefined;
  const markdown = solutionStepMarkdown(trimmed);
  const spans = [...markdown.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g)].map((match) => (match[1] ?? match[2]).trim()).filter(Boolean);
  // A step that solutionStepMarkdown wrapped whole was bare maths.
  if (!trimmed.includes("$") && markdown === `$${trimmed}$`) return trimmed;
  const last = spans.at(-1);
  if (!last) return undefined;
  // "x = 2 or x = 3" in words around the maths: the span alone is the result.
  return last;
}

/** How the brief quotes the student's answer ("option B: $x = 4$"), so Claude sees what they gave. */
export function answerTextForBrief(item: CompiledItem, answer: LearnerAnswer): string | null {
  switch (answer.kind) {
    case "dont-know":
      return null;
    case "latex":
      return `$${answer.latex.trim()}$`;
    case "choice": {
      const displayed = keyedChoices(item);
      const index = displayed.findIndex((choice) => choice.choiceId === answer.choiceId);
      if (index === -1) return answer.choiceId;
      return `option ${choiceLetter(index)}: $${displayed[index].latex}$`;
    }
  }
}
