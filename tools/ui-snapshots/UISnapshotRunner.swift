//
//  UISnapshotRunner.swift
//  cognify-ui-snapshots
//
//  The program run.sh builds: renders every registered case to
//  `<output-dir>/<case>.png` at 2x with SwiftUI's ImageRenderer, offscreen
//  (no window, no app launch). See README.md.
//
//      cognify-ui-snapshots <output-dir> [name-filter]
//
//  A name filter renders only the cases whose name starts with it
//  (`island-`, `window-subject`). Exits 1 if any case failed to render or
//  two cases share a name.
//

import AppKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/// Every case, from each area's own file in Cases/ (one owner per file).
@MainActor
enum UISnapshotRegistry {
    static func allCases() -> [UISnapshotCase] {
        foundationSnapshotCases()
            + islandSnapshotCases()
            + windowSnapshotCases()
            + surfaceSnapshotCases()
            + practiceSnapshotCases()
            + placementSnapshotCases()
            + learnSnapshotCases()
            + mapSnapshotCases()
            + habitsSnapshotCases()
            + onboardingSnapshotCases()
            + stageSnapshotCases()
            + subjectSnapshotCases()
            + todaySnapshotCases()
    }
}

@main
struct UISnapshotRunner {
    static let renderScale: CGFloat = 2

    static func main() {
        let arguments = Array(CommandLine.arguments.dropFirst())
        guard let outputDirectoryPath = arguments.first else {
            printToStandardError("usage: cognify-ui-snapshots <output-dir> [name-filter]")
            exit(2)
        }
        let nameFilter = arguments.count > 1 ? arguments[1] : nil
        let outputDirectoryURL = URL(fileURLWithPath: outputDirectoryPath, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: outputDirectoryURL, withIntermediateDirectories: true)
        } catch {
            printToStandardError("Couldn't create \(outputDirectoryPath): \(error.localizedDescription)")
            exit(1)
        }

        let allCases = UISnapshotRegistry.allCases()
        var failedCaseNames: [String] = []
        var seenCaseNames = Set<String>()
        for snapshotCase in allCases where !seenCaseNames.insert(snapshotCase.name).inserted {
            printToStandardError("Two cases are named \"\(snapshotCase.name)\"; names must be unique.")
            failedCaseNames.append(snapshotCase.name)
        }
        if UISnapshotShaderLibraries.edgeGlow == nil {
            printToStandardError("Note: no compiled EdgeGlow shader library (\(UISnapshotShaderLibraries.edgeGlowLibraryEnvironmentKey)); edge-glow cases show a note instead.")
        }

        // A prefix, not a substring: case names start with their area, so
        // `island-` or `surface-guide` picks a family and nothing else.
        let selectedCases = allCases.filter { nameFilter == nil || $0.name.hasPrefix(nameFilter!) }
        for snapshotCase in selectedCases {
            let fileURL = outputDirectoryURL.appendingPathComponent("\(snapshotCase.name).png")
            if renderPNG(of: snapshotCase, to: fileURL) {
                print(fileURL.path)
            } else {
                printToStandardError("FAILED to render \(snapshotCase.name)")
                failedCaseNames.append(snapshotCase.name)
            }
        }
        printToStandardError("\(selectedCases.count - failedCaseNames.count) of \(selectedCases.count) cases rendered to \(outputDirectoryURL.path)")
        exit(failedCaseNames.isEmpty ? 0 : 1)
    }

    /// Draws the case at its size on its background, dark appearance, 2x.
    static func renderPNG(of snapshotCase: UISnapshotCase, to fileURL: URL) -> Bool {
        let framedContent = snapshotCase.view
            .frame(width: snapshotCase.size.width, height: snapshotCase.size.height)
            .background(snapshotCase.background.color)
            .environment(\.colorScheme, .dark)
        let renderer = ImageRenderer(content: framedContent)
        renderer.scale = renderScale
        renderer.proposedSize = ProposedViewSize(snapshotCase.size)
        guard let renderedImage = renderer.cgImage,
              let imageDestination = CGImageDestinationCreateWithURL(fileURL as CFURL, UTType.png.identifier as CFString, 1, nil) else {
            return false
        }
        CGImageDestinationAddImage(imageDestination, renderedImage, nil)
        return CGImageDestinationFinalize(imageDestination)
    }

    static func printToStandardError(_ message: String) {
        FileHandle.standardError.write(Data((message + "\n").utf8))
    }
}
