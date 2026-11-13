// The live lesson player (Phase 6): plays a prepared lesson in a chat, unit
// by unit, and keeps where the user is in `lesson-progress.json` in the chat
// folder, so quitting mid-lesson resumes at the same unit.
//
// The player is the bridge, not Claude: a unit is presented as a "lesson
// turn" whose text is the prepared script, played verbatim through the same
// pipeline as a reply (main.ts's presentLessonTurn: turn_started with source
// "lesson", text_delta, the markers drawing the canvas and filling the guide
// in step with the voice). Claude comes in when the user talks: every user
// message in a lesson chat carries describeLessonForClaude's note, and the
// [[lesson:…]] markers in Claude's reply move the lesson on
// (applyLessonMarkers).
//
//   concept       the narration (canvas markers inside); when it's been heard, the next unit plays
//   walkthrough   [[guide:new|…]] + [[step:add|…|target=…]] markers, then the narration; then the
//                 lesson waits (paused) while they do the steps, until they say they're done or press play
//   check         the current question, spoken; then waiting_for_answer until Claude writes
//                 [[lesson:passed]] (next question or unit) or [[lesson:retry]] (Claude re-explains and asks again)
//
// Push-to-talk during a lesson turn cuts it off like any reply; the player
// is told what was heard (turnInterrupted) and pauses there, and playing
// again carries on from the first sentence they didn't hear to its end.
//
// Presenting is never awaited inside the chat's queue of player operations:
// main.ts may wait for a Claude turn's bookkeeping before it starts a lesson
// turn, and that bookkeeping calls back into the player (applyLessonMarkers),
// so awaiting it here could deadlock. The turn's ID is bound when it comes
// back; a turnPresented or turnInterrupted that arrives first is kept until then.

import fs from "node:fs/promises";
import path from "node:path";
import { parseCanvasMarker } from "../canvasMarkers.js";
import { isFileNotFoundError, writeJsonFileAtomically } from "../chatStore.js";
import type { PrepRunner } from "../prep/prepRunner.js";
import type { ProjectStore } from "../projectStore.js";
import { lessonSchema, validateLesson } from "../prep/lessonSchema.js";
import type { CheckUnit, Lesson, LessonProgress, LessonUnit, WalkthroughUnit } from "../protocol.js";
import { findResumeSegmentIndex, mapNarrationSegments, scanNarrationMarkers, spokenTextOf } from "./lessonNarration.js";

export type LessonMarker =
  | { action: "passed" }
  | { action: "retry" }
  | { action: "struggle"; concept: string; note: string }
  | { action: "resume" }
  | { action: "skip" };

/** text: may hold [[canvas:…]] [[draw:…]] [[guide:…]] [[step:…]] markers. */
export type LessonTurnRequest = { sessionId: string; unitId: string; text: string };

const lessonProgressFileName = "lesson-progress.json";
/** The concept sheet's start goes with every message in a lesson (the spec: about 2000 characters). */
const conceptSheetCharactersInNote = 2000;
/** What they heard of the current unit, in the note (the end is what matters when it's long). */
const heardTextCharactersInNote = 2500;

/**
 * "[[lesson:passed]]", "[[lesson:retry]]", "[[lesson:resume]]", "[[lesson:skip]]",
 * "[[lesson:struggle|slow start|thought ssthresh halves cwnd]]". Extra fields
 * on the others are ignored ("[[lesson:retry|from the water-tank angle]]").
 */
export function parseLessonMarker(rawMarker: string): LessonMarker | null {
  if (!rawMarker.startsWith("[[") || !rawMarker.endsWith("]]")) return null;
  const inner = rawMarker.slice(2, -2);
  const colonIndex = inner.indexOf(":");
  if (colonIndex === -1 || inner.slice(0, colonIndex).trim().toLowerCase() !== "lesson") return null;
  const fields = inner
    .slice(colonIndex + 1)
    .split("|")
    .map((field) => field.replace(/\s+/g, " ").trim());
  switch ((fields[0] ?? "").toLowerCase()) {
    case "passed":
      return { action: "passed" };
    case "retry":
      return { action: "retry" };
    case "resume":
      return { action: "resume" };
    case "skip":
      return { action: "skip" };
    case "struggle": {
      const concept = (fields[1] ?? "").slice(0, 80);
      if (!concept) return null;
      return { action: "struggle", concept, note: fields.slice(2).filter(Boolean).join(" | ").slice(0, 400) };
    }
    default:
      return null;
  }
}

/** A lesson turn the player started, from asking main.ts to present it until it's been heard or cut off. */
type PresentedLessonTurn = {
  /** Known once presentLessonTurn returns. */
  turnId: string | null;
  lessonId: string;
  unitIndex: number;
  unitType: LessonUnit["type"];
  questionIndex: number;
  /** Where this turn's spoken text starts in the unit's (a resumed turn starts partway). */
  spokenStartOffset: number;
  outcome: "playing" | "presented" | "interrupted";
  /** Unit coordinates; the largest the app reported (a cancel reports 0, the next message the real count). */
  heardCharacterCount: number;
  /** Reports for this turn that came in before its ID was known. */
  earlyReports: Array<{ turnId: string; kind: "presented" } | { turnId: string; kind: "interrupted"; heardCharacterCount: number }>;
};

export class LessonPlayer {
  private readonly projectStore: ProjectStore;
  private readonly prepRunner: PrepRunner;
  private readonly chatFolderPath: (sessionId: string) => Promise<string>;
  private readonly presentLessonTurn: (request: LessonTurnRequest) => Promise<string>;
  private readonly emitProgressCallback: (sessionId: string, progress: LessonProgress | null) => void;

