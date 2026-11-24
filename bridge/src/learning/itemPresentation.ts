// How an item is put in front of the student (decision 7 of the learning
// contract, docs/learning-protocol.md): the prompt, its kind, an mcq's
// choices with stable ids in a fixed shuffled order, and a plain-words hint
// about what shape the answer takes. Never the answer, the verify block, the
// solution, a distractor's misconception or why the item was chosen
// (placement's held-out question looks like any other).
//
// Also here, because they read only the item: the practice hint ladder
// (decision 6: 1 the idea, 2 the first step, 3 the steps up to the last, 4 the
// full worked solution) and the worked solution shown once an attempt is over.

import { createHash } from "node:crypto";
import type { CompiledItem, CompiledSkill } from "../graph/compileGraph.js";
import type { AnswerFormat, AnswerFormatKind, ItemHint, ItemSolution, PresentedChoice, PresentedItem } from "./learningProtocol.js";

/** A choice as the bridge keeps it: the presented id and order, plus what grading needs. */
export type KeyedChoice = PresentedChoice & {
  correct: boolean;
  misconceptionId: string | null;
  /** Its place in items/*.yaml (A = 0). */
  authoredIndex: number;
};

function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 10);
}

/**
 * An mcq's choices in the order the student sees them. The id hangs on the
 * item and the choice's own text, so it survives authors reordering the
 * choices; the order is a shuffle seeded by the item id, so the correct one
 * isn't always first (authors write it first) and the order never changes
 * between sittings.
 */
export function keyedChoices(item: Pick<CompiledItem, "id" | "choices">): KeyedChoice[] {
  const choices = item.choices ?? [];
  const seen = new Map<string, number>();
  const keyed = choices.map((choice, authoredIndex): KeyedChoice => {
    // Two identical choices would be an authoring slip; they still get different ids.
    const repeat = seen.get(choice.latex) ?? 0;
    seen.set(choice.latex, repeat + 1);
    return {
      choiceId: `choice-${shortHash(`${item.id}\u0000${choice.latex}\u0000${repeat}`)}`,
      latex: choice.latex,
      correct: choice.correct === true,
      misconceptionId: choice.misconception ?? null,
      authoredIndex,
    };
  });
  return keyed.sort((first, second) => {
    const firstKey = shortHash(`${item.id}\u0000order\u0000${first.choiceId}`);
    const secondKey = shortHash(`${item.id}\u0000order\u0000${second.choiceId}`);
    return firstKey < secondKey ? -1 : firstKey > secondKey ? 1 : first.authoredIndex - second.authoredIndex;
  });
}

/** Whether code can grade it: everything but worked items and manual verify blocks. */
export function isGradedByCode(item: Pick<CompiledItem, "kind" | "verify">): boolean {
  return item.kind !== "worked" && item.verify.type !== "manual";
}

function format(kind: AnswerFormatKind, hint: string, exampleLatex: string | null = null): AnswerFormat {
  return { kind, hint, exampleLatex };
}

/** What shape the answer takes, from the verify block (it knows best), else the item's kind. */
export function answerFormatFor(item: Pick<CompiledItem, "kind" | "verify" | "answer" | "choices">): AnswerFormat {
  const chosen = answerFormatIgnoringAnswer(item);
  // A sample that happens to be this item's own answer would give it away.
  if (chosen.exampleLatex !== null && item.answer !== undefined && normalisedLatex(chosen.exampleLatex) === normalisedLatex(item.answer)) {
    return { ...chosen, exampleLatex: null };
  }
  return chosen;
}

