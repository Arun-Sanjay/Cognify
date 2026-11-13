// Text extraction for project materials (Phase 6): one function per kind,
// each returning the material's pages (a PDF page, a slide, a section of a
// document or note, or one page for a drawing or image) with the label a
// citation uses ("p. xiv", "slide 12", "§ Slow start").
//
// Extraction runs once per file version (MaterialIndex re-runs it when the
// file's size or modification time changes), in the background, using the
// tools macOS already has:
//   PDF        tools/cognify-pdf (PDFKit; per-page text and the PDF's own page labels),
//              else pdftotext (Homebrew poppler) on the whole file, split on form feeds
//   .pptx      /usr/bin/unzip: each slide's <a:t> text in presentation order, plus its speaker notes
//   documents  /usr/bin/textutil -convert txt, split into sections of about 500 words at paragraph breaks
//   notes      .md/.txt read directly: front matter dropped, split at #, ## and ### headings
//   drawings   .excalidraw JSON, or the Obsidian plugin's .excalidraw.md (Text Elements, or the json /
//              compressed-json drawing block decoded with lz-string)
//   images     a description from a one-shot Haiku query (injected: materials/imageDescriber.ts)

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import lzString from "lz-string";
import type { MaterialKind, MaterialPage } from "../protocol.js";

const runExecutable = promisify(execFile);

export const pdftotextFallbackPath = "/opt/homebrew/bin/pdftotext";
const unzipPath = "/usr/bin/unzip";
const textutilPath = "/usr/bin/textutil";

/** Big textbooks are tens of megabytes of text; the helpers' output is read whole. */
const maximumHelperOutputBytes = 512 * 1024 * 1024;
const extractionTimeoutMilliseconds = 10 * 60_000;

/** Documents (and over-long note sections) are cut into sections of about this many words, at paragraph breaks. */
const targetSectionWordCount = 500;
/** A note section longer than this is cut into ~500-word parts, so one read returns a readable amount. */
const longNoteSectionWordCount = 1_000;

const exportAsPdfAdvice = "Export it as a PDF and add that";

type MaterialFileType = {
  kind: MaterialKind;
  /** Set for formats Cognify recognises but can't read: the material is added as failed with this message. */
  unreadableReason: string | null;
};

/** Longest suffix first, so ".excalidraw.md" is a drawing, not a note. */
const materialFileTypesBySuffix: Array<[suffix: string, fileType: MaterialFileType]> = [
  [".excalidraw.md", { kind: "drawing", unreadableReason: null }],
  [".excalidraw", { kind: "drawing", unreadableReason: null }],
  [".pdf", { kind: "pdf", unreadableReason: null }],
  [".pptx", { kind: "slides", unreadableReason: null }],
  [".key", { kind: "slides", unreadableReason: `Cognify can't read Keynote files. ${exportAsPdfAdvice}.` }],
  [".ppt", { kind: "slides", unreadableReason: `Cognify can't read old PowerPoint (.ppt) files. ${exportAsPdfAdvice}.` }],
  [".docx", { kind: "document", unreadableReason: null }],
  [".doc", { kind: "document", unreadableReason: null }],
  [".rtf", { kind: "document", unreadableReason: null }],
  [".rtfd", { kind: "document", unreadableReason: null }],
  [".odt", { kind: "document", unreadableReason: null }],
  [".html", { kind: "document", unreadableReason: null }],
  [".htm", { kind: "document", unreadableReason: null }],
  [".pages", { kind: "document", unreadableReason: `Cognify can't read Pages files. ${exportAsPdfAdvice}.` }],
  [".md", { kind: "note", unreadableReason: null }],
  [".markdown", { kind: "note", unreadableReason: null }],
  [".txt", { kind: "note", unreadableReason: null }],
  [".png", { kind: "image", unreadableReason: null }],
  [".jpg", { kind: "image", unreadableReason: null }],
  [".jpeg", { kind: "image", unreadableReason: null }],
  [".heic", { kind: "image", unreadableReason: null }],
  [".gif", { kind: "image", unreadableReason: null }],
  [".webp", { kind: "image", unreadableReason: null }],
];

/** What kind of material a file is, by its name; null when Cognify doesn't take it at all. */
export function materialFileTypeForFileName(fileName: string): MaterialFileType | null {
  const lowercaseFileName = fileName.toLowerCase();
  for (const [suffix, fileType] of materialFileTypesBySuffix) {
    if (lowercaseFileName.endsWith(suffix) && lowercaseFileName.length > suffix.length) return fileType;
  }
  return null;
}

