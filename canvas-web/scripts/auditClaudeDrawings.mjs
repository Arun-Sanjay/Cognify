// Real Claude at the board: explanations asked for through the real bridge,
// each drawing checked and photographed, for a person to look at. Uses the
// Claude sign-in in the repo's .env (a few cents a question). Throwaway
// folders, ephemeral sessions: no chat of the user's, no transcript.
//
//   node scripts/auditClaudeDrawings.mjs <output folder> [--only fractions,tangent] [--model sonnet]
//
// report.md has, per question: the reply, every marker the bridge dropped or
// ignored, and what the board ended up holding.

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { bridgeBuildDirectory, openCanvasPage, showBoard } from "./renderBoards.mjs";

const questions = {
  fractions: ["voice", "Why can't I just add the tops and the bottoms when I add a half and a third?"],
  quadratic: ["voice", "How do I solve x squared minus 5x plus 6 equals zero, and what do the answers mean on the graph?"],
  tangent: ["typed", "What does the derivative of x^2 at x = 1 actually mean? Show me."],
  area: ["typed", "Explain the definite integral of x^2 from 0 to 2 as an area, then work it out."],
  inequality: ["voice", "How do I solve minus 2x plus 3 is greater than 7? I always forget when to flip the sign."],
  pythagoras: ["typed", "A ladder 5 m long leans on a wall with its foot 3 m from the wall. How high does it reach? Draw it."],
  unitcircle: ["voice", "Why is sine of 150 degrees positive but cosine of 150 negative?"],
  expanding: ["typed", "Why is (x + 3)^2 not x^2 + 9?"],
  vectors: ["typed", "How do you add the vectors (3, 1) and (1, 3)?"],
  probability: ["typed", "In a class of 30, 18 play cricket, 15 play football and 8 play both. How many play neither?"],
  logs: ["typed", "What is a logarithm, really? Why is log base 2 of 8 equal to 3?"],
  trigraph: ["voice", "What's the difference between sine x and sine of 2x?"],
  matrices: ["typed", "Show me how to multiply [[1,2],[3,4]] by [[5,6],[7,8]]."],
  limits: ["typed", "Why does (x^2 - 1)/(x - 1) have a limit at x = 1 if it isn't defined there?"],
  percent: ["voice", "If something goes up 20 percent and then down 20 percent, why isn't it back where it started?"],
  binary: ["typed", "Explain how binary search works and draw it."],
  agent: ["typed", "Draw a simple reflex agent and a goal-based agent, the way I'd draw them in an exam."],
  kmeans: ["typed", "Teach me k-means with k = 2 on these points, every iteration by hand: (1,1), (2,1), (1,2), (5,4), (6,5), (5,6)."],
  partialfractions: ["typed", "How do I split 1/(x^2 - 1) into partial fractions?"],
  kannada: ["typed", "ಭಿನ್ನರಾಶಿ 3/4 ಮತ್ತು 2/3 ರಲ್ಲಿ ಯಾವುದು ದೊಡ್ಡದು? ಚಿತ್ರ ಬರೆದು ತೋರಿಸು."],
};

const { values, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: "string" }, model: { type: "string" } } });
const outputDirectory = positionals[0];
if (!outputDirectory) {
  console.error("Usage: node scripts/auditClaudeDrawings.mjs <output folder> [--only a,b] [--model sonnet]");
  process.exit(2);
}
await mkdir(outputDirectory, { recursive: true });
const chosen = Object.entries(questions).filter(([name]) => !values.only || values.only.split(",").includes(name));

const folder = await mkdtemp(path.join(os.tmpdir(), "cognify-drawing-audit-"));
const bridge = spawn("node", [path.join(bridgeBuildDirectory, "src/main.js")], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, COGNIFY_CHATS_DIRECTORY: `${folder}/chats`, COGNIFY_PROJECTS_DIRECTORY: `${folder}/projects`, COGNIFY_APP_SUPPORT_DIRECTORY: `${folder}/support`, COGNIFY_EPHEMERAL_CLAUDE_SESSIONS: "1", COGNIFY_LOG_CLAUDE_USAGE: "1" },
});
let log = [];
createInterface({ input: bridge.stderr }).on("line", (line) => log.push(line));
const replies = new Map();
let onEvent = () => {};
let isReady;
const ready = new Promise((resolve) => (isReady = resolve));
createInterface({ input: bridge.stdout }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.event === "ready") isReady();
  else if (message.type === "reply") {
    replies.get(message.requestId)?.(message);
    replies.delete(message.requestId);
  } else onEvent(message);
});
let requestNumber = 0;
const request = (command) =>
  new Promise((resolve, reject) => {
    const requestId = `request-${(requestNumber += 1)}`;
    replies.set(requestId, (reply) => (reply.ok ? resolve(reply.data) : reject(new Error(reply.error))));
    bridge.stdin.write(`${JSON.stringify({ ...command, requestId })}\n`);
  });

await ready;
if (values.model) await request({ type: "set_model", model: values.model });
const { page, errors, close } = await openCanvasPage();
const report = ["# Claude at the board", ""];
let totalProblems = 0;
for (const [name, [inputMode, text]] of chosen) {
  log = [];
  const { chat } = await request({ type: "create_chat" });
  let replyText = "";
  let skeletons = [];
  let changes = 0;
  const finished = new Promise((resolve) => {
    onEvent = (event) => {
      if (event.sessionId !== chat.sessionId) return;
      if (event.event === "text_delta") replyText += event.text;
      if (event.event === "canvas_opened" || event.event === "canvas_changed") {
        skeletons = event.skeletons;
        changes += 1;
        replyText += event.event === "canvas_opened" ? "⟨board⟩" : "⟨✎⟩";
      }
      if (event.event === "turn_finished") resolve(event);
    };
  });
  await request({ type: "send_message", sessionId: chat.sessionId, text, inputMode, attachedScreenSets: [] });
  const ending = await finished;
  const problems = log.filter((line) => /\[canvas\]|\[marker\]/.test(line));
  totalProblems += problems.length;
  if (skeletons.length > 0) {
    await showBoard(page, name, skeletons);
    await page.screenshot({ path: path.join(outputDirectory, `${name}.png`) });
  }
  const kinds = [...new Set(skeletons.map((skeleton) => skeleton.type))].join(", ");
  console.log(`${problems.length === 0 && changes > 0 ? "ok  " : "LOOK"} ${name}: ${changes} drawing changes, ${skeletons.length} elements, ${problems.length} dropped, ${ending.completionStatus}`);
  for (const problem of problems) console.log(`       ${problem.slice(0, 220)}`);
  report.push(`## ${name}`, "", `**${inputMode}:** ${text}`, "", replyText.trim(), "", `_${changes} changes; ${kinds}. ${problems.length} dropped._`, ...problems.map((problem) => `- \`${problem}\``), "", skeletons.length > 0 ? `![${name}](${name}.png)` : "_Nothing drawn._", "");
}
await writeFile(path.join(outputDirectory, "report.md"), report.join("\n"));
await close();
bridge.stdin.end();
await new Promise((resolve) => bridge.once("exit", resolve));
await rm(folder, { recursive: true, force: true });
console.log(`${totalProblems} markers dropped over ${chosen.length} questions; page errors: ${errors.length}. ${path.join(outputDirectory, "report.md")}`);
process.exit(0);
