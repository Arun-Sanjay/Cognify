// Offline checks of project materials: text extraction per kind, the index
// (background indexing, re-indexing, linked folders), BM25 search, reading
// and rendering pages, and the materials tools Claude uses. Images are
// "described" by a fake (no Claude calls); PDFs use the built helper
// (bridge/bin/cognify-pdf, `npm run build:tools`) and pdftotext when present.
//
// The fixtures are made by test/fixtures/materials/makeMaterialFixtures.mjs.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  extractDocumentPages,
  extractDrawingPage,
  extractPdfPages,
  extractSlidePages,
  isExecutableFile,
  materialFileTypeForFileName,
  materialTitleForFileName,
  pdftotextFallbackPath,
  splitNoteIntoSections,
} from "../src/materials/extractText.js";
import { readImageForClaude } from "../src/materials/imageFiles.js";
import { MaterialIndex } from "../src/materials/materialIndex.js";
import { createMaterialTools, describeMaterialsForPrompt, makeCitation } from "../src/materials/materialTools.js";
import { parseSearchQuery, stemSearchWord, tokenizeForSearch } from "../src/materials/searchText.js";
import type { StoredMaterial } from "../src/protocol.js";
import { ProjectStore } from "../src/projectStore.js";

// Two levels up from the compiled test (dist/test or .build-*/test) is bridge/.
const bridgeDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixturesDirectory = path.join(bridgeDirectory, "test/fixtures/materials");
const pdfHelperPath = path.join(bridgeDirectory, "bin/cognify-pdf");
const isPdfHelperBuilt = await isExecutableFile(pdfHelperPath);
const isPdftotextInstalled = await isExecutableFile(pdftotextFallbackPath);
const fixture = (fileName: string) => path.join(fixturesDirectory, fileName);
const runExecutable = promisify(execFile);
const runTextutil = async (argumentsForTextutil: string[]) => (await runExecutable("/usr/bin/textutil", argumentsForTextutil, { encoding: "utf8" })).stdout;
const runSips = async (argumentsForSips: string[]) => (await runExecutable("/usr/bin/sips", argumentsForSips, { encoding: "utf8" })).stdout;

const fakeImageDescription = "A whiteboard photo of the TCP sawtooth.\nText in the image:\ncwnd\nssthresh\ntriple duplicate ACK";

type MaterialsTestSetup = {
  rootDirectory: string;
  projectStore: ProjectStore;
  projectId: string;
  projectFolderPath: string;
  materialIndex: MaterialIndex;
  /** Every onMaterialUpdated, in order. */
  updates: Array<{ materialId: string; status: StoredMaterial["status"] }>;
  removedMaterialIds: string[];
  describedImagePaths: string[];
};

async function makeMaterialsSetup(
  testContext: TestContext,
  options: { pdfHelperPath?: string | null; describeImage?: (imagePath: string) => Promise<string> } = {},
): Promise<MaterialsTestSetup> {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-materials-test-"));
  const projectStore = new ProjectStore(path.join(rootDirectory, "projects"));
  const project = await projectStore.createProject("Computer Networks");
  const updates: MaterialsTestSetup["updates"] = [];
  const removedMaterialIds: string[] = [];
  const describedImagePaths: string[] = [];
  const materialIndex = new MaterialIndex(projectStore, {
    pdfHelperPath: options.pdfHelperPath === undefined ? pdfHelperPath : options.pdfHelperPath,
    describeImage:
      options.describeImage ??
      (async (imagePath) => {
        describedImagePaths.push(imagePath);
        return fakeImageDescription;
      }),
    onMaterialUpdated: (_projectId, material) => updates.push({ materialId: material.materialId, status: material.status }),
    onMaterialRemoved: (_projectId, materialId) => removedMaterialIds.push(materialId),
  });
  // A search starts a background refresh: let it finish before the folders go.
  testContext.after(async () => {
    await materialIndex.whenIdle();
    await fs.rm(rootDirectory, { recursive: true, force: true });
  });
  return { rootDirectory, projectStore, projectId: project.projectId, projectFolderPath: project.folderPath, materialIndex, updates, removedMaterialIds, describedImagePaths };
}

/** Writes notes (name → contents) into a fresh folder and returns their paths. */
async function writeNotes(rootDirectory: string, notesByFileName: Record<string, string>): Promise<string[]> {
  const notesDirectory = await fs.mkdtemp(path.join(rootDirectory, "notes-"));
  const notePaths: string[] = [];
  for (const [fileName, contents] of Object.entries(notesByFileName)) {
    const notePath = path.join(notesDirectory, fileName);
    await fs.mkdir(path.dirname(notePath), { recursive: true });
    await fs.writeFile(notePath, contents);
    notePaths.push(notePath);
  }
  return notePaths;
}

async function addAndIndex(setup: MaterialsTestSetup, filePaths: string[]): Promise<StoredMaterial[]> {
  const addedMaterials = await setup.materialIndex.addMaterials(setup.projectId, filePaths);
  await setup.materialIndex.whenIdle();
  const materials = await setup.materialIndex.listMaterials(setup.projectId);
  return addedMaterials.map((addedMaterial) => materials.find((material) => material.materialId === addedMaterial.materialId)!);
}

function textOfToolResult(toolResult: { content: Array<{ type: string; text?: string }> }): string {
  return toolResult.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
}

// MARK: - Extraction

test("PDF: per-page text from the PDFKit helper, labelled with the PDF's own page labels", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async () => {
  const pages = await extractPdfPages(fixture("congestion-control.pdf"), pdfHelperPath);
  assert.deepEqual(pages.map((page) => [page.number, page.label]), [
    [1, "p. xiii"],
    [2, "p. xiv"],
    [3, "p. 1"],
    [4, "p. 2"],
    // A word label is the label itself, not "p. Back cover".
    [5, "Back cover"],
  ]);
  assert.match(pages[1].text, /ssthresh is the slow start threshold/);
  assert.match(pages[2].text, /^Chapter 1 Slow start\nTCP slow start doubles the congestion window/);
});

test("PDF without the helper: pdftotext reads the whole file, split at form feeds, pages \"p. N\"", { skip: !isPdftotextInstalled && "pdftotext isn't installed" }, async () => {
  for (const missingHelperPath of [null, "/nonexistent/cognify-pdf"]) {
    const pages = await extractPdfPages(fixture("congestion-control.pdf"), missingHelperPath);
    assert.deepEqual(pages.map((page) => page.label), ["p. 1", "p. 2", "p. 3", "p. 4", "p. 5"]);
    assert.match(pages[3].text, /A timeout halves ssthresh/);
  }
});

