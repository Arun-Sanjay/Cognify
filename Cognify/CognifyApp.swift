//
//  CognifyApp.swift
//  Cognify
//
//  Entry point. Cognify is a menu bar app (LSUIElement): no Dock icon until
//  the Cognify window or Settings is open. Everything is created by the app
//  delegate: the central CompanionCoordinator, the island, the cursor
//  overlay, the windows (the Cognify window, Settings, the welcome tour),
//  the floating guide, and the menu bar icon.
//
//  First launch opens the welcome tour (OnboardingWindowController; it
//  resumes at its step if macOS reopened Cognify mid-tour). Once the tour
//  is finished or skipped, a launch with a permission missing opens
//  Settings instead, as before the tour existed.
//

import AppKit
import SwiftUI

@main
struct CognifyApp: App {
    @NSApplicationDelegateAdaptor(CognifyAppDelegate.self) private var cognifyAppDelegate

    var body: some Scene {
        // SwiftUI requires at least one scene; an empty Settings scene adds
        // no window and nothing to the Dock.
        Settings {
            EmptyView()
        }
        // The menu bar shown while a window is open. Settings is our own
        // window, so its menu item is replaced.
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") { cognifyAppDelegate.showSettings() }
                    .keyboardShortcut(",")
            }
            CommandGroup(replacing: .newItem) {
                Button("New Chat") { cognifyAppDelegate.createNewChat() }
                    .keyboardShortcut("n")
            }
        }
    }
}

@MainActor
final class CognifyAppDelegate: NSObject, NSApplicationDelegate {
    private let companionCoordinator = CompanionCoordinator()
    private var statusItemController: StatusItemController?
    private var cursorOverlayController: CursorOverlayController?
    private var companionIslandController: CompanionIslandController?
    private var settingsWindowController: SettingsWindowController?
    private var onboardingWindowController: OnboardingWindowController?
    private var fullAppWindowController: FullAppWindowController?
    private var floatingGuidePanelController: FloatingGuidePanelController?
    private var liveCanvasOverlayController: LiveCanvasOverlayController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        cursorOverlayController = CursorOverlayController(companionCoordinator: companionCoordinator)
        cursorOverlayController?.start()
        settingsWindowController = SettingsWindowController(
            companionCoordinator: companionCoordinator,
            onStartOver: { [weak self] in self?.startOverWithWelcomeTour() }
        )
        onboardingWindowController = OnboardingWindowController(
            companionCoordinator: companionCoordinator,
            onShowFullWindow: { [weak self] in self?.showFullApp() },
            onOpenSettings: { [weak self] in self?.showSettings() }
        )
        fullAppWindowController = FullAppWindowController(
            companionCoordinator: companionCoordinator,
            onOpenSettings: { [weak self] in self?.showSettings() }
        )
        companionIslandController = CompanionIslandController(
            companionCoordinator: companionCoordinator,
            onOpenSettings: { [weak self] in self?.showSettings() },
            onOpenFullApp: { [weak self] islandFrame in self?.showFullApp(growingFrom: islandFrame) }
        )
        companionIslandController?.start()
        floatingGuidePanelController = FloatingGuidePanelController(companionCoordinator: companionCoordinator)
        floatingGuidePanelController?.start()
        let liveCanvasOverlayController = LiveCanvasOverlayController(canvasSession: companionCoordinator.canvasSession)
        liveCanvasOverlayController.start()
        companionCoordinator.liveCanvasWindowNumbers = { [weak liveCanvasOverlayController] in liveCanvasOverlayController?.canvasWindowNumbers ?? [] }
        self.liveCanvasOverlayController = liveCanvasOverlayController
        statusItemController = StatusItemController(
            onOpenFullApp: { [weak self] in self?.showFullApp() },
            onOpenSettings: { [weak self] in self?.showSettings() },
            onShowWelcomeTour: { [weak self] in self?.showWelcomeTour(startingAt: .welcome) }
        )
        companionCoordinator.start()
        // Phase 6 habits: the daily reminder, the widget snapshot, Spotlight,
        // Shortcut phrases and cognify:// links.
        HabitsServices.shared.start(companionCoordinator: companionCoordinator, showFullWindow: { [weak self] in self?.showFullApp() })

        // First launch: the welcome tour. After it (finished or skipped), a
        // permission missing (revoked, or never granted) opens Settings, whose
        // Permissions section shows what still needs granting.
        switch OnboardingTourRecord().launchAction(allPermissionsGranted: companionCoordinator.allPermissionsGranted) {
        case .showTour(let step):
            showWelcomeTour(startingAt: step)
        case .openSettingsForPermissions:
            showSettings()
        case .nothing:
            break
        }
    }

    func showSettings() { settingsWindowController?.show() }
    func showWelcomeTour(startingAt step: OnboardingStep) { onboardingWindowController?.show(startingAt: step) }
    /// The student's data is already erased (Settings). The tour opens before
    /// Settings closes, so the Dock icon never flickers off in between.
    func startOverWithWelcomeTour() {
        onboardingWindowController?.restartFromTheBeginning()
        settingsWindowController?.close()
    }
    func showFullApp(growingFrom sourceFrame: CGRect? = nil) { fullAppWindowController?.show(growingFrom: sourceFrame) }
    func createNewChat() { Task { await companionCoordinator.createNewChat() } }

    /// Clicking the Dock icon with no window open brings the Cognify window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { showFullApp() }
        return true
    }

    /// A cognify:// link that launched Cognify, or arrived while it runs.
    func application(_ application: NSApplication, open urls: [URL]) {
        HabitsServices.shared.open(urls)
    }

    /// A Spotlight result or Handoff activity for one of Cognify's items.
    func application(
        _ application: NSApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([any NSUserActivityRestoring]) -> Void
    ) -> Bool {
        HabitsServices.shared.continueUserActivity(userActivity)
    }

    func applicationWillTerminate(_ notification: Notification) {
        companionCoordinator.stop()
        companionIslandController?.stop()
        cursorOverlayController?.stop()
    }
}
