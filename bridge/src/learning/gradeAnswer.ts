// Grades a student's answer against a compiled item, with code only (plan §5
// rule 4: code grades, Claude explains; decision 6: practice outside a tutor
// session never calls Claude).
//
// - "I don't know" is c = 0, graded by nobody (learner model rule).
// - An mcq choice is graded by the answer key; a chosen distractor brings
//   its misconception.
// - Typed maths runs the item's verify block (grading/verifyChecks), seeded
//   by the item id so a verdict never changes between runs. On an mcq typed
//   instead of picked, the mcq's own check runs, and a typed answer equal to
//   a distractor brings that distractor's misconception.
// - What can't be read as maths is "unreadable" and what code can't grade
//   (worked items, manual blocks, a verify block that fails on its own) is
//   "cannot-grade": neither becomes evidence.
//
// The feedback line is short and never gives the answer away unless the
// caller says the attempt is over (`revealAnswer`); then a wrong answer's
// line says the answer and points at the worked solution instead of "Have
// another look", since there is nothing left to try (plan §5 rule 17: what
// to do next). The worked solution is always worked out, for the caller to
// send when the attempt ends.

import type { CompiledItem } from "../graph/compileGraph.js";
import { readLatex } from "../grading/cas.js";
import { checkAnswer } from "../grading/verifyChecks.js";
import type { AnswerCheckVerify } from "../grading/verifyTypes.js";
import type { AttemptOutcome, EvidenceGrader } from "../learner/learnerTypes.js";
import { isGradedByCode, keyedChoices, presentsChoices, solutionFor, type KeyedChoice } from "./itemPresentation.js";
import {
  LearningCommandError,
  type AnswerFeedback,
  type AnswerVerdict,
  type ItemSolution,
  type LearnerAnswer,
  type MisconceptionNote,
} from "./learningProtocol.js";

/** What the learner model's recordAttempt needs, when the answer counts as evidence. */
export type GradedEvidence = {
  outcome: AttemptOutcome;
  gradedCorrectness: number;
  gradedBy: EvidenceGrader;
  misconceptionIds: string[];
};

export type GradedAnswer = {
  verdict: AnswerVerdict;
  /** null for unreadable and cannot-grade: nothing is recorded. */
  evidence: GradedEvidence | null;
  chosenChoiceId: string | null;
  misconception: MisconceptionNote | null;
  /** One short line for the student; the answer only with `revealAnswer`. */
  feedbackMarkdown: string;
  /** The worked solution, for when the attempt is over. Never send it before. */
  solution: ItemSolution;
  /** The CAS's own words about the verdict, for the bridge's log only. */
  checkMessage: string | null;
};

export type GradeAnswerOptions = {
  /** The attempt is over: the feedback line may say the answer. */
  revealAnswer?: boolean;
  /** The graph's words for a misconception (CompiledSkill.misconceptions). */
  misconception?: (misconceptionId: string) => MisconceptionNote | undefined;
};

export const feedbackLines = {
  correct: "That's right.",
  incorrect: "Not quite. Have another look.",
  incorrectWithMisconception: "Not quite. Check your method on this one.",
  /** The last try (or a one-try review or check): the answer follows, then the worked solution. */
  incorrectFinal: "Not quite.",
  incorrectWithMisconceptionFinal: "Not quite: that's a common mix-up.",
  dontKnow: "That's fine.",
  empty: "Type an answer first, or choose I don't know.",
  unreadable: "I couldn't read that as maths. Check it and send it again.",
  cannotGrade: "This one needs a person to check it.",
} as const;

