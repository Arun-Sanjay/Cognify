//
//  CanvasSession.swift
//  Cognify
//
//  The active chat's canvas (Phase 5), for every view that shows it: the full
//  window's canvas pane, the expanded island, and the live layer over each
//  display. Like the rest of the app it's one source of truth with several
//  views: each view's web view registers as a surface, and the session
//  - loads it with the canvas (the saved scene, Claude's elements, the
//    screenshot under it, or its display's part of the live screen),
//  - hands it Claude's changes (the coordinator times them to the voice),
//  - saves the user's changes through the bridge, and merges them into the
//    other surfaces so they all show the same drawing.
//
//  It is also the record of what the user actually saw drawn: the last
//  Claude change it applied (`skeletonsJSON`). Each message tells the bridge
//  which canvas is open and which of Claude's elements were drawn
//  (`stateForMessage`), and the bridge follows: what Claude wrote that the
//  voice never reached isn't drawn, and after a relaunch or a chat switch
//  the bridge's open canvas is the app's.
//
//  The user's changes to Claude's elements (the pages measure them) are
//  numbered and kept per canvas until a Claude change says its drawing
//  includes them; until then every view lays them over Claude's drawing.
//

import AppKit
import Combine
import CryptoKit
import Foundation

@MainActor
final class CanvasSession: ObservableObject {
    enum SurfaceKind: Hashable {
        case windowPane
        case island
        /// One per display, while a live canvas is open.
        case live(displayID: CGDirectDisplayID)

        var isLive: Bool { if case .live = self { true } else { false } }
    }

    /// What each message tells the bridge about the canvas (send_message.canvasState).
    struct MessageState {
        let openCanvasNumber: Int?
        /// Claude's elements actually drawn on it (what the voice reached).
        let appliedClaudeElementIDs: [String]
        /// Canvases shown since the last message: one Claude opened that isn't here never appeared.
        let shownCanvasNumbers: [Int]
    }

    /// The canvas open now (nil: none). Board and screenshot canvases show in
    /// the window pane and the island; live ones over the screen.
    @Published private(set) var activeCanvas: CanvasSummary?
    /// Every canvas in the active chat, for the chat's chips and the canvas menu.
    @Published private(set) var canvasList: [CanvasSummary] = []
    @Published private(set) var activeTool = "selection"
    /// The pen color picked in the toolbar (stored hex, see CanvasColorChoice).
    @Published private(set) var selectedStrokeColor = "#1e1e1e"
    /// A drawing tool is picked on the live layer: its panels take the mouse.
    @Published private(set) var isDrawingOnLiveCanvas = false
    /// The user is typing a label on a canvas: the island stays open and Esc is the canvas's.
    @Published private(set) var isEditingCanvasText = false
    /// A short confirmation or problem for the canvas toolbar ("Saved to Obsidian").
    @Published private(set) var noticeText: String?

    /// Claude opened a board or screenshot canvas: the window or the island shows it.
    let revealRequests = PassthroughSubject<CanvasSummary, Never>()

