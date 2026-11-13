// Images of materials for Claude (Phase 6): a PDF page rendered by the
// PDFKit helper, or an image material itself, as base64 PNG or JPEG that the
// API accepts.
//
// Two limits shape this. The long edge stays at most 2000 px: once a request
// carries more than 20 images the API rejects any image over 2000 px, and
// Claude Code resends the whole chat every turn (the same reason screenshots
// are 2000 px, ScreenCaptureService.swift). And an image must stay under 5 MB,
// so anything bigger (a phone photo, a dense figure page as PNG) is
// re-encoded as JPEG with macOS's sips.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { helperErrorMessage, isExecutableFile, MaterialExtractionError } from "./extractText.js";

const runExecutable = promisify(execFile);

const sipsPath = "/usr/bin/sips";
const pdftoppmFallbackPath = "/opt/homebrew/bin/pdftoppm";

export const maximumImageLongEdgePixels = 2000;
/** Under the API's 5 MB per image with room to spare. */
const maximumImageBytes = 3_750_000;
const imageToolTimeoutMilliseconds = 120_000;

export type ImageForClaude = { mimeType: "image/png" | "image/jpeg"; base64: string };

/**
 * The image as the API takes it: a PNG or JPEG within the limits is sent as
 * it is; anything else (HEIC, GIF, WebP, too large) becomes a JPEG at most
 * 2000 px on its long edge.
 */
export async function readImageForClaude(imagePath: string): Promise<ImageForClaude> {
  const imageProperties = await readImageProperties(imagePath);
  const fileSize = (await fs.stat(imagePath)).size;
  const sendableFormat = imageProperties.format === "png" ? "image/png" : imageProperties.format === "jpeg" ? "image/jpeg" : null;
  if (sendableFormat && fileSize <= maximumImageBytes && imageProperties.longEdgePixels <= maximumImageLongEdgePixels) {
    return { mimeType: sendableFormat, base64: (await fs.readFile(imagePath)).toString("base64") };
  }
  return convertToJpegWithinLimits(imagePath, imageProperties.longEdgePixels);
}

/**
 * One PDF page as an image: the PDFKit helper renders it (white background,
 * long edge 2000 px); without the helper, pdftoppm. A page too heavy as PNG
 * is sent as JPEG.
 */
export async function renderPdfPageForClaude(pdfHelperPath: string | null, pdfPath: string, pageNumber: number): Promise<ImageForClaude> {
  const scratchDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-page-"));
  try {
    const renderedPagePath = path.join(scratchDirectory, "page.png");
    if (pdfHelperPath && (await isExecutableFile(pdfHelperPath))) {
      try {
        await runExecutable(pdfHelperPath, ["render", pdfPath, String(pageNumber), renderedPagePath, String(maximumImageLongEdgePixels)], {
          timeout: imageToolTimeoutMilliseconds,
          encoding: "utf8",
        });
      } catch (error) {
        throw new MaterialExtractionError(helperErrorMessage((error as { stderr?: string }).stderr) || `Page ${pageNumber} couldn't be drawn`);
      }
    } else if (await isExecutableFile(pdftoppmFallbackPath)) {
      const outputPrefix = path.join(scratchDirectory, "page");
      await runExecutable(
        pdftoppmFallbackPath,
        ["-f", String(pageNumber), "-l", String(pageNumber), "-png", "-singlefile", "-scale-to", String(maximumImageLongEdgePixels), pdfPath, outputPrefix],
        { timeout: imageToolTimeoutMilliseconds, encoding: "utf8" },
      );
    } else {
      throw new MaterialExtractionError("Cognify can't draw PDF pages yet: build its PDF helper (cd bridge && npm run build:tools)");
    }
    const renderedPageBytes = await fs.readFile(renderedPagePath);
    if (renderedPageBytes.length <= maximumImageBytes) return { mimeType: "image/png", base64: renderedPageBytes.toString("base64") };
    return convertToJpegWithinLimits(renderedPagePath, maximumImageLongEdgePixels);
  } finally {
    await fs.rm(scratchDirectory, { recursive: true, force: true });
  }
}

type ImageProperties = { format: string; longEdgePixels: number };

async function readImageProperties(imagePath: string): Promise<ImageProperties> {
  let sipsOutput: string;
  try {
    ({ stdout: sipsOutput } = await runExecutable(sipsPath, ["-g", "format", "-g", "pixelWidth", "-g", "pixelHeight", imagePath], {
      timeout: imageToolTimeoutMilliseconds,
      encoding: "utf8",
    }));
  } catch {
    throw new MaterialExtractionError("This image couldn't be opened");
  }
  const pixelWidth = Number(/pixelWidth:\s*(\d+)/.exec(sipsOutput)?.[1] ?? 0);
  const pixelHeight = Number(/pixelHeight:\s*(\d+)/.exec(sipsOutput)?.[1] ?? 0);
  if (pixelWidth === 0 || pixelHeight === 0) throw new MaterialExtractionError("This image couldn't be opened");
  return { format: /format:\s*(\S+)/.exec(sipsOutput)?.[1]?.toLowerCase() ?? "", longEdgePixels: Math.max(pixelWidth, pixelHeight) };
}

/** A JPEG copy, scaled down (never up) to the long-edge limit; a second, smaller try if it's still too heavy. */
async function convertToJpegWithinLimits(imagePath: string, longEdgePixels: number): Promise<ImageForClaude> {
  const scratchDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-image-"));
  try {
    const attempts = [
      { maximumLongEdge: maximumImageLongEdgePixels, jpegQuality: 85 },
      { maximumLongEdge: 1600, jpegQuality: 70 },
    ];
    for (const [attemptIndex, attempt] of attempts.entries()) {
      const jpegPath = path.join(scratchDirectory, `image-${attemptIndex}.jpg`);
      // sips -Z also scales small images up, so it's only passed when the image is too big.
      const resizeArguments = longEdgePixels > attempt.maximumLongEdge ? ["-Z", String(attempt.maximumLongEdge)] : [];
      try {
        await runExecutable(sipsPath, ["-s", "format", "jpeg", "-s", "formatOptions", String(attempt.jpegQuality), ...resizeArguments, imagePath, "--out", jpegPath], {
          timeout: imageToolTimeoutMilliseconds,
          encoding: "utf8",
        });
      } catch {
        throw new MaterialExtractionError("This image couldn't be converted for Claude");
      }
      const jpegBytes = await fs.readFile(jpegPath);
      if (jpegBytes.length <= maximumImageBytes || attemptIndex === attempts.length - 1) {
        return { mimeType: "image/jpeg", base64: jpegBytes.toString("base64") };
      }
    }
    throw new MaterialExtractionError("This image couldn't be converted for Claude");
  } finally {
    await fs.rm(scratchDirectory, { recursive: true, force: true });
  }
}
