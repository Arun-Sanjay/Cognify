// Every chat's screenshots: numbered, stored in the chat folder, renamable.
//
// Layout inside a chat folder:
//   screenshots/
//     .screenshot-index.json                 number → files, description, display geometry
//     003.jpg                                screenshot 3, the display the cursor was on
//     003 (display 2).jpg                    screenshot 3, another display
//     004 DaVinci Resolve color page.jpg     after background naming
//
// One screenshot = every display captured at one moment. Numbers are per
// chat, start at 1 and are never reused, so "go back to screenshot 3" keeps
// meaning the same image. File names are for the user; the index is the
// record. If a file is missing (renamed by hand), it is found again by its
// number prefix.

import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "./chatStore.js";
import type { CapturedScreenSet, StoredScreenshot, StoredScreenshotDisplay } from "./protocol.js";

const screenshotsFolderName = "screenshots";
const screenshotIndexFileName = ".screenshot-index.json";

type ScreenshotIndexFile = {
  formatVersion: 1;
  screenshots: StoredScreenshot[];
};

export type ScreenshotImage = {
  display: StoredScreenshotDisplay;
  /** 1-based position within the screenshot; 1 is the cursor's display. */
  displayNumber: number;
  base64JpegData: string;
};

export class ScreenshotStore {
  /** Per-chat queue, so numbering and renames never race each other. */
  private pendingOperationByChatFolder = new Map<string, Promise<unknown>>();

  /**
   * @param resolveChatFolderPath returns the chat's current folder (it can be
   *   renamed by the user at any time, so it is resolved on every operation).
   */
  constructor(private readonly resolveChatFolderPath: (sessionId: string) => Promise<string>) {}

  /** Moves a capture's staged files into the chat and gives it the next number. */
  async saveScreenSet(
    sessionId: string,
    capturedScreenSet: CapturedScreenSet,
    source: StoredScreenshot["source"],
  ): Promise<{ screenshot: StoredScreenshot; folderPath: string }> {
    const chatFolderPath = await this.resolveChatFolderPath(sessionId);
    return this.runSerially(chatFolderPath, async () => {
      const screenshotsFolderPath = path.join(chatFolderPath, screenshotsFolderName);
      await fs.mkdir(screenshotsFolderPath, { recursive: true });
      const screenshotIndex = await readScreenshotIndex(screenshotsFolderPath);
      const screenshotNumber =
        screenshotIndex.screenshots.reduce((highestNumber, stored) => Math.max(highestNumber, stored.number), 0) + 1;

      // The cursor's display always comes first, so "display 1" means the one the user is looking at.
      const orderedDisplays = [...capturedScreenSet.displays].sort(
        (firstDisplay, secondDisplay) => Number(secondDisplay.isCursorDisplay) - Number(firstDisplay.isCursorDisplay),
      );
      const storedDisplays: StoredScreenshotDisplay[] = [];
      for (const [displayIndex, capturedDisplay] of orderedDisplays.entries()) {
        const fileName = makeScreenshotFileName(screenshotNumber, null, displayIndex + 1);
        await moveFile(capturedDisplay.stagedFilePath, path.join(screenshotsFolderPath, fileName));
        storedDisplays.push({
          fileName,
          isCursorDisplay: capturedDisplay.isCursorDisplay,
          displayName: capturedDisplay.displayName,
          pixelWidth: capturedDisplay.pixelWidth,
          pixelHeight: capturedDisplay.pixelHeight,
          frame: capturedDisplay.frame,
        });
      }

      const screenshot: StoredScreenshot = {
        number: screenshotNumber,
        createdAt: capturedScreenSet.capturedAt,
        source,
        description: null,
        displays: storedDisplays,
      };
      screenshotIndex.screenshots.push(screenshot);
      await writeJsonFileAtomically(path.join(screenshotsFolderPath, screenshotIndexFileName), screenshotIndex);
      return { screenshot, folderPath: screenshotsFolderPath };
    });
  }

