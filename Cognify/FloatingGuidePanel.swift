//
//  FloatingGuidePanel.swift
//  Cognify
//
//  The Quick Step Guide floating over the app the user is working in, so the
//  steps stay in view while they follow them.
//
//  Window behavior (like the island):
//  - A borderless non-activating panel at .floating level: above normal
//    windows, on every Space and beside full-screen apps.
//  - Never takes focus: ticking, scrolling and dragging leave the user's app
//    frontmost and typing where it was (becomesKeyOnlyIfNeeded; only a text
//    field would make it key, and step 4 adds the only one).
//  - Opened by the guide's pop-out button or by dragging the guide's header
//    out of the island; then it follows the mouse until the button is
//    released (the island has closed by then, so the panel tracks the mouse
//    itself).
//  - Moved by dragging its header (it follows the mouse, as when dragged
//    out; SwiftUI's gestures keep a native window drag from starting); the position is remembered (top-left corner of
//    the card) and restored next time, if it's still on a screen.
//  - Pinned to its chat: switching chats, closing the guide, or the dock
//    button hides it (CompanionCoordinator.isGuideFloating).
//
//  Cognify's windows are left out of screenshots, so Claude never sees it.
//

import AppKit
import Combine
import SwiftUI

@MainActor
final class FloatingGuidePanelController {
    private let companionCoordinator: CompanionCoordinator
    private var guidePanel: FloatingGuidePanel?
    private var cancellables: Set<AnyCancellable> = []
    private var mouseFollowTimer: Timer?
    private var panelMoveObserver: NSObjectProtocol?
    /// The card's size as SwiftUI laid it out (the panel adds the shadow margin).
    private var cardSize = CGSize(width: FloatingGuidePanelController.cardWidth, height: 200)

    static let cardWidth: CGFloat = 320
    /// Room around the card for its shadow; the panel is the card plus this on every side.
    static let shadowMargin: CGFloat = 26
    private static let cardTopLeftDefaultsKey = "floatingGuideCardTopLeft"
    /// Where the mouse holds the card while it's being dragged out: on the header, a little in from the left.
    private static let dragOutGrabOffset = CGSize(width: 80, height: 16)
    /// Where the mouse holds the card while it follows the mouse (from the card's top-left).
    private var grabOffset = FloatingGuidePanelController.dragOutGrabOffset

    init(companionCoordinator: CompanionCoordinator) {
        self.companionCoordinator = companionCoordinator
    }

    func start() {
        companionCoordinator.$isGuideFloating
            .removeDuplicates()
            .sink { [weak self] isGuideFloating in
                if isGuideFloating { self?.show() } else { self?.hide() }
            }
            .store(in: &cancellables)
    }

    // MARK: Showing

    private func show() {
        let panel = guidePanel ?? createPanel()
        let mouseLocation = NSEvent.mouseLocation
        if companionCoordinator.floatingGuideFollowsMouse {
            grabOffset = Self.dragOutGrabOffset
            placeCard(topLeft: CGPoint(x: mouseLocation.x - grabOffset.width, y: mouseLocation.y + grabOffset.height))
            startFollowingMouse()
        } else {
            placeCard(topLeft: savedCardTopLeft() ?? defaultCardTopLeft(near: mouseLocation))
        }
        panel.alphaValue = 0
        panel.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { animationContext in
            animationContext.duration = 0.18
            panel.animator().alphaValue = 1
        }
    }

    private func hide() {
        stopFollowingMouse(savesPosition: true)
        guidePanel?.orderOut(nil)
    }