/** The suffix that names the file's type (".excalidraw.md", ".pdf"), as written in the name. */
export function materialFileSuffix(fileName: string): string {
  const lowercaseFileName = fileName.toLowerCase();
  const matchingSuffix = materialFileTypesBySuffix.find(([suffix]) => lowercaseFileName.endsWith(suffix))?.[0];
  return matchingSuffix ? fileName.slice(fileName.length - matchingSuffix.length) : path.extname(fileName);
}

/** The file's name without its type suffix: what the user and citations call it. */
export function materialTitleForFileName(fileName: string): string {
  const suffix = materialFileSuffix(fileName);
  return (suffix ? fileName.slice(0, fileName.length - suffix.length) : fileName).trim() || fileName;
}

/** .rtfd "files" are folders (a bundle): they're copied and indexed as one document, never walked into. */
export function isMaterialBundleName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".rtfd");
}

/** A failure whose message is meant for the user as is (shown on the material and to Claude). */
export class MaterialExtractionError extends Error {}

export type MaterialExtractionOptions = {
  /** tools/cognify-pdf, or null (or a path that doesn't exist yet) to use pdftotext. */
  pdfHelperPath: string | null;
  describeImage: (imagePath: string) => Promise<string>;
};

export async function extractMaterialPages(filePath: string, kind: MaterialKind, options: MaterialExtractionOptions): Promise<MaterialPage[]> {
  switch (kind) {
    case "pdf":
      return extractPdfPages(filePath, options.pdfHelperPath);
    case "slides":
      return extractSlidePages(filePath);
    case "document":
      return extractDocumentPages(filePath);
    case "note":
      return splitNoteIntoSections(await fs.readFile(filePath, "utf8"));
    case "drawing":
      return [extractDrawingPage(await fs.readFile(filePath, "utf8"), { isObsidianMarkdown: filePath.toLowerCase().endsWith(".md") })];
    case "image":
      return [{ number: 1, label: "image", text: (await options.describeImage(filePath)).trim() }];
  }
}

// MARK: - PDF

type PdfHelperTextOutput = { pageCount: number; pages: Array<{ number: number; label: string; text: string }> };

/**
 * Per-page text from the PDFKit helper, with the PDF's own page labels
 * ("p. xiv" for front matter), which is what a reader's printed page says.
 * Without the helper, pdftotext reads the whole file in one go (per-page runs
 * are far too slow for a textbook) and pages are numbered "p. N".
 */
export async function extractPdfPages(filePath: string, pdfHelperPath: string | null): Promise<MaterialPage[]> {
  if (pdfHelperPath && (await isExecutableFile(pdfHelperPath))) {
    try {
      const { stdout } = await runExecutable(pdfHelperPath, ["text", filePath], {
        maxBuffer: maximumHelperOutputBytes,
        timeout: extractionTimeoutMilliseconds,
        encoding: "utf8",
      });
      const helperOutput = JSON.parse(stdout) as PdfHelperTextOutput;
      return helperOutput.pages.map((page) => ({ number: page.number, label: page.label, text: page.text }));
    } catch (error) {
      // execFile's error: `code` is the exit status (a number) when the helper ran and failed, a string like "ENOENT" when it couldn't run.
      const helperError = error as { code?: unknown; stderr?: string };
      // The helper's own errors ("The PDF is password-protected") are the answer; pdftotext would fail the same way.
      const helperMessage = helperErrorMessage(helperError.stderr);
      if (helperError.code === 1 && helperMessage) throw new MaterialExtractionError(helperMessage);
      console.error(`[materials] cognify-pdf failed on ${filePath}, trying pdftotext: ${String(error)}`);
    }
  }
  return extractPdfPagesWithPdftotext(filePath);
}

