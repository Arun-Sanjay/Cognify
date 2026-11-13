// Spaced reviews (plan §6.2 "Reviews", §5 rule 14; learning contract
// decision 8): one FSRS card per mastered skill, kept in learner.sqlite's
// fsrs_cards table (LearnerStore.saveFsrsCard).
//
// - The scheduler is ts-fsrs 6.0.0 running the FSRS-6 model (the one Anki
//   ships) at desired retention 0.9, with long-term scheduling only
//   (enableShortTerm false): learning steps belong to the tutor and the
//   mastery rule, so FSRS only spaces skills that are already mastered. No
//   fuzz, so a schedule is the same on every run and in every test.
// - A card follows mastery:
//   - becoming mastered counts as a Good review, so the card is made then
//     and first comes back about three days later;
//   - a review rates it (reviewRating.ts: wrong Again, hints Hard, right
//     Good, right and fast Easy);
//   - losing mastery lapses it: rated Again when the latest attempt failed
//     (only "paused" when mastery went for another reason, such as the graph
//     making the skill a gateway), and taken out of the queue until the
//     skill is mastered again, which counts as Good once more. So a failed
//     review sends the skill back to learning, and FSRS keeps its memory of
//     the lapse instead of starting the skill over.
// - A lapsed card's due_at is far in the future, because everyone who asks
//   LearnerStore.dueReviewSkillIds (the learner model's "due" status, the
//   tutor's planner) must not see a skill that has to be learned again.
// - A Good or Easy review quietly credits the skill's strong prerequisites
//   whose cards are due (a simplified Math Academy "FIRe", plan §6.2, my
//   design): using a prerequisite well is evidence it is still remembered.
// - Cards are noticed lazily (`syncReviewCards`): mastery can change in a
//   tutor session, free practice, a review or even placement, so every
//   learning command that reads or writes the student syncs first.
//
// card_json is this module's own envelope (format "cognify.review-card"),
// holding the ts-fsrs card with its dates as ISO text.

import { DefaultScheduler, Rating, type DefaultSchedulerCard, type DefaultSchedulerCardInput, type Grade } from "ts-fsrs";
import type { LearnerModel } from "../learner/learnerModel.js";
import type { LearnerStore } from "../learner/learnerStore.js";
import type { SkillMasterySnapshot } from "../learner/learnerTypes.js";
import type { ReviewRating } from "../learning/learningProtocol.js";

/** The scheduler's settings (the plan's retention; the rest my design). */
export const reviewSchedulerSettings = Object.freeze({
  version: "FSRS-6",
  desiredRetention: 0.9,
  enableShortTerm: false,
  enableFuzz: false,
  /** A year at most, so a skill still comes back within a school or college year. */
  maximumInterval: 365,
} as const);

/** Built once when the module loads (ts-fsrs loads its model asynchronously). */
export const reviewScheduler = await DefaultScheduler(reviewSchedulerSettings);

type SchedulerCard = DefaultSchedulerCard<"FSRS-6">;
type SchedulerCardInput = DefaultSchedulerCardInput<"FSRS-6">;

/** The ts-fsrs card as stored: the same fields, with its dates as ISO text. */
export type StoredSchedulerCard = Omit<SchedulerCard, "dueAt" | "lastReviewAt"> & { dueAt: string; lastReviewAt: string | null };

export const reviewCardFormat = "cognify.review-card";

export type ReviewCardLapse = {
  at: string;
  /** The latest direct attempt when it lapsed: being mastered again needs a newer one. */
  afterEvidenceId: number | null;
  /** Rated Again (a failed attempt), or only paused (mastery went for another reason). */
  rated: boolean;
};

