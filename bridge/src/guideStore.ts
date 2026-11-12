// Each chat's Quick Step Guide: a living to-do list of steps to perform,
// saved as guide.json in the chat's folder.
//
//   { "version": 1,
//     "current":  { id, title, createdAt, updatedAt, nextStepNumber, steps: [ { id, text, target, done, changedBy, changedAt } ] },
//     "replaced": [ { …an earlier guide…, replacedAt, replacedBecause } ] }
//
// The bridge is the only writer: Claude changes the guide through reply
// markers, the user through guide commands, and every change emits
// guide_updated. Changes to one chat's guide run one at a time, in order.
//
// A guide is never deleted: replacing it (a new task), switching chats, or
// closing it moves it to `replaced`, where restore_previous_guide finds it.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "./chatStore.js";
import type { GuideMarker } from "./guideMarkers.js";
import type { GuideStep, QuickStepGuide, ReplacedQuickStepGuide } from "./protocol.js";

const guideFileName = "guide.json";

type GuideFile = {
  version: 1;
  current: QuickStepGuide | null;
  replaced: ReplacedQuickStepGuide[];
};

export type GuideChange = {
  guide: QuickStepGuide | null;
  /** Steps whose text or target changed (for the highlight). */
  changedStepIds: string[];
};

export class GuideStore {
  private readonly pendingChangeBySessionId = new Map<string, Promise<unknown>>();

  constructor(private readonly resolveChatFolderPath: (sessionId: string) => Promise<string>) {}

  async getGuide(sessionId: string): Promise<QuickStepGuide | null> {
    // Wait for changes in flight, but a failed one (a tick on a step Claude
    // just removed) is that command's error, not this read's: every send
    // reads the guide, so it must never inherit someone else's failure.
    await this.pendingChangeBySessionId.get(sessionId)?.catch(() => {});
    return (await this.readGuideFile(sessionId)).current;
  }

  /** Applies one of Claude's markers. Returns null when the marker didn't apply (logged). */
  applyClaudeMarker(sessionId: string, marker: GuideMarker): Promise<GuideChange | null> {
    return this.change(sessionId, (guideFile) => {
      const now = new Date().toISOString();
      if (marker.action === "new") {
        retireCurrent(guideFile, "new_task", now);
        guideFile.current = makeEmptyGuide(marker.title, now);
        return { changedStepIds: [] };
      }
      // A step before any guide:new: start an untitled list rather than lose it.
      guideFile.current ??= makeEmptyGuide("Steps", now);
      const guide = guideFile.current;

      switch (marker.action) {
        case "add": {
          const step = makeStep(guide, marker.text, marker.target, "claude", now);
          const afterIndex = marker.afterStepId ? guide.steps.findIndex((existingStep) => existingStep.id === marker.afterStepId) : -1;
          if (marker.afterStepId && afterIndex === -1) {
            console.error(`[guide] add after ${marker.afterStepId}: no such step, added at the end`);
          }
          guide.steps.splice(afterIndex === -1 ? guide.steps.length : afterIndex + 1, 0, step);
          return { changedStepIds: [step.id] };
        }
        case "edit": {
          const step = guide.steps.find((existingStep) => existingStep.id === marker.stepId);
          if (!step) {
            console.error(`[guide] edit ${marker.stepId}: no such step`);
            return null;
          }
          if (marker.text) step.text = marker.text;
          if (marker.target !== undefined) step.target = marker.target;
          step.changedBy = "claude";
          step.changedAt = now;
          return { changedStepIds: [step.id] };
        }
        case "move": {
          const step = guide.steps.find((existingStep) => existingStep.id === marker.stepId);
          if (!step || marker.afterStepId === marker.stepId) {
            console.error(`[guide] move ${marker.stepId}: no such step`);
            return null;
          }
          const remainingSteps = guide.steps.filter((existingStep) => existingStep.id !== marker.stepId);
          const afterIndex = marker.afterStepId ? remainingSteps.findIndex((existingStep) => existingStep.id === marker.afterStepId) : -1;
          if (marker.afterStepId && afterIndex === -1) {
            console.error(`[guide] move after ${marker.afterStepId}: no such step`);
            return null;
          }
          remainingSteps.splice(afterIndex + 1, 0, step);
          guide.steps = remainingSteps;
          return { changedStepIds: [step.id] };
        }
        case "remove": {
          const stepCountBefore = guide.steps.length;
          guide.steps = guide.steps.filter((existingStep) => existingStep.id !== marker.stepId);
          if (guide.steps.length === stepCountBefore) {
            console.error(`[guide] remove ${marker.stepId}: no such step`);
            return null;
          }
          return { changedStepIds: [] };
        }
      }
    });
  }