async function extractPdfPagesWithPdftotext(filePath: string): Promise<MaterialPage[]> {
  if (!(await isExecutableFile(pdftotextFallbackPath))) {
    throw new MaterialExtractionError("Cognify can't read PDFs yet: build its PDF helper (cd bridge && npm run build:tools)");
  }
  let pdfText: string;
  try {
    // Reading order (no -layout): two-column textbooks come out a column at a time, not interleaved line by line.
    ({ stdout: pdfText } = await runExecutable(pdftotextFallbackPath, ["-enc", "UTF-8", "-q", filePath, "-"], {
      maxBuffer: maximumHelperOutputBytes,
      timeout: extractionTimeoutMilliseconds,
      encoding: "utf8",
    }));
  } catch (error) {
    throw new MaterialExtractionError(`This PDF couldn't be read (${firstLineOf((error as { stderr?: string }).stderr) || "pdftotext failed"})`);
  }
  // Every page ends with a form feed, so the piece after the last one is empty.
  const pageTexts = pdfText.split("\f");
  if (pageTexts.length > 1 && pageTexts[pageTexts.length - 1].trim() === "") pageTexts.pop();
  return pageTexts.map((pageText, pageIndex) => ({ number: pageIndex + 1, label: `p. ${pageIndex + 1}`, text: tidyExtractedText(pageText) }));
}

// MARK: - Slides (.pptx)

/**
 * Each slide's text in the order the deck shows them (presentation.xml's
 * slide list, which survives reordering; slideN.xml numbers don't), with its
 * speaker notes after it. Labels are "slide N" by that order.
 */
export async function extractSlidePages(filePath: string): Promise<MaterialPage[]> {
  let entryNames: string[];
  try {
    entryNames = (await runUnzip(["-Z1", filePath])).split("\n").map((entryName) => entryName.trim()).filter(Boolean);
  } catch {
    throw new MaterialExtractionError("This isn't a readable PowerPoint (.pptx) file");
  }
  const entryNameSet = new Set(entryNames);
  const slideEntryNames = entryNames.filter((entryName) => /^ppt\/slides\/slide\d+\.xml$/.test(entryName));
  if (slideEntryNames.length === 0) throw new MaterialExtractionError("No slides found in this file");

  const orderedSlideEntryNames = (await readSlideOrder(filePath, entryNameSet)) ?? slideEntryNames.sort(compareByEmbeddedNumber);
  return mapWithConcurrency(orderedSlideEntryNames, 8, async (slideEntryName, slideIndex) => {
    const slideText = textFromPresentationXml(await readZipEntry(filePath, slideEntryName));
    const notesEntryName = await findNotesEntryForSlide(filePath, slideEntryName, entryNameSet);
    const notesText = notesEntryName ? textFromPresentationXml(await readZipEntry(filePath, notesEntryName)) : "";
    return {
      number: slideIndex + 1,
      label: `slide ${slideIndex + 1}`,
      text: notesText ? `${slideText}\n\nSpeaker notes:\n${notesText}` : slideText,
    };
  });
}

/** The slides' entry names in presentation order, or null when presentation.xml can't tell. */
async function readSlideOrder(filePath: string, entryNameSet: Set<string>): Promise<string[] | null> {
  if (!entryNameSet.has("ppt/presentation.xml") || !entryNameSet.has("ppt/_rels/presentation.xml.rels")) return null;
  try {
    const presentationXml = await readZipEntry(filePath, "ppt/presentation.xml");
    const relationshipTargets = parseRelationshipTargets(await readZipEntry(filePath, "ppt/_rels/presentation.xml.rels"), "ppt");
    const slideList = /<p:sldIdLst\b[^>]*>([\s\S]*?)<\/p:sldIdLst>/.exec(presentationXml)?.[1] ?? "";
    const orderedEntryNames = [...slideList.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
      .map((slideIdMatch) => relationshipTargets.get(slideIdMatch[1])?.target)
      .filter((entryName): entryName is string => entryName !== undefined && entryNameSet.has(entryName));
    return orderedEntryNames.length > 0 ? orderedEntryNames : null;
  } catch (error) {
    console.error(`[materials] slide order unreadable in ${filePath}, using file order: ${String(error)}`);
    return null;
  }
}

async function findNotesEntryForSlide(filePath: string, slideEntryName: string, entryNameSet: Set<string>): Promise<string | null> {
  const relationshipsEntryName = `ppt/slides/_rels/${path.posix.basename(slideEntryName)}.rels`;
  if (!entryNameSet.has(relationshipsEntryName)) return null;
  const relationships = parseRelationshipTargets(await readZipEntry(filePath, relationshipsEntryName), "ppt/slides");
  for (const { type, target } of relationships.values()) {
    if (type.endsWith("/notesSlide") && entryNameSet.has(target)) return target;
  }
  return null;
}

/** Relationship ID → { type, target as a zip entry name } (targets are relative to the part's folder). */
function parseRelationshipTargets(relationshipsXml: string, baseFolder: string): Map<string, { type: string; target: string }> {
  const relationships = new Map<string, { type: string; target: string }>();
  for (const relationshipMatch of relationshipsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const attributes = relationshipMatch[1];
    const relationshipId = /\bId="([^"]+)"/.exec(attributes)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(attributes)?.[1];
    const type = /\bType="([^"]+)"/.exec(attributes)?.[1] ?? "";
    if (!relationshipId || !target || /\bTargetMode="External"/.test(attributes)) continue;
    const decodedTarget = decodeXmlEntities(target);
    const entryName = decodedTarget.startsWith("/") ? decodedTarget.slice(1) : path.posix.normalize(path.posix.join(baseFolder, decodedTarget));
    relationships.set(relationshipId, { type, target: entryName });
  }
  return relationships;
}