function answerFormatIgnoringAnswer(item: Pick<CompiledItem, "kind" | "verify">): AnswerFormat {
  if (item.kind === "mcq") return format("choice", "Pick one answer.");
  if (!isGradedByCode(item)) return format("working", "Write your working, step by step.");
  const verify = item.verify;
  switch (verify.type) {
    case "evaluate":
    case "definite_integral":
      return numberFormat(verify.decimals, verify.tolerance);
    case "limit":
      return format("number", "A number, or \\infty if it grows without bound, or DNE if it doesn't exist.", "\\frac{3}{2}");
    case "substitute":
      return item.kind === "numeric" ? numberFormat(verify.decimals, verify.tolerance) : format("solutions", "The value of each unknown, like x = 2, y = -1.", "x = 2, y = -1");
    case "solutions":
      return format("solutions", "Every solution, separated by commas. Write \\text{no solution} if there isn't one.", "x = -1, x = 4");
    case "equivalent":
      return verify.expected.includes("=")
        ? format("equation", "An equation.", "y = 3x + 1")
        : format("expression", "An expression.", "3x^2 + 2x - 1");
    case "derivative":
      return format("expression", "The derivative, as an expression.");
    case "antiderivative":
      return format("expression", "An antiderivative. The + C is optional.");
    case "matrix":
      switch (verify.operation) {
        case "det":
        case "rank":
        case "dot":
          return numberFormat(verify.decimals, verify.tolerance);
        case "eigenvalues":
          return format("solutions", "Every eigenvalue, separated by commas.", "\\lambda = 2, \\lambda = 5");
        case "characteristic_polynomial":
          return format("expression", "A polynomial in \\lambda.");
        default:
          return format("matrix", "A matrix or vector. Use the matrix key to lay it out.");
      }
    case "interval":
      return format("interval", "An interval, or a union of them.", "(-\\infty, 2] \\cup (5, \\infty)");
    case "ode":
      return format("equation", "The solution, written y = ….", "y = Ce^{2x}");
    case "laplace":
      return format("expression", "The transform, as a function of s.");
    case "inverse_laplace":
      return format("expression", "The function, as a function of t.");
    case "taylor":
      return format("expression", "The polynomial, up to the degree asked for.");
    case "mcq":
      return format("choice", "Pick one answer.");
    case "manual":
      return format("working", "Write your working, step by step.");
  }
}

function numberFormat(decimals: number | undefined, tolerance: number | undefined): AnswerFormat {
  if (decimals !== undefined) return format("number", `A number, rounded to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`);
  if (tolerance !== undefined) return format("number", "A number. A decimal is fine.");
  return format("number", "A number. A fraction like 3/4 or a root is fine.", "\\frac{3}{4}");
}

function normalisedLatex(latex: string): string {
  return latex.replace(/\s+/g, "");
}

/**
 * A solution step as Markdown. graph/README.md says steps are Markdown with
 * $…$ maths, but some are bare LaTeX ('3x = 15'): a step with no `$` and no
 * words is maths and gets its dollars.
 */
export function solutionStepMarkdown(step: string): string {
  if (step.includes("$")) return step;
  const withoutCommands = step.replace(/\\[a-zA-Z]+/g, "");
  return /[A-Za-z]{3,}/.test(withoutCommands) ? step : `$${step}$`;
}

/** The worked solution, for after the attempt. */
export function solutionFor(item: Pick<CompiledItem, "id" | "answer" | "choices" | "solution">): ItemSolution {
  const correctChoice = keyedChoices(item).find((choice) => choice.correct) ?? null;
  return {
    answerLatex: item.answer ?? correctChoice?.latex ?? null,
    correctChoiceId: correctChoice?.choiceId ?? null,
    stepsMarkdown: item.solution.map(solutionStepMarkdown),
  };
}

/**
 * The practice hint levels this item has. The idea always; the first step
 * only when it isn't the whole solution; "most of the way" only when that
 * leaves out more than the last step's answer; the worked solution whenever
 * there is one.
 */
export function practiceHintLevels(item: Pick<CompiledItem, "solution">): number[] {
  const stepCount = item.solution.length;
  const levels = [1];
  if (stepCount >= 2) levels.push(2);
  if (stepCount >= 3) levels.push(3);
  if (stepCount >= 1) levels.push(4);
  return levels;
}

export const practiceHintTitles: Readonly<Record<number, string>> = Object.freeze({
  1: "The idea",
  2: "First step",
  3: "Most of the way",
  4: "Worked solution",
});

/**
 * One rung of the practice hint ladder, from the item's own solution and the
 * skill's notes. Never Claude (decision 6). Level 4 is the full solution,
 * after which the attempt doesn't count as independent.
 */
export function practiceHint(
  item: Pick<CompiledItem, "id" | "answer" | "choices" | "solution" | "misconceptions">,
  skill: Pick<CompiledSkill, "name" | "description" | "misconceptions"> | undefined,
  level: number,
): ItemHint | null {
  if (!practiceHintLevels(item).includes(level)) return null;
  const steps = item.solution.map(solutionStepMarkdown);
  const title = practiceHintTitles[level] ?? "Hint";
  switch (level) {
    case 1: {
      const lines = [skill ? `This uses **${skill.name}**.` : "Think about which rule this question is testing."];
      if (skill?.description) lines.push(skill.description);
      const watchOut = skill?.misconceptions.find((misconception) => item.misconceptions.includes(misconception.id));
      if (watchOut) lines.push(`Watch out: ${watchOut.remediation}`);
      return { level, title, markdown: lines.join("\n\n"), isFullSolution: false };
    }
    case 2:
      return { level, title, markdown: `Start like this: ${steps[0]}`, isFullSolution: false };
    case 3:
      return { level, title, markdown: steps.slice(0, -1).map((step, index) => `${index + 1}. ${step}`).join("\n"), isFullSolution: false };
    case 4: {
      const solution = solutionFor(item);
      const lines = steps.map((step, index) => `${index + 1}. ${step}`);
      if (solution.answerLatex) lines.push("", `**Answer:** $${solution.answerLatex}$`);
      return { level, title, markdown: lines.join("\n"), isFullSolution: true };
    }
    default:
      return null;
  }
}

