// Spaced reviews (decision 8; docs/learning-protocol.md "Reviews"):
// review_next, review_submit and review_hint, on the FSRS cards of
// bridge/src/reviews/.
//
// - The queue is the cards due now for skills whose mastery holds, most
//   overdue first, interleaved so two reviews from one cluster don't come
//   in a row while another cluster waits (plan §5 rule 14; the tutor
//   planner's interleaveReviews).
// - A review always uses a fresh item: never answered if there is one,
//   otherwise the one answered longest ago, never the one used last time.
// - One graded try: a review measures what the student remembers, and its
//   rating (wrong Again, hints Hard, right Good, right and fast Easy) is of
//   that try. A miss ends the review with the worked solution and sends the
//   skill back to learning (the card lapses until it is mastered again).
// - An unfinished review stays on screen until it is answered: review_next
//   returns it again rather than skipping to an easier one.
// - Evidence is phase "review" in a learner-store session of kind "review".

import { interleaveReviews } from "../tutor/sessionPlanner.js";
import { creditStrongPrerequisites, rateReviewCard, reviewQueue, type DueReview } from "../reviews/reviewCards.js";
import { reviewRatingFor } from "../reviews/reviewRating.js";
import { attemptFor, attemptView, changedSkillIds, chooseFreshItem, giveHint, lastAnsweredAt, openAttempt, skillChangeAfter, submitAnswer } from "./learningAttempts.js";
import { endActivitySessionNow, learningCommandState } from "./learningCommandState.js";
import type { LearningCommandContext } from "./learningCommands.js";
import type {
  AttemptHintReply,
  ReviewHintCommand,
  ReviewNextCommand,
  ReviewNextReply,
  ReviewRating,
  ReviewSubmitCommand,
  ReviewSubmitReply,
} from "./learningProtocol.js";
import { syncStudentReviewCards } from "./learnerViews.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";
import { validTime } from "./placementCommands.js";

/** Reviews aim at the middle of the difficulty range: neither a gift nor a trap. */
const reviewDifficulty = 2;

function queueFor(runtime: LearningRuntime, graph: LearningGraph, studentId: string) {
  return reviewQueue({
    model: runtime.requireModel(),
    studentId,
    now: runtime.now(),
    isReviewable: (skillId) => graph.gradableItemsForSkill(skillId).length > 0,
  });
}

/** The next review: interleaved after the one just done (a placeholder for it leads the order). */
function nextDue(graph: LearningGraph, due: readonly DueReview[], lastSkillId: string | null): DueReview {
  if (!lastSkillId) return interleaveReviews(due, graph.learnerView)[0];
  const ordered = interleaveReviews([{ skillId: lastSkillId, placeholder: true }, ...due.map((review) => ({ ...review, placeholder: false }))], graph.learnerView);
  return (ordered.find((review) => !review.placeholder) as DueReview | undefined) ?? due[0];
}

export function handleReviewNext(command: ReviewNextCommand, context: LearningCommandContext): ReviewNextReply {
  void command;
  const { runtime } = context;
  const student = runtime.requireStudent();
  const graph = runtime.requireGraph();
  runtime.requireModel();
  const state = learningCommandState(runtime);
  const memory = state.review;
  syncStudentReviewCards(runtime, student.studentId);
  const queue = queueFor(runtime, graph, student.studentId);

  const open = [...state.attempts.values()].reverse().find((attempt) => attempt.mode === "review" && !attempt.finished && attempt.studentId === student.studentId);
  if (open) return { attempt: attemptView(graph, open), dueCount: queue.due.length, nextDueAt: queue.nextDueAt };
  if (queue.due.length === 0) {
    endActivitySessionNow(runtime, memory);
    return { attempt: null, dueCount: 0, nextDueAt: queue.nextDueAt };
  }

  const review = nextDue(graph, queue.due, memory.lastSkillId);
  const answeredAt = lastAnsweredAt(runtime, student.studentId);
  const items = graph.gradableItemsForSkill(review.skillId);
  const lastUsed = [...items].sort((first, second) => (answeredAt.get(second.id) ?? 0) - (answeredAt.get(first.id) ?? 0))[0];
  const item = chooseFreshItem({
    items,
    lastAnsweredAt: answeredAt,
    shownThisSession: memory.shownItemIds,
    targetDifficulty: reviewDifficulty,
    excludedItemIds: lastUsed && answeredAt.has(lastUsed.id) ? new Set([lastUsed.id]) : undefined,
  });
  if (!item) return { attempt: null, dueCount: queue.due.length, nextDueAt: queue.nextDueAt };
  const attempt = openAttempt(context, {
    mode: "review",
    studentId: student.studentId,
    item,
    phase: "review",
    detail: `Review ${memory.finishedCount + 1} of ${memory.finishedCount + queue.due.length}`,
    maximumTries: 1,
    hintsAllowed: true,
    review: { dueAt: review.dueAt, lastReviewedAt: review.lastReviewedAt },
    memory,
  });
  return { attempt: attemptView(graph, attempt), dueCount: queue.due.length, nextDueAt: queue.nextDueAt };
}

export function handleReviewSubmit(command: ReviewSubmitCommand, context: LearningCommandContext): ReviewSubmitReply {
  const { runtime, emitEvent } = context;
  const attempt = attemptFor(context, command.attemptId, "review");
  const state = learningCommandState(runtime);
  const submitted = submitAnswer(context, attempt, command.answer, command.timeTakenMs, state.review);
  const graph = runtime.requireGraph();
  let rating: ReviewRating | null = null;
  let nextDueAt: string | null = null;
  if (submitted.recorded) {
    const model = runtime.requireModel();
    const at = runtime.now();
    rating = reviewRatingFor({
      verdict: submitted.graded.verdict,
      hintsUsed: submitted.hintsUsed,
      timeTakenMs: validTime(command.timeTakenMs),
      itemKind: attempt.item.kind,
    });
    const card = rateReviewCard({
      store: runtime.store,
      studentId: attempt.studentId,
      skillId: attempt.skillId,
      rating,
      at,
      evidenceId: submitted.recorded.evidence.evidenceId,
    });
    const credited = rating === "good" || rating === "easy" ? creditStrongPrerequisites({ model, studentId: attempt.studentId, skillId: attempt.skillId, at }) : [];
    syncStudentReviewCards(runtime, attempt.studentId);
    nextDueAt = card?.dueAt ? card.dueAt.toISOString() : null;
    state.review.finishedCount += 1;
    state.review.lastSkillId = attempt.skillId;
    emitEvent({ type: "event", event: "learner_updated", reason: "review", changedSkillIds: changedSkillIds(submitted, credited) });
  }
  const queue = queueFor(runtime, graph, attempt.studentId);
  return {
    attempt: attemptView(graph, attempt),
    feedback: submitted.feedback,
    skillChange: skillChangeAfter(runtime, submitted, attempt.skillId),
    rating,
    nextDueAt,
    dueCount: queue.due.length,
  };
}

export function handleReviewHint(command: ReviewHintCommand, context: LearningCommandContext): AttemptHintReply {
  const attempt = attemptFor(context, command.attemptId, "review");
  const hint = giveHint(context, attempt);
  return { attempt: attemptView(context.runtime.requireGraph({ ready: false }), attempt), hint };
}
