//
//  CompanionIslandController.swift
//  Cognify
//
//  The Dynamic Island: one borderless, non-activating panel hanging from the
//  notch of the display the cursor is on. Four presentations share it:
//
//    mini      notch-sized; the active chat and live voice state in the wings
//              (and, for a moment after a voice turn, a problem or a check:
//              `status`, see IslandStatus in CompanionIslandView.swift)
//    compact   header, chat list, footer (hover the notch to open)
//    expanded  sidebar + conversation, still hanging from the notch
//    guideReveal  a new Quick Step Guide, opened by itself: just the steps,
//              a countdown bar and Keep. The bar waits while Cognify is
//              talking and while the mouse is on the island, then runs
//              down; at the end the island folds back up. Keep (or dragging
//              the guide out) floats it instead.
//
//  Window behavior:
//  - Level .statusBar, above the menu bar (the cursor overlay sits above it).
//  - Never activates Cognify. The panel only becomes key when its text field
//    is clicked (becomesKeyOnlyIfNeeded), so hovering, scrolling and clicking
//    rows never take focus from the app the user is typing in.
//  - The panel is always the size of the largest presentation; the visible
//    island is drawn inside it. Mouse events pass through everywhere outside
//    the island's current outline (ignoresMouseEvents is updated as the
//    mouse moves), so the empty part never blocks the apps underneath.
//  - Hover, measured from HeyClicky's recording: touching the notch opens
//    compact almost at once (~50 ms); leaving closes it ~70 ms later. A click
//    on the mini island pins it open until a click elsewhere or Esc.
//  - Tutor sessions (Cognify Phase 5): a new practice card in the tutor's
//    reply opens the island expanded on the chat, pinned, when the full
//    window isn't on screen (as a new board does), so a session carried on
//    by voice away from the window still shows its problem. The window, when
//    on screen, shows it in the session instead; a card put back when a chat
//    opens or the app relaunches opens nothing.
//

import AppKit
import Combine
import Observation
import SwiftUI

enum IslandPresentation: Equatable {
    case mini
    case compact
    case expanded
    case guideReveal
}

/// The reveal's countdown, 0...1, in its own object so the bar redraws
/// 30 times a second without redrawing the island.
@MainActor
final class GuideRevealCountdown: ObservableObject {
    @Published fileprivate(set) var progress: Double = 0
}

/// Where the island hangs on one display.
struct IslandScreenGeometry: Equatable {
    var hasNotch: Bool
    /// Width of the camera housing (or the fallback on displays without one).
    var notchWidth: CGFloat
    /// Height of the menu bar band the island's header merges into.
    var menuBarHeight: CGFloat

    /// Plain values, for offscreen snapshots of the island (no screen needed).
    init(hasNotch: Bool, notchWidth: CGFloat, menuBarHeight: CGFloat) {
        self.hasNotch = hasNotch
        self.notchWidth = notchWidth
        self.menuBarHeight = menuBarHeight
    }

    init(screen: NSScreen) {
        let notchHeight = screen.safeAreaInsets.top
        hasNotch = notchHeight > 0
        if hasNotch,
           let leftOfNotch = screen.auxiliaryTopLeftArea,
           let rightOfNotch = screen.auxiliaryTopRightArea {
            notchWidth = screen.frame.width - leftOfNotch.width - rightOfNotch.width
            menuBarHeight = notchHeight
        } else {
            notchWidth = CognifyDesign.Metrics.fallbackNotchWidth
            let measuredMenuBarHeight = screen.frame.maxY - screen.visibleFrame.maxY
            menuBarHeight = measuredMenuBarHeight > 10 ? measuredMenuBarHeight : CognifyDesign.Metrics.fallbackMenuBarHeight
        }
    }
}

enum ExpandedIslandPane {
    case chat
    case canvas
}

@MainActor
final class CompanionIslandModel: ObservableObject {
    @Published fileprivate(set) var presentation: IslandPresentation = .mini
    @Published fileprivate(set) var geometry: IslandScreenGeometry
    /// The row that was just clicked, highlighted for a moment before the island changes.
    @Published fileprivate(set) var flashingRowSessionID: String?

