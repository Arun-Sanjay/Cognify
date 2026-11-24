//
//  MathPromptView.swift
//  Cognify
//
//  Maths drawn as maths in the app's own text: a question, a choice, a hint
//  or a worked step, Markdown with $…$ maths (or a choice's bare LaTeX),
//  set in native SwiftUI Text with each formula as a picture of MathLive's
//  drawing. Until a formula's picture is ready, or if it can't be made (the
//  page isn't built, MathLive can't read the LaTeX), the formula reads as
//  plain text (MathAnswerReadableText: x² − 5x + 6, a/b), so nothing ever
//  waits on the maths to be readable.
//
//  Why pictures, and why one web view: a practice card can show a question
//  and five choices at once, and a web view each would be six web content
//  processes, each loading MathLive. Instead MathFormulaRenderer keeps ONE
//  hidden web view (never in a window) on the maths field's prompt-only page
//  (mathfield.html?promptOnly=1), asks it to draw each formula alone
//  (renderMath), photographs the rect the page reports, trims the photograph
//  to its ink and keeps it as a template image, so the formula takes the
//  colour of the text around it (a wrong choice's grey, a hint's white).
//  Pictures are cached by formula, size and style for the app's run; the web
//  view is let go after two idle minutes.
//
//  The plain values (the document, the formula keys, the pixel arithmetic)
//  are in MathPromptMarkup.swift; the page's half is
//  canvas-web/src/mathfield/mathPromptPage.ts.
//
//  Snapshots: ImageRenderer draws synchronously and can't wait for the web
//  view, and only the app turns the renderer on (a command-line program has
//  no .app bundle), so the snapshot tool draws the readable text.
//

import AppKit
import SwiftUI
import WebKit

// MARK: - Style

/// How a MathPromptView sets its text and its maths.
struct MathPromptStyle: Equatable {
    var fontSize: CGFloat
    var fontDesign: Font.Design
    var fontWeight: Font.Weight = .regular
    /// An exact line height (the tutor's New York 15 on 22), kept while every
    /// formula on a line fits it; a taller formula (a fraction) needs the
    /// line to grow, so that paragraph uses `lineSpacing` instead.
    var exactLineHeight: CGFloat?
    var lineSpacing: CGFloat
    /// A formula on its own line: centred in a question, at the start in a choice.
    var displayAlignment: HorizontalAlignment
    /// The maths's size beside the text: KaTeX's letters are a little smaller than New York's at the same size.
    var mathScale: Double = 1.1

    var font: Font { .system(size: fontSize, weight: fontWeight, design: fontDesign) }

    /// The size the page draws the maths at, in CSS px (= points), to the half point so near sizes share pictures.
    var mathFontSize: Double { (Double(fontSize) * mathScale * 2).rounded() / 2 }

    /// The question: tutor prose, New York 15 on a 22 pt line (`tutorProseStyle()`).
    static let question = MathPromptStyle(
        fontSize: 15,
        fontDesign: .serif,
        exactLineHeight: CognifyDesign.Typography.tutorProseLineHeight,
        lineSpacing: 4,
        displayAlignment: .center
    )
    /// An mcq choice: New York 16, its formula at the start of the row.
    static let choice = MathPromptStyle(fontSize: 16, fontDesign: .serif, lineSpacing: 3, displayAlignment: .leading)
    /// A worked step: New York 14.
    static let step = MathPromptStyle(fontSize: 14, fontDesign: .serif, lineSpacing: 3, displayAlignment: .leading)
    /// The card's own words (hints, feedback, notes): SF Pro 13, as `Typography.body`.
    static let body = MathPromptStyle(fontSize: 13, fontDesign: .default, lineSpacing: 2, displayAlignment: .leading)
    /// Small print (what kind of answer to give): SF Pro 11, as `Typography.meta` in its regular weight.
    static let meta = MathPromptStyle(fontSize: 11, fontDesign: .default, lineSpacing: 1, displayAlignment: .leading)
}

/// Whether formulas are drawn as maths or as readable text.
enum MathPromptDrawing: Equatable {
    /// Pictures of MathLive's drawing, with the readable text until they're ready.
    case pictures
    /// Readable text only: snapshots, which can't wait for the web view (and so they don't depend on it).
    case readableText
}

