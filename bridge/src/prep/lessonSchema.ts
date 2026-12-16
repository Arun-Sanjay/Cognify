// The lesson format (Phase 6) as zod schemas, in two kinds:
//
// 1. What Opus fills in during prep (the structured output of each stage,
//    sent as `outputFormat: { type: "json_schema", schema: jsonSchemaFor(…) }`):
//      lessonPlanDraftSchema   the plan: title, summary, units (type, title, focus, sources, minutes)
//      conceptSheetSchema      the concept sheet's sections (rendered to concept-sheet.md)
//      conceptUnitSchema       { narration, sources }
//      walkthroughUnitSchema   { appName, narration, steps, sources }
//      checkUnitSchema         { questions, sources }
//    These leave out what the bridge fills in itself: unit IDs ("u1"…, from
//    the plan, stable through the user's edits), each unit's type and title
//    (the approved plan's), question IDs ("q1"…), and every source's title
//    and page label (looked up in the material index, so a citation can't
//    name a page that doesn't exist). Opus cites a source as
//    { materialId, pageNumber }.
//
// 2. The saved format, matching protocol.ts exactly: lessonPlanSchema
//    (plan.json, and the user's edited plan from approve_prep_plan) and
//    lessonSchema (lesson.json, which the user may edit by hand).
//
// validateLesson goes beyond the shapes: a concept narration's canvas markers
// must parse and open a board first, walkthrough steps must survive being
// turned into guide markers, and everything spoken must be plain speech.

import { z } from "zod";
import { describeFigure, figureTakes, type FigureSpec } from "../canvasFigures.js";
import { parseCanvasMarker, parseDrawMarker, type DrawMarker } from "../canvasMarkers.js";
import { countSpokenWords, scanNarrationMarkers } from "../lessons/lessonNarration.js";
import type {
  CheckUnit,
  ConceptUnit,
  Lesson,
  LessonPlan,
  LessonPlanUnit,
  LessonSourceReference,
  LessonUnit,
  VideoSceneUnit,
  WalkthroughUnit,
} from "../protocol.js";

// MARK: Limits (the prompts state the same numbers)

export const lessonLimits = {
  planUnitsMaximum: 12,
  conceptNarrationWords: { minimum: 25, maximum: 700 },
  walkthroughNarrationWords: { minimum: 10, maximum: 250 },
  walkthroughSteps: { minimum: 1, maximum: 15 },
  checkQuestions: { minimum: 1, maximum: 4 },
  conceptNodesMaximum: 12,
  /** guideMarkers.ts keeps 60 characters of a target. */
  stepTargetCharactersMaximum: 60,
  stepTextCharactersMaximum: 200,
  /** replyMarkers.ts gives up on a marker longer than these. */
  canvasMarkerCharactersMaximum: 300,
  drawMarkerCharactersMaximum: 600,
} as const;

// MARK: Saved format (protocol.ts)

export const lessonSourceReferenceSchema = z.object({
  materialId: z.string().min(1),
  title: z.string(),
  pageNumber: z.number().int().min(1),
  pageLabel: z.string(),
}) satisfies z.ZodType<LessonSourceReference>;

const lessonUnitTypeSchema = z.enum(["concept", "walkthrough", "check", "video"]);

export const lessonPlanUnitSchema = z.object({
  /** Empty for a unit the user just added in the plan editor: the runner gives it the next number. */
  unitId: z.string(),
  type: lessonUnitTypeSchema,
  title: z.string().trim().min(1).max(120),
  focus: z.string().max(2000),
  sources: z.array(lessonSourceReferenceSchema),
  estimatedMinutes: z.number().min(0).max(120),
}) satisfies z.ZodType<LessonPlanUnit>;

export const lessonPlanSchema: z.ZodType<LessonPlan> = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().max(2000),
  units: z.array(lessonPlanUnitSchema).min(1),
});

const savedConceptUnitSchema = z.object({
  unitId: z.string().min(1),
  type: z.literal("concept"),
  title: z.string().min(1),
  sources: z.array(lessonSourceReferenceSchema),
  narration: z.string().min(1),
}) satisfies z.ZodType<ConceptUnit>;

