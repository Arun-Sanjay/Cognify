//
//  PushToTalkAudioRecorder.swift
//  Cognify
//
//  Captures microphone audio while the push-to-talk key is held and hands
//  it out as 16 kHz mono PCM16 (the format ElevenLabs Scribe wants), plus a
//  live input level for the overlay.
//
//  Capture uses a dedicated input-only HAL audio unit (Apple TN2091), bound
//  directly to the chosen microphone before it starts. It deliberately does
//  NOT use AVAudioEngine, because on macOS:
//  - An AVAudioEngine's input and output share one I/O unit, and accessing
//    `inputNode` binds it to the process-wide "CADefaultDeviceAggregate"
//    (default input + default output). With a Bluetooth headset as the
//    default device, that touches the headset; rebinding the unit to another
//    mic afterwards stops/starts the headset and rebuilds the aggregate.
//  - Those changes post configuration-change notifications to every engine in
//    the process, so the recording engine was stopped ~50 ms after starting,
//    every time, and no audio ever arrived (verified in the system log:
//    "Built valid aggregate", "setPlayState Stopped …:output",
//    "iounit configuration changed > stopping the engine").
//  An input-only HAL unit opens exactly one device and nothing else, so
//  recording never disturbs playback and playback never disturbs recording.
//
//  Threads: start/stop come from the main actor; the HAL calls the input
//  callback on its real-time thread, which only renders and copies samples;
//  conditioning (rumble filter + limiter, see SpeechInputConditioner),
//  metering, format conversion and handing audio to Scribe run on
//  `audioProcessingQueue`.
//

// AVAudioPCMBuffer isn't Sendable; buffers are handed between queues without concurrent access.
@preconcurrency import AVFoundation
import AudioToolbox
import CoreAudio
import Foundation
import os

struct PushToTalkAudioRecorderError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// What one recording actually captured. Used to explain failures.
nonisolated struct PushToTalkRecordingStatistics: Sendable {
    var receivedAudioBufferCount = 0
    /// Loudest buffer, 0...1 (same scale as the overlay meter).
    var peakInputLevel: Float = 0
    /// Times capture was rebuilt because the microphone's format changed mid-recording.
    var captureRestartCount = 0
    /// Render calls that failed (the HAL couldn't deliver audio).
    var failedRenderCount = 0
    /// Sum of each buffer's mean-square level (after the rumble filter), to
    /// report how loud the room was on average.
    var filteredEnergySum: Double = 0

    /// Average level over the recording, after the rumble filter. A quiet room
    /// is around −50 to −60 dBFS; much higher means background noise.
    var averageFilteredLevelDecibels: Double {
        guard receivedAudioBufferCount > 0 else { return -120 }
        return 10 * log10(max(filteredEnergySum / Double(receivedAudioBufferCount), 1e-12))
    }
}

