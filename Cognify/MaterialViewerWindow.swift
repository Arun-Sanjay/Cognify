//
//  MaterialViewerWindow.swift
//  Cognify
//
//  A cited material, open where the citation points (Phase 6): a click on a
//  citation chip in a reply, or on a source in a lesson plan, lands here.
//
//    PDF        PDFKit at the cited page (the toolbar follows the page as you scroll)
//    image      the image itself
//    others     slides, documents, notes, drawings: the cited page's text as
//               Cognify indexed it (that's what Claude read), with the file
//               one click away in its own app; Quick Look when there's no text
//
//  One window per file: another citation of the same file turns its page
//  instead of opening a second window. These are ordinary windows (the user
//  opened them), so Cognify shows in the Dock while one is open, like the
//  full window and Settings (AppWindowPresence).
//
//  Look ("ink and living light", Cognify Phase 1): the window's ink
//  (#0B0B0F); a page shown as text sits on a solid surface-1 sheet with a
//  1 px hairline and an overline naming it ("SLIDE 12"), a reading surface,
//  never glass; Violet for links and controls; a missing file in Amber.
//

import AppKit
import PDFKit
import Quartz
import SwiftUI

@MainActor
final class MaterialViewerWindowController: NSObject, NSWindowDelegate {
    static let shared = MaterialViewerWindowController()

    private struct OpenViewer {
        let window: NSWindow
        let model: MaterialViewerModel
    }

    /// By file path: one window per file.
    private var openViewersByFilePath: [String: OpenViewer] = [:]

    /// Opens the material at `pageNumber` (1-based), or turns an open window of it to that page.
    /// - Parameter page: the page's extracted text, for kinds shown as text.
    func show(material: StoredMaterial, pageNumber: Int, page: MaterialPage?) {
        if let openViewer = openViewersByFilePath[material.filePath] {
            openViewer.model.show(material: material, pageNumber: pageNumber, page: page)
            openViewer.window.title = Self.windowTitle(material: material, page: page)
            NSApp.activate()
            if openViewer.window.isMiniaturized { openViewer.window.deminiaturize(nil) }
            openViewer.window.makeKeyAndOrderFront(nil)
            return
        }

        let model = MaterialViewerModel(material: material, pageNumber: pageNumber, page: page)
        let hostingController = NSHostingController(rootView: MaterialViewerView(model: model))
        // The view's title and toolbar become the window's (as in the full window).
        hostingController.sceneBridgingOptions = [.toolbars, .title]

        let contentSize = material.kind == .pdf ? NSSize(width: 820, height: 940) : NSSize(width: 760, height: 640)
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: contentSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.contentViewController = hostingController
        window.title = Self.windowTitle(material: material, page: page)
        window.titlebarAppearsTransparent = true
        window.toolbarStyle = .unified
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(CognifyDesign.Palette.contentBlack)
        window.minSize = NSSize(width: 460, height: 360)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.setContentSize(contentSize)
        // Fit the screen it opens on (a tall PDF window on a small display).
        if let visibleFrame = NSScreen.main?.visibleFrame, window.frame.height > visibleFrame.height {
            window.setFrame(NSRect(x: window.frame.minX, y: visibleFrame.minY, width: window.frame.width, height: visibleFrame.height), display: false)
        }
        // Each new viewer steps down and right from the last, like documents.
        if let lastWindow = openViewersByFilePath.values.map(\.window).last {
            window.setFrameTopLeftPoint(window.cascadeTopLeft(from: NSPoint(x: lastWindow.frame.minX, y: lastWindow.frame.maxY)))
        } else {
            window.center()
        }

        openViewersByFilePath[material.filePath] = OpenViewer(window: window, model: model)
        AppWindowPresence.windowWillShow()
        window.makeKeyAndOrderFront(nil)
    }

    /// "Kurose & Ross: p. 245"
    private static func windowTitle(material: StoredMaterial, page: MaterialPage?) -> String {
        guard let page else { return material.title }
        return "\(material.title): \(page.label)"
    }

    func windowWillClose(_ notification: Notification) {
        guard let closingWindow = notification.object as? NSWindow,
              let filePath = openViewersByFilePath.first(where: { $0.value.window === closingWindow })?.key else { return }
        openViewersByFilePath[filePath] = nil
        AppWindowPresence.windowDidClose()
    }
}

/// What one viewer window shows; a later citation of the same file updates it.
@MainActor
final class MaterialViewerModel: ObservableObject {
    @Published private(set) var material: StoredMaterial
    @Published private(set) var pageNumber: Int
    @Published private(set) var page: MaterialPage?
    /// New on every show, so the PDF turns to the page even when it's the same number as before
    /// (the user may have scrolled away since).
    @Published private(set) var navigationRequestID = UUID()
    /// PDFs: the page on screen now, as the user scrolls ("p. 247"), for the toolbar.
    @Published var visiblePageDescription: String?

