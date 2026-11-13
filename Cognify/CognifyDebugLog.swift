//
//  CognifyDebugLog.swift
//  Cognify
//
//  A plain-text log of what the voice pipeline did, written to
//  ~/Library/Application Support/Cognify/cognify-debug.log (and printed to the
//  Xcode console). Console output disappears with the debug session; this
//  file survives, so a failed voice turn can be diagnosed after the fact by
//  reading it. Kept small: the file is rotated to cognify-debug.old.log at 2 MB.
//

import Foundation

nonisolated enum CognifyDebugLog {
    private static let writeQueue = DispatchQueue(label: "cognify.debug-log")
    private static let maximumLogFileByteCount = 2_000_000

    private static let logFileURL: URL = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Cognify/cognify-debug.log")

    private static let timestampFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    /// Only the app itself keeps the file. The snapshot tool, the swift-checks
    /// programs and probes are built from these same sources but run as plain
    /// command-line programs; they must never add to the user's real log.
    private static let writesLogFile = Bundle.main.bundleURL.pathExtension == "app"

    /// Safe to call from any thread.
    static func write(_ message: String) {
        let logLine = "\(timestampFormatter.string(from: Date())) \(message)\n"
        print("🪵 \(message)")
        guard writesLogFile else { return }
        writeQueue.async {
            appendToLogFile(logLine)
        }
    }

    private static func appendToLogFile(_ logLine: String) {
        let fileManager = FileManager.default
        try? fileManager.createDirectory(at: logFileURL.deletingLastPathComponent(), withIntermediateDirectories: true)

        if let fileAttributes = try? fileManager.attributesOfItem(atPath: logFileURL.path),
           let fileByteCount = fileAttributes[.size] as? Int,
           fileByteCount > maximumLogFileByteCount {
            let rotatedLogFileURL = logFileURL.deletingLastPathComponent().appendingPathComponent("cognify-debug.old.log")
            try? fileManager.removeItem(at: rotatedLogFileURL)
            try? fileManager.moveItem(at: logFileURL, to: rotatedLogFileURL)
        }

        let logLineData = Data(logLine.utf8)
        if let logFileHandle = try? FileHandle(forWritingTo: logFileURL) {
            logFileHandle.seekToEndOfFile()
            logFileHandle.write(logLineData)
            try? logFileHandle.close()
        } else {
            try? logLineData.write(to: logFileURL)
        }
    }
}
