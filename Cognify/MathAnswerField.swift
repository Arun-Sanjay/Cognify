//
//  MathAnswerField.swift
//  Cognify
//
//  The maths answer field (plan §3 "Maths input"): canvas-web's second
//  page, mathfield.html (MathLive, with a compact maths keyboard for
//  students who don't know LaTeX), in a small transparent WKWebView exactly
//  as tall as its content. It's served from canvas-web/dist through the
//  canvas's own cognify-canvas://app/ scheme (CanvasPageSchemeHandler serves
//  every file in dist), so nothing reaches the network.
//
//  The protocol and the plain values are in MathAnswerFieldProtocol.swift;
//  the page's half is canvas-web/src/mathfield/. The practice card
//  (PracticeCardView.swift) is the first place it's used.
//
//  The keyboard, in the island's non-activating panel and in the window:
//  the island panel only becomes key for a view that asks for it
//  (`becomesKeyOnlyIfNeeded`), so this web view asks (needsPanelToBecomeKey)
//  and takes the first click (acceptsFirstMouse). The panel becomes key
//  without activating Cognify, so the user's app stays in front. When the
//  field goes away while it has the keyboard, a panel gives the keyboard
//  back (as the guide's ask field does).
//

import AppKit
import SwiftUI
import WebKit

// MARK: - The View

/// The page's metrics the SwiftUI side needs.
enum MathAnswerFieldMetrics {
    /// Room the page keeps round its content for the focus ring (mathfield.css
    /// --page-inset): the view is pulled out by it, so the content lines up
    /// with the views beside it.
    static let pageInset: CGFloat = 4
    /// The page before it says how tall it is: the field alone.
    static let heightBeforeLoad: CGFloat = 50
}

/// The maths answer field: a question (Markdown with maths) over a MathLive
/// field. Driven by plain values; what the student does comes back as events.
struct MathAnswerField: View {
    var configuration: MathAnswerFieldConfiguration
    /// Read once, when the page loads.
    var pageStyle: MathAnswerFieldPageStyle = .embeddedInCard
    var events = MathAnswerFieldEvents()

    /// Nil until the page says how tall it is; it stays invisible until then.
    @State private var contentHeight: CGFloat?

    var body: some View {
        MathAnswerWebView(configuration: configuration, pageStyle: pageStyle, events: events) { height in
            contentHeight = height
        }
        .frame(height: contentHeight ?? MathAnswerFieldMetrics.heightBeforeLoad)
        .opacity(contentHeight == nil ? 0 : 1)
        .animation(.easeOut(duration: 0.15), value: contentHeight == nil)
        .padding(-MathAnswerFieldMetrics.pageInset)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Answer")
    }
}

/// What the student did. Every callback runs on the main actor.
struct MathAnswerFieldEvents {
    /// Each edit (not the app's own draft or clear).
    var valueChanged: (MathAnswerValue) -> Void = { _ in }
    /// Return or Check, with an answer that has no empty boxes left.
    var submitted: (MathAnswerValue) -> Void = { _ in }
    /// The page's own "I don't know" (standalone style only).
    var dontKnow: () -> Void = {}
    /// The field took or lost the keyboard (the island stays open while it has it).
    var focusChanged: (Bool) -> Void = { _ in }
}

/// The web view, with the controller as its coordinator (it lives as long as the view).
private struct MathAnswerWebView: NSViewRepresentable {
    let configuration: MathAnswerFieldConfiguration
    let pageStyle: MathAnswerFieldPageStyle
    let events: MathAnswerFieldEvents
    let contentHeightChanged: (CGFloat) -> Void

    func makeCoordinator() -> MathAnswerFieldController {
        MathAnswerFieldController(pageStyle: pageStyle)
    }

    func makeNSView(context: Context) -> MathAnswerWKWebView {
        update(context.coordinator)
        return context.coordinator.webView
    }

    func updateNSView(_ webView: MathAnswerWKWebView, context: Context) {
        update(context.coordinator)
    }