const savedWalkthroughUnitSchema = z.object({
  unitId: z.string().min(1),
  type: z.literal("walkthrough"),
  title: z.string().min(1),
  sources: z.array(lessonSourceReferenceSchema),
  appName: z.string().min(1),
  narration: z.string().min(1),
  steps: z.array(z.object({ text: z.string().min(1), target: z.string().nullable() })),
}) satisfies z.ZodType<WalkthroughUnit>;

const savedCheckQuestionSchema = z.object({
  questionId: z.string().min(1),
  question: z.string().min(1),
  idealAnswer: z.string().min(1),
  rubric: z.array(z.string().min(1)).min(1),
  hints: z.array(z.string()),
  commonMistakes: z.array(z.string()),
  otherAngle: z.string().min(1),
});

const savedCheckUnitSchema = z.object({
  unitId: z.string().min(1),
  type: z.literal("check"),
  title: z.string().min(1),
  sources: z.array(lessonSourceReferenceSchema),
  questions: z.array(savedCheckQuestionSchema).min(1),
}) satisfies z.ZodType<CheckUnit>;

const savedVideoSceneUnitSchema = z.object({
  unitId: z.string().min(1),
  type: z.literal("video"),
  title: z.string().min(1),
  sources: z.array(lessonSourceReferenceSchema),
  scene: z.record(z.string(), z.unknown()),
}) satisfies z.ZodType<VideoSceneUnit>;

export const lessonUnitSchema: z.ZodType<LessonUnit> = z.discriminatedUnion("type", [
  savedConceptUnitSchema,
  savedWalkthroughUnitSchema,
  savedCheckUnitSchema,
  savedVideoSceneUnitSchema,
]);

export const lessonSchema: z.ZodType<Lesson> = z.object({
  formatVersion: z.literal(1),
  lessonId: z.string().min(1),
  projectId: z.string().min(1),
  folderName: z.string().min(1),
  title: z.string().min(1),
  taskType: z.enum(["explain", "work", "edit"]),
  request: z.string(),
  focus: z.string().nullable(),
  summary: z.string(),
  createdAt: z.string(),
  preparedAt: z.string().nullable(),
  units: z.array(lessonUnitSchema),
});

// MARK: What Opus fills in

/** A citation as Opus gives it; the bridge adds the title and page label. */
export const sourceDraftSchema = z.object({
  materialId: z.string().min(1).describe('The material\'s ID from the materials list ("m3").'),
  pageNumber: z
    .number()
    .int()
    .min(1)
    .describe("The page's number as the material tools report it (1-based page, slide or section number), not a printed page label."),
});
export type SourceDraft = z.infer<typeof sourceDraftSchema>;

const sourcesDraftSchema = z
  .array(sourceDraftSchema)
  .max(12)
  .describe("The pages this draws on, each one a page you actually read with the material tools. Empty only when the materials don't cover it.");

export const lessonPlanDraftSchema = z.object({
  title: z.string().trim().min(1).max(80).describe('Short, like a chapter heading: "TCP congestion control".'),
  summary: z.string().trim().min(1).max(400).describe("One or two sentences: what they'll understand or be able to do afterwards."),
  units: z
    .array(
      z.object({
        type: z.enum(["concept", "walkthrough", "check"]),
        title: z.string().trim().min(1).max(80).describe('Short: "Slow start", "Turn on Sync", "Check: slow start".'),
        focus: z.string().trim().min(1).max(600).describe("One or two sentences: what this unit covers and how (the example, the angle, the diagram)."),
        sources: sourcesDraftSchema,
        estimatedMinutes: z.number().int().min(1).max(15),
      }),
    )
    .min(1)
    .max(lessonLimits.planUnitsMaximum)
    .describe("In teaching order."),
});
export type LessonPlanDraft = z.infer<typeof lessonPlanDraftSchema>;

const sheetTextSchema = z.string().trim().min(1).max(1200);

