// A placement test run against the learner model and its database (plan
// §6.2, step 7: "It can be split into two sittings").
//
// What lives where:
// - every answer is an evidence row (phase "diagnostic", or "held-out" for
//   the held-out question), written by LearnerModel.recordAttempt with the
//   model's prediction, so the learner model is the source of truth for the
//   probabilities, in a sitting and across them;
// - the test's own state (questions asked, the reserved held-out question,
//   sittings, why it stopped) is the placement row's progress JSON
//   (LearnerStore.savePlacementProgress), saved in the same transaction as
//   each answer, so the two can't disagree after a crash;
// - each sitting is a session of kind "placement" with the placement's ID.
//
// Resuming rebuilds the test from that JSON and the model's current
// probabilities (which already include the earlier answers), then starts a
// new sitting. A question shown but not answered before a break is chosen
// again: the choice is deterministic.

import { createHash } from "node:crypto";
import type { LearnerModel } from "./learnerModel.js";
import type { PlacementRecord } from "./learnerStore.js";
import type { AttemptOutcome, EvidenceGrader } from "./learnerTypes.js";
import {
  parsePlacementProgress,
  PlacementTest,
  type PlacementAnswerRecord,
  type PlacementItemBank,
  type PlacementParameters,
  type PlacementProgress,
  type PlacementQuestion,
  type PlacementResult,
  type PlacementTestSetup,
} from "./placement.js";
import type { RecordAttemptResult } from "./learnerModel.js";

export type PlacementSessionOptions = {
  model: LearnerModel;
  itemBank: PlacementItemBank;
  /** The clock for sittings and evidence (tests pin it). */
  now?: () => Date;
};

export type PlacementSessionAnswer = {
  itemId: string;
  outcome: AttemptOutcome;
  /** "none" exactly for "I don't know". */
  gradedBy: EvidenceGrader;
  gradedCorrectness?: number;
  misconceptionIds?: readonly string[];
  firstErrorStep?: number | null;
  timeTakenMs?: number | null;
};

export type PlacementSessionAnswerResult = {
  answer: PlacementAnswerRecord;
  attempt: RecordAttemptResult;
  /** Set when that answer ended the test. */
  result: PlacementResult | null;
};

export class PlacementSession {
  private finalResult: PlacementResult | null = null;

  private constructor(
    private readonly model: LearnerModel,
    readonly placementId: string,
    readonly studentId: string,
    private readonly sessionId: string,
    private readonly test: PlacementTest,
    private readonly now: () => Date,
  ) {}

  /** Starts a placement for the student's route, and its first sitting. */
  static start(options: PlacementSessionOptions & { studentId: string; parameters?: PlacementParameters; seed?: number }): PlacementSession {
    const { model, itemBank } = options;
    const now = options.now ?? (() => new Date());
    model.store.requireStudent(options.studentId);
    return model.store.transaction(() => {
      const startedAt = now();
      const placement = model.store.startPlacement({ studentId: options.studentId, startedAt });
      const session = model.store.startSession({
        studentId: options.studentId,
        kind: "placement",
        placementId: placement.placementId,
        startedAt,
      });
      const test = PlacementTest.start(testSetup(model, options.studentId, itemBank, model.goalSkillIds(options.studentId)), {
        parameters: options.parameters,
        seed: options.seed ?? seedFromIdentifier(placement.placementId),
        sessionId: session.sessionId,
        startedAt: startedAt.toISOString(),
      });
      model.store.savePlacementProgress(placement.placementId, test.progress());
      return new PlacementSession(model, placement.placementId, options.studentId, session.sessionId, test, now);
    });
  }

  /**
   * Carries on an unfinished placement in a new sitting. Throws if it is
   * finished or abandoned, or if the student's route changed since it started
   * (every prior changed with it: abandon it and start again).
   */
  static resume(options: PlacementSessionOptions & { placementId: string }): PlacementSession {
    const { model, itemBank } = options;
    const now = options.now ?? (() => new Date());
    const placement = model.store.getPlacement(options.placementId);
    if (!placement) throw new Error(`no placement ${options.placementId}`);
    if (placement.status !== "in-progress") throw new Error(`placement ${options.placementId} is already ${placement.status}`);
    const student = model.store.requireStudent(placement.studentId);
    if (student.routeId !== placement.routeId) {
      throw new Error(`the student's route changed since placement ${options.placementId} started: abandon it and start a new one`);
    }
    const progress = parsePlacementProgress(placement.result);
    return model.store.transaction(() => {
      const startedAt = now();
      // A sitting that ended without a pause (the app quit) is closed now.
      for (const sitting of progress.sittings) {
        const earlier = sitting.sessionId ? model.store.getSession(sitting.sessionId) : undefined;
        if (earlier && earlier.endedAt === null) model.store.endSession(earlier.sessionId, { endedAt: startedAt });
      }
      const session = model.store.startSession({
        studentId: placement.studentId,
        kind: "placement",
        placementId: placement.placementId,
        startedAt,
      });
      const test = PlacementTest.resume(testSetup(model, placement.studentId, itemBank, progress.goalSkillIds), progress);
      test.startSitting({ sessionId: session.sessionId, startedAt: startedAt.toISOString() });
      model.store.savePlacementProgress(placement.placementId, test.progress());
      return new PlacementSession(model, placement.placementId, placement.studentId, session.sessionId, test, now);
    });
  }

