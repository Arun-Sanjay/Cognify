// Generates the fake screenshots the bridge harness hands to Claude in place
// of real screen captures. Element positions are known exactly, so the
// harness can check where point_at lands. Regenerate with:
//   DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun swift harness/makeScreenshotFixtures.swift
// (run from bridge/). The Export button's rectangle is mirrored in bridgeHarness.ts.

import AppKit

let fixturesDirectory = URL(fileURLWithPath: "harness/fixtures", isDirectory: true)

func renderImage(width: Int, height: Int, draw: (CGContext) -> Void) -> NSBitmapImageRep {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
                                  samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                  bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    let graphicsContext = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = NSGraphicsContext(cgContext: graphicsContext.cgContext, flipped: true)
    let cgContext = graphicsContext.cgContext
    // Top-left origin, like screenshot pixel coordinates.
    cgContext.translateBy(x: 0, y: CGFloat(height))
    cgContext.scaleBy(x: 1, y: -1)
    draw(cgContext)
    NSGraphicsContext.restoreGraphicsState()
    return bitmap
}

func fill(_ rect: CGRect, _ color: NSColor, radius: CGFloat = 0) {
    color.setFill()
    NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
}

func text(_ string: String, at point: CGPoint, size: CGFloat, color: NSColor = .black, weight: NSFont.Weight = .regular, monospaced: Bool = false) {
    let font = monospaced ? NSFont.monospacedSystemFont(ofSize: size, weight: weight) : NSFont.systemFont(ofSize: size, weight: weight)
    (string as NSString).draw(at: point, withAttributes: [.font: font, .foregroundColor: color])
}

func centeredText(_ string: String, in rect: CGRect, size: CGFloat, color: NSColor, weight: NSFont.Weight = .medium) {
    let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color]
    let textSize = (string as NSString).size(withAttributes: attributes)
    (string as NSString).draw(at: CGPoint(x: rect.midX - textSize.width / 2, y: rect.midY - textSize.height / 2), withAttributes: attributes)
}

func save(_ bitmap: NSBitmapImageRep, _ fileName: String) {
    let jpegData = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.85])!
    try! jpegData.write(to: fixturesDirectory.appendingPathComponent(fileName))
    print("wrote \(fileName) \(bitmap.pixelsWide)×\(bitmap.pixelsHigh)")
}

// 1. PhotoTool on the cursor's display (2000×1299). Export button: x 1660–1840, y 160–220.
save(renderImage(width: 2000, height: 1299) { _ in
    fill(CGRect(x: 0, y: 0, width: 2000, height: 1299), NSColor(white: 0.22, alpha: 1))
    fill(CGRect(x: 0, y: 0, width: 2000, height: 40), NSColor(white: 0.93, alpha: 1))
    text("PhotoTool   File   Edit   Image   View   Window   Help", at: CGPoint(x: 30, y: 8), size: 20, weight: .medium)
    fill(CGRect(x: 100, y: 80, width: 1800, height: 1140), NSColor(white: 0.96, alpha: 1), radius: 14)
    centeredText("PhotoTool — beach-sunset.jpg", in: CGRect(x: 100, y: 88, width: 1800, height: 50), size: 22, color: .darkGray)
    fill(CGRect(x: 100, y: 140, width: 1800, height: 100), NSColor(white: 0.9, alpha: 1))
    for (title, minX) in [("Open", 140.0), ("Crop", 330.0), ("Filters", 520.0), ("Adjust", 730.0), ("Share", 1460.0)] {
        let buttonRect = CGRect(x: minX, y: 160, width: minX == 520 || minX == 730 ? 180 : 160, height: 60)
        fill(buttonRect, NSColor(white: 0.98, alpha: 1), radius: 10)
        centeredText(title, in: buttonRect, size: 24, color: .black)
    }
    let exportButtonRect = CGRect(x: 1660, y: 160, width: 180, height: 60)
    fill(exportButtonRect, NSColor(calibratedRed: 0.15, green: 0.45, blue: 0.95, alpha: 1), radius: 10)
    centeredText("Export", in: exportButtonRect, size: 24, color: .white, weight: .semibold)
    fill(CGRect(x: 100, y: 240, width: 320, height: 940), NSColor(white: 0.93, alpha: 1))
    text("Layers", at: CGPoint(x: 130, y: 260), size: 24, weight: .bold)
    for (index, layerName) in ["Background", "Sky", "Sun", "Caption text"].enumerated() {
        text(layerName, at: CGPoint(x: 140, y: 310 + CGFloat(index) * 50), size: 22)
    }
    for row in 0..<540 {
        let progress = CGFloat(row) / 540
        fill(CGRect(x: 500, y: 300 + CGFloat(row), width: 1320, height: 1),
             NSColor(calibratedRed: 0.98, green: 0.55 - progress * 0.3, blue: 0.25 + progress * 0.4, alpha: 1))
    }
    fill(CGRect(x: 1080, y: 420, width: 160, height: 160), NSColor(calibratedRed: 1, green: 0.85, blue: 0.3, alpha: 1), radius: 80)
    fill(CGRect(x: 500, y: 840, width: 1320, height: 200), NSColor(calibratedRed: 0.1, green: 0.35, blue: 0.6, alpha: 1))
    fill(CGRect(x: 100, y: 1180, width: 1800, height: 40), NSColor(white: 0.88, alpha: 1))
    text("Zoom 100%   ·   4032 × 3024   ·   sRGB", at: CGPoint(x: 130, y: 1188), size: 18, color: .darkGray)
}, "phototool-cursor-display.jpg")