export const conceptSheetSchema = z.object({
  keyIdeas: z
    .array(z.object({ idea: z.string().trim().min(1).max(160), explanation: sheetTextSchema }))
    .min(1)
    .max(12)
    .describe("The ideas the lesson rests on, most important first, each with the precise facts, numbers and definitions from the materials."),
  likelyConfusions: z
    .array(z.object({ confusion: z.string().trim().min(1).max(300), clarification: sheetTextSchema }))
    .max(10)
    .describe("Where people (and this learner) get it wrong, and what clears it up."),
  examples: z.array(sheetTextSchema).max(8).describe("Good concrete examples, worked through (numbers where it's numeric)."),
  otherAngles: z.array(sheetTextSchema).max(8).describe("Other ways to explain the hard parts: analogies, pictures, a different order."),
  keyTerms: z
    .array(
      z.object({
        term: z.string().trim().min(1).max(80),
        meaning: z.string().trim().min(1).max(400),
        saidAs: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .nullable()
          .describe('How it\'s said out loud, written so a voice reads it right ("see-wind" for cwnd, "M S S"); null when it\'s said as written.'),
      }),
    )
    .max(20)
    .describe("Terms, symbols and formulas, each with its meaning and how it's said aloud."),
});
export type ConceptSheetDraft = z.infer<typeof conceptSheetSchema>;

export const conceptUnitSchema = z.object({
  narration: z
    .string()
    .min(1)
    .describe("Exactly what Cognify says out loud, with whiteboard markers in it: [[canvas:new board LAYOUT|TITLE]] first, then [[draw:…]] markers right after the sentences that introduce each thing."),
  sources: sourcesDraftSchema,
});
export type ConceptUnitDraft = z.infer<typeof conceptUnitSchema>;

export const walkthroughUnitSchema = z.object({
  appName: z.string().trim().min(1).max(60).describe('The app the steps are done in, as it\'s called on the Mac ("Obsidian").'),
  narration: z
    .string()
    .min(1)
    .describe("Exactly what Cognify says out loud: why and what, then the first steps (three at most), then that the rest are in the checklist. No markers."),
  steps: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(lessonLimits.stepTextCharactersMaximum).describe('One action, short and direct: "Open Settings with command comma".'),
        target: z
          .string()
          .trim()
          .min(1)
          .max(lessonLimits.stepTargetCharactersMaximum)
          .nullable()
          .describe('The exact visible text of the button, tab, menu or field the step is about, as it appears on screen ("Sync"), or null.'),
      }),
    )
    .min(lessonLimits.walkthroughSteps.minimum)
    .max(lessonLimits.walkthroughSteps.maximum),
  sources: sourcesDraftSchema,
});
export type WalkthroughUnitDraft = z.infer<typeof walkthroughUnitSchema>;

export const checkUnitSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(500).describe("Asked out loud, word for word: one or two short sentences."),
        idealAnswer: z.string().trim().min(1).max(800).describe("What a full answer says, in one to three sentences."),
        rubric: z.array(z.string().trim().min(1).max(300)).min(1).max(6).describe("The points a right answer must contain, one checkable point each."),
        hints: z.array(z.string().trim().min(1).max(300)).max(4).describe("From gentle to strong; none gives the answer away."),
        commonMistakes: z.array(z.string().trim().min(1).max(300)).max(5),
        otherAngle: z
          .string()
          .trim()
          .min(1)
          .max(1500)
          .describe("A different way to explain it when they get it wrong (another analogy, example or picture than the lesson used), spoken style."),
      }),
    )
    .min(lessonLimits.checkQuestions.minimum)
    .max(lessonLimits.checkQuestions.maximum),
  sources: sourcesDraftSchema,
});
export type CheckUnitDraft = z.infer<typeof checkUnitSchema>;

// MARK: JSON schema for outputFormat

/**
 * The JSON schema Claude Code's structured output takes. Claude Code
 * rejects zod's default `$schema` (draft 2020-12: "no schema with key or
 * ref", verified against the installed CLI), so it's left out; the rest is
 * plain draft-07.
 */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(schema, { target: "draft-07" }) as Record<string, unknown>;
  delete jsonSchema.$schema;
  return jsonSchema;
}

/** zod's issues as short lines ("units.2.focus: Too small…"), for logs and the repair prompt. */
export function describeSchemaIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(the whole answer)"}: ${issue.message}`);
}

// MARK: Validation beyond the shapes