/**
 * The text of a slide or notes part: every <a:t> run, paragraphs on their
 * own lines. Fields (<a:fld>: the slide number, the date) are left out:
 * they're placeholders, not what the slide says.
 */
export function textFromPresentationXml(partXml: string): string {
  const withoutFields = partXml.replace(/<a:fld\b[^>]*>[\s\S]*?<\/a:fld>/g, "").replace(/<a:br\b[^>]*\/>/g, "<a:t>\n</a:t>");
  return withoutFields
    .split(/<\/a:p>/)
    .map((paragraphXml) =>
      [...paragraphXml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((textRunMatch) => decodeXmlEntities(textRunMatch[1])).join(""),
    )
    .map((paragraphText) => paragraphText.replace(/[ \t]+/g, " ").trim())
    .filter((paragraphText) => paragraphText.length > 0)
    .join("\n");
}

async function readZipEntry(filePath: string, entryName: string): Promise<string> {
  // unzip treats names as wildcard patterns; the parts we read have plain names, anything else is refused.
  if (!/^[\w\-./]+$/.test(entryName)) throw new Error(`Unexpected entry name ${entryName}`);
  return runUnzip(["-p", filePath, entryName]);
}

/** `-Z1` (list names; zipinfo mode must be the first option) or `-p` (one entry's bytes to stdout). */
async function runUnzip(argumentsForUnzip: string[]): Promise<string> {
  const { stdout } = await runExecutable(unzipPath, argumentsForUnzip, {
    maxBuffer: maximumHelperOutputBytes,
    timeout: extractionTimeoutMilliseconds,
    encoding: "utf8",
  });
  return stdout;
}

// MARK: - Documents

/** textutil turns .docx/.doc/.rtf/.rtfd/.odt/.html into plain text; sections of about 500 words, "§ N". */
export async function extractDocumentPages(filePath: string): Promise<MaterialPage[]> {
  let documentText: string;
  try {
    // -noload: an HTML file's images and stylesheets aren't fetched (no network, no waiting).
    ({ stdout: documentText } = await runExecutable(textutilPath, ["-convert", "txt", "-encoding", "UTF-8", "-noload", "-stdout", filePath], {
      maxBuffer: maximumHelperOutputBytes,
      timeout: extractionTimeoutMilliseconds,
      encoding: "utf8",
    }));
  } catch (error) {
    throw new MaterialExtractionError(`This document couldn't be read (${firstLineOf((error as { stderr?: string }).stderr) || "textutil failed"})`);
  }
  return splitTextIntoSections(documentText).map((sectionText, sectionIndex) => ({
    number: sectionIndex + 1,
    label: `§ ${sectionIndex + 1}`,
    text: sectionText,
  }));
}

/**
 * Cuts text into sections of about `targetSectionWordCount` words, only at
 * paragraph breaks (textutil writes one paragraph per line). A single
 * paragraph longer than two sections is cut between sentences.
 */
export function splitTextIntoSections(text: string, targetWordCount = targetSectionWordCount): string[] {
  const paragraphs = tidyExtractedText(text)
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph) => (countWords(paragraph) > targetWordCount * 2 ? splitParagraphAtSentences(paragraph, targetWordCount) : [paragraph]));

  const sections: string[] = [];
  let currentParagraphs: string[] = [];
  let currentWordCount = 0;
  for (const paragraph of paragraphs) {
    const paragraphWordCount = countWords(paragraph);
    // Close the section before a paragraph that would take it well past the target ("about 500").
    if (currentParagraphs.length > 0 && currentWordCount + paragraphWordCount > targetWordCount * 1.1) {
      sections.push(currentParagraphs.join("\n\n"));
      currentParagraphs = [];
      currentWordCount = 0;
    }
    currentParagraphs.push(paragraph);
    currentWordCount += paragraphWordCount;
  }
  if (currentParagraphs.length > 0) sections.push(currentParagraphs.join("\n\n"));
  return sections.length > 0 ? sections : [""];
}