    private func createPanel() -> FloatingGuidePanel {
        let rootView = FloatingGuideRootView(
            companionCoordinator: companionCoordinator,
            onCardSizeChange: { [weak self] newCardSize in self?.cardSizeDidChange(newCardSize) },
            onHeaderDragBegan: { [weak self] in self?.headerDragBegan() }
        )
        let hostingView = FloatingGuideHostingView(rootView: rootView)
        let createdPanel = FloatingGuidePanel(
            contentRect: NSRect(origin: .zero, size: panelSize(forCardSize: cardSize)),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        createdPanel.isFloatingPanel = true
        createdPanel.level = .floating
        createdPanel.becomesKeyOnlyIfNeeded = true
        createdPanel.hidesOnDeactivate = false
        createdPanel.isOpaque = false
        createdPanel.backgroundColor = .clear
        createdPanel.hasShadow = false // drawn by SwiftUI around the card
        createdPanel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        createdPanel.isReleasedWhenClosed = false
        createdPanel.contentView = hostingView
        guidePanel = createdPanel

        // Remember where it was left (also saved when a mouse follow ends).
        panelMoveObserver = NotificationCenter.default.addObserver(
            forName: NSWindow.didMoveNotification,
            object: createdPanel,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.mouseFollowTimer == nil else { return }
                self.saveCardTopLeft()
            }
        }
        return createdPanel
    }

    // MARK: Geometry

    private func panelSize(forCardSize cardSize: CGSize) -> CGSize {
        CGSize(width: cardSize.width + 2 * Self.shadowMargin, height: cardSize.height + 2 * Self.shadowMargin)
    }

    private var currentCardTopLeft: CGPoint? {
        guard let panelFrame = guidePanel?.frame else { return nil }
        return CGPoint(x: panelFrame.minX + Self.shadowMargin, y: panelFrame.maxY - Self.shadowMargin)
    }

    /// Positions the panel so the card's top-left corner is at `topLeft` (AppKit global coordinates).
    private func placeCard(topLeft: CGPoint) {
        guard let guidePanel else { return }
        let size = panelSize(forCardSize: cardSize)
        guidePanel.setFrame(
            NSRect(x: topLeft.x - Self.shadowMargin, y: topLeft.y + Self.shadowMargin - size.height, width: size.width, height: size.height),
            display: true
        )
    }

    /// Steps added, ticked or edited change the card's height; it grows and shrinks downward from its top.
    private func cardSizeDidChange(_ newCardSize: CGSize) {
        guard newCardSize != cardSize, newCardSize.height > 0 else { return }
        let topLeft = currentCardTopLeft
        cardSize = newCardSize
        if let topLeft { placeCard(topLeft: topLeft) }
    }

    /// First time: top right of the screen the mouse is on, under the menu bar.
    private func defaultCardTopLeft(near mouseLocation: CGPoint) -> CGPoint {
        let screen = NSScreen.screens.first { $0.frame.contains(mouseLocation) } ?? NSScreen.main ?? NSScreen.screens[0]
        let visibleFrame = screen.visibleFrame
        return CGPoint(x: visibleFrame.maxX - Self.cardWidth - 16, y: visibleFrame.maxY - 12)
    }

    private func savedCardTopLeft() -> CGPoint? {
        guard let savedCoordinates = UserDefaults.standard.array(forKey: Self.cardTopLeftDefaultsKey) as? [Double],
              savedCoordinates.count == 2 else { return nil }
        let savedTopLeft = CGPoint(x: savedCoordinates[0], y: savedCoordinates[1])
        // Only if the header is still on a screen (displays come and go).
        let headerRect = CGRect(x: savedTopLeft.x, y: savedTopLeft.y - 32, width: Self.cardWidth, height: 32)
        return NSScreen.screens.contains { $0.visibleFrame.intersects(headerRect) } ? savedTopLeft : nil
    }

    private func saveCardTopLeft() {
        guard let currentCardTopLeft else { return }
        UserDefaults.standard.set([Double(currentCardTopLeft.x), Double(currentCardTopLeft.y)], forKey: Self.cardTopLeftDefaultsKey)
    }

    // MARK: Following the mouse (dragged out of the island, or moved by its header)

    /// The header was dragged: the card keeps the spot under the mouse and follows it until release.
    private func headerDragBegan() {
        guard let currentCardTopLeft else { return }
        let mouseLocation = NSEvent.mouseLocation
        grabOffset = CGSize(width: mouseLocation.x - currentCardTopLeft.x, height: currentCardTopLeft.y - mouseLocation.y)
        startFollowingMouse()
    }

