//
//  QuickTextPanel.swift
//  Cognify
//
//  The quick text box: fn+T (or Right Option+T) opens a small floating field
//  over whatever app is in front, like push-to-talk but typed. Return sends
//  it to the active chat through `sendTypedMessage` (so text-voice applies),
//  Esc or clicking elsewhere closes it. The panel is non-activating: it takes
//  the keyboard without bringing Cognify's windows forward.
//

import AppKit
import SwiftUI

@MainActor
final class QuickTextPanelController {
    static let shared = QuickTextPanelController()

    private var panel: QuickTextPanel?
    private var resignKeyObserver: NSObjectProtocol?

    private static let panelSize = NSSize(width: 520, height: 52)

    func toggle(companionCoordinator: CompanionCoordinator) {
        if let panel, panel.isVisible { close(); return }
        show(companionCoordinator: companionCoordinator)
    }

    private func show(companionCoordinator: CompanionCoordinator) {
        let panel = QuickTextPanel(
            contentRect: NSRect(origin: .zero, size: Self.panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.level = .statusBar
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        panel.contentView = NSHostingView(rootView: QuickTextBox(
            onSend: { [weak self, weak companionCoordinator] text in
                companionCoordinator?.sendTypedMessage(text)
                self?.close()
            },
            onCancel: { [weak self] in self?.close() }
        ))

        // On the display the mouse is on, a third of the way down.
        let mouseLocation = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { $0.frame.contains(mouseLocation) } ?? NSScreen.main
        if let visibleFrame = screen?.visibleFrame {
            panel.setFrameOrigin(NSPoint(
                x: visibleFrame.midX - Self.panelSize.width / 2,
                y: visibleFrame.maxY - visibleFrame.height / 3
            ))
        }
        panel.makeKeyAndOrderFront(nil)
        self.panel = panel
        resignKeyObserver = NotificationCenter.default.addObserver(
            forName: NSWindow.didResignKeyNotification, object: panel, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.close() }
        }
    }

    func close() {
        if let resignKeyObserver { NotificationCenter.default.removeObserver(resignKeyObserver) }
        resignKeyObserver = nil
        panel?.orderOut(nil)
        panel = nil
    }
}

/// A borderless panel that may take the keyboard (borderless windows refuse it by default).
private final class QuickTextPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

private struct QuickTextBox: View {
    let onSend: (String) -> Void
    let onCancel: () -> Void

    @State private var text = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "text.bubble.fill")
                .foregroundStyle(CognifyDesign.Palette.accent)
            TextField("Message Cognify…", text: $text)
                .textFieldStyle(.plain)
                .font(.system(size: 16))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .focused($isFocused)
                .onSubmit(send)
                .onExitCommand(perform: onCancel)
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color(hex: 0x141419)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(.white.opacity(0.14), lineWidth: 1))
        .onAppear { isFocused = true }
        .accessibilityLabel("Quick message to Cognify")
    }

    private func send() {
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedText.isEmpty else { onCancel(); return }
        onSend(trimmedText)
    }
}