    private let claudeBridgeClient: ClaudeBridgeClient
    private var sessionID: String?
    /// The scene as last saved (loaded, or reported by the surface that saves): raw JSON.
    private var sceneJSON: String?
    /// Every file the scene uses (the screenshot under it), so surfaces can be reloaded.
    private var knownFiles: [String: Any] = [:]
    /// Claude's elements as of the last change applied: raw skeleton JSON. What the user saw drawn.
    private var skeletonsJSON = "[]"
    private var backgroundImage: (fileID: String, dataURL: String)?
    private var surfaces: [SurfaceKind: CanvasWebViewController] = [:]
    private var readySurfaces: Set<SurfaceKind> = []
    /// The newest save on its way to the bridge; saves go one after another, in the order the reports came.
    private var saveChainTail: Task<Void, Never>?
    /// The user drew over the live screen since the last message (it then goes
    /// with the next message as a screenshot that includes the drawing).
    private(set) var userChangedLiveCanvasSinceLastMessage = false
    private var noticeClearTask: Task<Void, Never>?
    /// The user's changes to Claude's elements, by canvas key, each numbered,
    /// kept until a Claude change says its drawing includes them
    /// (`userChangesThrough`). Every surface lays them over Claude's drawing,
    /// so a change Claude computed earlier (queued for the voice) can't undo them.
    private var userChangesByCanvasKey: [String: [(sequence: Int, record: [String: Any])]] = [:]
    /// Increasing across relaunches (milliseconds since 1970), like the bridge's stored number.
    private var lastUserChangeSequence = 0
    /// Canvases shown since the chat's last message, per chat (a chat switch
    /// and back must not make a canvas the user saw look never shown).
    private var shownCanvasNumbersByChat: [String: Set<Int>] = [:]
    /// A Claude change no surface has saved yet: the first report of Claude's drawing after it is saved, from any view.
    private var claudeChangeAwaitingSave = false
    /// Canvases the user closed or left since the last message: Claude's later
    /// changes to them (its reply was still coming) don't pull the user back.
    private var canvasNumbersLeftByUserSinceLastMessage: Set<Int> = []

    init(claudeBridgeClient: ClaudeBridgeClient) {
        self.claudeBridgeClient = claudeBridgeClient
    }

    var isActiveCanvasLive: Bool { activeCanvas?.isLive == true }

    var stateForMessage: MessageState {
        let shownSinceLastMessage = sessionID.flatMap { shownCanvasNumbersByChat[$0] } ?? []
        let shownCanvasNumbers = shownSinceLastMessage.union(activeCanvas.map { [$0.number] } ?? []).sorted()
        guard let activeCanvas else { return MessageState(openCanvasNumber: nil, appliedClaudeElementIDs: [], shownCanvasNumbers: shownCanvasNumbers) }
        let skeletons = (try? JSONSerialization.jsonObject(with: Data(skeletonsJSON.utf8)) as? [[String: Any]]) ?? []
        return MessageState(openCanvasNumber: activeCanvas.number, appliedClaudeElementIDs: skeletons.compactMap { $0["id"] as? String }, shownCanvasNumbers: shownCanvasNumbers)
    }

    private func canvasKey(sessionID: String, canvasNumber: Int) -> String {
        "\(sessionID)#\(canvasNumber)"
    }

    private var activeCanvasKey: String? {
        guard let sessionID, let activeCanvas else { return nil }
        return canvasKey(sessionID: sessionID, canvasNumber: activeCanvas.number)
    }

    // MARK: Chats

    /// A different chat is active: its canvases are listed, none is open
    /// (the bridge follows at the next message). The old canvas's last
    /// strokes are saved first; their reports carry the old canvas's key.
    func chatDidChange(to newSessionID: String?) {
        guard newSessionID != sessionID else { return }
        flushSurfacesWithoutWaiting()
        sessionID = newSessionID
        resetActiveCanvas()
        canvasList = []
        // Saved with the old chat's canvases; reopening one gets its drawing with them in.
        userChangesByCanvasKey = [:]
        canvasNumbersLeftByUserSinceLastMessage = []
        guard let newSessionID else { return }
        Task { await refreshCanvasList(sessionID: newSessionID) }
    }

    func refreshCanvasList(sessionID requestedSessionID: String? = nil) async {
        guard let sessionID = requestedSessionID ?? sessionID,
              let canvases = try? await claudeBridgeClient.listCanvases(sessionID: sessionID),
              sessionID == self.sessionID else { return }
        canvasList = canvases
    }

    func canvas(number canvasNumber: Int) -> CanvasSummary? {
        canvasList.first { $0.number == canvasNumber }
    }

    // MARK: Claude's changes (already timed to the voice by the coordinator)

