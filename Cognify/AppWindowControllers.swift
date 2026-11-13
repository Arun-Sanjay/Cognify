//
//  AppWindowControllers.swift
//  Cognify
//
//  The two ordinary windows: the full Cognify window and Settings.
//
//  Cognify is a menu bar app (LSUIElement, activation policy .accessory). While
//  either window is open it becomes a regular app, with a Dock icon and a
//  menu bar, so it can be Cmd+Tabbed to like any window; when the last one
//  closes it goes back to .accessory. Unlike the island, these windows do
//  take focus: the user opened them on purpose.
//
//  The full window shows one destination at a time (FullWindowNavigation:
//  Today, Learn, Map, Practice, a subject's page, or the conversation). Two
//  things follow from where it is and whether it's on screen:
//  - Claude's drawings show in the window while it's on screen at all
//    (it then brings the conversation up for them), else in the island.
//  - Replies count as read only while the conversation itself is on
//    screen, not while the window shows Today or a subject's page.
//

import AppKit
import Combine
import SwiftUI

/// Switches the activation policy as Cognify's windows open and close.
@MainActor
enum AppWindowPresence {
    private static var openWindowCount = 0

    static func windowWillShow() {
        openWindowCount += 1
        if NSApp.activationPolicy() != .regular {
            NSApp.setActivationPolicy(.regular)
            // An LSUIElement app that becomes .regular at runtime can get a
            // blank Dock tile (seen on macOS 26); setting the image fixes it.
            if let appIcon = NSImage(named: "AppIcon") ?? NSImage(named: NSImage.applicationIconName) {
                NSApp.applicationIconImage = appIcon
            }
        }
        NSApp.activate()
    }

    static func windowDidClose() {
        openWindowCount = max(0, openWindowCount - 1)
        if openWindowCount == 0 { NSApp.setActivationPolicy(.accessory) }
    }
}

// MARK: - Full App Window

@MainActor
final class FullAppWindowController: NSObject, NSWindowDelegate {
    private let companionCoordinator: CompanionCoordinator
    private let onOpenSettings: () -> Void
    /// Where the window is (its sidebar's selection), remembered between launches.
    let fullWindowNavigation = FullWindowNavigation()
    private var window: NSWindow?
    /// Whether this window currently counts as on screen (where Claude's drawings show).
    private var isCountedAsVisible = false
    /// Whether it currently counts as showing the conversation (for read state).
    private var isCountedAsShowingConversation = false
    private var destinationCancellable: AnyCancellable?
    /// Counted as open in AppWindowPresence, from show until close. Not
    /// `isVisible`: a minimized window isn't visible, and showing it again
    /// counted it twice, so the Dock icon stayed after it closed.
    private var isCountedAsOpen = false

    init(companionCoordinator: CompanionCoordinator, onOpenSettings: @escaping () -> Void) {
        self.companionCoordinator = companionCoordinator
        self.onOpenSettings = onOpenSettings
        super.init()
        // `$destination` publishes before the change lands, so the new value
        // is read from the publisher, not from the model.
        destinationCancellable = fullWindowNavigation.$destination
            .map { $0 == .conversation }
            .removeDuplicates()
            .sink { [weak self] isShowingConversation in
                self?.updateVisibility(isShowingConversation: isShowingConversation)
            }
    }

    /// - Parameter sourceFrame: where the window grows out of (the expanded
    ///   island's frame on screen), or nil to just appear.
    func show(growingFrom sourceFrame: CGRect? = nil) {
        if window == nil { createWindow() }
        guard let window else { return }
        // Growing out of the expanded island: it was showing its chat, so the window does too.
        if sourceFrame != nil { fullWindowNavigation.showConversation() }
        if window.isMiniaturized {
            NSApp.activate()
            window.deminiaturize(nil)
            updateVisibility()
            return
        }
        let wasVisible = window.isVisible
        if !isCountedAsOpen {
            isCountedAsOpen = true
            AppWindowPresence.windowWillShow()
        } else {
            NSApp.activate()
        }

        if !wasVisible, let sourceFrame, sourceFrame.width > 0 {
            // The morph: start exactly over the island (which is folding back
            // into the notch), then spring out to the window's own frame.
            let targetFrame = window.frame
            window.setFrame(sourceFrame, display: false)
            window.alphaValue = 0
            window.makeKeyAndOrderFront(nil)
            NSAnimationContext.runAnimationGroup { animationContext in
                animationContext.duration = CognifyDesign.Motion.fullAppMorphDuration
                // Fast start, long soft landing: close to the island's open spring.
                animationContext.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
                animationContext.allowsImplicitAnimation = true
                window.animator().setFrame(targetFrame, display: true)
                window.animator().alphaValue = 1
            }
        } else {
            window.alphaValue = 1
            window.makeKeyAndOrderFront(nil)
        }
        updateVisibility()
    }