nonisolated final class PushToTalkAudioRecorder: @unchecked Sendable {
    static let outputSampleRate: Double = 16_000
    /// Stops a device that keeps reconfiguring from looping forever.
    private static let maximumCaptureRestartsPerRecording = 3

    private struct ActiveRecording {
        let inputDevice: AudioInputDevice
        let onPCM16AudioChunk: @Sendable (Data) -> Void
        let onInputLevel: @Sendable (Float) -> Void
    }

    private let recorderStateQueue = DispatchQueue(label: "cognify.push-to-talk-recorder")
    /// Conversion, metering and handing audio to Scribe happen here, off the real-time thread.
    private let audioProcessingQueue = DispatchQueue(label: "cognify.push-to-talk-audio-processing")
    private let recordingStatistics = OSAllocatedUnfairLock(initialState: PushToTalkRecordingStatistics())

    // Only touched on recorderStateQueue.
    private var activeRecording: ActiveRecording?
    private var activeInputCapture: HALInputCapture?
    private var deviceFormatListener: AudioDeviceFormatChangeListener?
    private var isCaptureRestartScheduled = false

    /// Starts capturing from `inputDevice`. The callbacks run on a background queue.
    func startRecording(
        inputDevice: AudioInputDevice,
        onPCM16AudioChunk: @escaping @Sendable (Data) -> Void,
        onInputLevel: @escaping @Sendable (Float) -> Void
    ) throws {
        try recorderStateQueue.sync {
            stopCapture()
            recordingStatistics.withLock { $0 = PushToTalkRecordingStatistics() }

            let newRecording = ActiveRecording(
                inputDevice: inputDevice,
                onPCM16AudioChunk: onPCM16AudioChunk,
                onInputLevel: onInputLevel
            )
            activeRecording = newRecording
            do {
                try startCapture(for: newRecording)
            } catch {
                activeRecording = nil
                throw error
            }
        }
    }

    /// Stops capturing and reports what was captured. Audio still being
    /// processed is flushed first, so every captured chunk reaches Scribe
    /// before the caller commits.
    @discardableResult
    func stopRecording() -> PushToTalkRecordingStatistics {
        recorderStateQueue.sync {
            activeRecording = nil
            stopCapture()
        }
        audioProcessingQueue.sync {}
        return recordingStatistics.withLock { $0 }
    }

    // MARK: - Capture (recorderStateQueue only)

    private func startCapture(for activeRecording: ActiveRecording) throws {
        // Per-capture processing state, used only on audioProcessingQueue.
        let speechInputConditioner = SpeechInputConditioner()
        let speechMeterLevelTracker = SpeechMeterLevelTracker()
        let adaptivePCM16Converter = AdaptivePCM16MonoConverter(outputSampleRate: Self.outputSampleRate)
        let audioProcessingQueue = audioProcessingQueue
        let recordingStatistics = recordingStatistics

        let inputCapture = try HALInputCapture(
            inputDevice: activeRecording.inputDevice,
            onCapturedBuffer: { capturedBuffer in
                // Real-time thread: hand the copy off and return immediately.
                audioProcessingQueue.async {
                    // Remove rumble and prevent clipping before anything else sees the audio.
                    let conditionedLevels = speechInputConditioner.conditionInPlace(capturedBuffer)
                    // Absolute level feeds the "no audio / silent mic" checks; the
                    // overlay meter shows the speech band above the room's background.
                    let absoluteLevel = min(1, conditionedLevels.overallRootMeanSquare * 5)
                    recordingStatistics.withLock { statistics in
                        statistics.receivedAudioBufferCount += 1
                        statistics.peakInputLevel = max(statistics.peakInputLevel, absoluteLevel)
                        let overallRootMeanSquare = Double(conditionedLevels.overallRootMeanSquare)
                        statistics.filteredEnergySum += overallRootMeanSquare * overallRootMeanSquare
                    }
                    activeRecording.onInputLevel(
                        speechMeterLevelTracker.meterLevel(forRootMeanSquare: conditionedLevels.speechBandRootMeanSquare)
                    )
                    if let pcm16AudioData = adaptivePCM16Converter.convert(capturedBuffer) {
                        activeRecording.onPCM16AudioChunk(pcm16AudioData)
                    }
                }
            },
            onRenderFailure: {
                recordingStatistics.withLock { $0.failedRenderCount += 1 }
            }
        )
        activeInputCapture = inputCapture

        // If the microphone's format changes while recording (a Bluetooth
        // headset picked explicitly switches profile when its mic opens),
        // rebuild capture on the new format.
        deviceFormatListener = AudioDeviceFormatChangeListener(
            audioDeviceID: activeRecording.inputDevice.audioDeviceID,
            notificationQueue: recorderStateQueue
        ) { [weak self] in
            self?.scheduleCaptureRestartAfterDeviceFormatChange()
        }

        CognifyDebugLog.write("🎙️ Recording from \(activeRecording.inputDevice.displayName): \(Int(inputCapture.captureFormat.sampleRate)) Hz, \(inputCapture.captureFormat.channelCount) ch")
    }

    /// Runs inside the CoreAudio property listener. The restart removes that
    /// same listener, and removing a listener block from inside itself, on
    /// its own queue, can deadlock (the removal waits for the block to
    /// return). So the restart runs as a separate block a moment later, which
    /// also folds the sample-rate and stream-layout notifications that a
    /// profile switch sends together into one restart.
    private func scheduleCaptureRestartAfterDeviceFormatChange() {
        guard !isCaptureRestartScheduled else { return }
        isCaptureRestartScheduled = true
        recorderStateQueue.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            self.isCaptureRestartScheduled = false
            self.restartCaptureAfterDeviceFormatChange()
        }
    }

    private func restartCaptureAfterDeviceFormatChange() {
        guard let activeRecording else { return }
        let captureRestartCount = recordingStatistics.withLock { statistics -> Int in
            statistics.captureRestartCount += 1
            return statistics.captureRestartCount
        }
        CognifyDebugLog.write("🎙️ \(activeRecording.inputDevice.displayName) changed format while recording; restarting capture (\(captureRestartCount))")
        stopCapture()
        guard captureRestartCount <= Self.maximumCaptureRestartsPerRecording else {
            CognifyDebugLog.write("🎙️ Giving up: the microphone keeps changing format")
            return
        }
        do {
            try startCapture(for: activeRecording)
        } catch {
            CognifyDebugLog.write("🎙️ Could not restart capture: \(error.localizedDescription)")
        }
    }

    private func stopCapture() {
        deviceFormatListener?.remove()
        deviceFormatListener = nil
        activeInputCapture?.stop()
        activeInputCapture = nil
    }
}

