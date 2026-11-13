//
//  OnDeviceSpeechTranscriber.swift
//  Cognify
//
//  On-device push-to-talk transcription with Apple's SpeechAnalyzer and
//  SpeechTranscriber (Speech framework, macOS 26+; checked against the macOS
//  27.2 SDK's Speech.swiftinterface), for English (India), Hindi and Kannada.
//  Plan §3 "Voice": ElevenLabs Scribe stays the main transcriber; this one
//  gives instant draft captions, works offline, and is the only on-device
//  route to Kannada on this Mac (DictationTranscriber and SFSpeechRecognizer
//  have no kn-IN).
//
//  Not wired in yet. The plan for wiring (draft captions beside Scribe, and
//  the offline fallback) is in docs/languages/voice-and-speech.md.
//
//  How audio flows, mirroring ElevenLabsScribeSession so the coordinator can
//  feed both from the same recorder callback:
//    PushToTalkAudioRecorder → 16 kHz mono PCM16 `Data` chunks (audio queue)
//      → session.appendPCM16Audio → AVAudioPCMBuffer → AnalyzerInputConverter
//      → AsyncStream<AnalyzerInput> → SpeechAnalyzer.start(inputSequence:)
//    SpeechTranscriber.results (volatile + final) → OnDeviceTranscriptAccumulator
//      → session.transcriptUpdates (AsyncThrowingStream<OnDeviceTranscriptUpdate, Error>)
//    key release → session.requestFinalTranscript → finalizeAndFinishThroughEndOfInput
//      → the last update has isFinalTranscript = true, then the stream ends.
//
//  The analyzer takes a moment to start (it loads the model), but recording
//  starts the moment the key arms, so audio that arrives before the analyzer
//  is ready waits in the session and is never lost (as Scribe's socket does).
//
//  What this never does by itself: download or reserve models, or ask for a
//  permission. `prepareLanguage` does the first two and must only run from an
//  explicit user action in Settings.
//

// AVAudioFormat and AVAudioPCMBuffer aren't Sendable; each is used on one queue at a time.
@preconcurrency import AVFoundation
import Foundation
import Speech