    static func dismantleNSView(_ webView: MathAnswerWKWebView, coordinator: MathAnswerFieldController) {
        coordinator.tearDown()
    }

    private func update(_ controller: MathAnswerFieldController) {
        controller.events = events
        controller.onContentHeightChanged = contentHeightChanged
        controller.apply(configuration)
    }
}

// MARK: - The Web View

/// A web view for typing into: unlike the canvas's (which must never take
/// focus), it makes the island's panel key when clicked, so keystrokes reach
/// the field.
final class MathAnswerWKWebView: WKWebView {
    override var needsPanelToBecomeKey: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// Told when the view lands in a window (a focus asked for before then waits for it).
    var onMovedToWindow: ((NSWindow) -> Void)?

    /// The page is as tall as its content and never scrolls, so the wheel
    /// goes to the scroll view around the card (Practice's page) instead of
    /// stopping here. (A long answer still scrolls sideways as the caret moves.)
    override func scrollWheel(with event: NSEvent) {
        if let nextResponder {
            nextResponder.scrollWheel(with: event)
        } else {
            super.scrollWheel(with: event)
        }
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        // Leaving a panel while typing in it: give the keyboard back to the
        // user's app (the window keeps it: it's the user's own window).
        if newWindow == nil, let panel = window as? NSPanel, panel.isKeyWindow, holdsFirstResponder(in: panel) {
            panel.makeFirstResponder(nil)
            panel.resignKey()
        }
        super.viewWillMove(toWindow: newWindow)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if let window { onMovedToWindow?(window) }
    }

    func holdsFirstResponder(in window: NSWindow) -> Bool {
        guard let responderView = window.firstResponder as? NSView else { return false }
        return responderView === self || responderView.isDescendant(of: self)
    }
}

/// Breaks the retain cycle WKUserContentController would make with its handler.
private final class WeakMathAnswerMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: MathAnswerFieldController?

    init(target: MathAnswerFieldController) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { target?.handlePageMessage(message.body) }
    }
}

// MARK: - The Controller

/// Owns one field's web view: loads the page, keeps it showing the latest
/// configuration (only what changed is sent), and turns its messages into
/// events. If the page's process dies it loads again and puts back the
/// question and what the student had typed.
@MainActor
final class MathAnswerFieldController: NSObject, WKNavigationDelegate {
    static let messageHandlerName = "cognifyMathField"

    static func pageURL(style: MathAnswerFieldPageStyle) -> URL {
        URL(string: "\(CanvasPageSchemeHandler.scheme)://app/mathfield.html\(style.pageQuery)")!
    }

    let webView: MathAnswerWKWebView
    var events = MathAnswerFieldEvents()
    var onContentHeightChanged: ((CGFloat) -> Void)?

    private let pageURL: URL
    private var isPageReady = false
    private var isTornDown = false
    /// What the page should show, and what it shows now (nil until it's ready, and again after a reload).
    private var desiredConfiguration: MathAnswerFieldConfiguration?
    private var pageConfiguration: MathAnswerFieldConfiguration?
    /// The student's latest answer and the question it's for: put back if the page has to load again.
    private var latestAnswer: (questionID: String, latex: String)?
    /// focus() before the page was ready or in a window: done once it is.
    private var wantsFocus = false
    private var isFieldFocused = false

