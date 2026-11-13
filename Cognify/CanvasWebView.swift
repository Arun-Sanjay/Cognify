//
//  CanvasWebView.swift
//  Cognify
//
//  Hosts the canvas page (canvas-web/: Excalidraw, built to canvas-web/dist)
//  in a WKWebView. One controller per surface: the full window's canvas pane,
//  the expanded island, and one transparent layer per display for drawing
//  over the live screen.
//
//  The page is served through a custom scheme (cognify-canvas://app/…) rather
//  than file:// URLs: module scripts and fonts load from a custom scheme
//  without WebKit's file-access restrictions, and nothing reaches the network.
//
//  Swift → page: window.cognifyCanvas.<method>(json) (CanvasApp.tsx).
//  Page → Swift: the "cognifyCanvas" message handler (hostBridge.ts).
//

import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// The scene as the page reported it: Excalidraw's elements and files (plain JSON objects).
struct CanvasSceneReport {
    /// "<chat>#<canvas number>": the canvas it belongs to, whatever is open when it arrives.
    let canvasKey: String
    /// Every element, deleted ones flagged (other views merge deletions too).
    let elements: [Any]
    let files: [String: Any]
    let changedByUser: Bool
    /// PNG of the scene, base64, when the user changed it; nil otherwise.
    let snapshotPNGBase64: String?
    /// What the user did to Claude's elements since the page's last report, in order (hostBridge.ts UserChangeRecord).
    let userChanges: [[String: Any]]
    /// The page's number for this report: acknowledged back (setUserChanges) once the session holds its changes.
    let reportNumber: Int
}

/// Serves canvas-web/dist under cognify-canvas://app/.
nonisolated final class CanvasPageSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "cognify-canvas"
    static var pageURL: URL { URL(string: "\(scheme)://app/index.html")! }
    /// The live layer's page starts transparent (no dark first frame over the screen).
    static var livePageURL: URL { URL(string: "\(scheme)://app/index.html?mode=live")! }

    private let distDirectoryURL: URL

    init(distDirectoryURL: URL) {
        self.distDirectoryURL = distDirectoryURL
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url else { return }
        let relativePath = requestURL.path.isEmpty || requestURL.path == "/" ? "index.html" : String(requestURL.path.dropFirst())
        let fileURL = distDirectoryURL.appendingPathComponent(relativePath).standardizedFileURL
        // Never serve anything outside dist/.
        guard fileURL.path.hasPrefix(distDirectoryURL.standardizedFileURL.path),
              let fileData = try? Data(contentsOf: fileURL) else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let mimeType = UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = HTTPURLResponse(url: requestURL, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mimeType,
            "Content-Length": String(fileData.count),
            "Access-Control-Allow-Origin": "*",
        ])!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(fileData)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {}
}

/// A web view that takes the mouse without taking focus: drawing in the
/// island or over the screen must never pull keyboard focus from the user's
/// app. It only needs the keyboard while text is typed on the canvas, and the
/// controller makes its window key for exactly that long.
final class CanvasWKWebView: WKWebView {
    override var needsPanelToBecomeKey: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Breaks the retain cycle WKUserContentController would make with its handler.
private final class WeakCanvasMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: CanvasWebViewController?

    init(target: CanvasWebViewController) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { target?.handlePageMessage(message.body) }
    }
}

@MainActor
final class CanvasWebViewController: NSObject, WKNavigationDelegate {
    let webView: CanvasWKWebView
    private(set) var isPageReady = false
    private var scriptsWaitingForPage: [String] = []
    /// Flushes waiting for their own "sceneFlushed", by flush number.
    private var sceneFlushWaiters: [Int: CheckedContinuation<Void, Never>] = [:]
    private var nextFlushID = 1
    private let pageURL: URL

    var onReady: (() -> Void)?
    var onSceneChanged: ((CanvasSceneReport) -> Void)?
    var onTextEditingChanged: ((Bool) -> Void)?
    var onToolChanged: ((String) -> Void)?
    var onEscapePressed: (() -> Void)?

    static let messageHandlerName = "cognifyCanvas"