/** Every problem with a lesson ([] when it's fine to play). */
export function validateLesson(lesson: Lesson): string[] {
  const shapeCheck = lessonSchema.safeParse(lesson);
  if (!shapeCheck.success) return describeSchemaIssues(shapeCheck.error);
  const problems: string[] = [];
  if (lesson.units.length === 0) problems.push("The lesson has no units.");
  const seenUnitIds = new Set<string>();
  const unitIndexByBoardTitle = new Map<string, number>();
  lesson.units.forEach((unit, unitIndex) => {
    if (seenUnitIds.has(unit.unitId)) problems.push(`Unit ${unitIndex + 1}: the ID ${unit.unitId} is used twice.`);
    seenUnitIds.add(unit.unitId);
    for (const problem of validateLessonUnit(unit)) problems.push(`Unit ${unitIndex + 1} (${unit.title}): ${problem}`);
    const boardTitle = unit.type === "concept" ? conceptBoardTitle(unit.narration) : null;
    if (boardTitle !== null) {
      const earlierUnitIndex = unitIndexByBoardTitle.get(boardTitle.toLowerCase());
      if (earlierUnitIndex !== undefined) problems.push(`Unit ${unitIndex + 1} (${unit.title}): its board has the same title as unit ${earlierUnitIndex + 1}'s ("${boardTitle}").`);
      else unitIndexByBoardTitle.set(boardTitle.toLowerCase(), unitIndex);
    }
  });
  return problems;
}

/**
 * The title of the board a concept narration opens (its first marker), as
 * the canvas stores it. The player finds a unit's board again by this title,
 * so it's unique within a lesson.
 */
export function conceptBoardTitle(narration: string): string | null {
  const firstMarker = scanNarrationMarkers(narration).markers[0];
  const canvasMarker = firstMarker?.name === "canvas" ? parseCanvasMarker(firstMarker.raw) : null;
  return canvasMarker?.action === "new" ? canvasMarker.title : null;
}

/** One unit's problems, worded so Opus can fix them from the message alone. */
export function validateLessonUnit(unit: LessonUnit): string[] {
  const problems: string[] = [];
  problems.push(...markerSyntaxProblems("title", unit.title));
  switch (unit.type) {
    case "concept":
      problems.push(...validateConceptNarration(unit.narration));
      break;
    case "walkthrough":
      problems.push(...validateWalkthrough(unit));
      break;
    case "check": {
      const seenQuestionIds = new Set<string>();
      if (unit.questions.length > lessonLimits.checkQuestions.maximum) {
        problems.push(`A check has at most ${lessonLimits.checkQuestions.maximum} questions; this one has ${unit.questions.length}.`);
      }
      unit.questions.forEach((question, questionIndex) => {
        const label = `question ${questionIndex + 1}`;
        if (seenQuestionIds.has(question.questionId)) problems.push(`${label}: the ID ${question.questionId} is used twice.`);
        seenQuestionIds.add(question.questionId);
        problems.push(...spokenTextProblems(`${label}'s question`, question.question, { allowsMarkers: false }));
        problems.push(...spokenTextProblems(`${label}'s otherAngle`, question.otherAngle, { allowsMarkers: false }));
        if (question.rubric.length === 0) problems.push(`${label} needs at least one rubric point.`);
      });
      break;
    }
    case "video":
      // Phase 7 defines the scene; nothing to check yet.
      break;
  }
  return problems;
}

function validateWalkthrough(unit: WalkthroughUnit): string[] {
  const problems = spokenTextProblems("the narration", unit.narration, { allowsMarkers: false });
  const words = countSpokenWords(unit.narration);
  const { minimum, maximum } = lessonLimits.walkthroughNarrationWords;
  if (words < minimum || words > maximum) problems.push(`The narration should be ${minimum} to ${maximum} spoken words; it's ${words}.`);
  if (unit.steps.length < lessonLimits.walkthroughSteps.minimum) problems.push("A walkthrough needs at least one step.");
  if (unit.steps.length > lessonLimits.walkthroughSteps.maximum) {
    problems.push(`A walkthrough has at most ${lessonLimits.walkthroughSteps.maximum} steps; this one has ${unit.steps.length}. Split it, or merge small steps.`);
  }
  unit.steps.forEach((step, stepIndex) => {
    const label = `step ${stepIndex + 1}`;
    // Each step becomes [[step:add|TEXT|target=TARGET]] when it's played.
    problems.push(...markerSyntaxProblems(`${label}'s text`, step.text));
    if (step.text.length > lessonLimits.stepTextCharactersMaximum) problems.push(`${label}'s text is over ${lessonLimits.stepTextCharactersMaximum} characters.`);
    if (step.target !== null) {
      problems.push(...markerSyntaxProblems(`${label}'s target`, step.target));
      if (step.target.trim().length === 0 || step.target.trim().toLowerCase() === "none") problems.push(`${label}'s target should be null, not "${step.target}".`);
      if (step.target.length > lessonLimits.stepTargetCharactersMaximum) {
        problems.push(`${label}'s target is over ${lessonLimits.stepTargetCharactersMaximum} characters; it should be the control's visible label.`);
      }
    }
  });
  return problems;
}

