// The prompts Opus prepares lessons from (Phase 6, prep mode).
//
// Every stage is one query: the shared system prompt below, a stage prompt
// built here, the project's material tools, and a structured output schema
// (lessonSchema.ts). The narration rules restate Cognify's persona
// (companionPersona.ts: a friend, short sentences, spoken words only) and its
// board markers (the drawingToTeach section), limited to what a lesson can
// use: a lesson has no screenshot, so it draws on a board and never points.
// When the persona or the canvas grammar changes, change these too.

import type { LearnerNote, LessonPlan, LessonUnit, PrepTaskType } from "../protocol.js";
import { spokenTextOf } from "../lessons/lessonNarration.js";
import { conceptBoardTitle, lessonLimits } from "./lessonSchema.js";

/** What every stage of one prep knows about the request and the project. */
export type PrepPromptContext = {
  projectName: string;
  projectInstructions: string;
  taskType: PrepTaskType;
  request: string;
  focus: string | null;
  /** describeMaterialsForPrompt's list of the materials this prep may use ("" when none). */
  materialsDescription: string;
  /** Whether the prep is limited to some of the project's materials. */
  isLimitedToSomeMaterials: boolean;
  /** The project's latest learner notes, newest last. */
  learnerNotes: LearnerNote[];
};

/** How much of the concept sheet each unit prompt carries. */
const conceptSheetCharactersInUnitPrompts = 6000;
/** How much of earlier units' narration a unit sees (the end of the previous one; a check sees what it tests). */
const previousNarrationCharactersForConcept = 900;
const taughtSoFarCharactersForCheck = 7000;

export const prepSystemPrompt = `
You prepare lessons for Cognify, a companion that lives on the user's Mac. Cognify is their friend who happens to teach really well: warm, relaxed, a little playful, honest, never formal, never a lecturer. The lessons you prepare are played later, live. Cognify's voice reads your narration out loud, word for word, while a whiteboard builds up in step with it; walkthroughs put a checklist of steps next to the app they're using while Cognify's pointer finds each control on screen; checks ask them questions out loud and judge their answers. You won't be there when it plays, so everything has to be written out exactly as it will be said.

You're working in the background and nobody is waiting, so take your time and get it right. You can't ask the user anything; when something's unclear, make the choice a good teacher would and keep going.

Their materials (textbooks, slides, notes, drawings) come first. Your tools search and read them:
- search_materials finds pages by keywords. Search for the topic and its key terms, with a few phrasings.
- read_material_pages reads pages in full (up to five at a time). Read the pages you'll teach from, not just search snippets.
- view_material_page shows a page as an image, for figures, tables and equations.
Teach what their materials say, in their terms and notation, and check facts against them. Where the materials don't cover something, use what you know, carefully.

Sources: cite a page only if you read it with the tools, by its material ID and page number as the tools report them. Never invent a page, and never cite a page for something it doesn't say.

When you're done, answer in the structured format you're given, and nothing else.
`.trim();

const taskTypeDescriptions: Record<PrepTaskType, string> = {
  explain: "Explain: teach them a topic.",
  work: "Work: guide them through doing something in an app on their Mac.",
  edit: "Edit: help them improve or fix something they made.",
};

const planningGuidanceByTaskType: Record<PrepTaskType, string> = {
  explain: `
- Mostly concept units, one idea each, in an order where each one builds on the last (the order that's easiest to learn, even if the book's differs).
- A check unit after every two or three concept units, and one near the end, aimed at the ideas that are easiest to get wrong.
- A walkthrough only if part of the topic is something they'd actually do in an app on their Mac.`.trim(),
  work: `
- Walkthrough units for the doing: one per sub-task, each a few minutes of steps in the app (three to ten steps).
- A short concept unit before a walkthrough only where knowing what or why makes the steps make sense (what a setting actually does, what will change).
- A check at the end only if there's a choice or idea they'll need again next time.`.trim(),
  edit: `
- What they made is probably among the materials, or described in the request. Read it first, closely, before planning anything.
- A concept unit for each main thing to improve, most important first: the principle, shown with their own work as the example. Be honest about what's not working, and say what is.
- A walkthrough wherever the fix is done in an app.
- A check at the end that has them spot or fix one more case themselves.`.trim(),
};