    /// Set by the expanded island: while a text field is focused or the
    /// composer holds a draft, leaving the island with the mouse doesn't close it.
    var isTextInputActive = false
    /// The tutor card's maths field has the keyboard: Esc is the field's, not the island's.
    var isMathAnswerFieldFocused = false
    /// The expanded composer's draft; kept when the island closes.
    @Published var expandedDraft = ""
    /// What the expanded island's right side shows: the conversation, or the open canvas.
    @Published var expandedPane: ExpandedIslandPane = .chat
    var hasUnsentDraft: Bool { !expandedDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    fileprivate weak var controller: CompanionIslandController?
    let companionCoordinator: CompanionCoordinator
    let guideRevealCountdown = GuideRevealCountdown()

    init(companionCoordinator: CompanionCoordinator, geometry: IslandScreenGeometry) {
        self.companionCoordinator = companionCoordinator
        self.geometry = geometry
    }

    /// What the island says about Cognify right now (Cognify Phase 1): the
    /// voice turn first, then the moment after one (a problem, or done).
    var status: IslandStatus {
        IslandStatus(activityState: companionCoordinator.activityState, flash: companionCoordinator.islandStatusFlash)
    }

    /// At rest with a guide in progress: the wings show the current step and how far along it is.
    var showsGuideInMiniWings: Bool {
        status == .rest && companionCoordinator.activeChatGuide?.currentStep != nil
    }

    /// A problem's few words need about as much room as a guide step.
    static let miniProblemWingWidth = CognifyDesign.Metrics.miniIslandGuideWingWidth

    var miniWingWidth: CGFloat {
        switch status {
        case .listening, .thinking, .speaking, .done: CognifyDesign.Metrics.miniIslandActiveWingWidth
        case .problem: Self.miniProblemWingWidth
        case .rest: showsGuideInMiniWings ? CognifyDesign.Metrics.miniIslandGuideWingWidth : 0
        }
    }

    /// Idle mini on a notch display is exactly the notch: pure black on black,
    /// invisible. On other displays idle mini isn't drawn at all (a fake notch
    /// looks wrong there); hovering the top center still opens the list.
    var isIslandDrawn: Bool {
        presentation != .mini || miniWingWidth > 0 || geometry.hasNotch
    }

    /// Notch displays: the island hangs from the very top. Others: a floating
    /// pill just below the menu bar.
    var topOffset: CGFloat {
        geometry.hasNotch ? 0 : geometry.menuBarHeight + CognifyDesign.Metrics.floatingPillTopGap
    }

    /// Height of the band beside the notch (or the pill's header row).
    var headerHeight: CGFloat { IslandLayout.headerHeight(for: geometry) }

    /// The island's outline size for the current presentation (the shape includes the top flares).
    var islandSize: CGSize {
        let flareWidth = IslandLayout.flareWidth(for: geometry)
        switch presentation {
        case .mini:
            return IslandLayout.miniIslandSize(geometry: geometry, wingWidth: miniWingWidth)
        case .compact:
            return IslandLayout.compactIslandSize(
                geometry: geometry,
                visibleRowCount: compactVisibleRowCount,
                guideCardBlockHeight: compactGuideCardBlockHeight
            )
        case .expanded:
            return CGSize(
                width: CognifyDesign.Metrics.expandedIslandSize.width + flareWidth,
                height: CognifyDesign.Metrics.expandedIslandSize.height
            )
        case .guideReveal:
            let stepCount = companionCoordinator.activeChatGuide?.steps.count ?? 0
            return CGSize(
                width: CognifyDesign.Metrics.compactIslandWidth + flareWidth,
                height: headerHeight
                    + QuickStepGuideCard.compactHeight(stepCount: stepCount, maximumVisibleSteps: QuickStepGuideCard.revealMaximumVisibleSteps)
                    + Self.guideRevealFooterHeight
            )
        }
    }

    /// The countdown bar and Keep, under the revealed steps.
    static let guideRevealFooterHeight: CGFloat = 44

    /// Chat rows visible in compact: fewer under a guide card.
    var compactVisibleRowCount: Int {
        let maximumRowCount = companionCoordinator.activeChatGuide == nil
            ? CognifyDesign.Metrics.compactIslandMaximumVisibleRows
            : CognifyDesign.Metrics.compactIslandVisibleRowsWithGuide
        return max(1, min(companionCoordinator.chatSummaries.count, maximumRowCount))
    }

    /// The guide card on top of the chats in compact, with its gap below; 0 without a guide.
    var compactGuideCardBlockHeight: CGFloat {
        guard let guide = companionCoordinator.activeChatGuide else { return 0 }
        return QuickStepGuideCard.compactHeight(stepCount: guide.steps.count) + Self.compactGuideCardBottomGap
    }

    static let compactGuideCardBottomGap: CGFloat = 4

    var islandShape: IslandShape { IslandLayout.islandShape(for: presentation, geometry: geometry) }

    /// The open island's header, left of the camera, for content this wide.
    func headerLeadingMaximumWidth(contentWidth: CGFloat) -> CGFloat? {
        IslandLayout.headerLeadingMaximumWidth(
            contentWidth: contentWidth,
            geometry: geometry,
            horizontalPadding: IslandHeaderRow<EmptyView, EmptyView>.horizontalPadding
        )
    }

    // Actions the views call.
    func openCompactPinned() { controller?.open(.compact, pinned: true) }
    func selectChatFromList(_ sessionID: String) { controller?.selectChatFromList(sessionID) }
    func expandActiveChat() { controller?.open(.expanded, pinned: false) }
    func collapse() { controller?.close() }
    /// The guide leaves the island for its floating panel; the island closes.
    func floatGuide(byDragging: Bool) {
        companionCoordinator.floatGuide(followingMouse: byDragging)
        controller?.close()
    }
    /// The reveal's Keep: the guide stays on screen, floating (where it was last left).
    func keepRevealedGuide() { floatGuide(byDragging: false) }
    func openSettings() { controller?.onOpenSettings() }
    /// Pops out to the window, which grows out of where the island was.
    func openFullApp() {
        guard let controller else { return }
        let islandFrame = controller.islandFrameOnScreen
        controller.close()
        controller.onOpenFullApp(islandFrame)
    }
}

/// The island's sizes and outline from plain values. The model uses them, and
/// so do the offscreen snapshots (tools/ui-snapshots), so both draw exactly
/// the same island.
enum IslandLayout {
    /// Height of the band beside the notch (or the pill's header row).
    static func headerHeight(for geometry: IslandScreenGeometry) -> CGFloat {
        geometry.hasNotch ? geometry.menuBarHeight : CognifyDesign.Metrics.floatingPillHeaderHeight
    }