/**
 * A concept narration is spoken text with board markers: the first marker
 * opens a board, every draw marker parses and names things drawn before it,
 * and nothing else (pointing, guide steps, screenshot marks) is in it. The
 * player plays it verbatim, so a marker the canvas would ignore is a
 * drawing the user never sees.
 */
export function validateConceptNarration(narration: string): string[] {
  const problems = spokenTextProblems("the narration", narration, { allowsMarkers: true });
  const words = countSpokenWords(narration);
  const { minimum, maximum } = lessonLimits.conceptNarrationWords;
  if (words < minimum || words > maximum) problems.push(`The narration should be ${minimum} to ${maximum} spoken words; it's ${words}.`);

  const { markers } = scanNarrationMarkers(narration);
  if (markers.length === 0) {
    problems.push("The narration has no whiteboard markers: open a board with [[canvas:new board LAYOUT|TITLE]] and draw as you explain.");
    return problems;
  }
  const knownNames = new Set<string>();
  const knownColumns = new Set<string>();
  const figureByName = new Map<string, FigureSpec>();
  let nodeCount = 0;
  markers.forEach((marker, markerIndex) => {
    const isFirst = markerIndex === 0;
    if (marker.name === "canvas") {
      if (marker.raw.length > lessonLimits.canvasMarkerCharactersMaximum) problems.push(`${marker.raw.slice(0, 60)}… is too long for a marker.`);
      const canvasMarker = parseCanvasMarker(marker.raw);
      if (!canvasMarker) {
        problems.push(`${marker.raw} doesn't parse as a canvas marker.`);
        return;
      }
      if (!isFirst) {
        problems.push(`${marker.raw}: a concept unit draws on one board, opened by its first marker; leave out other canvas markers.`);
        return;
      }
      if (canvasMarker.action !== "new" || canvasMarker.background.kind !== "board") {
        problems.push(`${marker.raw}: the first marker must open a board, like [[canvas:new board flowchart right|Slow start]] (there's no screenshot in a lesson).`);
      }
      return;
    }
    if (isFirst) {
      problems.push(`The first marker must open a board ([[canvas:new board LAYOUT|TITLE]]), but it's ${marker.raw}.`);
    }
    if (marker.name !== "draw") {
      problems.push(`${marker.raw}: only canvas and draw markers belong in a concept narration.`);
      return;
    }
    if (marker.raw.length > lessonLimits.drawMarkerCharactersMaximum) problems.push(`${marker.raw.slice(0, 60)}… is too long for a marker.`);
    const drawMarker = parseDrawMarker(marker.raw);
    if (!drawMarker) {
      problems.push(`${marker.raw} doesn't parse as a draw marker.`);
      return;
    }
    const referenceProblem = drawMarkerReferenceProblem(drawMarker, knownNames, knownColumns);
    if (referenceProblem) problems.push(`${marker.raw}: ${referenceProblem}`);
    if (drawMarker.action === "node" || drawMarker.action === "figure") nodeCount += 1;
    if (drawMarker.action === "figure") figureByName.set(drawMarker.name, drawMarker.figure);
    if (drawMarker.action === "part") {
      const figure = figureByName.get(drawMarker.target);
      if (!figure) problems.push(`${marker.raw}: no figure named "${drawMarker.target}" is drawn before it.`);
      else if (!figureTakes(figure, drawMarker.part)) problems.push(`${marker.raw}: a ${drawMarker.part.kind} doesn't go in ${describeFigure(figure)}.`);
    }
    if (drawMarker.action === "node" || drawMarker.action === "figure" || drawMarker.action === "group") knownNames.add(drawMarker.name);
    if (drawMarker.action === "column") {
      knownNames.add(drawMarker.name);
      knownColumns.add(drawMarker.name);
    }
  });
  if (nodeCount > lessonLimits.conceptNodesMaximum) {
    problems.push(`The board has ${nodeCount} nodes; keep it to ${lessonLimits.conceptNodesMaximum} or fewer (three to nine reads best).`);
  }
  return problems;
}