    init(material: StoredMaterial, pageNumber: Int, page: MaterialPage?) {
        self.material = material
        self.pageNumber = pageNumber
        self.page = page
    }

    func show(material: StoredMaterial, pageNumber: Int, page: MaterialPage?) {
        self.material = material
        self.pageNumber = pageNumber
        self.page = page
        navigationRequestID = UUID()
    }

    var fileURL: URL { URL(fileURLWithPath: material.filePath) }
}

// MARK: - View

struct MaterialViewerView: View {
    @ObservedObject var model: MaterialViewerModel

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(CognifyDesign.Palette.contentBlack)
            .environment(\.colorScheme, .dark)
            .preferredColorScheme(.dark)
            .tint(CognifyDesign.Palette.accent)
            .navigationTitle(model.material.title)
            .navigationSubtitle(subtitle)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button(action: { NSWorkspace.shared.activateFileViewerSelecting([model.fileURL]) }) {
                        Label("Show in Finder", systemImage: "folder")
                    }
                    .help("Show the file in Finder")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button(action: { NSWorkspace.shared.open(model.fileURL) }) {
                        Label(openInAppTitle, systemImage: "arrow.up.forward.app")
                    }
                    .help(openInAppTitle)
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        if !FileManager.default.fileExists(atPath: model.material.filePath) {
            MaterialViewerMessage(
                systemImageName: "questionmark.folder",
                title: "The file isn't there any more",
                detail: "It was at \(model.material.filePath). Add it to the project again to cite it."
            )
        } else {
            switch model.material.kind {
            case .pdf:
                MaterialPDFView(
                    fileURL: model.fileURL,
                    pageNumber: model.pageNumber,
                    navigationRequestID: model.navigationRequestID,
                    onVisiblePageChange: { visiblePageDescription in model.visiblePageDescription = visiblePageDescription }
                )
            case .image:
                MaterialImageView(fileURL: model.fileURL)
            case .slides, .document, .note, .drawing:
                if let page = model.page {
                    MaterialPageTextView(page: page, materialKind: model.material.kind, pageCount: model.material.pageCount)
                        .id(model.navigationRequestID)
                } else {
                    MaterialQuickLookView(fileURL: model.fileURL)
                }
            }
        }
    }

    /// "p. 245", or where the PDF is scrolled to now.
    private var subtitle: String {
        if model.material.kind == .pdf, let visiblePageDescription = model.visiblePageDescription {
            return visiblePageDescription
        }
        return model.page?.label ?? (model.material.pageCount > 1 ? "Page \(model.pageNumber) of \(model.material.pageCount)" : "")
    }

    /// "Open in Preview": the app macOS opens this file with.
    private var openInAppTitle: String {
        guard let applicationURL = NSWorkspace.shared.urlForApplication(toOpen: model.fileURL) else { return "Open" }
        let applicationName = FileManager.default.displayName(atPath: applicationURL.path)
        return "Open in \((applicationName as NSString).deletingPathExtension)"
    }
}

/// A problem in place of the material: its symbol in Amber (it needs the
/// user's attention, but nothing is broken in Cognify), the words on ink.
struct MaterialViewerMessage: View {
    let systemImageName: String
    let title: String
    let detail: String

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: systemImageName)
                .font(.system(size: 28, weight: .regular))
                .foregroundStyle(CognifyMeaning.almost.color)
            Text(title)
                .font(CognifyDesign.Typography.rowTitle)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            Text(detail)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 380)
                .textSelection(.enabled)
        }
        .padding(30)
    }
}

// MARK: - PDF

/// PDFKit's view, turned to the cited page; reports the page on screen as the user scrolls.
private struct MaterialPDFView: NSViewRepresentable {
    let fileURL: URL
    /// 1-based, like the material's pages.
    let pageNumber: Int
    let navigationRequestID: UUID
    let onVisiblePageChange: (String?) -> Void

    final class Coordinator: NSObject {
        var loadedFileURL: URL?
        var handledNavigationRequestID: UUID?
        var onVisiblePageChange: (String?) -> Void = { _ in }