    init(pageStyle: MathAnswerFieldPageStyle) {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            CanvasPageSchemeHandler(distDirectoryURL: CognifyLocalConfiguration.canvasWebDistDirectoryURL),
            forURLScheme: CanvasPageSchemeHandler.scheme
        )
        let userContentController = WKUserContentController()
        configuration.userContentController = userContentController
        configuration.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = MathAnswerWKWebView(frame: .zero, configuration: configuration)
        pageURL = Self.pageURL(style: pageStyle)
        super.init()
        userContentController.add(WeakMathAnswerMessageHandler(target: self), name: Self.messageHandlerName)
        webView.navigationDelegate = self
        webView.isInspectable = true
        // Transparent: the card's surface shows through the page.
        webView.setValue(false, forKey: "drawsBackground")
        webView.underPageBackgroundColor = .clear
        webView.onMovedToWindow = { [weak self] _ in
            guard let self, self.wantsFocus else { return }
            self.focus()
        }
        webView.load(URLRequest(url: pageURL))
    }

    /// Unhooks the page (the content controller holds its handler until removed).
    func tearDown() {
        isTornDown = true
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Self.messageHandlerName)
        webView.stopLoading()
        webView.onMovedToWindow = nil
        events = MathAnswerFieldEvents()
        onContentHeightChanged = nil
    }

    /// Shows `configuration`: sends the page only what changed since it last showed one.
    func apply(_ configuration: MathAnswerFieldConfiguration) {
        desiredConfiguration = configuration
        synchronizePage()
    }

    /// Gives the field the keyboard: in a panel (the island) the panel becomes
    /// key without activating Cognify; in the window, the field becomes its
    /// first responder (the window itself is never brought forward).
    func focus() {
        guard isPageReady, let window = webView.window else {
            wantsFocus = true
            return
        }
        wantsFocus = false
        if window is NSPanel, !window.isKeyWindow { window.makeKey() }
        window.makeFirstResponder(webView)
        send(.focus)
    }

    private func synchronizePage() {
        guard isPageReady, !isTornDown, let desired = desiredConfiguration else { return }
        let isNewQuestion = pageConfiguration?.questionID != desired.questionID
        // A page that loaded again mid-question gets the student's answer back, not the draft.
        let restoredAnswer = pageConfiguration == nil && latestAnswer?.questionID == desired.questionID ? latestAnswer?.latex : nil
        let commands = MathAnswerFieldSync.commands(from: pageConfiguration, to: desired, answerToRestore: restoredAnswer)
        if isNewQuestion { latestAnswer = (desired.questionID, restoredAnswer ?? desired.draftLatex) }
        pageConfiguration = desired
        for command in commands {
            // Focus needs the window's part too (key panel, first responder).
            if command == .focus { focus() } else { send(command) }
        }
        if wantsFocus { focus() }
    }

    private func send(_ command: MathAnswerPageCommand) {
        guard let commandJSON = CanvasJSON.string(from: command.jsonObject) else { return }
        let script = "window.cognifyMathField ? window.cognifyMathField.receive(\(commandJSON)) : { ok: false, error: 'the page has no cognifyMathField' };"
        webView.evaluateJavaScript(script) { result, error in
            if let error {
                CognifyDebugLog.write("🧮 Maths field command failed: \(error.localizedDescription)")
            } else if let reply = result as? [String: Any], (reply["ok"] as? Bool) == false {
                CognifyDebugLog.write("🧮 Maths field refused \(commandJSON.prefix(120)): \(reply["error"] as? String ?? "?")")
            }
        }
    }

    // MARK: Page → Swift

    fileprivate func handlePageMessage(_ body: Any) {
        guard !isTornDown else { return }
        guard let message = MathAnswerPageMessage(body: body) else {
            CognifyDebugLog.write("🧮 Maths field sent a message the app can't read: \(body)")
            return
        }
        switch message {
        case .ready(let protocolVersion, let height):
            if protocolVersion != MathAnswerPageCommand.protocolVersion {
                CognifyDebugLog.write("🧮 Maths field page speaks protocol \(protocolVersion), the app \(MathAnswerPageCommand.protocolVersion): rebuild canvas-web (npm run build)")
            }
            isPageReady = true
            pageConfiguration = nil
            onContentHeightChanged?(CGFloat(height))
            synchronizePage()
        case .heightChanged(let height):
            onContentHeightChanged?(CGFloat(height))
        case .valueChanged(let value):
            if let questionID = pageConfiguration?.questionID { latestAnswer = (questionID, value.latex) }
            events.valueChanged(value)
        case .submit(let value):
            events.submitted(value)
        case .dontKnow:
            events.dontKnow()
        case .focusChanged(let isFocused):
            isFieldFocused = isFocused
            // A click already made the panel key; tabbing in or the page's own focus may not have.
            if isFocused, let window = webView.window {
                if window is NSPanel, !window.isKeyWindow { window.makeKey() }
                if !webView.holdsFirstResponder(in: window) { window.makeFirstResponder(webView) }
            }
            events.focusChanged(isFocused)
        case .mathRendered, .mathFailed:
            // The prompt-only page's answers (MathPromptView's renderer); the field's page never sends them.
            break
        }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        CognifyDebugLog.write("🧮 Maths field page failed to load: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        CognifyDebugLog.write("🧮 Maths field page failed to load (is canvas-web built? cd canvas-web && npm run build): \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The page crashed: load it again; on ready it gets the question and the student's answer back.
        isPageReady = false
        pageConfiguration = nil
        if isFieldFocused { wantsFocus = true }
        webView.load(URLRequest(url: pageURL))
    }
}