    func handleClaudeChange(_ change: CanvasEvent.Change, inChat changeSessionID: String) {
        // From another chat (a paced change outliving a chat switch): not this one's.
        guard changeSessionID == sessionID, let sessionID else { return }
        switch change {
        case .opened(let canvas, let openedSceneJSON, let openedSkeletonsJSON, let userChangesThrough):
            // The user closed or left it while this reply was coming: it stays closed.
            guard !canvasNumbersLeftByUserSinceLastMessage.contains(canvas.number) else { return }
            dropUserChanges(forKey: canvasKey(sessionID: sessionID, canvasNumber: canvas.number), through: userChangesThrough)
            upsertListedCanvas(canvas)
            if activeCanvas?.number == canvas.number {
                // Already open: its drawing updates in place (a reload would
                // wipe strokes the user drew a moment ago, not yet saved), and it comes into view.
                shownCanvasNumbersByChat[sessionID, default: []].insert(canvas.number)
                applyClaudeSkeletons(openedSkeletonsJSON, revealIDs: [])
                if !canvas.isLive { revealRequests.send(canvas) }
                return
            }
            show(canvas, sceneJSON: openedSceneJSON, skeletonsJSON: openedSkeletonsJSON)
            if !canvas.isLive { revealRequests.send(canvas) }
        case .changed(let canvasNumber, let changedSkeletonsJSON, let revealIDs, let userChangesThrough):
            guard activeCanvas?.number == canvasNumber else {
                // The user closed or left it: Claude's drawing goes on there, out of sight.
                guard !canvasNumbersLeftByUserSinceLastMessage.contains(canvasNumber) else { return }
                // Claude is drawing on a canvas this app doesn't have open (its
                // opening was never shown): open it as it is now.
                Task { await openCanvas(number: canvasNumber, isUsersChoice: false) }
                return
            }
            dropUserChanges(forKey: canvasKey(sessionID: sessionID, canvasNumber: canvasNumber), through: userChangesThrough)
            applyClaudeSkeletons(changedSkeletonsJSON, revealIDs: revealIDs)
        case .closed(let canvasNumber):
            guard activeCanvas?.number == canvasNumber else { return }
            flushSurfacesWithoutWaiting()
            resetActiveCanvas()
        }
    }

    private func applyClaudeSkeletons(_ newSkeletonsJSON: String, revealIDs: [String]) {
        guard let activeCanvas, let activeCanvasKey else { return }
        skeletonsJSON = newSkeletonsJSON
        claudeChangeAwaitingSave = true
        let userChangesJSON = userChangesJSON(forKey: activeCanvasKey)
        for (surfaceKind, surface) in surfaces where surfaceKind.isLive == activeCanvas.isLive {
            surface.applyClaudeElements(skeletonsJSON: newSkeletonsJSON, revealIDs: revealIDs, userChangesJSON: userChangesJSON)
        }
    }

    // MARK: The user's side

    /// Reopens a canvas (a chip in the chat, the canvas menu).
    func openCanvas(number canvasNumber: Int) async {
        await openCanvas(number: canvasNumber, isUsersChoice: true)
    }

    private func openCanvas(number canvasNumber: Int, isUsersChoice: Bool) async {
        guard let sessionID else { return }
        if let activeCanvas, activeCanvas.number == canvasNumber {
            // Already open (its own chip): just bring it up.
            if !activeCanvas.isLive { revealRequests.send(activeCanvas) }
            return
        }
        if isUsersChoice, let activeCanvas { canvasNumbersLeftByUserSinceLastMessage.insert(activeCanvas.number) }
        do {
            let (canvas, savedSceneJSON, savedSkeletonsJSON, userChangesThrough) = try await claudeBridgeClient.getCanvas(sessionID: sessionID, canvasNumber: canvasNumber)
            guard sessionID == self.sessionID else { return }
            if isUsersChoice {
                canvasNumbersLeftByUserSinceLastMessage.remove(canvasNumber)
            } else if canvasNumbersLeftByUserSinceLastMessage.contains(canvasNumber) {
                return
            }
            // Shown now; the bridge hears in the background (an await here would let a chat switch slip in first).
            Task { [claudeBridgeClient] in try? await claudeBridgeClient.setActiveCanvas(sessionID: sessionID, canvasNumber: canvasNumber) }
            dropUserChanges(forKey: canvasKey(sessionID: sessionID, canvasNumber: canvasNumber), through: userChangesThrough)
            show(canvas, sceneJSON: savedSceneJSON, skeletonsJSON: savedSkeletonsJSON)
            upsertListedCanvas(canvas)
            if !canvas.isLive { revealRequests.send(canvas) }
        } catch {
            showNotice("Couldn't open that canvas: \(error.localizedDescription)")
        }
    }