test("PDF: a damaged file fails with the helper's own message", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async (testContext) => {
  const scratchDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-broken-pdf-"));
  testContext.after(() => fs.rm(scratchDirectory, { recursive: true, force: true }));
  const brokenPdfPath = path.join(scratchDirectory, "broken.pdf");
  await fs.writeFile(brokenPdfPath, "this is not a PDF");
  await assert.rejects(extractPdfPages(brokenPdfPath, pdfHelperPath), /Not a readable PDF/);
});

test("slides: each slide's text in the deck's order (not the file names'), with its speaker notes", async () => {
  const pages = await extractSlidePages(fixture("lecture-slides.pptx"));
  assert.deepEqual(pages.map((page) => page.label), ["slide 1", "slide 2", "slide 3"]);
  assert.equal(pages[0].text, "Lecture 5: TCP\nReliable transport & congestion control");
  assert.equal(pages[1].text, "Slow start\nThe sender’s cwnd doubles every RTT\nUntil it reaches ssthresh\n\nSpeaker notes:\nRemind them: exponential growth, not linear.");
  assert.equal(pages[2].text, "Fast retransmit\nThree duplicate ACKs trigger a retransmission");
});

test("documents: textutil's text in sections of about 500 words, cut only at paragraph breaks", async () => {
  const pages = await extractDocumentPages(fixture("routing-handout.docx"));
  assert.ok(pages.length >= 2, `${pages.length} sections`);
  assert.deepEqual(pages.map((page) => page.label), pages.map((_page, pageIndex) => `§ ${pageIndex + 1}`));
  for (const page of pages) {
    const wordCount = page.text.split(/\s+/).length;
    assert.ok(wordCount <= 560, `section of ${wordCount} words`);
    // Every paragraph is whole: each starts with a topic sentence and ends with the filler's last words.
    for (const paragraph of page.text.split("\n\n")) assert.match(paragraph, /currently knows\.$/);
  }
  assert.match(pages[0].text, /^Dijkstra's algorithm/);
  assert.match(pages[pages.length - 1].text, /BGP advertises reachability/);
  assert.equal(pages.map((page) => page.text.split("\n\n").length).reduce((total, count) => total + count, 0), 12);
});

test("documents: an .rtfd bundle (a folder) is copied whole and indexed; .html is read without loading anything", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const [htmlPath] = await writeNotes(setup.rootDirectory, {
    "lecture.html": '<html><body><h1>DNS</h1><p>Resolvers cache answers.</p><img src="https://example.invalid/figure.png"></body></html>',
  });
  const rtfdPath = path.join(path.dirname(htmlPath), "handout.rtfd");
  await runTextutil(["-convert", "rtfd", htmlPath, "-output", rtfdPath]);
  assert.ok((await fs.stat(rtfdPath)).isDirectory());

  const [htmlMaterial, rtfdMaterial] = await addAndIndex(setup, [htmlPath, rtfdPath]);
  assert.equal(htmlMaterial.status, "indexed");
  assert.equal(rtfdMaterial.status, "indexed");
  assert.equal(rtfdMaterial.kind, "document");
  assert.ok((await fs.stat(rtfdMaterial.filePath)).isDirectory(), "the bundle was copied as a folder");
  assert.equal(rtfdMaterial.sourceSize > 0, true, "a bundle's size is its contents'");
  assert.deepEqual(
    (await setup.materialIndex.search(setup.projectId, "resolvers cache")).map((searchHit) => searchHit.materialId).sort(),
    [htmlMaterial.materialId, rtfdMaterial.materialId],
  );
  // An unchanged bundle isn't re-indexed by a refresh.
  const refreshedRtfd = (await setup.materialIndex.refreshLinkedFolders(setup.projectId)).find((material) => material.materialId === rtfdMaterial.materialId);
  assert.equal(refreshedRtfd?.status, "indexed");
  await setup.materialIndex.removeMaterial(setup.projectId, rtfdMaterial.materialId);
  assert.equal(await fs.access(rtfdMaterial.filePath).then(() => true, () => false), false);
});