        @objc func visiblePageDidChange(_ notification: Notification) {
            guard let pdfView = notification.object as? PDFView,
                  let currentPage = pdfView.currentPage,
                  let document = pdfView.document else { return }
            let pageIndex = document.index(for: currentPage)
            // The page's own label when the book has one ("245"), else its position.
            let pageLabel = currentPage.label.flatMap { $0.isEmpty ? nil : "p. \($0)" } ?? "p. \(pageIndex + 1)"
            onVisiblePageChange("\(pageLabel) · \(pageIndex + 1) of \(document.pageCount)")
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> PDFView {
        let pdfView = PDFView()
        pdfView.autoScales = true
        pdfView.displayMode = .singlePageContinuous
        pdfView.displaysPageBreaks = true
        pdfView.backgroundColor = NSColor(CognifyDesign.Palette.contentBlack)
        context.coordinator.onVisiblePageChange = onVisiblePageChange
        NotificationCenter.default.addObserver(
            context.coordinator,
            selector: #selector(Coordinator.visiblePageDidChange(_:)),
            name: .PDFViewPageChanged,
            object: pdfView
        )
        return pdfView
    }

    func updateNSView(_ pdfView: PDFView, context: Context) {
        context.coordinator.onVisiblePageChange = onVisiblePageChange
        if context.coordinator.loadedFileURL != fileURL {
            context.coordinator.loadedFileURL = fileURL
            pdfView.document = PDFDocument(url: fileURL)
            context.coordinator.handledNavigationRequestID = nil
        }
        guard context.coordinator.handledNavigationRequestID != navigationRequestID,
              let document = pdfView.document, document.pageCount > 0 else { return }
        context.coordinator.handledNavigationRequestID = navigationRequestID
        let pageIndex = min(max(pageNumber - 1, 0), document.pageCount - 1)
        guard let citedPage = document.page(at: pageIndex) else { return }
        // A document set a moment ago isn't laid out yet; going to a page then lands on page 1.
        DispatchQueue.main.async { pdfView.go(to: citedPage) }
    }

    static func dismantleNSView(_ pdfView: PDFView, coordinator: Coordinator) {
        NotificationCenter.default.removeObserver(coordinator, name: .PDFViewPageChanged, object: pdfView)
    }
}

// MARK: - Image

private struct MaterialImageView: View {
    let fileURL: URL

    @State private var image: NSImage?

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .padding(20)
            } else {
                ProgressView().controlSize(.small)
            }
        }
        .task(id: fileURL) {
            // Decoded off the main thread: a camera photo can be large.
            let imageURL = fileURL
            image = await Task.detached(priority: .userInitiated) { NSImage(contentsOf: imageURL) }.value
        }
    }
}

// MARK: - Text of a page

/// The cited page, slide or section as Cognify indexed it: what Claude read and cited.
private struct MaterialPageTextView: View {
    let page: MaterialPage
    let materialKind: MaterialKind
    let pageCount: Int

    var body: some View {
        ScrollView(.vertical) {
            MaterialPageTextContent(page: page, materialKind: materialKind, pageCount: pageCount)
                .padding(.horizontal, 36)
                .padding(.vertical, 28)
                .frame(maxWidth: .infinity)
        }
    }
}

/// The page itself, without its scroll view (snapshots draw this): an
/// overline naming the page, the text on a solid sheet, and a note on where
/// the text came from.
struct MaterialPageTextContent: View {
    let page: MaterialPage
    let materialKind: MaterialKind
    let pageCount: Int

    var body: some View {
        let sheetShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.cardCornerRadius, style: .continuous)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                OverlineLabel(page.label)
                if pageCount > 1 {
                    Text("\(page.number) of \(pageCount) \(unitName)")
                        .font(CognifyDesign.Typography.meta)
                        .monospacedDigit()
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
            }
            Text(page.text.isEmpty ? "This \(unitName.dropLast()) has no text." : page.text)
                .font(.system(size: 14))
                .lineSpacing(5)
                .foregroundStyle(page.text.isEmpty ? CognifyDesign.Palette.tertiaryText : CognifyDesign.Palette.primaryText)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(CognifyDesign.Metrics.cardPadding + 4)
                .background(sheetShape.fill(CognifyDesign.Palette.surface1))
                .overlay(sheetShape.strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
            Label {
                Text("The text Cognify read from this file. Open it for the original layout.")
            } icon: {
                Image(systemName: "info.circle.fill")
                    .foregroundStyle(CognifyMeaning.info.color)
            }
            .font(CognifyDesign.Typography.meta)
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .padding(.top, 2)
        }
        .frame(maxWidth: 680, alignment: .leading)
    }

    /// "slides", "sections"…: what the material's pages are called.
    private var unitName: String {
        switch materialKind {
        case .slides: "slides"
        case .pdf: "pages"
        case .document, .note, .drawing, .image: "sections"
        }
    }
}

// MARK: - Quick Look

/// Any file macOS can preview, when there's no extracted text to show.
private struct MaterialQuickLookView: NSViewRepresentable {
    let fileURL: URL

    func makeNSView(context: Context) -> QLPreviewView {
        let previewView = QLPreviewView(frame: .zero, style: .normal) ?? QLPreviewView()
        previewView.autostarts = true
        previewView.previewItem = fileURL as NSURL
        return previewView
    }

    func updateNSView(_ previewView: QLPreviewView, context: Context) {
        if (previewView.previewItem as? NSURL) as URL? != fileURL {
            previewView.previewItem = fileURL as NSURL
        }
    }

    static func dismantleNSView(_ previewView: QLPreviewView, coordinator: ()) {
        previewView.close()
    }
}