// MARK: - Meaning

extension MathAnswerResult {
    /// The result's colour, symbol and words: Mint right, Amber almost, soft red wrong.
    var meaning: CognifyMeaning {
        switch self {
        case .correct: .correct
        case .almost: .almost
        case .wrong: .wrong
        }
    }
}

// MARK: - Snapshot Stand-in

/// The field drawn flat, for snapshots: ImageRenderer can't draw a
/// WKWebView (it draws a yellow "prohibited" box). It follows the page's
/// look (mathfield.css) closely enough to judge a card's layout, its
/// spacing and the feedback colours; the maths is plain text
/// (MathAnswerReadableText), and the real thing is only in the app.
struct MathAnswerFieldStandIn: View {
    var configuration: MathAnswerFieldConfiguration
    var isFocused = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let promptMarkdown = configuration.promptMarkdown, !promptMarkdown.isEmpty {
                Text(Self.inlineMarkdown(MathAnswerReadableText.readable(fromMarkdownWithMath: promptMarkdown)))
                    .tutorProseStyle()
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                fieldWell
                Text("Check")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(configuration.isDisabled ? Palette.tertiaryText : Palette.textOnAccent)
                    .padding(.horizontal, 15)
                    .frame(height: 30)
                    .background(Capsule().fill(configuration.isDisabled ? Color.white.opacity(0.06) : Palette.accent.opacity(0.9)))
                    .overlay(Capsule().strokeBorder(configuration.isDisabled ? Palette.strongHairline : Color.white.opacity(0.2), lineWidth: 1))
            }
        }
    }

    private var fieldWell: some View {
        let wellShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        let accent = configuration.feedback?.result.meaning.color ?? Palette.accent
        let showsRing = isFocused && !configuration.isDisabled
        return HStack(spacing: 2) {
            Group {
                if configuration.draftLatex.isEmpty {
                    Text("Your answer")
                        .font(.system(size: 16))
                        .foregroundStyle(Palette.tertiaryText)
                } else {
                    Text(MathAnswerReadableText.readable(fromLatex: configuration.draftLatex))
                        .font(.system(size: 20, design: .serif))
                        .italic()
                        .foregroundStyle(Palette.primaryText)
                }
            }
            .lineLimit(1)
            Spacer(minLength: 4)
            Image(systemName: "keyboard")
                .font(.system(size: 13))
                .foregroundStyle(Palette.tertiaryText)
                .frame(width: 30, height: 30)
        }
        .padding(.leading, 10)
        .padding(.trailing, 4)
        .frame(minHeight: 42)
        .background(wellShape.fill(configuration.feedback == nil ? Palette.surface1 : accent.mix(with: Palette.surface1, by: 0.93)))
        .overlay(wellShape.strokeBorder(configuration.feedback != nil || showsRing ? accent.opacity(0.62) : Palette.strongHairline, lineWidth: 1))
        .background(wellShape.inset(by: -3).fill(showsRing ? accent.opacity(0.18) : .clear))
    }

    private static func inlineMarkdown(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}