  /** Player operations for one chat run one at a time, in order. */
  private readonly pendingOperationBySessionId = new Map<string, Promise<unknown>>();
  /** The lesson turn that counts in each chat (the newest one presented). */
  private readonly presentedTurnBySessionId = new Map<string, PresentedLessonTurn>();

  constructor(deps: {
    projectStore: ProjectStore;
    prepRunner: PrepRunner;
    chatFolderPath: (sessionId: string) => Promise<string>;
    /** main.ts streams it as a lesson turn (turn_started source "lesson") and returns its turnId. */
    presentLessonTurn: (request: LessonTurnRequest) => Promise<string>;
    emitProgress: (sessionId: string, progress: LessonProgress | null) => void;
  }) {
    this.projectStore = deps.projectStore;
    this.prepRunner = deps.prepRunner;
    this.chatFolderPath = deps.chatFolderPath;
    this.presentLessonTurn = deps.presentLessonTurn;
    this.emitProgressCallback = deps.emitProgress;
  }

  /** Plays a prepared lesson from its first unit (replacing any lesson this chat was playing). */
  startLesson(sessionId: string, projectId: string, lessonId: string): Promise<LessonProgress> {
    return this.runInChat(sessionId, async () => {
      const chatProjectId = this.projectStore.projectIdForChatFolder(await this.chatFolderPath(sessionId));
      if (chatProjectId !== projectId) {
        throw new Error(chatProjectId === null ? "This chat isn't in a subject; a lesson plays in a chat of its subject" : "This chat is in a different subject from the lesson");
      }
      const lesson = await this.loadPlayableLesson(projectId, lessonId);
      const now = new Date().toISOString();
      const progress: LessonProgress = {
        formatVersion: 1,
        projectId,
        lessonId,
        lessonFolderName: lesson.folderName,
        lessonTitle: lesson.title,
        unitCount: lesson.units.length,
        currentUnitIndex: 0,
        currentQuestionIndex: 0,
        attemptsOnCurrentQuestion: 0,
        state: "presenting",
        heardCharacterCount: 0,
        completedUnitIds: [],
        startedAt: now,
        updatedAt: now,
      };
      this.presentedTurnBySessionId.delete(sessionId);
      console.error(`[lesson] ${sessionId.slice(0, 8)} starts "${lesson.title}" (${lesson.units.length} units)`);
      return this.presentCurrentUnit(sessionId, progress, lesson);
    });
  }

  control(sessionId: string, action: "play" | "pause" | "next" | "previous" | "jump" | "stop", unitIndex?: number): Promise<LessonProgress | null> {
    return this.runInChat(sessionId, async () => {
      const progress = await this.readProgress(sessionId);
      if (!progress) {
        if (action === "stop" || action === "pause") return null;
        throw new Error("No lesson is playing in this chat");
      }
      switch (action) {
        case "stop":
          this.presentedTurnBySessionId.delete(sessionId);
          await fs.rm(await this.progressFilePath(sessionId), { force: true });
          this.emitProgress(sessionId, null);
          console.error(`[lesson] ${sessionId.slice(0, 8)} stopped "${progress.lessonTitle}"`);
          return null;
        case "pause":
          // What was heard comes with turnInterrupted when the app cuts the turn off.
          if (progress.state !== "presenting" && progress.state !== "waiting_for_answer") return progress;
          return this.saveProgress(sessionId, { ...progress, state: "paused" });
        case "play": {
          if (progress.state === "presenting") return progress;
          const lesson = await this.loadPlayableLesson(progress.projectId, progress.lessonId);
          if (progress.state === "finished") {
            // From the top again.
            return this.presentCurrentUnit(sessionId, { ...progress, currentUnitIndex: 0, currentQuestionIndex: 0, attemptsOnCurrentQuestion: 0, heardCharacterCount: 0, completedUnitIds: [] }, lesson);
          }
          // Paused: carry on where they stopped. Waiting for an answer: ask the question again.
          return this.presentCurrentUnit(sessionId, progress, lesson);
        }
        case "next":
        case "previous":
        case "jump": {
          const lesson = await this.loadPlayableLesson(progress.projectId, progress.lessonId);
          const targetUnitIndex =
            action === "next" ? progress.currentUnitIndex + 1 : action === "previous" ? Math.max(0, progress.currentUnitIndex - 1) : unitIndex;
          if (action === "jump" && (targetUnitIndex === undefined || !Number.isInteger(targetUnitIndex) || targetUnitIndex < 0 || targetUnitIndex >= lesson.units.length)) {
            throw new Error(`The lesson has units 1 to ${lesson.units.length}; there's no unit index ${String(unitIndex)}`);
          }
          // Playing (or asking) keeps playing at the new unit; paused stays paused there.
          const keepsPlaying = progress.state === "presenting" || progress.state === "waiting_for_answer" || progress.state === "finished";
          return this.moveToUnit(sessionId, progress, lesson, targetUnitIndex!, keepsPlaying);
        }
      }
    });
  }

  /** The app finished playing a lesson turn's audio (or showing it, without a voice). */
  turnPresented(sessionId: string, turnId: string): Promise<void> {
    return this.runInChat(sessionId, async () => {
      const presentedTurn = this.presentedTurnBySessionId.get(sessionId);
      if (!presentedTurn) return;
      if (presentedTurn.turnId === null) {
        presentedTurn.earlyReports.push({ turnId, kind: "presented" });
        return;
      }
      if (presentedTurn.turnId !== turnId) return; // an older turn, already moved on from
      await this.handleTurnPresented(sessionId, presentedTurn);
    });
  }