/** Arrows, notes and groups must name things already drawn (the canvas ignores the rest). */
function drawMarkerReferenceProblem(marker: DrawMarker, knownNames: Set<string>, knownColumns: Set<string>): string | null {
  const unknown = (names: string[]) => names.filter((name) => !knownNames.has(name));
  switch (marker.action) {
    case "node":
      return marker.parent && !knownNames.has(marker.parent) ? `its parent "${marker.parent}" isn't drawn before it.` : null;
    case "arrow": {
      const missing = unknown([marker.from, marker.to]);
      return missing.length > 0 ? `draw ${missing.map((name) => `"${name}"`).join(" and ")} before the arrow (an arrow needs both ends).` : null;
    }
    case "note":
    case "highlight":
      return knownNames.has(marker.target) ? null : `"${marker.target}" isn't drawn before it.`;
    case "group": {
      const missing = unknown(marker.members);
      return missing.length > 0 ? `its members ${missing.map((name) => `"${name}"`).join(", ")} aren't drawn before it.` : null;
    }
    case "item":
      return knownColumns.has(marker.column) ? null : `there's no column "${marker.column}" before it ([[draw:column ${marker.column}|Title]] first).`;
    case "column":
    case "figure":
    case "part": // checked with its figure, above
      return null;
    case "edit":
    case "remove": {
      const baseName = marker.name.split(">");
      return baseName.every((name) => knownNames.has(name.replace(/~\d+$/, ""))) ? null : `nothing named "${marker.name}" is drawn before it.`;
    }
    case "mark":
      return "marks with coordinates need a screenshot; a lesson draws on a board (nodes, arrows, notes, groups).";
  }
}

/**
 * Text that's read aloud: no markdown, links, code, emoji or stray markers
 * (the speech filter would mangle or drop them, and the chat would show them).
 */
function spokenTextProblems(label: string, text: string, options: { allowsMarkers: boolean }): string[] {
  const problems: string[] = [];
  const { markers, problems: markerProblems } = scanNarrationMarkers(text);
  problems.push(...markerProblems.map((problem) => `${label}: ${problem}`));
  if (!options.allowsMarkers && markers.length > 0) problems.push(`${label} must not hold markers (found ${markers[0].raw}).`);
  let textWithoutMarkers = text;
  for (const marker of [...markers].reverse()) textWithoutMarkers = textWithoutMarkers.slice(0, marker.start) + " " + textWithoutMarkers.slice(marker.end);
  if (/```|~~~/.test(textWithoutMarkers)) problems.push(`${label} is spoken: no code blocks.`);
  if (/^\s{0,3}#{1,6}\s/m.test(textWithoutMarkers)) problems.push(`${label} is spoken: no markdown headings.`);
  if (/^\s*(?:[-*•+]|\d+[.)])\s+\S/m.test(textWithoutMarkers)) problems.push(`${label} is spoken: no bulleted or numbered lists; say it in sentences.`);
  if (/\*\*|__|`/.test(textWithoutMarkers)) problems.push(`${label} is spoken: no markdown emphasis or code formatting.`);
  if (/\]\([^)]*\)|https?:\/\/|\bcite:/i.test(textWithoutMarkers)) problems.push(`${label} is spoken: no links or URLs (say a source in words: "it's on page 245 of your Kurose").`);
  if (/\p{Extended_Pictographic}/u.test(textWithoutMarkers)) problems.push(`${label} is spoken: no emoji.`);
  return problems;
}

/** Text that becomes part of a marker ([[guide:new|TITLE]], [[step:add|TEXT|target=…]]). */
function markerSyntaxProblems(label: string, text: string): string[] {
  if (/\[\[|\]\]|\||\n/.test(text)) return [`${label} can't contain "[[", "]]", "|" or a line break ("${text.slice(0, 60)}").`];
  return [];
}

// MARK: Citations in the concept sheet

/** A citation link: [Kurose & Ross, p. 245](cite:m3?page=245). */
const citationLinkPattern = /\]\(cite:([A-Za-z0-9_-]+)\?page=(\d+)\)/g;

export function findCitationLinks(text: string): Array<{ materialId: string; pageNumber: number }> {
  return [...text.matchAll(citationLinkPattern)].map((match) => ({ materialId: match[1], pageNumber: Number(match[2]) }));
}