struct OnDeviceSpeechTranscriberError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Model queries and preparation, and one session per push-to-talk utterance.
nonisolated enum OnDeviceSpeechTranscriber {
    /// What PushToTalkAudioRecorder hands out: 16 kHz mono PCM16. On this Mac
    /// SpeechTranscriber's best format for en-IN is exactly this (16 kHz,
    /// 1 channel, Int16), so normally nothing is resampled.
    static let incomingAudioSampleRate = PushToTalkAudioRecorder.outputSampleRate

    /// Volatile results (the draft caption) plus Apple's "fast results",
    /// which trade a little accuracy for earlier results. Apple's preset for
    /// live captions.
    static func makeTranscriber(locale: Locale) -> SpeechTranscriber {
        SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    }

    // MARK: Queries (never change anything)

    /// Where `language`'s model stands for Cognify on this Mac.
    static func availability(of language: OnDeviceSpeechLanguage) async -> OnDeviceSpeechAvailability {
        guard SpeechTranscriber.isAvailable else {
            return OnDeviceSpeechAvailability(
                language: language, transcriberLocaleIdentifier: nil, assetState: .transcriberUnavailableOnThisMac
            )
        }
        guard let transcriberLocale = await SpeechTranscriber.supportedLocale(equivalentTo: language.locale) else {
            return OnDeviceSpeechAvailability(
                language: language, transcriberLocaleIdentifier: nil, assetState: .languageUnsupported
            )
        }
        let installedLocaleIdentifiers = await SpeechTranscriber.installedLocales.map(\.identifier)
        // A throwaway module: AssetInventory judges by configuration, not identity.
        let inventoryStatus = await AssetInventory.status(forModules: [makeTranscriber(locale: transcriberLocale)])
        let assetState = OnDeviceSpeechAssetState.classify(
            isTranscriberAvailable: true,
            supportedLocaleIdentifier: transcriberLocale.identifier,
            installedLocaleIdentifiers: installedLocaleIdentifiers,
            inventoryStatus: inventoryStatus
        )
        return OnDeviceSpeechAvailability(
            language: language, transcriberLocaleIdentifier: transcriberLocale.identifier, assetState: assetState
        )
    }

    /// Everything the Speech framework lists, plus each Cognify language's state.
    static func localeReport() async -> OnDeviceSpeechLocaleReport {
        let supportedLocaleIdentifiers = await SpeechTranscriber.supportedLocales.map(\.identifier).sorted()
        let installedLocaleIdentifiers = await SpeechTranscriber.installedLocales.map(\.identifier).sorted()
        let reservedLocaleIdentifiers = await AssetInventory.reservedLocales.map(\.identifier).sorted()
        var availabilityByLanguage: [OnDeviceSpeechAvailability] = []
        for language in OnDeviceSpeechLanguage.allCases {
            availabilityByLanguage.append(await availability(of: language))
        }
        return OnDeviceSpeechLocaleReport(
            isTranscriberAvailable: SpeechTranscriber.isAvailable,
            supportedLocaleIdentifiers: supportedLocaleIdentifiers,
            installedLocaleIdentifiers: installedLocaleIdentifiers,
            reservedLocaleIdentifiers: reservedLocaleIdentifiers,
            maximumReservedLocaleCount: AssetInventory.maximumReservedLocales,
            availabilityByLanguage: availabilityByLanguage
        )
    }

    /// Read only; never prompts. The old SFSpeechRecognizer needs this
    /// permission. Whether SpeechAnalyzer needs it too isn't documented by
    /// Apple (third-party guides ask for it); check in the app before relying
    /// on either answer.
    static var speechRecognitionAuthorizationStatus: SFSpeechRecognizerAuthorizationStatus {
        SFSpeechRecognizer.authorizationStatus()
    }

    // MARK: Preparation (explicit user action only)

    /// Reserves `language` for Cognify and installs its model, downloading it
    /// if no other app has. Only from a button in Settings: it uses one of
    /// Cognify's `AssetInventory.maximumReservedLocales` reservations (5 on
    /// this Mac) and can download a large model. Finishes at once when the
    /// model is already on the Mac (Apple's AssetInventory docs).
    static func prepareLanguage(
        _ language: OnDeviceSpeechLanguage,
        onProgress: @escaping @Sendable (Progress) -> Void = { _ in }
    ) async throws {
        guard SpeechTranscriber.isAvailable else {
            throw OnDeviceSpeechTranscriberError(message: "On-device speech isn't available on this Mac.")
        }
        guard let transcriberLocale = await SpeechTranscriber.supportedLocale(equivalentTo: language.locale) else {
            throw OnDeviceSpeechTranscriberError(message: "This Mac can't transcribe \(language.displayName) on device.")
        }
        // assetInstallationRequest reserves the locale itself when needed, and
        // returns nil when everything is already installed.
        guard let installationRequest = try await AssetInventory.assetInstallationRequest(
            supporting: [makeTranscriber(locale: transcriberLocale)]
        ) else {
            CognifyDebugLog.write("🗣️ On-device speech: \(language.rawValue) is already installed for Cognify")
            return
        }
        onProgress(installationRequest.progress)
        CognifyDebugLog.write("🗣️ On-device speech: installing \(language.rawValue)…")
        try await installationRequest.downloadAndInstall()
        CognifyDebugLog.write("🗣️ On-device speech: \(language.rawValue) installed")
    }

    /// Gives back Cognify's reservation for `language` (the system deletes
    /// the model later if no other app uses it). False if it wasn't reserved.
    @discardableResult
    static func releaseLanguage(_ language: OnDeviceSpeechLanguage) async -> Bool {
        guard let transcriberLocale = await SpeechTranscriber.supportedLocale(equivalentTo: language.locale) else {
            return false
        }
        return await AssetInventory.release(reservedLocale: transcriberLocale)
    }

    // MARK: Sessions

    /// Starts one utterance's session and returns at once; audio can be
    /// appended right away. `contextualPhrases` (key maths terms, say) are
    /// passed to the analyzer as `AnalysisContext.contextualStrings[.general]`;
    /// whether SpeechTranscriber uses them, as dictation does, is unverified.
    /// A language that isn't `.ready` ends the session's update stream with
    /// an error, so the caller can fall back to Scribe.
    static func startSession(
        language: OnDeviceSpeechLanguage,
        contextualPhrases: [String] = []
    ) -> OnDeviceSpeechTranscriptionSession {
        let transcriptionSession = OnDeviceSpeechTranscriptionSession(language: language)
        transcriptionSession.startAnalyzer(contextualPhrases: contextualPhrases)
        return transcriptionSession
    }
}