  /** A lesson turn was cut off (push-to-talk): paused at what was heard. */
  turnInterrupted(sessionId: string, turnId: string, heardCharacterCount: number): Promise<void> {
    return this.runInChat(sessionId, async () => {
      const presentedTurn = this.presentedTurnBySessionId.get(sessionId);
      if (!presentedTurn) return;
      if (presentedTurn.turnId === null) {
        presentedTurn.earlyReports.push({ turnId, kind: "interrupted", heardCharacterCount });
        return;
      }
      if (presentedTurn.turnId !== turnId) return;
      await this.handleTurnInterrupted(sessionId, presentedTurn, heardCharacterCount);
    });
  }

  getProgress(sessionId: string): Promise<LessonProgress | null> {
    return this.runInChat(sessionId, () => this.readProgress(sessionId));
  }

  /** The note every user message in a lesson chat carries (null when no lesson is playing there). */
  describeLessonForClaude(sessionId: string): Promise<string | null> {
    return this.runInChat(sessionId, async () => {
      const progress = await this.readProgress(sessionId);
      if (!progress) return null;
      const { lesson } = await this.prepRunner.getLesson(progress.projectId, progress.lessonId);
      if (!lesson || lesson.units.length === 0) return null;
      const conceptSheet = await this.prepRunner.readConceptSheet(progress.projectId, progress.lessonId);
      return composeLessonNote(progress, lesson, conceptSheet);
    });
  }

  /** After a Claude turn in a lesson chat ends: apply its [[lesson:…]] markers. */
  applyLessonMarkers(sessionId: string, markers: LessonMarker[]): Promise<void> {
    return this.runInChat(sessionId, async () => {
      if (markers.length === 0) return;
      const progress = await this.readProgress(sessionId);
      if (!progress || progress.state === "finished") {
        console.error(`[lesson] ${sessionId.slice(0, 8)}: ignored ${markers.map((marker) => marker.action).join(", ")} (no lesson playing)`);
        return;
      }
      const lesson = await this.loadPlayableLesson(progress.projectId, progress.lessonId);
      const unit = lesson.units[progress.currentUnitIndex];
      if (!unit) return;

      // What they got wrong is kept whatever happens next.
      const struggleMarkers = markers.filter((marker): marker is Extract<LessonMarker, { action: "struggle" }> => marker.action === "struggle");
      for (const struggleMarker of struggleMarkers) {
        await this.recordLearnerNote(progress, unit, struggleMarker.concept, struggleMarker.note);
      }

      // Then the last word on where to go (Claude might write two; the later one is what it settled on).
      const movement = [...markers].reverse().find((marker): marker is Exclude<LessonMarker, { action: "struggle" }> => marker.action !== "struggle");
      if (!movement) return;
      console.error(`[lesson] ${sessionId.slice(0, 8)}: ${movement.action} at unit ${progress.currentUnitIndex + 1} (${unit.title})`);
      switch (movement.action) {
        case "passed": {
          if (unit.type !== "check") return void console.error(`[lesson] ignored passed: unit ${progress.currentUnitIndex + 1} isn't a check`);
          if (progress.currentQuestionIndex + 1 < unit.questions.length) {
            const nextQuestionProgress = { ...progress, currentQuestionIndex: progress.currentQuestionIndex + 1, attemptsOnCurrentQuestion: 0, heardCharacterCount: 0 };
            await this.presentCurrentUnit(sessionId, nextQuestionProgress, lesson);
            return;
          }
          await this.moveToUnit(sessionId, withUnitCompleted(progress, unit), lesson, progress.currentUnitIndex + 1, true);
          return;
        }
        case "retry": {
          if (unit.type !== "check") return void console.error(`[lesson] ignored retry: unit ${progress.currentUnitIndex + 1} isn't a check`);
          if (struggleMarkers.length === 0) {
            // A wrong answer is a struggle even when Claude didn't name it.
            const question = unit.questions[Math.min(progress.currentQuestionIndex, unit.questions.length - 1)];
            await this.recordLearnerNote(progress, unit, unit.title.replace(/^check:\s*/i, ""), `Answered "${question.question}" wrong (attempt ${progress.attemptsOnCurrentQuestion + 1}).`);
          }
          // Claude re-explains and asks again in its own reply; the lesson waits for the next answer.
          await this.saveProgress(sessionId, { ...progress, attemptsOnCurrentQuestion: progress.attemptsOnCurrentQuestion + 1, state: "waiting_for_answer" });
          return;
        }
        case "resume":
          if (progress.state === "presenting" && this.presentedTurnBySessionId.get(sessionId)?.outcome === "playing") return;
          await this.presentCurrentUnit(sessionId, progress, lesson);
          return;
        case "skip":
          await this.moveToUnit(sessionId, progress, lesson, progress.currentUnitIndex + 1, true);
          return;
      }
    });
  }

  // MARK: Playing