    /// - Parameter isTransparent: the live layer over the screen.
    init(isTransparent: Bool) {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            CanvasPageSchemeHandler(distDirectoryURL: CognifyLocalConfiguration.canvasWebDistDirectoryURL),
            forURLScheme: CanvasPageSchemeHandler.scheme
        )
        let userContentController = WKUserContentController()
        configuration.userContentController = userContentController
        configuration.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = CanvasWKWebView(frame: .zero, configuration: configuration)
        pageURL = isTransparent ? CanvasPageSchemeHandler.livePageURL : CanvasPageSchemeHandler.pageURL
        super.init()
        userContentController.add(WeakCanvasMessageHandler(target: self), name: Self.messageHandlerName)
        webView.navigationDelegate = self
        webView.isInspectable = true
        if isTransparent {
            webView.setValue(false, forKey: "drawsBackground")
            webView.underPageBackgroundColor = .clear
        } else {
            webView.underPageBackgroundColor = NSColor(CognifyDesign.Palette.contentBlack)
        }
        webView.load(URLRequest(url: pageURL))
    }

    /// Unhooks the page (the content controller holds its handler until removed) and lets go of the session.
    func tearDown() {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Self.messageHandlerName)
        webView.stopLoading()
        sceneFlushWaiters.values.forEach { $0.resume() }
        sceneFlushWaiters.removeAll()
        onReady = nil
        onSceneChanged = nil
        onTextEditingChanged = nil
        onToolChanged = nil
        onEscapePressed = nil
    }

    // MARK: Calling the page

    /// `argumentJSON` is inserted as-is: it must be valid JSON (an object, array or literal).
    private func call(_ method: String, argumentJSON: String = "") {
        let script = "window.cognifyCanvas && window.cognifyCanvas.\(method)(\(argumentJSON));"
        guard isPageReady else {
            scriptsWaitingForPage.append(script)
            return
        }
        webView.evaluateJavaScript(script) { _, error in
            if let error { CognifyDebugLog.write("🎨 Canvas script \(method) failed: \(error.localizedDescription)") }
        }
    }

    func load(configJSON: String) { call("load", argumentJSON: configJSON) }

    /// - Parameter userChangesJSON: the user's changes these skeletons don't include yet (they're laid over them).
    func applyClaudeElements(skeletonsJSON: String, revealIDs: [String], userChangesJSON: String, animate: Bool = true) {
        let revealJSON = CanvasJSON.string(from: revealIDs) ?? "[]"
        call("applyClaudeElements", argumentJSON: "{\"skeletons\":\(skeletonsJSON),\"revealIds\":\(revealJSON),\"animate\":\(animate),\"userChanges\":\(userChangesJSON)}")
    }

    /// The session's user changes for the canvas `canvasKey` (the page takes
    /// them only if that's the canvas it shows); with `acknowledgedReportNumber`,
    /// the page's reports up to it are in them.
    func setUserChanges(canvasKey: String, userChangesJSON: String, acknowledgedReportNumber: Int?) {
        let acknowledgement = acknowledgedReportNumber.map { ",\"acknowledgedReportNumber\":\($0)" } ?? ""
        call("setUserChanges", argumentJSON: "{\"canvasKey\":\(CanvasJSON.quoted(canvasKey)),\"userChanges\":\(userChangesJSON)\(acknowledgement)}")
    }

    func setTool(_ toolName: String) { call("setTool", argumentJSON: CanvasJSON.quoted(toolName)) }
    func setStrokeColor(_ hexColor: String) { call("setStrokeColor", argumentJSON: CanvasJSON.quoted(hexColor)) }
    func undo() { call("undo") }
    func redo() { call("redo") }
    func clear(everything: Bool) { call("clear", argumentJSON: everything ? "true" : "false") }
    func fitContent() { call("fitContent", argumentJSON: "true") }

    /// Another view of this canvas changed it: merge its elements (Excalidraw's reconcile).
    func mergeRemoteElements(elementsJSON: String, filesJSON: String) {
        call("mergeRemoteElements", argumentJSON: "{\"elements\":\(elementsJSON),\"files\":\(filesJSON)}")
    }

    /// Sends any change the page hasn't reported yet, and returns once the
    /// page says every report it had has been posted ("sceneFlushed"), or
    /// after 1.5 s at most.
    func flushSceneReport() async {
        guard isPageReady else { return }
        let flushID = nextFlushID
        nextFlushID += 1
        await withCheckedContinuation { continuation in
            sceneFlushWaiters[flushID] = continuation
            webView.evaluateJavaScript("window.cognifyCanvas && window.cognifyCanvas.flushSceneReport(\(flushID));") { _, _ in }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
                MainActor.assumeIsolated { self?.resumeSceneFlushWaiter(flushID) }
            }
        }
    }

    /// Only that flush: another flush's answer (or its timeout) never releases this one early.
    private func resumeSceneFlushWaiter(_ flushID: Int) {
        sceneFlushWaiters.removeValue(forKey: flushID)?.resume()
    }

    // MARK: Page → Swift

    fileprivate func handlePageMessage(_ messageBody: Any) {
        guard let message = messageBody as? [String: Any], let kind = message["kind"] as? String else { return }
        switch kind {
        case "ready":
            isPageReady = true
            let waitingScripts = scriptsWaitingForPage
            scriptsWaitingForPage.removeAll()
            for script in waitingScripts { webView.evaluateJavaScript(script, completionHandler: nil) }
            onReady?()
        case "sceneChanged":
            let snapshot = message["snapshotPngBase64"] as? String
            onSceneChanged?(CanvasSceneReport(
                canvasKey: message["canvasKey"] as? String ?? "",
                elements: message["elements"] as? [Any] ?? [],
                files: message["files"] as? [String: Any] ?? [:],
                changedByUser: message["changedByUser"] as? Bool ?? false,
                snapshotPNGBase64: (snapshot?.isEmpty ?? true) ? nil : snapshot,
                userChanges: message["userChanges"] as? [[String: Any]] ?? [],
                reportNumber: ClaudeBridgeClient.integer(message["reportNumber"])
            ))
        case "sceneFlushed":
            if let flushID = message["flushId"] as? Int {
                resumeSceneFlushWaiter(flushID)
            } else {
                // An older page without flush numbers: every waiter.
                let waiters = sceneFlushWaiters
                sceneFlushWaiters.removeAll()
                waiters.values.forEach { $0.resume() }
            }
        case "textEditingChanged":
            let isEditing = message["isEditing"] as? Bool ?? false
            // Typing text on the canvas needs the keyboard; give it back after.
            if isEditing {
                webView.window?.makeKey()
            } else if let panel = webView.window as? NSPanel, panel.isKeyWindow {
                panel.resignKey()
            }
            onTextEditingChanged?(isEditing)
        case "toolChanged":
            onToolChanged?(message["tool"] as? String ?? "selection")
        case "escapePressed":
            onEscapePressed?()
        default:
            break
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        CognifyDebugLog.write("🎨 Canvas page failed to load: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        CognifyDebugLog.write("🎨 Canvas page failed to load (is canvas-web built? cd canvas-web && npm run build): \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The page crashed: reload it; the session loads the canvas again when it says it's ready.
        isPageReady = false
        webView.load(URLRequest(url: pageURL))
    }
}

/// Small JSON helpers for building calls into the page.
enum CanvasJSON {
    static func string(from value: Any) -> String? {
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// A number as JSON (JSON has no NaN or infinity; those become 0).
    static func number(_ value: CGFloat) -> String {
        value.isFinite ? String(describing: Double(value)) : "0"
    }

    /// A Swift string as a JSON string literal.
    static func quoted(_ text: String) -> String {
        string(from: [text]).map { String($0.dropFirst().dropLast()) } ?? "\"\""
    }
}

/// SwiftUI wrapper for a controller's web view (the controller outlives view updates).
struct CanvasWebViewRepresentable: NSViewRepresentable {
    let controller: CanvasWebViewController

    func makeNSView(context: Context) -> CanvasWKWebView { controller.webView }
    func updateNSView(_ webView: CanvasWKWebView, context: Context) {}
}
