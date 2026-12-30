//
//  OnboardingWindowController.swift
//  Cognify
//
//  The welcome tour's window. The app delegate shows it on a first launch
//  (instead of Settings) and from the menu bar icon's "Show the Welcome
//  Tour Again" or Settings' "Start Over…". An ordinary window like Settings: while it's open Cognify
//  has a Dock icon and takes focus (AppWindowPresence).
//
//  Closing it with its close button counts as skipping the tour (it won't
//  open by itself again); quitting doesn't, because macOS quits Cognify to
//  apply Screen Recording and the tour should pick up where it was.
//
//  Esc: the footer's Back takes it (SwiftUI's cancel action), except on the
//  talk-key step while the talk key is down, where it's the practice's
//  "cancel this hold". A local key monitor sees it first and keeps it from
//  going back a step; the coordinator's own event tap drops the hold.
//

import AppKit
import SwiftUI

@MainActor
final class OnboardingWindowController: NSObject, NSWindowDelegate {
    private let companionCoordinator: CompanionCoordinator
    private let onShowFullWindow: () -> Void
    private let onOpenSettings: () -> Void
    private var window: NSWindow?
    private var tour: OnboardingTour?
    private var escapeKeyMonitor: Any?
    /// The tour closed the window itself (finished or skipped): already recorded.
    private var isClosingFromTour = false
    private var isApplicationTerminating = false
    /// See FullAppWindowController.isCountedAsOpen.
    private var isCountedAsOpen = false

    init(companionCoordinator: CompanionCoordinator, onShowFullWindow: @escaping () -> Void, onOpenSettings: @escaping () -> Void) {
        self.companionCoordinator = companionCoordinator
        self.onShowFullWindow = onShowFullWindow
        self.onOpenSettings = onOpenSettings
        super.init()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(applicationWillTerminate(_:)),
            name: NSApplication.willTerminateNotification,
            object: nil
        )
    }

    var isShowing: Bool { window?.isVisible == true }

    /// Shows the tour at `step`; if it's already open, brings it to the front where it is.
    func show(startingAt step: OnboardingStep) {
        if window == nil { createWindow(startingAt: step) }
        guard let window else { return }
        if !isCountedAsOpen {
            isCountedAsOpen = true
            AppWindowPresence.windowWillShow()
        } else {
            NSApp.activate()
        }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    /// Settings' "Start over as a new student": the tour from its first step,
    /// as on a first launch. One already open closes first, because it belongs
    /// to the student just erased.
    func restartFromTheBeginning() {
        if let window {
            isClosingFromTour = true
            window.close()
        }
        OnboardingTourRecord().reset()
        show(startingAt: .welcome)
    }

    private func createWindow(startingAt step: OnboardingStep) {
        let createdTour = OnboardingTour(companionCoordinator: companionCoordinator, startingAt: step, record: OnboardingTourRecord())
        createdTour.onShowFullWindow = onShowFullWindow
        createdTour.onOpenSettings = onOpenSettings
        createdTour.onClose = { [weak self] in
            self?.isClosingFromTour = true
            self?.window?.close()
        }

        let hostingController = NSHostingController(rootView: OnboardingView(tour: createdTour))
        // Only the smallest size comes from SwiftUI: the window opens at its
        // own size and stays resizable (the steps scroll when it's short).
        hostingController.sizingOptions = [.minSize]
        let windowSize = OnboardingMetrics.windowSize
        let createdWindow = NSWindow(
            contentRect: NSRect(origin: .zero, size: windowSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        createdWindow.contentViewController = hostingController
        createdWindow.title = "Welcome to Cognify"
        createdWindow.titleVisibility = .hidden
        createdWindow.titlebarAppearsTransparent = true
        createdWindow.appearance = NSAppearance(named: .darkAqua)
        createdWindow.backgroundColor = NSColor(CognifyDesign.Palette.surface1)
        createdWindow.minSize = OnboardingMetrics.minimumWindowSize
        createdWindow.isReleasedWhenClosed = false
        createdWindow.delegate = self
        createdWindow.setContentSize(windowSize)
        createdWindow.center()
        window = createdWindow
        tour = createdTour
        isClosingFromTour = false
        installEscapeKeyMonitor()
        createdTour.start()
    }

    private func installEscapeKeyMonitor() {
        removeEscapeKeyMonitor()
        escapeKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            // kVK_Escape, in this window only (the island and other windows keep theirs).
            guard event.keyCode == 53, let self, let window = self.window, event.window === window, let tour = self.tour else { return event }
            return tour.handleEscapeKey(modifierFlagsRawValue: event.modifierFlags.rawValue) ? nil : event
        }
    }

    private func removeEscapeKeyMonitor() {
        if let escapeKeyMonitor { NSEvent.removeMonitor(escapeKeyMonitor) }
        escapeKeyMonitor = nil
    }

    @objc private func applicationWillTerminate(_ notification: Notification) {
        isApplicationTerminating = true
    }

    func windowWillClose(_ notification: Notification) {
        removeEscapeKeyMonitor()
        if let tour {
            if isClosingFromTour {
                tour.stop()
            } else if isApplicationTerminating {
                // Quitting mid-tour (macOS does, to apply Screen Recording): resume at launch.
                tour.stop()
            } else {
                tour.windowWasClosed()
            }
        }
        // The next show starts a new tour.
        tour = nil
        window = nil
        if isCountedAsOpen {
            isCountedAsOpen = false
            AppWindowPresence.windowDidClose()
        }
    }
}