  /**
   * Presents the unit `progress` points at, from what was heard of it (or
   * the current question, in a check), and saves the progress as presenting.
   * Units with nothing left to say count as heard.
   */
  private async presentCurrentUnit(sessionId: string, progress: LessonProgress, lesson: Lesson): Promise<LessonProgress> {
    let currentProgress: LessonProgress = { ...progress, unitCount: lesson.units.length, lessonTitle: lesson.title };
    // Video scenes are Phase 7: passed over until the player can show them.
    while (lesson.units[currentProgress.currentUnitIndex]?.type === "video") {
      console.error(`[lesson] skipped unit ${currentProgress.currentUnitIndex + 1}: video scenes come in Phase 7`);
      currentProgress = { ...currentProgress, currentUnitIndex: currentProgress.currentUnitIndex + 1, currentQuestionIndex: 0, attemptsOnCurrentQuestion: 0, heardCharacterCount: 0 };
    }
    const unit = lesson.units[currentProgress.currentUnitIndex];
    if (!unit) return this.finishLesson(sessionId, currentProgress, lesson);

    const lessonTurnText = await this.composeLessonTurnText(sessionId, unit, currentProgress);
    if (!lessonTurnText) {
      // Everything was heard before the cut: the unit is done.
      return this.completePresentedUnit(sessionId, { ...currentProgress, state: "presenting" }, lesson, unit);
    }
    const presentedTurn: PresentedLessonTurn = {
      turnId: null,
      lessonId: lesson.lessonId,
      unitIndex: currentProgress.currentUnitIndex,
      unitType: unit.type,
      questionIndex: currentProgress.currentQuestionIndex,
      spokenStartOffset: lessonTurnText.spokenStartOffset,
      outcome: "playing",
      heardCharacterCount: lessonTurnText.spokenStartOffset,
      earlyReports: [],
    };
    this.presentedTurnBySessionId.set(sessionId, presentedTurn);
    const savedProgress = await this.saveProgress(sessionId, { ...currentProgress, state: "presenting" });

    // Not awaited here (see the top of the file); the turn ID comes back into the chat's queue.
    this.presentLessonTurn({ sessionId, unitId: unit.unitId, text: lessonTurnText.text })
      .then(
        (turnId) => this.runInChat(sessionId, () => this.bindTurnId(sessionId, presentedTurn, turnId)),
        (error) => this.runInChat(sessionId, () => this.handlePresentationFailure(sessionId, presentedTurn, error)),
      )
      .catch((error) => console.error(`[lesson] ${sessionId.slice(0, 8)}: ${String(error)}`));
    return savedProgress;
  }

  private async bindTurnId(sessionId: string, presentedTurn: PresentedLessonTurn, turnId: string): Promise<void> {
    if (this.presentedTurnBySessionId.get(sessionId) !== presentedTurn) return; // superseded while it started
    presentedTurn.turnId = turnId;
    for (const earlyReport of presentedTurn.earlyReports.splice(0)) {
      if (earlyReport.turnId !== turnId) continue;
      if (earlyReport.kind === "presented") await this.handleTurnPresented(sessionId, presentedTurn);
      else await this.handleTurnInterrupted(sessionId, presentedTurn, earlyReport.heardCharacterCount);
    }
  }

  private async handlePresentationFailure(sessionId: string, presentedTurn: PresentedLessonTurn, error: unknown): Promise<void> {
    console.error(`[lesson] ${sessionId.slice(0, 8)}: couldn't present unit ${presentedTurn.unitIndex + 1}: ${String(error)}`);
    if (this.presentedTurnBySessionId.get(sessionId) !== presentedTurn) return;
    this.presentedTurnBySessionId.delete(sessionId);
    const progress = await this.readProgress(sessionId);
    if (progress?.state === "presenting" && progress.lessonId === presentedTurn.lessonId) await this.saveProgress(sessionId, { ...progress, state: "paused" });
  }

  private async handleTurnPresented(sessionId: string, presentedTurn: PresentedLessonTurn): Promise<void> {
    if (presentedTurn.outcome !== "playing") return;
    presentedTurn.outcome = "presented";
    const progress = await this.readProgress(sessionId);
    if (!this.progressIsStillAt(progress, presentedTurn)) return;
    const lesson = await this.loadPlayableLesson(progress.projectId, progress.lessonId);
    const unit = lesson.units[progress.currentUnitIndex];
    if (!unit) return;
    if (unit.type === "check") {
      // They've heard the question.
      await this.saveProgress(sessionId, { ...progress, state: "waiting_for_answer", heardCharacterCount: 0 });
      return;
    }
    await this.completePresentedUnit(sessionId, progress, lesson, unit);
  }

  private async handleTurnInterrupted(sessionId: string, presentedTurn: PresentedLessonTurn, heardCharacterCountOfTurn: number): Promise<void> {
    if (presentedTurn.outcome === "presented") return; // it had finished playing before the cut
    // A check's question is asked again in full; narration carries on from what was heard.
    const heardCharacterCount = presentedTurn.unitType === "check" ? 0 : presentedTurn.spokenStartOffset + Math.max(0, Math.floor(heardCharacterCountOfTurn));
    const isSecondReport = presentedTurn.outcome === "interrupted";
    presentedTurn.outcome = "interrupted";
    presentedTurn.heardCharacterCount = Math.max(presentedTurn.heardCharacterCount, heardCharacterCount);
    const progress = await this.readProgress(sessionId);
    if (!this.progressIsStillAt(progress, presentedTurn)) return;
    if (isSecondReport && progress.state !== "paused") return; // resumed since: the newer turn counts
    await this.saveProgress(sessionId, { ...progress, state: "paused", heardCharacterCount: presentedTurn.heardCharacterCount });
  }

  /** A concept or walkthrough was heard to the end: on to the next unit (a walkthrough waits while they do the steps). */
  private async completePresentedUnit(sessionId: string, progress: LessonProgress, lesson: Lesson, unit: LessonUnit): Promise<LessonProgress> {
    const keepsPlaying = progress.state === "presenting" && unit.type !== "walkthrough";
    return this.moveToUnit(sessionId, withUnitCompleted(progress, unit), lesson, progress.currentUnitIndex + 1, keepsPlaying);
  }