  setStepDone(sessionId: string, stepId: string, done: boolean, expectedGuideId?: string): Promise<GuideChange | null> {
    return this.changeCurrentGuide(sessionId, expectedGuideId, (guide) => {
      const step = findStepOrThrow(guide, stepId);
      step.done = done;
      return { changedStepIds: [] };
    });
  }

  editStep(sessionId: string, stepId: string, text: string, expectedGuideId?: string): Promise<GuideChange | null> {
    return this.changeCurrentGuide(sessionId, expectedGuideId, (guide, now) => {
      const trimmedText = text.trim();
      if (!trimmedText) throw new Error("A step needs some text");
      const step = findStepOrThrow(guide, stepId);
      step.text = trimmedText;
      step.changedBy = "user";
      step.changedAt = now;
      return { changedStepIds: [] };
    });
  }

  addStep(sessionId: string, afterStepId: string | null, text: string, expectedGuideId?: string): Promise<GuideChange | null> {
    return this.change(sessionId, (guideFile, now) => {
      const trimmedText = text.trim();
      if (!trimmedText) throw new Error("A step needs some text");
      throwIfGuideChanged(guideFile.current, expectedGuideId);
      guideFile.current ??= makeEmptyGuide("My steps", now);
      const guide = guideFile.current;
      const step = makeStep(guide, trimmedText, null, "user", now);
      const afterIndex = afterStepId ? guide.steps.findIndex((existingStep) => existingStep.id === afterStepId) : -1;
      guide.steps.splice(afterIndex === -1 ? guide.steps.length : afterIndex + 1, 0, step);
      return { changedStepIds: [] };
    });
  }

  removeStep(sessionId: string, stepId: string, expectedGuideId?: string): Promise<GuideChange | null> {
    return this.changeCurrentGuide(sessionId, expectedGuideId, (guide) => {
      findStepOrThrow(guide, stepId);
      guide.steps = guide.steps.filter((step) => step.id !== stepId);
      return { changedStepIds: [] };
    });
  }

  reorderSteps(sessionId: string, stepIds: string[], expectedGuideId?: string): Promise<GuideChange | null> {
    return this.changeCurrentGuide(sessionId, expectedGuideId, (guide) => {
      const stepsById = new Map(guide.steps.map((step) => [step.id, step]));
      if (stepIds.length !== guide.steps.length || new Set(stepIds).size !== stepIds.length || !stepIds.every((stepId) => stepsById.has(stepId))) {
        throw new Error("The new order must list every step exactly once");
      }
      guide.steps = stepIds.map((stepId) => stepsById.get(stepId)!);
      return { changedStepIds: [] };
    });
  }

  retireGuide(sessionId: string, reason: "chat_switched" | "closed"): Promise<GuideChange | null> {
    return this.change(sessionId, (guideFile, now) => {
      if (!guideFile.current) return null;
      retireCurrent(guideFile, reason, now);
      return { changedStepIds: [] };
    });
  }

  restorePreviousGuide(sessionId: string): Promise<GuideChange | null> {
    return this.change(sessionId, (guideFile, now) => {
      const previousGuide = guideFile.replaced.pop();
      if (!previousGuide) throw new Error("This chat has no earlier guide");
      retireCurrent(guideFile, "closed", now);
      const { replacedAt: _replacedAt, replacedBecause: _replacedBecause, ...restoredGuide } = previousGuide;
      guideFile.current = restoredGuide;
      return { changedStepIds: [] };
    });
  }

  // MARK: Files