test("images for Claude: HEIC and images over 2000 px become JPEGs within 2000 px; small PNGs are sent as they are", async (testContext) => {
  const scratchDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-images-test-"));
  testContext.after(() => fs.rm(scratchDirectory, { recursive: true, force: true }));
  const heicPath = path.join(scratchDirectory, "photo.heic");
  const largePngPath = path.join(scratchDirectory, "large.png");
  await runSips(["-s", "format", "heic", fixture("whiteboard.png"), "--out", heicPath]);
  // Scaled up to 3000 px on its long edge (sips -Z scales up as well as down).
  await runSips(["-Z", "3000", fixture("whiteboard.png"), "--out", largePngPath]);

  const heicImage = await readImageForClaude(heicPath);
  assert.equal(heicImage.mimeType, "image/jpeg");
  assert.equal(Buffer.from(heicImage.base64, "base64").subarray(0, 2).toString("hex"), "ffd8");
  const largeImage = await readImageForClaude(largePngPath);
  assert.equal(largeImage.mimeType, "image/jpeg");
  const largeJpegPath = path.join(scratchDirectory, "sent.jpg");
  await fs.writeFile(largeJpegPath, Buffer.from(largeImage.base64, "base64"));
  assert.match(await runSips(["-g", "pixelWidth", "-g", "pixelHeight", largeJpegPath]), /pixelWidth: 2000\s+pixelHeight: 2000/);
  // An 8×8 PNG isn't scaled up or re-encoded.
  assert.deepEqual(await readImageForClaude(fixture("whiteboard.png")), { mimeType: "image/png", base64: (await fs.readFile(fixture("whiteboard.png"))).toString("base64") });
  await assert.rejects(readImageForClaude(fixture("tcp-notes.md")), /couldn't be opened/);
});

test("notes: split at #, ## and ### headings; front matter dropped; a # line in a code block isn't a heading", async () => {
  const pages = splitNoteIntoSections(await fs.readFile(fixture("tcp-notes.md"), "utf8"));
  assert.deepEqual(pages.map((page) => page.label), ["§ 1", "§ TCP congestion control", "§ Slow start", "§ Fast recovery"]);
  assert.equal(pages[0].text, "Notes from the transport lectures, written before the first heading.");
  assert.ok(!pages.some((page) => page.text.includes("aliases:")));
  assert.match(pages[2].text, /# this line is code, not a heading/);
  assert.match(pages[3].text, /^### Fast recovery ###\nAfter three duplicate ACKs/);

  const plainPages = splitNoteIntoSections(await fs.readFile(fixture("plain-notes.txt"), "utf8"));
  assert.deepEqual(plainPages.map((page) => page.label), ["§ 1"]);

  const longSectionPages = splitNoteIntoSections(
    `# Long section\n${Array.from({ length: 30 }, (_unused, paragraphIndex) => `Paragraph ${paragraphIndex} ${"word ".repeat(80)}`).join("\n\n")}\n## Next [[Linked note|link]] *here*\nShort.`,
  );
  assert.deepEqual(longSectionPages.map((page) => page.label), ["§ Long section", "§ Long section (2)", "§ Long section (3)", "§ Long section (4)", "§ Long section (5)", "§ Next link here"]);
  assert.deepEqual(longSectionPages.map((page) => page.number), [1, 2, 3, 4, 5, 6]);
});

test("drawings: an .excalidraw scene's texts (as typed) and frame names, without deleted ones", async () => {
  const page = extractDrawingPage(await fs.readFile(fixture("handshake.excalidraw"), "utf8"), { isObsidianMarkdown: false });
  assert.deepEqual(page, { number: 1, label: "drawing", text: "Three-way handshake\nClient\nServer\nSYN, SYN-ACK, ACK" });
});

test("drawings: an Obsidian .excalidraw.md with compressed-json is decoded with lz-string; the note above it is kept", async () => {
  const page = extractDrawingPage(await fs.readFile(fixture("sawtooth.excalidraw.md"), "utf8"), { isObsidianMarkdown: true });
  assert.equal(page.text, "Drawn after lecture 5: the sawtooth.\ncwnd\nssthresh\ntime (RTTs)");

  // When the plugin's Text Elements section has the texts, they're used (block references stripped).
  const withTextElements = [
    "---",
    "excalidraw-plugin: parsed",
    "---",
    "# Excalidraw Data",
    "## Text Elements",
    "Slow start ^abc12345",
    "",
    "Congestion",
    "avoidance ^Def_67890",
    "",
    "%%",
    "## Drawing",
    "```json",
    JSON.stringify({ type: "excalidraw", elements: [{ type: "text", text: "not read: Text Elements has text" }] }),
    "```",
    "%%",
  ].join("\n");
  assert.equal(extractDrawingPage(withTextElements, { isObsidianMarkdown: true }).text, "Slow start\nCongestion\navoidance");
});

test("file kinds come from the name; Keynote and Pages are known but unreadable, with what to do", () => {
  assert.equal(materialFileTypeForFileName("Sawtooth.excalidraw.md")?.kind, "drawing");
  assert.equal(materialFileTypeForFileName("Week 1.md")?.kind, "note");
  assert.equal(materialFileTypeForFileName("KUROSE.PDF")?.kind, "pdf");
  assert.equal(materialFileTypeForFileName("photo.HEIC")?.kind, "image");
  assert.equal(materialFileTypeForFileName("handout.rtfd")?.kind, "document");
  assert.match(materialFileTypeForFileName("Lecture.key")?.unreadableReason ?? "", /Export it as a PDF and add that/);
  assert.match(materialFileTypeForFileName("Essay.pages")?.unreadableReason ?? "", /Export it as a PDF and add that/);
  assert.equal(materialFileTypeForFileName("archive.zip"), null);
  assert.equal(materialFileTypeForFileName(".md"), null);
  assert.equal(materialTitleForFileName("Kurose & Ross.pdf"), "Kurose & Ross");
  assert.equal(materialTitleForFileName("Sawtooth.excalidraw.md"), "Sawtooth");
});

// MARK: - Search text

test("stemming brings a word's common forms together, and leaves unrelated words apart", () => {
  const sameStems: string[][] = [
    ["route", "routes", "routed", "routing"],
    ["window", "windows"],
    ["double", "doubles", "doubled", "doubling"],
    ["retransmit", "retransmits", "retransmitted", "retransmitting"],
    ["policy", "policies"],
    ["class", "classes"],
    ["acknowledge", "acknowledged", "acknowledges"],
    ["speed", "speeds"],
    ["stop", "stopped", "stopping"],
  ];
  for (const wordForms of sameStems) {
    assert.equal(new Set(wordForms.map(stemSearchWord)).size, 1, `${wordForms.join(", ")} → ${wordForms.map(stemSearchWord).join(", ")}`);
  }
  for (const unchangedWord of ["loss", "status", "analysis", "cwnd", "ipv6", "802", "bus", "use"]) assert.equal(stemSearchWord(unchangedWord), unchangedWord);
  assert.notEqual(stemSearchWord("router"), stemSearchWord("route"));
  // Possessives and contractions drop their ending; accents and ligatures fold.
  assert.deepEqual(tokenizeForSearch("Dijkstra's ﬁrst naïve don't").map((token) => token.stem), ["dijkstra", "first", "naiv", "don"]);
  assert.deepEqual(parseSearchQuery('the “slow start” of TCP').requiredPhrases, [" slow start "]);
});

// MARK: - The index

test("added files are copied in, indexed in the background, and each change is announced", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext, { pdfHelperPath: isPdfHelperBuilt ? pdfHelperPath : null });
  const sourcePaths = ["congestion-control.pdf", "lecture-slides.pptx", "tcp-notes.md", "whiteboard.png", "handshake.excalidraw", "sawtooth.excalidraw.md", "routing-handout.docx"].map(fixture);
  const addedMaterials = await setup.materialIndex.addMaterials(setup.projectId, sourcePaths);
  assert.deepEqual(addedMaterials.map((material) => material.materialId), ["m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
  assert.ok(addedMaterials.every((material) => material.status === "indexing" && material.linkId === null && material.indexedAt === null));
  assert.deepEqual(addedMaterials.map((material) => material.kind), ["pdf", "slides", "note", "image", "drawing", "drawing", "document"]);
  assert.deepEqual(addedMaterials.map((material) => material.title), ["congestion-control", "lecture-slides", "tcp-notes", "whiteboard", "handshake", "sawtooth", "routing-handout"]);
  for (const material of addedMaterials) {
    assert.equal(path.dirname(material.filePath), path.join(setup.projectFolderPath, "materials"));
    assert.equal(material.sourceSize, (await fs.stat(material.filePath)).size);
  }

  await setup.materialIndex.whenIdle();
  const materials = await setup.materialIndex.listMaterials(setup.projectId);
  assert.ok(materials.every((material) => material.status === "indexed" && material.errorMessage === null && material.indexedAt !== null), JSON.stringify(materials, null, 1));
  assert.deepEqual(materials.slice(0, 6).map((material) => material.pageCount), [5, 3, 4, 1, 1, 1]);
  assert.deepEqual(setup.describedImagePaths, [materials[3].filePath]);
  for (const material of materials) {
    assert.deepEqual(setup.updates.filter((update) => update.materialId === material.materialId).map((update) => update.status), ["indexing", "indexed"]);
  }
  const indexFile = JSON.parse(await fs.readFile(path.join(setup.projectFolderPath, "materials/.index/index.json"), "utf8"));
  assert.equal(indexFile.formatVersion, 1);
  assert.equal(indexFile.materials.length, 7);
  const pagesFile = JSON.parse(await fs.readFile(path.join(setup.projectFolderPath, "materials/.index/m4.json"), "utf8"));
  assert.deepEqual(pagesFile, { materialId: "m4", pages: [{ number: 1, label: "image", text: fakeImageDescription }] });
  // The fallback count (no counters injected) reads the index.
  assert.equal((await setup.projectStore.getProject(setup.projectId)).materialCount, 7);
});

test("images wait until no text material is waiting (each image is a Haiku query)", async (testContext) => {
  let indexedNoteCountWhenFirstImageWasDescribed = -1;
  let setup: MaterialsTestSetup;
  setup = await makeMaterialsSetup(testContext, {
    describeImage: async () => {
      if (indexedNoteCountWhenFirstImageWasDescribed === -1) {
        indexedNoteCountWhenFirstImageWasDescribed = setup.updates.filter((update) => update.status === "indexed").length;
      }
      return "An image.";
    },
  });
  const notePaths = await writeNotes(setup.rootDirectory, { "one.md": "# One", "two.md": "# Two", "three.md": "# Three" });
  await setup.materialIndex.addMaterials(setup.projectId, [fixture("whiteboard.png"), fixture("whiteboard.png"), ...notePaths]);
  await setup.materialIndex.whenIdle();
  // Two workers: the third note starts when the first finishes, the first image when the second does.
  assert.ok(indexedNoteCountWhenFirstImageWasDescribed >= 2, `${indexedNoteCountWhenFirstImageWasDescribed} notes indexed before the first image`);
  assert.deepEqual((await setup.materialIndex.listMaterials(setup.projectId)).map((material) => material.fileName), [
    "whiteboard.png",
    "whiteboard 2.png",
    "one.md",
    "two.md",
    "three.md",
  ]);
});

test("adding: a taken name gets \" 2\"; unknown formats and folders refuse the command; Keynote is added as failed", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const [firstCopy] = await addAndIndex(setup, [fixture("tcp-notes.md")]);
  const [secondCopy] = await addAndIndex(setup, [fixture("tcp-notes.md")]);
  assert.equal(firstCopy.fileName, "tcp-notes.md");
  assert.equal(secondCopy.fileName, "tcp-notes 2.md");
  assert.equal(secondCopy.title, "tcp-notes 2");
  const [drawingCopy] = await addAndIndex(setup, [fixture("sawtooth.excalidraw.md")]);
  const [secondDrawingCopy] = await addAndIndex(setup, [fixture("sawtooth.excalidraw.md")]);
  assert.equal(drawingCopy.fileName, "sawtooth.excalidraw.md");
  assert.equal(secondDrawingCopy.fileName, "sawtooth 2.excalidraw.md");

  const [unsupportedPath, keynotePath] = await writeNotes(setup.rootDirectory, { "archive.zip": "PK", "Lecture 5.key": "not really keynote" });
  await assert.rejects(setup.materialIndex.addMaterials(setup.projectId, [fixture("plain-notes.txt"), unsupportedPath]), /can't read “archive\.zip”/);
  await assert.rejects(setup.materialIndex.addMaterials(setup.projectId, [fixturesDirectory]), /is a folder/);
  await assert.rejects(setup.materialIndex.addMaterials(setup.projectId, [path.join(setup.rootDirectory, "missing.pdf")]), /no file/);
  assert.equal((await setup.materialIndex.listMaterials(setup.projectId)).length, 4, "a refused command adds nothing");

  const [keynoteMaterial] = await addAndIndex(setup, [keynotePath]);
  assert.equal(keynoteMaterial.status, "failed");
  assert.equal(keynoteMaterial.kind, "slides");
  assert.match(keynoteMaterial.errorMessage ?? "", /Export it as a PDF and add that/);
});

test("a file that can't be read is failed, with a message; removing a material deletes its copy and never reuses its ID", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const [brokenPdfPath] = await writeNotes(setup.rootDirectory, { "broken.pdf": "not a pdf" });
  const [brokenMaterial, noteMaterial] = await addAndIndex(setup, [brokenPdfPath, fixture("tcp-notes.md")]);
  assert.equal(brokenMaterial.status, "failed");
  assert.match(brokenMaterial.errorMessage ?? "", /Not a readable PDF/);
  assert.equal(noteMaterial.status, "indexed");
  await assert.rejects(setup.materialIndex.readPages(setup.projectId, "m1", 1), /couldn't be read: Not a readable PDF/);

  await setup.materialIndex.removeMaterial(setup.projectId, "m2");
  assert.equal(await fs.access(noteMaterial.filePath).then(() => true, () => false), false);
  assert.equal(await fs.access(fixture("tcp-notes.md")).then(() => true, () => false), true, "the original is untouched");
  assert.equal(await fs.access(path.join(setup.projectFolderPath, "materials/.index/m2.json")).then(() => true, () => false), false);
  assert.deepEqual(setup.removedMaterialIds, ["m2"]);
  await assert.rejects(setup.materialIndex.removeMaterial(setup.projectId, "m2"), /no material m2/);
  const [nextMaterial] = await addAndIndex(setup, [fixture("plain-notes.txt")]);
  assert.equal(nextMaterial.materialId, "m3");
  assert.deepEqual(await setup.materialIndex.search(setup.projectId, "transport lectures"), []);
});

// MARK: - Search

test("search ranks the page about the query first, with the label its citation uses", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("congestion-control.pdf"), fixture("lecture-slides.pptx")]);
  const searchHits = await setup.materialIndex.search(setup.projectId, "slow start threshold");
  assert.deepEqual(
    searchHits.slice(0, 2).map((searchHit) => [searchHit.materialId, searchHit.pageNumber, searchHit.pageLabel]),
    [
      ["m1", 2, "p. xiv"],
      ["m1", 3, "p. 1"],
    ],
  );
  assert.equal(searchHits[0].title, "congestion-control");
  assert.match(searchHits[0].snippet, /ssthresh is the slow start threshold/);
  assert.ok(searchHits.every((searchHit, hitIndex) => hitIndex === 0 || searchHit.score <= searchHits[hitIndex - 1].score));
  // Slides are found by their speaker notes too.
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, "exponential growth")).map((searchHit) => [searchHit.materialId, searchHit.pageLabel]), [["m2", "slide 2"]]);
});

