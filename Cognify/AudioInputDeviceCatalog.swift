//
//  AudioInputDeviceCatalog.swift
//  Cognify
//
//  Lists the Mac's microphones (CoreAudio input devices) and decides which
//  one push-to-talk records from.
//
//  Why not always the system default input: when the default input is a
//  Bluetooth headset (AirPods, Bose QC, …), opening its microphone forces the
//  headset from its high-quality music profile (A2DP) into the call profile
//  (HFP, 16 kHz mono). That switch reconfigures the audio hardware under the
//  recording engine, and macOS stops the engine a few milliseconds after it
//  starts, so nothing is ever recorded (verified in the system log:
//  "iounit configuration changed > stopping the engine"). It also drops the
//  headset's playback to call quality, which would make Cognify's spoken
//  replies sound bad. So "Automatic" records from the built-in microphone
//  whenever the default input is Bluetooth. The user can pick any specific
//  microphone in the panel instead.
//

import CoreAudio
import Foundation

nonisolated struct AudioInputDevice: Identifiable, Equatable, Sendable {
    let audioDeviceID: AudioDeviceID
    /// CoreAudio's persistent device UID; stable across reboots and reconnects.
    let uniqueIdentifier: String
    let displayName: String
    let isBluetooth: Bool
    let isBuiltIn: Bool

    var id: String { uniqueIdentifier }
}

nonisolated enum AudioInputDeviceCatalog {
    /// Stored in place of a device UID when the user wants the automatic choice.
    static let automaticSelectionIdentifier = "automatic"

    /// Every device that currently has at least one input channel.
    static func allInputDevices() -> [AudioInputDevice] {
        allAudioDeviceIDs().compactMap { audioDeviceID in
            guard inputChannelCount(of: audioDeviceID) > 0,
                  let uniqueIdentifier = stringProperty(kAudioDevicePropertyDeviceUID, of: audioDeviceID) else {
                return nil
            }
            let transportType = transportType(of: audioDeviceID)
            return AudioInputDevice(
                audioDeviceID: audioDeviceID,
                uniqueIdentifier: uniqueIdentifier,
                displayName: stringProperty(kAudioObjectPropertyName, of: audioDeviceID) ?? "Microphone \(audioDeviceID)",
                isBluetooth: transportType == kAudioDeviceTransportTypeBluetooth
                    || transportType == kAudioDeviceTransportTypeBluetoothLE,
                isBuiltIn: transportType == kAudioDeviceTransportTypeBuiltIn
            )
        }
    }

    /// The microphone push-to-talk should record from.
    /// - A specific saved choice wins if that device is currently connected.
    /// - Otherwise (or for "automatic"): the system default input, unless it's
    ///   Bluetooth and a built-in microphone exists, in which case the built-in one.
    static func resolveRecordingDevice(preferredDeviceUniqueIdentifier: String) -> AudioInputDevice? {
        let availableInputDevices = allInputDevices()

        if preferredDeviceUniqueIdentifier != automaticSelectionIdentifier,
           let preferredDevice = availableInputDevices.first(where: { $0.uniqueIdentifier == preferredDeviceUniqueIdentifier }) {
            return preferredDevice
        }

        let builtInDevice = availableInputDevices.first(where: \.isBuiltIn)
        let defaultInputDevice = defaultInputDeviceID().flatMap { defaultInputDeviceID in
            availableInputDevices.first(where: { $0.audioDeviceID == defaultInputDeviceID })
        }

        if let defaultInputDevice, defaultInputDevice.isBluetooth, let builtInDevice {
            return builtInDevice
        }
        return defaultInputDevice ?? builtInDevice ?? availableInputDevices.first
    }

    // MARK: - CoreAudio Property Helpers

    private static func allAudioDeviceIDs() -> [AudioDeviceID] {
        var devicesPropertyAddress = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var propertyDataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(
            AudioObjectID(kAudioObjectSystemObject), &devicesPropertyAddress, 0, nil, &propertyDataSize
        ) == noErr, propertyDataSize > 0 else { return [] }

        var audioDeviceIDs = [AudioDeviceID](repeating: 0, count: Int(propertyDataSize) / MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject), &devicesPropertyAddress, 0, nil, &propertyDataSize, &audioDeviceIDs
        ) == noErr else { return [] }
        return audioDeviceIDs
    }

    static func defaultInputDeviceID() -> AudioDeviceID? {
        var defaultInputPropertyAddress = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultInputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var defaultInputDeviceID = AudioDeviceID(0)
        var propertyDataSize = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject), &defaultInputPropertyAddress, 0, nil, &propertyDataSize, &defaultInputDeviceID
        ) == noErr, defaultInputDeviceID != 0 else { return nil }
        return defaultInputDeviceID
    }

    private static func inputChannelCount(of audioDeviceID: AudioDeviceID) -> Int {
        var streamConfigurationAddress = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioObjectPropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var propertyDataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(audioDeviceID, &streamConfigurationAddress, 0, nil, &propertyDataSize) == noErr,
              propertyDataSize > 0 else { return 0 }

        let bufferListPointer = UnsafeMutableRawPointer.allocate(
            byteCount: Int(propertyDataSize),
            alignment: MemoryLayout<AudioBufferList>.alignment
        )
        defer { bufferListPointer.deallocate() }
        guard AudioObjectGetPropertyData(audioDeviceID, &streamConfigurationAddress, 0, nil, &propertyDataSize, bufferListPointer) == noErr else {
            return 0
        }
        let audioBufferList = UnsafeMutableAudioBufferListPointer(bufferListPointer.assumingMemoryBound(to: AudioBufferList.self))
        return audioBufferList.reduce(0) { channelTotal, audioBuffer in channelTotal + Int(audioBuffer.mNumberChannels) }
    }

    private static func transportType(of audioDeviceID: AudioDeviceID) -> UInt32 {
        var transportTypeAddress = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyTransportType,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var transportType: UInt32 = 0
        var propertyDataSize = UInt32(MemoryLayout<UInt32>.size)
        AudioObjectGetPropertyData(audioDeviceID, &transportTypeAddress, 0, nil, &propertyDataSize, &transportType)
        return transportType
    }

    /// Reads a CFString property (name, UID). CoreAudio returns these retained.
    private static func stringProperty(_ propertySelector: AudioObjectPropertySelector, of audioDeviceID: AudioDeviceID) -> String? {
        var stringPropertyAddress = AudioObjectPropertyAddress(
            mSelector: propertySelector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var unmanagedStringValue: Unmanaged<CFString>?
        var propertyDataSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(audioDeviceID, &stringPropertyAddress, 0, nil, &propertyDataSize, &unmanagedStringValue) == noErr,
              let unmanagedStringValue else { return nil }
        return unmanagedStringValue.takeRetainedValue() as String
    }
}