/** card_json. */
export type ReviewCardRecord = {
  format: typeof reviewCardFormat;
  formatVersion: 1;
  model: (typeof reviewSchedulerSettings)["version"];
  card: StoredSchedulerCard;
  /** When the skill was first mastered ("you fixed a class-8 gap" counts from here). */
  firstMasteredAt: string;
  /** When it was last mastered (again, after a lapse). */
  masteredAt: string;
  /** The last real review (review_submit), not counting mastery or credit. */
  lastReviewedAt: string | null;
  lastRating: ReviewRating | null;
  reviewCount: number;
  /** Reviews quietly credited by a dependent skill's Good review. */
  creditCount: number;
  /** Set while the skill is being learned again: the card is out of the queue. */
  lapse: ReviewCardLapse | null;
};

export type ReviewCard = {
  skillId: string;
  record: ReviewCardRecord;
  /** null while lapsed. */
  dueAt: Date | null;
};

/** Where a lapsed card waits: never due, so nothing offers it until the skill is mastered again. */
export const lapsedCardDueAt = new Date("9999-12-31T00:00:00.000Z");

const gradeForRating: Readonly<Record<ReviewRating, Grade>> = Object.freeze({
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
});

/** Strong enough for a Good on the dependent skill to credit it (conf × weight; my design). */
export const creditedPrerequisiteStrength = 0.5;

// MARK: Reading and writing

/** The student's cards by skill. A row this module didn't write is skipped (it is replaced on the next sync). */
export function readReviewCards(store: LearnerStore, studentId: string): Map<string, ReviewCard> {
  const cards = new Map<string, ReviewCard>();
  for (const row of store.listFsrsCards(studentId)) {
    const record = row.card as Partial<ReviewCardRecord> | null;
    if (!record || record.format !== reviewCardFormat || record.formatVersion !== 1 || !record.card) continue;
    cards.set(row.skillId, { skillId: row.skillId, record: record as ReviewCardRecord, dueAt: record.lapse ? null : new Date(record.card.dueAt) });
  }
  return cards;
}

function saveCard(store: LearnerStore, studentId: string, skillId: string, record: ReviewCardRecord, at: Date): ReviewCard {
  const dueAt = record.lapse ? null : new Date(record.card.dueAt);
  store.saveFsrsCard({ studentId, skillId, dueAt: dueAt ?? lapsedCardDueAt, card: record, updatedAt: at });
  return { skillId, record, dueAt };
}

function storedCard(card: SchedulerCard): StoredSchedulerCard {
  return { ...card, dueAt: card.dueAt.toISOString(), lastReviewAt: card.lastReviewAt ? card.lastReviewAt.toISOString() : null };
}

function schedulerCard(card: StoredSchedulerCard): SchedulerCardInput {
  return { ...card, dueAt: new Date(card.dueAt), lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null } as SchedulerCardInput;
}

/** Reviews a stored card at `at` (never before its last review: FSRS can't go back in time). */
function reviewed(card: StoredSchedulerCard, rating: ReviewRating, at: Date): StoredSchedulerCard {
  const lastReviewAt = card.lastReviewAt ? Date.parse(card.lastReviewAt) : Number.NEGATIVE_INFINITY;
  const now = new Date(Math.max(at.getTime(), lastReviewAt));
  return storedCard(reviewScheduler.review({ card: schedulerCard(card), grade: gradeForRating[rating], now }).card);
}

function holdsMastery(row: SkillMasterySnapshot | undefined): boolean {
  return row?.status === "mastered" || row?.status === "due";
}

/** When a skill just found mastered became so: its latest change, never in the future. */
function masteryTime(row: SkillMasterySnapshot, now: Date): Date {
  const stamp = row.lastUpdatedAt ?? row.lastDirectAttemptAt;
  const at = stamp ? Date.parse(stamp) : now.getTime();
  return new Date(Math.min(at, now.getTime()));
}

// MARK: Following mastery

export type ReviewSyncResult = {
  /** New cards (skills mastered for the first time). */
  created: string[];
  /** Lapsed cards back in the queue (mastered again). */
  reinstated: string[];
  /** Cards taken out of the queue (mastery lost outside a review). */
  lapsed: string[];
};