test("quoted phrases must all appear; unquoted words rank pages that have them side by side first", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(
    setup,
    await writeNotes(setup.rootDirectory, {
      "adjacent.md": "# Phase\nThe slow start phase grows the window quickly.",
      "apart.md": "# Trains\nSlow trains always start late, and they are slow to start again.",
      "neither.md": "# Other\nCongestion avoidance grows the window by one segment.",
    }),
  );
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, '"slow start"')).map((searchHit) => searchHit.title), ["adjacent"]);
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, "slow start")).map((searchHit) => searchHit.title), ["adjacent", "apart"]);
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, '"slow start" window')).map((searchHit) => searchHit.title), ["adjacent"]);
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, '"start late" "always"')).map((searchHit) => searchHit.title), ["apart"]);
  assert.deepEqual(await setup.materialIndex.search(setup.projectId, '"slow congestion"'), []);
  // Stopwords alone find nothing; an unpaired quote is ignored.
  assert.deepEqual(await setup.materialIndex.search(setup.projectId, "the of and is"), []);
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, 'segment"')).map((searchHit) => searchHit.title), ["neither"]);
});

test("search matches word forms (routing finds routes), ignores stopwords and case", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("routing-handout.docx"), ...(await writeNotes(setup.rootDirectory, { "acks.md": "Each segment is ACKNOWLEDGED; duplicate ACKs mean a loss." }))]);
  const routingHits = await setup.materialIndex.search(setup.projectId, "Routing");
  assert.ok(routingHits.length >= 2 && routingHits.every((searchHit) => searchHit.materialId === "m1"));
  assert.equal((await setup.materialIndex.search(setup.projectId, "acknowledge segments"))[0]?.title, "acks");
  assert.equal((await setup.materialIndex.search(setup.projectId, "Dijkstra's algorithm"))[0]?.pageLabel, "§ 1");
  // BGP is in the handout's last paragraph, so its last section.
  const routingHandout = (await setup.materialIndex.listMaterials(setup.projectId))[0];
  assert.equal((await setup.materialIndex.search(setup.projectId, "bgp policy"))[0]?.pageNumber, routingHandout.pageCount);
});

