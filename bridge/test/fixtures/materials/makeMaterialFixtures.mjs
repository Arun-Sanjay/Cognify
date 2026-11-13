// Makes the small project-material fixtures the offline tests read
// (bridge/test/materials.test.ts). Run from bridge/ after changing it:
//
//   node test/fixtures/materials/makeMaterialFixtures.mjs
//
// Every file is built from scratch with known contents, so the tests can
// check exactly what each extractor returns:
//   congestion-control.pdf     5 pages with PDF page labels xiii, xiv, 1, 2, "Back cover" (hand-assembled PDF)
//   lecture-slides.pptx        3 slides whose presentation order differs from their file names, one with speaker notes
//   routing-handout.docx       about 1100 words in 12 paragraphs (written by textutil from HTML)
//   tcp-notes.md               YAML front matter, text before the first heading, #/##/### headings, a fenced block with a # line
//   plain-notes.txt            no headings at all
//   handshake.excalidraw       an Excalidraw scene: bound, free, deleted text and a named frame
//   sawtooth.excalidraw.md     an Obsidian Excalidraw drawing stored as compressed-json, with an empty Text Elements section
//   whiteboard.png             an 8×8 PNG (its "description" comes from the test's fake describer)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import lzString from "lz-string";

const fixturesDirectory = path.dirname(fileURLToPath(import.meta.url));

// MARK: PDF

/** Escapes text for a PDF literal string. */
function pdfLiteral(text) {
  return `(${text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")})`;
}