  async listScreenshots(sessionId: string): Promise<StoredScreenshot[]> {
    const chatFolderPath = await this.resolveChatFolderPath(sessionId);
    return (await readScreenshotIndex(path.join(chatFolderPath, screenshotsFolderName))).screenshots;
  }

  async getScreenshot(sessionId: string, screenshotNumber: number): Promise<StoredScreenshot | null> {
    return (await this.listScreenshots(sessionId)).find((stored) => stored.number === screenshotNumber) ?? null;
  }

  /** Reads every display image of a screenshot, cursor display first. */
  async readScreenshotImages(sessionId: string, screenshotNumber: number): Promise<ScreenshotImage[] | null> {
    const chatFolderPath = await this.resolveChatFolderPath(sessionId);
    const screenshotsFolderPath = path.join(chatFolderPath, screenshotsFolderName);
    const screenshot = (await readScreenshotIndex(screenshotsFolderPath)).screenshots.find(
      (stored) => stored.number === screenshotNumber,
    );
    if (!screenshot) return null;

    const screenshotImages: ScreenshotImage[] = [];
    for (const [displayIndex, display] of screenshot.displays.entries()) {
      const filePath = await findScreenshotFile(screenshotsFolderPath, display.fileName, screenshotNumber, displayIndex + 1);
      if (!filePath) continue;
      screenshotImages.push({
        display,
        displayNumber: displayIndex + 1,
        base64JpegData: (await fs.readFile(filePath)).toString("base64"),
      });
    }
    return screenshotImages;
  }

  /** The image file of one display of a screenshot (1 = the cursor's), or null. */
  async imageFilePath(sessionId: string, screenshotNumber: number, displayNumber: number): Promise<string | null> {
    const screenshotsFolderPath = path.join(await this.resolveChatFolderPath(sessionId), screenshotsFolderName);
    const screenshot = (await readScreenshotIndex(screenshotsFolderPath)).screenshots.find((stored) => stored.number === screenshotNumber);
    const display = screenshot?.displays[displayNumber - 1];
    if (!display) return null;
    return findScreenshotFile(screenshotsFolderPath, display.fileName, screenshotNumber, displayNumber);
  }

  /** Renames a screenshot's files to include its description, e.g. "004 DaVinci Resolve color page.jpg". */
  async nameScreenshot(sessionId: string, screenshotNumber: number, description: string): Promise<StoredScreenshot | null> {
    const chatFolderPath = await this.resolveChatFolderPath(sessionId);
    return this.runSerially(chatFolderPath, async () => {
      const screenshotsFolderPath = path.join(chatFolderPath, screenshotsFolderName);
      const screenshotIndex = await readScreenshotIndex(screenshotsFolderPath);
      const screenshot = screenshotIndex.screenshots.find((stored) => stored.number === screenshotNumber);
      if (!screenshot) return null;

      for (const [displayIndex, display] of screenshot.displays.entries()) {
        const currentFilePath = await findScreenshotFile(
          screenshotsFolderPath,
          display.fileName,
          screenshotNumber,
          displayIndex + 1,
        );
        if (!currentFilePath) continue;
        const describedFileName = makeScreenshotFileName(screenshotNumber, description, displayIndex + 1);
        await fs.rename(currentFilePath, path.join(screenshotsFolderPath, describedFileName));
        display.fileName = describedFileName;
      }
      screenshot.description = description;
      await writeJsonFileAtomically(path.join(screenshotsFolderPath, screenshotIndexFileName), screenshotIndex);
      return screenshot;
    });
  }

  private runSerially<Result>(chatFolderPath: string, operation: () => Promise<Result>): Promise<Result> {
    const previousOperation = this.pendingOperationByChatFolder.get(chatFolderPath) ?? Promise.resolve();
    const nextOperation = previousOperation.catch(() => {}).then(operation);
    this.pendingOperationByChatFolder.set(chatFolderPath, nextOperation);
    return nextOperation;
  }
}

