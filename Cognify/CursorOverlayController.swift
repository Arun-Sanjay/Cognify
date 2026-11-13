//
//  CursorOverlayController.swift
//  Cognify
//
//  One transparent, click-through, full-screen panel per display, hosting
//  the companion that rides next to the mouse cursor. Panels never take
//  focus or mouse events, join every Space (including full-screen apps),
//  and are rebuilt whenever displays are added, removed or rearranged.
//
//  The companion itself is drawn by CursorCompanionView; by default it only
//  appears during a voice turn or while pointing, so the panels are
//  invisible the rest of the time (unless it's set to stay visible).
//

import AppKit
import SwiftUI

/// A borderless panel that never becomes key or main, so it can't steal focus.
private final class ClickThroughOverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class CursorOverlayController {
    private let companionCoordinator: CompanionCoordinator
    private var overlayPanels: [NSPanel] = []
    private var screenParametersObserver: NSObjectProtocol?
    private var typingMonitors: [Any] = []

    init(companionCoordinator: CompanionCoordinator) {
        self.companionCoordinator = companionCoordinator
    }

    func start() {
        rebuildOverlayPanelsForCurrentScreens()
        installTypingMonitors()
        screenParametersObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in self?.rebuildOverlayPanelsForCurrentScreens() }
        }
    }

    func stop() {
        if let screenParametersObserver {
            NotificationCenter.default.removeObserver(screenParametersObserver)
        }
        screenParametersObserver = nil
        overlayPanels.forEach { $0.orderOut(nil) }
        overlayPanels.removeAll()
        typingMonitors.forEach(NSEvent.removeMonitor)
        typingMonitors.removeAll()
    }

    /// macOS hides the mouse cursor while you type and shows it again when the
    /// mouse moves; the always-visible companion does the same. Keys with
    /// Command or Control are shortcuts, not typing, so they don't hide it.
    /// (Global key monitoring uses the Accessibility permission Cognify already has.)
    private func installTypingMonitors() {
        let handleKeyDown: (NSEvent) -> Void = { [weak self] keyEvent in
            let modifiers = keyEvent.modifierFlags.intersection(.deviceIndependentFlagsMask)
            guard modifiers.isDisjoint(with: [.command, .control]) else { return }
            MainActor.assumeIsolated { self?.companionCoordinator.setCompanionHiddenWhileTyping(true) }
        }
        let handleMouseActivity: (NSEvent) -> Void = { [weak self] _ in
            MainActor.assumeIsolated { self?.companionCoordinator.setCompanionHiddenWhileTyping(false) }
        }
        let mouseActivityEvents: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .leftMouseDown, .rightMouseDown]
        typingMonitors = [
            NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: handleKeyDown),
            NSEvent.addGlobalMonitorForEvents(matching: mouseActivityEvents, handler: handleMouseActivity),
            NSEvent.addLocalMonitorForEvents(matching: .keyDown) { keyEvent in handleKeyDown(keyEvent); return keyEvent },
            NSEvent.addLocalMonitorForEvents(matching: mouseActivityEvents) { mouseEvent in handleMouseActivity(mouseEvent); return mouseEvent },
        ].compactMap { $0 }
    }

    private func rebuildOverlayPanelsForCurrentScreens() {
        overlayPanels.forEach { $0.orderOut(nil) }
        overlayPanels = NSScreen.screens.map(makeOverlayPanel(coveringScreen:))
    }

    private func makeOverlayPanel(coveringScreen screen: NSScreen) -> NSPanel {
        let overlayPanel = ClickThroughOverlayPanel(
            contentRect: screen.frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        overlayPanel.isOpaque = false
        overlayPanel.backgroundColor = .clear
        overlayPanel.hasShadow = false
        overlayPanel.ignoresMouseEvents = true
        // Above the island (which sits at .statusBar), so the pointer is never hidden.
        overlayPanel.level = .popUpMenu
        overlayPanel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        // Keep the companion out of screen recordings and screenshots of the screen.
        overlayPanel.sharingType = .none

        let companionView = CursorCompanionView(
            companionCoordinator: companionCoordinator,
            screenFrameInGlobalCoordinates: screen.frame
        )
        let hostingView = NSHostingView(rootView: companionView)
        hostingView.frame = NSRect(origin: .zero, size: screen.frame.size)
        overlayPanel.contentView = hostingView

        overlayPanel.setFrame(screen.frame, display: false)
        overlayPanel.orderFrontRegardless()
        return overlayPanel
    }
}
