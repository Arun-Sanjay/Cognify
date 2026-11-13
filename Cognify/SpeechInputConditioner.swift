//
//  SpeechInputConditioner.swift
//  Cognify
//
//  Cleans microphone audio before it is metered and sent to Scribe:
//
//  1. A 4th-order Butterworth high-pass filter removes low-frequency rumble.
//     Measured on the user's MacBook: with a fan blowing on the laptop, the
//     built-in mic delivered a 37–76 Hz rumble peaking at ±8.9 in float
//     (about 19 dB over full scale). About 97% of the "silence" energy was
//     below 300 Hz, and converting it to 16-bit clipped 26–44% of samples, so
//     the speech riding on top was chopped up and transcribed badly. Speech
//     intelligibility lives well above the cutoff, so removing the rumble
//     costs nothing.
//  2. A peak limiter scales the filtered signal down when it would exceed
//     full scale, so the 16-bit conversion never clips. It reacts instantly
//     to loud peaks and recovers slowly, so the gain doesn't pump.
//
//  Runs on the recorder's processing queue (never the real-time thread).
//  Filter and gain state carry across buffers, so audio stays continuous.
//

import AVFoundation
import Foundation

/// Levels measured while conditioning one buffer.
nonisolated struct ConditionedBufferLevels: Sendable {
    /// RMS after the rumble filter, before the limiter (for the "silent mic" check).
    let overallRootMeanSquare: Float
    /// RMS of the 1–4 kHz speech band only, for the meter. Measured on the
    /// user's MacBook, room noise had 0.2% of its energy above 1 kHz while
    /// speech carries much of its energy there; overall level couldn't tell
    /// them apart (speech and noise were equally loud).
    let speechBandRootMeanSquare: Float
}

