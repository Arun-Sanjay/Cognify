//
//  ScreenCaptureService.swift
//  Cognify
//
//  Captures every connected display as JPEG files for the bridge, which
//  numbers them and stores them in the chat folder. Used for Claude's
//  take_screenshot tool and for the screenshot chord (fn+S).
//
//  - ScreenCaptureKit's one-shot SCScreenshotManager (macOS 14+); needs the
//    Screen Recording permission.
//  - Cognify's own windows (the panel and the cursor companion) are excluded,
//    so Claude sees the user's apps, not Cognify. The mouse cursor is included,
//    since "this" usually means whatever the cursor is on.
//  - Each image is at most 2000 px on its long edge (never upscaled). Claude
//    5-family models see up to 2576 px, but once a request carries more than
//    20 images (Claude Code resends the whole chat every turn) the API
//    rejects any image over 2000 px. Staying at 2000 keeps long, screenshot-
//    heavy chats working; Claude then sees exactly these pixels, so
//    point_at coordinates map straight back to the screen.
//  - The display under the cursor is marked; the bridge puts it first ("display 1").
//

import AppKit
import ScreenCaptureKit
import UniformTypeIdentifiers

struct ScreenCaptureError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@MainActor
final class ScreenCaptureService {
    /// Longest side of a captured image, in pixels. See the header comment.
    static let maximumImageLongEdgePixels: CGFloat = 2000
    private static let jpegCompressionQuality: CGFloat = 0.82

    /// Where captures wait until the bridge moves them into a chat folder.
    static let stagingDirectoryURL = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Cognify/screenshot-staging", isDirectory: true)

    static var hasScreenRecordingPermission: Bool { CGPreflightScreenCaptureAccess() }

    /// Shows the system prompt the first time; afterwards macOS only lists Cognify in Settings.
    static func requestScreenRecordingPermission() {
        if !CGRequestScreenCaptureAccess() {
            if let settingsURL = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(settingsURL)
            }
        }
    }

    /// Removes captures left behind (e.g. queued with fn+S, then the app quit).
    static func clearStagingDirectory() {
        try? FileManager.default.removeItem(at: stagingDirectoryURL)
    }

    static func deleteStagedFiles(of screenSet: CapturedScreenSet) {
        for display in screenSet.displays {
            try? FileManager.default.removeItem(atPath: display.stagedFilePath)
        }
    }

    /// Captures every display now. Cognify's own windows are left out, except
    /// `includingCognifyWindowNumbers` (the live canvas, when the user drew on
    /// the screen and Claude should see the drawing on it).
    func captureAllDisplays(includingCognifyWindowNumbers: [Int] = []) async throws -> CapturedScreenSet {
        guard Self.hasScreenRecordingPermission else {
            throw ScreenCaptureError(message: "Screen Recording permission is off for Cognify. Turn it on in System Settings → Privacy & Security → Screen Recording.")
        }
        let captureStartedAt = Date()
        let shareableContent = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let cognifyApplications = shareableContent.applications.filter {
            $0.bundleIdentifier == Bundle.main.bundleIdentifier
        }
        let includedCognifyWindows = shareableContent.windows.filter { includingCognifyWindowNumbers.contains(Int($0.windowID)) }
        let mouseLocation = NSEvent.mouseLocation
        try FileManager.default.createDirectory(at: Self.stagingDirectoryURL, withIntermediateDirectories: true)

        var capturedDisplays: [CapturedDisplayImage] = []
        for display in shareableContent.displays {
            guard let screen = NSScreen.screens.first(where: { $0.displayID == display.displayID }) else { continue }
            let screenFrame = screen.frame
            let nativePixelWidth = screenFrame.width * screen.backingScaleFactor
            let nativePixelHeight = screenFrame.height * screen.backingScaleFactor
            let downscaleFactor = min(1, Self.maximumImageLongEdgePixels / max(nativePixelWidth, nativePixelHeight))

            let streamConfiguration = SCStreamConfiguration()
            streamConfiguration.width = Int((nativePixelWidth * downscaleFactor).rounded())
            streamConfiguration.height = Int((nativePixelHeight * downscaleFactor).rounded())
            streamConfiguration.showsCursor = true
            streamConfiguration.colorSpaceName = CGColorSpace.sRGB

            let contentFilter = SCContentFilter(display: display, excludingApplications: cognifyApplications, exceptingWindows: includedCognifyWindows)
            let capturedImage = try await SCScreenshotManager.captureImage(contentFilter: contentFilter, configuration: streamConfiguration)

            let stagedFileURL = Self.stagingDirectoryURL.appendingPathComponent("\(UUID().uuidString).jpg")
            try Self.writeJPEG(capturedImage, to: stagedFileURL)
            capturedDisplays.append(CapturedDisplayImage(
                stagedFilePath: stagedFileURL.path,
                isCursorDisplay: screenFrame.contains(mouseLocation),
                displayName: screen.localizedName,
                pixelWidth: capturedImage.width,
                pixelHeight: capturedImage.height,
                frame: ScreenFrame(screenFrame)
            ))
        }
        guard !capturedDisplays.isEmpty else {
            throw ScreenCaptureError(message: "No displays could be captured.")
        }
        // Exactly one display is the cursor's (the mouse can sit on an edge shared by two).
        if let cursorDisplayIndex = capturedDisplays.firstIndex(where: \.isCursorDisplay) {
            for displayIndex in capturedDisplays.indices where displayIndex != cursorDisplayIndex {
                capturedDisplays[displayIndex].isCursorDisplay = false
            }
        } else {
            capturedDisplays[0].isCursorDisplay = true
        }
        CognifyDebugLog.write("📸 Captured \(capturedDisplays.count) display(s) in \(Int(Date().timeIntervalSince(captureStartedAt) * 1000)) ms: \(capturedDisplays.map { "\($0.displayName) \($0.pixelWidth)×\($0.pixelHeight)" }.joined(separator: ", "))")
        return CapturedScreenSet(capturedAt: ISO8601DateFormatter().string(from: captureStartedAt), displays: capturedDisplays)
    }

    private static func writeJPEG(_ image: CGImage, to fileURL: URL) throws {
        guard let imageDestination = CGImageDestinationCreateWithURL(fileURL as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw ScreenCaptureError(message: "Could not create \(fileURL.lastPathComponent)")
        }
        CGImageDestinationAddImage(imageDestination, image, [kCGImageDestinationLossyCompressionQuality: jpegCompressionQuality] as CFDictionary)
        guard CGImageDestinationFinalize(imageDestination) else {
            throw ScreenCaptureError(message: "Could not write \(fileURL.lastPathComponent)")
        }
    }
}

extension NSScreen {
    /// The CoreGraphics display ID, which ScreenCaptureKit's SCDisplay also uses.
    var displayID: CGDirectDisplayID? {
        deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    }
}