/** "003.jpg", "003 (display 2).jpg", "003 DaVinci Resolve color page.jpg". */
function makeScreenshotFileName(screenshotNumber: number, description: string | null, displayNumber: number): string {
  const numberPrefix = String(screenshotNumber).padStart(3, "0");
  const describedName = description ? `${numberPrefix} ${description}` : numberPrefix;
  return displayNumber === 1 ? `${describedName}.jpg` : `${describedName} (display ${displayNumber}).jpg`;
}

/** Makes Claude's description safe and short enough for a file name. */
export function sanitizeScreenshotDescription(rawDescription: string): string | null {
  const description = rawDescription
    .split("\n")[0]
    // A file name seen on screen ("beach-sunset.jpg") would otherwise end up as "….jpg.jpg".
    .replace(/\.(jpe?g|png|gif|heic|webp|tiff?|pdf|mov|mp4|txt|md|docx?|xlsx?|pptx?)\b/gi, "")
    .replace(/[\/\\:*?"<>|#%{}$!'`@=+^~\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.\s]+$/, "")
    .slice(0, 60)
    .trim();
  return description.length > 0 ? description : null;
}

async function findScreenshotFile(
  screenshotsFolderPath: string,
  expectedFileName: string,
  screenshotNumber: number,
  displayNumber: number,
): Promise<string | null> {
  const expectedFilePath = path.join(screenshotsFolderPath, expectedFileName);
  try {
    await fs.access(expectedFilePath);
    return expectedFilePath;
  } catch {
    // Renamed by hand: find it by its number prefix and display suffix.
  }
  const numberPrefix = String(screenshotNumber).padStart(3, "0");
  const displaySuffix = `(display ${displayNumber}).jpg`;
  const candidateFileNames = (await fs.readdir(screenshotsFolderPath)).filter(
    (fileName) =>
      fileName.startsWith(numberPrefix) &&
      fileName.endsWith(".jpg") &&
      (displayNumber === 1 ? !/\(display \d+\)\.jpg$/.test(fileName) : fileName.endsWith(displaySuffix)),
  );
  return candidateFileNames.length > 0 ? path.join(screenshotsFolderPath, candidateFileNames[0]) : null;
}

async function readScreenshotIndex(screenshotsFolderPath: string): Promise<ScreenshotIndexFile> {
  try {
    const parsedIndex = JSON.parse(
      await fs.readFile(path.join(screenshotsFolderPath, screenshotIndexFileName), "utf8"),
    ) as ScreenshotIndexFile;
    if (parsedIndex.formatVersion === 1 && Array.isArray(parsedIndex.screenshots)) return parsedIndex;
  } catch (error) {
    if (!isFileNotFoundError(error)) {
      console.error(`[screenshots] index unreadable in ${screenshotsFolderPath}: ${String(error)}`);
    }
  }
  return { formatVersion: 1, screenshots: [] };
}

/** rename(), falling back to copy + delete when the staging folder is on another volume. */
async function moveFile(sourceFilePath: string, destinationFilePath: string): Promise<void> {
  try {
    await fs.rename(sourceFilePath, destinationFilePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await fs.copyFile(sourceFilePath, destinationFilePath);
    await fs.rm(sourceFilePath, { force: true });
  }
}

/**
 * The newest screenshot's display-1 image in a chat folder, for chat-row
 * thumbnails. Null when the chat has none (or its file was removed by hand).
 */
export async function findLatestScreenshotImagePath(chatFolderPath: string): Promise<string | null> {
  const screenshotsFolderPath = path.join(chatFolderPath, screenshotsFolderName);
  const { screenshots } = await readScreenshotIndex(screenshotsFolderPath);
  const latestScreenshot = screenshots.reduce<StoredScreenshot | null>(
    (latestSoFar, stored) => (!latestSoFar || stored.number > latestSoFar.number ? stored : latestSoFar),
    null,
  );
  const firstDisplay = latestScreenshot?.displays[0];
  if (!latestScreenshot || !firstDisplay) return null;
  return findScreenshotFile(screenshotsFolderPath, firstDisplay.fileName, latestScreenshot.number, 1).catch(() => null);
}