test("a title match (the material's, or a note section's heading) lifts a page above an equal one", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(
    setup,
    await writeNotes(setup.rootDirectory, {
      "misc.md": "Some words about congestion control in networks.",
      "congestion.md": "Some words about congestion control in networks.",
    }),
  );
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, "congestion")).map((searchHit) => searchHit.title), ["congestion", "misc"]);

  // Same length, "routing" once in each (the heading line is part of its section's text): the heading decides.
  const headingSetup = await makeMaterialsSetup(testContext);
  await addAndIndex(headingSetup, await writeNotes(headingSetup.rootDirectory, { "notes.md": "# Introduction\nThis covers routing.\n# Routing\nThis covers everything." }));
  assert.deepEqual((await headingSetup.materialIndex.search(headingSetup.projectId, "routing")).map((searchHit) => searchHit.pageLabel), ["§ Routing", "§ Introduction"]);
  // A title alone, with no match in the text, isn't a hit (a book titled "TCP" doesn't return every page).
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, "misc")).length, 0);
});

test("search can be limited to some materials and to a number of hits", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(
    setup,
    await writeNotes(setup.rootDirectory, Object.fromEntries(Array.from({ length: 12 }, (_unused, noteIndex) => [`note ${noteIndex + 1}.md`, `TCP fact number ${noteIndex + 1}.`]))),
  );
  assert.equal((await setup.materialIndex.search(setup.projectId, "tcp")).length, 8, "8 by default");
  assert.equal((await setup.materialIndex.search(setup.projectId, "tcp", 3)).length, 3);
  assert.equal((await setup.materialIndex.search(setup.projectId, "tcp", 100)).length, 12);
  assert.deepEqual((await setup.materialIndex.search(setup.projectId, "tcp", 8, ["m2", "m5", "m99"])).map((searchHit) => searchHit.materialId).sort(), ["m2", "m5"]);
});

test("a snippet is about 300 characters around the best match, cut at words", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const filler = "This sentence only fills the page with words that nobody searches for. ".repeat(30);
  await addAndIndex(setup, await writeNotes(setup.rootDirectory, { "long.md": `${filler}After a timeout, ssthresh halves and cwnd restarts at one segment. ${filler}` }));
  const [searchHit] = await setup.materialIndex.search(setup.projectId, "ssthresh timeout");
  assert.match(searchHit.snippet, /^….*After a timeout, ssthresh halves and cwnd restarts at one segment\..*…$/);
  assert.ok(searchHit.snippet.length <= 302, `${searchHit.snippet.length} characters`);
  // Cut at words: the snippet is a run of whole words of the page.
  const snippetWords = searchHit.snippet.slice(1, -1);
  const pageText = `${filler}After a timeout, ssthresh halves and cwnd restarts at one segment. ${filler}`.replace(/\s+/g, " ");
  assert.ok(pageText.includes(` ${snippetWords} `), snippetWords);
});

// MARK: - Reading and rendering

test("readPages returns at most 5 pages; past the end and unknown materials are explained", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const headings = Array.from({ length: 8 }, (_unused, headingIndex) => `# Part ${headingIndex + 1}\nText of part ${headingIndex + 1}.`).join("\n");
  const [noteMaterial] = await addAndIndex(setup, await writeNotes(setup.rootDirectory, { "parts.md": headings }));
  assert.equal(noteMaterial.pageCount, 8);

  const { material, pages } = await setup.materialIndex.readPages(setup.projectId, "m1", 2, 9);
  assert.equal(material.materialId, "m1");
  assert.deepEqual(pages.map((page) => page.label), ["§ Part 2", "§ Part 3", "§ Part 4", "§ Part 5", "§ Part 6"]);
  assert.deepEqual((await setup.materialIndex.readPages(setup.projectId, "m1", 8)).pages.map((page) => page.number), [8]);
  assert.deepEqual((await setup.materialIndex.readPages(setup.projectId, "m1", 7, 3)).pages.map((page) => page.number), [7]);
  await assert.rejects(setup.materialIndex.readPages(setup.projectId, "m1", 9), /has 8 sections/);
  await assert.rejects(setup.materialIndex.readPages(setup.projectId, "m1", 0), /numbered from 1/);
  await assert.rejects(setup.materialIndex.readPages(setup.projectId, "m99", 1), /no material m99/);

  assert.deepEqual(await setup.materialIndex.getMaterialPage(setup.projectId, "m1", 3), { material, page: { number: 3, label: "§ Part 3", text: "# Part 3\nText of part 3." } });
  assert.equal((await setup.materialIndex.getMaterialPage(setup.projectId, "m1", 30)).page, null);
});

