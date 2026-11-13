//
//  StatusItemController.swift
//  Cognify
//
//  The menu bar icon. Everything lives in the island, the Cognify window and
//  Settings, so the icon only opens a short menu: Open Cognify, Settings…,
//  Quit (the user's choice for Phase 2), and "Show the Welcome Tour Again"
//  (Phase 8: the tour opens by itself only on a first launch).
//

import AppKit

@MainActor
final class StatusItemController: NSObject {
    private let onOpenFullApp: () -> Void
    private let onOpenSettings: () -> Void
    private let onShowWelcomeTour: () -> Void
    private var statusItem: NSStatusItem?

    init(onOpenFullApp: @escaping () -> Void, onOpenSettings: @escaping () -> Void, onShowWelcomeTour: @escaping () -> Void) {
        self.onOpenFullApp = onOpenFullApp
        self.onOpenSettings = onOpenSettings
        self.onShowWelcomeTour = onShowWelcomeTour
        super.init()
        createStatusItem()
    }

    private func createStatusItem() {
        let createdStatusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        // Not Curzor's "cursorarrow.rays": with both apps running, the two
        // menu bar icons must be told apart at a glance.
        createdStatusItem.button?.image = NSImage(systemSymbolName: "graduationcap", accessibilityDescription: "Cognify")

        let statusMenu = NSMenu()
        statusMenu.addItem(menuItem("Open Cognify", action: #selector(openFullApp)))
        statusMenu.addItem(menuItem("Settings…", action: #selector(openSettings), keyEquivalent: ","))
        statusMenu.addItem(menuItem("Show the Welcome Tour Again", action: #selector(showWelcomeTour)))
        statusMenu.addItem(.separator())
        statusMenu.addItem(menuItem("Quit Cognify", action: #selector(quit), keyEquivalent: "q"))
        createdStatusItem.menu = statusMenu
        statusItem = createdStatusItem
    }

    private func menuItem(_ title: String, action: Selector, keyEquivalent: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: keyEquivalent)
        item.target = self
        return item
    }

    @objc private func openFullApp() { onOpenFullApp() }
    @objc private func openSettings() { onOpenSettings() }
    @objc private func showWelcomeTour() { onShowWelcomeTour() }
    @objc private func quit() { NSApp.terminate(nil) }
}