function splitParagraphAtSentences(paragraph: string, targetWordCount: number): string[] {
  const sentences = paragraph.match(/[^.!?]+(?:[.!?]+["')\]]*\s*|$)/g) ?? [paragraph];
  const pieces: string[] = [];
  let currentPiece = "";
  for (const sentence of sentences) {
    if (currentPiece && countWords(currentPiece) + countWords(sentence) > targetWordCount) {
      pieces.push(currentPiece.trim());
      currentPiece = "";
    }
    currentPiece += sentence;
  }
  if (currentPiece.trim()) pieces.push(currentPiece.trim());
  return pieces;
}

// MARK: - Notes (.md, .txt)

/**
 * An Obsidian (or any markdown) note, split at #, ## and ### headings into
 * sections labelled "§ <heading>"; text before the first heading (or a note
 * with none) is "§ N". YAML front matter is dropped, and a "#" line inside a
 * fenced code block isn't a heading. A section of more than ~1000 words is
 * cut into parts at paragraph breaks ("§ Heading (2)").
 */
export function splitNoteIntoSections(noteText: string): MaterialPage[] {
  const lines = stripFrontMatter(noteText.replace(/^﻿/, "").replace(/\r\n?/g, "\n")).split("\n");
  const rawSections: Array<{ heading: string | null; lines: string[] }> = [];
  let currentSection: { heading: string | null; lines: string[] } = { heading: null, lines: [] };
  let openFence: string | null = null;

  for (const line of lines) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (openFence === null) openFence = fenceMatch[1];
      else if (fenceMatch[1][0] === openFence[0] && fenceMatch[1].length >= openFence.length) openFence = null;
    }
    const headingMatch = openFence === null && !fenceMatch ? /^ {0,3}(#{1,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line) : null;
    if (headingMatch) {
      rawSections.push(currentSection);
      currentSection = { heading: cleanHeadingText(headingMatch[2]), lines: [line] };
    } else {
      currentSection.lines.push(line);
    }
  }
  rawSections.push(currentSection);

  const pages: MaterialPage[] = [];
  for (const rawSection of rawSections) {
    const sectionText = rawSection.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!sectionText && !rawSection.heading) continue;
    const sectionParts = countWords(sectionText) > longNoteSectionWordCount ? splitTextIntoSections(sectionText) : [sectionText];
    sectionParts.forEach((sectionPart, partIndex) => {
      const pageNumber = pages.length + 1;
      const label = rawSection.heading
        ? `§ ${rawSection.heading}${partIndex > 0 ? ` (${partIndex + 1})` : ""}`
        : `§ ${pageNumber}`;
      pages.push({ number: pageNumber, label, text: sectionPart });
    });
  }
  return pages.length > 0 ? pages : [{ number: 1, label: "§ 1", text: "" }];
}

function stripFrontMatter(noteText: string): string {
  return noteText.replace(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, "");
}

/** A heading as plain words: no emphasis, code ticks, or link syntax ("[[Slow start|slow]]" → "slow"). */
function cleanHeadingText(headingText: string): string {
  return headingText
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~=]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// MARK: - Drawings

type ExcalidrawElement = { type?: string; text?: string; originalText?: string; name?: string | null; isDeleted?: boolean };

/**
 * Every text in a drawing, as one page labelled "drawing": the text
 * elements (what the user typed, not the wrapped copy) and frame names. For
 * an Obsidian .excalidraw.md, the note written above the drawing comes first,
 * then the plugin's "Text Elements" section, or, when that's empty, the
 * texts of the drawing block itself (plain json, or compressed-json, which
 * the plugin writes by default, decoded with lz-string).
 */
export function extractDrawingPage(fileContents: string, options: { isObsidianMarkdown: boolean }): MaterialPage {
  const texts = options.isObsidianMarkdown ? textsOfObsidianDrawing(fileContents) : textsOfExcalidrawScene(JSON.parse(fileContents));
  return { number: 1, label: "drawing", text: texts.map((text) => text.trim()).filter(Boolean).join("\n") };
}

function textsOfExcalidrawScene(scene: { elements?: ExcalidrawElement[] }): string[] {
  if (!scene || !Array.isArray(scene.elements)) throw new MaterialExtractionError("This isn't an Excalidraw drawing");
  return scene.elements
    .filter((element) => !element.isDeleted)
    .flatMap((element) => {
      if (element.type === "text") return [element.originalText ?? element.text ?? ""];
      if ((element.type === "frame" || element.type === "magicframe") && element.name) return [element.name];
      return [];
    });
}

function textsOfObsidianDrawing(fileContents: string): string[] {
  const markdown = stripFrontMatter(fileContents.replace(/^﻿/, "").replace(/\r\n?/g, "\n"));
  const dataHeadingMatch = /^# Excalidraw Data[ \t]*$/m.exec(markdown);
  const noteAboveDrawing = (dataHeadingMatch ? markdown.slice(0, dataHeadingMatch.index) : "")
    .split("\n")
    // The plugin's own banner ("Switch to EXCALIDRAW VIEW…") isn't the user's note.
    .filter((line) => !/^==⚠.*EXCALIDRAW VIEW/i.test(line.trim()) && line.trim() !== "%%")
    .join("\n")
    .trim();
  const dataSection = dataHeadingMatch ? markdown.slice(dataHeadingMatch.index) : markdown;

  const textElementsMatch = /^## Text Elements[ \t]*\n([\s\S]*?)(?=^## |^%%|(?![\s\S]))/m.exec(dataSection);
  const textElements = (textElementsMatch?.[1] ?? "")
    // Each element's text ends with its block reference, " ^<element id>".
    .replace(/[ \t]*\^[A-Za-z0-9_-]{6,}[ \t]*$/gm, "")
    .split(/\n{2,}/)
    .map((text) => text.trim())
    .filter(Boolean);
  if (textElements.length > 0) return [noteAboveDrawing, ...textElements];

  const drawingBlockMatch = /```(compressed-json|json)[ \t]*\n([\s\S]*?)\n```/.exec(dataSection);
  if (!drawingBlockMatch) {
    if (dataHeadingMatch) throw new MaterialExtractionError("This Excalidraw note has no drawing data");
    return [noteAboveDrawing];
  }
  const sceneJson =
    drawingBlockMatch[1] === "compressed-json" ? lzString.decompressFromBase64(drawingBlockMatch[2].replace(/\s+/g, "")) : drawingBlockMatch[2];
  if (!sceneJson) throw new MaterialExtractionError("This Excalidraw note's compressed drawing couldn't be decoded");
  return [noteAboveDrawing, ...textsOfExcalidrawScene(JSON.parse(sceneJson))];
}

// MARK: - Helpers

export async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fs.constants.X_OK);
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_entity, entityName: string) => {
    switch (entityName) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    const codePoint = entityName.startsWith("#x") ? parseInt(entityName.slice(2), 16) : parseInt(entityName.slice(1), 10);
    return Number.isFinite(codePoint) && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
  });
}

