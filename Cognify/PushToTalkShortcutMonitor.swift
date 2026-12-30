//
//  PushToTalkShortcutMonitor.swift
//  Cognify
//
//  System-wide shortcuts, whichever app is in front:
//    fn (🌐), held       push-to-talk: reports press and release (a short
//                        press is a tap; the coordinator decides what a tap
//                        does: stop a reply, or a spoken guide's next steps)
//    fn+S                queue a screenshot for the next message
//
//  Why fn: Curzor, the app Cognify was forked from, keeps Control+Option,
//  and two apps can't share one shortcut, so with fn the two run side by
//  side. Holding fn to talk is also what Wispr Flow does. Settings offers
//  Right Option instead (`PushToTalkKey`), for a keyboard whose fn key the
//  Mac never sees (some third-party keyboards handle fn in their firmware).
//  The screenshot chord is always the talk key plus S. fn+S isn't one of
//  macOS's own fn (🌐) shortcuts (A, Shift-A, C, D, E, F, H, N, Q, Delete,
//  the arrows, the F-keys, Control with the F-keys or for window tiling),
//  and it's not Curzor's Control+Option+S.
//
//  fn has no modifier flag of its own the way Control does: its press and
//  release arrive as flagsChanged events for keyCode 63 (kVK_Function), with
//  the secondary-fn flag set while it's down. That flag isn't only fn's: on
//  a laptop keyboard the arrow keys, the F-keys, Home/End, Page Up/Down and
//  Forward Delete carry it on their own events, pressed with fn or not. So
//  only fn's own flagsChanged events say whether fn is held; the flag on any
//  other event is ignored.
//
//  macOS itself also acts on fn: System Settings → Keyboard → "Press 🌐 key
//  to" (emoji, input source, dictation). `GlobeKeySystemAction` reads that
//  setting so Settings and the island can ask for Do Nothing. Cognify never
//  swallows fn's own events: fn+arrow, fn+Delete and the F-keys keep working.
//
//  Uses a CGEvent tap (flagsChanged, keyDown, keyUp and NX_SYSDEFINED). A tap
//  sees a lone modifier key like fn reliably even while Cognify is in the
//  background, which an NSEvent global monitor does
//  not. It is an active (not listen-only) tap so the S of fn+S can be
//  swallowed instead of reaching the front app; every other event passes
//  through untouched. It needs the Accessibility permission; without it the
//  tap can't be created and `start()` returns false so the UI can ask for
//  the permission.
//
//  The tap runs on its own thread with its own run loop. Every keystroke in
//  every app passes through it, so it must answer at once: it only decides
//  whether to swallow the event and hands the transition to the main thread
//  asynchronously. (It used to do the push-to-talk work itself, on the main
//  run loop: starting the microphone, encoding a screenshot. Every key press
//  on the Mac waited for that, and so did any stall of Cognify's main thread.)
//  Phase 4's stop key also relies on this: it must work while the main
//  thread is busy.
//
//  fn+S starts as a push-to-talk press (fn comes first), so the monitor
//  reports `.screenshotChordPressed` when S arrives and, for that hold,
//  `.releasedAfterScreenshotChord` instead of `.released`; the hold never
//  becomes a voice turn. Any other key pressed during the hold (fn+arrow is
//  Page Up and friends, fn+E opens emoji, fn+F11 shows the desktop), another
//  modifier (fn+Shift+A shows Apps, fn+Control+arrow tiles a window), or a
//  media or brightness key (an NX_SYSDEFINED event, not a keyDown: with the
//  F-keys as standard function keys, fn+F11 is volume down) means the chord
//  belongs to someone else: `.otherKeyPressedDuringHold`, and the hold is
//  dropped. fn pressed while another modifier is already down isn't
//  push-to-talk at all. The coordinator waits a moment after `.pressed`
//  before it does anything, so such a chord usually costs nothing.
//

import AppKit
@preconcurrency import CoreFoundation
import CoreGraphics
import os

