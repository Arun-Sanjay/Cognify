// Step pointing's last resort: when neither Accessibility nor on-device text
// recognition finds a step's target on screen, Haiku looks at the screen once
// and says where it is.
//
// A separate one-shot Claude Code process, like screenshot naming: about 3 s
// to start plus the reply, no tools, never written to a transcript
// (persistSession: false), subscription login only. The images are the app's
// staged captures; the app deletes them afterwards (they never join a chat).

import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import fs from "node:fs/promises";
import { claudeSessionWorkingDirectory } from "./bridgePaths.js";
import { isolatedSessionFlagSettings } from "./claudeChatSession.js";
import { makeClaudeCodeEnvironment } from "./claudeAuthentication.js";
import type { CapturedDisplayImage } from "./protocol.js";

const locatingSystemPrompt = `
You find one control on screenshots of a Mac's displays. You get each display's screenshot, the visible text of the control (a button, tab, menu, field, link or setting) and the step the user is doing.
Reply with only where the center of that control is, as DISPLAY,X,Y: the display's number and pixel coordinates in its image, origin top-left. Example: 1,412,88
If several match, pick the one the step is about. If the control isn't visible on any display, reply with only: none
`.trim();

const locatingTimeoutMilliseconds = 30_000;

export type LocatedTarget = { x: number; y: number; displayIndex: number };

/** Where the target is, in AppKit global coordinates, or null if Haiku couldn't see it. */
export async function locateTargetOnScreen(
  targetLabel: string,
  stepText: string,
  displays: CapturedDisplayImage[],
): Promise<LocatedTarget | null> {
  const contentBlocks: Array<Record<string, unknown>> = [];
  for (const [displayIndex, display] of displays.entries()) {
    const imageData = await fs.readFile(display.stagedFilePath);
    contentBlocks.push({
      type: "text",
      text: `Display ${displayIndex + 1}${display.isCursorDisplay ? " (the one the mouse is on)" : ""}: ${display.pixelWidth}×${display.pixelHeight} pixels`,
    });
    contentBlocks.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageData.toString("base64") } });
  }
  contentBlocks.push({ type: "text", text: `Control: "${targetLabel}"\nStep: ${stepText}` });

  const locatingRequest = {
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: contentBlocks },
  } as unknown as SDKUserMessage;

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), locatingTimeoutMilliseconds);
  try {
    const locatingQuery = query({
      prompt: (async function* () {
        yield locatingRequest;
      })(),
      options: {
        cwd: claudeSessionWorkingDirectory,
        model: "haiku",
        env: makeClaudeCodeEnvironment(),
        systemPrompt: { type: "custom", prompt: locatingSystemPrompt },
        settingSources: [],
        settings: isolatedSessionFlagSettings,
        tools: [],
        strictMcpConfig: true,
        permissionMode: "dontAsk",
        persistSession: false,
        maxTurns: 1,
        abortController,
      },
    });
    for await (const sdkMessage of locatingQuery) {
      if (sdkMessage.type !== "result") continue;
      if (sdkMessage.subtype !== "success" || sdkMessage.is_error) return null;
      return parseLocatedTarget(sdkMessage.result, displays);
    }
    return null;
  } catch (error) {
    console.error(`[locate] looking for "${targetLabel}" failed: ${String(error)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** "1,412,88" → global coordinates on that display; anything else (like "none") → null. */
export function parseLocatedTarget(replyText: string, displays: CapturedDisplayImage[]): LocatedTarget | null {
  const match = /(\d+)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/.exec(replyText.trim());
  if (!match) return null;
  const displayIndex = Number(match[1]) - 1;
  const imageX = Number(match[2]);
  const imageY = Number(match[3]);
  const display = displays[displayIndex];
  if (!display || imageX < 0 || imageY < 0 || imageX > display.pixelWidth || imageY > display.pixelHeight) return null;
  return {
    displayIndex,
    x: display.frame.x + (imageX / display.pixelWidth) * display.frame.width,
    // Image y runs down from the top; AppKit's runs up from the bottom.
    y: display.frame.y + display.frame.height - (imageY / display.pixelHeight) * display.frame.height,
  };
}