    private func createWindow() {
        let hostingController = NSHostingController(
            rootView: FullAppView(companionCoordinator: companionCoordinator, navigation: fullWindowNavigation, onOpenSettings: onOpenSettings)
        )
        // Lets the SwiftUI toolbar and title reach this AppKit window.
        hostingController.sceneBridgingOptions = [.toolbars, .title]

        let createdWindow = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1040, height: 700),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        createdWindow.contentViewController = hostingController
        createdWindow.title = "Cognify"
        createdWindow.titlebarAppearsTransparent = true
        createdWindow.toolbarStyle = .unified
        createdWindow.appearance = NSAppearance(named: .darkAqua)
        createdWindow.backgroundColor = NSColor(CognifyDesign.Palette.contentBlack)
        createdWindow.minSize = NSSize(width: 760, height: 520)
        createdWindow.isReleasedWhenClosed = false
        createdWindow.delegate = self
        createdWindow.setContentSize(NSSize(width: 1040, height: 700))
        createdWindow.center()
        createdWindow.setFrameAutosaveName("CognifyMainWindow")
        window = createdWindow
    }

    /// The window is on screen when it's not closed, minimized or fully
    /// covered; the conversation is on screen when the window is and shows it.
    /// - Parameter isShowingConversation: the destination's, when it's changing (else read from the model).
    private func updateVisibility(isShowingConversation: Bool? = nil) {
        let isVisible = window.map { $0.isVisible && $0.occlusionState.contains(.visible) && !$0.isMiniaturized } ?? false
        if isVisible != isCountedAsVisible {
            isCountedAsVisible = isVisible
            // Claude's drawings show here while the window is on screen, else in the island.
            companionCoordinator.fullWindowVisibilityDidChange(isVisible: isVisible)
        }
        let isConversationOnScreen = isVisible && (isShowingConversation ?? fullWindowNavigation.isShowingConversation)
        if isConversationOnScreen != isCountedAsShowingConversation {
            isCountedAsShowingConversation = isConversationOnScreen
            if isConversationOnScreen {
                companionCoordinator.conversationViewDidAppear()
            } else {
                companionCoordinator.conversationViewDidDisappear()
            }
        }
    }

    func windowDidChangeOcclusionState(_ notification: Notification) { updateVisibility() }
    func windowDidMiniaturize(_ notification: Notification) { updateVisibility() }
    func windowDidDeminiaturize(_ notification: Notification) { updateVisibility() }

    func windowWillClose(_ notification: Notification) {
        if isCountedAsShowingConversation {
            isCountedAsShowingConversation = false
            companionCoordinator.conversationViewDidDisappear()
        }
        if isCountedAsVisible {
            isCountedAsVisible = false
            companionCoordinator.fullWindowVisibilityDidChange(isVisible: false)
        }
        if isCountedAsOpen {
            isCountedAsOpen = false
            AppWindowPresence.windowDidClose()
        }
    }
}

// MARK: - Settings Window

@MainActor
final class SettingsWindowController: NSObject, NSWindowDelegate {
    private let companionCoordinator: CompanionCoordinator
    private var window: NSWindow?
    /// See FullAppWindowController.isCountedAsOpen.
    private var isCountedAsOpen = false

    init(companionCoordinator: CompanionCoordinator) {
        self.companionCoordinator = companionCoordinator
    }

    func show() {
        if window == nil { createWindow() }
        guard let window else { return }
        companionCoordinator.refreshMicrophones()
        companionCoordinator.refreshPermissions()
        if !isCountedAsOpen {
            isCountedAsOpen = true
            AppWindowPresence.windowWillShow()
        } else {
            NSApp.activate()
        }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    private func createWindow() {
        let hostingController = NSHostingController(rootView: SettingsView(companionCoordinator: companionCoordinator))
        let createdWindow = NSWindow(contentViewController: hostingController)
        createdWindow.styleMask = [.titled, .closable]
        createdWindow.title = "Cognify Settings"
        createdWindow.appearance = NSAppearance(named: .darkAqua)
        createdWindow.isReleasedWhenClosed = false
        createdWindow.delegate = self
        createdWindow.center()
        window = createdWindow
    }

    func windowWillClose(_ notification: Notification) {
        guard isCountedAsOpen else { return }
        isCountedAsOpen = false
        AppWindowPresence.windowDidClose()
    }
}