  private async moveToUnit(sessionId: string, progress: LessonProgress, lesson: Lesson, targetUnitIndex: number, keepsPlaying: boolean): Promise<LessonProgress> {
    // The turn playing now (if any) no longer counts: its late reports are ignored.
    this.presentedTurnBySessionId.delete(sessionId);
    if (targetUnitIndex >= lesson.units.length) return this.finishLesson(sessionId, progress, lesson);
    const movedProgress: LessonProgress = {
      ...progress,
      currentUnitIndex: targetUnitIndex,
      currentQuestionIndex: 0,
      attemptsOnCurrentQuestion: 0,
      heardCharacterCount: 0,
      state: keepsPlaying ? "presenting" : "paused",
    };
    return keepsPlaying ? this.presentCurrentUnit(sessionId, movedProgress, lesson) : this.saveProgress(sessionId, movedProgress);
  }

  private finishLesson(sessionId: string, progress: LessonProgress, lesson: Lesson): Promise<LessonProgress> {
    this.presentedTurnBySessionId.delete(sessionId);
    console.error(`[lesson] ${sessionId.slice(0, 8)} finished "${lesson.title}"`);
    return this.saveProgress(sessionId, {
      ...progress,
      unitCount: lesson.units.length,
      currentUnitIndex: Math.max(0, lesson.units.length - 1),
      currentQuestionIndex: 0,
      attemptsOnCurrentQuestion: 0,
      heardCharacterCount: 0,
      state: "finished",
    });
  }

  private progressIsStillAt(progress: LessonProgress | null, presentedTurn: PresentedLessonTurn): progress is LessonProgress {
    return (
      progress !== null &&
      progress.state !== "finished" &&
      progress.lessonId === presentedTurn.lessonId &&
      progress.currentUnitIndex === presentedTurn.unitIndex &&
      progress.currentQuestionIndex === presentedTurn.questionIndex
    );
  }

  // MARK: What a lesson turn says

  /** The unit's text from where they are, with what the canvas or guide needs first; null when nothing is left to say. */
  private async composeLessonTurnText(sessionId: string, unit: LessonUnit, progress: LessonProgress): Promise<{ text: string; spokenStartOffset: number } | null> {
    switch (unit.type) {
      case "check": {
        const question = unit.questions[Math.min(progress.currentQuestionIndex, unit.questions.length - 1)];
        return question ? { text: question.question, spokenStartOffset: 0 } : null;
      }
      case "concept":
        return this.composeConceptTurnText(sessionId, unit.narration, progress.heardCharacterCount);
      case "walkthrough":
        return this.composeWalkthroughTurnText(sessionId, unit, progress.heardCharacterCount);
      case "video":
        return null;
    }
  }

  /**
   * A concept unit's narration from the first sentence they didn't hear.
   * The board it draws on is the one this unit opened, if the chat still has
   * it: from the top, it's reopened and cleared so the drawing builds again
   * in step with the voice; partway, it's reopened (if it isn't open) and
   * the rest draws on. Without it, the board is opened again and what they
   * had already seen is drawn at once.
   */
  private async composeConceptTurnText(sessionId: string, narration: string, heardCharacterCount: number): Promise<{ text: string; spokenStartOffset: number } | null> {
    const segments = mapNarrationSegments(narration);
    const resumeSegmentIndex = findResumeSegmentIndex(segments, heardCharacterCount);
    if (resumeSegmentIndex === null) return null;
    const resumeSegment = segments[resumeSegmentIndex];
    const { markers } = scanNarrationMarkers(narration);
    const boardOpener = markers[0]?.name === "canvas" ? markers[0] : null;
    const boardMarker = boardOpener ? parseCanvasMarker(boardOpener.raw) : null;
    if (!boardOpener || !boardMarker || boardMarker.action !== "new") {
      return { text: narration.slice(resumeSegment.rawStart), spokenStartOffset: resumeSegment.spokenStart };
    }
    const lessonCanvas = await findChatCanvasByTitle(await this.chatFolderPath(sessionId), boardMarker.title);

    if (resumeSegment.rawStart === 0) {
      if (!lessonCanvas) return { text: narration, spokenStartOffset: 0 };
      const layoutMarker = boardMarker.layout ? `[[canvas:layout ${boardMarker.layout}${boardMarker.direction ? ` ${boardMarker.direction}` : ""}]]` : "";
      // Without the opener, and without the space it leaves ("purpose. [[canvas:…]] The" → "purpose. The").
      const textBeforeOpener = narration.slice(0, boardOpener.start);
      const textAfterOpener = narration.slice(boardOpener.end);
      const narrationWithoutOpener = textBeforeOpener + (/\s$/.test(textBeforeOpener) || textBeforeOpener.length === 0 ? textAfterOpener.replace(/^[ \t]+/, "") : textAfterOpener);
      return { text: `[[canvas:open ${lessonCanvas.number}]][[canvas:clear]]${layoutMarker}${narrationWithoutOpener}`, spokenStartOffset: 0 };
    }
    const remainingNarration = narration.slice(resumeSegment.rawStart);
    if (lessonCanvas?.isActive) return { text: remainingNarration, spokenStartOffset: resumeSegment.spokenStart };
    if (lessonCanvas) return { text: `[[canvas:open ${lessonCanvas.number}]]${remainingNarration}`, spokenStartOffset: resumeSegment.spokenStart };
    const drawMarkersAlreadyHeard = markers
      .filter((marker) => marker.name === "draw" && marker.start < resumeSegment.rawStart)
      .map((marker) => marker.raw)
      .join("");
    return { text: `${boardOpener.raw}${drawMarkersAlreadyHeard}${remainingNarration}`, spokenStartOffset: resumeSegment.spokenStart };
  }