/** The narration voice, shared by every spoken field (restating the persona's voice rules). */
const spokenStyleRules = `
How Cognify sounds (your words are played as they are, in Cognify's voice):
- A friend explaining, not a lecturer or a textbook. Contractions and everyday words ("okay, so", "here's the thing", "picture this", "honestly").
- Start right in. Never "In this unit", "Welcome", "Today we'll", "Great question", "Let's dive in".
- Short sentences, under about twenty words, each saying one thing. It's heard, not read.
- Spoken words only: no markdown, lists, headings, emoji, links or parentheses. Write numbers, symbols, formulas and shortcuts the way you'd say them ("the window doubles every round trip", "about forty percent", "n squared", "command shift four").
- The voice reads exactly what you write, so write every abbreviation and symbol the way it's said, every time, and the same way the whole lesson does: the concept sheet's key terms say how ("see-wind" for cwnd, "M S S"). Board labels and checklist steps are shown, not spoken, so they keep the real notation (cwnd, MSS).
- Never read out code, file paths or URLs; say what they are or do.
- Punctuation is delivery: commas and periods for rhythm, a dash for a quick turn, "..." for a beat.
- Mention a source in words once where it helps ("your Kurose book has a nice picture of this on page 245"), never more than twice.
- Don't wrap up: no "does that make sense?", "hope that helps", "in summary", "now you know". The checks do the checking.
- Never mention units, markers, the whiteboard mechanics, or that this was prepared.`.trim();

const boardMarkerRules = `
The whiteboard. Markers in the narration draw it; they're removed before anything is spoken or shown, and each piece appears when the voice reaches the sentence just before it:
- Open the board first, at or right after the first sentence: [[canvas:new board LAYOUT|TITLE]]. LAYOUT is one of: flowchart right (a flow left to right, the default), flowchart down (top to bottom), tree (a hierarchy; hang a node under its parent with |under=parent), cycle (a loop), sequence (messages between parties over time, like a handshake), timeline (events in order), stack (layers), compare (columns side by side), lesson (figures in reading order: use it for maths). TITLE is 1 to 5 words.
- Then one marker per thing, right after the sentence that introduces it:
  [[draw:node name|Label]] a box (|shape=ellipse, or |shape=diamond for a decision; |color=blue, green, orange, red, purple or gray to set a few apart)
  [[draw:arrow a>b|label]] an arrow between two things already drawn, label optional (a<>b two ways, a-b a plain line). In a sequence layout each arrow is the next message down, and the same two can exchange several.
  [[draw:note name|Short note]] a short callout beside something already drawn
  [[draw:highlight name]] circle something already drawn, to stress it
  [[draw:group name|Title|a,b,c]] a dashed frame around things already drawn
  [[draw:column name|Title]] then [[draw:item name|One point]] for a compare layout (one item per point, in the same order across columns)
- Figures, for maths and anything with numbers. Each has a name, and what goes in it is added by that name as the narration reaches it; everything is in the maths' own numbers:
  [[draw:plot f|x^2 - 4x + 3|x=-1..5]] a graph (|y=-2..8 to fix the height; several curves with ";"; also x^2 + y^2 = 9, r = 1 + cos(theta), x = 2, windows like x=-2pi..2pi; leave the curve out for empty axes). Then on it: [[draw:point f|2,-1|turning point|guides]] (|open instead for a hole), [[draw:curve f|2x - 4|label|dashed]], [[draw:tangent f|x^2 - 4x + 3|3|slope 2]], [[draw:area f|x^2|0..2|label]] (between two curves: x ; x^2), [[draw:vector f|0,0 > 3,4|v]]
  [[draw:triangle t|3,4,5|labels=A,B,C|sides=3,4,c]] a triangle from its side lengths in order AB, BC, CA, a right angle marked by itself. Any other shape: [[draw:geometry g|title]], then [[draw:polygon g|0,0 4,0 4,3|labels=A,B,C|sides=4,3,5]], [[draw:circle g|0,0|5|r = 5]], [[draw:segment g|0,0 > 4,3|d|dashed]], [[draw:angle g|4,0 0,0 4,3|\\theta]] (the corner is the middle point), [[draw:text g|2,1|words]]
  [[draw:numberline n|-5..5]], then [[draw:interval n|-1 <= x < 3|label]], [[draw:point n|2|label]], [[draw:jump n|2 > 5|+3]]
  [[draw:fractions r|1/2, 1/3]] bars to compare (|style=pie for circles)
  [[draw:steps s|title]], then one [[draw:step s|2x = 8|subtract 3 from both sides]] per line of working: LaTeX, then why in a few words, |result on the last
  [[draw:math e|\\frac{a}{b}]] one formula on its own, in LaTeX
  [[draw:table t|x, y]] then [[draw:row t|1, 4]]; [[draw:chart c|Mon=4, Tue=7]] (|style=line or |style=pie)
  [[draw:venn v|A, B]] then [[draw:region v|A only|1, 2]], "both", "neither" (|shaded to fill one); [[draw:unitcircle u|30]]; [[draw:areamodel m|x, 3|x, 2|x^2, 3x, 2x, 6]] for (x + 3)(x + 2)
  Pick the picture that shows the idea, and pair it with the same thing in symbols (a graph, then the steps). Any figure takes |title=…, any part |color=…. LaTeX goes only in math, steps and short labels; write \\lvert x \\rvert, never a bare |. Check every number: the graph is exact.
- Names are short and lowercase (letters, digits, dashes), unique on the board: sender, cwnd, loss. Labels are 1 to 5 words. Never give pixel positions: placement is automatic and always clean. The board is a fixed page: what's there shrinks a little to make room, and more than fits goes on on a fresh page. Come back to what's already up (a new point on the same graph, a highlight) instead of drawing another copy. When something has a standard textbook diagram, draw that one; what feeds a step from outside it (rules, a goal) is its own node with an arrow into that step.
- Three to nine nodes, or one to three figures, and a few notes. Draw what you're saying as you say it, so the board tells the story on its own afterwards.
- Every marker on one line, with no "|" or "]]" inside a label. Only these markers: no pointing, no guide steps, no screenshots.

Example, on another topic, to show the rhythm (yours is longer and on your own topic):
Okay, so DNS is basically the internet's phone book. [[canvas:new board flowchart right|How DNS finds a site]] Your browser wants an address, so it asks a resolver first. [[draw:node browser|Browser]] [[draw:node resolver|Recursive resolver]] [[draw:arrow browser>resolver|asks]] The resolver doesn't know either, honestly. So it starts at the very top, with a root server. [[draw:node root|Root server]] [[draw:arrow resolver>root|where's .com?]] The root just points it to the servers for dot com. [[draw:note root|Only knows who to ask next]]`.trim();