    /// A blank board to draw on (and to ask Claude about).
    func newBoard() async {
        guard let sessionID else { return }
        do {
            let canvas = try await claudeBridgeClient.newCanvas(sessionID: sessionID, title: "Sketch \((canvasList.map(\.number).max() ?? 0) + 1)")
            // The chat changed while the board was being made: it belongs to that chat, not this one.
            guard sessionID == self.sessionID else { return }
            if let activeCanvas { canvasNumbersLeftByUserSinceLastMessage.insert(activeCanvas.number) }
            show(canvas, sceneJSON: nil, skeletonsJSON: "[]")
            upsertListedCanvas(canvas)
            revealRequests.send(canvas)
        } catch {
            showNotice("Couldn't start a board: \(error.localizedDescription)")
        }
    }

    /// × or Esc: the canvas closes (its last strokes are saved; a chip in the chat reopens it).
    func closeCanvas() {
        guard let sessionID, let activeCanvas else { return }
        canvasNumbersLeftByUserSinceLastMessage.insert(activeCanvas.number)
        flushSurfacesWithoutWaiting()
        resetActiveCanvas()
        Task { try? await claudeBridgeClient.setActiveCanvas(sessionID: sessionID, canvasNumber: nil) }
    }

    func setTool(_ toolName: String) {
        activeTool = toolName
        if isActiveCanvasLive { isDrawingOnLiveCanvas = toolName != "selection" && toolName != "hand" }
        surfaces.values.forEach { $0.setTool(toolName) }
    }

    /// Live layer: stop drawing (the panels let clicks through again).
    func stopDrawingOnLiveCanvas() {
        setTool("selection")
        isDrawingOnLiveCanvas = false
    }

    func setStrokeColor(_ hexColor: String) {
        selectedStrokeColor = hexColor
        surfaces.values.forEach { $0.setStrokeColor(hexColor) }
    }

    func undo(on surfaceKind: SurfaceKind?) {
        if let surfaceKind { surfaces[surfaceKind]?.undo() } else { surfaceShowingActiveCanvas()?.undo() }
    }

    func redo(on surfaceKind: SurfaceKind?) {
        if let surfaceKind { surfaces[surfaceKind]?.redo() } else { surfaceShowingActiveCanvas()?.redo() }
    }

    /// Clears the user's drawings; with `everything`, Claude's too. Done on
    /// the view it was asked from (or the first one showing the canvas); the
    /// page marks what it removes deleted, so every other view removes it too.
    func clear(everything: Bool, on surfaceKind: SurfaceKind? = nil) {
        let surface = surfaceKind.flatMap { surfaces[$0] } ?? surfaceShowingActiveCanvas()
        surface?.clear(everything: everything)
    }

    func fitContent(on surfaceKind: SurfaceKind) {
        surfaces[surfaceKind]?.fitContent()
    }

    func exportToObsidian() {
        guard let sessionID, let activeCanvas else { return }
        Task {
            await flushPendingReports()
            do {
                let filePath = try await claudeBridgeClient.exportCanvasToObsidian(sessionID: sessionID, canvasNumber: activeCanvas.number)
                showNotice("Saved to Obsidian: \((filePath as NSString).lastPathComponent)")
                CognifyDebugLog.write("🎨 Canvas \(activeCanvas.number) sent to Obsidian: \(filePath)")
            } catch {
                showNotice(error.localizedDescription)
            }
        }
    }

    /// Before a message goes out: every change still waiting is reported and
    /// saved, so Claude sees the canvas as it is.
    func flushPendingReports() async {
        for surface in surfaces.values { await surface.flushSceneReport() }
        await saveChainTail?.value
    }

