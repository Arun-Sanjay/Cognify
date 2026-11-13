//
//  VoiceTurnLatencyRecorder.swift
//  Cognify
//
//  Measures one push-to-talk turn end to end, from releasing the hotkey to
//  hearing the first audio, broken into stages so slow turns can be blamed
//  on the right component:
//
//    key released → final transcript (Scribe commit)
//                 → first reply text (Claude via the bridge)
//                 → first sentence sent to TTS
//                 → first audio playing (ElevenLabs + playback)
//
//  Each completed turn is printed and appended to
//  ~/Library/Application Support/Cognify/voice-latency-log.jsonl, next to the
//  bridge's per-turn latency-log.jsonl.
//

import Foundation

@MainActor
final class VoiceTurnLatencyRecorder {
    private var keyReleasedAt: Date?
    private var finalTranscriptReadyAt: Date?
    private var firstReplyTextAt: Date?
    private var firstAudioPlayingAt: Date?
    private var modelAliasForCurrentTurn: String?

    private static let voiceLatencyLogFileURL: URL = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Cognify/voice-latency-log.jsonl")

    func recordKeyReleased(modelAlias: String) {
        keyReleasedAt = Date()
        finalTranscriptReadyAt = nil
        firstReplyTextAt = nil
        firstAudioPlayingAt = nil
        modelAliasForCurrentTurn = modelAlias
    }

    func recordFinalTranscriptReady() {
        guard keyReleasedAt != nil, finalTranscriptReadyAt == nil else { return }
        finalTranscriptReadyAt = Date()
    }

    func recordFirstReplyText() {
        guard keyReleasedAt != nil, firstReplyTextAt == nil else { return }
        firstReplyTextAt = Date()
    }

    /// Completes the measurement and writes it out.
    func recordFirstAudioPlaying() {
        guard let keyReleasedAt, firstAudioPlayingAt == nil else { return }
        let firstAudioPlayingAt = Date()
        self.firstAudioPlayingAt = firstAudioPlayingAt

        func millisecondsSinceKeyRelease(_ stageDate: Date?) -> Int? {
            guard let stageDate else { return nil }
            return Int(stageDate.timeIntervalSince(keyReleasedAt) * 1000)
        }

        let keyReleaseToFirstAudioMilliseconds = millisecondsSinceKeyRelease(firstAudioPlayingAt) ?? -1
        let latencyRecord: [String: Any] = [
            "timestamp": ISO8601DateFormatter().string(from: firstAudioPlayingAt),
            "modelAlias": modelAliasForCurrentTurn ?? "unknown",
            "keyReleaseToFinalTranscriptMilliseconds": millisecondsSinceKeyRelease(finalTranscriptReadyAt) ?? -1,
            "keyReleaseToFirstReplyTextMilliseconds": millisecondsSinceKeyRelease(firstReplyTextAt) ?? -1,
            "keyReleaseToFirstAudioMilliseconds": keyReleaseToFirstAudioMilliseconds,
        ]

        print("⏱️ Voice turn (\(modelAliasForCurrentTurn ?? "?")): transcript \(latencyRecord["keyReleaseToFinalTranscriptMilliseconds"]!)ms → first text \(latencyRecord["keyReleaseToFirstReplyTextMilliseconds"]!)ms → FIRST AUDIO \(keyReleaseToFirstAudioMilliseconds)ms after key release")
        appendToLogFile(latencyRecord)
        self.keyReleasedAt = nil
    }

    /// Drops an in-progress measurement (turn cancelled, nothing spoken).
    func discardCurrentTurn() {
        keyReleasedAt = nil
    }

    private func appendToLogFile(_ latencyRecord: [String: Any]) {
        guard var recordData = try? JSONSerialization.data(withJSONObject: latencyRecord, options: [.sortedKeys]) else { return }
        recordData.append(0x0A)

        let logFileURL = Self.voiceLatencyLogFileURL
        try? FileManager.default.createDirectory(
            at: logFileURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if let logFileHandle = try? FileHandle(forWritingTo: logFileURL) {
            logFileHandle.seekToEndOfFile()
            logFileHandle.write(recordData)
            try? logFileHandle.close()
        } else {
            try? recordData.write(to: logFileURL)
        }
    }
}