    private func startFollowingMouse() {
        stopFollowingMouse(savesPosition: false)
        let createdTimer = Timer(timeInterval: 1.0 / 120.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.followMouse() }
        }
        RunLoop.main.add(createdTimer, forMode: .common)
        mouseFollowTimer = createdTimer
    }

    private func followMouse() {
        let isMouseButtonDown = NSEvent.pressedMouseButtons & 1 != 0
        guard isMouseButtonDown else {
            stopFollowingMouse(savesPosition: true)
            return
        }
        let mouseLocation = NSEvent.mouseLocation
        placeCard(topLeft: CGPoint(x: mouseLocation.x - grabOffset.width, y: mouseLocation.y + grabOffset.height))
    }

    private func stopFollowingMouse(savesPosition: Bool) {
        guard let mouseFollowTimer else { return }
        mouseFollowTimer.invalidate()
        self.mouseFollowTimer = nil
        if savesPosition { saveCardTopLeft() }
    }
}

private final class FloatingGuidePanel: NSPanel {
    /// Only for the ask field; becomesKeyOnlyIfNeeded keeps clicks on buttons from taking focus.
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    /// Cognify isn't active, so its menu bar's Edit commands aren't in play:
    /// route the editing shortcuts to the ask field directly (as the island does).
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let editingAction: Selector? = switch (modifiers, event.charactersIgnoringModifiers?.lowercased()) {
        case (.command, "x"): #selector(NSText.cut(_:))
        case (.command, "c"): #selector(NSText.copy(_:))
        case (.command, "v"): #selector(NSText.paste(_:))
        case (.command, "a"): #selector(NSText.selectAll(_:))
        case (.command, "z"): Selector(("undo:"))
        case ([.command, .shift], "z"): Selector(("redo:"))
        default: nil
        }
        if let editingAction, NSApp.sendAction(editingAction, to: nil, from: self) { return true }
        return super.performKeyEquivalent(with: event)
    }
}

/// Buttons work on the first click even though the panel is never key.
private final class FloatingGuideHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// The card on a solid ink surface with a hairline, centered in the panel's
/// shadow margin. Solid, not glass: it's a reading surface that floats over
/// any app, light or dark, so its steps must read over anything ("ink and
/// living light": Liquid Glass only for controls, never reading cards).
private struct FloatingGuideRootView: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    let onCardSizeChange: (CGSize) -> Void
    let onHeaderDragBegan: () -> Void

    var body: some View {
        ZStack(alignment: .topLeading) {
            // Only while it floats: docked, the hidden panel would otherwise
            // keep a live copy of the card (and of any ask field in it).
            if companionCoordinator.isGuideFloating, let guide = companionCoordinator.activeChatGuide {
                QuickStepGuideCard(companionCoordinator: companionCoordinator, guide: guide, style: .floating, onHeaderDragBegan: onHeaderDragBegan)
                    .padding(.vertical, 4)
                    .frame(width: FloatingGuidePanelController.cardWidth)
                    .floatingGuideCardSurface()
                    .background(GeometryReader { cardGeometry in
                        Color.clear
                            .onAppear { onCardSizeChange(cardGeometry.size) }
                            .onChange(of: cardGeometry.size) { _, newSize in onCardSizeChange(newSize) }
                    })
            }
        }
        .padding(FloatingGuidePanelController.shadowMargin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .environment(\.colorScheme, .dark)
        // Violet for its controls and focus rings (a hosting root of its own).
        .tint(CognifyDesign.Palette.accent)
    }
}

extension View {
    /// The floating guide's card: surface-1 ink, a 1 px strong hairline (it
    /// floats over other apps, so its edge is a step brighter than a card's
    /// in the window), 20 pt continuous corners and a soft shadow. Shared
    /// with the snapshots, so they show the panel as it is.
    func floatingGuideCardSurface() -> some View {
        modifier(FloatingGuideCardSurface())
    }
}

private struct FloatingGuideCardSurface: ViewModifier {
    /// "1 px", so 0.5 pt on a Retina display.
    @Environment(\.displayScale) private var displayScale

    func body(content: Content) -> some View {
        let cardShape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        content
            .background(cardShape.fill(CognifyDesign.Palette.surface1))
            .clipShape(cardShape)
            .overlay(cardShape.strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1 / max(displayScale, 1)))
            .shadow(color: .black.opacity(0.5), radius: 18, y: 10)
    }
}