/** Layout noise tidied: Windows line endings, runs of spaces, hyphenated line breaks, many blank lines. */
function tidyExtractedText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * The PDF helper's own message: its last stderr line. PDFKit (CoreGraphics)
 * writes its own notes to stderr first ("CoreGraphics PDF has logged an
 * error…"), which say nothing to the user.
 */
export function helperErrorMessage(stderrText: string | undefined): string {
  const meaningfulLines = (stderrText ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^CoreGraphics\b/.test(line));
  return meaningfulLines[meaningfulLines.length - 1] ?? "";
}

function firstLineOf(text: string | undefined): string {
  return (text ?? "").trim().split("\n")[0]?.trim() ?? "";
}

function compareByEmbeddedNumber(firstName: string, secondName: string): number {
  return Number(/(\d+)\.xml$/.exec(firstName)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(secondName)?.[1] ?? 0);
}

/** `mapper` over every item, at most `concurrency` at a time, results in the items' order. */
export async function mapWithConcurrency<Item, Result>(
  items: Item[],
  concurrency: number,
  mapper: (item: Item, itemIndex: number) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let nextItemIndex = 0;
  const runWorker = async () => {
    while (nextItemIndex < items.length) {
      const itemIndex = nextItemIndex++;
      results[itemIndex] = await mapper(items[itemIndex], itemIndex);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker));
  return results;
}