@MainActor
final class PushToTalkShortcutMonitor {
    enum ShortcutTransition {
        /// The talk key went down alone. It may still become a chord (fn+arrow).
        case pressed
        case released
        /// S was pressed while the talk key was held.
        case screenshotChordPressed
        /// The talk key released after the hold was used for the screenshot chord.
        case releasedAfterScreenshotChord
        /// T was pressed while the talk key was held: open the quick text box.
        /// Its release is `.releasedAfterScreenshotChord` (a chord's, silent).
        case quickTextChordPressed
        /// Another key went down during the hold: some other app's shortcut.
        case otherKeyPressedDuringHold
        /// The talk key released after `.otherKeyPressedDuringHold`.
        case releasedAfterOtherShortcut
    }

    /// Called on the main thread for every transition.
    var onShortcutTransition: ((ShortcutTransition) -> Void)?

    private let eventTap = ShortcutEventTap()

    var isRunning: Bool { eventTap.isRunning }

    /// The key held to talk. Applies from the next press; a hold already in
    /// progress ends when its own key is let go.
    var pushToTalkKey: PushToTalkKey {
        get { eventTap.pushToTalkKey }
        set { eventTap.pushToTalkKey = newValue }
    }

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

// MARK: - The talk key

/// The key held to talk, chosen in Settings → Shortcuts and saved in
/// UserDefaults by the coordinator. Read on the tap's thread, so nonisolated.
nonisolated enum PushToTalkKey: String, CaseIterable, Identifiable, Sendable {
    /// fn (🌐 Globe), the default.
    case function = "fn"
    /// For keyboards whose fn key the Mac never sees.
    case rightOption

    var id: String { rawValue }

    /// The choice in Settings.
    var settingsChoiceLabel: String {
        switch self {
        case .function: "Hold fn (🌐)"
        case .rightOption: "Hold Right Option"
        }
    }

    /// The key's name in a sentence: "Hold fn to talk", "then hold Right Option again".
    var nameInText: String {
        switch self {
        case .function: "fn"
        case .rightOption: "Right Option"
        }
    }

    /// The key on a keycap in Settings' list of shortcuts ("fn S", "right ⌥ S").
    var keycapLabel: String {
        switch self {
        case .function: "fn"
        case .rightOption: "right ⌥"
        }
    }

    /// The virtual key code its flagsChanged events carry.
    var keyCode: Int64 {
        switch self {
        case .function: 63 // kVK_Function
        case .rightOption: 61 // kVK_RightOption
        }
    }

    /// Device-dependent bits in CGEventFlags' low word (IOLLEvent.h): which
    /// Option key is down. The plain Option flag doesn't say left or right.
    private static let leftOptionDeviceFlag: UInt64 = 0x20 // NX_DEVICELALTKEYMASK
    private static let rightOptionDeviceFlag: UInt64 = 0x40 // NX_DEVICERALTKEYMASK

    /// After one of this key's own flagsChanged events: is it down now?
    /// (A synthetic Option event without the device bits doesn't count as
    /// Right Option, so another app's posted keys never start a hold.)
    func isDown(afterItsOwnFlagsChangedEvent modifierFlags: CGEventFlags) -> Bool {
        switch self {
        case .function: modifierFlags.contains(.maskSecondaryFn)
        case .rightOption: modifierFlags.rawValue & Self.rightOptionDeviceFlag != 0
        }
    }

    /// Another modifier is down too, so the key is part of someone else's
    /// shortcut. Caps Lock doesn't count. Neither does the secondary-fn flag
    /// for Right Option: an arrow key held on a laptop keyboard sets it.
    func isAnotherModifierHeld(in modifierFlags: CGEventFlags) -> Bool {
        let alwaysOtherModifiers: CGEventFlags = [.maskControl, .maskCommand, .maskShift]
        if !modifierFlags.intersection(alwaysOtherModifiers).isEmpty { return true }
        switch self {
        case .function:
            return modifierFlags.contains(.maskAlternate)
        case .rightOption:
            return modifierFlags.rawValue & Self.leftOptionDeviceFlag != 0
        }
    }

    /// Read after the tap was off for a moment: is the key surely up? Only a
    /// sure answer ends a hold, because the session's flags can't tell fn
    /// from an arrow key; both the flag and the key's own state must say up.
    func isSurelyReleased(sessionModifierFlags: CGEventFlags) -> Bool {
        let isKeyDownInSession = CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(keyCode))
        switch self {
        case .function:
            return !sessionModifierFlags.contains(.maskSecondaryFn) && !isKeyDownInSession
        case .rightOption:
            return !sessionModifierFlags.contains(.maskAlternate) || !isKeyDownInSession
        }
    }
}