    func didSendMessage() {
        userChangedLiveCanvasSinceLastMessage = false
        // The canvas open now stays on screen during the reply: it counts as shown.
        if let sessionID { shownCanvasNumbersByChat[sessionID] = Set(activeCanvas.map { [$0.number] } ?? []) }
        canvasNumbersLeftByUserSinceLastMessage = []
    }

    /// Asks every surface to report what it hasn't yet (a close or a switch
    /// is under way; the reports carry the canvas key, so they land right).
    private func flushSurfacesWithoutWaiting() {
        for surface in surfaces.values { Task { await surface.flushSceneReport() } }
    }

    /// The first ready view of the active canvas (in a stable order): it saves Claude's drawing.
    private var savingSurfaceKind: SurfaceKind? {
        guard let activeCanvas else { return nil }
        return readySurfaces.filter { $0.isLive == activeCanvas.isLive }.sorted { "\($0)" < "\($1)" }.first
    }

    private func surfaceShowingActiveCanvas() -> CanvasWebViewController? {
        savingSurfaceKind.flatMap { surfaces[$0] }
    }

    // MARK: The user's changes to Claude's elements

    private func nextUserChangeSequence() -> Int {
        lastUserChangeSequence = max(lastUserChangeSequence + 1, Int(Date().timeIntervalSince1970 * 1000))
        return lastUserChangeSequence
    }

    private func userChangesJSON(forKey key: String) -> String {
        CanvasJSON.string(from: (userChangesByCanvasKey[key] ?? []).map(\.record)) ?? "[]"
    }

    /// Claude's drawing now includes these (the bridge applied them before laying it out).
    private func dropUserChanges(forKey key: String, through userChangesThrough: Int) {
        guard let changes = userChangesByCanvasKey[key] else { return }
        let remaining = changes.filter { $0.sequence > userChangesThrough }
        userChangesByCanvasKey[key] = remaining.isEmpty ? nil : remaining
    }

    // MARK: Surfaces

    func register(_ controller: CanvasWebViewController, as surfaceKind: SurfaceKind) {
        if let replacedController = surfaces[surfaceKind], replacedController !== controller {
            // Its last strokes are reported (and saved) before it goes.
            Task {
                await replacedController.flushSceneReport()
                replacedController.tearDown()
            }
        }
        surfaces[surfaceKind] = controller
        readySurfaces.remove(surfaceKind)
        // The controller is held weakly: it holds these closures (a strong
        // capture would keep every web view alive for good).
        controller.onReady = { [weak self, weak controller] in
            guard let self, let controller, self.surfaces[surfaceKind] === controller else { return }
            self.readySurfaces.insert(surfaceKind)
            self.load(surfaceKind)
        }
        controller.onSceneChanged = { [weak self, weak controller] report in
            guard let self, let controller else { return }
            self.handleSceneReport(report, from: surfaceKind, controller: controller)
        }
        controller.onToolChanged = { [weak self] toolName in
            guard let self, self.activeTool != toolName else { return }
            // Excalidraw went back to select (after a shape, Esc, or a shortcut
            // typed in that view): every view and toolbar follows, and over the
            // live screen clicks go through again.
            self.activeTool = toolName
            for (otherSurfaceKind, otherSurface) in self.surfaces where otherSurfaceKind != surfaceKind { otherSurface.setTool(toolName) }
            if self.isActiveCanvasLive { self.isDrawingOnLiveCanvas = toolName != "selection" && toolName != "hand" }
        }
        controller.onTextEditingChanged = { [weak self] isEditing in self?.isEditingCanvasText = isEditing }
        controller.onEscapePressed = { [weak self] in
            guard let self else { return }
            if self.isDrawingOnLiveCanvas { self.stopDrawingOnLiveCanvas() } else { self.closeCanvas() }
        }
        // Registered again after the pane came back: its page is already up.
        if controller.isPageReady {
            readySurfaces.insert(surfaceKind)
            load(surfaceKind)
        }
    }