  /** The guide's markers (unless the chat still shows this unit's guide), then the narration from where they are. */
  private async composeWalkthroughTurnText(sessionId: string, unit: WalkthroughUnit, heardCharacterCount: number): Promise<{ text: string; spokenStartOffset: number } | null> {
    const segments = mapNarrationSegments(unit.narration);
    const resumeSegmentIndex = findResumeSegmentIndex(segments, heardCharacterCount);
    if (resumeSegmentIndex === null) return null;
    const resumeSegment = segments[resumeSegmentIndex];
    const guideTitle = markerSafeText(unit.title).slice(0, 80);
    const guideMarkers = [
      `[[guide:new|${guideTitle}]]`,
      ...unit.steps.map((step) => `[[step:add|${markerSafeText(step.text)}${step.target ? `|target=${markerSafeText(step.target)}` : ""}]]`),
    ].join("");
    const guideIsShowing = resumeSegment.rawStart > 0 && (await readCurrentGuideTitle(await this.chatFolderPath(sessionId))) === guideTitle;
    return { text: `${guideIsShowing ? "" : guideMarkers}${unit.narration.slice(resumeSegment.rawStart)}`, spokenStartOffset: resumeSegment.spokenStart };
  }

  // MARK: Learner notes

  private async recordLearnerNote(progress: LessonProgress, unit: LessonUnit, concept: string, note: string): Promise<void> {
    try {
      await this.projectStore.addLearnerNote(progress.projectId, { at: new Date().toISOString(), lessonId: progress.lessonId, unitTitle: unit.title, concept, note });
      console.error(`[lesson] noted a struggle with "${concept}" in ${progress.projectId.slice(0, 8)}`);
    } catch (error) {
      console.error(`[lesson] couldn't record a struggle with "${concept}": ${String(error)}`);
    }
  }

  // MARK: Files

