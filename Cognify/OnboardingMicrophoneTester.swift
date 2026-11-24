//
//  OnboardingMicrophoneTester.swift
//  Cognify
//
//  The welcome tour's fallback microphone test: hold a button, say a
//  sentence, see the level move and then the words that were heard. The
//  step's main test is the talk key itself (the coordinator's voice
//  rehearsal, OnboardingTour.swift); this one is for when the talk key
//  can't work yet (no Accessibility, no ElevenLabs key) or fn doesn't reach
//  the Mac. It records with its own PushToTalkAudioRecorder (the same
//  input-only capture, rumble filter and meter as push-to-talk) and turns
//  the recording into words with the same batch Scribe request the
//  Accurate mode uses, so nothing goes to Claude and no chat changes.
//
//  Threads: the recorder calls back on its processing queue; the audio is
//  collected under a lock there, and the level hops to the main actor.
//

import Foundation
import Observation
import os

@MainActor
@Observable
final class OnboardingMicrophoneTester {
    private(set) var phase: OnboardingMicrophoneTestPhase = .ready
    /// 0...1, the meter's speech-band level while recording. Only the level
    /// bars read it, so it changing ~100 times a second redraws only them.
    private(set) var level: Double = 0

    var isRecording: Bool { phase == .recording }

    /// A test that runs on (a stuck button, a lost mouse-up) ends by itself.
    static let longestRecordingSeconds: Double = 15

    @ObservationIgnored private let recorder = PushToTalkAudioRecorder()
    @ObservationIgnored private let recordedAudio = OSAllocatedUnfairLock(initialState: Data())
    @ObservationIgnored private var recordingStartedAt: Date?
    @ObservationIgnored private var microphoneName = "the microphone"
    /// Scribe's language for this test: the student's, as their voice turns use (`VoiceLanguageChoice`).
    @ObservationIgnored private var transcriptionLanguageCode = VoiceLanguageChoice.english.transcriptionLanguageCode
    @ObservationIgnored private var automaticStopTask: Task<Void, Never>?
    @ObservationIgnored private var transcriptionTask: Task<Void, Never>?
    /// Each recording is new, so words from an older one never land on a newer one.
    @ObservationIgnored private var recordingIdentifier = UUID()

    /// Starts recording from `microphone` (nil: none connected).
    /// - Parameter transcriptionLanguageCode: Scribe's language ("en", "hi", "kn"), the voice turns' own.
    func startRecording(from microphone: AudioInputDevice?, transcriptionLanguageCode: String) {
        guard !isRecording else { return }
        transcriptionTask?.cancel()
        guard let microphone else {
            phase = .failed("No microphone found. Connect one and try again.")
            return
        }
        microphoneName = microphone.displayName
        self.transcriptionLanguageCode = transcriptionLanguageCode
        let identifier = UUID()
        recordingIdentifier = identifier
        let recordedAudio = recordedAudio
        recordedAudio.withLock { $0.removeAll(keepingCapacity: true) }
        do {
            try recorder.startRecording(
                inputDevice: microphone,
                onPCM16AudioChunk: { audioChunk in
                    recordedAudio.withLock { $0.append(audioChunk) }
                },
                onInputLevel: { [weak self] inputLevel in
                    Task { @MainActor [weak self] in
                        guard let self, self.recordingIdentifier == identifier, self.isRecording else { return }
                        self.level = Double(inputLevel)
                    }
                }
            )
        } catch {
            CognifyDebugLog.write("🎙️ Welcome tour's microphone test didn't start: \(error.localizedDescription)")
            phase = .failed("The microphone didn't start: \(error.localizedDescription)")
            return
        }
        recordingStartedAt = Date()
        level = 0
        phase = .recording
        automaticStopTask?.cancel()
        automaticStopTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.longestRecordingSeconds))
            guard !Task.isCancelled, let self, self.recordingIdentifier == identifier else { return }
            self.stopRecording()
        }
    }

    /// Stops, checks what came through, and (with an ElevenLabs key) asks what was said.
    func stopRecording() {
        guard isRecording else { return }
        automaticStopTask?.cancel()
        automaticStopTask = nil
        let statistics = recorder.stopRecording()
        level = 0
        let durationSeconds = recordingStartedAt.map { Date().timeIntervalSince($0) } ?? 0
        recordingStartedAt = nil
        let check = OnboardingMicrophoneCheck.check(
            durationSeconds: durationSeconds,
            receivedBufferCount: statistics.receivedAudioBufferCount,
            peakLevel: statistics.peakInputLevel,
            microphoneName: microphoneName
        )
        CognifyDebugLog.write("🎙️ Welcome tour's microphone test: \(Int(durationSeconds * 1000)) ms, \(statistics.receivedAudioBufferCount) buffers, peak \(String(format: "%.3f", statistics.peakInputLevel)) on \(microphoneName)")
        guard check == .soundCameThrough else {
            phase = .problem(check)
            return
        }
        let elevenLabsAPIKey = CognifyLocalConfiguration.shared.elevenLabsAPIKey ?? ""
        guard !elevenLabsAPIKey.isEmpty else {
            phase = .soundWithoutWords
            return
        }
        let utteranceAudio = recordedAudio.withLock { $0 }
        let identifier = recordingIdentifier
        let languageCode = transcriptionLanguageCode
        phase = .transcribing
        transcriptionTask = Task { [weak self] in
            let transcriber = ElevenLabsBatchTranscriber(elevenLabsAPIKey: elevenLabsAPIKey)
            do {
                let transcript = try await transcriber.transcribe(pcm16Audio: utteranceAudio, languageCode: languageCode)
                guard !Task.isCancelled, let self, self.recordingIdentifier == identifier else { return }
                self.phase = .heard(ScribeTranscriptCleanup.removingAudioEventTags(from: transcript))
            } catch {
                guard !Task.isCancelled, let self, self.recordingIdentifier == identifier else { return }
                self.phase = .failed("Sound came through, but the words couldn't be worked out: \(error.localizedDescription)")
            }
        }
    }

    /// The tour moved on or closed: nothing keeps recording.
    func cancel() {
        automaticStopTask?.cancel()
        transcriptionTask?.cancel()
        if isRecording { recorder.stopRecording() }
        recordingIdentifier = UUID()
        level = 0
        if phase == .recording || phase == .transcribing { phase = .ready }
    }
}