    /// Both top flares together (none on a floating pill).
    static func flareWidth(for geometry: IslandScreenGeometry) -> CGFloat {
        geometry.hasNotch ? 2 * CognifyDesign.Metrics.islandTopFlareRadius : 0
    }

    static func miniIslandSize(geometry: IslandScreenGeometry, wingWidth: CGFloat) -> CGSize {
        let middleWidth = geometry.hasNotch ? geometry.notchWidth : 24
        return CGSize(width: middleWidth + 2 * wingWidth + flareWidth(for: geometry), height: headerHeight(for: geometry))
    }

    static func compactIslandSize(geometry: IslandScreenGeometry, visibleRowCount: Int, guideCardBlockHeight: CGFloat) -> CGSize {
        let listHeight = CGFloat(visibleRowCount) * CognifyDesign.Metrics.islandRowHeight + 8
        return CGSize(
            width: CognifyDesign.Metrics.compactIslandWidth + flareWidth(for: geometry),
            height: headerHeight(for: geometry) + guideCardBlockHeight + listHeight + CognifyDesign.Metrics.compactFooterHeight
        )
    }

    /// How wide the open island's header may be left of the camera, for
    /// content `contentWidth` wide centred on the notch (nil without a notch:
    /// the whole row is free). A few points short of the housing, so nothing touches it.
    static func headerLeadingMaximumWidth(contentWidth: CGFloat, geometry: IslandScreenGeometry, horizontalPadding: CGFloat) -> CGFloat? {
        guard geometry.hasNotch else { return nil }
        let clearanceFromCamera: CGFloat = 4
        return max(0, (contentWidth - geometry.notchWidth) / 2 - horizontalPadding - clearanceFromCamera)
    }

    static func bottomCornerRadius(for presentation: IslandPresentation, geometry: IslandScreenGeometry) -> CGFloat {
        switch presentation {
        case .mini: geometry.hasNotch ? CognifyDesign.Metrics.miniIslandBottomCornerRadius : headerHeight(for: geometry) / 2
        case .compact, .guideReveal: CognifyDesign.Metrics.compactIslandBottomCornerRadius
        case .expanded: CognifyDesign.Metrics.expandedIslandBottomCornerRadius
        }
    }

