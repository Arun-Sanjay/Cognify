// The in-process MCP server that holds every tool a companion session can use.
//
// These are the ONLY tools Claude sees: built-in Claude Code tools are removed
// with `tools: []` in ClaudeChatSession. Tools are named mcp__cognify__<name>.
//
//   take_screenshot   capture every display now; saved as the chat's next numbered screenshot
//   view_screenshot   look again at an earlier screenshot by number ("go back to screenshot 3")
//
// In a chat that's in a project (Phase 6), also:
//   search_materials, read_material_pages, view_material_page
//                     the project's materials (materials/materialTools.ts, shared with prep)
//   queue_prep        queue a lesson to be prepared in the background (prep/prepRunner.ts)
//
// Every tool is `alwaysLoad`: with `tools: []` there's no ToolSearch tool,
// and Claude Code would otherwise defer MCP tools behind it.
//
// Pointing isn't a tool: Claude writes [[point:…]] markers in its reply
// (see replyMarkers.ts), because parallel point_at tool calls lost points.
//
// Screen capture itself happens in the Swift app (it holds the Screen
// Recording permission); the bridge asks for it through the
// capture_screens_requested event.

import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { companionMcpServerName } from "./claudeChatSession.js";
import type { MaterialIndex } from "./materials/materialIndex.js";
import { createMaterialTools } from "./materials/materialTools.js";
import type { PrepJob, PrepTaskType, StoredScreenshot } from "./protocol.js";
import type { ScreenshotImage, ScreenshotStore } from "./screenshotStore.js";

/** What queue_prep asks for; the bridge fills in the rest (this project, every material, queued by Claude, no plan check). */
export type ClaudePrepRequest = { request: string; taskType: PrepTaskType; focus: string | null };

export type CompanionToolContext = {
  sessionId: string;
  screenshotStore: ScreenshotStore;
  /** Asks the app to capture every display, saves it as the chat's next screenshot, and marks it as this turn's. */
  captureAndSaveScreenshot: () => Promise<StoredScreenshot>;
  /** Set when the chat is in a project: its materials tools and queue_prep. */
  project?: {
    projectId: string;
    materialIndex: MaterialIndex;
    /** Queues the prep; resolves with the job and how many preps will run before it. */
    queuePrep: (prepRequest: ClaudePrepRequest) => Promise<{ job: PrepJob; prepsAhead: number }>;
  };
};

type ToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export function createCompanionToolServer(toolContext: CompanionToolContext): McpSdkServerConfigWithInstance {
  const takeScreenshotTool = tool(
    "take_screenshot",
    "Capture the user's screen right now: every connected display, as images. Display 1 is the one with the mouse cursor, which is usually where the user is looking. " +
      "Use it when the user asks about something on their screen (\"this\", \"here\", \"what am I looking at\", \"where is the X button\", an error they're seeing) or when seeing the screen would clearly help. Don't use it for general questions. " +
      "Each capture is saved in the chat as the next numbered screenshot.",
    {},
    async () => {
      let screenshot: StoredScreenshot;
      try {
        screenshot = await toolContext.captureAndSaveScreenshot();
      } catch (error) {
        return errorResult(`The screenshot failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      const screenshotImages = await toolContext.screenshotStore.readScreenshotImages(toolContext.sessionId, screenshot.number);
      return { content: makeScreenshotContent(screenshot, screenshotImages ?? [], "taken just now") };
    },
    { alwaysLoad: true },
  );

  const viewScreenshotTool = tool(
    "view_screenshot",
    "Look again at an earlier screenshot from this chat, by its number (for example when the user says \"go back to screenshot 3\"). " +
      "Screenshots are numbered from 1 in the order they were taken or attached. You can't point at things in an earlier screenshot; take a new one for that.",
    { number: z.number().int().min(1).describe("The screenshot's number in this chat.") },
    async ({ number: screenshotNumber }) => {
      const screenshot = await toolContext.screenshotStore.getScreenshot(toolContext.sessionId, screenshotNumber);
      if (!screenshot) {
        const savedScreenshots = await toolContext.screenshotStore.listScreenshots(toolContext.sessionId);
        return errorResult(
          savedScreenshots.length === 0
            ? "This chat has no screenshots yet."
            : `There is no screenshot ${screenshotNumber}. This chat has screenshots 1 to ${savedScreenshots.length}.`,
        );
      }
      const screenshotImages = await toolContext.screenshotStore.readScreenshotImages(toolContext.sessionId, screenshotNumber);
      if (!screenshotImages || screenshotImages.length === 0) {
        return errorResult(`Screenshot ${screenshotNumber}'s image files are missing from the chat folder.`);
      }
      return { content: makeScreenshotContent(screenshot, screenshotImages, `from ${describeAge(screenshot.createdAt)}`) };
    },
    { alwaysLoad: true },
  );

  // `any`: the SDK's own tools option is Array<SdkMcpToolDefinition<any>>; each tool's shape is checked where it's defined.
  const tools: Array<SdkMcpToolDefinition<any>> = [takeScreenshotTool, viewScreenshotTool];
  if (toolContext.project) {
    tools.push(...createMaterialTools(toolContext.project.materialIndex, toolContext.project.projectId));
    tools.push(createQueuePrepTool(toolContext.project.queuePrep));
  }

  return createSdkMcpServer({
    name: companionMcpServerName,
    version: "0.6.0",
    tools,
  });
}

/**
 * queue_prep: Claude queues a lesson for later ("before tomorrow, prepare X").
 * It never asks for the plan to be checked: the user isn't at the prep
 * sheet, and the lesson shows up in the project's lessons when it's ready.
 */
function createQueuePrepTool(queuePrep: (prepRequest: ClaudePrepRequest) => Promise<{ job: PrepJob; prepsAhead: number }>) {
  return tool(
    "queue_prep",
    "Queue a lesson to be prepared in the background from this project's materials (slowly and carefully, by a stronger model): a plan, a concept sheet, " +
      "and units that explain with a drawing, walk through steps in an app, or check understanding. The user plays it later in a chat of this project. " +
      "Use it only when they ask you to prepare something for later (\"before tomorrow, prepare an explanation of X\", \"make me a lesson on Y\").",
    {
      request: z.string().min(3).max(4000).describe("What the lesson should teach or help with, in the user's own terms (\"teach me TCP congestion control\")."),
      taskType: z
        .enum(["explain", "work", "edit"])
        .optional()
        .describe("explain: teach a topic (the default). work: guide them through doing something in an app. edit: help them improve or fix something they made."),
      focus: z.string().max(400).optional().describe("Narrows the lesson to part of the topic (\"only slow start\"). Leave it out for the whole request."),
    },
    async ({ request, taskType, focus }) => {
      try {
        const { job, prepsAhead } = await queuePrep({ request, taskType: taskType ?? "explain", focus: focus?.trim() || null });
        const lessonTitle = job.lessonFolderName.replace(/^\d+\s+/, "");
        const whenItStarts = prepsAhead === 0 ? "It starts right away." : `${prepsAhead} other prep${prepsAhead === 1 ? " runs" : "s run"} first.`;
        return {
          content: [
            {
              type: "text" as const,
              text:
                `Queued "${lessonTitle}" (${job.taskType}${job.focus ? `, focus: ${job.focus}` : ""}). ${whenItStarts} ` +
                "It's prepared in the background and usually takes a few minutes per unit; it appears in the project's lessons, and the user gets a notification when it's ready. " +
                "Tell them in a few words; don't describe the lesson's contents (they don't exist yet).",
            },
          ],
        };
      } catch (error) {
        return errorResult(`The prep couldn't be queued: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    { alwaysLoad: true },
  );
}

/**
 * Labels each display's image so Claude knows which is which and how big it
 * is (point markers use that image's pixel coordinates).
 */
export function makeScreenshotContent(
  screenshot: StoredScreenshot,
  screenshotImages: ScreenshotImage[],
  ageDescription: string,
): ToolContentBlock[] {
  const content: ToolContentBlock[] = [
    {
      type: "text",
      text:
        `Screenshot ${screenshot.number} (${ageDescription})` +
        (screenshot.description ? `, named "${screenshot.description}"` : "") +
        `: ${screenshotImages.length} display${screenshotImages.length === 1 ? "" : "s"}.`,
    },
  ];
  for (const screenshotImage of screenshotImages) {
    content.push({ type: "text", text: describeDisplayImage(screenshotImage) });
    content.push({ type: "image", data: screenshotImage.base64JpegData, mimeType: "image/jpeg" });
  }
  return content;
}

export function describeDisplayImage(screenshotImage: ScreenshotImage): string {
  const { display, displayNumber } = screenshotImage;
  return (
    `Display ${displayNumber}: ${display.displayName}${display.isCursorDisplay ? " (the mouse cursor is on this display)" : ""}, ` +
    `${display.pixelWidth}×${display.pixelHeight} pixels:`
  );
}

function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

function describeAge(isoTimestamp: string): string {
  const elapsedMinutes = Math.round((Date.now() - Date.parse(isoTimestamp)) / 60_000);
  if (elapsedMinutes < 1) return "less than a minute ago";
  if (elapsedMinutes < 60) return `${elapsedMinutes} minute${elapsedMinutes === 1 ? "" : "s"} ago`;
  const elapsedHours = Math.round(elapsedMinutes / 60);
  if (elapsedHours < 48) return `${elapsedHours} hour${elapsedHours === 1 ? "" : "s"} ago`;
  return `${Math.round(elapsedHours / 24)} days ago`;
}