    /// The view went away. Only if it's still the registered one: a pane that
    /// came back registers its controller before the old one says goodbye.
    /// The controller lives on in the view's holder (reused if the view comes
    /// back); its weak message handler keeps nothing alive past that.
    func unregister(_ surfaceKind: SurfaceKind, controller: CanvasWebViewController) {
        guard surfaces[surfaceKind] === controller else { return }
        Task { await controller.flushSceneReport() }
        surfaces.removeValue(forKey: surfaceKind)
        readySurfaces.remove(surfaceKind)
    }

    private func show(_ canvas: CanvasSummary, sceneJSON newSceneJSON: String?, skeletonsJSON newSkeletonsJSON: String) {
        activeCanvas = canvas
        sceneJSON = newSceneJSON
        skeletonsJSON = newSkeletonsJSON
        knownFiles = [:]
        if let newSceneJSON, let sceneObject = try? JSONSerialization.jsonObject(with: Data(newSceneJSON.utf8)) as? [String: Any] {
            knownFiles = sceneObject["files"] as? [String: Any] ?? [:]
        }
        backgroundImage = Self.loadBackgroundImage(for: canvas)
        isDrawingOnLiveCanvas = false
        activeTool = "selection"
        selectedStrokeColor = canvas.theme == "dark" ? "#1e1e1e" : "#e03131"
        claudeChangeAwaitingSave = true
        if let sessionID { shownCanvasNumbersByChat[sessionID, default: []].insert(canvas.number) }
        for surfaceKind in readySurfaces { load(surfaceKind) }
        // The screenshot was renamed by background naming after the bridge
        // told us its path: ask again for the current one.
        if canvas.background.kind == "screenshot", backgroundImage == nil, let sessionID {
            Task { await refetchBackgroundImage(sessionID: sessionID, canvasNumber: canvas.number) }
        }
    }

    private func refetchBackgroundImage(sessionID: String, canvasNumber: Int) async {
        guard let (freshCanvas, _, _, _) = try? await claudeBridgeClient.getCanvas(sessionID: sessionID, canvasNumber: canvasNumber),
              sessionID == self.sessionID, activeCanvas?.number == canvasNumber,
              let freshBackgroundImage = Self.loadBackgroundImage(for: freshCanvas) else { return }
        // The surfaces' unsaved strokes go first: the reload below starts from the saved scene.
        await flushPendingReports()
        guard sessionID == self.sessionID, activeCanvas?.number == canvasNumber else { return }
        activeCanvas = freshCanvas
        backgroundImage = freshBackgroundImage
        for surfaceKind in readySurfaces { load(surfaceKind) }
    }

    private func resetActiveCanvas() {
        activeCanvas = nil
        sceneJSON = nil
        knownFiles = [:]
        skeletonsJSON = "[]"
        backgroundImage = nil
        isDrawingOnLiveCanvas = false
        isEditingCanvasText = false
        userChangedLiveCanvasSinceLastMessage = false
    }