// MARK: - macOS's own use of fn

/// What macOS itself does with the fn (🌐) key: System Settings → Keyboard →
/// "Press 🌐 key to". Anything but Do Nothing happens on top of push-to-talk
/// (a tap for the next steps would also open the emoji picker, say), so while
/// fn is the talk key, Settings and the island ask for Do Nothing. Only ever
/// read: it's the user's system setting, and Cognify never writes it.
nonisolated enum GlobeKeySystemAction: Equatable, Sendable {
    case doNothing
    case changeInputSource
    case showEmojiAndSymbols
    case startDictation
    /// A value this version doesn't know (a later macOS).
    case unrecognized(Int)

    private static let preferencesDomain = "com.apple.HIToolbox" as CFString
    private static let preferenceKey = "AppleFnUsageType" as CFString

    /// com.apple.HIToolbox's AppleFnUsageType: 0 Do Nothing, 1 Change Input
    /// Source, 2 Show Emoji & Symbols, 3 Start Dictation (the values
    /// nix-darwin's hitoolbox module writes). The key is missing until the
    /// setting is first changed (as on the user's Mac, macOS 27.2), which
    /// means macOS's default, Show Emoji & Symbols.
    static func readFromSystemSettings() -> GlobeKeySystemAction {
        // Picks up a change made in System Settings since the last read. It
        // writes nothing: Cognify never sets a value in this domain.
        CFPreferencesAppSynchronize(preferencesDomain)
        guard let storedValue = CFPreferencesCopyAppValue(preferenceKey, preferencesDomain) as? NSNumber else {
            return .showEmojiAndSymbols
        }
        switch storedValue.intValue {
        case 0: return .doNothing
        case 1: return .changeInputSource
        case 2: return .showEmojiAndSymbols
        case 3: return .startDictation
        case let otherValue: return .unrecognized(otherValue)
        }
    }

    /// The choice as System Settings names it.
    var systemSettingsName: String {
        switch self {
        case .doNothing: "Do Nothing"
        case .changeInputSource: "Change Input Source"
        case .showEmojiAndSymbols: "Show Emoji & Symbols"
        case .startDictation: "Start Dictation"
        case .unrecognized: "something other than Do Nothing"
        }
    }

    /// What pressing fn does besides talking to Cognify: "Pressing fn also opens Emoji & Symbols."
    var effectOfPressingFn: String {
        switch self {
        case .doNothing: "does nothing else"
        case .changeInputSource: "switches the input source"
        case .showEmojiAndSymbols: "opens Emoji & Symbols"
        case .startDictation: "starts macOS dictation (pressed twice)"
        case .unrecognized: "does something in macOS"
        }
    }
}

// MARK: - The event tap