// MARK: - HAL Input Capture

/// An input-only AUHAL bound to one device, delivering Float32 buffers at the
/// device's own sample rate (the HAL unit does not resample input).
nonisolated private final class HALInputCapture: @unchecked Sendable {
    let captureFormat: AVAudioFormat

    private let audioUnit: AudioUnit
    /// Reused for every render; each render is copied out before being handed off.
    private let renderBuffer: AVAudioPCMBuffer
    private let onCapturedBuffer: (AVAudioPCMBuffer) -> Void
    private let onRenderFailure: () -> Void
    private var isRunning = false

    init(
        inputDevice: AudioInputDevice,
        onCapturedBuffer: @escaping (AVAudioPCMBuffer) -> Void,
        onRenderFailure: @escaping () -> Void
    ) throws {
        self.onCapturedBuffer = onCapturedBuffer
        self.onRenderFailure = onRenderFailure

        var halComponentDescription = AudioComponentDescription(
            componentType: kAudioUnitType_Output,
            componentSubType: kAudioUnitSubType_HALOutput,
            componentManufacturer: kAudioUnitManufacturer_Apple,
            componentFlags: 0,
            componentFlagsMask: 0
        )
        guard let halComponent = AudioComponentFindNext(nil, &halComponentDescription) else {
            throw PushToTalkAudioRecorderError(message: "The system audio input unit is unavailable.")
        }
        var createdAudioUnit: AudioUnit?
        try Self.check(AudioComponentInstanceNew(halComponent, &createdAudioUnit), "create the audio input unit")
        guard let createdAudioUnit else {
            throw PushToTalkAudioRecorderError(message: "The system audio input unit is unavailable.")
        }
        audioUnit = createdAudioUnit

        do {
            let uint32Size = UInt32(MemoryLayout<UInt32>.size)
            // Element 1 is the input side of an I/O unit, element 0 the output side.
            // Input only: the unit never opens an output device.
            var enableInput: UInt32 = 1
            try Self.check(
                AudioUnitSetProperty(audioUnit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, &enableInput, uint32Size),
                "enable microphone input"
            )
            var disableOutput: UInt32 = 0
            try Self.check(
                AudioUnitSetProperty(audioUnit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output, 0, &disableOutput, uint32Size),
                "disable audio output"
            )

            var inputDeviceID = inputDevice.audioDeviceID
            try Self.check(
                AudioUnitSetProperty(audioUnit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0,
                                     &inputDeviceID, UInt32(MemoryLayout<AudioDeviceID>.size)),
                "select \(inputDevice.displayName)"
            )

            // The device's own format is on the input scope of element 1.
            var deviceStreamDescription = AudioStreamBasicDescription()
            var streamDescriptionSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
            try Self.check(
                AudioUnitGetProperty(audioUnit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 1,
                                     &deviceStreamDescription, &streamDescriptionSize),
                "read \(inputDevice.displayName)'s format"
            )
            guard deviceStreamDescription.mSampleRate > 0, deviceStreamDescription.mChannelsPerFrame > 0,
                  let deviceRateCaptureFormat = AVAudioFormat(
                    commonFormat: .pcmFormatFloat32,
                    sampleRate: deviceStreamDescription.mSampleRate,
                    channels: deviceStreamDescription.mChannelsPerFrame,
                    interleaved: false
                  ) else {
                throw PushToTalkAudioRecorderError(message: "\(inputDevice.displayName) isn't delivering audio right now.")
            }
            captureFormat = deviceRateCaptureFormat

            // What we receive: Float32, non-interleaved, at the device's rate and channel count.
            var captureStreamDescription = deviceRateCaptureFormat.streamDescription.pointee
            try Self.check(
                AudioUnitSetProperty(audioUnit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1,
                                     &captureStreamDescription, streamDescriptionSize),
                "set the capture format"
            )

            var maximumFramesPerRender: UInt32 = 0
            var maximumFramesSize = uint32Size
            AudioUnitGetProperty(audioUnit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0,
                                 &maximumFramesPerRender, &maximumFramesSize)
            guard let preallocatedRenderBuffer = AVAudioPCMBuffer(
                pcmFormat: deviceRateCaptureFormat,
                frameCapacity: max(maximumFramesPerRender, 4096)
            ) else {
                throw PushToTalkAudioRecorderError(message: "Could not allocate the audio buffer.")
            }
            renderBuffer = preallocatedRenderBuffer
        } catch {
            AudioComponentInstanceDispose(createdAudioUnit)
            throw error
        }

        // `self` is fully initialized from here on, so it can be the callback's context.
        do {
            var inputCallback = AURenderCallbackStruct(
                inputProc: halInputRenderCallback,
                inputProcRefCon: Unmanaged.passUnretained(self).toOpaque()
            )
            try Self.check(
                AudioUnitSetProperty(audioUnit, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 0,
                                     &inputCallback, UInt32(MemoryLayout<AURenderCallbackStruct>.size)),
                "install the microphone callback"
            )
            try Self.check(AudioUnitInitialize(audioUnit), "initialize the microphone")
            try Self.check(AudioOutputUnitStart(audioUnit), "start the microphone")
            isRunning = true
        } catch {
            AudioUnitUninitialize(audioUnit)
            AudioComponentInstanceDispose(audioUnit)
            throw error
        }
    }

    /// Stops and disposes the unit. After this returns no more callbacks arrive.
    func stop() {
        guard isRunning else { return }
        isRunning = false
        AudioOutputUnitStop(audioUnit)
        AudioUnitUninitialize(audioUnit)
        AudioComponentInstanceDispose(audioUnit)
    }

    /// Real-time thread: pull the new samples, copy them, hand them off.
    fileprivate func renderCapturedInput(
        ioActionFlags: UnsafeMutablePointer<AudioUnitRenderActionFlags>,
        timeStamp: UnsafePointer<AudioTimeStamp>,
        frameCount: UInt32
    ) -> OSStatus {
        guard frameCount > 0, frameCount <= renderBuffer.frameCapacity else {
            onRenderFailure()
            return kAudioUnitErr_TooManyFramesToProcess
        }
        // Setting frameLength also sets each buffer's mDataByteSize for this render.
        renderBuffer.frameLength = frameCount
        let renderStatus = AudioUnitRender(audioUnit, ioActionFlags, timeStamp, 1, frameCount, renderBuffer.mutableAudioBufferList)
        guard renderStatus == noErr else {
            onRenderFailure()
            return renderStatus
        }

        guard let copiedBuffer = AVAudioPCMBuffer(pcmFormat: captureFormat, frameCapacity: frameCount),
              let sourceChannels = renderBuffer.floatChannelData,
              let destinationChannels = copiedBuffer.floatChannelData else { return noErr }
        copiedBuffer.frameLength = frameCount
        for channelIndex in 0..<Int(captureFormat.channelCount) {
            destinationChannels[channelIndex].update(from: sourceChannels[channelIndex], count: Int(frameCount))
        }
        onCapturedBuffer(copiedBuffer)
        return noErr
    }

    private static func check(_ status: OSStatus, _ actionDescription: String) throws {
        guard status == noErr else {
            throw PushToTalkAudioRecorderError(message: "Could not \(actionDescription) (CoreAudio error \(status)).")
        }
    }
}