nonisolated final class SpeechInputConditioner: @unchecked Sendable {
    /// The meter listens to this band (see ConditionedBufferLevels).
    static let meterBandLowerEdgeHertz: Double = 1_000
    static let meterBandUpperEdgeHertz: Double = 4_000

    /// Below this, sound is treated as rumble. Chosen by measurement; see AGENTS.md.
    static let defaultHighPassCutoffHertz: Double = 150
    static let defaultHighPassFilterOrder = 4

    private let highPassCutoffHertz: Double
    /// Butterworth order: 4 (24 dB/octave) or 8 (48 dB/octave).
    private let highPassFilterOrder: Int
    private var highPassSections: [BiquadFilterSection] = []
    /// Band-pass for the meter only (channel 0); never applied to the audio itself.
    private var meterBandSections: [BiquadFilterSection] = []
    private var configuredSampleRate: Double = 0
    private var configuredChannelCount = 0
    /// The limiter's current gain (1 = unchanged).
    private var limiterGain: Float = 1

    /// Highest output level the limiter allows (just under full scale).
    private static let limiterCeiling: Float = 0.9
    /// How far the gain may recover toward 1.0 per buffer (~10 ms), so recovery takes about half a second.
    private static let limiterRecoveryPerBuffer: Float = 0.02

    init(
        highPassCutoffHertz: Double = SpeechInputConditioner.defaultHighPassCutoffHertz,
        highPassFilterOrder: Int = SpeechInputConditioner.defaultHighPassFilterOrder
    ) {
        self.highPassCutoffHertz = highPassCutoffHertz
        self.highPassFilterOrder = highPassFilterOrder
    }

    /// Filters and limits a Float32 non-interleaved buffer in place. Levels are
    /// measured on the first channel after the rumble filter but BEFORE the
    /// limiter, so the meter follows the voice rather than the limiter's gain.
    @discardableResult
    func conditionInPlace(_ audioBuffer: AVAudioPCMBuffer) -> ConditionedBufferLevels {
        guard let channelData = audioBuffer.floatChannelData, audioBuffer.frameLength > 0 else {
            return ConditionedBufferLevels(overallRootMeanSquare: 0, speechBandRootMeanSquare: 0)
        }
        let frameCount = Int(audioBuffer.frameLength)
        let channelCount = Int(audioBuffer.format.channelCount)
        configureFiltersIfNeeded(sampleRate: audioBuffer.format.sampleRate, channelCount: channelCount)

        // 1. High-pass every channel (each channel has its own chain of sections).
        let sectionsPerChannel = highPassSections.count / channelCount
        var filteredPeak: Float = 0
        var firstChannelSumOfSquares: Float = 0
        var speechBandSumOfSquares: Float = 0
        for channelIndex in 0..<channelCount {
            let samples = channelData[channelIndex]
            let firstSection = channelIndex * sectionsPerChannel
            for sampleIndex in 0..<frameCount {
                var sample = samples[sampleIndex]
                for sectionIndex in firstSection..<(firstSection + sectionsPerChannel) {
                    sample = highPassSections[sectionIndex].process(sample)
                }
                samples[sampleIndex] = sample
                filteredPeak = max(filteredPeak, abs(sample))
                if channelIndex == 0 {
                    firstChannelSumOfSquares += sample * sample
                    var speechBandSample = sample
                    for meterSectionIndex in meterBandSections.indices {
                        speechBandSample = meterBandSections[meterSectionIndex].process(speechBandSample)
                    }
                    speechBandSumOfSquares += speechBandSample * speechBandSample
                }
            }
        }
        let measuredLevels = ConditionedBufferLevels(
            overallRootMeanSquare: (firstChannelSumOfSquares / Float(frameCount)).squareRoot(),
            speechBandRootMeanSquare: (speechBandSumOfSquares / Float(frameCount)).squareRoot()
        )

        // 2. Limit. The largest gain that keeps this buffer under the ceiling:
        let gainNeededForThisBuffer = filteredPeak > Self.limiterCeiling ? Self.limiterCeiling / filteredPeak : 1
        let previousGain = limiterGain
        let bufferStartGain: Float
        let bufferEndGain: Float
        if gainNeededForThisBuffer < previousGain {
            // Too loud: drop at once and apply the lower gain to the whole buffer, so the peak is caught.
            bufferStartGain = gainNeededForThisBuffer
            bufferEndGain = gainNeededForThisBuffer
        } else {
            // Quieter: recover slowly, ramping across the buffer so the change doesn't click.
            // The ramp never exceeds gainNeededForThisBuffer, so this buffer still can't clip.
            bufferStartGain = previousGain
            bufferEndGain = min(gainNeededForThisBuffer, previousGain + Self.limiterRecoveryPerBuffer)
        }
        limiterGain = bufferEndGain
        guard bufferStartGain < 1 || bufferEndGain < 1 else { return measuredLevels }

        for channelIndex in 0..<channelCount {
            let samples = channelData[channelIndex]
            for sampleIndex in 0..<frameCount {
                let rampPosition = Float(sampleIndex) / Float(frameCount)
                samples[sampleIndex] *= bufferStartGain + (bufferEndGain - bufferStartGain) * rampPosition
            }
        }
        return measuredLevels
    }

    private func configureFiltersIfNeeded(sampleRate: Double, channelCount: Int) {
        guard sampleRate != configuredSampleRate || channelCount != configuredChannelCount else { return }
        configuredSampleRate = sampleRate
        configuredChannelCount = channelCount
        // A Butterworth filter of order N is N/2 second-order sections with these Q values.
        let butterworthSectionQualityFactors = highPassFilterOrder >= 8
            ? [0.509_795_579, 0.601_344_887, 0.899_976_223, 2.562_915_448]
            : [0.541_196_100, 1.306_562_965]
        highPassSections = (0..<channelCount).flatMap { _ in
            butterworthSectionQualityFactors.map { qualityFactor in
                BiquadFilterSection.highPass(cutoffHertz: highPassCutoffHertz, sampleRate: sampleRate, qualityFactor: qualityFactor)
            }
        }
        // 4th-order high-pass at 1 kHz + 2nd-order low-pass at 4 kHz = the meter's speech band.
        let upperEdgeHertz = min(Self.meterBandUpperEdgeHertz, sampleRate * 0.45)
        meterBandSections = [0.541_196_100, 1.306_562_965].map { qualityFactor in
            BiquadFilterSection.highPass(cutoffHertz: Self.meterBandLowerEdgeHertz, sampleRate: sampleRate, qualityFactor: qualityFactor)
        } + [BiquadFilterSection.lowPass(cutoffHertz: upperEdgeHertz, sampleRate: sampleRate, qualityFactor: 0.707_106_781)]
    }
}

