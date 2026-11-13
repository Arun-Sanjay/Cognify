//
//  LiveCanvasOverlayController.swift
//  Cognify
//
//  Drawing over the live screen (Phase 5): Claude circles a panel or arrows
//  a button right on the user's app, and the user can draw too.
//
//  One transparent panel per display shows its part of the live canvas (the
//  scene is the screen, in global points; CanvasSession sets each display's
//  viewport). The same rules as the pointer overlay:
//  - never steal focus: the panels are non-activating and only become key
//    while the user types text on the canvas;
//  - never block clicks unless the user is drawing: they let every click
//    through until a drawing tool is picked in the small toolbar.
//  Esc stops drawing, then closes the canvas. The panels sit above the
//  user's windows and below Cognify's own (the guide, the island, the
//  pointer), and Cognify's normal captures leave them out, so Claude's fresh
//  screenshots always show the real screen.
//

import AppKit
import Combine
import SwiftUI

/// Takes the keyboard only when asked (text on the canvas), never on a click.
private final class LiveCanvasPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

/// The toolbar's buttons work on the first click, even though its panel is never key.
private final class LiveCanvasToolbarHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

@MainActor
final class LiveCanvasOverlayController {
    private let canvasSession: CanvasSession
    private var canvasPanelsByDisplayID: [CGDirectDisplayID: (panel: NSPanel, controller: CanvasWebViewController)] = [:]
    private var toolbarPanel: NSPanel?
    private var cancellables: Set<AnyCancellable> = []
    private var escapeMonitors: [Any] = []
    private var screenParametersObserver: NSObjectProtocol?

    /// Above the user's windows, below the floating guide (.floating), the island and the pointer.
    static let canvasPanelLevel = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue - 1)

    init(canvasSession: CanvasSession) {
        self.canvasSession = canvasSession
    }

    func start() {
        canvasSession.$activeCanvas
            .map { $0?.isLive == true ? $0?.number : nil }
            .removeDuplicates()
            .sink { [weak self] liveCanvasNumber in
                if liveCanvasNumber != nil { self?.showPanels() } else { self?.hidePanels() }
            }
            .store(in: &cancellables)
        canvasSession.$isDrawingOnLiveCanvas
            .sink { [weak self] isDrawing in self?.updateMouseHandling(isDrawing: isDrawing) }
            .store(in: &cancellables)
        screenParametersObserver = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.canvasSession.isActiveCanvasLive else { return }
                self.hidePanels()
                self.showPanels()
            }
        }
    }

    /// The live canvas's panels, for a screenshot that includes the user's drawing.
    var canvasWindowNumbers: [Int] {
        canvasPanelsByDisplayID.values.map(\.panel.windowNumber)
    }

    private func showPanels() {
        for screen in NSScreen.screens {
            guard let displayID = screen.displayID, canvasPanelsByDisplayID[displayID] == nil else { continue }
            let controller = CanvasWebViewController(isTransparent: true)
            let panel = LiveCanvasPanel(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = false
            panel.ignoresMouseEvents = !canvasSession.isDrawingOnLiveCanvas
            panel.level = Self.canvasPanelLevel
            panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
            panel.becomesKeyOnlyIfNeeded = true
            panel.hidesOnDeactivate = false
            controller.webView.frame = NSRect(origin: .zero, size: screen.frame.size)
            controller.webView.autoresizingMask = [.width, .height]
            panel.contentView = controller.webView
            panel.setFrame(screen.frame, display: false)
            panel.orderFrontRegardless()
            canvasSession.register(controller, as: .live(displayID: displayID))
            canvasPanelsByDisplayID[displayID] = (panel, controller)
        }
        showToolbar()
        installEscapeMonitors()
    }

    private func hidePanels() {
        for (displayID, canvasPanel) in canvasPanelsByDisplayID {
            canvasSession.unregister(.live(displayID: displayID), controller: canvasPanel.controller)
            canvasPanel.panel.orderOut(nil)
            // The last strokes are reported (and saved) before the page goes.
            let controller = canvasPanel.controller
            Task {
                await controller.flushSceneReport()
                controller.tearDown()
            }
        }
        canvasPanelsByDisplayID.removeAll()
        toolbarPanel?.orderOut(nil)
        toolbarPanel = nil
        escapeMonitors.forEach(NSEvent.removeMonitor)
        escapeMonitors.removeAll()
    }

    private func updateMouseHandling(isDrawing: Bool) {
        for canvasPanel in canvasPanelsByDisplayID.values {
            canvasPanel.panel.ignoresMouseEvents = !isDrawing
            if !isDrawing, canvasPanel.panel.isKeyWindow { canvasPanel.panel.resignKey() }
        }
    }

    /// A small bar at the bottom of the display with the mouse: draw, tools, undo, clear, done.
    private func showToolbar() {
        guard toolbarPanel == nil else { return }
        let toolbarView = LiveCanvasToolbar(canvasSession: canvasSession)
        let hostingView = LiveCanvasToolbarHostingView(rootView: toolbarView)
        let toolbarSize = hostingView.fittingSize
        let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main ?? NSScreen.screens[0]
        let toolbarFrame = NSRect(
            x: screen.visibleFrame.midX - toolbarSize.width / 2,
            y: screen.visibleFrame.minY + 28,
            width: toolbarSize.width,
            height: toolbarSize.height
        )
        let panel = NSPanel(contentRect: toolbarFrame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        panel.becomesKeyOnlyIfNeeded = true
        panel.isMovableByWindowBackground = true
        // Like the pointer: never in a screenshot of the screen.
        panel.sharingType = .none
        hostingView.frame = NSRect(origin: .zero, size: toolbarSize)
        panel.contentView = hostingView
        panel.orderFrontRegardless()
        toolbarPanel = panel
    }

    /// Esc stops drawing, then closes the live canvas, but only while the user
    /// is working with it: drawing (the panels take the mouse) or with one of
    /// its panels holding the keyboard. Esc meant for another app or another
    /// Cognify window, or finishing a label being typed, is left alone. The
    /// global monitor can't swallow anything; the local one only swallows
    /// what it handled.
    private func installEscapeMonitors() {
        guard escapeMonitors.isEmpty else { return }
        let handleEscape: (NSEvent) -> Bool = { [weak self] keyEvent in
            guard keyEvent.keyCode == 53, let self else { return false }
            return MainActor.assumeIsolated {
                guard !self.canvasSession.isEditingCanvasText else { return false }
                let liveWindows = self.canvasPanelsByDisplayID.values.map(\.panel) + [self.toolbarPanel].compactMap { $0 }
                let isLiveWindowKey = liveWindows.contains { $0.isKeyWindow }
                guard self.canvasSession.isDrawingOnLiveCanvas || isLiveWindowKey else { return false }
                if self.canvasSession.isDrawingOnLiveCanvas {
                    self.canvasSession.stopDrawingOnLiveCanvas()
                } else {
                    self.canvasSession.closeCanvas()
                }
                return true
            }
        }
        if let globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: { keyEvent in _ = handleEscape(keyEvent) }) {
            escapeMonitors.append(globalMonitor)
        }
        if let localMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown, handler: { [weak self] keyEvent in
            // Only Esc pressed in the live layer's own windows is ours to swallow.
            let isInLiveWindow = MainActor.assumeIsolated {
                guard let self, let eventWindow = keyEvent.window else { return false }
                return self.canvasPanelsByDisplayID.values.contains { $0.panel === eventWindow } || self.toolbarPanel === eventWindow
            }
            guard isInLiveWindow else { return keyEvent }
            return handleEscape(keyEvent) ? nil : keyEvent
        }) {
            escapeMonitors.append(localMonitor)
        }
    }
}