/// The HAL's input callback. `nonisolated` so it can be a C function pointer;
/// it runs on the HAL's real-time thread.
nonisolated private func halInputRenderCallback(
    inputProcRefCon: UnsafeMutableRawPointer,
    ioActionFlags: UnsafeMutablePointer<AudioUnitRenderActionFlags>,
    timeStamp: UnsafePointer<AudioTimeStamp>,
    busNumber: UInt32,
    frameCount: UInt32,
    unusedBufferList: UnsafeMutablePointer<AudioBufferList>?
) -> OSStatus {
    let inputCapture = Unmanaged<HALInputCapture>.fromOpaque(inputProcRefCon).takeUnretainedValue()
    return inputCapture.renderCapturedInput(ioActionFlags: ioActionFlags, timeStamp: timeStamp, frameCount: frameCount)
}

// MARK: - Device Format Change Listener

/// Calls back when a device's sample rate or stream layout changes.
nonisolated private final class AudioDeviceFormatChangeListener: @unchecked Sendable {
    private let audioDeviceID: AudioDeviceID
    private let notificationQueue: DispatchQueue
    private let listenerBlock: AudioObjectPropertyListenerBlock
    private var listenedPropertyAddresses: [AudioObjectPropertyAddress] = [
        AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        ),
        AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioObjectPropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        ),
    ]

    init(audioDeviceID: AudioDeviceID, notificationQueue: DispatchQueue, onFormatChange: @escaping () -> Void) {
        self.audioDeviceID = audioDeviceID
        self.notificationQueue = notificationQueue
        self.listenerBlock = { _, _ in onFormatChange() }
        for propertyIndex in listenedPropertyAddresses.indices {
            AudioObjectAddPropertyListenerBlock(audioDeviceID, &listenedPropertyAddresses[propertyIndex], notificationQueue, listenerBlock)
        }
    }

    func remove() {
        for propertyIndex in listenedPropertyAddresses.indices {
            AudioObjectRemovePropertyListenerBlock(audioDeviceID, &listenedPropertyAddresses[propertyIndex], notificationQueue, listenerBlock)
        }
    }
}