/**
 * Brings the student's cards in line with their mastery now: a card for
 * every mastered skill, lapsed while a skill is being learned again. Cards
 * for skills the graph no longer has are left alone, because a skill can
 * vanish for a moment while authors edit the graph and come back.
 */
export function syncReviewCards(input: { model: LearnerModel; studentId: string; now: Date }): ReviewSyncResult {
  const { model, studentId, now } = input;
  const store = model.store;
  const result: ReviewSyncResult = { created: [], reinstated: [], lapsed: [] };
  const snapshot = model.snapshot(studentId, { at: now });
  const cards = readReviewCards(store, studentId);
  const writes: { skillId: string; record: ReviewCardRecord }[] = [];
  for (const row of snapshot.values()) {
    const card = cards.get(row.skillId);
    if (holdsMastery(row)) {
      if (!card) {
        writes.push({ skillId: row.skillId, record: newCardRecord(row.skillId, masteryTime(row, now)) });
        result.created.push(row.skillId);
      } else if (card.record.lapse && masteredAgainSince(model, studentId, row.skillId, card.record.lapse)) {
        writes.push({ skillId: row.skillId, record: reinstatedRecord(card.record, masteryTime(row, now)) });
        result.reinstated.push(row.skillId);
      }
    } else if (card && !card.record.lapse) {
      writes.push({ skillId: row.skillId, record: lapsedRecord(model, studentId, row.skillId, card.record, now) });
      result.lapsed.push(row.skillId);
    }
  }
  // Most syncs find nothing to change; those never take the database's write lock.
  if (writes.length > 0) {
    store.transaction(() => {
      for (const write of writes) saveCard(store, studentId, write.skillId, write.record, now);
    });
  }
  return result;
}

function newCardRecord(skillId: string, masteredAt: Date): ReviewCardRecord {
  const fresh = reviewScheduler.newCard({ now: masteredAt, cardId: skillId });
  const card = storedCard(reviewScheduler.review({ card: fresh, grade: Rating.Good, now: masteredAt }).card);
  const at = masteredAt.toISOString();
  return {
    format: reviewCardFormat,
    formatVersion: 1,
    model: reviewSchedulerSettings.version,
    card,
    firstMasteredAt: at,
    masteredAt: at,
    lastReviewedAt: null,
    lastRating: null,
    reviewCount: 0,
    creditCount: 0,
    lapse: null,
  };
}

/** A lapse after a failed attempt needs a newer attempt; a pause ends as soon as mastery is back. */
function masteredAgainSince(model: LearnerModel, studentId: string, skillId: string, lapse: ReviewCardLapse): boolean {
  if (!lapse.rated || lapse.afterEvidenceId === null) return true;
  const latest = model.directAttempts(studentId, skillId).at(-1);
  return latest !== undefined && latest.evidenceId > lapse.afterEvidenceId;
}

function reinstatedRecord(record: ReviewCardRecord, masteredAt: Date): ReviewCardRecord {
  // Mastered again after a failure: FSRS's relearning step, passed. A pause just resumes the schedule.
  const card = record.lapse?.rated ? reviewed(record.card, "good", masteredAt) : record.card;
  return { ...record, card, masteredAt: masteredAt.toISOString(), lapse: null };
}

function lapsedRecord(model: LearnerModel, studentId: string, skillId: string, record: ReviewCardRecord, now: Date): ReviewCardRecord {
  const latest = model.directAttempts(studentId, skillId).at(-1);
  const failed = latest !== undefined && latest.outcome !== "correct";
  const at = latest ? new Date(Math.min(Date.parse(latest.recordedAt), now.getTime())) : now;
  return {
    ...record,
    card: failed ? reviewed(record.card, "again", at) : record.card,
    lapse: { at: at.toISOString(), afterEvidenceId: latest?.evidenceId ?? null, rated: failed },
  };
}

// MARK: Reviews