export function gradeAnswer(item: CompiledItem, answer: LearnerAnswer, options: GradeAnswerOptions = {}): GradedAnswer {
  const solution = solutionFor(item);
  const misconceptionNote = (misconceptionId: string | null): MisconceptionNote | null =>
    misconceptionId === null ? null : (options.misconception?.(misconceptionId) ?? { misconceptionId, text: "", remediation: "" });
  const withReveal = (line: string): string =>
    options.revealAnswer && solution.answerLatex ? `${line} The answer is $${solution.answerLatex}$.` : line;
  /** A wrong answer's line: a nudge while tries remain; once it's over, the answer and "here's how it goes". */
  const wrongLine = (hasMisconception: boolean): string => {
    if (!options.revealAnswer) return hasMisconception ? feedbackLines.incorrectWithMisconception : feedbackLines.incorrect;
    const line = withReveal(hasMisconception ? feedbackLines.incorrectWithMisconceptionFinal : feedbackLines.incorrectFinal);
    return solution.stepsMarkdown.length > 0 ? `${line} Here's how it goes.` : line;
  };

  switch (answer.kind) {
    case "dont-know":
      return {
        verdict: "dont-know",
        evidence: { outcome: "dont-know", gradedCorrectness: 0, gradedBy: "none", misconceptionIds: [] },
        chosenChoiceId: null,
        misconception: null,
        feedbackMarkdown: withReveal(feedbackLines.dontKnow),
        solution,
        checkMessage: null,
      };

    case "choice": {
      if (!presentsChoices(item)) throw new LearningCommandError("invalid-request", `Item ${item.id} has no choices to pick from.`);
      const chosen = keyedChoices(item).find((choice) => choice.choiceId === answer.choiceId);
      if (!chosen) throw new LearningCommandError("invalid-request", `Item ${item.id} has no choice ${answer.choiceId}.`);
      return gradedChoice(chosen, "answer-key", null);
    }

    case "latex": {
      const latex = answer.latex.trim();
      if (latex.length === 0) return notRecorded("unreadable", feedbackLines.empty, null);
      if (!isGradedByCode(item)) return notRecorded("cannot-grade", feedbackLines.cannotGrade, null);
      const check: AnswerCheckVerify | undefined = item.verify.type === "mcq" ? item.verify.check : item.verify.type === "manual" ? undefined : item.verify;
      if (!check) return notRecorded("cannot-grade", feedbackLines.cannotGrade, null);
      const result = checkAnswer(latex, check, { seed: item.id });
      if (result.status === "passed") {
        const correctChoice = presentsChoices(item) ? (keyedChoices(item).find((choice) => choice.correct) ?? null) : null;
        return {
          verdict: "correct",
          evidence: { outcome: "correct", gradedCorrectness: 1, gradedBy: "cas", misconceptionIds: [] },
          chosenChoiceId: correctChoice?.choiceId ?? null,
          misconception: null,
          feedbackMarkdown: feedbackLines.correct,
          solution,
          checkMessage: result.message,
        };
      }
      if (result.status === "failed") {
        const matchedDistractor = distractorMatching(item, latex);
        if (matchedDistractor) return gradedChoice(matchedDistractor, "cas", result.message);
        return {
          verdict: "incorrect",
          evidence: { outcome: "incorrect", gradedCorrectness: 0, gradedBy: "cas", misconceptionIds: [] },
          chosenChoiceId: null,
          misconception: null,
          feedbackMarkdown: wrongLine(false),
          solution,
          checkMessage: result.message,
        };
      }
      // "invalid": either the student's answer can't be read, or the item's own check is broken.
      const answerIsReadable = readLatex(latex, { allowText: true }).ok;
      const blamesTheAnswer = /\bthe answer\b/i.test(result.message);
      return !answerIsReadable || blamesTheAnswer
        ? notRecorded("unreadable", feedbackLines.unreadable, result.message)
        : notRecorded("cannot-grade", feedbackLines.cannotGrade, result.message);
    }
  }

  function gradedChoice(choice: KeyedChoice, gradedBy: EvidenceGrader, checkMessage: string | null): GradedAnswer {
    if (choice.correct) {
      return {
        verdict: "correct",
        evidence: { outcome: "correct", gradedCorrectness: 1, gradedBy, misconceptionIds: [] },
        chosenChoiceId: choice.choiceId,
        misconception: null,
        feedbackMarkdown: feedbackLines.correct,
        solution,
        checkMessage,
      };
    }
    const misconception = misconceptionNote(choice.misconceptionId);
    return {
      verdict: "incorrect",
      evidence: { outcome: "incorrect", gradedCorrectness: 0, gradedBy, misconceptionIds: choice.misconceptionId ? [choice.misconceptionId] : [] },
      chosenChoiceId: choice.choiceId,
      misconception,
      feedbackMarkdown: wrongLine(misconception !== null),
      solution,
      checkMessage,
    };
  }

  function notRecorded(verdict: "unreadable" | "cannot-grade", line: string, checkMessage: string | null): GradedAnswer {
    return { verdict, evidence: null, chosenChoiceId: null, misconception: null, feedbackMarkdown: line, solution, checkMessage };
  }
}

/** A typed answer equal to an authored distractor (only distractors that name a misconception count). */
function distractorMatching(item: CompiledItem, latex: string): KeyedChoice | undefined {
  if (!item.choices?.length) return undefined;
  return keyedChoices(item).find(
    (choice) =>
      !choice.correct &&
      choice.misconceptionId !== null &&
      checkAnswer(latex, { type: "equivalent", expected: choice.latex }, { seed: item.id }).status === "passed",
  );
}

/** The protocol's feedback from a grade. The solution goes only when the attempt is over. */
export function answerFeedbackFrom(itemId: string, graded: GradedAnswer, { includeSolution, recorded }: { includeSolution: boolean; recorded: boolean }): AnswerFeedback {
  return {
    itemId,
    verdict: graded.verdict,
    feedbackMarkdown: graded.feedbackMarkdown,
    chosenChoiceId: graded.chosenChoiceId,
    misconception: graded.misconception,
    solution: includeSolution ? graded.solution : null,
    recorded,
  };
}
