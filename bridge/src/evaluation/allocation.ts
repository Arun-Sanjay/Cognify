// Random allocation for the pilot's crossover (docs/evaluation/pilot-protocol.md,
// "Randomisation"): which participants start with Cognify and which with the
// usual way. Permuted blocks keep the two sequences the same size as people
// join, and the seed makes the list reproducible, so the guide can check that
// the allocation wasn't chosen by hand.

import type { PilotCondition } from "./pilotData.js";
import { randomIndex, seededRandom, type RandomSource } from "./seededRandom.js";

export interface SequenceAllocation {
  participantId: string;
  /** The condition in period 1; the other one comes in period 2. */
  firstCondition: PilotCondition;
}

/**
 * Splits the participants, in the order given (the order they enrolled), into
 * blocks of `blockSize`; each full block is half Cognify-first and half
 * usual-first in a random order. A final partial block takes the first places
 * of a shuffled full block, so the sequences never differ by more than half a
 * block.
 */
export function allocateSequences(participantIds: readonly string[], seed: number, blockSize = 4): SequenceAllocation[] {
  if (!(Number.isInteger(blockSize) && blockSize >= 2 && blockSize % 2 === 0)) throw new RangeError(`the block size must be an even whole number ≥ 2, got ${blockSize}`);
  if (new Set(participantIds).size !== participantIds.length) throw new RangeError("participant IDs must be unique");
  const random = seededRandom(seed);
  const allocations: SequenceAllocation[] = [];
  for (let blockStart = 0; blockStart < participantIds.length; blockStart += blockSize) {
    const block: PilotCondition[] = [...Array<PilotCondition>(blockSize / 2).fill("cognify"), ...Array<PilotCondition>(blockSize / 2).fill("usual")];
    shuffleInPlace(block, random);
    participantIds.slice(blockStart, blockStart + blockSize).forEach((participantId, index) => {
      allocations.push({ participantId, firstCondition: block[index] });
    });
  }
  return allocations;
}

/** Fisher–Yates. */
function shuffleInPlace<Item>(items: Item[], random: RandomSource): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(random, index + 1);
    [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
  }
}

/** P01, P02, … P20: zero-padded to the width of the largest number. */
export function participantCodes(count: number, prefix = "P"): string[] {
  if (!(Number.isInteger(count) && count >= 1)) throw new RangeError(`the count must be a whole number ≥ 1, got ${count}`);
  const width = Math.max(2, String(count).length);
  return Array.from({ length: count }, (_, index) => `${prefix}${String(index + 1).padStart(width, "0")}`);
}

/** The allocation as CSV: one row per participant, ready to merge into the key sheet. */
export function allocationCsv(allocations: readonly SequenceAllocation[], track: string): string {
  const rows = allocations.map((allocation) => {
    const secondCondition: PilotCondition = allocation.firstCondition === "cognify" ? "usual" : "cognify";
    return [allocation.participantId, track, `${allocation.firstCondition}-first`, allocation.firstCondition, secondCondition].join(",");
  });
  return `${["participant_id,track,sequence,period_1,period_2", ...rows].join("\n")}\n`;
}