/**
 * Rates the skill's card after a review answer. Again lapses it (the skill
 * is learned again before it comes back). Returns the saved card, or null
 * when the skill has no card (it wasn't mastered when the review began).
 */
export function rateReviewCard(input: {
  store: LearnerStore;
  studentId: string;
  skillId: string;
  rating: ReviewRating;
  at: Date;
  /** The review's own evidence row. */
  evidenceId: number;
}): ReviewCard | null {
  const card = readReviewCards(input.store, input.studentId).get(input.skillId);
  if (!card) return null;
  const at = input.at.toISOString();
  const record: ReviewCardRecord = {
    ...card.record,
    card: reviewed(card.record.card, input.rating, input.at),
    lastReviewedAt: at,
    lastRating: input.rating,
    reviewCount: card.record.reviewCount + 1,
    lapse: input.rating === "again" ? { at, afterEvidenceId: input.evidenceId, rated: true } : null,
  };
  return saveCard(input.store, input.studentId, input.skillId, record, input.at);
}

/**
 * After a Good or Easy review of `skillId`: each strong essential
 * prerequisite whose card is due and whose mastery holds counts as reviewed
 * Good too, so it isn't asked again straight after being used well. Returns
 * the credited skills.
 */
export function creditStrongPrerequisites(input: { model: LearnerModel; studentId: string; skillId: string; at: Date }): string[] {
  const { model, studentId, at } = input;
  const cards = readReviewCards(model.store, studentId);
  const snapshot = model.snapshot(studentId, { at });
  const credited: string[] = [];
  for (const edge of model.graph.prerequisites(input.skillId)) {
    if (edge.strength !== "essential" || edge.conf * edge.weight < creditedPrerequisiteStrength) continue;
    const card = cards.get(edge.skillId);
    if (!card?.dueAt || card.dueAt.getTime() > at.getTime() || !holdsMastery(snapshot.get(edge.skillId))) continue;
    const record: ReviewCardRecord = { ...card.record, card: reviewed(card.record.card, "good", at), creditCount: card.record.creditCount + 1 };
    saveCard(model.store, studentId, edge.skillId, record, at);
    credited.push(edge.skillId);
  }
  return credited;
}

// MARK: What's due

export type DueReview = {
  skillId: string;
  dueAt: string;
  lastReviewedAt: string | null;
};

export type ReviewQueue = {
  /** Most overdue first. */
  due: DueReview[];
  /** The earliest card due later, when nothing more is due now. */
  nextDueAt: string | null;
};

/**
 * The cards due now for skills whose mastery holds, most overdue first.
 * `isReviewable` leaves out skills that can't be reviewed (no gradable item).
 */
export function reviewQueue(input: {
  model: LearnerModel;
  studentId: string;
  now: Date;
  isReviewable?: (skillId: string) => boolean;
}): ReviewQueue {
  const { model, studentId, now } = input;
  const snapshot = model.snapshot(studentId, { at: now });
  const due: DueReview[] = [];
  let nextDueAt: number | null = null;
  for (const card of readReviewCards(model.store, studentId).values()) {
    if (!card.dueAt || !holdsMastery(snapshot.get(card.skillId))) continue;
    if (input.isReviewable && !input.isReviewable(card.skillId)) continue;
    if (card.dueAt.getTime() <= now.getTime()) {
      due.push({ skillId: card.skillId, dueAt: card.dueAt.toISOString(), lastReviewedAt: card.record.lastReviewedAt });
    } else if (nextDueAt === null || card.dueAt.getTime() < nextDueAt) {
      nextDueAt = card.dueAt.getTime();
    }
  }
  due.sort((first, second) => first.dueAt.localeCompare(second.dueAt) || (first.skillId < second.skillId ? -1 : first.skillId > second.skillId ? 1 : 0));
  return { due, nextDueAt: nextDueAt === null ? null : new Date(nextDueAt).toISOString() };
}