/// The live canvas's toolbar: the canvas palette's pieces (CanvasPaneView.swift)
/// on Liquid Glass, floating over the user's screen. The glass is tinted
/// dark, because it floats over anything (a white document too) and its
/// white icons must stay legible; the island's black glass works the same way.
/// A few points of margin keep the glass's edge inside the toolbar's panel.
private struct LiveCanvasToolbar: View {
    @ObservedObject var canvasSession: CanvasSession

    @Namespace private var glassNamespace

    private static let darkGlass = Glass.regular.tint(CognifyDesign.Palette.notchBlack.opacity(0.55))

    var body: some View {
        GlassEffectContainer(spacing: CanvasToolPalette.glassSpacing) {
            HStack(spacing: CanvasToolPalette.glassSpacing) {
                HStack(spacing: 6) {
                    Image(systemName: "scribble.variable")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(canvasSession.isDrawingOnLiveCanvas ? CognifyDesign.Palette.accent : CognifyDesign.Palette.secondaryText)
                        .padding(.leading, 8)
                    Text(canvasSession.isDrawingOnLiveCanvas ? "Drawing" : "On your screen")
                        .font(CognifyDesign.Typography.islandLabel)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .frame(width: 92, alignment: .leading)
                    HStack(spacing: 0) {
                        ForEach(CanvasToolChoice.all.filter { $0.toolName != "selection" }) { toolChoice in
                            CanvasToolbarButton(
                                systemImageName: toolChoice.systemImageName,
                                helpText: toolChoice.helpText,
                                isSelected: canvasSession.isDrawingOnLiveCanvas && canvasSession.activeTool == toolChoice.toolName,
                                selectionNamespace: glassNamespace
                            ) {
                                // Picking the tool you're already on puts the pen down (clicks go through again).
                                if canvasSession.isDrawingOnLiveCanvas, canvasSession.activeTool == toolChoice.toolName {
                                    canvasSession.stopDrawingOnLiveCanvas()
                                } else {
                                    canvasSession.setTool(toolChoice.toolName)
                                }
                            }
                        }
                    }
                }
                .padding(3)
                .canvasPaletteGlass(id: "tools", namespace: glassNamespace, glass: Self.darkGlass, drawsFlatStandIn: false)

                HStack(spacing: 0) {
                    CanvasToolbarButton(systemImageName: "arrow.uturn.backward", helpText: "Undo") { canvasSession.undo(on: nil) }
                    CanvasToolbarButton(systemImageName: "trash", helpText: "Clear my drawings") { canvasSession.clear(everything: false) }
                }
                .padding(3)
                .canvasPaletteGlass(id: "history", namespace: glassNamespace, glass: Self.darkGlass, drawsFlatStandIn: false)

                Button(action: { canvasSession.closeCanvas() }) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .frame(width: 16, height: 16)
                }
                .buttonStyle(.glass(Self.darkGlass))
                .buttonBorderShape(.circle)
                .glassEffectID("close", in: glassNamespace)
                .help("Done (Esc)")
                .accessibilityLabel("Done drawing on the screen")
                .pointingHandCursorOnHover()
            }
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.82), value: canvasSession.activeTool)
        .animation(.spring(response: 0.3, dampingFraction: 0.82), value: canvasSession.isDrawingOnLiveCanvas)
        .padding(6)
        .preferredColorScheme(.dark)
        // Violet for its controls (a hosting root of its own).
        .tint(CognifyDesign.Palette.accent)
    }
}
