//
//  StatusItemController.swift
//  Curzor
//
//  The menu bar icon. Everything lives in the island, the Curzor window and
//  Settings, so the icon only opens a short menu: Open Curzor, Settings…,
//  Quit (the user's choice for Phase 2).
//

import AppKit

@MainActor
final class StatusItemController: NSObject {
    private let onOpenFullApp: () -> Void
    private let onOpenSettings: () -> Void
    private var statusItem: NSStatusItem?

    init(onOpenFullApp: @escaping () -> Void, onOpenSettings: @escaping () -> Void) {
        self.onOpenFullApp = onOpenFullApp
        self.onOpenSettings = onOpenSettings
        super.init()
        createStatusItem()
    }

    private func createStatusItem() {
        let createdStatusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        createdStatusItem.button?.image = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: "Curzor")

        let statusMenu = NSMenu()
        statusMenu.addItem(menuItem("Open Curzor", action: #selector(openFullApp)))
        statusMenu.addItem(menuItem("Settings…", action: #selector(openSettings), keyEquivalent: ","))
        statusMenu.addItem(.separator())
        statusMenu.addItem(menuItem("Quit Curzor", action: #selector(quit), keyEquivalent: "q"))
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
    @objc private func quit() { NSApp.terminate(nil) }
}
