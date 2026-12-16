// What an image material says, for search (Phase 6): a one-shot Haiku look
// at the image that describes it and transcribes every visible text, so a
// photo of a whiteboard or a pasted diagram can be found by its words.
//
// This is MaterialIndex's `describeImage` in the bridge (tests inject a
// fake). Same isolation as screenshot naming (screenshotNamer.ts): a separate
// one-shot Claude Code process on the subscription login, no tools, no user
// settings, never written to a transcript. Runs in the background, after the
// project's text materials (MaterialIndex queues images last).

import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeSessionWorkingDirectory } from "../bridgePaths.js";
import { isolatedSessionFlagSettings } from "../claudeChatSession.js";
import { makeClaudeCodeEnvironment } from "../claudeAuthentication.js";
import { MaterialExtractionError } from "./extractText.js";
import { readImageForClaude } from "./imageFiles.js";

const describingSystemPrompt = `
You describe images from a student's study materials so they can be found by keyword search and explained later.
Reply in plain text, no markdown:
- First, two to four sentences on what the image is (a diagram, chart, slide, photo of a whiteboard, handwritten notes, a screenshot…), its subject, and what it shows or explains. Use the subject's own technical terms.
- Then a line "Text in the image:" followed by every piece of visible text, transcribed exactly as written (titles, labels, axis names, legends, equations, handwriting), one item per line. If there is none, write "Text in the image: none".
`.trim();

const describingTimeoutMilliseconds = 120_000;

/** The image's description and its text; throws (the material is then "failed" with the message). */
export async function describeMaterialImageWithHaiku(imagePath: string): Promise<string> {
  const image = await readImageForClaude(imagePath);
  const describingRequest: SDKUserMessage = {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: image.mimeType, data: image.base64 } },
        { type: "text", text: "Describe this image and transcribe its text." },
      ],
    },
  } as SDKUserMessage;

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), describingTimeoutMilliseconds);
  try {
    const describingQuery = query({
      prompt: (async function* () {
        yield describingRequest;
      })(),
      options: {
        cwd: claudeSessionWorkingDirectory,
        model: "haiku",
        env: makeClaudeCodeEnvironment(),
        systemPrompt: { type: "custom", prompt: describingSystemPrompt },
        settingSources: [],
        settings: isolatedSessionFlagSettings,
        tools: [],
        strictMcpConfig: true,
        permissionMode: "dontAsk",
        persistSession: false,
        thinking: { type: "disabled" },
        maxTurns: 1,
        abortController,
      },
    });
    for await (const sdkMessage of describingQuery) {
      if (sdkMessage.type !== "result") continue;
      if (sdkMessage.subtype === "success" && !sdkMessage.is_error && sdkMessage.result.trim()) return sdkMessage.result.trim();
      throw new MaterialExtractionError("Claude couldn't describe this image");
    }
    throw new MaterialExtractionError("Claude couldn't describe this image");
  } catch (error) {
    if (error instanceof MaterialExtractionError) throw error;
    throw new MaterialExtractionError(
      abortController.signal.aborted ? "Describing this image took too long" : `Claude couldn't describe this image (${error instanceof Error ? error.message : String(error)})`,
    );
  } finally {
    clearTimeout(timeout);
  }
}