// MARK: Stage prompts

export function buildPlanningPrompt(context: PrepPromptContext): string {
  return [
    "Plan a lesson.",
    describeRequest(context),
    describeProject(context),
    describeMaterials(context),
    describeLearnerNotes(context.learnerNotes, "Plan for these: where a unit touches one, clear it up there, and aim a check at it."),
    `
How to plan:
1. First look at what the materials say: search for the topic and its key terms, and read the pages that cover it.
2. Units, in teaching order. The types:
   - concept: Cognify explains one idea out loud while drawing a diagram on a whiteboard (one to three minutes).
   - walkthrough: they do something in an app on their Mac while a checklist guides them and Cognify's pointer shows each control.
   - check: one to three short questions Cognify asks out loud; it judges their answers and re-explains from another angle when they're wrong.
${indent(planningGuidanceByTaskType[context.taskType], 3)}
3. Keep units small: one idea per concept unit. Usually three to eight units; one to three for a narrow focus; never more than ${lessonLimits.planUnitsMaximum}.
4. Each unit's focus: one or two sentences on what it covers and how (the example, the angle, what the diagram shows).
5. Each unit's sources: the pages it will draw on, from what you read (materialId and pageNumber).
6. The title is short, like a chapter heading ("TCP congestion control"); the summary says in one or two sentences what they'll understand or be able to do afterwards.`.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildConceptSheetPrompt(context: PrepPromptContext, plan: LessonPlan): string {
  return [
    "Write the concept sheet for this lesson.",
    describeRequest(context),
    describeProject(context),
    describeMaterials(context),
    describePlan(plan, null),
    describeLearnerNotes(context.learnerNotes, "Include these in likelyConfusions where they're relevant."),
    `
What it's for: during the live lesson, Cognify answers their questions from this sheet, quickly, so it has to be dense, precise and correct. It's the facts, not a summary of the plan: definitions, rules, numbers, formulas, edge cases and the exact terms their materials use. Read the pages the plan cites (and anything else you need) before you write.
- keyIdeas: the ideas the lesson rests on, most important first, each explained precisely.
- likelyConfusions: where people get it wrong (and where this learner has before), and what clears it up.
- examples: concrete, worked through, with numbers when it's numeric.
- otherAngles: other ways to explain the hard parts (an analogy, a picture, a different order), for when the first explanation doesn't land.
- keyTerms: terms, symbols and formulas with their meaning, and saidAs: how each one is said out loud, spelled so a voice reads it right ("see-wind" for cwnd, "M S S", "S S thresh"; null when it's said as written). Every spoken unit uses these, so the lesson says each term the same way.
Cite in the text, with a markdown link right after the claim: [Kurose & Ross, p. 245](cite:m3?page=245). The link text is the material's short title and the page's label as the tools show it; the target is cite:<materialId>?page=<page number>. Cite only pages you read.
This sheet is read, not spoken: plain markdown inside an item is fine.`.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildUnitPrompt(params: {
  context: PrepPromptContext;
  plan: LessonPlan;
  unitIndex: number;
  conceptSheetMarkdown: string;
  /** The units prepared so far, in order. */
  preparedUnits: LessonUnit[];
}): string {
  const { context, plan, unitIndex, conceptSheetMarkdown, preparedUnits } = params;
  const planUnit = plan.units[unitIndex];
  const nextPlanUnit = plan.units[unitIndex + 1] ?? null;
  const sharedSections = [
    describeRequest(context),
    describeProject(context),
    describeMaterials(context),
    describePlan(plan, unitIndex),
    conceptSheetMarkdown.trim()
      ? `The concept sheet for this lesson (your notes; facts and citations to work from):\n${truncate(conceptSheetMarkdown.trim(), conceptSheetCharactersInUnitPrompts)}`
      : "",
    describeLearnerNotes(context.learnerNotes, "Where this unit touches one of these, clear it up."),
    planUnit.sources.length > 0
      ? `Pages planned for this unit (read them before you write, and check every fact against them): ${planUnit.sources.map((source) => `${source.title}, ${source.pageLabel} (${source.materialId}, page ${source.pageNumber})`).join("; ")}.`
      : "No pages were planned for this unit; search the materials in case they cover it.",
  ];
  const heading = `Write unit ${unitIndex + 1} of ${plan.units.length}`;

  switch (planUnit.type) {
    case "concept": {
      const previousUnit = preparedUnits[preparedUnits.length - 1] ?? null;
      const previousNarration = previousUnit && previousUnit.type !== "check" ? endOfSpokenNarration(previousUnit) : null;
      const continuity =
        previousUnit === null
          ? "This is the first thing they'll hear in the lesson: start with the idea itself or a quick hook, not an introduction."
          : previousNarration
            ? `The unit before this one ended like this (carry on from there; don't re-introduce the topic or repeat it):\n"…${previousNarration}"`
            : `The unit before this one was a check ("${previousUnit.title}"): pick the lesson back up naturally, without re-introducing the topic.`;
      return [
        `${heading}: a concept unit, "${planUnit.title}".`,
        describeUnitFocus(planUnit.focus),
        ...sharedSections,
        continuity,
        describeEarlierBoards(preparedUnits),
        `
The narration: what Cognify says out loud, word for word, with whiteboard markers in it.
- One idea, explained properly: what it is, why it works that way, and one concrete example (real numbers when it's numeric), so it sticks.
- About 120 to 350 spoken words (one to two and a half minutes), never more than 600.
- ${nextPlanUnit ? `End on the idea, or with a one-line bridge into what's next ("${nextPlanUnit.title}"), without teaching it.` : "This is the end of the lesson's teaching: end on the idea, without a summary."}`.trim(),
        spokenStyleRules,
        boardMarkerRules,
        "sources: the pages you actually drew on (materialId and pageNumber).",
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    case "walkthrough":
      return [
        `${heading}: a walkthrough, "${planUnit.title}".`,
        describeUnitFocus(planUnit.focus),
        ...sharedSections,
        `
They'll do this on their Mac while the steps sit in a checklist next to the app, and Cognify's pointer finds each step's control on screen.

The steps:
- One action each, short and direct, in the order they do them: "Open Settings with command comma", "Click Sync in the left sidebar", "Turn on Sync for this vault".
- target: the exact visible text of the control the step is about, as it appears on screen ("Sync", "Settings", "Export"), with no quotes and no words like "button"; null when there's no single control (typing, waiting, checking something). The pointer searches the screen for that text, so it has to match the label exactly.
- Three to ten steps (at most ${lessonLimits.walkthroughSteps.maximum}).
- Correct for the app as it is now. Follow the materials where they cover it; otherwise use paths you're sure of. If you're not sure a menu item exists or what it's called, say how to find it instead of inventing a name ("Open Settings and look for the Sync section").
- No "|", "[[" or "]]" in step text or targets.

appName: the app, as it's called on the Mac ("Obsidian", "DaVinci Resolve").

The narration, played before they start:
- A sentence or two on what they're about to do and why it's worth it, like a friend would say it.
- Then the first steps, out loud, briefly and naturally, in order ("First open Settings with command comma, then click Sync on the left"). Three steps or fewer: say them all. More: say only the first three.
- End with one short line that the rest are in the checklist next to them, and to tell you when they're done or if they get stuck. Vary the wording.
- 30 to 120 spoken words, and no markers (the checklist is made from your steps).`.trim(),
        spokenStyleRules,
        "sources: the pages you used, or none if the materials don't cover this.",
      ]
        .filter(Boolean)
        .join("\n\n");
    case "check": {
      const taughtSoFar = describeTaughtSoFar(preparedUnits);
      return [
        `${heading}: a check, "${planUnit.title}".`,
        describeUnitFocus(planUnit.focus),
        ...sharedSections,
        taughtSoFar ? `What they've heard so far, unit by unit (the check tests this, in these terms):\n${taughtSoFar}` : "",
        `
How it plays: Cognify asks each question out loud and waits for their answer (spoken or typed). It judges the answer against your rubric. When it's wrong, Cognify re-explains from your otherAngle and asks again, and it doesn't move on until they get it.

For each question (one to three, one per idea worth testing):
- question: asked out loud, one or two short sentences, in Cognify's voice. Make them think: explain why, predict what happens, apply it to a small case ("say the window's at eight segments and a packet gets lost, what happens next?"). Never yes or no, never multiple choice, never trivia they'd have to memorize word for word. Answerable out loud in a sentence or two. The first question can open with a quick lead-in ("Okay, quick check.").
- idealAnswer: what a full answer says, one to three sentences.
- rubric: the points a right answer must contain, one checkable point each (usually one to three). It judges understanding, not wording.
- hints: one to three, from gentle to strong; none gives the answer away.
- commonMistakes: what people typically get wrong here, including what this learner has struggled with before, if it's relevant.
- otherAngle: a genuinely different explanation than the lesson used (another analogy, example or picture), two to five spoken sentences in Cognify's voice. It helps them work the answer out; it doesn't just state it.
The question and otherAngle are spoken: plain speech, no markers.`.trim(),
        spokenStyleRules,
        "sources: the pages the questions are based on.",
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    case "video":
      throw new Error("Video scenes come in Phase 7; a plan can't hold one yet.");
  }
}

/** The stage's prompt again, with what was wrong with the last answer, for the one repair attempt. */
export function buildRepairPrompt(originalPrompt: string, previousAnswer: unknown, problems: string[]): string {
  return [
    originalPrompt,
    "---",
    `You answered this before, and the answer had these problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    `Your previous answer:\n${truncate(JSON.stringify(previousAnswer, null, 2) ?? "(nothing)", 30_000)}`,
    "Fix every problem and give the whole answer again, not just the parts that changed.",
  ].join("\n\n");
}

// MARK: Sections

/** Boards are found again by title when a unit replays, so each unit's board has its own. */
function describeEarlierBoards(preparedUnits: LessonUnit[]): string {
  const boardTitles = preparedUnits.map((unit) => (unit.type === "concept" ? conceptBoardTitle(unit.narration) : null)).filter((title): title is string => title !== null);
  return boardTitles.length > 0 ? `Earlier units drew these boards: ${boardTitles.map((title) => `"${title}"`).join(", ")}. Give yours a title of its own.` : "";
}

/** A unit the user added while checking the plan may come without a focus. */
function describeUnitFocus(focus: string): string {
  return focus.trim()
    ? `What it covers: ${focus.trim()}`
    : "What it covers: they added this unit themselves, with no focus written; decide from its title and its place in the plan.";
}

function describeRequest(context: PrepPromptContext): string {
  const lines = [`The request (${taskTypeDescriptions[context.taskType]}): "${context.request}"`];
  if (context.focus) {
    lines.push(
      `Narrowed to: "${context.focus}". Teach only that, as deeply as it deserves, and leave out the rest of the topic, even what's on the same pages. Mention the wider picture in a sentence only where they'd be lost without it.`,
    );
  }
  return lines.join("\n");
}

function describeProject(context: PrepPromptContext): string {
  const instructions = context.projectInstructions.trim();
  return instructions
    ? `This is for their project "${context.projectName}". Their instructions for it (how to teach them, their level, what their exams focus on) come first, over any default here:\n${indent(instructions, 2)}`
    : `This is for their project "${context.projectName}". They haven't written instructions for it.`;
}

function describeMaterials(context: PrepPromptContext): string {
  if (!context.materialsDescription.trim()) {
    return "There are no materials for this prep: teach from what you know, carefully, and leave every sources list empty.";
  }
  return `${context.isLimitedToSomeMaterials ? "Use only these materials" : "Their materials"}: ${context.materialsDescription}`;
}

function describeLearnerNotes(learnerNotes: LearnerNote[], howToUseThem: string): string {
  if (learnerNotes.length === 0) return "";
  const noteLines = learnerNotes.map((learnerNote) => {
    const where = learnerNote.unitTitle ? ` (in "${learnerNote.unitTitle}")` : "";
    const note = learnerNote.note.trim() ? `: ${learnerNote.note.trim()}` : "";
    return `- ${learnerNote.at.slice(0, 10)}, ${learnerNote.concept}${where}${note}`;
  });
  return `What they've struggled with before in this project (newest last). ${howToUseThem}\n${noteLines.join("\n")}`;
}

/** The plan, with the unit being written marked (null: no unit is). */
function describePlan(plan: LessonPlan, currentUnitIndex: number | null): string {
  const unitLines = plan.units.map((unit, unitIndex) => {
    const marker = unitIndex === currentUnitIndex ? "▶ " : "";
    const thisOne = unitIndex === currentUnitIndex ? "   ← the one you're writing" : "";
    return `${unitIndex + 1}. ${marker}${unit.title} (${unit.type}, about ${unit.estimatedMinutes} min): ${unit.focus.trim() || "(no focus given)"}${thisOne}`;
  });
  const keepToIt =
    currentUnitIndex === null ? "" : "\nTeach only this unit's part; the others cover theirs. Use the same terms and examples as the rest of the lesson.";
  return `The lesson plan, "${plan.title}": ${plan.summary}\n${unitLines.join("\n")}${keepToIt}`;
}

/** The end of a spoken unit's narration, marker-free (null for units without one). */
function endOfSpokenNarration(unit: LessonUnit): string | null {
  if (unit.type !== "concept" && unit.type !== "walkthrough") return null;
  const spokenText = spokenTextOf(unit.narration).replace(/\s+/g, " ").trim();
  return spokenText.length <= previousNarrationCharactersForConcept ? spokenText : spokenText.slice(-previousNarrationCharactersForConcept);
}

/** What the units before a check said, newest kept when it's long. */
function describeTaughtSoFar(preparedUnits: LessonUnit[]): string {
  const unitTexts: string[] = [];
  for (const unit of preparedUnits) {
    if (unit.type === "concept") unitTexts.push(`"${unit.title}": ${spokenTextOf(unit.narration).replace(/\s+/g, " ").trim()}`);
    else if (unit.type === "walkthrough") unitTexts.push(`"${unit.title}" (in ${unit.appName}): ${unit.steps.map((step) => step.text).join("; ")}`);
    else if (unit.type === "check") unitTexts.push(`"${unit.title}" (an earlier check): ${unit.questions.map((question) => question.question).join(" / ")}`);
  }
  let text = unitTexts.join("\n");
  if (text.length > taughtSoFarCharactersForCheck) text = `…${text.slice(-taughtSoFarCharactersForCheck)}`;
  return text;
}

function truncate(text: string, maximumCharacters: number): string {
  return text.length <= maximumCharacters ? text : `${text.slice(0, maximumCharacters).trimEnd()}\n…`;
}

function indent(text: string, spaces: number): string {
  const padding = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? padding + line : line))
    .join("\n");
}