private struct MathPromptDrawingKey: EnvironmentKey {
    static let defaultValue = MathPromptDrawing.pictures
}

extension EnvironmentValues {
    /// How MathPromptViews below this point draw their maths (`.pictures` unless a view says otherwise).
    var mathPromptDrawing: MathPromptDrawing {
        get { self[MathPromptDrawingKey.self] }
        set { self[MathPromptDrawingKey.self] = newValue }
    }
}

// MARK: - The View

/// Markdown with maths (or a choice's LaTeX) as native text with real maths in it.
/// Colour it like any text (`.foregroundStyle`): the maths follows.
struct MathPromptView: View {
    private let document: MathPromptDocument
    private let style: MathPromptStyle

    @Environment(\.mathPromptDrawing) private var drawing

    /// Markdown with $…$ and $$…$$ maths (a question, a hint, a step).
    init(markdown: String, style: MathPromptStyle = .question) {
        document = .parse(markdown: markdown)
        self.style = style
    }

    /// A bare formula (an mcq choice's LaTeX), drawn in display style.
    init(latex: String, style: MathPromptStyle = .choice) {
        document = .formula(latex: latex)
        self.style = style
    }

    private var renderer: MathFormulaRenderer { .shared }

    var body: some View {
        let keys = formulaKeys
        let pictures = drawing == .pictures ? renderer.pictures(for: keys) : nil
        VStack(alignment: .leading, spacing: (style.fontSize * 0.55).rounded()) {
            ForEach(Array(document.blocks.enumerated()), id: \.offset) { _, block in
                blockView(block, pictures: pictures)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: keys) {
            if drawing == .pictures { renderer.request(keys) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(MathPromptView.spokenText(of: document, style: style, pictures: pictures))
        .accessibilityAddTraits(.isStaticText)
    }

    private var formulaKeys: [MathFormulaKey] {
        document.formulas.map { MathFormulaKey(latex: $0.latex, isDisplay: $0.isDisplay, fontSize: style.mathFontSize) }
    }

    @ViewBuilder
    private func blockView(_ block: MathPromptBlock, pictures: [MathFormulaKey: MathFormulaPicture]?) -> some View {
        switch block {
        case .paragraph(let paragraph):
            let pieces = paragraph.pieces()
            MathPromptView.text(for: pieces, style: style, pictures: pictures)
                .font(style.font)
                .modifier(MathPromptLineHeight(style: style, tallestFormulaHeight: tallestInlinePicture(in: pieces, pictures: pictures)))
                .fixedSize(horizontal: false, vertical: true)
        case .displayFormula(let latex):
            displayFormula(latex, picture: pictures?[MathFormulaKey(latex: latex, isDisplay: true, fontSize: style.mathFontSize)])
                .frame(maxWidth: .infinity, alignment: Alignment(horizontal: style.displayAlignment, vertical: .center))
        }
    }

    /// A formula on its own line: its picture, shrunk (never grown) to fit a narrow column; or its readable text.
    @ViewBuilder
    private func displayFormula(_ latex: String, picture: MathFormulaPicture?) -> some View {
        if let picture {
            Image(nsImage: picture.image)
                .renderingMode(.template)
                .resizable()
                .aspectRatio(contentMode: .fit)
                .frame(maxWidth: picture.image.size.width, maxHeight: picture.image.size.height)
        } else {
            Text(verbatim: MathAnswerReadableText.readable(fromLatex: latex))
                .font(style.font)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func tallestInlinePicture(in pieces: [MathPromptPiece], pictures: [MathFormulaKey: MathFormulaPicture]?) -> CGFloat {
        pieces.reduce(0) { tallest, piece in
            guard case .formula(let latex) = piece, let picture = pictures?[MathFormulaKey(latex: latex, isDisplay: false, fontSize: style.mathFontSize)] else { return tallest }
            return max(tallest, picture.image.size.height)
        }
    }

    /// A paragraph as one Text, so it wraps as text: the Markdown's styled
    /// runs, and each formula as its picture sitting on the baseline (or its
    /// readable text while there's no picture).
    static func text(for pieces: [MathPromptPiece], style: MathPromptStyle, pictures: [MathFormulaKey: MathFormulaPicture]?) -> Text {
        pieces.reduce(Text(verbatim: "")) { text, piece in
            let pieceText: Text
            switch piece {
            case .text(let attributed):
                pieceText = Text(attributed)
            case .formula(let latex):
                if let picture = pictures?[MathFormulaKey(latex: latex, isDisplay: false, fontSize: style.mathFontSize)] {
                    // An image in text sits on the baseline by its bottom edge: lowered by its depth, the formula's own baseline lines up.
                    pieceText = Text(Image(nsImage: picture.image).renderingMode(.template)).baselineOffset(-picture.depth)
                } else {
                    pieceText = Text(verbatim: MathAnswerReadableText.readable(fromLatex: latex))
                }
            }
            return Text("\(text)\(pieceText)")
        }
    }

    /// What VoiceOver should read for Markdown with maths, for a view that
    /// labels it itself (a choice row, a feedback panel): the shared
    /// renderer's spoken maths once it's drawn, the readable text before.
    static func spokenText(forMarkdown markdown: String, style: MathPromptStyle) -> String {
        spokenText(of: .parse(markdown: markdown), style: style)
    }

    /// As `spokenText(forMarkdown:style:)`, for a choice's bare LaTeX.
    static func spokenText(forLatex latex: String, style: MathPromptStyle) -> String {
        spokenText(of: .formula(latex: latex), style: style)
    }

    private static func spokenText(of document: MathPromptDocument, style: MathPromptStyle) -> String {
        let keys = document.formulas.map { MathFormulaKey(latex: $0.latex, isDisplay: $0.isDisplay, fontSize: style.mathFontSize) }
        return spokenText(of: document, style: style, pictures: keys.isEmpty ? nil : MathFormulaRenderer.shared.pictures(for: keys))
    }

    /// What VoiceOver reads: the words, and each formula as MathLive reads it
    /// ("x squared minus 1") once it's drawn, its readable text before.
    static func spokenText(of document: MathPromptDocument, style: MathPromptStyle, pictures: [MathFormulaKey: MathFormulaPicture]?) -> String {
        func spoken(_ latex: String, isDisplay: Bool) -> String {
            let picture = pictures?[MathFormulaKey(latex: latex, isDisplay: isDisplay, fontSize: style.mathFontSize)]
            if let spokenText = picture?.spokenText, !spokenText.isEmpty { return spokenText }
            return MathAnswerReadableText.readable(fromLatex: latex)
        }
        return document.blocks.map { block -> String in
            switch block {
            case .paragraph(let paragraph):
                return paragraph.pieces().map { piece -> String in
                    switch piece {
                    case .text(let attributed): String(attributed.characters)
                    case .formula(let latex): spoken(latex, isDisplay: false)
                    }
                }
                .joined()
            case .displayFormula(let latex):
                return spoken(latex, isDisplay: true)
            }
        }
        .joined(separator: "\n")
    }
}

/// The style's exact line height while the formulas fit it, the font's own with extra spacing when one doesn't.
private struct MathPromptLineHeight: ViewModifier {
    let style: MathPromptStyle
    let tallestFormulaHeight: CGFloat

    func body(content: Content) -> some View {
        if let exactLineHeight = style.exactLineHeight, tallestFormulaHeight <= exactLineHeight - 2 {
            content.lineHeight(.exact(points: exactLineHeight))
        } else {
            content.lineSpacing(style.lineSpacing)
        }
    }
}

// MARK: - The Renderer

/// One formula's picture: MathLive's drawing as a template image (it takes
/// the text's colour), sized in points, with how far it reaches below the
/// baseline and MathLive's spoken reading of it.
struct MathFormulaPicture {
    let image: NSImage
    let depth: CGFloat
    let spokenText: String
}

/// Turns formulas into pictures through one hidden web view (see the file's
/// header), and keeps them. Views ask for their formulas (`request`) and read
/// them back (`pictures(for:)`); a formula that can't be drawn is given up
/// on, and stays readable text.
@MainActor
@Observable
final class MathFormulaRenderer {
    static let shared = MathFormulaRenderer()

    /// Draw formulas at all. On in the app; a command-line program (the
    /// snapshot tool) has no .app bundle and gets the readable text, unless it turns this on.
    @ObservationIgnored var isEnabled = Bundle.main.bundleURL.pathExtension == "app"
    /// Where the page is served from (canvas-web/dist).
    @ObservationIgnored var distDirectoryURL = CognifyLocalConfiguration.canvasWebDistDirectoryURL
    /// Where the renderer says what went wrong: the app's debug log. Tools
    /// print instead (drawSynchronouslyForTools), so a tool never writes to
    /// the app's log in Application Support.
    @ObservationIgnored var log: (String) -> Void = { CognifyDebugLog.write($0) }

    private(set) var pictures: [MathFormulaKey: MathFormulaPicture] = [:]
    /// Formulas MathLive can't draw, or that the page didn't answer for: they stay text.
    private(set) var failedKeys: Set<MathFormulaKey> = []

    @ObservationIgnored private var waitingKeys: [MathFormulaKey] = []
    @ObservationIgnored private var keyBeingDrawn: MathFormulaKey?
    @ObservationIgnored private var page: MathFormulaRenderPage?
    /// Why the renderer stopped for this run (the page isn't built, or kept failing); nil while it works.
    @ObservationIgnored private(set) var unavailableReason: String?
    @ObservationIgnored private var pictureOrder: [MathFormulaKey] = []
    @ObservationIgnored private var idleTeardown: Task<Void, Never>?
    /// The page timed out on formulas one after another: it's stuck, not the formulas.
    @ObservationIgnored private var timeoutsInARow = 0

    static let maximumKeptPictures = 600
    static let idleSecondsBeforeLettingGo: Double = 120

    /// The pictures for `keys` once every one is drawn or given up on (a
    /// given-up one is missing: it stays text); nil while any is still to come.
    func pictures(for keys: [MathFormulaKey]) -> [MathFormulaKey: MathFormulaPicture]? {
        var found: [MathFormulaKey: MathFormulaPicture] = [:]
        for key in keys {
            if let picture = pictures[key] {
                found[key] = picture
            } else if !failedKeys.contains(key) {
                return nil
            }
        }
        return found
    }

    /// Draws whichever of `keys` isn't drawn or waiting yet.
    func request(_ keys: [MathFormulaKey]) {
        guard isEnabled else { return }
        let missing = keys.filter { key in
            pictures[key] == nil && !failedKeys.contains(key) && !waitingKeys.contains(key) && keyBeingDrawn != key
        }
        guard !missing.isEmpty else { return }
        guard unavailableReason == nil else {
            failedKeys.formUnion(missing)
            return
        }
        idleTeardown?.cancel()
        idleTeardown = nil
        waitingKeys.append(contentsOf: missing)
        drawNext()
    }

    private func drawNext() {
        guard keyBeingDrawn == nil else { return }
        guard let key = waitingKeys.first else {
            letGoOfThePageWhenIdle()
            return
        }
        let page = pageForDrawing()
        guard page.isReady else { return }
        waitingKeys.removeFirst()
        keyBeingDrawn = key
        page.draw(key) { [weak self] outcome in
            guard let self else { return }
            self.keyBeingDrawn = nil
            switch outcome {
            case .drawn(let picture):
                self.timeoutsInARow = 0
                self.keep(picture, for: key)
            case .failed(let reason):
                self.timeoutsInARow = 0
                self.log("🧮 Couldn't draw \(key.latex.prefix(60)) as maths (\(reason)); it stays text.")
                self.failedKeys.insert(key)
            case .timedOut:
                self.failedKeys.insert(key)
                self.timeoutsInARow += 1
                if self.timeoutsInARow >= 2 {
                    self.stop(because: "the maths page stopped answering")
                    return
                }
            }
            self.drawNext()
        }
    }

    private func pageForDrawing() -> MathFormulaRenderPage {
        if let page { return page }
        let newPage = MathFormulaRenderPage(distDirectoryURL: distDirectoryURL)
        newPage.log = { [weak self] message in self?.log(message) }
        newPage.onReady = { [weak self] in self?.drawNext() }
        newPage.onUnavailable = { [weak self] reason in self?.stop(because: reason) }
        page = newPage
        return newPage
    }

    private func keep(_ picture: MathFormulaPicture, for key: MathFormulaKey) {
        pictures[key] = picture
        pictureOrder.append(key)
        // The oldest go first (a card shows a dozen at most): a view still
        // showing one reads it as text until it next appears and asks again.
        if pictureOrder.count > Self.maximumKeptPictures {
            let oldest = pictureOrder.removeFirst()
            pictures[oldest] = nil
        }
    }

    /// Gives up for this run: everything waiting stays text, and nothing new is tried.
    private func stop(because reason: String) {
        guard unavailableReason == nil else { return }
        unavailableReason = reason
        log("🧮 Maths is drawn as text for now: \(reason).")
        var givenUp = Set(waitingKeys)
        if let keyBeingDrawn { givenUp.insert(keyBeingDrawn) }
        waitingKeys = []
        keyBeingDrawn = nil
        failedKeys.formUnion(givenUp)
        page?.tearDown()
        page = nil
    }

    /// The web view costs a web content process: let it go once nothing has been drawn for a while.
    private func letGoOfThePageWhenIdle() {
        guard page != nil, idleTeardown == nil else { return }
        idleTeardown = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.idleSecondsBeforeLettingGo))
            guard !Task.isCancelled, let self else { return }
            self.idleTeardown = nil
            guard self.waitingKeys.isEmpty, self.keyBeingDrawn == nil else { return }
            self.page?.tearDown()
            self.page = nil
        }
    }

    /// For command-line tools only (the snapshot tool, probes), never the
    /// app: turns the renderer on and draws `keys` now, running the main run
    /// loop until they're done or `timeout` passes. True if every one was drawn.
    func drawSynchronouslyForTools(_ keys: [MathFormulaKey], timeout: TimeInterval) -> Bool {
        isEnabled = true
        log = { print($0) }
        request(keys)
        let deadline = Date().addingTimeInterval(timeout)
        while pictures(for: keys) == nil, unavailableReason == nil, Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return pictures(for: keys) != nil && keys.allSatisfy { pictures[$0] != nil }
    }
}

// MARK: - The Hidden Page

/// The renderer's web view on the prompt-only page: never in a window, one
/// formula at a time. Draws a formula (renderMath), waits for the page to
/// say where it is (mathRendered), photographs that rect and makes the picture.
@MainActor
final class MathFormulaRenderPage: NSObject, WKNavigationDelegate {
    enum Outcome {
        case drawn(MathFormulaPicture)
        case failed(String)
        case timedOut
    }

    /// Big enough for any formula: the page draws it at its top left.
    static let viewSize = NSSize(width: 1600, height: 900)
    static let secondsToLoad: Double = 20
    static let secondsPerFormula: Double = 6
    /// Web content crashes before giving up for the run.
    static let maximumReloads = 3

    private(set) var isReady = false
    var onReady: (() -> Void)?
    var onUnavailable: ((String) -> Void)?
    var log: (String) -> Void = { _ in }

    private let webView: WKWebView
    private let pageURL: URL
    private var isTornDown = false
    private var reloadCount = 0
    private var requestCount = 0
    /// The formula being drawn. Every answer about one is matched by its
    /// request ID, so a late photograph of a formula that timed out can't
    /// finish the next formula with the wrong picture.
    private var drawing = MathFormulaRequestSlot<DrawRequest>()
    private var timeout: Task<Void, Never>?

    private struct DrawRequest {
        let key: MathFormulaKey
        let zoom: Double
        let completion: (Outcome) -> Void
    }

    init(distDirectoryURL: URL) {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(CanvasPageSchemeHandler(distDirectoryURL: distDirectoryURL), forURLScheme: CanvasPageSchemeHandler.scheme)
        let userContentController = WKUserContentController()
        configuration.userContentController = userContentController
        configuration.suppressesIncrementalRendering = true
        webView = WKWebView(frame: NSRect(origin: .zero, size: Self.viewSize), configuration: configuration)
        pageURL = MathAnswerFieldController.pageURL(style: .promptOnly)
        super.init()
        userContentController.add(WeakMathFormulaMessageHandler(target: self), name: MathAnswerFieldController.messageHandlerName)
        webView.navigationDelegate = self
        // Transparent, so the photographs are ink on nothing.
        webView.setValue(false, forKey: "drawsBackground")
        load()
    }

    /// Lets the web view go. The renderer only does this when nothing is
    /// being drawn, or after giving up on what was, so nothing is reported back.
    func tearDown() {
        isTornDown = true
        timeout?.cancel()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: MathAnswerFieldController.messageHandlerName)
        webView.stopLoading()
        onReady = nil
        onUnavailable = nil
        drawing = MathFormulaRequestSlot()
    }

    func draw(_ key: MathFormulaKey, completion: @escaping (Outcome) -> Void) {
        requestCount += 1
        // A 1x main screen photographs at 1x: draw twice as big and halve, so a Retina display still gets sharp maths.
        let zoom = (NSScreen.main?.backingScaleFactor ?? 2) < 2 ? 2.0 : 1.0
        let requestID = "formula-\(requestCount)"
        drawing.start(requestID, DrawRequest(key: key, zoom: zoom, completion: completion))
        var drawnKey = key
        drawnKey.fontSize = key.fontSize * zoom
        send(.renderMath(MathFormulaRenderRequest(requestID: requestID, key: drawnKey)), forRequest: requestID)
        startTimeout(seconds: Self.secondsPerFormula) { [weak self] in self?.finish(requestID, .timedOut) }
    }

    private func load() {
        isReady = false
        webView.load(URLRequest(url: pageURL))
        startTimeout(seconds: Self.secondsToLoad) { [weak self] in
            guard let self, !self.isReady else { return }
            self.onUnavailable?("the maths page didn't load (is canvas-web built? cd canvas-web && npm run build)")
        }
    }

    private func startTimeout(seconds: Double, action: @escaping () -> Void) {
        timeout?.cancel()
        timeout = Task {
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { action() }
        }
    }

    /// Finishes `requestID` if it's still the formula being drawn; an answer
    /// for an earlier one (it timed out, and the next is being drawn) does nothing.
    private func finish(_ requestID: String, _ outcome: Outcome) {
        guard let request = drawing.finish(requestID) else { return }
        timeout?.cancel()
        request.completion(outcome)
    }

    private func send(_ command: MathAnswerPageCommand, forRequest requestID: String) {
        guard let commandJSON = CanvasJSON.string(from: command.jsonObject) else { return }
        let script = "window.cognifyMathField ? window.cognifyMathField.receive(\(commandJSON)) : { ok: false, error: 'the page has no cognifyMathField' };"
        webView.evaluateJavaScript(script) { [weak self] result, error in
            guard let self else { return }
            if let error {
                self.finish(requestID, .failed("the page didn't take it: \(error.localizedDescription)"))
            } else if let reply = result as? [String: Any], (reply["ok"] as? Bool) == false {
                // An older page (built before the prompt-only page) refuses renderMath: rebuilding is the fix.
                let reason = reply["error"] as? String ?? "refused"
                self.finish(requestID, .failed(reason))
                self.onUnavailable?("the maths page refused to draw (\(reason)); rebuild canvas-web (npm run build)")
            }
        }
    }

    // MARK: Page → app

    fileprivate func handlePageMessage(_ body: Any) {
        guard !isTornDown, let message = MathAnswerPageMessage(body: body) else { return }
        switch message {
        case .ready(let protocolVersion, _):
            if protocolVersion != MathAnswerPageCommand.protocolVersion {
                log("🧮 The maths page speaks protocol \(protocolVersion), the app \(MathAnswerPageCommand.protocolVersion): rebuild canvas-web (npm run build)")
            }
            timeout?.cancel()
            isReady = true
            onReady?()
        case .mathRendered(let result):
            guard let request = drawing.current, request.requestID == result.requestID else { return }
            photograph(result, zoom: request.request.zoom)
        case .mathFailed(let requestID, let error):
            finish(requestID, .failed(error))
        case .valueChanged, .submit, .dontKnow, .heightChanged, .focusChanged:
            break
        }
    }

    private func photograph(_ result: MathFormulaRenderResult, zoom: Double) {
        let requestID = result.requestID
        let configuration = WKSnapshotConfiguration()
        configuration.rect = CGRect(x: result.x, y: result.y, width: result.width, height: result.height)
        // Not after a screen update: a web view outside any window never gets one, and the page has already laid the formula out.
        configuration.afterScreenUpdates = false
        webView.takeSnapshot(with: configuration) { [weak self] image, error in
            guard let self else { return }
            // A photograph slower than the formula's timeout: the next formula
            // may be drawing by now, and this picture isn't of it.
            guard self.drawing.isCurrent(requestID) else { return }
            guard let image, let picture = MathFormulaPictureMaker.picture(from: image, result: result, zoom: zoom) else {
                self.finish(requestID, .failed(error.map { "no photograph: \($0.localizedDescription)" } ?? "no ink in the photograph"))
                return
            }
            self.finish(requestID, .drawn(picture))
        }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        onUnavailable?("the maths page didn't load (is canvas-web built? cd canvas-web && npm run build): \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        onUnavailable?("the maths page failed: \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // Not ready until it has loaded again: the formula that was being drawn is given up, the rest wait.
        isReady = false
        if let request = drawing.finishWhateverIsCurrent() {
            timeout?.cancel()
            request.completion(.failed("the page's process ended"))
        }
        reloadCount += 1
        guard reloadCount <= Self.maximumReloads else {
            onUnavailable?("the maths page kept crashing")
            return
        }
        load()
    }
}

/// Breaks the retain cycle WKUserContentController would make with its handler.
private final class WeakMathFormulaMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: MathFormulaRenderPage?

    init(target: MathFormulaRenderPage) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { target?.handlePageMessage(message.body) }
    }
}

