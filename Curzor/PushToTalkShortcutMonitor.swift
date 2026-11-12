//
//  PushToTalkShortcutMonitor.swift
//  Curzor
//
//  System-wide shortcuts, whichever app is in front:
//    Control+Option (hold)   push-to-talk: reports press and release
//    Control+Option+S        queue a screenshot for the next message
//
//  Uses a CGEvent tap. A tap sees modifier-only chords like Control+Option
//  reliably even while Curzor is in the background, which an NSEvent global
//  monitor does not. It is an active (not listen-only) tap so the S of
//  Control+Option+S can be swallowed instead of reaching the front app; every
//  other event passes through untouched. It needs the Accessibility
//  permission; without it the tap can't be created and `start()` returns
//  false so the UI can ask for the permission.
//
//  The tap runs on its own thread with its own run loop. Every keystroke in
//  every app passes through it, so it must answer at once: it only decides
//  whether to swallow the event and hands the transition to the main thread
//  asynchronously. (It used to do the push-to-talk work itself, on the main
//  run loop: starting the microphone, encoding a screenshot. Every key press
//  on the Mac waited for that, and so did any stall of Curzor's main thread.)
//  Phase 4's stop key also relies on this: it must work while the main
//  thread is busy.
//
//  Control+Option+S starts as a push-to-talk press (the modifiers come
//  first), so the monitor reports `.screenshotChordPressed` when S arrives
//  and, for that hold, `.releasedAfterScreenshotChord` instead of `.released`;
//  the hold never becomes a voice turn. Any other key pressed during the hold
//  (Control+Option+arrow in a window manager, say) means the chord belongs
//  to another app: `.otherKeyPressedDuringHold`, and the hold is dropped.
//

import AppKit
@preconcurrency import CoreFoundation
import CoreGraphics
import os

@MainActor
final class PushToTalkShortcutMonitor {
    enum ShortcutTransition {
        case pressed
        case released
        /// S was pressed while Control+Option was held.
        case screenshotChordPressed
        /// Control+Option released after the hold was used for Control+Option+S.
        case releasedAfterScreenshotChord
        /// Another key went down during the hold: some other app's shortcut.
        case otherKeyPressedDuringHold
        /// Control+Option released after `.otherKeyPressedDuringHold`.
        case releasedAfterOtherShortcut
    }

    /// Called on the main thread for every transition.
    var onShortcutTransition: ((ShortcutTransition) -> Void)?

    private let eventTap = ShortcutEventTap()

    var isRunning: Bool { eventTap.isRunning }

    /// Installs the event tap. Returns false when Accessibility isn't granted yet.
    @discardableResult
    func start() -> Bool {
        eventTap.start { [weak self] transition in
            // Hop to the main thread; the tap thread never waits for it.
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self?.onShortcutTransition?(transition)
                }
            }
        }
    }

    func stop() {
        eventTap.stop()
    }
}

