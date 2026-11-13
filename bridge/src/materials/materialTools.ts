// The materials tools (Phase 6): how Claude finds and reads a project's
// materials, in project chats (the Integrator adds them to the cognify MCP
// server) and in prep (prep/prepStageQuery.ts).
//
//   search_materials      the best pages for a query (BM25), each with a snippet and its citation
//   read_material_pages   the text of up to 5 pages of one material
//   view_material_page    one page as an image (a PDF page, or an image material), for figures and equations
//
// Every answer spells out the citation to use, [Title, p. 245](cite:m3?page=260):
// the link text is the page's printed label, the target the page's number in
// the file (what the app's viewer opens). They differ in textbooks whose front
// matter is numbered in roman numerals, so Claude is never left to work one
// out from the other.

import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { MaterialPage, MaterialSearchHit, StoredMaterial } from "../protocol.js";
import { describePageCount, describeUnreadableMaterial, maximumPagesPerRead, type MaterialIndex } from "./materialIndex.js";

/** search_materials returns up to this many pages when Claude doesn't say. */
const defaultToolSearchHitLimit = 8;
const maximumToolSearchHitLimit = 20;

type ToolResult = { content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>; isError?: boolean };

/**
 * The three materials tools, bound to one project. In-process SDK MCP tool
 * definitions (the Agent SDK's tool()); `alwaysLoad`, because companion and
 * prep sessions run with `tools: []`, which removes the ToolSearch tool
 * Claude Code would otherwise defer MCP tools behind.
 */