    /// Loads a surface with the canvas as it is now, the toolbar's tool and color included.
    private func load(_ surfaceKind: SurfaceKind) {
        guard let surface = surfaces[surfaceKind], let activeCanvas, let sessionID, let activeCanvasKey else { return }
        // A live display surface only shows live canvases, a pane only the others.
        guard surfaceKind.isLive == activeCanvas.isLive else { return }
        var configParts = [
            "\"canvasKey\":\(CanvasJSON.quoted(canvasKey(sessionID: sessionID, canvasNumber: activeCanvas.number)))",
            "\"mode\":\(CanvasJSON.quoted(activeCanvas.background.kind))",
            "\"theme\":\(CanvasJSON.quoted(activeCanvas.theme))",
            "\"scene\":\(sceneJSON ?? "null")",
            "\"skeletons\":\(skeletonsJSON)",
            "\"userChanges\":\(userChangesJSON(forKey: activeCanvasKey))",
        ]
        if activeCanvas.background.kind == "screenshot", let backgroundImage,
           let imagePixelWidth = activeCanvas.background.imagePixelWidth, let imagePixelHeight = activeCanvas.background.imagePixelHeight {
            configParts.append("\"backgroundImage\":{\"fileId\":\(CanvasJSON.quoted(backgroundImage.fileID)),\"dataURL\":\(CanvasJSON.quoted(backgroundImage.dataURL)),\"mimeType\":\"image/jpeg\",\"width\":\(imagePixelWidth),\"height\":\(imagePixelHeight)}")
        }
        if case .live(let displayID) = surfaceKind,
           let screen = NSScreen.screens.first(where: { $0.displayID == displayID }),
           let mainDisplayHeight = activeCanvas.background.mainDisplayHeight {
            // The scene is the screen: x as AppKit's, y down from the top of the main display.
            let frame = screen.frame
            configParts.append("\"viewport\":{\"x\":\(CanvasJSON.number(frame.minX)),\"y\":\(CanvasJSON.number(mainDisplayHeight - frame.maxY)),\"width\":\(CanvasJSON.number(frame.width)),\"height\":\(CanvasJSON.number(frame.height))}")
        }
        surface.load(configJSON: "{\(configParts.joined(separator: ","))}")
        // load() leaves the page on select: it takes the toolbar's tool and color (a live one stays picked).
        surface.setTool(activeTool)
        surface.setStrokeColor(selectedStrokeColor)
    }

    private func handleSceneReport(_ report: CanvasSceneReport, from surfaceKind: SurfaceKind, controller: CanvasWebViewController) {
        // The report says which canvas it's for: it may arrive after a close or a switch.
        let keyParts = report.canvasKey.split(separator: "#", maxSplits: 1)
        guard keyParts.count == 2, let reportCanvasNumber = Int(keyParts[1]) else { return }
        let reportSessionID = String(keyParts[0])
        let isForActiveCanvas = report.canvasKey == activeCanvasKey
        // The user's changes to Claude's elements get the next number; every
        // view lays them over Claude's drawing until it includes them.
        var userChangeSequence: Int?
        if !report.userChanges.isEmpty {
            let sequence = nextUserChangeSequence()
            userChangeSequence = sequence
            userChangesByCanvasKey[report.canvasKey, default: []].append(contentsOf: report.userChanges.map { (sequence: sequence, record: $0) })
        }
        // Claude's own elements appearing are reported by every view showing
        // them; one saves them. The user's changes, and reports for a canvas
        // that's no longer open, are always saved.
        // Claude's drawing changed and no view saved it yet: this report does (any view's).
        let savesClaudeChange = isForActiveCanvas && claudeChangeAwaitingSave
        let shouldSave = report.changedByUser || userChangeSequence != nil || !isForActiveCanvas || savingSurfaceKind == nil || surfaceKind == savingSurfaceKind || savesClaudeChange
        if isForActiveCanvas, shouldSave { claudeChangeAwaitingSave = false }
        if shouldSave {
            let previousSave = saveChainTail
            saveChainTail = Task { [claudeBridgeClient] in
                await previousSave?.value
                do {
                    try await claudeBridgeClient.saveCanvas(sessionID: reportSessionID, canvasNumber: reportCanvasNumber, report: report, userChangeSequence: userChangeSequence)
                } catch {
                    CognifyDebugLog.write("🎨 Saving canvas \(reportCanvasNumber) failed: \(error.localizedDescription)")
                }
            }
        }
        if userChangeSequence != nil {
            // The page that measured them now has them through the session (even
            // for a canvas closed since: the page lets go of its own copy).
            controller.setUserChanges(canvasKey: report.canvasKey, userChangesJSON: userChangesJSON(forKey: report.canvasKey), acknowledgedReportNumber: report.reportNumber)
        }
        guard isForActiveCanvas, let activeCanvasKey else { return }
        if userChangeSequence != nil {
            // The other views lay them over Claude's drawing too (before the merge below, which rebuilds with them).
            let userChangesJSON = userChangesJSON(forKey: activeCanvasKey)
            for (otherSurfaceKind, otherSurface) in surfaces where otherSurfaceKind != surfaceKind && readySurfaces.contains(otherSurfaceKind) {
                otherSurface.setUserChanges(canvasKey: activeCanvasKey, userChangesJSON: userChangesJSON, acknowledgedReportNumber: nil)
            }
        }
        // Loads start from what was saved.
        if shouldSave {
            knownFiles.merge(report.files) { _, newFile in newFile }
            let liveElements = report.elements.filter { (($0 as? [String: Any])?["isDeleted"] as? Bool) != true }
            sceneJSON = CanvasJSON.string(from: ["elements": liveElements, "files": knownFiles])
        }
        guard report.changedByUser else { return }
        if activeCanvas?.isLive == true { userChangedLiveCanvasSinceLastMessage = true }
        // The other views of this canvas take the user's change too, merged by
        // element version (a full reload would drop their own unsaved strokes).
        let elementsJSON = CanvasJSON.string(from: report.elements) ?? "[]"
        let filesJSON = CanvasJSON.string(from: report.files) ?? "{}"
        for (otherSurfaceKind, otherSurface) in surfaces where otherSurfaceKind != surfaceKind && readySurfaces.contains(otherSurfaceKind) {
            otherSurface.mergeRemoteElements(elementsJSON: elementsJSON, filesJSON: filesJSON)
        }
    }