// 2. A terminal on the second display (1600×1000).
save(renderImage(width: 1600, height: 1000) { _ in
    fill(CGRect(x: 0, y: 0, width: 1600, height: 1000), NSColor(white: 0.3, alpha: 1))
    fill(CGRect(x: 80, y: 80, width: 1440, height: 840), NSColor(white: 0.08, alpha: 1), radius: 12)
    let lines = ["$ make", "cc -o photo_export main.o encoder.o", "ld: symbol(s) not found for architecture arm64",
                 "error: linker command failed with exit code 1", "make: *** [photo_export] Error 1", "$"]
    for (index, line) in lines.enumerated() {
        text(line, at: CGPoint(x: 120, y: 120 + CGFloat(index) * 44), size: 26,
             color: line.contains("error") ? .systemRed : .systemGreen, monospaced: true)
    }
}, "terminal-second-display.jpg")

// 3. A browser page (attached manually).
save(renderImage(width: 2000, height: 1299) { _ in
    fill(CGRect(x: 0, y: 0, width: 2000, height: 1299), .white)
    fill(CGRect(x: 0, y: 0, width: 2000, height: 110), NSColor(white: 0.92, alpha: 1))
    fill(CGRect(x: 200, y: 30, width: 1300, height: 50), .white, radius: 25)
    text("en.wikipedia.org/wiki/Transmission_Control_Protocol", at: CGPoint(x: 240, y: 42), size: 22, color: .darkGray)
    text("Transmission Control Protocol", at: CGPoint(x: 160, y: 170), size: 56, weight: .semibold)
    let paragraph = ["The Transmission Control Protocol (TCP) is one of the main protocols of the Internet protocol suite.",
                     "TCP provides reliable, ordered, and error-checked delivery of a stream of octets between",
                     "applications running on hosts communicating via an IP network. Connection establishment uses a",
                     "three-way handshake: SYN, SYN-ACK, ACK."]
    for (index, line) in paragraph.enumerated() {
        text(line, at: CGPoint(x: 160, y: 290 + CGFloat(index) * 44), size: 28)
    }
}, "manual-browser.jpg")

// 4. A spreadsheet (attached manually).
save(renderImage(width: 2000, height: 1299) { _ in
    fill(CGRect(x: 0, y: 0, width: 2000, height: 1299), .white)
    fill(CGRect(x: 0, y: 0, width: 2000, height: 90), NSColor(calibratedRed: 0.13, green: 0.45, blue: 0.27, alpha: 1))
    text("Q3 Budget.xlsx", at: CGPoint(x: 40, y: 24), size: 34, color: .white, weight: .semibold)
    let rows = [("Category", "Amount"), ("Rent", "2,400"), ("Salaries", "18,000"), ("Software", "1,150"), ("Travel", "3,200"), ("Total", "24,750")]
    for (index, row) in rows.enumerated() {
        let rowY = 150 + CGFloat(index) * 70
        fill(CGRect(x: 100, y: rowY, width: 900, height: 2), NSColor(white: 0.8, alpha: 1))
        text(row.0, at: CGPoint(x: 120, y: rowY + 18), size: 30, weight: index == 0 || index == 5 ? .bold : .regular)
        text(row.1, at: CGPoint(x: 700, y: rowY + 18), size: 30, weight: index == 0 || index == 5 ? .bold : .regular)
    }
}, "manual-spreadsheet.jpg")