  /** A prepared lesson that can play (its shape is right; Opus-level style checks are only logged). */
  private async loadPlayableLesson(projectId: string, lessonId: string): Promise<Lesson> {
    const { lesson } = await this.prepRunner.getLesson(projectId, lessonId);
    if (!lesson) throw new Error("That lesson doesn't exist in this subject");
    if (!lesson.preparedAt) throw new Error("That lesson isn't ready yet");
    const shapeCheck = lessonSchema.safeParse(lesson);
    if (!shapeCheck.success) throw new Error(`The lesson's lesson.json has problems: ${shapeCheck.error.issues.slice(0, 3).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
    if (lesson.units.length === 0) throw new Error("That lesson has no units");
    const problems = validateLesson(lesson);
    if (problems.length > 0) console.error(`[lesson] "${lesson.title}" plays with ${problems.length} problem(s): ${problems.slice(0, 3).join(" | ")}`);
    return lesson;
  }

  private async progressFilePath(sessionId: string): Promise<string> {
    return path.join(await this.chatFolderPath(sessionId), lessonProgressFileName);
  }

  private async readProgress(sessionId: string): Promise<LessonProgress | null> {
    let progress: LessonProgress;
    try {
      progress = JSON.parse(await fs.readFile(await this.progressFilePath(sessionId), "utf8")) as LessonProgress;
    } catch (error) {
      if (!isFileNotFoundError(error)) console.error(`[lesson] couldn't read ${sessionId.slice(0, 8)}'s lesson progress: ${String(error)}`);
      return null;
    }
    if (progress?.formatVersion !== 1 || typeof progress.lessonId !== "string") return null;
    // "presenting" with no lesson turn in this process: the bridge restarted mid-turn. It's paused there.
    if (progress.state === "presenting" && !this.presentedTurnBySessionId.has(sessionId)) progress.state = "paused";
    return progress;
  }

  private async saveProgress(sessionId: string, progress: LessonProgress): Promise<LessonProgress> {
    const savedProgress: LessonProgress = { ...progress, completedUnitIds: [...progress.completedUnitIds], updatedAt: new Date().toISOString() };
    await writeJsonFileAtomically(await this.progressFilePath(sessionId), savedProgress);
    this.emitProgress(sessionId, savedProgress);
    return savedProgress;
  }

  private emitProgress(sessionId: string, progress: LessonProgress | null): void {
    try {
      this.emitProgressCallback(sessionId, progress ? { ...progress, completedUnitIds: [...progress.completedUnitIds] } : null);
    } catch (error) {
      console.error(`[lesson] lesson_progress failed: ${String(error)}`);
    }
  }

  /** Runs one player operation for a chat after the ones before it (a failed one doesn't block the next). */
  private runInChat<Result>(sessionId: string, operation: () => Promise<Result>): Promise<Result> {
    const previousOperation = this.pendingOperationBySessionId.get(sessionId) ?? Promise.resolve();
    const thisOperation = previousOperation.catch(() => {}).then(operation);
    this.pendingOperationBySessionId.set(sessionId, thisOperation);
    thisOperation
      .catch(() => {})
      .finally(() => {
        if (this.pendingOperationBySessionId.get(sessionId) === thisOperation) this.pendingOperationBySessionId.delete(sessionId);
      });
    return thisOperation;
  }
}

// MARK: The note for Claude

function withUnitCompleted(progress: LessonProgress, unit: LessonUnit): LessonProgress {
  return progress.completedUnitIds.includes(unit.unitId) ? progress : { ...progress, completedUnitIds: [...progress.completedUnitIds, unit.unitId] };
}

/** What Claude is told about the lesson with each of the user's messages (see describeLessonForClaude). */
export function composeLessonNote(progress: LessonProgress, lesson: Lesson, conceptSheet: string | null): string {
  const unitIndex = Math.min(progress.currentUnitIndex, lesson.units.length - 1);
  const unit = lesson.units[unitIndex];
  const previousUnit = unitIndex > 0 ? lesson.units[unitIndex - 1] : null;
  const isFinished = progress.state === "finished";

  const unitLines = lesson.units.map((lessonUnit, index) => {
    const mark = progress.completedUnitIds.includes(lessonUnit.unitId) ? "✓" : index === unitIndex && !isFinished ? "▶" : " ";
    return `${mark} ${index + 1}. ${lessonUnit.title} (${describeUnitType(lessonUnit)})`;
  });

  const sections: string[] = [
    `(A lesson is playing in this chat. Metadata from the app, not something the user said. Never mention this note, the lesson markers, or IDs like u3 or q1; to the user it's "the lesson", "this part", "the next bit".)`,
    `Lesson: "${lesson.title}", prepared from their materials. ${lesson.summary}`.trim(),
    `Units:\n${unitLines.join("\n")}`,
  ];

  if (isFinished) {
    sections.push("Where they are: they finished the lesson. Answer questions about it from the lesson, the concept sheet and their materials. No lesson markers now.");
  } else {
    sections.push(`Where they are: ${describeWhereTheyAre(progress, unit, previousUnit, unitIndex, lesson.units.length)}`);
    const heardText = describeHeardText(unit, progress);
    if (heardText) sections.push(heardText);
    if (unit.type === "check") sections.push(describeCurrentQuestion(unit, progress));
    if (unit.sources.length > 0) {
      sections.push(
        `This unit's sources: ${unit.sources.map((source) => `${source.title}, ${source.pageLabel} (${source.materialId}, page ${source.pageNumber})`).join("; ")}.`,
      );
    }
  }

  if (conceptSheet?.trim()) {
    const sheet = conceptSheet.trim();
    sections.push(
      `The concept sheet (your prepared notes on this topic${sheet.length > conceptSheetCharactersInNote ? "; the start of it" : ""}):\n${sheet.length > conceptSheetCharactersInNote ? `${sheet.slice(0, conceptSheetCharactersInNote).trimEnd()}\n…` : sheet}`,
    );
  }

  sections.push(describeHowToHandleThisMessage(progress, unit, previousUnit));
  return sections.join("\n\n");
}

function describeUnitType(unit: LessonUnit): string {
  switch (unit.type) {
    case "concept":
      return "explained with a drawing";
    case "walkthrough":
      return `steps in ${unit.appName}`;
    case "check":
      return `check, ${unit.questions.length} question${unit.questions.length === 1 ? "" : "s"}`;
    case "video":
      return "video";
  }
}

function describeWhereTheyAre(progress: LessonProgress, unit: LessonUnit, previousUnit: LessonUnit | null, unitIndex: number, unitCount: number): string {
  const position = `unit ${unitIndex + 1} of ${unitCount}, "${unit.title}"`;
  const walkthroughInProgress = walkthroughTheyAreDoing(progress, previousUnit);
  if (walkthroughInProgress) {
    return `${position} is next. Before it, they're doing the steps of "${walkthroughInProgress.title}" in ${walkthroughInProgress.appName}; the checklist is on their screen.`;
  }
  if (unit.type === "check") {
    const questionPosition = `question ${progress.currentQuestionIndex + 1} of ${unit.questions.length}`;
    if (progress.state === "waiting_for_answer") return `${position}. You (the lesson) just asked them ${questionPosition} and are waiting for their answer.`;
    return `${position}, ${questionPosition}, paused (they may not have heard the whole question).`;
  }
  if (progress.heardCharacterCount > 0 || progress.state === "presenting") return `${position}, stopped partway (their message cut it off, or they paused it).`;
  return `${position}, paused before it starts.`;
}

/**
 * The walkthrough they're doing now, if the lesson is waiting for it: it was
 * just heard to the end, and the next unit hasn't started.
 */
function walkthroughTheyAreDoing(progress: LessonProgress, previousUnit: LessonUnit | null): WalkthroughUnit | null {
  const isWaitingAtUnitStart =
    progress.state === "paused" && progress.heardCharacterCount === 0 && progress.currentQuestionIndex === 0 && progress.attemptsOnCurrentQuestion === 0;
  return isWaitingAtUnitStart && previousUnit?.type === "walkthrough" && progress.completedUnitIds.includes(previousUnit.unitId) ? previousUnit : null;
}

function describeHeardText(unit: LessonUnit, progress: LessonProgress): string | null {
  if ((unit.type !== "concept" && unit.type !== "walkthrough") || progress.heardCharacterCount <= 0) return null;
  const heardText = spokenTextOf(unit.narration).slice(0, progress.heardCharacterCount).replace(/\s+/g, " ").trim();
  if (!heardText) return null;
  const shownText = heardText.length > heardTextCharactersInNote ? `…${heardText.slice(-heardTextCharactersInNote)}` : heardText;
  return `What they heard of this unit before it stopped (the lesson's own words, said in your voice): "${shownText}"`;
}

function describeCurrentQuestion(unit: CheckUnit, progress: LessonProgress): string {
  const question = unit.questions[Math.min(progress.currentQuestionIndex, unit.questions.length - 1)];
  const list = (items: string[]) => (items.length > 0 ? items.map((item) => `  - ${item}`).join("\n") : "  (none)");
  return [
    `The question: "${question.question}"`,
    `Ideal answer: ${question.idealAnswer}`,
    `Rubric (a right answer has every point, in any words):\n${list(question.rubric)}`,
    `Hints, gentle to strong:\n${list(question.hints)}`,
    `Common mistakes:\n${list(question.commonMistakes)}`,
    `Another angle, for re-explaining when they get it wrong: ${question.otherAngle}`,
    `Wrong answers to this question so far: ${progress.attemptsOnCurrentQuestion}.`,
  ].join("\n");
}

function describeHowToHandleThisMessage(progress: LessonProgress, unit: LessonUnit, previousUnit: LessonUnit | null): string {
  const lines = [
    "How to handle their message:",
    // The concept sheet below already holds most answers, so without this Claude
    // answered from it alone, and the user never heard where it's in their books.
    "- A question about the subject is answered from their materials, as in any chat of this project: read this unit's sources (listed above) or search, answer from those pages, and name the source in words (voice) or cite it (typed). The lesson's narration and the concept sheet are your own preparation: use them to explain, but they don't replace reading the pages, and they're never a source to cite. If they spoke, answer by voice, short.",
  ];
  if (progress.state === "finished") return lines.join("\n");

  const markersLine =
    "- Lesson markers go anywhere in your reply and are removed before anything is shown or spoken. [[lesson:resume]] carries the lesson on right after your reply; [[lesson:skip]] skips to the next unit. In a check: [[lesson:passed]], [[lesson:retry]], [[lesson:struggle|CONCEPT|WHAT THEY GOT WRONG]].";

  if (unit.type === "check" && progress.state === "waiting_for_answer") {
    lines.push(
      "- Their message is most likely their answer to the question. Judge it against the rubric: right means every rubric point is there, in their own words. Wording doesn't matter; understanding does. Partly right isn't right yet.",
      "- Right: tell them so in a few words (what they nailed), then write [[lesson:passed]]. Don't ask another question or move on yourself; the lesson carries on after your reply.",
      "- Wrong or incomplete: write [[lesson:struggle|CONCEPT|WHAT THEY GOT WRONG]] (the concept in a few words, then what they got wrong) and [[lesson:retry]]. Say briefly what's off, then re-explain from a different angle than anything they've heard: start from the other angle above, and if this isn't their first wrong answer, try yet another (a smaller example, a picture, the next hint). Draw if it helps. Then ask the question again in your own words. Don't give the answer away.",
      "- They ask for a hint: give the next hint and ask again (no marker). A side question: answer it, then ask the question again. They want to skip it: [[lesson:skip]]. They give up and ask for the answer: explain it simply, write [[lesson:struggle|…]] and [[lesson:retry]], and ask them to say it back in their own words.",
    );
  } else if (walkthroughTheyAreDoing(progress, previousUnit)) {
    lines.push(
      `- They're working through the steps in ${walkthroughTheyAreDoing(progress, previousUnit)!.appName}. Help with whatever step they ask about (fix the guide in place if a step was wrong or missing).`,
      `- When they say they're done, or to carry on, write [[lesson:resume]]: "${unit.title}" starts after your reply. Keep your reply to a short line then.`,
    );
  } else if (unit.type === "check") {
    lines.push(`- The lesson is paused at a check. When they want to carry on, write [[lesson:resume]]: the question is asked again after your reply.`);
  } else if (progress.heardCharacterCount > 0 || progress.state === "presenting") {
    lines.push(
      `- They cut "${unit.title}" off partway. Answer their question first (drawing more if it helps), then end with a quick offer to carry on with it (the one closing offer you make).`,
      "- When they say yes or to carry on, write [[lesson:resume]] and keep the reply to a few words: the lesson picks up from the sentence where they stopped, in your voice.",
    );
  } else {
    lines.push(`- The lesson is paused before "${unit.title}". When they want to carry on, write [[lesson:resume]] and keep the reply to a few words.`);
  }
  if (!(unit.type === "check" && progress.state === "waiting_for_answer")) lines.push("- If they ask to skip this part, write [[lesson:skip]].");
  lines.push(markersLine);
  return lines.join("\n");
}

// MARK: The chat's canvas and guide

/**
 * The newest canvas Claude made in this chat with this title, and whether
 * it's the open one. Read from the chat's canvases/.canvas-index.json
 * (canvasStore.ts writes it; the player only reads number, title, createdBy
 * and activeCanvasNumber). Unreadable: none.
 */
async function findChatCanvasByTitle(chatFolderPath: string, title: string): Promise<{ number: number; isActive: boolean } | null> {
  try {
    const canvasIndex = JSON.parse(await fs.readFile(path.join(chatFolderPath, "canvases", ".canvas-index.json"), "utf8")) as {
      activeCanvasNumber?: number | null;
      canvases?: Array<{ number?: number; title?: string; createdBy?: string }>;
    };
    const matchingCanvases = (canvasIndex.canvases ?? []).filter(
      (canvas) => typeof canvas.number === "number" && canvas.title === title && canvas.createdBy !== "user",
    );
    const newestCanvas = matchingCanvases.sort((first, second) => second.number! - first.number!)[0];
    return newestCanvas ? { number: newestCanvas.number!, isActive: canvasIndex.activeCanvasNumber === newestCanvas.number } : null;
  } catch {
    return null;
  }
}

/** The title of the chat's current Quick Step Guide (guide.json, guideStore.ts), or null. */
async function readCurrentGuideTitle(chatFolderPath: string): Promise<string | null> {
  try {
    const guideFile = JSON.parse(await fs.readFile(path.join(chatFolderPath, "guide.json"), "utf8")) as { current?: { title?: string } | null };
    return guideFile.current?.title ?? null;
  } catch {
    return null;
  }
}

/** Text that goes inside a marker: no "[[", "]]", "|" or line breaks (they'd end or split it). */
function markerSafeText(text: string): string {
  return text.replace(/\[\[|\]\]|\|/g, " ").replace(/\s+/g, " ").trim();
}