    private func upsertListedCanvas(_ canvas: CanvasSummary) {
        canvasList.removeAll { $0.number == canvas.number }
        canvasList.append(canvas)
        canvasList.sort { $0.number < $1.number }
    }

    private func showNotice(_ text: String) {
        noticeText = text
        noticeClearTask?.cancel()
        noticeClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled else { return }
            self?.noticeText = nil
        }
    }

    /// The screenshot under an annotation canvas: a data URL for the page,
    /// and its SHA-1 as the file ID (Obsidian's Excalidraw plugin reads
    /// embedded files by such IDs).
    private static func loadBackgroundImage(for canvas: CanvasSummary) -> (fileID: String, dataURL: String)? {
        guard canvas.background.kind == "screenshot", let imagePath = canvas.background.imagePath,
              let imageData = FileManager.default.contents(atPath: imagePath) else { return nil }
        let fileID = Insecure.SHA1.hash(data: imageData).map { String(format: "%02x", $0) }.joined()
        return (fileID, "data:image/jpeg;base64,\(imageData.base64EncodedString())")
    }
}

/// Typed replies: canvas changes land as the text arrives, but at most one
/// every 650 ms (350 with a long queue), so a diagram visibly builds up instead of appearing at once.
@MainActor
final class CanvasActionPacer {
    private var waitingActions: [() -> Void] = []
    private var isWaitingBetweenActions = false
    /// Long enough to see each thing go up (a box takes 420 ms, a curve 900) before the next.
    private static let intervalNanoseconds: UInt64 = 650_000_000
    /// With a lot still to draw (a long table), it picks up the pace.
    private static let hurriedIntervalNanoseconds: UInt64 = 350_000_000
    private static let longQueueCount = 10

    func run(_ action: @escaping () -> Void) {
        waitingActions.append(action)
        runNextIfIdle()
    }

    /// The reply they belonged to was cut off (or its chat closed): drop what hasn't been drawn.
    func dropWaitingActions() {
        waitingActions.removeAll()
    }

    /// The reply finished and a new message is going out: draw what's left of it now.
    func runAllWaitingActionsNow() {
        let actions = waitingActions
        waitingActions.removeAll()
        actions.forEach { $0() }
    }

    private func runNextIfIdle() {
        guard !isWaitingBetweenActions, !waitingActions.isEmpty else { return }
        isWaitingBetweenActions = true
        let nextAction = waitingActions.removeFirst()
        nextAction()
        let interval = waitingActions.count > Self.longQueueCount ? Self.hurriedIntervalNanoseconds : Self.intervalNanoseconds
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: interval)
            guard let self else { return }
            self.isWaitingBetweenActions = false
            self.runNextIfIdle()
        }
    }
}