  /** The student's most recent unfinished placement, to offer "carry on where you stopped". */
  static resumablePlacement(model: LearnerModel, studentId: string): PlacementRecord | undefined {
    return model.store
      .listPlacements(studentId)
      .filter((placement) => placement.status === "in-progress")
      .at(-1);
  }

  get finished(): boolean {
    return this.test.finished;
  }

  get result(): PlacementResult | null {
    return this.finalResult;
  }

  get currentSessionId(): string {
    return this.sessionId;
  }

  progress(): PlacementProgress {
    return this.test.progress();
  }

  classifiedShare(): number {
    return this.test.classifiedShare();
  }

  /** The question to show now; undefined once the test is over (it is then finished in the store). */
  nextQuestion(): PlacementQuestion | undefined {
    const question = this.test.nextQuestion();
    if (!question && !this.finalResult) this.model.store.transaction(() => this.finish());
    return question;
  }

  /**
   * Records the answer to the question on screen: the evidence row, the
   * model's update, and the test's progress, in one transaction. When it was
   * the last question the placement is finished with its result.
   */
  answer(input: PlacementSessionAnswer): PlacementSessionAnswerResult {
    const question = this.test.pendingQuestion;
    if (!question) throw new Error("no placement question is waiting for an answer");
    if (question.itemId !== input.itemId) throw new Error(`the question on screen is ${question.itemId}, not ${input.itemId}`);
    const item = this.test.itemBank.item(question.itemId)!;
    return this.model.store.transaction(() => {
      const attempt = this.model.recordAttempt({
        studentId: this.studentId,
        skillId: question.skillId,
        itemId: question.itemId,
        itemKind: item.itemKind,
        guessOverride: item.guessOverride ?? null,
        slipOverride: item.slipOverride ?? null,
        // Held out: logged with its prediction, never used (replay.ts skips it).
        phase: question.purpose === "held-out" ? "held-out" : "diagnostic",
        outcome: input.outcome,
        gradedCorrectness: input.gradedCorrectness,
        gradedBy: input.gradedBy,
        misconceptionIds: input.misconceptionIds,
        firstErrorStep: input.firstErrorStep,
        timeTakenMs: input.timeTakenMs,
        sessionId: this.sessionId,
        recordedAt: this.now(),
      });
      const answer = this.test.recordAnswer({
        itemId: question.itemId,
        outcome: input.outcome,
        gradedCorrectness: attempt.evidence.gradedCorrectness,
        evidenceId: attempt.evidence.evidenceId,
        answeredAt: attempt.evidence.recordedAt,
      });
      // Deciding the next question also decides whether the test is over.
      if (this.test.nextQuestion() === undefined) this.finish();
      else this.model.store.savePlacementProgress(this.placementId, this.test.progress());
      return { answer, attempt, result: this.finalResult };
    });
  }

  /** Ends this sitting; the test carries on with `resume`. */
  pause(): void {
    if (this.finalResult) return;
    this.model.store.transaction(() => {
      const endedAt = this.now();
      this.test.endSitting(endedAt.toISOString());
      this.model.store.savePlacementProgress(this.placementId, this.test.progress());
      this.model.store.endSession(this.sessionId, { endedAt, summary: this.sittingSummary() });
    });
  }

  /** Gives the test up. Its answers stay in the evidence log (they are real evidence); the placement is marked abandoned. */
  abandon(): void {
    if (this.finalResult) throw new Error(`placement ${this.placementId} is already finished`);
    this.model.store.transaction(() => {
      const endedAt = this.now();
      this.test.endSitting(endedAt.toISOString());
      this.model.store.finishPlacement(this.placementId, { status: "abandoned", result: this.test.progress(), finishedAt: endedAt });
      this.model.store.endSession(this.sessionId, { endedAt, summary: this.sittingSummary() });
    });
  }

  private finish(): void {
    const finishedAt = this.now();
    this.test.endSitting(finishedAt.toISOString());
    const result = this.test.result({ snapshot: this.model.snapshot(this.studentId) });
    this.model.store.finishPlacement(this.placementId, { status: "finished", result, finishedAt });
    this.model.store.endSession(this.sessionId, { endedAt: finishedAt, summary: this.sittingSummary() });
    this.finalResult = result;
  }

  private sittingSummary(): { sitting: number; questionsAnswered: number; questionsInThisSitting: number } {
    const answers = this.test.answers;
    return {
      sitting: this.test.sitting,
      questionsAnswered: answers.length,
      questionsInThisSitting: answers.filter((answer) => answer.sitting === this.test.sitting).length,
    };
  }
}

function testSetup(model: LearnerModel, studentId: string, itemBank: PlacementItemBank, goalSkillIds: readonly string[]): PlacementTestSetup {
  const priors = model.routePriors(studentId);
  return {
    graph: model.graph,
    itemBank,
    modelParameters: model.parameters,
    goalSkillIds,
    probabilities: model.probabilities(studentId),
    priorBasisOf: (skillId) => priors.priorBySkillId.get(skillId)?.basis ?? "default",
  };
}

/** A 32-bit seed from an ID, so each placement's held-out choice is fixed by its ID. */
export function seedFromIdentifier(identifier: string): number {
  return createHash("sha256").update(identifier).digest().readUInt32BE(0);
}