/// One 2nd-order IIR section in transposed direct form II (numerically stable in Float).
nonisolated private struct BiquadFilterSection {
    let feedforward0: Float, feedforward1: Float, feedforward2: Float
    let feedback1: Float, feedback2: Float
    var state1: Float = 0
    var state2: Float = 0

    /// Robert Bristow-Johnson's audio EQ cookbook high-pass.
    static func highPass(cutoffHertz: Double, sampleRate: Double, qualityFactor: Double) -> BiquadFilterSection {
        let angularFrequency = 2 * Double.pi * cutoffHertz / sampleRate
        let alpha = sin(angularFrequency) / (2 * qualityFactor)
        let cosine = cos(angularFrequency)
        let normalizer = 1 + alpha
        return BiquadFilterSection(
            feedforward0: Float(((1 + cosine) / 2) / normalizer),
            feedforward1: Float(-(1 + cosine) / normalizer),
            feedforward2: Float(((1 + cosine) / 2) / normalizer),
            feedback1: Float((-2 * cosine) / normalizer),
            feedback2: Float((1 - alpha) / normalizer)
        )
    }

    /// Robert Bristow-Johnson's audio EQ cookbook low-pass.
    static func lowPass(cutoffHertz: Double, sampleRate: Double, qualityFactor: Double) -> BiquadFilterSection {
        let angularFrequency = 2 * Double.pi * cutoffHertz / sampleRate
        let alpha = sin(angularFrequency) / (2 * qualityFactor)
        let cosine = cos(angularFrequency)
        let normalizer = 1 + alpha
        return BiquadFilterSection(
            feedforward0: Float(((1 - cosine) / 2) / normalizer),
            feedforward1: Float((1 - cosine) / normalizer),
            feedforward2: Float(((1 - cosine) / 2) / normalizer),
            feedback1: Float((-2 * cosine) / normalizer),
            feedback2: Float((1 - alpha) / normalizer)
        )
    }

    mutating func process(_ input: Float) -> Float {
        let output = feedforward0 * input + state1
        state1 = feedforward1 * input - feedback1 * output + state2
        state2 = feedforward2 * input - feedback2 * output
        return output
    }
}

// MARK: - Meter

/// Turns the speech-band level into the overlay meter level on a fixed scale:
/// −50 dBFS (or quieter) reads empty, −20 dBFS reads full, averaged over
/// ~40 ms (4 buffers) so it doesn't flicker.
///
/// A fixed scale is deliberate. Background-relative meters were tried and
/// measured on the user's MacBook: with gusty fan/air noise at the mic as
/// loud as speech, and a microphone that ramps up over its first few hundred
/// milliseconds, the "background" estimate was unreliable and silence read
/// higher than speech. A fixed scale is predictable: flat in a normal room,
/// rising with the voice, and honestly busy when the mic hears loud noise.
nonisolated final class SpeechMeterLevelTracker: @unchecked Sendable {
    private static let smoothingBufferCount = 4
    private static let emptyMeterDecibels: Float = -50
    private static let fullMeterDecibels: Float = -20

    private var recentEnergies: [Float] = []

    /// 0...1 for one buffer's speech-band RMS. Call once per buffer, in order.
    func meterLevel(forRootMeanSquare rootMeanSquare: Float) -> Float {
        recentEnergies.append(rootMeanSquare * rootMeanSquare)
        if recentEnergies.count > Self.smoothingBufferCount { recentEnergies.removeFirst() }
        let smoothedEnergy = recentEnergies.reduce(0, +) / Float(recentEnergies.count)
        let levelInDecibels = 10 * log10(max(smoothedEnergy, 1e-12))
        let meterPosition = (levelInDecibels - Self.emptyMeterDecibels) / (Self.fullMeterDecibels - Self.emptyMeterDecibels)
        return min(1, max(0, meterPosition))
    }
}