test("renderPage: a PDF page as a PNG, an image as itself, other kinds have no page images", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("congestion-control.pdf"), fixture("whiteboard.png"), fixture("tcp-notes.md")]);
  const pageImage = await setup.materialIndex.renderPage(setup.projectId, "m1", 2);
  assert.equal(pageImage?.mimeType, "image/png");
  const pngBytes = Buffer.from(pageImage!.base64, "base64");
  assert.equal(pngBytes.subarray(1, 4).toString("latin1"), "PNG");
  // The long edge is 2000 px (IHDR width and height are bytes 16–23).
  assert.equal(Math.max(pngBytes.readUInt32BE(16), pngBytes.readUInt32BE(20)), 2000);
  await assert.rejects(setup.materialIndex.renderPage(setup.projectId, "m1", 9), /has 5 pages/);

  const imageAsItself = await setup.materialIndex.renderPage(setup.projectId, "m2", 1);
  assert.deepEqual(imageAsItself, { mimeType: "image/png", base64: (await fs.readFile(fixture("whiteboard.png"))).toString("base64") });
  assert.equal(await setup.materialIndex.renderPage(setup.projectId, "m3", 1), null);
});

// MARK: - Changes on disk

test("a changed file is re-indexed (search keeps its old text meanwhile); an unchanged one isn't", async (testContext) => {
  // The second description of the board waits for the test, so the re-index can be watched mid-way.
  let releaseSecondDescription: () => void = () => {};
  const secondDescriptionGate = new Promise<void>((resolve) => (releaseSecondDescription = resolve));
  let reportSecondDescriptionStarted: () => void = () => {};
  const secondDescriptionStarted = new Promise<void>((resolve) => (reportSecondDescriptionStarted = resolve));
  let descriptionCount = 0;
  const setup = await makeMaterialsSetup(testContext, {
    describeImage: async () => {
      descriptionCount += 1;
      if (descriptionCount === 1) return "A whiteboard of the sawtooth.";
      reportSecondDescriptionStarted();
      await secondDescriptionGate;
      return "A whiteboard of cubic growth.";
    },
  });
  const vaultFolderPath = path.join(setup.rootDirectory, "vault");
  await fs.mkdir(vaultFolderPath);
  await fs.writeFile(path.join(vaultFolderPath, "tcp.md"), "# TCP\nReno halves the window.");
  await fs.writeFile(path.join(vaultFolderPath, "unchanged.md"), "# DNS\nNames to addresses.");
  await fs.copyFile(fixture("whiteboard.png"), path.join(vaultFolderPath, "board.png"));
  await setup.materialIndex.linkFolder(setup.projectId, vaultFolderPath);
  await setup.materialIndex.whenIdle();
  const materialsBefore = new Map((await setup.materialIndex.listMaterials(setup.projectId)).map((material) => [material.fileName, material]));

  await fs.writeFile(path.join(vaultFolderPath, "tcp.md"), "# TCP\nCubic grows the window as a cubic function of time.");
  const futureTime = new Date(Date.now() + 60_000);
  await fs.utimes(path.join(vaultFolderPath, "tcp.md"), futureTime, futureTime);
  await fs.utimes(path.join(vaultFolderPath, "board.png"), futureTime, futureTime);
  const refreshedMaterials = new Map((await setup.materialIndex.refreshLinkedFolders(setup.projectId)).map((material) => [material.fileName, material]));
  assert.equal(refreshedMaterials.get("tcp.md")?.status, "indexing");
  assert.equal(refreshedMaterials.get("board.png")?.status, "indexing");
  assert.equal(refreshedMaterials.get("unchanged.md")?.status, "indexed");

  await secondDescriptionStarted;
  assert.equal((await setup.materialIndex.search(setup.projectId, "sawtooth"))[0]?.materialId, materialsBefore.get("board.png")?.materialId, "the old text is searched while re-indexing");
  releaseSecondDescription();
  await setup.materialIndex.whenIdle();

  assert.deepEqual(await setup.materialIndex.search(setup.projectId, "reno"), []);
  assert.deepEqual(await setup.materialIndex.search(setup.projectId, "sawtooth"), []);
  assert.equal((await setup.materialIndex.search(setup.projectId, "cubic function"))[0]?.materialId, materialsBefore.get("tcp.md")?.materialId);
  assert.equal((await setup.materialIndex.search(setup.projectId, "cubic growth"))[0]?.materialId, materialsBefore.get("board.png")?.materialId);
  const materialsAfter = new Map((await setup.materialIndex.listMaterials(setup.projectId)).map((material) => [material.fileName, material]));
  assert.equal(materialsAfter.get("unchanged.md")?.indexedAt, materialsBefore.get("unchanged.md")?.indexedAt, "the unchanged note wasn't read again");
  assert.equal(materialsAfter.get("tcp.md")?.sourceModifiedAt, futureTime.toISOString());
  assert.equal(descriptionCount, 2);
});