// MARK: - Photograph to Picture

/// A photograph of a formula, trimmed to its ink, as a template image.
enum MathFormulaPictureMaker {
    /// Room either side of the ink, in points, so a full stop after a formula doesn't touch it.
    static let horizontalMargin: Double = 1

    /// - Parameter zoom: how much bigger than its key's size the page drew it (the picture is scaled back).
    static func picture(from photograph: NSImage, result: MathFormulaRenderResult, zoom: Double) -> MathFormulaPicture? {
        guard let source = photograph.cgImage(forProposedRect: nil, context: nil, hints: nil), result.width > 0 else { return nil }
        let width = source.width
        let height = source.height
        // Pixels per point of the finished picture.
        let pixelsPerPoint = Double(width) / (result.width / zoom)
        guard width > 0, height > 0, pixelsPerPoint > 0 else { return nil }

        // Drawn over white, ink reads the same whether or not the photograph kept its transparency.
        var pixels = [UInt8](repeating: 255, count: width * height * 4)
        let didDraw = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(
                data: buffer.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard didDraw else { return nil }
        let coverage = MathFormulaMask.coverage(fromRGBAOverWhite: pixels, pixelCount: width * height)
        let baselinePixels = result.baseline / result.height * Double(height)
        guard let mask = MathFormulaMask.trimmed(
            coverage: coverage,
            width: width,
            height: height,
            baselinePixels: baselinePixels,
            horizontalMarginPixels: Int((horizontalMargin * pixelsPerPoint).rounded())
        ), let maskImage = templateImage(from: mask) else { return nil }

        let image = NSImage(cgImage: maskImage, size: NSSize(width: Double(mask.pixelWidth) / pixelsPerPoint, height: Double(mask.pixelHeight) / pixelsPerPoint))
        image.isTemplate = true
        return MathFormulaPicture(image: image, depth: mask.depthPixels / pixelsPerPoint, spokenText: result.spokenText)
    }

    /// Black with the coverage as alpha: a template image's shape.
    private static func templateImage(from mask: MathFormulaMask) -> CGImage? {
        var pixels = [UInt8](repeating: 0, count: mask.pixelWidth * mask.pixelHeight * 4)
        for pixel in 0..<(mask.pixelWidth * mask.pixelHeight) {
            pixels[pixel * 4 + 3] = mask.coverage[pixel]
        }
        guard let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(
            width: mask.pixelWidth,
            height: mask.pixelHeight,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: mask.pixelWidth * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        )
    }
}