    static func islandShape(for presentation: IslandPresentation, geometry: IslandScreenGeometry) -> IslandShape {
        let bottomCornerRadius = bottomCornerRadius(for: presentation, geometry: geometry)
        return IslandShape(
            topFlareRadius: geometry.hasNotch ? CognifyDesign.Metrics.islandTopFlareRadius : 0,
            topCornerRadius: geometry.hasNotch ? 0 : bottomCornerRadius,
            bottomCornerRadius: bottomCornerRadius
        )
    }
}

/// Lets clicks reach SwiftUI controls even though the panel isn't key.
private final class FirstMouseHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class IslandPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    /// The island takes typing without activating Cognify, so the app's menu
    /// bar (where Cut/Copy/Paste normally live) isn't in play. Route the
    /// standard editing shortcuts to the focused text field directly.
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

@MainActor
final class CompanionIslandController {
    let islandModel: CompanionIslandModel
    fileprivate let onOpenSettings: () -> Void
    /// Called with the island's frame on screen, for the morph into the window.
    fileprivate let onOpenFullApp: (CGRect) -> Void

    private let companionCoordinator: CompanionCoordinator
    private var islandPanel: IslandPanel?
    private var currentScreen: NSScreen?
    private var mouseTrackingTimer: Timer?
    private var hoverOpenStartedAt: Date?
    private var hoverLeaveStartedAt: Date?
    private var isPinnedOpen = false
    private var clickOutsideMonitor: Any?
    private var escapeKeyMonitor: Any?
    /// A click on the compact island's header pins it (hover alone opens it
    /// within 50 ms, before a click can land on the mini island).
    private var headerClickMonitor: Any?
    private var screenChangeObserver: NSObjectProtocol?
    private var coordinatorCancellables: Set<AnyCancellable> = []
    private var guideRevealTimer: Timer?
    private var guideRevealElapsedSeconds: TimeInterval = 0
    /// The tutor's card the island last opened for (each new card opens it once).
    private var revealedTutorCardItemID: String?

    /// How long the revealed guide stays once Cognify has finished talking (the mouse on it pauses it).
    private static let guideRevealSeconds: TimeInterval = 8
    private static let guideRevealTickSeconds: TimeInterval = 1.0 / 30.0

    /// Room around the largest island for its shadow.
    private static let shadowMargin: CGFloat = 40

    /// Curzor, the app Cognify was forked from, hangs its own island from the
    /// same notch and opens it on the same hover. Both would open in one
    /// frame, and the one in front would take every click. So while Curzor
    /// runs, hovering the notch opens only Curzor's island, and Cognify's bare
    /// notch lets clicks through to it. Cognify's island still opens by itself
    /// (a new guide, a canvas, the guide's Open) and from its wings; the menu
    /// bar icon and the talk key work as always.
    private static let curzorBundleIdentifier = "com.arunsanjay.curzor"
    /// How long an answer to "is Curzor running?" is kept. NSWorkspace posts
    /// no launch or quit notification for a menu bar (LSUIElement) app like
    /// Curzor, so it's asked again, only while the mouse is at the notch.
    private static let curzorRunningAnswerSeconds: TimeInterval = 1
    private var curzorRunningAnsweredAt: Date?
    private var lastAnswerIsCurzorRunning = false

    init(
        companionCoordinator: CompanionCoordinator,
        onOpenSettings: @escaping () -> Void,
        onOpenFullApp: @escaping (CGRect) -> Void
    ) {
        self.companionCoordinator = companionCoordinator
        self.onOpenSettings = onOpenSettings
        self.onOpenFullApp = onOpenFullApp
        let initialScreen = NSScreen.main ?? NSScreen.screens[0]
        islandModel = CompanionIslandModel(companionCoordinator: companionCoordinator, geometry: IslandScreenGeometry(screen: initialScreen))
        islandModel.controller = self
        currentScreen = initialScreen
        // Learn draws the tutor chat's conversation, which is the coordinator's;
        // the window gives Learn only the learning state (LearnSessionView.swift).
        LearnCoordinatorDirectory.register(companionCoordinator)
    }

    func start() {
        createPanel()
        placePanel(on: currentScreen ?? NSScreen.screens[0])
        islandPanel?.orderFrontRegardless()

        // 40 Hz polling is simpler and more reliable than mouse-moved monitors:
        // global monitors miss events over our own panel, local ones miss them
        // over other apps, and neither fires while the cursor is still.
        let createdTimer = Timer(timeInterval: 1.0 / 40.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.trackMouse() }
        }
        RunLoop.main.add(createdTimer, forMode: .common)
        mouseTrackingTimer = createdTimer

        screenChangeObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                let screen = self.screen(containing: NSEvent.mouseLocation) ?? NSScreen.main ?? NSScreen.screens[0]
                self.placePanel(on: screen)
            }
        }

        // The mini island widens while voice is active, and while it shows a
        // problem or the check after a reply; keep its hit area in step.
        companionCoordinator.$activityState
            .removeDuplicates()
            .sink { [weak self] _ in
                withAnimation(CognifyDesign.Motion.wingResize) { self?.islandModel.objectWillChange.send() }
            }
            .store(in: &coordinatorCancellables)
        companionCoordinator.$islandStatusFlash
            .removeDuplicates()
            .sink { [weak self] _ in
                withAnimation(CognifyDesign.Motion.wingResize) { self?.islandModel.objectWillChange.send() }
            }
            .store(in: &coordinatorCancellables)
        // A guide appearing, finishing or closing grows or shrinks the wings (and compact).
        companionCoordinator.$activeChatGuide
            .map { guide in [guide?.currentStep != nil ? 1 : 0, guide?.steps.count ?? -1] }
            .removeDuplicates()
            .sink { [weak self] _ in
                withAnimation(CognifyDesign.Motion.wingResize) { self?.islandModel.objectWillChange.send() }
            }
            .store(in: &coordinatorCancellables)
        // A long answer's Open in the floating guide: the chat, in the expanded island.
        companionCoordinator.openChatRequests
            .sink { [weak self] in
                self?.islandModel.expandedPane = .chat
                self?.open(.expanded, pinned: true)
            }
            .store(in: &coordinatorCancellables)
        // Claude started drawing and the full window isn't on screen: the
        // island opens on the canvas, pinned (it's watched while Claude talks).
        companionCoordinator.canvasRevealInIslandRequests
            .sink { [weak self] in
                guard let self else { return }
                self.islandModel.expandedPane = .canvas
                if self.islandModel.presentation != .expanded { self.open(.expanded, pinned: true) }
            }
            .store(in: &coordinatorCancellables)
        // The canvas closed: back to the chat.
        companionCoordinator.canvasSession.$activeCanvas
            .map { $0 == nil || $0?.isLive == true }
            .removeDuplicates()
            .sink { [weak self] hasNoPaneCanvas in
                if hasNoPaneCanvas { self?.islandModel.expandedPane = .chat }
            }
            .store(in: &coordinatorCancellables)
        // A new guide from Claude: open and show it.
        companionCoordinator.guideRevealRequests
            .sink { [weak self] in self?.revealGuide() }
            .store(in: &coordinatorCancellables)
        observeTutorCards()
    }

    // MARK: - Tutor Cards

    /// LearningController is @Observable, not Combine: watch its card with
    /// observation tracking, again after every change.
    private func observeTutorCards() {
        let learning = companionCoordinator.learning
        withObservationTracking {
            _ = learning.tutorCard?.itemId
        } onChange: { [weak self] in
            // Called just before the change lands: look once it has.
            Task { @MainActor in
                self?.tutorCardDidChange()
                self?.observeTutorCards()
            }
        }
    }

    private func tutorCardDidChange() {
        guard let itemID = companionCoordinator.learning.tutorCard?.itemId, itemID != revealedTutorCardItemID else { return }
        revealedTutorCardItemID = itemID
        // Only a card the tutor sets now, in its reply (the voice reaching it):
        // not one put back when the chat opens or the app relaunches.
        let isTutorTalking = companionCoordinator.isReplyInProgress || companionCoordinator.activityState != .idle
        guard isTutorTalking else { return }
        // On screen, the window shows the card in the session.
        guard !companionCoordinator.isFullWindowVisible, islandModel.presentation != .guideReveal else { return }
        islandModel.expandedPane = .chat
        if islandModel.presentation != .expanded { open(.expanded, pinned: true) }
    }

    func stop() {
        mouseTrackingTimer?.invalidate()
        mouseTrackingTimer = nil
        removeDismissMonitors()
        if let screenChangeObserver { NotificationCenter.default.removeObserver(screenChangeObserver) }
        islandPanel?.orderOut(nil)
    }

    // MARK: - Panel

    private func createPanel() {
        let rootView = CompanionIslandRootView(islandModel: islandModel, companionCoordinator: companionCoordinator)
        let hostingView = FirstMouseHostingView(rootView: rootView)
        let createdPanel = IslandPanel(
            contentRect: NSRect(origin: .zero, size: panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        createdPanel.isFloatingPanel = true
        createdPanel.level = .statusBar
        createdPanel.becomesKeyOnlyIfNeeded = true
        createdPanel.hidesOnDeactivate = false
        createdPanel.isOpaque = false
        createdPanel.backgroundColor = .clear
        createdPanel.hasShadow = false // drawn by SwiftUI around the island shape
        createdPanel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        createdPanel.ignoresMouseEvents = true
        createdPanel.contentView = hostingView
        islandPanel = createdPanel
    }

    private var panelSize: CGSize {
        CGSize(
            width: CognifyDesign.Metrics.expandedIslandSize.width + 2 * CognifyDesign.Metrics.islandTopFlareRadius + 2 * Self.shadowMargin,
            // Plus room for the floating pill's gap below the menu bar on displays without a notch.
            height: CognifyDesign.Metrics.expandedIslandSize.height + Self.shadowMargin + 50
        )
    }

    /// Hangs the panel from the top center of `screen` (where the notch is).
    private func placePanel(on screen: NSScreen) {
        currentScreen = screen
        let newGeometry = IslandScreenGeometry(screen: screen)
        if islandModel.geometry != newGeometry { islandModel.geometry = newGeometry }
        let screenFrame = screen.frame
        islandPanel?.setFrame(
            NSRect(
                x: screenFrame.midX - panelSize.width / 2,
                y: screenFrame.maxY - panelSize.height,
                width: panelSize.width,
                height: panelSize.height
            ),
            display: true
        )
    }

    /// The visible island's outline in screen coordinates.
    fileprivate var islandFrameOnScreen: CGRect {
        guard let screenFrame = currentScreen?.frame else { return .zero }
        let islandSize = islandModel.islandSize
        let islandTop = screenFrame.maxY - islandModel.topOffset
        return CGRect(x: screenFrame.midX - islandSize.width / 2, y: islandTop - islandSize.height, width: islandSize.width, height: islandSize.height)
    }

    private func screen(containing point: CGPoint) -> NSScreen? {
        NSScreen.screens.first { $0.frame.contains(point) }
    }

    // MARK: - Mouse

    private func trackMouse() {
        guard let islandPanel else { return }
        let mouseLocation = NSEvent.mouseLocation

        // The island follows the cursor from display to display while it's mini.
        if islandModel.presentation == .mini,
           let mouseScreen = screen(containing: mouseLocation),
           mouseScreen != currentScreen {
            placePanel(on: mouseScreen)
        }

        let islandFrame = islandFrameOnScreen
        let mouseIsOverIsland = islandFrame.contains(mouseLocation)
        // Nothing drawn (idle, no notch): clicks there belong to the app below,
        // a centered browser address bar for one. A bare notch while Curzor
        // runs: they're its island's (see curzorBundleIdentifier).
        let isBareNotchLeftToCurzor = mouseIsOverIsland && islandModel.presentation == .mini
            && islandModel.miniWingWidth == 0 && isCurzorRunning()
        let shouldIgnoreMouse = !mouseIsOverIsland || !islandModel.isIslandDrawn || isBareNotchLeftToCurzor
        if islandPanel.ignoresMouseEvents != shouldIgnoreMouse {
            islandPanel.ignoresMouseEvents = shouldIgnoreMouse
        }

        switch islandModel.presentation {
        case .mini:
            // Touching the notch area (including the very top edge above it) opens the list.
            // dy -2: a cursor pushed against the top edge sits at the frame's
            // maxY, which CGRect.contains leaves out.
            let hoverZone = islandModel.geometry.hasNotch
                ? islandFrame.insetBy(dx: -6, dy: -2)
                : notchlessHoverZone.insetBy(dx: 0, dy: -2)
            // While Curzor runs, its island answers the hover (see curzorBundleIdentifier).
            if hoverZone.contains(mouseLocation), !isCurzorRunning() {
                if hoverOpenStartedAt == nil { hoverOpenStartedAt = Date() }
                if let hoverOpenStartedAt, Date().timeIntervalSince(hoverOpenStartedAt) >= CognifyDesign.Motion.hoverOpenDelay {
                    self.hoverOpenStartedAt = nil
                    open(.compact, pinned: false)
                }
            } else {
                hoverOpenStartedAt = nil
            }

        case .guideReveal:
            // Stays until its countdown ends (revealCountdownTick), Keep, or a drag out.
            break

        case .compact, .expanded:
            // The island, a margin around it, and everything between it and
            // the top of the screen. Without a notch the island floats below
            // the menu bar, while hovering the menu bar opens it; without that
            // band the two zones didn't meet and it opened and closed in a loop.
            var keepOpenZone = islandFrame.insetBy(dx: -10, dy: -10)
            if let screenFrame = currentScreen?.frame {
                keepOpenZone = keepOpenZone.union(CGRect(
                    x: keepOpenZone.minX,
                    y: islandFrame.maxY,
                    width: keepOpenZone.width,
                    height: screenFrame.maxY - islandFrame.maxY + 2
                ))
            }
            // A Save dialog from a code box is open: the mouse is on it, not gone.
            let isShowingModalDialog = NSApp.modalWindow != nil
            if keepOpenZone.contains(mouseLocation) || isPinnedOpen || mustStayOpenForTyping || isShowingModalDialog {
                hoverLeaveStartedAt = nil
                return
            }
            if hoverLeaveStartedAt == nil { hoverLeaveStartedAt = Date() }
            let closeDelay = islandModel.presentation == .compact
                ? CognifyDesign.Motion.compactHoverCloseDelay
                : CognifyDesign.Motion.expandedHoverCloseDelay
            if let hoverLeaveStartedAt, Date().timeIntervalSince(hoverLeaveStartedAt) >= closeDelay {
                close()
            }
        }
    }

    /// Whether Curzor is running, answered again at most once a second.
    private func isCurzorRunning() -> Bool {
        if let curzorRunningAnsweredAt, Date().timeIntervalSince(curzorRunningAnsweredAt) < Self.curzorRunningAnswerSeconds {
            return lastAnswerIsCurzorRunning
        }
        curzorRunningAnsweredAt = Date()
        lastAnswerIsCurzorRunning = NSRunningApplication.runningApplications(withBundleIdentifier: Self.curzorBundleIdentifier)
            .contains { !$0.isTerminated }
        return lastAnswerIsCurzorRunning
    }

    /// Without a notch: the top center of the screen, where the notch would be.
    private var notchlessHoverZone: CGRect {
        guard let screenFrame = currentScreen?.frame else { return .zero }
        let zoneWidth = CognifyDesign.Metrics.fallbackNotchWidth
        let zoneHeight = islandModel.geometry.menuBarHeight
        return CGRect(x: screenFrame.midX - zoneWidth / 2, y: screenFrame.maxY - zoneHeight, width: zoneWidth, height: zoneHeight)
    }

    /// Typing in the expanded island (the composer, search, or a guide step's
    /// ask or edit field) survives the mouse drifting off it.
    private var mustStayOpenForTyping: Bool {
        islandModel.presentation == .expanded
            && (islandModel.isTextInputActive || islandModel.hasUnsentDraft || companionCoordinator.isGuideTextFieldOpen
                || companionCoordinator.canvasSession.isEditingCanvasText)
    }

    // MARK: - Presentation Changes

    fileprivate func open(_ presentation: IslandPresentation, pinned: Bool) {
        stopGuideReveal()
        hoverLeaveStartedAt = nil
        isPinnedOpen = isPinnedOpen || pinned
        let previousPresentation = islandModel.presentation
        guard presentation != previousPresentation else { return }

        if previousPresentation == .compact && presentation == .expanded {
            // As in the reference: fold into the notch, then spring out as the big panel.
            withAnimation(CognifyDesign.Motion.islandClose) { islandModel.presentation = .mini }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self] in
                guard let self, self.islandModel.presentation == .mini else { return }
                withAnimation(CognifyDesign.Motion.islandOpen) { self.islandModel.presentation = .expanded }
            }
        } else {
            withAnimation(CognifyDesign.Motion.islandOpen) { islandModel.presentation = presentation }
        }
        if previousPresentation == .mini {
            // A light trackpad tap as it opens, like the system's own snapping feedback.
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        }
        installDismissMonitors()
        companionCoordinator.refreshMicrophones()
    }

    // MARK: - Guide Reveal

    /// Only from the closed island: open or floating, the guide is already in view.
    private func revealGuide() {
        guard islandModel.presentation == .mini, !companionCoordinator.isGuideFloating else { return }
        if let mouseScreen = screen(containing: NSEvent.mouseLocation), mouseScreen != currentScreen {
            placePanel(on: mouseScreen)
        }
        hoverOpenStartedAt = nil
        withAnimation(CognifyDesign.Motion.islandOpen) { islandModel.presentation = .guideReveal }
        NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        guideRevealElapsedSeconds = 0
        islandModel.guideRevealCountdown.progress = 0
        guideRevealTimer?.invalidate()
        let createdTimer = Timer(timeInterval: Self.guideRevealTickSeconds, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.guideRevealTick() }
        }
        RunLoop.main.add(createdTimer, forMode: .common)
        guideRevealTimer = createdTimer
    }

    private func guideRevealTick() {
        guard islandModel.presentation == .guideReveal, companionCoordinator.activeChatGuide != nil else {
            stopGuideReveal()
            if islandModel.presentation == .guideReveal { close() }
            return
        }
        // Waits while Cognify is listening, thinking or talking, and while the mouse is on it.
        let isMouseOverIsland = islandFrameOnScreen.insetBy(dx: -10, dy: -10).contains(NSEvent.mouseLocation)
        guard companionCoordinator.activityState == .idle, !isMouseOverIsland else { return }
        guideRevealElapsedSeconds += Self.guideRevealTickSeconds
        let progress = min(1, guideRevealElapsedSeconds / Self.guideRevealSeconds)
        islandModel.guideRevealCountdown.progress = progress
        if progress >= 1 { close() }
    }

    private func stopGuideReveal() {
        guideRevealTimer?.invalidate()
        guideRevealTimer = nil
    }

    fileprivate func close() {
        stopGuideReveal()
        guard islandModel.presentation != .mini else { return }
        let closingAnimation = CognifyDesign.Motion.islandClose
        isPinnedOpen = false
        hoverLeaveStartedAt = nil
        hoverOpenStartedAt = nil
        islandModel.isTextInputActive = false
        islandModel.isMathAnswerFieldFocused = false
        // A step's ask field opened here closes with the island; otherwise the
        // next spoken message would silently become a question about that step.
        companionCoordinator.closeGuideQuestion(ifOpenIn: .sidebar)
        withAnimation(closingAnimation) { islandModel.presentation = .mini }
        removeDismissMonitors()
        // Give keyboard focus back to whatever the user was typing in.
        if islandPanel?.isKeyWindow == true { islandPanel?.resignKey() }
    }

    fileprivate func selectChatFromList(_ sessionID: String) {
        islandModel.flashingRowSessionID = sessionID
        Task { await companionCoordinator.openChat(sessionID: sessionID) }
        DispatchQueue.main.asyncAfter(deadline: .now() + CognifyDesign.Motion.rowSelectionFlash) { [weak self] in
            guard let self else { return }
            self.islandModel.flashingRowSessionID = nil
            // Pinned only if it already was (opened by a click); opened by
            // hover, it closes when the mouse leaves, as in the reference.
            self.open(.expanded, pinned: false)
        }
    }

    /// Clicks elsewhere and Esc close a pinned island.
    private func installDismissMonitors() {
        if clickOutsideMonitor == nil {
            clickOutsideMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, !self.islandFrameOnScreen.contains(NSEvent.mouseLocation) else { return }
                    self.close()
                }
            }
        }
        if headerClickMonitor == nil {
            headerClickMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] mouseEvent in
                MainActor.assumeIsolated {
                    guard let self, mouseEvent.window === self.islandPanel, self.islandModel.presentation == .compact else { return }
                    let islandFrame = self.islandFrameOnScreen
                    let headerBand = CGRect(
                        x: islandFrame.minX,
                        y: islandFrame.maxY - self.islandModel.headerHeight,
                        width: islandFrame.width,
                        height: self.islandModel.headerHeight + 2
                    )
                    if headerBand.contains(NSEvent.mouseLocation) { self.isPinnedOpen = true }
                }
                return mouseEvent
            }
        }
        if escapeKeyMonitor == nil {
            escapeKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] keyEvent in
                guard keyEvent.keyCode == 53, let self, self.islandPanel?.isKeyWindow == true else { return keyEvent }
                // Esc in a guide step's ask or edit field closes that field, not the island.
                // A guide field, a label being typed on the canvas, or the tutor
                // card's maths field (MathLive's own Esc): Esc is theirs.
                let guideFieldHasEscape = MainActor.assumeIsolated {
                    self.companionCoordinator.isGuideTextFieldOpen || self.companionCoordinator.canvasSession.isEditingCanvasText
                        || self.islandModel.isMathAnswerFieldFocused
                }
                if guideFieldHasEscape { return keyEvent }
                MainActor.assumeIsolated { self.close() }
                return nil
            }
        }
    }

    private func removeDismissMonitors() {
        if let clickOutsideMonitor { NSEvent.removeMonitor(clickOutsideMonitor) }
        if let escapeKeyMonitor { NSEvent.removeMonitor(escapeKeyMonitor) }
        if let headerClickMonitor { NSEvent.removeMonitor(headerClickMonitor) }
        clickOutsideMonitor = nil
        escapeKeyMonitor = nil
        headerClickMonitor = nil
    }
}