test("a linked folder is indexed in place, skipping hidden folders, node_modules and other files; refresh follows adds, deletes and renames", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const vaultFolderPath = path.join(setup.rootDirectory, "Main vault", "Networks");
  const vaultFiles: Record<string, string> = {
    "tcp.md": "# TCP\nSlow start and congestion avoidance.",
    "Week 1/udp.md": "# UDP\nNo handshake, no congestion control.",
    ".obsidian/workspace.md": "# not a note",
    ".trash/deleted note.md": "# deleted",
    ".hidden/secret.md": "# hidden",
    "node_modules/package/readme.md": "# package",
    "archive.zip": "PK",
  };
  for (const [relativePath, contents] of Object.entries(vaultFiles)) {
    await fs.mkdir(path.dirname(path.join(vaultFolderPath, relativePath)), { recursive: true });
    await fs.writeFile(path.join(vaultFolderPath, relativePath), contents);
  }
  await fs.copyFile(fixture("sawtooth.excalidraw.md"), path.join(vaultFolderPath, "Sawtooth.excalidraw.md"));
  // A Cognify project or chat folder inside the vault is never read as notes, nor is Curzor's.
  await fs.mkdir(path.join(vaultFolderPath, "Cognify chat"), { recursive: true });
  await fs.writeFile(path.join(vaultFolderPath, "Cognify chat", ".cognify-chat.json"), "{}");
  await fs.writeFile(path.join(vaultFolderPath, "Cognify chat", "notes.md"), "# chat notes");
  await fs.mkdir(path.join(vaultFolderPath, "Curzor project", "chats", "Curzor chat"), { recursive: true });
  await fs.writeFile(path.join(vaultFolderPath, "Curzor project", ".curzor-project.json"), "{}");
  await fs.writeFile(path.join(vaultFolderPath, "Curzor project", "instructions.md"), "# Curzor instructions");
  await fs.writeFile(path.join(vaultFolderPath, "Curzor project", "chats", "Curzor chat", ".curzor-chat.json"), "{}");
  await fs.writeFile(path.join(vaultFolderPath, "Curzor project", "chats", "Curzor chat", "notes.md"), "# Curzor chat notes");

  const linkedMaterials = await setup.materialIndex.linkFolder(setup.projectId, vaultFolderPath);
  assert.deepEqual(linkedMaterials.map((material) => [material.materialId, material.title, material.kind, material.linkId]), [
    ["m1", "Sawtooth", "drawing", "l1"],
    ["m2", "tcp", "note", "l1"],
    ["m3", "Week 1/udp", "note", "l1"],
  ]);
  assert.equal(linkedMaterials[2].filePath, path.join(vaultFolderPath, "Week 1/udp.md"));
  await setup.materialIndex.whenIdle();
  assert.deepEqual(await fs.readdir(path.join(setup.projectFolderPath, "materials")), [".index"], "nothing was copied");
  assert.equal((await setup.materialIndex.search(setup.projectId, "ssthresh"))[0]?.title, "Sawtooth");

  // Add one, delete one, rename one (a rename keeps the material's ID, so old citations still work).
  await fs.writeFile(path.join(vaultFolderPath, "dns.md"), "# DNS\nNames to addresses.");
  await fs.rm(path.join(vaultFolderPath, "tcp.md"));
  await fs.rename(path.join(vaultFolderPath, "Week 1/udp.md"), path.join(vaultFolderPath, "Week 1/User datagrams.md"));
  const refreshedMaterials = await setup.materialIndex.refreshLinkedFolders(setup.projectId);
  assert.deepEqual(refreshedMaterials.map((material) => [material.materialId, material.title]), [
    ["m1", "Sawtooth"],
    ["m3", "Week 1/User datagrams"],
    ["m4", "dns"],
  ]);
  assert.deepEqual(setup.removedMaterialIds, ["m2"]);
  await setup.materialIndex.whenIdle();
  assert.equal((await setup.materialIndex.search(setup.projectId, "handshake"))[0]?.materialId, "m3");
  assert.equal((await setup.materialIndex.listMaterials(setup.projectId)).find((material) => material.materialId === "m3")?.status, "indexed");

  // Removing a linked material never touches the file, and refreshes leave it out; linking the folder again brings it back.
  await setup.materialIndex.removeMaterial(setup.projectId, "m1");
  assert.equal(await fs.access(path.join(vaultFolderPath, "Sawtooth.excalidraw.md")).then(() => true, () => false), true);
  assert.ok(!(await setup.materialIndex.refreshLinkedFolders(setup.projectId)).some((material) => material.title === "Sawtooth"));
  const relinkedMaterials = await setup.materialIndex.linkFolder(setup.projectId, vaultFolderPath);
  assert.deepEqual(relinkedMaterials.find((material) => material.title === "Sawtooth")?.materialId, "m5");
  assert.equal((await setup.projectStore.listLinks(setup.projectId)).length, 1);
});

test("a linked folder that goes missing keeps its materials, marked, until it's back", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const vaultFolderPath = path.join(setup.rootDirectory, "External drive vault");
  await fs.mkdir(vaultFolderPath);
  await fs.writeFile(path.join(vaultFolderPath, "notes.md"), "# Notes\nRouting tables.");
  await setup.materialIndex.linkFolder(setup.projectId, vaultFolderPath);
  await setup.materialIndex.whenIdle();

  await fs.rename(vaultFolderPath, `${vaultFolderPath} (unplugged)`);
  const [missingMaterial] = await setup.materialIndex.refreshLinkedFolders(setup.projectId);
  assert.equal(missingMaterial.status, "failed");
  assert.match(missingMaterial.errorMessage ?? "", /The linked folder “External drive vault” isn't there/);
  assert.deepEqual(await setup.materialIndex.search(setup.projectId, "routing"), []);

  await fs.rename(`${vaultFolderPath} (unplugged)`, vaultFolderPath);
  const [backMaterial] = await setup.materialIndex.refreshLinkedFolders(setup.projectId);
  assert.equal(backMaterial.status, "indexed");
  assert.equal(backMaterial.materialId, missingMaterial.materialId);
  assert.equal((await setup.materialIndex.search(setup.projectId, "routing")).length, 1);
});

test("files dropped into materials/ in Finder are picked up, and ones deleted there are dropped", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  const [noteMaterial] = await addAndIndex(setup, [fixture("tcp-notes.md")]);
  await fs.copyFile(fixture("plain-notes.txt"), path.join(setup.projectFolderPath, "materials", "dropped in Finder.txt"));
  await fs.rm(noteMaterial.filePath);
  const materials = await setup.materialIndex.refreshLinkedFolders(setup.projectId);
  assert.deepEqual(materials.map((material) => [material.materialId, material.title, material.linkId]), [["m2", "dropped in Finder", null]]);
  await setup.materialIndex.whenIdle();
  assert.equal((await setup.materialIndex.search(setup.projectId, "duplicate ACK"))[0]?.materialId, "m2");
  // Adding a file that's already in materials/ registers it in place rather than copying it beside itself.
  const [inPlaceMaterial] = await setup.materialIndex.addMaterials(setup.projectId, [path.join(setup.projectFolderPath, "materials", "dropped in Finder.txt")]);
  assert.equal(inPlaceMaterial.materialId, "m2");
});

test("copied materials follow a renamed project; an index left mid-indexing by a quit is resumed", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("tcp-notes.md")]);
  const renamedProject = await setup.projectStore.updateProject(setup.projectId, { name: "Networks (renamed)" });
  const [material] = await setup.materialIndex.listMaterials(setup.projectId);
  assert.equal(material.filePath, path.join(renamedProject.folderPath, "materials", "tcp-notes.md"));
  assert.equal((await setup.materialIndex.readPages(setup.projectId, "m1", 3)).pages[0].label, "§ Slow start");

  // As if the bridge quit while m1 was being indexed.
  const indexFilePath = path.join(renamedProject.folderPath, "materials/.index/index.json");
  const indexFile = JSON.parse(await fs.readFile(indexFilePath, "utf8"));
  Object.assign(indexFile.materials[0], { status: "indexing", indexedAt: null, pageCount: 0 });
  await fs.writeFile(indexFilePath, JSON.stringify(indexFile));
  const updates: string[] = [];
  const restartedMaterialIndex = new MaterialIndex(setup.projectStore, {
    pdfHelperPath: null,
    describeImage: async () => "",
    onMaterialUpdated: (_projectId, updatedMaterial) => updates.push(`${updatedMaterial.materialId} ${updatedMaterial.status}`),
  });
  assert.equal((await restartedMaterialIndex.listMaterials(setup.projectId))[0].status, "indexing");
  await restartedMaterialIndex.whenIdle();
  assert.deepEqual(updates, ["m1 indexed"]);
  assert.equal((await restartedMaterialIndex.listMaterials(setup.projectId))[0].pageCount, 4);
});