  /** Runs `applyChange` on the chat's guide file and saves it, one change at a time per chat. */
  private change(
    sessionId: string,
    applyChange: (guideFile: GuideFile, now: string) => { changedStepIds: string[] } | null,
  ): Promise<GuideChange | null> {
    const previousChange = this.pendingChangeBySessionId.get(sessionId) ?? Promise.resolve();
    const thisChange = previousChange
      .catch(() => {})
      .then(async () => {
        const guideFile = await this.readGuideFile(sessionId);
        const now = new Date().toISOString();
        const changeResult = applyChange(guideFile, now);
        if (!changeResult) return null;
        if (guideFile.current) guideFile.current.updatedAt = now;
        await writeJsonFileAtomically(await this.guideFilePath(sessionId), guideFile);
        return { guide: guideFile.current, changedStepIds: changeResult.changedStepIds };
      });
    this.pendingChangeBySessionId.set(sessionId, thisChange);
    return thisChange;
  }

  private changeCurrentGuide(
    sessionId: string,
    expectedGuideId: string | undefined,
    applyChange: (guide: QuickStepGuide, now: string) => { changedStepIds: string[] },
  ): Promise<GuideChange | null> {
    return this.change(sessionId, (guideFile, now) => {
      if (!guideFile.current) throw new Error("This chat has no guide");
      throwIfGuideChanged(guideFile.current, expectedGuideId);
      return applyChange(guideFile.current, now);
    });
  }

  private async guideFilePath(sessionId: string): Promise<string> {
    return path.join(await this.resolveChatFolderPath(sessionId), guideFileName);
  }

  private async readGuideFile(sessionId: string): Promise<GuideFile> {
    try {
      const guideFile = JSON.parse(await fs.readFile(await this.guideFilePath(sessionId), "utf8")) as GuideFile;
      return { version: 1, current: guideFile.current ?? null, replaced: guideFile.replaced ?? [] };
    } catch (error) {
      if (isFileNotFoundError(error)) return { version: 1, current: null, replaced: [] };
      throw error;
    }
  }
}

function makeEmptyGuide(title: string, now: string): QuickStepGuide {
  return { id: `g-${randomUUID()}`, title, createdAt: now, updatedAt: now, nextStepNumber: 1, steps: [] };
}

function makeStep(guide: QuickStepGuide, text: string, target: string | null, changedBy: GuideStep["changedBy"], now: string): GuideStep {
  const step: GuideStep = { id: `s${guide.nextStepNumber}`, text, target, done: false, changedBy, changedAt: now };
  guide.nextStepNumber += 1;
  return step;
}

/** The user acted on a guide that has since been replaced: refuse rather than change the new one. */
function throwIfGuideChanged(currentGuide: QuickStepGuide | null, expectedGuideId: string | undefined): void {
  if (expectedGuideId && currentGuide && currentGuide.id !== expectedGuideId) {
    throw new Error("The guide changed before that edit arrived");
  }
}

function findStepOrThrow(guide: QuickStepGuide, stepId: string): GuideStep {
  const step = guide.steps.find((existingStep) => existingStep.id === stepId);
  if (!step) throw new Error(`The guide has no step ${stepId}`);
  return step;
}

function retireCurrent(guideFile: GuideFile, reason: ReplacedQuickStepGuide["replacedBecause"], now: string): void {
  if (!guideFile.current) return;
  // An empty list isn't worth keeping.
  if (guideFile.current.steps.length > 0) {
    guideFile.replaced.push({ ...guideFile.current, replacedAt: now, replacedBecause: reason });
  }
  guideFile.current = null;
}

/** The guide as Claude sees it at the start of each turn: the user's current version, with ticks. */
export function describeGuideForClaude(guide: QuickStepGuide): string {
  const stepLines = guide.steps.map(
    (step) => `${step.id} ${step.done ? "✓ done" : "☐ to do"}: ${step.text}${step.target ? `   [target: ${step.target}]` : ""}`,
  );
  return [
    `(Quick Step Guide for this chat, as it is now. The user may have ticked, edited, added, removed or reordered steps since you wrote it; this version is the one to work from. Metadata from the app, not something the user said.)`,
    `"${guide.title}"`,
    ...(stepLines.length > 0 ? stepLines : ["(no steps)"]),
  ].join("\n");
}
