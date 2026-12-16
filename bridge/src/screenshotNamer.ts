// Background naming: after a screenshot is saved, Haiku looks at it once and
// gives it a short description, which becomes part of its file names
// ("004 DaVinci Resolve color page.jpg").
//
// Each naming is a separate one-shot Claude Code process (about 3 s to start,
// plus the reply). It runs in the background, never delays a turn, and is
// never written to a transcript (persistSession: false). Same isolation as a
// chat session: subscription login only, no tools, no user settings.

import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeSessionWorkingDirectory } from "./bridgePaths.js";
import { isolatedSessionFlagSettings } from "./claudeChatSession.js";
import { makeClaudeCodeEnvironment } from "./claudeAuthentication.js";
import { sanitizeScreenshotDescription } from "./screenshotStore.js";

const namingSystemPrompt = `
You name screenshots for a file name. Reply with only the name: 2 to 6 words describing what is on screen, usually the app and the view or task, like "DaVinci Resolve color page", "Safari GitHub pull request review" or "Xcode build error in AppDelegate". No punctuation, no quotes, no file extension.
`.trim();

const namingTimeoutMilliseconds = 60_000;

/** Returns a file-name-safe description of the image, or null if naming failed. */
export async function describeScreenshotForFileName(base64JpegData: string): Promise<string | null> {
  const namingRequest: SDKUserMessage = {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64JpegData } },
        { type: "text", text: "Name this screenshot." },
      ],
    },
  } as SDKUserMessage;

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), namingTimeoutMilliseconds);
  try {
    const namingQuery = query({
      prompt: (async function* () {
        yield namingRequest;
      })(),
      options: {
        cwd: claudeSessionWorkingDirectory,
        model: "haiku",
        env: makeClaudeCodeEnvironment(),
        systemPrompt: { type: "custom", prompt: namingSystemPrompt },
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
    for await (const sdkMessage of namingQuery) {
      if (sdkMessage.type === "result") {
        return sdkMessage.subtype === "success" && !sdkMessage.is_error
          ? sanitizeScreenshotDescription(sdkMessage.result)
          : null;
      }
    }
    return null;
  } catch (error) {
    console.error(`[screenshots] naming failed: ${String(error)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