/// The CGEvent tap and its state. Everything here except `start`/`stop`
/// runs on the tap's own thread; `start`/`stop` run on the main thread and
/// only touch the mach port and the run loop, guarded by `lifecycleLock`.
nonisolated final class ShortcutEventTap: @unchecked Sendable {
    typealias Transition = PushToTalkShortcutMonitor.ShortcutTransition

    /// kVK_ANSI_S: the physical S key on ANSI/ISO layouts.
    private static let screenshotKeyCode: Int64 = 1

    private let lifecycleLock = OSAllocatedUnfairLock()
    private var eventTapMachPort: CFMachPort?
    private var tapRunLoop: CFRunLoop?
    private var tapThread: Thread?
    private var deliverTransition: (@Sendable (Transition) -> Void)?

    // Tap-thread state.
    private var isShortcutCurrentlyHeld = false
    private var currentHoldWasUsedForScreenshot = false
    private var currentHoldWasUsedForOtherShortcut = false
    /// True between the swallowed S key-down and its key-up, so the key-up is swallowed too.
    private var isSwallowingScreenshotKey = false

    var isRunning: Bool { lifecycleLock.withLock { eventTapMachPort != nil } }

    @discardableResult
    func start(deliverTransition: @escaping @Sendable (Transition) -> Void) -> Bool {
        lifecycleLock.lock()
        defer { lifecycleLock.unlock() }
        guard eventTapMachPort == nil else { return true }
        self.deliverTransition = deliverTransition

        let eventsOfInterestMask = CGEventMask(1 << CGEventType.flagsChanged.rawValue)
            | CGEventMask(1 << CGEventType.keyDown.rawValue)
            | CGEventMask(1 << CGEventType.keyUp.rawValue)
        let unmanagedSelfPointer = Unmanaged.passUnretained(self).toOpaque()

        guard let createdEventTap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: eventsOfInterestMask,
            callback: shortcutEventTapCallback,
            userInfo: unmanagedSelfPointer
        ) else {
            return false
        }
        eventTapMachPort = createdEventTap
        // CFMachPort isn't Sendable; the thread only adds it to its run loop.
        nonisolated(unsafe) let machPortForTapThread = createdEventTap

        let tapThread = Thread { [weak self] in
            guard let self else { return }
            let createdEventTap = machPortForTapThread
            let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, createdEventTap, 0)
            let currentRunLoop = CFRunLoopGetCurrent()
            self.lifecycleLock.withLock { self.tapRunLoop = currentRunLoop }
            CFRunLoopAddSource(currentRunLoop, runLoopSource, .commonModes)
            CGEvent.tapEnable(tap: createdEventTap, enable: true)
            CFRunLoopRun()
            CFRunLoopRemoveSource(currentRunLoop, runLoopSource, .commonModes)
        }
        tapThread.name = "Curzor shortcut tap"
        tapThread.qualityOfService = .userInteractive
        tapThread.start()
        self.tapThread = tapThread
        return true
    }

    func stop() {
        lifecycleLock.lock()
        let eventTapMachPort = self.eventTapMachPort
        let tapRunLoop = self.tapRunLoop
        self.eventTapMachPort = nil
        self.tapRunLoop = nil
        self.tapThread = nil
        lifecycleLock.unlock()
        if let eventTapMachPort { CGEvent.tapEnable(tap: eventTapMachPort, enable: false) }
        if let tapRunLoop { CFRunLoopStop(tapRunLoop) }
    }

    // MARK: Tap thread

    /// The system disables a tap it thinks is slow (or on some secure input).
    /// Turn it straight back on, and re-read the modifiers: a release that
    /// happened while it was off would otherwise leave push-to-talk recording.
    fileprivate func reenableAfterSystemDisabledIt() {
        let eventTapMachPort = lifecycleLock.withLock { self.eventTapMachPort }
        if let eventTapMachPort { CGEvent.tapEnable(tap: eventTapMachPort, enable: true) }
        handleModifierFlagsChanged(CGEventSource.flagsState(.combinedSessionState))
    }

    fileprivate func handleModifierFlagsChanged(_ modifierFlags: CGEventFlags) {
        // Exactly Control+Option: adding Command or Shift means some other
        // shortcut is being typed, so it doesn't count as push-to-talk.
        let isControlAndOptionHeld = modifierFlags.contains(.maskControl)
            && modifierFlags.contains(.maskAlternate)
            && !modifierFlags.contains(.maskCommand)
            && !modifierFlags.contains(.maskShift)

        if isControlAndOptionHeld && !isShortcutCurrentlyHeld {
            isShortcutCurrentlyHeld = true
            currentHoldWasUsedForScreenshot = false
            currentHoldWasUsedForOtherShortcut = false
            deliverTransition?(.pressed)
        } else if !isControlAndOptionHeld && isShortcutCurrentlyHeld {
            isShortcutCurrentlyHeld = false
            let releaseTransition: Transition = currentHoldWasUsedForScreenshot
                ? .releasedAfterScreenshotChord
                : (currentHoldWasUsedForOtherShortcut ? .releasedAfterOtherShortcut : .released)
            deliverTransition?(releaseTransition)
            currentHoldWasUsedForScreenshot = false
            currentHoldWasUsedForOtherShortcut = false
        }
    }

    /// Returns true when the key event is the S of Control+Option+S and must be swallowed.
    fileprivate func handleKeyEvent(isKeyDown: Bool, keyCode: Int64, isAutorepeat: Bool) -> Bool {
        if keyCode != Self.screenshotKeyCode {
            // Another key while the chord is held: that chord was some other
            // app's shortcut, not push-to-talk. The key passes through.
            if isKeyDown, isShortcutCurrentlyHeld, !currentHoldWasUsedForScreenshot, !currentHoldWasUsedForOtherShortcut {
                currentHoldWasUsedForOtherShortcut = true
                deliverTransition?(.otherKeyPressedDuringHold)
            }
            return false
        }
        if isKeyDown {
            guard isShortcutCurrentlyHeld else { return false }
            isSwallowingScreenshotKey = true
            if !isAutorepeat, !currentHoldWasUsedForScreenshot {
                currentHoldWasUsedForScreenshot = true
                deliverTransition?(.screenshotChordPressed)
            }
            return true
        }
        guard isSwallowingScreenshotKey else { return false }
        isSwallowingScreenshotKey = false
        return true
    }
}

/// C callback for the event tap. Runs on the tap's own thread.
nonisolated private func shortcutEventTapCallback(
    eventTapProxy: CGEventTapProxy,
    eventType: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo else { return Unmanaged.passUnretained(event) }
    let eventTap = Unmanaged<ShortcutEventTap>.fromOpaque(userInfo).takeUnretainedValue()

    let shouldSwallowEvent: Bool
    switch eventType {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
        eventTap.reenableAfterSystemDisabledIt()
        shouldSwallowEvent = false
    case .flagsChanged:
        eventTap.handleModifierFlagsChanged(event.flags)
        shouldSwallowEvent = false
    case .keyDown, .keyUp:
        shouldSwallowEvent = eventTap.handleKeyEvent(
            isKeyDown: eventType == .keyDown,
            keyCode: event.getIntegerValueField(.keyboardEventKeycode),
            isAutorepeat: event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        )
    default:
        shouldSwallowEvent = false
    }
    // Returning nil from an active tap drops the event before any app sees it.
    return shouldSwallowEvent ? nil : Unmanaged.passUnretained(event)
}