function makePdfWithPageLabels(pageLines) {
  const objects = [];
  const pageObjectNumbers = pageLines.map((_, pageIndex) => 4 + pageIndex * 2);
  // Page labels: pages 1–2 are front matter numbered in lowercase roman from xiii,
  // pages 3–4 restart in decimal at 1 (like a textbook's preface and chapter 1),
  // and page 5 is labelled with a word only (a prefix and no numbering style).
  objects[1] =
    `<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [0 << /S /r /St 13 >> 2 << /S /D /St 1 >> 4 << /P (Back cover) >>] >> >>`;
  objects[2] = `<< /Type /Pages /Kids [${pageObjectNumbers.map((objectNumber) => `${objectNumber} 0 R`).join(" ")}] /Count ${pageLines.length} >>`;
  objects[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
  pageLines.forEach((lines, pageIndex) => {
    const pageObjectNumber = pageObjectNumbers[pageIndex];
    const contentObjectNumber = pageObjectNumber + 1;
    const contentStream = [
      "BT",
      "/F1 14 Tf",
      "72 720 Td",
      ...lines.flatMap((line, lineIndex) => (lineIndex === 0 ? [`${pdfLiteral(line)} Tj`] : ["0 -22 Td", `${pdfLiteral(line)} Tj`])),
      "ET",
    ].join("\n");
    objects[pageObjectNumber] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectNumber} 0 R >>`;
    objects[contentObjectNumber] = `<< /Length ${Buffer.byteLength(contentStream, "latin1")} >>\nstream\n${contentStream}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const byteOffsets = [];
  for (let objectNumber = 1; objectNumber < objects.length; objectNumber++) {
    byteOffsets[objectNumber] = Buffer.byteLength(pdf, "latin1");
    pdf += `${objectNumber} 0 obj\n${objects[objectNumber]}\nendobj\n`;
  }
  const crossReferenceOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let objectNumber = 1; objectNumber < objects.length; objectNumber++) {
    pdf += `${String(byteOffsets[objectNumber]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${crossReferenceOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

fs.writeFileSync(
  path.join(fixturesDirectory, "congestion-control.pdf"),
  makePdfWithPageLabels([
    ["Preface", "This book is about computer networks.", "It explains how the Internet moves data."],
    ["Notation", "cwnd is the congestion window.", "ssthresh is the slow start threshold."],
    ["Chapter 1 Slow start", "TCP slow start doubles the congestion window", "every round trip until cwnd reaches ssthresh."],
    ["Congestion avoidance", "After ssthresh the window grows by one segment", "per round trip. A timeout halves ssthresh."],
    ["Printed in the Netherlands."],
  ]),
);

// MARK: PPTX

const presentationNamespaces =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A slide whose text boxes each hold the given paragraphs (already XML-escaped). */
function makeSlideXml(textBoxes) {
  const shapes = textBoxes
    .map(
      (paragraphs, shapeIndex) =>
        `<p:sp><p:nvSpPr><p:cNvPr id="${shapeIndex + 2}" name="Text ${shapeIndex + 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>` +
        `<p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs.map((paragraph) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${paragraph}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`,
    )
    .join("");
  return `${xmlDeclaration}<p:sld ${presentationNamespaces}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:sld>`;
}

function relationshipsXml(relationships) {
  return (
    `${xmlDeclaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    relationships.map(({ id, type, target }) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("") +
    `</Relationships>`
  );
}

const pptxParts = {
  "[Content_Types].xml":
    `${xmlDeclaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
    [1, 2, 3].map((slideNumber) => `<Override PartName="/ppt/slides/slide${slideNumber}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("") +
    `<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>`,
  "_rels/.rels": relationshipsXml([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]),
  // The deck was reordered in PowerPoint: slide3.xml is shown first, then slide1.xml, then slide2.xml.
  "ppt/presentation.xml":
    `${xmlDeclaration}<p:presentation ${presentationNamespaces}><p:sldIdLst>` +
    `<p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId1"/><p:sldId id="258" r:id="rId2"/></p:sldIdLst></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": relationshipsXml([
    { id: "rId1", type: "slide", target: "slides/slide1.xml" },
    { id: "rId2", type: "slide", target: "slides/slide2.xml" },
    { id: "rId3", type: "slide", target: "slides/slide3.xml" },
  ]),
  "ppt/slides/slide3.xml": makeSlideXml([["Lecture 5: TCP"], ["Reliable transport &amp; congestion control"]]),
  "ppt/slides/slide1.xml": makeSlideXml([["Slow start"], ["The sender&#8217;s cwnd doubles every RTT", "Until it reaches ssthresh"]]),
  "ppt/slides/_rels/slide1.xml.rels": relationshipsXml([{ id: "rId2", type: "notesSlide", target: "../notesSlides/notesSlide1.xml" }]),
  "ppt/slides/slide2.xml": makeSlideXml([["Fast retransmit"], ["Three duplicate ACKs trigger a retransmission"]]),
  "ppt/notesSlides/notesSlide1.xml":
    `${xmlDeclaration}<p:notes ${presentationNamespaces}><p:cSld><p:spTree><p:sp><p:txBody>` +
    `<a:p><a:r><a:t>Remind them: exponential growth, not linear.</a:t></a:r></a:p>` +
    `<a:p><a:fld id="{1}" type="slidenum"><a:t>2</a:t></a:fld></a:p>` +
    `</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
};

const scratchDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "cognify-material-fixtures-"));
try {
  const pptxSourceDirectory = path.join(scratchDirectory, "pptx");
  for (const [partName, partContents] of Object.entries(pptxParts)) {
    fs.mkdirSync(path.dirname(path.join(pptxSourceDirectory, partName)), { recursive: true });
    fs.writeFileSync(path.join(pptxSourceDirectory, partName), partContents);
  }
  const pptxPath = path.join(fixturesDirectory, "lecture-slides.pptx");
  fs.rmSync(pptxPath, { force: true });
  execFileSync("/usr/bin/zip", ["-q", "-X", "-r", pptxPath, "."], { cwd: pptxSourceDirectory });

  // MARK: DOCX (textutil writes it from HTML)

  const routingTopics = [
    "Dijkstra's algorithm computes least-cost paths from one router to every other router using the full topology.",
    "Link-state routing floods each router's link costs to every router, so every router builds the same map.",
    "Oscillations can happen when link costs depend on the traffic they carry.",
    "Hierarchical routing groups routers into autonomous systems to keep routing tables small.",
    "Forwarding tables are filled in by the routing algorithm and used by the data plane.",
    "Distance-vector routing has each router share its estimates with its neighbours only.",
    "The Bellman-Ford equation relates a router's cost to a destination to its neighbours' costs.",
    "Count-to-infinity is the slow convergence after a link cost increases.",
    "Poisoned reverse tells a neighbour an infinite cost to break two-node loops.",
    "Intra-domain routing protocols such as OSPF run inside one autonomous system.",
    "Inter-domain routing glues the autonomous systems of the Internet together.",
    "BGP advertises reachability with path attributes and lets each network apply its own policy.",
  ];
  const fillerSentence =
    "Each router keeps the information it needs, updates it when neighbours report changes, and passes packets along the best path it currently knows.";
  const paragraphs = routingTopics.map((topicSentence) => `${topicSentence} ${Array(5).fill(fillerSentence).join(" ")}`);
  const handoutHtmlPath = path.join(scratchDirectory, "routing-handout.html");
  fs.writeFileSync(
    handoutHtmlPath,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Routing handout</title></head><body>${paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join("")}</body></html>`,
  );
  execFileSync("/usr/bin/textutil", ["-convert", "docx", "-strip", handoutHtmlPath, "-output", path.join(fixturesDirectory, "routing-handout.docx")]);
} finally {
  fs.rmSync(scratchDirectory, { recursive: true, force: true });
}

// MARK: Notes

fs.writeFileSync(
  path.join(fixturesDirectory, "tcp-notes.md"),
  [
    "---",
    "tags: [networks, tcp]",
    "aliases: [TCP notes]",
    "---",
    "Notes from the transport lectures, written before the first heading.",
    "",
    "# TCP congestion control",
    "TCP keeps a congestion window (cwnd) on the sender.",
    "",
    "## Slow start",
    "The window doubles every round trip until it reaches ssthresh.",
    "",
    "```bash",
    "# this line is code, not a heading",
    "ss -ti",
    "```",
    "",
    "### Fast recovery ###",
    "After three duplicate ACKs, the sender halves cwnd and skips slow start.",
    "",
  ].join("\n"),
);

fs.writeFileSync(
  path.join(fixturesDirectory, "plain-notes.txt"),
  "Questions for the tutorial.\nWhy does TCP halve the window on a loss?\nWhat does a duplicate ACK tell the sender?\n",
);

// MARK: Drawings

function makeTextElement(id, text, extra = {}) {
  return { id, type: "text", x: 0, y: 0, width: 100, height: 20, text, originalText: text, fontSize: 20, isDeleted: false, ...extra };
}

fs.writeFileSync(
  path.join(fixturesDirectory, "handshake.excalidraw"),
  JSON.stringify(
    {
      type: "excalidraw",
      version: 2,
      source: "https://excalidraw.com",
      elements: [
        { id: "frame1", type: "frame", name: "Three-way handshake", x: -50, y: -50, width: 600, height: 400, isDeleted: false },
        { id: "box1", type: "rectangle", x: 0, y: 0, width: 120, height: 60, isDeleted: false, boundElements: [{ id: "label1", type: "text" }] },
        makeTextElement("label1", "Client", { containerId: "box1" }),
        makeTextElement("label2", "Server"),
        // Wrapped text: `text` has the wrap's line break, `originalText` what the user typed.
        makeTextElement("label3", "SYN,\nSYN-ACK, ACK", { originalText: "SYN, SYN-ACK, ACK" }),
        makeTextElement("label4", "an erased label", { isDeleted: true }),
      ],
      appState: { viewBackgroundColor: "#ffffff" },
      files: {},
    },
    null,
    2,
  ),
);

const sawtoothScene = {
  type: "excalidraw",
  version: 2,
  source: "https://github.com/zsviczian/obsidian-excalidraw-plugin",
  elements: [makeTextElement("t1", "cwnd"), makeTextElement("t2", "ssthresh"), makeTextElement("t3", "time (RTTs)"), makeTextElement("t4", "deleted note", { isDeleted: true })],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
};
// The plugin writes the compressed scene in 256-character lines separated by blank lines.
const compressedScene = lzString.compressToBase64(JSON.stringify(sawtoothScene));
const compressedLines = compressedScene.match(/.{1,256}/g) ?? [];
fs.writeFileSync(
  path.join(fixturesDirectory, "sawtooth.excalidraw.md"),
  [
    "---",
    "",
    "excalidraw-plugin: parsed",
    "tags: [excalidraw]",
    "",
    "---",
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'",
    "",
    "Drawn after lecture 5: the sawtooth.",
    "",
    "# Excalidraw Data",
    "",
    "## Text Elements",
    "%%",
    "## Drawing",
    "```compressed-json",
    compressedLines.join("\n\n"),
    "```",
    "%%",
    "",
  ].join("\n"),
);

// MARK: Image

function makeSolidPng(width, height, [red, green, blue]) {
  const chunk = (type, data) => {
    const typeAndData = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(zlib.crc32(typeAndData));
    return Buffer.concat([length, typeAndData, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor RGB
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.from([0, ...Array(width).fill([red, green, blue]).flat()])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(fixturesDirectory, "whiteboard.png"), makeSolidPng(8, 8, [10, 132, 255]));

console.log(`Wrote the material fixtures to ${fixturesDirectory}`);