/// One push-to-talk utterance. `appendPCM16Audio` is called on the audio
/// processing queue and the other methods on the main thread; the
/// analyzer's results arrive on a task. All mutable state is confined to
/// `stateQueue`.
nonisolated final class OnDeviceSpeechTranscriptionSession: @unchecked Sendable {
    let language: OnDeviceSpeechLanguage

    /// Draft and final transcript updates. The last one (after
    /// `requestFinalTranscript`) has `isFinalTranscript == true`; then the
    /// stream finishes. It throws if the session fails before the key is
    /// released (no model, an analyzer error); after the release an error
    /// still ends it with what was heard.
    let transcriptUpdates: AsyncThrowingStream<OnDeviceTranscriptUpdate, Error>

    private let transcriptUpdateContinuation: AsyncThrowingStream<OnDeviceTranscriptUpdate, Error>.Continuation
    private let analyzerInputs: AsyncStream<AnalyzerInput>
    private let analyzerInputContinuation: AsyncStream<AnalyzerInput>.Continuation
    /// The recorder's format: 16 kHz, mono, interleaved Int16.
    private let incomingAudioFormat: AVAudioFormat
    private let stateQueue = DispatchQueue(label: "cognify.on-device-speech-session")

    // Everything below is only touched on stateQueue (and in deinit).
    private var analyzer: SpeechAnalyzer?
    /// Not Sendable; only used on stateQueue.
    private var analyzerInputConverter: AnalyzerInputConverter?
    /// Audio that arrived before the analyzer's format was known.
    private var audioAwaitingAnalyzer: [Data] = []
    private var transcriptAccumulator = OnDeviceTranscriptAccumulator()
    private var isAnalyzerStarted = false
    private var hasEndedAudioInput = false
    private var hasRequestedFinalTranscript = false
    private var hasFinished = false
    private var analyzerSetupTask: Task<Void, Never>?
    private var transcriberResultsTask: Task<Void, Never>?
    // Diagnostics for the debug log.
    private let sessionStartedAt = Date()
    private var hasLoggedFirstResult = false
    private var totalAudioBytesAppended = 0

    fileprivate init(language: OnDeviceSpeechLanguage) {
        self.language = language
        (transcriptUpdates, transcriptUpdateContinuation) = AsyncThrowingStream.makeStream(
            of: OnDeviceTranscriptUpdate.self, throwing: Error.self
        )
        // Unbounded: the analyzer reads audio as fast as it can; nothing may be dropped.
        (analyzerInputs, analyzerInputContinuation) = AsyncStream.makeStream(of: AnalyzerInput.self)
        incomingAudioFormat = AVAudioFormat(
            commonFormat: .pcmFormatInt16,
            sampleRate: OnDeviceSpeechTranscriber.incomingAudioSampleRate,
            channels: 1,
            interleaved: true
        )!
    }

    deinit {
        // Dropped without cancel() or a final transcript: stop the analyzer
        // rather than leave it waiting for audio forever.
        analyzerInputContinuation.finish()
        transcriptUpdateContinuation.finish()
        analyzerSetupTask?.cancel()
        transcriberResultsTask?.cancel()
        if let analyzer {
            Task { await analyzer.cancelAndFinishNow() }
        }
    }

    // MARK: Called by the owner

    /// Appends 16 kHz mono PCM16 audio. Safe to call from the audio queue.
    func appendPCM16Audio(_ pcm16AudioData: Data) {
        stateQueue.async {
            guard !self.hasFinished, !self.hasRequestedFinalTranscript else { return }
            self.totalAudioBytesAppended += pcm16AudioData.count
            if self.analyzerInputConverter == nil {
                self.audioAwaitingAnalyzer.append(pcm16AudioData)
            } else {
                self.convertAndEnqueue(pcm16AudioData)
            }
        }
    }

    /// Key released: end the audio and ask for the final transcript. If none
    /// has come within `fallbackDelaySeconds` (the model still loading on a
    /// first use, say), the session ends with what it has, draft included,
    /// so the caller can never hang here.
    func requestFinalTranscript(fallbackDelaySeconds: TimeInterval = 3) {
        stateQueue.async {
            guard !self.hasFinished, !self.hasRequestedFinalTranscript else { return }
            self.hasRequestedFinalTranscript = true
            let recordedSeconds = Double(self.totalAudioBytesAppended) / (OnDeviceSpeechTranscriber.incomingAudioSampleRate * 2)
            CognifyDebugLog.write("🗣️ On-device speech (\(self.language.rawValue)) final requested: \(String(format: "%.1f", recordedSeconds)) s of audio, analyzer \(self.isAnalyzerStarted ? "running" : "still starting")")
            if self.analyzerInputConverter != nil {
                self.endAudioInput()
            }
            if self.isAnalyzerStarted {
                self.finalizeAnalyzer()
            }
            // Otherwise the analyzer's setup ends the input and finalizes once it has started.
        }
        stateQueue.asyncAfter(deadline: .now() + fallbackDelaySeconds) {
            guard !self.hasFinished else { return }
            CognifyDebugLog.write("🗣️ On-device speech (\(self.language.rawValue)): no final result after \(fallbackDelaySeconds) s; using what was heard")
            self.finish(with: self.transcriptAccumulator.finalUpdatePromotingDraft())
        }
    }

    /// Drops the utterance (a chord, a superseded press): no final update.
    func cancel() {
        stateQueue.async {
            guard !self.hasFinished else { return }
            self.hasFinished = true
            self.tearDownAnalyzer()
            self.transcriptUpdateContinuation.finish()
        }
    }

    // MARK: Analyzer setup

    fileprivate func startAnalyzer(contextualPhrases: [String]) {
        let setupTask = Task { [weak self] in
            guard let self else { return }
            do {
                try await self.prepareAndStartAnalyzer(contextualPhrases: contextualPhrases)
            } catch {
                self.stateQueue.async { self.fail(with: error) }
            }
        }
        stateQueue.async { self.analyzerSetupTask = setupTask }
    }

    private func prepareAndStartAnalyzer(contextualPhrases: [String]) async throws {
        guard SpeechTranscriber.isAvailable else {
            throw OnDeviceSpeechTranscriberError(message: "On-device speech isn't available on this Mac.")
        }
        guard let transcriberLocale = await SpeechTranscriber.supportedLocale(equivalentTo: language.locale) else {
            throw OnDeviceSpeechTranscriberError(message: "This Mac can't transcribe \(language.displayName) on device.")
        }
        let transcriber = OnDeviceSpeechTranscriber.makeTranscriber(locale: transcriberLocale)
        let inventoryStatus = await AssetInventory.status(forModules: [transcriber])
        guard inventoryStatus == .installed else {
            // Never download or reserve from a key press: that's Settings' job.
            throw OnDeviceSpeechTranscriberError(
                message: "\(language.displayName) speech isn't set up for Cognify yet (\(inventoryStatus)); turn it on in Settings."
            )
        }
        guard let analyzerAudioFormat = await SpeechAnalyzer.bestAvailableAudioFormat(
            compatibleWith: [transcriber], considering: incomingAudioFormat
        ) else {
            throw OnDeviceSpeechTranscriberError(message: "\(language.displayName) speech has no usable audio format.")
        }

        // `.lingering` keeps the model loaded for a while after the session,
        // so the next press starts fast.
        let speechAnalyzer = SpeechAnalyzer(
            modules: [transcriber],
            options: SpeechAnalyzer.Options(priority: .userInitiated, modelRetention: .lingering)
        )
        if !contextualPhrases.isEmpty {
            let analysisContext = AnalysisContext()
            analysisContext.contextualStrings[.general] = contextualPhrases
            try await speechAnalyzer.setContext(analysisContext)
        }

        // Listen before any audio goes in, so no result is missed.
        let resultsTask = Task { [weak self] in
            do {
                for try await transcriberResult in transcriber.results {
                    let resultText = String(transcriberResult.text.characters)
                    let isFinalResult = transcriberResult.isFinal
                    guard let self else { return }
                    self.stateQueue.async { self.applyTranscriberResult(text: resultText, isFinal: isFinalResult) }
                }
                guard let self else { return }
                self.stateQueue.async { self.transcriberResultsEnded() }
            } catch {
                guard let self else { return }
                self.stateQueue.async { self.fail(with: error) }
            }
        }

        let isSessionStillWanted = stateQueue.sync { () -> Bool in
            guard !hasFinished else { return false }
            analyzer = speechAnalyzer
            transcriberResultsTask = resultsTask
            analyzerInputConverter = AnalyzerInputConverter(analyzerFormat: analyzerAudioFormat)
            let bufferedAudioChunks = audioAwaitingAnalyzer
            audioAwaitingAnalyzer.removeAll()
            bufferedAudioChunks.forEach(convertAndEnqueue)
            if hasRequestedFinalTranscript {
                endAudioInput()
            }
            return true
        }
        guard isSessionStillWanted else {
            resultsTask.cancel()
            await speechAnalyzer.cancelAndFinishNow()
            return
        }

        try await speechAnalyzer.prepareToAnalyze(in: analyzerAudioFormat)
        try await speechAnalyzer.start(inputSequence: analyzerInputs)

        stateQueue.async {
            guard !self.hasFinished else { return }
            self.isAnalyzerStarted = true
            CognifyDebugLog.write("🗣️ On-device speech (\(self.language.rawValue)) started in \(Int(Date().timeIntervalSince(self.sessionStartedAt) * 1000)) ms, \(Int(analyzerAudioFormat.sampleRate)) Hz")
            if self.hasRequestedFinalTranscript {
                self.finalizeAnalyzer()
            }
        }
    }

    // MARK: Audio (stateQueue only)

    private func convertAndEnqueue(_ pcm16AudioData: Data) {
        guard let analyzerInputConverter, !hasEndedAudioInput else { return }
        let frameCount = AVAudioFrameCount(pcm16AudioData.count / MemoryLayout<Int16>.size)
        guard frameCount > 0,
              let pcm16Buffer = AVAudioPCMBuffer(pcmFormat: incomingAudioFormat, frameCapacity: frameCount),
              let destinationSamples = pcm16Buffer.int16ChannelData?[0] else { return }
        pcm16Buffer.frameLength = frameCount
        pcm16AudioData.withUnsafeBytes { sourceBytes in
            guard let sourceAddress = sourceBytes.baseAddress else { return }
            memcpy(destinationSamples, sourceAddress, Int(frameCount) * MemoryLayout<Int16>.size)
        }
        do {
            // nil time: each buffer follows the previous one with no gap.
            for analyzerInput in try analyzerInputConverter.convert(pcm16Buffer, at: nil) {
                analyzerInputContinuation.yield(analyzerInput)
            }
        } catch {
            fail(with: error)
        }
    }

    /// No more audio: the converter's last samples go in and the input ends.
    private func endAudioInput() {
        guard !hasEndedAudioInput else { return }
        do {
            for analyzerInput in try analyzerInputConverter?.flush() ?? [] {
                analyzerInputContinuation.yield(analyzerInput)
            }
        } catch {
            CognifyDebugLog.write("🗣️ On-device speech (\(language.rawValue)): converter flush failed: \(error.localizedDescription)")
        }
        hasEndedAudioInput = true
        analyzerInputContinuation.finish()
    }

    private func finalizeAnalyzer() {
        guard let analyzer else { return }
        Task { [weak self] in
            do {
                // Finishes once the input sequence has ended, then the results stream ends.
                try await analyzer.finalizeAndFinishThroughEndOfInput()
            } catch {
                guard let self else { return }
                self.stateQueue.async { self.fail(with: error) }
            }
        }
    }

    // MARK: Results (stateQueue only)

    private func applyTranscriberResult(text resultText: String, isFinal: Bool) {
        guard !hasFinished else { return }
        if !hasLoggedFirstResult {
            hasLoggedFirstResult = true
            CognifyDebugLog.write("🗣️ On-device speech (\(language.rawValue)) first result after \(Int(Date().timeIntervalSince(sessionStartedAt) * 1000)) ms")
        }
        transcriptAccumulator.applyResult(text: resultText, isFinal: isFinal)
        transcriptUpdateContinuation.yield(transcriptAccumulator.update(isFinalTranscript: false))
    }

    private func transcriberResultsEnded() {
        guard !hasFinished else { return }
        if hasRequestedFinalTranscript {
            finish(with: transcriptAccumulator.finalUpdatePromotingDraft())
        } else {
            fail(with: OnDeviceSpeechTranscriberError(message: "On-device speech stopped before the key was released."))
        }
    }

    // MARK: Finishing (stateQueue only)

    private func finish(with finalUpdate: OnDeviceTranscriptUpdate) {
        guard !hasFinished else { return }
        hasFinished = true
        tearDownAnalyzer()
        CognifyDebugLog.write("🗣️ On-device speech (\(language.rawValue)) final transcript (\(finalUpdate.transcriptText.count) chars): \"\(finalUpdate.transcriptText.prefix(80))\"")
        transcriptUpdateContinuation.yield(finalUpdate)
        transcriptUpdateContinuation.finish()
    }

    /// After the key is released, an error still yields whatever was heard;
    /// before that, it ends the stream with the error.
    private func fail(with error: Error) {
        guard !hasFinished else { return }
        CognifyDebugLog.write("🗣️ On-device speech (\(language.rawValue)) error (\(hasRequestedFinalTranscript ? "after" : "before") key release): \(error.localizedDescription)")
        if hasRequestedFinalTranscript {
            finish(with: transcriptAccumulator.finalUpdatePromotingDraft())
        } else {
            hasFinished = true
            tearDownAnalyzer()
            transcriptUpdateContinuation.finish(throwing: error)
        }
    }

    /// Safe to call on an analyzer that already finished: it then does nothing.
    private func tearDownAnalyzer() {
        if !hasEndedAudioInput {
            hasEndedAudioInput = true
            analyzerInputContinuation.finish()
        }
        audioAwaitingAnalyzer.removeAll()
        analyzerSetupTask?.cancel()
        transcriberResultsTask?.cancel()
        if let analyzer {
            Task { await analyzer.cancelAndFinishNow() }
        }
    }
}