test("a hand-edited index entry with an unusable ID or file name is ignored, never used as a path", async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("tcp-notes.md")]);
  const indexFilePath = path.join(setup.projectFolderPath, "materials/.index/index.json");
  const indexFile = JSON.parse(await fs.readFile(indexFilePath, "utf8"));
  indexFile.materials.push({ ...indexFile.materials[0], materialId: "m2", fileName: "" }, { ...indexFile.materials[0], materialId: "../m3" });
  await fs.writeFile(indexFilePath, JSON.stringify(indexFile));
  assert.deepEqual((await setup.materialIndex.listMaterials(setup.projectId)).map((material) => material.materialId), ["m1"]);
  await assert.rejects(setup.materialIndex.removeMaterial(setup.projectId, "m2"), /no material m2/);
  assert.ok((await fs.stat(path.join(setup.projectFolderPath, "materials"))).isDirectory());
});

// MARK: - Tools and citations

test("the tools give Claude hits, pages and page images with their exact citations", { skip: !isPdfHelperBuilt && "bin/cognify-pdf isn't built" }, async (testContext) => {
  const setup = await makeMaterialsSetup(testContext);
  await addAndIndex(setup, [fixture("congestion-control.pdf"), fixture("lecture-slides.pptx"), fixture("tcp-notes.md")]);
  const tools = createMaterialTools(setup.materialIndex, setup.projectId);
  assert.deepEqual(tools.map((materialTool) => materialTool.name), ["search_materials", "read_material_pages", "view_material_page"]);
  assert.ok(tools.every((materialTool) => materialTool._meta?.["anthropic/alwaysLoad"] === true));
  const [searchTool, readTool, viewTool] = tools;

  const searchText = textOfToolResult(await searchTool.handler({ query: "slow start threshold" }, {}));
  assert.match(searchText, /^\d+ pages? for “slow start threshold”, best first:/);
  assert.match(searchText, /1\. m1 “congestion-control”, page 2 \(printed p\. xiv\)\. Cite as \[congestion-control, p\. xiv\]\(cite:m1\?page=2\)/);
  assert.match(searchText, /\[tcp-notes, § Slow start\]\(cite:m3\?page=3\)/);
  assert.match(textOfToolResult(await searchTool.handler({ query: "quantum entanglement" }, {})), /^Nothing in the materials matches/);

  const readText = textOfToolResult(await readTool.handler({ materialId: "m1", fromPage: 3, toPage: 4 }, {}));
  assert.match(readText, /^m1 “congestion-control” \(pdf, 5 pages\):/);
  assert.match(readText, /--- page 3 \(printed p\. 1\)\. Cite as \[congestion-control, p\. 1\]\(cite:m1\?page=3\) ---\nChapter 1 Slow start/);
  assert.match(readText, /page 4 \(printed p\. 2\)/);
  const slideText = textOfToolResult(await readTool.handler({ materialId: "m2", fromPage: 2 }, {}));
  assert.match(slideText, /--- slide 2\. Cite as \[lecture-slides, slide 2\]\(cite:m2\?page=2\) ---/);
  const failedRead = await readTool.handler({ materialId: "m9", fromPage: 1 }, {});
  assert.equal(failedRead.isError, true);
  assert.match(textOfToolResult(failedRead), /no material m9/);

  const viewResult = await viewTool.handler({ materialId: "m1", pageNumber: 2 }, {});
  assert.equal(viewResult.isError, undefined);
  assert.match(textOfToolResult(viewResult), /Cite it as \[congestion-control, p\. xiv\]\(cite:m1\?page=2\)/);
  const imageBlock = viewResult.content.find((block) => block.type === "image") as { type: "image"; data: string; mimeType: string };
  assert.equal(imageBlock.mimeType, "image/png");
  assert.ok(imageBlock.data.length > 1000);
  const noImageResult = await viewTool.handler({ materialId: "m2", pageNumber: 1 }, {});
  assert.equal(noImageResult.isError, true);
  assert.match(textOfToolResult(noImageResult), /is slides: it has no page images/);
});

test("describeMaterialsForPrompt lists each material's ID, title, kind and size, and what isn't ready", () => {
  const baseMaterial: StoredMaterial = {
    materialId: "m1",
    title: "Kurose & Ross",
    fileName: "Kurose & Ross.pdf",
    filePath: "/x/Kurose & Ross.pdf",
    linkId: null,
    kind: "pdf",
    pageCount: 852,
    status: "indexed",
    errorMessage: null,
    sourceSize: 1,
    sourceModifiedAt: "2026-11-08T00:00:00.000Z",
    indexedAt: "2026-11-08T00:00:00.000Z",
  };
  assert.equal(
    describeMaterialsForPrompt([
      baseMaterial,
      { ...baseMaterial, materialId: "m2", title: "Lecture 5", kind: "slides", pageCount: 40 },
      { ...baseMaterial, materialId: "m3", title: "TCP notes", kind: "note", pageCount: 1 },
      { ...baseMaterial, materialId: "m4", title: "Whiteboard", kind: "image", pageCount: 1 },
      { ...baseMaterial, materialId: "m5", title: "Big book", status: "indexing", indexedAt: null, pageCount: 0 },
      { ...baseMaterial, materialId: "m6", title: "Deck", kind: "slides", status: "failed", errorMessage: "Keynote", indexedAt: null },
    ]),
    "m1 Kurose & Ross (pdf, 852 pages); m2 Lecture 5 (slides, 40 slides); m3 TCP notes (note, 1 section); m4 Whiteboard (image); " +
      "m5 Big book (pdf, still being indexed); m6 Deck (slides, couldn't be read)",
  );
  assert.equal(describeMaterialsForPrompt([]), "");
  assert.equal(makeCitation({ materialId: "m3", title: "Notes [draft]" }, 2, "§ Slow start"), "[Notes draft, § Slow start](cite:m3?page=2)");
});
