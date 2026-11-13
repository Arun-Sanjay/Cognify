// Usage (from the repo root):
//   DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun swift tools/make_app_icon.swift Cognify/Assets.xcassets/AppIcon.appiconset
//
// Renders Cognify's app icon (Pro Black): a black squircle with a silver rim
// light and a silver cursor-with-rays mark, at every macOS icon size.
import AppKit

let outputDirectory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)

func renderIcon(pixelSize: Int) -> Data {
    let canvas: CGFloat = 1024
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixelSize, pixelsHigh: pixelSize, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    bitmap.size = NSSize(width: canvas, height: canvas)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let context = NSGraphicsContext.current!.cgContext

    // Apple's macOS icon grid: an 824 pt body centered in 1024, radius ~185.
    let bodyRect = CGRect(x: 100, y: 100, width: 824, height: 824)
    let bodyPath = NSBezierPath(roundedRect: bodyRect, xRadius: 185, yRadius: 185)

    // Soft drop shadow, as on system icons.
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: NSColor.black.withAlphaComponent(0.45).cgColor)
    NSColor.black.setFill()
    bodyPath.fill()
    context.restoreGState()

    // Black body, lifted a touch toward the top left (like the wallpaper's capsules).
    context.saveGState()
    bodyPath.addClip()
    let bodyGradient = NSGradient(colors: [NSColor(white: 0.13, alpha: 1), NSColor(white: 0.035, alpha: 1), NSColor.black])!
    bodyGradient.draw(in: bodyPath, relativeCenterPosition: NSPoint(x: -0.45, y: 0.5))
    context.restoreGState()

    // Rim light: a 5 pt ring (outer body minus an inset body, even-odd),
    // bright along the top and sides, fading toward the bottom.
    context.saveGState()
    let ringPath = NSBezierPath(roundedRect: bodyRect, xRadius: 185, yRadius: 185)
    ringPath.append(NSBezierPath(roundedRect: bodyRect.insetBy(dx: 5, dy: 5), xRadius: 180, yRadius: 180))
    ringPath.windingRule = .evenOdd
    ringPath.addClip()
    let rimGradient = NSGradient(colors: [NSColor(white: 1, alpha: 0.60), NSColor(white: 1, alpha: 0.24), NSColor(white: 1, alpha: 0.06)])!
    rimGradient.draw(in: bodyRect, angle: -90)
    context.restoreGState()

    // The mark: SF Symbol cursorarrow.rays in silver, with a soft top-lit
    // sheen (a white overlay clipped to the glyph's own alpha).
    let symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 400, weight: .semibold)
        .applying(NSImage.SymbolConfiguration(paletteColors: [NSColor(red: 0.80, green: 0.82, blue: 0.87, alpha: 1)]))
    let symbol = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: nil)!.withSymbolConfiguration(symbolConfiguration)!
    let symbolSize = symbol.size
    let symbolRect = CGRect(x: (canvas - symbolSize.width) / 2 + 6, y: (canvas - symbolSize.height) / 2 - 4, width: symbolSize.width, height: symbolSize.height)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -6), blur: 18, color: NSColor.black.withAlphaComponent(0.6).cgColor)
    symbol.draw(in: symbolRect)
    context.restoreGState()
    if let symbolMask = symbol.cgImage(forProposedRect: nil, context: nil, hints: nil) {
        context.saveGState()
        context.clip(to: symbolRect, mask: symbolMask)
        let sheenGradient = NSGradient(colors: [NSColor(white: 1, alpha: 0.55), NSColor(white: 1, alpha: 0)])!
        sheenGradient.draw(in: symbolRect, angle: -90)
        context.restoreGState()
    }

    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:])!
}

var imageEntries: [[String: String]] = []
for pointSize in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let fileName = "icon_\(pointSize)x\(pointSize)\(scale == 2 ? "@2x" : "").png"
        try renderIcon(pixelSize: pointSize * scale).write(to: outputDirectory.appendingPathComponent(fileName))
        imageEntries.append(["idiom": "mac", "size": "\(pointSize)x\(pointSize)", "scale": "\(scale)x", "filename": fileName])
    }
}
let contents: [String: Any] = ["images": imageEntries, "info": ["version": 1, "author": "xcode"]]
try JSONSerialization.data(withJSONObject: contents, options: [.prettyPrinted, .sortedKeys]).write(to: outputDirectory.appendingPathComponent("Contents.json"))
print("wrote \(imageEntries.count) images")
