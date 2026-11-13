// Drives the built maths answer page (dist/mathfield.html) in headless Chrome
// exactly as MathAnswerField.swift does (window.cognifyMathField.receive),
// types into it with the real keyboard, presses the maths keyboard's keys,
// checks every message the page posts, and saves pictures to look at. Then
// the prompt-only page (?promptOnly=1) as MathPromptView.swift's renderer
// drives it: a question on its own, and formulas drawn one at a time, each
// photographed from the rect the page reports.
//
//   cd canvas-web && npm run build && npm run check:mathfield
//   COGNIFY_MATHFIELD_CHECK_OUTPUT=/some/folder npm run check:mathfield
//
// Chrome is not WebKit: this proves the page's logic, the protocol, the
// offline assets and the look; the app's WKWebView (focus in the island's
// panel, the custom scheme) can only be checked in the app.

import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const canvasWebDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDirectory = path.join(canvasWebDirectory, "dist");
const outputDirectory = process.env.COGNIFY_MATHFIELD_CHECK_OUTPUT ?? path.join(canvasWebDirectory, "scripts", "output");
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wav": "audio/wav" };
const server = createServer(async (request, response) => {
  const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const filePath = path.join(distDirectory, requestPath === "/" ? "mathfield.html" : requestPath);
  try {
    const body = await readFile(filePath);
    response.writeHead(200, { "content-type": contentTypes[path.extname(filePath)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const origin = `http://localhost:${server.address().port}`;

const results = [];
function record(name, passed, detail = "") {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
/** The card the page sits on in the app (CognifyCard: surface-2). */
const cardBackground = "#1B1B22";

const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox"] });
try {
  await mkdir(outputDirectory, { recursive: true });

  /** A fresh page at `query`, with the problems it reports and the requests it makes collected. */
  async function openFieldPage(query, width = 560) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 640, deviceScaleFactor: 2 });
    const problems = [];
    const outsideRequests = [];
    const consoleLines = [];
    page.on("console", (message) => {
      consoleLines.push(message.text());
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith(origin) && !url.startsWith("data:")) outsideRequests.push(url);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(`${origin}/mathfield.html${query}`);
    await page.waitForFunction(() => (window.cognifyMathFieldMessages ?? []).some((message) => message.kind === "ready"), { timeout: 15000 });
    // The app's card behind the transparent page, for the pictures.
    await page.evaluate((color) => (document.documentElement.style.background = color), cardBackground);
    return { page, problems, outsideRequests, consoleLines };
  }

  const messages = (page) => page.evaluate(() => window.cognifyMathFieldMessages ?? []);
  const messagesOfKind = async (page, kind) => (await messages(page)).filter((message) => message.kind === kind);
  const clearMessages = (page) => page.evaluate(() => (window.cognifyMathFieldMessages = []));
  const send = (page, command) => page.evaluate((command) => window.cognifyMathField.receive(command), command);
  const fieldValue = (page) => page.evaluate(() => document.querySelector("math-field").getValue("latex"));
  const contentHeight = (page) => page.evaluate(() => Math.ceil(document.querySelector(".mf-page").getBoundingClientRect().height));
  /** Shoots just the page's content (the web view is exactly that tall in the app). */
  const shoot = async (page, name) => {
    const height = await contentHeight(page);
    await page.screenshot({ path: path.join(outputDirectory, `mathfield-${name}.png`), clip: { x: 0, y: 0, width: page.viewport().width, height } });
  };

  // 1. Standalone page, as a browser would show it.
  const { page, problems, outsideRequests, consoleLines } = await openFieldPage("?debug=1");
  const ready = (await messagesOfKind(page, "ready"))[0];
  record("the page starts and says it's ready, with the protocol version and its height", ready?.v === 1 && ready.protocolVersion === 1 && ready.height > 30, JSON.stringify(ready));
  record("?debug=1 logs each message to the console", consoleLines.some((line) => line.startsWith("[cognify-mathfield] → app") && line.includes('"kind":"ready"')));

  const promptReply = await send(page, { v: 1, kind: "setPrompt", markdown: "Simplify $\\dfrac{x^2-1}{x-1}$ for $x \\ne 1$.\n\nGive your answer **in its simplest form**." });
  await pause(300);
  const promptState = await page.evaluate(() => ({
    formulas: document.querySelectorAll(".mf-prompt .prompt-math .ML__latex").length,
    bold: document.querySelector(".mf-prompt strong")?.textContent,
    hidden: document.querySelector(".mf-prompt").hidden,
  }));
  record("setPrompt draws the question with MathLive's static renderer", promptReply.ok && promptState.formulas === 2 && promptState.bold === "in its simplest form" && !promptState.hidden, JSON.stringify(promptState));
  const heightsAfterPrompt = await messagesOfKind(page, "heightChanged");
  record("a taller page reports heightChanged", heightsAfterPrompt.length > 0 && heightsAfterPrompt.at(-1).height === (await contentHeight(page)), JSON.stringify(heightsAfterPrompt.at(-1)));

  const fontsLoaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return ["KaTeX_Main", "KaTeX_Math"].every((family) => document.fonts.check(`20px ${family}`));
  });
  record("MathLive's fonts load from the page's own files", fontsLoaded);
  await shoot(page, "prompt");

  // Typing with the real keyboard.
  await clearMessages(page);
  await page.click("math-field");
  await page.keyboard.type("x+1");
  await pause(150);
  const typedValue = await fieldValue(page);
  const focusMessages = await messagesOfKind(page, "focusChanged");
  const valueMessages = await messagesOfKind(page, "valueChanged");
  record("clicking the field reports the focus", focusMessages.at(-1)?.isFocused === true, JSON.stringify(focusMessages));
  record("typing reports each change with the LaTeX and MathLive's ASCIIMath", typedValue === "x+1" && valueMessages.at(-1)?.latex === "x+1" && valueMessages.at(-1)?.asciiMath === "x+1" && valueMessages.at(-1)?.isEmpty === false, `${valueMessages.length} messages, last ${JSON.stringify(valueMessages.at(-1))}`);
  await page.keyboard.press("Enter");
  await pause(100);
  const submitted = await messagesOfKind(page, "submit");
  record("Return submits the answer", submitted.length === 1 && submitted[0].latex === "x+1" && submitted[0].asciiMath === "x+1", JSON.stringify(submitted));
  record("Return doesn't also add a line or change the answer", (await fieldValue(page)) === "x+1");
  await shoot(page, "typed");

  // The maths keyboard.
  await send(page, { kind: "clear" });
  await clearMessages(page);
  const heightBeforeKeyboard = await contentHeight(page);
  await page.click(".mf-keyboard-toggle");
  await pause(200);
  const keyboardState = await page.evaluate(() => ({ visible: !document.querySelector(".mf-keyboard").hidden, keys: document.querySelectorAll(".mf-key").length, pressed: document.querySelector(".mf-keyboard-toggle").getAttribute("aria-pressed") }));
  const heightWithKeyboard = await contentHeight(page);
  const keyboardHeightMessages = await messagesOfKind(page, "heightChanged");
  record("the keyboard button opens the maths keyboard and the page grows", keyboardState.visible && keyboardState.pressed === "true" && heightWithKeyboard > heightBeforeKeyboard + 100 && keyboardHeightMessages.at(-1)?.height === heightWithKeyboard, `${heightBeforeKeyboard} → ${heightWithKeyboard} pt, ${keyboardState.keys} keys`);
  record("the field keeps the focus while the keyboard opens", await page.evaluate(() => document.activeElement?.tagName === "MATH-FIELD"));
  await shoot(page, "keyboard");

  await page.keyboard.type("1");
  await page.click('.mf-key[data-key="fraction"]');
  await pause(100);
  record("the fraction key turns what's before the caret into the numerator", (await fieldValue(page)) === "\\frac{1}{\\placeholder{}}", await fieldValue(page));
  await page.keyboard.press("Enter");
  await pause(100);
  const blockedNote = await page.evaluate(() => (document.querySelector(".mf-note").hidden ? null : document.querySelector(".mf-note").textContent));
  record("an answer with an empty box isn't submitted; the page says why", (await messagesOfKind(page, "submit")).length === 0 && blockedNote === "Fill in the empty box first.", String(blockedNote));
  await page.keyboard.type("2");
  await pause(100);
  // MathLive's own LaTeX for ½ is the compact \frac12; the page sends it braced.
  record("typing goes into the empty box", (await fieldValue(page)) === "\\frac12", await fieldValue(page));
  record("typing again hides the note", await page.evaluate(() => document.querySelector(".mf-note").hidden));
  await page.click(".mf-check");
  await pause(100);
  const checkSubmits = await messagesOfKind(page, "submit");
  record("Check submits like Return, with MathLive's compact \\frac12 braced", checkSubmits.length === 1 && checkSubmits[0].latex === "\\frac{1}{2}" && checkSubmits[0].asciiMath === "(1)/(2)", JSON.stringify(checkSubmits));

  await send(page, { kind: "clear" });
  await page.click("math-field");
  for (const keyName of ["square-root", "pi"]) await page.click(`.mf-key[data-key="${keyName}"]`);
  await pause(100);
  record("keys insert into the box they're in: √π", (await fieldValue(page)) === "\\sqrt{\\pi}", await fieldValue(page));
  await send(page, { kind: "clear" });
  await page.click("math-field");
  await page.keyboard.type("x");
  for (const keyName of ["power"]) await page.click(`.mf-key[data-key="${keyName}"]`);
  await page.keyboard.type("2");
  await page.keyboard.press("ArrowRight");
  await page.click('.mf-key[data-key="less-or-equal"]');
  await page.keyboard.type("4");
  await pause(100);
  record("power and ≤ from the keyboard: x^2 ≤ 4", (await fieldValue(page)) === "x^2\\le4", await fieldValue(page));

  await send(page, { kind: "clear" });
  await page.click("math-field");
  await page.click('.mf-key[data-key="matrix-2"]');
  await page.keyboard.type("1");
  await page.click('.mf-key[data-key="add-row"]');
  await pause(100);
  const matrixValue = await fieldValue(page);
  const matrixRows = (matrixValue.match(/\\\\/g) ?? []).length + 1;
  record("the matrix key makes a 2×2 matrix and + row adds a third row", matrixValue.startsWith("\\begin{pmatrix}1") && matrixRows === 3, matrixValue);
  await shoot(page, "keyboard-matrix");

  await send(page, { kind: "clear" });
  await page.click("math-field");
  await page.keyboard.type("ab");
  await page.click('.mf-key[data-key="left"]');
  await page.click('.mf-key[data-key="delete"]');
  await pause(100);
  record("← and ⌫ edit like the arrow and delete keys", (await fieldValue(page)) === "b", await fieldValue(page));

  await page.click(".mf-keyboard-toggle");
  await pause(150);
  record("the keyboard button closes it again", await page.evaluate(() => document.querySelector(".mf-keyboard").hidden));

  // The app's commands.
  await clearMessages(page);
  const setValueReply = await send(page, { kind: "setValue", latex: "\\sqrt{2}" });
  await pause(150);
  record("setValue puts the answer in without echoing a valueChanged", setValueReply.ok && (await fieldValue(page)) === "\\sqrt{2}" && (await messagesOfKind(page, "valueChanged")).length === 0);

  await send(page, { kind: "showFeedback", result: "wrong", text: "Not quite: $\\sqrt{2}$ is about $1.41$, check your *working*." });
  await pause(150);
  const wrongState = await page.evaluate(() => ({
    tinted: document.querySelector(".mf-field-well").classList.contains("has-feedback-wrong"),
    shown: !document.querySelector(".mf-feedback").hidden,
    formulas: document.querySelectorAll(".mf-feedback .ML__latex").length,
    spokenTitle: document.querySelector(".mf-feedback .mf-sr-only")?.textContent,
  }));
  record("showFeedback tints the field and shows its text with maths", wrongState.tinted && wrongState.shown && wrongState.formulas === 2 && wrongState.spokenTitle === "Not quite: ", JSON.stringify(wrongState));
  await shoot(page, "feedback-wrong");
  await send(page, { kind: "showFeedback", result: "almost", text: "Almost: simplify the fraction." });
  await pause(100);
  await shoot(page, "feedback-almost");
  await send(page, { kind: "showFeedback", result: "correct", text: "Right: $x + 1$." });
  await pause(100);
  await shoot(page, "feedback-correct");
  await page.click("math-field");
  await page.keyboard.type("1");
  await pause(150);
  const afterEdit = await page.evaluate(() => ({ tinted: document.querySelector(".mf-field-well").className.includes("has-feedback"), shown: !document.querySelector(".mf-feedback").hidden }));
  record("editing a checked answer takes the field's colour away and keeps the words to read", !afterEdit.tinted && afterEdit.shown, JSON.stringify(afterEdit));

  await clearMessages(page);
  await send(page, { kind: "setDisabled", disabled: true });
  await page.keyboard.press("Enter");
  await page.click(".mf-check");
  await page.click(".mf-dont-know");
  await pause(100);
  const disabledState = await page.evaluate(() => ({ readOnly: document.querySelector("math-field").readOnly, buttonsDisabled: [...document.querySelectorAll("button")].every((button) => button.disabled) }));
  record("setDisabled makes the field read-only and stops submits and buttons", disabledState.readOnly && disabledState.buttonsDisabled && (await messagesOfKind(page, "submit")).length === 0 && (await messagesOfKind(page, "dontKnow")).length === 0, JSON.stringify(disabledState));
  await shoot(page, "disabled");
  await send(page, { kind: "setDisabled", disabled: false });
  await page.click(".mf-dont-know");
  await pause(50);
  record("I don't know tells the app", (await messagesOfKind(page, "dontKnow")).length === 1);

  await send(page, { kind: "clear" });
  await page.click(".mf-check");
  await pause(50);
  record("an empty answer isn't submitted", (await messagesOfKind(page, "submit")).length === 0 && (await page.evaluate(() => document.querySelector(".mf-note").textContent)) === "Type an answer first.");

  const refusals = await Promise.all([
    send(page, { v: 2, kind: "focus" }),
    send(page, { kind: "explode" }),
    send(page, { kind: "showFeedback", result: "great" }),
  ]);
  record("bad commands are refused with a reason, not half-done", refusals.every((reply) => reply.ok === false && reply.error.length > 0), refusals.map((reply) => reply.error).join(" | "));
  const expectedRefusalErrors = problems.filter((problem) => problem.includes("refused a command"));
  const otherProblems = problems.filter((problem) => !problem.includes("refused a command"));
  record("no errors and no failed requests on the page", otherProblems.length === 0 && expectedRefusalErrors.length === 3, otherProblems.join(" | "));
  record("nothing is fetched from outside the page's own files (no CDN)", outsideRequests.length === 0, outsideRequests.join(", "));
  await page.close();

  // 2. Embedded in the practice card: the card shows "I don't know" and the words.
  const embedded = await openFieldPage("?embedded=1", 520);
  await send(embedded.page, { kind: "setPrompt", markdown: "Solve for $x$: $3x - 7 = 11$" });
  await send(embedded.page, { kind: "setValue", latex: "x=6" });
  await send(embedded.page, { kind: "showFeedback", result: "correct", text: "Right: $3 \\times 6 - 7 = 11$" });
  await pause(200);
  const embeddedState = await embedded.page.evaluate(() => ({
    footerShown: getComputedStyle(document.querySelector(".mf-footer")).display !== "none",
    feedbackShown: !document.querySelector(".mf-feedback").hidden,
    tinted: document.querySelector(".mf-field-well").classList.contains("has-feedback-correct"),
  }));
  record("embedded, the page keeps the tint but leaves the words and I don't know to the card", !embeddedState.footerShown && !embeddedState.feedbackShown && embeddedState.tinted, JSON.stringify(embeddedState));
  await shoot(embedded.page, "embedded-correct");
  await embedded.page.close();

  // 3. As narrow as a card in the island.
  const narrow = await openFieldPage("?demo=1", 400);
  await narrow.page.click(".mf-keyboard-toggle");
  await pause(200);
  const keyOverflow = await narrow.page.evaluate(() => [...document.querySelectorAll(".mf-key")].filter((key) => key.scrollWidth > key.clientWidth + 1).map((key) => key.dataset.key));
  record("at 400 pt every key's label fits its key", keyOverflow.length === 0, keyOverflow.join(", "));
  await shoot(narrow.page, "narrow-demo-keyboard");
  await narrow.page.close();

  // 4. The prompt-only page: no field; a question on its own; formulas for the app to photograph.
  const promptOnly = await openFieldPage("?promptOnly=1", 520);
  const promptOnlyReady = (await messagesOfKind(promptOnly.page, "ready"))[0];
  const promptOnlyParts = await promptOnly.page.evaluate(() => ({
    fields: document.querySelectorAll("math-field").length,
    buttons: document.querySelectorAll("button").length,
    keyboards: document.querySelectorAll(".mf-keyboard").length,
  }));
  record("prompt-only: ready, with no field, buttons or keyboard", promptOnlyReady?.protocolVersion === 1 && promptOnlyParts.fields === 0 && promptOnlyParts.buttons === 0 && promptOnlyParts.keyboards === 0, JSON.stringify({ promptOnlyReady, promptOnlyParts }));
  const promptOnlyFonts = await promptOnly.page.evaluate(() => ["KaTeX_Main", "KaTeX_Math"].every((family) => document.fonts.check(`20px ${family}`)));
  record("prompt-only: MathLive's main fonts are loaded before ready", promptOnlyFonts);

  await clearMessages(promptOnly.page);
  const promptOnlyReply = await send(promptOnly.page, { kind: "setPrompt", markdown: "Which of these equals $\\dfrac{x^2-1}{x-1}$ when $x \\ne 1$?\n\n$$x + 1$$" });
  await pause(300);
  const promptOnlyPrompt = await promptOnly.page.evaluate(() => ({ formulas: document.querySelectorAll(".mf-prompt .ML__latex").length, display: document.querySelectorAll(".mf-prompt .prompt-display-math").length }));
  const promptOnlyHeights = await messagesOfKind(promptOnly.page, "heightChanged");
  record(
    "prompt-only: setPrompt draws the question, sized to its content, and reports the height",
    promptOnlyReply.ok && promptOnlyPrompt.formulas === 3 && promptOnlyPrompt.display === 1 && promptOnlyHeights.at(-1)?.height === (await contentHeight(promptOnly.page)),
    JSON.stringify({ promptOnlyPrompt, height: promptOnlyHeights.at(-1) }),
  );
  await shoot(promptOnly.page, "prompt-only-question");

  const fieldCommandReplies = await Promise.all([
    send(promptOnly.page, { kind: "focus" }),
    send(promptOnly.page, { kind: "setValue", latex: "x" }),
    send(promptOnly.page, { kind: "showFeedback", result: "correct", text: "Right" }),
  ]);
  record("prompt-only: the answer field's commands are refused with a reason", fieldCommandReplies.every((reply) => reply.ok === false && /prompt-only/.test(reply.error)), fieldCommandReplies.map((reply) => reply.error).join(" | "));
  await send(promptOnly.page, { kind: "setPrompt", markdown: null });
  await pause(150);
  record("prompt-only: an empty prompt hides the question", await promptOnly.page.evaluate(() => document.querySelector(".mf-prompt").hidden));

  // Formulas one at a time, as the app's renderer sends them; each picture is cut from the reported rect.
  const formulas = [
    { requestId: "inline-polynomial", latex: "x^2-5x+6", isDisplay: false, fontSize: 30 },
    { requestId: "inline-fraction", latex: "\\frac{x^2-1}{x-1}", isDisplay: false, fontSize: 30 },
    { requestId: "display-integral", latex: "\\int_0^1 f(x)\\,dx", isDisplay: true, fontSize: 30 },
    { requestId: "choice-root", latex: "2\\sqrt{18}", isDisplay: true, fontSize: 32 },
    { requestId: "arrow", latex: "\\overrightarrow{AB}", isDisplay: false, fontSize: 30 },
    { requestId: "matrix", latex: "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", isDisplay: true, fontSize: 30 },
  ];
  await clearMessages(promptOnly.page);
  const rendered = [];
  for (const formula of formulas) {
    const reply = await send(promptOnly.page, { v: 1, kind: "renderMath", ...formula });
    await promptOnly.page.waitForFunction((requestId) => (window.cognifyMathFieldMessages ?? []).some((message) => message.requestId === requestId), { timeout: 5000 }, formula.requestId);
    const message = (await messages(promptOnly.page)).find((posted) => posted.requestId === formula.requestId);
    rendered.push({ formula, reply, message });
    if (message?.kind === "mathRendered") {
      await promptOnly.page.screenshot({ path: path.join(outputDirectory, `mathfield-render-${formula.requestId}.png`), clip: { x: message.x, y: message.y, width: message.width, height: message.height }, omitBackground: true });
    }
  }
  const renderProblems = rendered.filter(({ reply, message, formula }) => {
    if (!reply.ok || message?.kind !== "mathRendered") return true;
    const isWhole = [message.x, message.y, message.width, message.height].every(Number.isInteger);
    const roomy = message.width > formula.fontSize * 0.8 && message.height > formula.fontSize * 1.2 && message.width < formula.fontSize * 30;
    const baselineInside = message.baseline > 0 && message.baseline < message.height;
    return !(isWhole && roomy && baselineInside && message.spokenText.length > 0);
  });
  record(
    "prompt-only: renderMath draws each formula and reports a whole-number rect round it with its baseline and spoken text",
    renderProblems.length === 0,
    renderProblems.length ? JSON.stringify(renderProblems) : rendered.map(({ message }) => `${message.requestId} ${message.width}×${message.height} baseline ${message.baseline}`).join("; "),
  );
  const arrow = rendered.find(({ formula }) => formula.requestId === "arrow")?.message;
  record("prompt-only: a stretchy arrow's wide drawing doesn't blow up the rect", arrow?.kind === "mathRendered" && arrow.width < 300, JSON.stringify(arrow));
  const ink = await promptOnly.page.evaluate(() => {
    const stage = document.querySelector(".mp-stage");
    return { color: getComputedStyle(stage).color, background: getComputedStyle(stage).backgroundColor, bodyBackground: getComputedStyle(document.body).backgroundColor };
  });
  record("prompt-only: formulas are drawn in black on nothing (the app uses them as masks)", ink.color === "rgb(0, 0, 0)" && ink.background === "rgba(0, 0, 0, 0)" && ink.bodyBackground === "rgba(0, 0, 0, 0)", JSON.stringify(ink));

  await clearMessages(promptOnly.page);
  await send(promptOnly.page, { kind: "renderMath", requestId: "unknown-command", latex: "\\notacommand{x}" });
  await promptOnly.page.waitForFunction(() => (window.cognifyMathFieldMessages ?? []).some((message) => message.requestId === "unknown-command"), { timeout: 5000 });
  const failed = (await messagesOfKind(promptOnly.page, "mathFailed"))[0];
  record("prompt-only: LaTeX MathLive can't read is reported as mathFailed (the app keeps its text)", failed?.requestId === "unknown-command" && /unknown-command/.test(failed.error), JSON.stringify(failed));

  // Two renderMath commands sent at once are drawn one after the other: both are answered, in order.
  await clearMessages(promptOnly.page);
  await Promise.all([
    send(promptOnly.page, { kind: "renderMath", requestId: "first", latex: "a^2+b^2", fontSize: 20 }),
    send(promptOnly.page, { kind: "renderMath", requestId: "second", latex: "c^2", fontSize: 20 }),
  ]);
  await promptOnly.page.waitForFunction(() => (window.cognifyMathFieldMessages ?? []).filter((message) => message.kind === "mathRendered").length === 2, { timeout: 5000 });
  const order = (await messagesOfKind(promptOnly.page, "mathRendered")).map((message) => message.requestId);
  record("prompt-only: formulas sent together are drawn one at a time, in order", order.join(",") === "first,second", order.join(","));

  const promptOnlyOtherProblems = promptOnly.problems.filter((problem) => !problem.includes("refused a command"));
  record("prompt-only: no errors, no failed requests, nothing fetched from outside", promptOnlyOtherProblems.length === 0 && promptOnly.outsideRequests.length === 0, [...promptOnlyOtherProblems, ...promptOnly.outsideRequests].join(" | "));
  await promptOnly.page.close();

  // 5. The answer field's page refuses renderMath (it has no stage).
  const fieldForRefusal = await openFieldPage("?embedded=1", 400);
  const renderOnField = await send(fieldForRefusal.page, { kind: "renderMath", requestId: "nope", latex: "x" });
  record("the answer field's page refuses renderMath with a reason", renderOnField.ok === false && /prompt-only/.test(renderOnField.error), renderOnField.error);
  await fieldForRefusal.page.close();
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed. Pictures: ${outputDirectory}/mathfield-*.png`);
process.exit(failed.length === 0 ? 0 : 1);
