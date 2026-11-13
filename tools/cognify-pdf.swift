// cognify-pdf: the bridge's PDF helper (Phase 6, project materials), using
// Apple's PDFKit. Built by `npm run build:tools` in bridge/:
//   swiftc -O tools/cognify-pdf.swift -o bridge/bin/cognify-pdf
//
//   cognify-pdf text <file.pdf>
//       → JSON on stdout: { "pageCount": N, "pages": [{ "number": 1, "label": "p. 1", "text": "…" }, …] }
//         label: what a citation calls the page. The PDF's own page label when it has one: "p. xiv",
//         "p. 245", "p. A-3" for one that reads as a page number, the word itself for one that doesn't
//         ("Cover"); else "p. <number>".
//   cognify-pdf render <file.pdf> <pageNumber> <out.png> <maximumPixels>
//       → writes the page as a PNG, its long side at most maximumPixels; prints { "width": W, "height": H }.
//
// Errors go to stderr with exit status 1. It never touches Cognify.app or its
// permissions (it's a separate command-line program, not built with xcodebuild).

import AppKit
import Foundation
import PDFKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func printJSON(_ value: Any) {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { fail("Could not encode the result") }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func openDocument(_ path: String) -> PDFDocument {
    guard let document = PDFDocument(url: URL(fileURLWithPath: path)) else { fail("Not a readable PDF: \(path)") }
    if document.isLocked, !document.unlock(withPassword: "") { fail("The PDF is password-protected: \(path)") }
    return document
}

/// What a citation calls the page: its printed number ("p. xiv", "p. 245") when the PDF labels it, a
/// word label as itself ("Cover", not "p. Cover"), or its position in the file.
func citationLabel(ownLabel: String, pageNumber: Int) -> String {
    if ownLabel.isEmpty || ownLabel == String(pageNumber) { return "p. \(pageNumber)" }
    let isRomanNumeral = ownLabel.range(of: #"^[ivxlcdmIVXLCDM]+$"#, options: .regularExpression) != nil
    let containsDigit = ownLabel.rangeOfCharacter(from: .decimalDigits) != nil
    return isRomanNumeral || containsDigit ? "p. \(ownLabel)" : ownLabel
}

/// The page's text with layout noise tidied: runs of spaces folded, hyphenated line breaks joined.
func cleanedText(_ rawText: String) -> String {
    var text = rawText.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    text = text.replacingOccurrences(of: #"(\w)-\n(\w)"#, with: "$1$2", options: .regularExpression)
    text = text.replacingOccurrences(of: #"[ \t]+"#, with: " ", options: .regularExpression)
    text = text.replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
}

let arguments = CommandLine.arguments
guard arguments.count >= 3 else { fail("usage: cognify-pdf text <file.pdf> | cognify-pdf render <file.pdf> <pageNumber> <out.png> <maximumPixels>") }

switch arguments[1] {
case "text":
    let document = openDocument(arguments[2])
    var pages: [[String: Any]] = []
    for pageIndex in 0..<document.pageCount {
        guard let page = document.page(at: pageIndex) else { continue }
        let pageNumber = pageIndex + 1
        let ownLabel = page.label?.trimmingCharacters(in: .whitespaces) ?? ""
        pages.append(["number": pageNumber, "label": citationLabel(ownLabel: ownLabel, pageNumber: pageNumber), "text": cleanedText(page.string ?? "")])
    }
    printJSON(["pageCount": document.pageCount, "pages": pages])

case "render":
    guard arguments.count >= 6, let pageNumber = Int(arguments[3]), let maximumPixels = Double(arguments[5]) else {
        fail("usage: cognify-pdf render <file.pdf> <pageNumber> <out.png> <maximumPixels>")
    }
    let document = openDocument(arguments[2])
    guard pageNumber >= 1, pageNumber <= document.pageCount, let page = document.page(at: pageNumber - 1) else {
        fail("No page \(pageNumber) (the PDF has \(document.pageCount))")
    }
    let pageBounds = page.bounds(for: .mediaBox)
    let scale = min(4, maximumPixels / max(pageBounds.width, pageBounds.height))
    let pixelWidth = Int((pageBounds.width * scale).rounded())
    let pixelHeight = Int((pageBounds.height * scale).rounded())
    guard let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixelWidth, pixelsHigh: pixelHeight, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    ), let graphicsContext = NSGraphicsContext(bitmapImageRep: bitmap) else { fail("Could not make an image") }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = graphicsContext
    let cgContext = graphicsContext.cgContext
    cgContext.setFillColor(NSColor.white.cgColor)
    cgContext.fill(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))
    cgContext.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: cgContext)
    NSGraphicsContext.restoreGraphicsState()
    guard let pngData = bitmap.representation(using: .png, properties: [:]) else { fail("Could not encode the PNG") }
    do {
        try pngData.write(to: URL(fileURLWithPath: arguments[4]))
    } catch {
        fail("Could not write \(arguments[4]): \(error.localizedDescription)")
    }
    printJSON(["width": pixelWidth, "height": pixelHeight])

default:
    fail("Unknown command \(arguments[1])")
}