/**
 * Whether a hint states the item's final answer: the worked solution always
 * does; a lower rung does when one of its formulas writes the answer (or a
 * part of it: "x = 6" of "x = 6, y = 3") as written, on its own or after an
 * equals sign ("so $k = 2$", "$D = 9 + 40 = 49$"). Plan §5 rule 7 lets such a
 * hint come only after a try (learningAttempts.ts `hintLevelAllowed`).
 *
 * A literal reading on purpose (whitespace, \left, \right, \dfrac and thin
 * spaces aside), so it is cheap enough to run on every attempt view: an
 * answer the student would still have to work out from the hint
 * ("$p(-2) = 2(-2)^3 - 5(-2) + 7$" for 1) isn't counted, and that arithmetic
 * is the student's to do. The tutor's answer guard (tutor/answerGuard.ts) is
 * the CAS-strength check for Claude's words.
 */
export function hintGivesAnswerAway(item: Pick<CompiledItem, "id" | "answer" | "choices">, hint: Pick<ItemHint, "markdown" | "isFullSolution">): boolean {
  if (hint.isFullSolution) return true;
  const answerLatex = solutionFor({ ...item, solution: [] }).answerLatex;
  if (!answerLatex) return false;
  const answerParts = splitTopLevel(comparableLatex(answerLatex), [","]).filter((part) => part.length > 0);
  const formulas = [...hint.markdown.matchAll(/\$\$([^$]+)\$\$|\$([^$]+)\$/g)].map((match) => comparableLatex(match[1] ?? match[2] ?? ""));
  return answerParts.some((part) => formulas.some((formula) => formulaStates(formula, part)));
}

/** LaTeX as hintGivesAnswerAway compares it. */
function comparableLatex(latex: string): string {
  return latex
    .replace(/\\(?:left|right|displaystyle|textstyle)(?![A-Za-z])/g, "")
    .replace(/\\[,;:!]/g, "")
    .replace(/\\[dt]frac(?![A-Za-z])/g, "\\frac")
    .replace(/\s+/g, "");
}

/** Splits at the separators outside any brackets ("(5,2)" stays whole). */
function splitTopLevel(text: string, separators: readonly string[]): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const separator = separators.find((candidate) => text.startsWith(candidate, index));
      if (separator) {
        parts.push(text.slice(start, index));
        start = index + separator.length;
        index = start - 1;
      }
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * Whether one formula states an answer part: "x=5" when the formula has x
 * on one side and 5 on a later one ("x=\frac{10}{2}=5" too); a value or
 * expression when it is the formula, or stands after an equals sign.
 */
function formulaStates(formula: string, answerPart: string): boolean {
  if (formula === answerPart) return true;
  const answerSides = splitTopLevel(answerPart, ["="]);
  for (const piece of splitTopLevel(formula, [",", ";", "\\quad", "\\qquad", "\\text{and}", "\\text{or}"])) {
    if (piece === answerPart) return true;
    const sides = splitTopLevel(piece, ["="]);
    if (answerSides.length === 2) {
      const [left, right] = answerSides;
      const leftIndex = sides.indexOf(left);
      if (leftIndex >= 0 && sides.slice(leftIndex + 1).includes(right)) return true;
    } else if (answerSides.length === 1 && sides.slice(1).includes(answerPart)) {
      return true;
    }
  }
  return false;
}

/** The item as the student sees it (decision 7). */
export function presentItem(item: CompiledItem): PresentedItem {
  const choices = presentsChoices(item) ? keyedChoices(item).map(({ choiceId, latex }) => ({ choiceId, latex })) : null;
  return {
    itemId: item.id,
    skillId: item.skill,
    kind: item.kind,
    difficulty: item.difficulty,
    promptMarkdown: item.prompt,
    choices,
    answerFormat: answerFormatFor(item),
    gradedByCode: isGradedByCode(item),
    hintLevels: practiceHintLevels(item),
  };
}

/** An mcq shows its choices; a typed item never does, even if it has authored distractors. */
export function presentsChoices(item: Pick<CompiledItem, "kind" | "verify" | "choices">): boolean {
  return (item.kind === "mcq" || item.verify.type === "mcq") && (item.choices?.length ?? 0) > 0;
}