// MARK: - Format Conversion

/// Wraps PCM16MonoAudioConverter and rebuilds it whenever buffers arrive in a
/// different format. Only used from `audioProcessingQueue`, serially.
nonisolated final class AdaptivePCM16MonoConverter: @unchecked Sendable {
    private let outputSampleRate: Double
    private var currentConverter: PCM16MonoAudioConverter?
    private var currentInputFormat: AVAudioFormat?

    init(outputSampleRate: Double) {
        self.outputSampleRate = outputSampleRate
    }

    func convert(_ inputBuffer: AVAudioPCMBuffer) -> Data? {
        if currentInputFormat != inputBuffer.format {
            currentInputFormat = inputBuffer.format
            currentConverter = try? PCM16MonoAudioConverter(inputFormat: inputBuffer.format, outputSampleRate: outputSampleRate)
        }
        return currentConverter?.convert(inputBuffer)
    }
}

/// Converts microphone buffers (any rate, any channel count, Float32) into
/// 16-bit little-endian mono PCM at the requested sample rate.
nonisolated final class PCM16MonoAudioConverter: @unchecked Sendable {
    private let audioConverter: AVAudioConverter
    private let outputFormat: AVAudioFormat

    init(inputFormat: AVAudioFormat, outputSampleRate: Double) throws {
        guard let outputFormat = AVAudioFormat(
            commonFormat: .pcmFormatInt16,
            sampleRate: outputSampleRate,
            channels: 1,
            interleaved: true
        ), let audioConverter = AVAudioConverter(from: inputFormat, to: outputFormat) else {
            throw PushToTalkAudioRecorderError(message: "Unsupported microphone format: \(inputFormat)")
        }
        self.outputFormat = outputFormat
        self.audioConverter = audioConverter
    }

    func convert(_ inputBuffer: AVAudioPCMBuffer) -> Data? {
        let sampleRateRatio = outputFormat.sampleRate / inputBuffer.format.sampleRate
        let outputFrameCapacity = AVAudioFrameCount((Double(inputBuffer.frameLength) * sampleRateRatio).rounded(.up) + 32)
        guard let outputBuffer = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: outputFrameCapacity) else {
            return nil
        }

        // The converter pulls input through this block; hand it the one buffer, then report "no more for now".
        var hasSuppliedInputBuffer = false
        var conversionError: NSError?
        let conversionStatus = audioConverter.convert(to: outputBuffer, error: &conversionError) { _, inputStatus in
            if hasSuppliedInputBuffer {
                inputStatus.pointee = .noDataNow
                return nil
            }
            hasSuppliedInputBuffer = true
            inputStatus.pointee = .haveData
            return inputBuffer
        }

        guard conversionStatus != .error, outputBuffer.frameLength > 0,
              let int16Samples = outputBuffer.int16ChannelData?[0] else { return nil }
        return Data(bytes: int16Samples, count: Int(outputBuffer.frameLength) * MemoryLayout<Int16>.size)
    }
}