// `any`: the SDK's own tools option is typed Array<SdkMcpToolDefinition<any>>; each tool's real shape is checked where it's defined.
export function createMaterialTools(materialIndex: MaterialIndex, projectId: string): Array<SdkMcpToolDefinition<any>> {
  const searchMaterialsTool = tool(
    "search_materials",
    "Search this project's materials (the user's textbooks, slides, notes, Obsidian notes, drawings and images) for the pages about something. " +
      "Use the words the material itself would use (\"slow start\", \"ssthresh\"), not a question; put a \"quoted phrase\" in quotes when its words must appear together. " +
      "Returns the best pages, best first, each with a snippet and the exact citation to use. Read a page with read_material_pages before answering from it. " +
      "If nothing fits, try other or fewer words before saying the materials don't cover it.",
    {
      query: z.string().min(1).describe("Keywords, optionally with \"quoted phrases\"."),
      limit: z.number().int().min(1).max(maximumToolSearchHitLimit).optional().describe(`How many pages to return (default ${defaultToolSearchHitLimit}).`),
    },
    async ({ query, limit }) => {
      try {
        const [searchHits, materials] = await Promise.all([
          materialIndex.search(projectId, query, limit ?? defaultToolSearchHitLimit),
          materialIndex.listMaterials(projectId),
        ]);
        return { content: [{ type: "text", text: describeSearchHits(query, searchHits, materials) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
    { alwaysLoad: true, annotations: { readOnlyHint: true } },
  );

  const readMaterialPagesTool = tool(
    "read_material_pages",
    `Read the text of pages of one material, by its ID ("m3") and page numbers as search_materials gives them (the page's number in the file, not its printed label). ` +
      `At most ${maximumPagesPerRead} pages per call; for slides a page is a slide, for notes and documents a section. Cite what you use with the citation given for each page.`,
    {
      materialId: z.string().min(1).describe('The material\'s ID, like "m3".'),
      fromPage: z.number().int().min(1).describe("The first page to read (its number in the file, from 1)."),
      toPage: z.number().int().min(1).optional().describe(`The last page to read (at most ${maximumPagesPerRead - 1} after fromPage); just fromPage if left out.`),
    },
    async ({ materialId, fromPage, toPage }) => {
      try {
        const { material, pages } = await materialIndex.readPages(projectId, materialId, fromPage, toPage);
        return { content: [{ type: "text", text: describeReadPages(material, pages, toPage ?? fromPage) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
    { alwaysLoad: true, annotations: { readOnlyHint: true } },
  );

  const viewMaterialPageTool = tool(
    "view_material_page",
    "Look at one page of a material as an image: a PDF page (for figures, diagrams, tables and equations the text loses) or an image material. " +
      "Use it when the text of a page isn't enough. Slides, documents, notes and drawings have no page images; read their text instead.",
    {
      materialId: z.string().min(1).describe('The material\'s ID, like "m3".'),
      pageNumber: z.number().int().min(1).describe("The page's number in the file, as search_materials and read_material_pages give it."),
    },
    async ({ materialId, pageNumber }) => {
      try {
        const material = (await materialIndex.listMaterials(projectId)).find((candidate) => candidate.materialId === materialId);
        const pageImage = await materialIndex.renderPage(projectId, materialId, pageNumber);
        if (!material || !pageImage) {
          return errorResult(
            new Error(
              material
                ? `${material.materialId} “${material.title}” is ${describeKind(material.kind)}: it has no page images. read_material_pages gives its text.`
                : `There's no material ${materialId} in this project`,
            ),
          );
        }
        const { page } = await materialIndex.getMaterialPage(projectId, materialId, pageNumber);
        const pageLabel = page?.label ?? (material.kind === "image" ? "image" : `p. ${pageNumber}`);
        return {
          content: [
            { type: "text", text: `${material.materialId} “${material.title}”, ${describePagePosition(material, pageNumber, pageLabel)}. Cite it as ${makeCitation(material, pageNumber, pageLabel)}.` },
            { type: "image", data: pageImage.base64, mimeType: pageImage.mimeType },
          ],
        };
      } catch (error) {
        return errorResult(error);
      }
    },
    { alwaysLoad: true, annotations: { readOnlyHint: true } },
  );

  return [searchMaterialsTool, readMaterialPagesTool, viewMaterialPageTool];
}

/**
 * The materials as one line for a prompt: "m1 Kurose & Ross (pdf, 852 pages);
 * m2 Lecture 5 (slides, 40 slides); …". Materials not ready yet say so.
 * Empty for no materials (the caller words that).
 */
export function describeMaterialsForPrompt(materials: StoredMaterial[]): string {
  return materials
    .map((material) => {
      const details: string[] = [material.kind];
      if (material.status === "failed") details.push("couldn't be read");
      else if (material.indexedAt === null) details.push("still being indexed");
      else if (material.kind !== "image" && material.kind !== "drawing") details.push(describePageCount(material.kind, material.pageCount));
      return `${material.materialId} ${material.title} (${details.join(", ")})`;
    })
    .join("; ");
}

/** The citation markdown for a page: [Title, p. 245](cite:m3?page=260). */
export function makeCitation(material: Pick<StoredMaterial, "materialId" | "title">, pageNumber: number, pageLabel: string): string {
  const linkText = `${material.title}, ${pageLabel}`.replace(/[[\]]/g, "");
  return `[${linkText}](cite:${material.materialId}?page=${pageNumber})`;
}

function describeSearchHits(query: string, searchHits: MaterialSearchHit[], materials: StoredMaterial[]): string {
  if (materials.length === 0) return "This project has no materials yet.";
  const materialsById = new Map(materials.map((material) => [material.materialId, material]));
  const notSearchedYet = materials.filter((material) => material.indexedAt === null && material.status === "indexing");
  const notSearchedNote =
    notSearchedYet.length > 0
      ? `\n\nStill being indexed, so not searched yet: ${notSearchedYet.map((material) => `${material.materialId} “${material.title}”`).join(", ")}.`
      : "";
  if (searchHits.length === 0) {
    return `Nothing in the materials matches “${query}”. Try the words the material itself would use, fewer words, or no quotes.${notSearchedNote}`;
  }
  const hitDescriptions = searchHits.map((searchHit, hitIndex) => {
    const material = materialsById.get(searchHit.materialId) ?? { materialId: searchHit.materialId, title: searchHit.title, kind: "pdf" as const };
    return (
      `${hitIndex + 1}. ${searchHit.materialId} “${searchHit.title}”, ${describePagePosition(material, searchHit.pageNumber, searchHit.pageLabel)}. ` +
      `Cite as ${makeCitation(material, searchHit.pageNumber, searchHit.pageLabel)}\n   ${searchHit.snippet}`
    );
  });
  return `${searchHits.length} page${searchHits.length === 1 ? "" : "s"} for “${query}”, best first:\n\n${hitDescriptions.join("\n\n")}${notSearchedNote}`;
}

function describeReadPages(material: StoredMaterial, pages: MaterialPage[], requestedLastPage: number): string {
  const sections = pages.map((page) => {
    const pageText = page.text.trim() || (material.kind === "pdf" ? "(No text on this page: it may be a figure or a scan. view_material_page shows it.)" : "(Empty.)");
    return `--- ${describePagePosition(material, page.number, page.label)}. Cite as ${makeCitation(material, page.number, page.label)} ---\n${pageText}`;
  });
  const lastPageRead = pages[pages.length - 1]?.number ?? 0;
  const morePagesNote =
    requestedLastPage > lastPageRead && lastPageRead < material.pageCount
      ? `\n\n(At most ${maximumPagesPerRead} pages per call: ask for page ${lastPageRead + 1} onward next.)`
      : "";
  return `${material.materialId} “${material.title}” (${material.kind}, ${describePageCount(material.kind, material.pageCount)}):\n\n${sections.join("\n\n")}${morePagesNote}`;
}

/** "page 260 (printed p. 245)", "page 3" (labelled p. 3), "page 1 (Cover)", "slide 12", "section 2 (§ Slow start)". */
function describePagePosition(material: Pick<StoredMaterial, "kind">, pageNumber: number, pageLabel: string): string {
  if (material.kind === "slides") return pageLabel === `slide ${pageNumber}` ? pageLabel : `slide ${pageNumber} (${pageLabel})`;
  if (material.kind === "note" || material.kind === "document") return `section ${pageNumber} (${pageLabel})`;
  if (material.kind === "image" || material.kind === "drawing") return `page ${pageNumber} (the ${material.kind})`;
  if (pageLabel === `p. ${pageNumber}`) return `page ${pageNumber}`;
  return pageLabel.startsWith("p. ") ? `page ${pageNumber} (printed ${pageLabel})` : `page ${pageNumber} (${pageLabel})`;
}

function describeKind(kind: StoredMaterial["kind"]): string {
  switch (kind) {
    case "slides":
      return "slides";
    case "document":
      return "a document";
    case "note":
      return "a note";
    case "drawing":
      return "a drawing";
    case "image":
      return "an image";
    case "pdf":
      return "a PDF";
  }
}

function errorResult(error: unknown): ToolResult {
  return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
}

/** For the Integrator's persona and tests: why a material can't be read right now. */
export { describeUnreadableMaterial };