/// The CGEvent tap and its state. Everything here except `start`/`stop`
/// and `pushToTalkKey` runs on the tap's own thread; `start`/`stop` run on
/// the main thread and only touch the mach port and the run loop, guarded by
/// `lifecycleLock`.
nonisolated final class ShortcutEventTap: @unchecked Sendable {
    typealias Transition = PushToTalkShortcutMonitor.ShortcutTransition

    /// kVK_ANSI_S: the physical S key on ANSI/ISO layouts.
    private static let screenshotKeyCode: Int64 = 1
    /// kVK_ANSI_T: the quick text box's chord (T isn't one of macOS's fn shortcuts).
    private static let quickTextKeyCode: Int64 = 17
    /// kVK_CapsLock: its flagsChanged events never make a hold someone else's shortcut.
    private static let capsLockKeyCode: Int64 = 57

    /// NX_SYSDEFINED (IOLLEvent.h): media and brightness keys arrive as this
    /// event type, which CGEventType has no case for.
    fileprivate static let systemDefinedEventTypeRawValue: UInt32 = 14
    /// NX_SUBTYPE_AUX_CONTROL_BUTTONS: a special key went down or up. Its
    /// data1 holds the key type (bits 16–31) and its state (bits 8–15).
    private static let auxControlButtonsSubtype: Int16 = 8
    /// NX_KEYDOWN in an aux control button's state.
    private static let auxControlKeyDownState = 0x0A
    /// NX_KEYTYPE_* (ev_keymap.h) of the keys pressed on purpose with fn:
    /// sound up/down 0/1, brightness up/down 2/3, mute 7, contrast up/down
    /// 11/12, launch panel 13, eject 14, video mirror 15, play 16, next 17,
    /// previous 18, fast 19, rewind 20, keyboard backlight up/down/toggle
    /// 21–23. Listed rather than "any key type", so nothing the system might
    /// send for fn itself can end every hold; Caps Lock (4) and Num Lock (10)
    /// come this way too and, as with Caps Lock's flagsChanged, never count.
    private static let auxControlKeyTypesThatAreOtherShortcuts: Set<Int> = [0, 1, 2, 3, 7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]

    private let lifecycleLock = OSAllocatedUnfairLock()
    private var eventTapMachPort: CFMachPort?
    private var tapRunLoop: CFRunLoop?
    private var tapThread: Thread?
    private var deliverTransition: (@Sendable (Transition) -> Void)?
    /// Set on the main thread (Settings), read on the tap thread at each press.
    private let selectedPushToTalkKey = OSAllocatedUnfairLock(initialState: PushToTalkKey.function)

    // Tap-thread state.
    /// The key that started the current hold; nil when nothing is held. Kept
    /// for the hold, so a change of talk key mid-hold still lets this key's
    /// release end it.
    private var keyOfCurrentHold: PushToTalkKey?
    private var currentHoldWasUsedForScreenshot = false
    private var currentHoldWasUsedForOtherShortcut = false
    /// True between the swallowed S key-down and its key-up, so the key-up is swallowed too.
    private var isSwallowingScreenshotKey = false

    var isRunning: Bool { lifecycleLock.withLock { eventTapMachPort != nil } }

    var pushToTalkKey: PushToTalkKey {
        get { selectedPushToTalkKey.withLock { $0 } }
        set { selectedPushToTalkKey.withLock { $0 = newValue } }
    }

    @discardableResult
    func start(deliverTransition: @escaping @Sendable (Transition) -> Void) -> Bool {
        lifecycleLock.lock()
        defer { lifecycleLock.unlock() }
        guard eventTapMachPort == nil else { return true }
        self.deliverTransition = deliverTransition

        let eventsOfInterestMask = CGEventMask(1 << CGEventType.flagsChanged.rawValue)
            | CGEventMask(1 << CGEventType.keyDown.rawValue)
            | CGEventMask(1 << CGEventType.keyUp.rawValue)
            | CGEventMask(1 << Self.systemDefinedEventTypeRawValue)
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
        tapThread.name = "Cognify shortcut tap"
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
    /// Turn it straight back on, and check the held key: a release that
    /// happened while it was off would otherwise leave push-to-talk recording.
    /// A press while it was off isn't picked up (the next one is).
    fileprivate func reenableAfterSystemDisabledIt() {
        let eventTapMachPort = lifecycleLock.withLock { self.eventTapMachPort }
        if let eventTapMachPort { CGEvent.tapEnable(tap: eventTapMachPort, enable: true) }
        if let keyOfCurrentHold,
           keyOfCurrentHold.isSurelyReleased(sessionModifierFlags: CGEventSource.flagsState(.combinedSessionState)) {
            endCurrentHold()
        }
    }

    /// A modifier key (fn, Option, Shift…) went down or up: `keyCode` is that key.
    fileprivate func handleModifierKeyChanged(keyCode: Int64, modifierFlags: CGEventFlags) {
        if let keyOfCurrentHold {
            if keyCode == keyOfCurrentHold.keyCode {
                // The held key's own event means it was let go: a key can't
                // go down twice. Its flag is checked anyway, so a stray second
                // "down" doesn't end a clean hold early. A hold that already
                // met another key ends regardless: an arrow key held at that
                // moment can leave the secondary-fn flag set on fn's release.
                if !keyOfCurrentHold.isDown(afterItsOwnFlagsChangedEvent: modifierFlags) || currentHoldWasUsedForOtherShortcut {
                    endCurrentHold()
                }
            } else if keyCode != Self.capsLockKeyCode {
                // Another modifier during the hold (fn+Shift+A shows Apps,
                // fn+Control+arrow tiles a window): someone else's shortcut.
                noteOtherKeyDuringHold()
            }
            return
        }
        let selectedKey = pushToTalkKey
        guard keyCode == selectedKey.keyCode,
              selectedKey.isDown(afterItsOwnFlagsChangedEvent: modifierFlags),
              !selectedKey.isAnotherModifierHeld(in: modifierFlags) else { return }
        keyOfCurrentHold = selectedKey
        currentHoldWasUsedForScreenshot = false
        currentHoldWasUsedForOtherShortcut = false
        deliverTransition?(.pressed)
    }

    private func endCurrentHold() {
        keyOfCurrentHold = nil
        let releaseTransition: Transition = currentHoldWasUsedForScreenshot
            ? .releasedAfterScreenshotChord
            : (currentHoldWasUsedForOtherShortcut ? .releasedAfterOtherShortcut : .released)
        deliverTransition?(releaseTransition)
        currentHoldWasUsedForScreenshot = false
        currentHoldWasUsedForOtherShortcut = false
    }

    /// A hold is in progress: only then is an NX_SYSDEFINED event worth decoding.
    fileprivate var isHoldInProgress: Bool { keyOfCurrentHold != nil }

    /// An NX_SYSDEFINED event during the hold. Media and brightness keys come
    /// this way, not as keyDown: with "Use F1, F2, etc. keys as standard
    /// function keys" on, fn+F11 is volume down. One of them pressed during
    /// the hold is that key's chord, not push-to-talk. The event always passes through.
    fileprivate func handleSystemDefinedEvent(subtype: Int16, data1: Int) {
        // Subtype 7 (aux mouse buttons) and the rest aren't keys.
        guard subtype == Self.auxControlButtonsSubtype else { return }
        let auxControlKeyType = (data1 & 0xFFFF_0000) >> 16
        let auxControlKeyState = (data1 & 0xFF00) >> 8
        guard auxControlKeyState == Self.auxControlKeyDownState,
              Self.auxControlKeyTypesThatAreOtherShortcuts.contains(auxControlKeyType) else { return }
        noteOtherKeyDuringHold()
    }

    /// The hold met another key: from now on it's that shortcut's, not push-to-talk.
    private func noteOtherKeyDuringHold() {
        guard keyOfCurrentHold != nil, !currentHoldWasUsedForScreenshot, !currentHoldWasUsedForOtherShortcut else { return }
        currentHoldWasUsedForOtherShortcut = true
        deliverTransition?(.otherKeyPressedDuringHold)
    }

    /// Returns true when the key event is the S of the screenshot chord and must be swallowed.
    fileprivate func handleKeyEvent(isKeyDown: Bool, keyCode: Int64, isAutorepeat: Bool) -> Bool {
        if keyCode != Self.screenshotKeyCode && keyCode != Self.quickTextKeyCode {
            // Another key while the talk key is held: that chord was some
            // other app's shortcut (or fn+arrow, Page Up), not push-to-talk.
            // The key passes through.
            if isKeyDown { noteOtherKeyDuringHold() }
            return false
        }
        if isKeyDown {
            guard keyOfCurrentHold != nil else { return false }
            isSwallowingScreenshotKey = true
            if !isAutorepeat, !currentHoldWasUsedForScreenshot {
                currentHoldWasUsedForScreenshot = true
                deliverTransition?(keyCode == Self.quickTextKeyCode ? .quickTextChordPressed : .screenshotChordPressed)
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
        eventTap.handleModifierKeyChanged(
            keyCode: event.getIntegerValueField(.keyboardEventKeycode),
            modifierFlags: event.flags
        )
        shouldSwallowEvent = false
    case .keyDown, .keyUp:
        shouldSwallowEvent = eventTap.handleKeyEvent(
            isKeyDown: eventType == .keyDown,
            keyCode: event.getIntegerValueField(.keyboardEventKeycode),
            isAutorepeat: event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        )
    default:
        // A media or brightness key (NX_SYSDEFINED). Every mouse click comes
        // this way too, so it's only decoded during a hold.
        if eventType.rawValue == ShortcutEventTap.systemDefinedEventTypeRawValue,
           eventTap.isHoldInProgress,
           let systemDefinedEvent = NSEvent(cgEvent: event) {
            eventTap.handleSystemDefinedEvent(subtype: systemDefinedEvent.subtype.rawValue, data1: systemDefinedEvent.data1)
        }
        shouldSwallowEvent = false
    }
    // Returning nil from an active tap drops the event before any app sees it.
    return shouldSwallowEvent ? nil : Unmanaged.passUnretained(event)
}
